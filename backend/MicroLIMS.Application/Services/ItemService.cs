using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Shared.Messages;
using System.Globalization;

namespace MicroLIMS.Application.Services;

// Section Head owns this - the Master Configuration that the Workflow
// Engine reads on every sample receipt (Frozen Principle #1).
public class ItemService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ChangeReasonGuard _reasonGuard;
    private readonly ChangeControlGate _gate;
    private readonly IUserSectionScopeService _scope;

    private static readonly SampleCategory[] AllowedItemCategories =
    {
        SampleCategory.FinishedProduct,
        SampleCategory.RawMaterial,
        SampleCategory.PackagingMaterial,
    };

    public ItemService(
        IMicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        ChangeReasonGuard? reasonGuard = null,
        ChangeControlGate? gate = null,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _scope = scope ?? new UserSectionScopeService(db);
        _gate = gate ?? new ChangeControlGate(db, NullChangeControlContext.Instance, timeProvider ?? TimeProvider.System);
        _reasonGuard = reasonGuard ?? new ChangeReasonGuard(db, new MasterDataUsageService(db, _scope));
    }

    public async Task<List<ItemResponse>> GetAllAsync(CancellationToken cancellationToken = default)
    {
        var items = await _db.Items.AsNoTracking().Include(i => i.AssignedTests).ToListAsync(cancellationToken);
        var specifications = await _db.Specifications.Routine().AsNoTracking()
            .Include(s => s.Stages).ToListAsync(cancellationToken);
        var byItem = specifications.ToLookup(s => s.ItemId);
        return items.Select(i => ItemResponse.From(i, byItem[i.Id])).ToList();
    }

    // The grades the item has specifications for (empty = ungraded item).
    // Distinct case-insensitively (legacy rows may differ only in case).
    public async Task<IReadOnlyList<string>> GetGradesAsync(int itemId)
    {
        var grades = await _db.Specifications.Routine().Where(s => s.ItemId == itemId && s.Grade != null && !s.IsRetired)
            .Select(s => s.Grade!).Distinct().ToListAsync();
        return grades.GroupBy(g => g, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.OrderBy(x => x, StringComparer.Ordinal).First())
            .OrderBy(g => g, StringComparer.OrdinalIgnoreCase).ToList();
    }

    // Builds the Item from the fields a client may set. Id, IsActive and
    // Specifications are never taken from the request - see ItemSaveRequest.
    public Task<ItemResponse> CreateAsync(ItemSaveRequest request, int currentUserId = 0, CancellationToken cancellationToken = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        EnsureAllowedCategory(request.Category);
        EnsureMinimumQuantity(request);

        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;

        if (await _db.Items.AnyAsync(i => i.Code == request.Code, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.ItemDuplicateCode,
                $"An item with code '{request.Code}' already exists.",
                new Dictionary<string, string> { ["code"] = request.Code });

        var item = new Item
        {
            Name = request.Name,
            Code = request.Code,
            Category = request.Category,
            SopNumber = request.SopNumber ?? string.Empty,
            AssignedTests = ToSampleTests(request.AssignedTests),
            MinSampleQuantity = request.MinSampleQuantity,
            MinRetestSampleQuantity = request.MinRetestSampleQuantity,
            MinSampleQuantityUnit = request.MinSampleQuantityUnit
        };

        var grant = await _gate.EnsureAllowedForTestsAsync(item.AssignedTests.Select(t => t.TestCode), QualityLinkTargetType.Item,
            null, item.Code, cancellationToken, _scope, currentUserId > 0 ? currentUserId : _db.CurrentUserId);
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        _db.Items.Add(item);
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(Item), item.Id.ToString(CultureInfo.InvariantCulture), cancellationToken, createdTargetId: item.Id);
        return ItemResponse.From(item);
    }, cancellationToken);

    // Loads the tracked entity and mutates it in place rather than
    // Update()-ing a detached graph from the client - a naive Update()
    // on the whole Item would try to re-insert AssignedTests as new rows
    // without removing the old ones, and would wipe Specifications
    // (managed on its own page, never sent by this form) since the
    // incoming graph never populates that collection.
    public Task UpdateAsync(
        int id,
        ItemSaveRequest update,
        string? changeReason = null,
        int currentUserId = 0,
        CancellationToken cancellationToken = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        EnsureAllowedCategory(update.Category);
        EnsureMinimumQuantity(update);

        if (_db.Database.IsRelational())
            await _db.Database.ExecuteSqlInterpolatedAsync($"""SELECT "Id" FROM "Items" WHERE "Id" = {id} FOR UPDATE""", cancellationToken);

        var item = await _db.Items.Include(i => i.AssignedTests).FirstOrDefaultAsync(i => i.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.HplcProductItemNotFound,
                $"Item {id} not found.",
                new Dictionary<string, string> { ["itemId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, item);
        await _reasonGuard.EnsureAsync(MasterRecordType.Item, id, ChangeKind.Edit, changeReason, currentUserId, cancellationToken);

        if (await _db.Items.AnyAsync(i => i.Code == update.Code && i.Id != id, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.ItemDuplicateCode,
                $"An item with code '{update.Code}' already exists.",
                new Dictionary<string, string> { ["code"] = update.Code });

        var incoming = ToSampleTests(update.AssignedTests);
        var existingCounts = item.AssignedTests.GroupBy(t => t.TestCode).ToDictionary(g => g.Key, g => g.Count());
        var incomingCounts = incoming.GroupBy(t => t.TestCode).ToDictionary(g => g.Key, g => g.Count());
        var changedCodes = existingCounts.Keys.Union(incomingCounts.Keys)
            .Where(code => existingCounts.GetValueOrDefault(code) != incomingCounts.GetValueOrDefault(code));

        var grant = await _gate.EnsureAllowedForTestsAsync(changedCodes, QualityLinkTargetType.Item,
            id, null, cancellationToken, _scope, currentUserId > 0 ? currentUserId : _db.CurrentUserId);
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        item.Name = update.Name;
        item.Code = update.Code;
        item.Category = update.Category;
        item.SopNumber = update.SopNumber ?? string.Empty;
        item.MinSampleQuantity = update.MinSampleQuantity;
        item.MinRetestSampleQuantity = update.MinRetestSampleQuantity;
        item.MinSampleQuantityUnit = update.MinSampleQuantityUnit;

        var previousAssignments = item.AssignedTests.ToArray();
        var remaining = previousAssignments.GroupBy(t => t.TestCode)
            .ToDictionary(g => g.Key, g => new Queue<SampleTest>(g));
        foreach (var assignment in incoming)
        {
            if (remaining.TryGetValue(assignment.TestCode, out var matches) && matches.TryDequeue(out var existing))
                existing.DisplayName = assignment.DisplayName;
            else
                item.AssignedTests.Add(assignment);
        }
        foreach (var assignment in remaining.Values.SelectMany(q => q))
        {
            item.AssignedTests.Remove(assignment);
            _db.Remove(assignment);
        }

        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        await _db.SaveChangesAsync(cancellationToken);
        var assignmentIds = previousAssignments.Concat(item.AssignedTests)
            .Select(t => t.Id.ToString(CultureInfo.InvariantCulture)).ToHashSet();
        var itemId = id.ToString(CultureInfo.InvariantCulture);
        await _gate.RecordAppliedAsync(grant, audit =>
            (audit.EntityName == nameof(Item) && audit.EntityId == itemId) ||
            (audit.EntityName == nameof(SampleTest) && assignmentIds.Contains(audit.EntityId)), cancellationToken);
    }, cancellationToken);

    private static void EnsureMinimumQuantity(ItemSaveRequest r)
    {
        if (r.MinSampleQuantity <= 0 || r.MinRetestSampleQuantity <= 0)
            throw new BusinessRuleException(
                MessageCodes.ItemMinSampleQuantityPositive,
                "Minimum sample quantity must be greater than zero.");
        if ((r.MinSampleQuantity != null || r.MinRetestSampleQuantity != null) && string.IsNullOrWhiteSpace(r.MinSampleQuantityUnit))
            throw new BusinessRuleException(
                MessageCodes.ItemMinSampleQuantityUnitRequired,
                "Enter the unit for the minimum sample quantity.");
    }

    private static void EnsureAllowedCategory(SampleCategory category)
    {
        if (!AllowedItemCategories.Contains(category))
        {
            throw new BusinessRuleException(
                MessageCodes.ItemCategoryNotAllowed,
                "Items can only be configured for Product, Raw Material, or " +
                "Packaging Material categories. Water, Environmental Monitoring, " +
                "After Cleaning, and GPT are managed via their dedicated " +
                "configuration pages.");
        }
    }

    private static List<SampleTest> ToSampleTests(List<ItemTestRequest>? tests) =>
        (tests ?? new List<ItemTestRequest>())
            .Select(t => new SampleTest { TestCode = t.TestCode, DisplayName = t.DisplayName })
            .ToList();

    // Frozen (not deleted) items stay visible for historical traceability
    // but ProductWorkflowEngine.ReceiveAsync refuses to use them for new
    // samples. This is the safe way to retire an Item that has already
    // been used - see DeleteAsync for why a hard delete can't always happen.
    public Task SetActiveAsync(
        int id,
        bool isActive,
        string? changeReason = null,
        int currentUserId = 0,
        CancellationToken cancellationToken = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        if (_db.Database.IsRelational())
            await _db.Database.ExecuteSqlInterpolatedAsync($"""SELECT "Id" FROM "Items" WHERE "Id" = {id} FOR UPDATE""", cancellationToken);

        var item = await _db.Items.Include(i => i.AssignedTests).FirstOrDefaultAsync(i => i.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.HplcProductItemNotFound,
                $"Item {id} not found.",
                new Dictionary<string, string> { ["itemId"] = id.ToString(CultureInfo.InvariantCulture) });
        await _reasonGuard.EnsureAsync(
            MasterRecordType.Item,
            id,
            isActive ? ChangeKind.Unfreeze : ChangeKind.Freeze,
            changeReason,
            currentUserId,
            cancellationToken);
        if (item.IsActive == isActive)
            return;

        var grant = await _gate.EnsureAllowedForTestsAsync(item.AssignedTests.Select(t => t.TestCode), QualityLinkTargetType.Item,
            id, null, cancellationToken, _scope, currentUserId > 0 ? currentUserId : _db.CurrentUserId);
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        item.IsActive = isActive;
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(Item), item.Id.ToString(CultureInfo.InvariantCulture), cancellationToken);
    }, cancellationToken);

    // Sample.ItemId is a Restrict FK (see SampleConfiguration) - deleting
    // an Item that has ever received a sample would otherwise surface as
    // a raw database constraint error. Guard it here with a clear message
    // and point at Freeze as the alternative.
    public Task DeleteAsync(
        int id,
        string? changeReason = null,
        int currentUserId = 0,
        CancellationToken cancellationToken = default) => UnitOfWork.RunAsync(_db, async () =>
    {
        if (_db.Database.IsRelational())
            await _db.Database.ExecuteSqlInterpolatedAsync($"""SELECT "Id" FROM "Items" WHERE "Id" = {id} FOR UPDATE""", cancellationToken);

        var item = await _db.Items.FirstOrDefaultAsync(i => i.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.HplcProductItemNotFound,
                $"Item {id} not found.",
                new Dictionary<string, string> { ["itemId"] = id.ToString(CultureInfo.InvariantCulture) });

        if (await _db.StabilityProtocols.AsNoTracking().AnyAsync(p => p.ItemId == id, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.ItemCannotDeleteStabilityProtocol,
                $"Cannot delete '{item.Name}' because a stability protocol references it. Freeze the item to keep its history.",
                new Dictionary<string, string> { ["name"] = item.Name });

        var sampleCount = await _db.Samples.CountAsync(s => s.ItemId == id, cancellationToken);
        if (sampleCount > 0)
            throw new BusinessRuleException(
                MessageCodes.ItemCannotDeleteUsed,
                $"Cannot delete '{item.Name}' - it has been used to receive {sampleCount} sample(s). Freeze it instead to stop new samples without losing history.",
                new Dictionary<string, string> { ["name"] = item.Name, ["sampleCount"] = sampleCount.ToString(CultureInfo.InvariantCulture) });

        // NotApplicableTest.ItemId is Restrict too; the signed records must survive, so refuse.
        var naCount = await _db.NotApplicableTests.CountAsync(n => n.ItemId == id, cancellationToken);
        if (naCount > 0)
            throw new BusinessRuleException(
                MessageCodes.ItemCannotDeleteNotApplicable,
                $"Cannot delete '{item.Name}' - it has {naCount} not-applicable record(s). Freeze it instead to keep that history.",
                new Dictionary<string, string> { ["name"] = item.Name, ["naCount"] = naCount.ToString(CultureInfo.InvariantCulture) });

        var hasGatedSpec = await (
            from s in _db.Specifications.AllScopes().AsNoTracking()
            join t in _db.TestDefinitions.AsNoTracking() on s.TestCode equals t.Code
            join q in _db.QualitySectionSettings.AsNoTracking() on t.SectionId equals q.SectionId
            where s.ItemId == id && q.ChangeControlRequired
            select s.Id).AnyAsync(cancellationToken);
        if (hasGatedSpec)
            throw new BusinessRuleException(
                MessageCodes.ItemDeleteBlockedByChangeControlGate,
                "Delete or retire this item's specifications first; each specification change needs an approved change control.");

        await _reasonGuard.EnsureAsync(MasterRecordType.Item, id, ChangeKind.Delete, changeReason, currentUserId, cancellationToken);
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        var testCodes = await _db.SampleTests.AsNoTracking().Where(t => t.ItemId == id)
            .Select(t => t.TestCode).ToArrayAsync(cancellationToken);
        var grant = await _gate.EnsureAllowedForTestsAsync(testCodes, QualityLinkTargetType.Item,
            id, null, cancellationToken, _scope, currentUserId > 0 ? currentUserId : _db.CurrentUserId);
        using var auditReason = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        // Track the dependents so the same save audits every deletion.
        var specifications = await _db.Specifications.Routine().AsTracking().Where(s => s.ItemId == id)
            .Include(s => s.Stages).ToListAsync(cancellationToken);
        var supplierAttributes = await _db.SupplierStatedAttributes.AsTracking().Where(a => a.ItemId == id)
            .ToListAsync(cancellationToken);
        var assignments = await _db.SampleTests.AsTracking().Where(t => t.ItemId == id)
            .ToListAsync(cancellationToken);

        _db.SpecificationStages.RemoveRange(specifications.SelectMany(s => s.Stages).ToArray());
        _db.Specifications.RemoveRange(specifications);
        _db.SupplierStatedAttributes.RemoveRange(supplierAttributes);
        _db.SampleTests.RemoveRange(assignments);
        _db.Items.Remove(item);
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(Item), item.Id.ToString(CultureInfo.InvariantCulture), cancellationToken);
    }, cancellationToken);
}
