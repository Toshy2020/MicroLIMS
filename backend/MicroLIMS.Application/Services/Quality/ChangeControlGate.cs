using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Quality;

public sealed class ChangeControlGate(
    IMicroLimsDbContext db,
    IChangeControlContext context,
    TimeProvider clock)
{
    private sealed record LinkCandidate(int Id, QualityLinkTargetType TargetType, int? TargetId, string? NewRecordCode);

    public IChangeControlContext Context => context;

    // Set only while the workbook runner is rehearsing a row in a rollback transaction.
    internal Action<BusinessRuleException>? RehearsalFinding { get; set; }

    public Task<ChangeControlGrant?> EnsureAllowedAsync(
        int sectionId,
        QualityLinkTargetType targetType,
        int? targetId,
        string? newRecordCode,
        CancellationToken ct = default) =>
        EnsureAllowedForSectionsAsync([sectionId], targetType, targetId, newRecordCode, ct);

    public Task<ChangeControlGrant?> EnsureAllowedForSectionsAsync(
        IReadOnlyList<int> sectionIds,
        QualityLinkTargetType targetType,
        int? targetId,
        string? matchCode,
        CancellationToken ct = default) =>
        EnsureAllowedForSectionsAsync(sectionIds, targetType, targetId, matchCode, ct, requireSiteWide: false);

    private Task<ChangeControlGrant?> EnsureAllowedForSectionsAsync(
        IReadOnlyList<int> sectionIds, QualityLinkTargetType targetType, int? targetId, string? matchCode,
        CancellationToken ct, bool requireSiteWide)
    {
        var normalizedCode = string.IsNullOrWhiteSpace(matchCode) ? null : matchCode.Trim();
        return EnsureAllowedCoreAsync(sectionIds, links =>
        {
            if (targetId is int tid)
            {
                var byId = links.FirstOrDefault(l => l.TargetType == targetType && l.TargetId == tid);
                if (byId is not null)
                    return byId;
            }

            if (normalizedCode is not null)
            {
                return links.FirstOrDefault(l =>
                    l.TargetType == targetType &&
                    l.TargetId == null &&
                    l.NewRecordCode != null &&
                    string.Equals(l.NewRecordCode.Trim(), normalizedCode, StringComparison.OrdinalIgnoreCase));
            }

            return null;
        }, ct, requireSiteWide: requireSiteWide, bindPlannedTarget: targetId is null && normalizedCode is not null &&
            (PlannedChangeControlTarget.IsExtendedType(targetType) || targetType == QualityLinkTargetType.Item));
    }

    public Task<ChangeControlGrant?> EnsureSpecificationCreateAllowedAsync(
        int sectionId,
        int itemId,
        string? itemCode,
        int testDefinitionId,
        string testCode,
        CancellationToken ct = default)
    {
        var normalizedItemCode = string.IsNullOrWhiteSpace(itemCode) ? null : itemCode.Trim();
        var normalizedTestCode = string.IsNullOrWhiteSpace(testCode) ? null : testCode.Trim();
        return EnsureAllowedCoreAsync([sectionId], links =>
            links.FirstOrDefault(l =>
                (l.TargetType == QualityLinkTargetType.Item &&
                    (l.TargetId == itemId ||
                     (l.TargetId == null && normalizedItemCode != null && l.NewRecordCode != null &&
                      string.Equals(l.NewRecordCode.Trim(), normalizedItemCode, StringComparison.OrdinalIgnoreCase)))) ||
                (l.TargetType == QualityLinkTargetType.TestDefinition &&
                    (l.TargetId == testDefinitionId ||
                     (l.TargetId == null && normalizedTestCode != null && l.NewRecordCode != null &&
                      string.Equals(l.NewRecordCode.Trim(), normalizedTestCode, StringComparison.OrdinalIgnoreCase))))),
            ct);
    }

    public async Task RecordAppliedAsync(
        ChangeControlGrant? grant,
        string entityName,
        string entityId,
        CancellationToken ct = default,
        int? createdTargetId = null) =>
        await RecordAppliedAsync(grant, a => a.EntityName == entityName && a.EntityId == entityId, ct, createdTargetId);

    internal async Task RecordAppliedAsync(
        ChangeControlGrant? grant,
        Func<AuditLog, bool> matchesAudit,
        CancellationToken ct,
        int? createdTargetId = null)
    {
        if (grant is null)
            return;

        var auditLogId = db.ChangeTracker.Entries<AuditLog>()
            .Select(e => e.Entity)
            .Where(a => a.Id > 0 && !grant.PriorAuditEntries.Contains(a) && matchesAudit(a))
            .OrderByDescending(a => a.Id)
            .Select(a => (int?)a.Id)
            .FirstOrDefault();

        if (auditLogId is null)
            return;

        var link = await db.QualityRecordLinks.SingleOrDefaultAsync(l => l.Id == grant.LinkId, ct);
        if (link is not null)
        {
            if (createdTargetId is int id && link.NewRecordCode is not null)
                link.TargetId = id;
            link.ChangedAtUtc = clock.GetUtcNow().UtcDateTime;
            link.ChangeAuditLogId = auditLogId;
            await db.SaveChangesAsync(ct);
        }
    }

    public async Task<ChangeControlGrant?> EnsureAllowedForTestsAsync(
        IEnumerable<string> testCodes,
        QualityLinkTargetType targetType,
        int? targetId,
        string? plannedCode,
        CancellationToken ct = default,
        IUserSectionScopeService? scope = null,
        int? userId = null,
        Func<CancellationToken, Task>? ensureOwnership = null)
    {
        var codes = testCodes.Distinct(StringComparer.Ordinal).ToArray();
        if (codes.Length == 0)
            return null;

        var mapped = await db.TestDefinitions.AsNoTracking()
            .Where(t => codes.Contains(t.Code))
            .Select(t => new { t.Code, t.SectionId }).ToListAsync(ct);
        await EnsureMappedWhenGateIsOnAsync(codes.Except(mapped.Select(t => t.Code)).FirstOrDefault(), ct);

        var sections = mapped.Select(t => t.SectionId).Distinct().ToArray();
        if (scope is not null && userId is int actor && sections.Length > 0)
            await scope.EnsureSectionsAccessAsync(actor, sections, ct, SectionAccess.Configure);
        if (ensureOwnership is not null)
            await ensureOwnership(ct);
        return await EnsureAllowedForSectionsAsync(sections, targetType, targetId, plannedCode, ct);
    }

    internal async Task<ChangeControlGrant?> EnsureAllowedForLocationAsync(
        QualityLinkTargetType type, int id, IEnumerable<string> assignedCodes,
        IUserSectionScopeService scope, int? userId, CancellationToken ct)
    {
        var configuredCodes = type == QualityLinkTargetType.WaterSamplingPoint
            ? db.SamplingConfigurations.AsNoTracking().Where(c => c.WaterSamplingPointId == id).Select(c => c.TestCode)
            : db.RoomTestConfigurations.AsNoTracking().Where(c => c.RoomId == id).Select(c => c.TestCode);
        var codes = (await configuredCodes.Distinct().ToArrayAsync(ct)).Union(assignedCodes).ToArray();
        var mapped = await db.TestDefinitions.AsNoTracking().Where(t => codes.Contains(t.Code))
            .Select(t => new { t.Code, t.SectionId }).ToArrayAsync(ct);
        await EnsureMappedWhenGateIsOnAsync(codes.Except(mapped.Select(t => t.Code)).FirstOrDefault(), ct);

        var storedSections = await LocationChangeControlScope.Sections(db, type).Where(s => s.LocationId == id)
            .Select(s => s.SectionId).Distinct().ToArrayAsync(ct);
        var sections = storedSections.Union(mapped.Select(t => t.SectionId)).ToArray();
        if (sections.Length > 0)
        {
            if (userId is int actor)
                await scope.EnsureSectionsAccessAsync(actor, sections, ct, SectionAccess.Configure);
            return await EnsureAllowedForSectionsAsync(sections, type, id, null, ct);
        }

        // Empty locations are shared master data and have no laboratory assignment to map.
        var settingSections = await db.QualitySectionSettings.AsNoTracking().Select(s => s.SectionId).ToArrayAsync(ct);
        return await EnsureAllowedForSectionsAsync(settingSections, type, id, null, ct, requireSiteWide: true);
    }

    internal async Task<IReadOnlyList<ChangeControlGrant>> EnsureAllowedForLocationsAsync(
        IReadOnlyList<(int Id, string TestCode)> locations,
        QualityLinkTargetType type,
        IUserSectionScopeService scope,
        int? userId,
        CancellationToken ct)
    {
        if (locations.Count == 0)
            return [];

        var codes = locations.Select(x => x.TestCode).Distinct().ToArray();
        var mapped = await db.TestDefinitions.AsNoTracking().Where(t => codes.Contains(t.Code))
            .Select(t => new { t.Code, t.SectionId }).ToDictionaryAsync(t => t.Code, t => t.SectionId, ct);
        await EnsureMappedWhenGateIsOnAsync(codes.Except(mapped.Keys).FirstOrDefault(), ct);

        var sections = mapped.Values.Distinct().OrderBy(id => id).ToArray();
        if (userId is int actor && sections.Length > 0)
            await scope.EnsureSectionsAccessAsync(actor, sections, ct, SectionAccess.Configure);
        if (sections.Length == 0 || !await IsRequiredAsync(sections, ct))
            return [];

        var gatedSections = await db.QualitySectionSettings.AsNoTracking()
            .Where(s => sections.Contains(s.SectionId) && s.ChangeControlRequired)
            .Select(s => s.SectionId).ToListAsync(ct);
        var grants = new List<ChangeControlGrant>();
        foreach (var location in locations.OrderBy(x => x.Id))
        {
            if (mapped.TryGetValue(location.TestCode, out var section) && gatedSections.Contains(section))
            {
                var grant = await EnsureAllowedForSectionsAsync(sections, type, location.Id, null, ct);
                if (grant is not null)
                    grants.Add(grant);
            }
        }
        return grants;
    }

    private async Task EnsureMappedWhenGateIsOnAsync(string? unmapped, CancellationToken ct)
    {
        if (unmapped is null)
            return;

        var allSections = await db.QualitySectionSettings.AsNoTracking().OrderBy(s => s.SectionId)
            .Select(s => s.SectionId).ToArrayAsync(ct);
        if (await IsRequiredAsync(allSections, ct))
            throw new BusinessRuleException(MessageCodes.ChangeControlGateTestCodeUnmapped,
                $"Map test code {unmapped} to a Test Master entry before making this change.",
                new Dictionary<string, string> { ["testCode"] = unmapped });
    }

    private async Task<bool> IsRequiredAsync(int[] distinctSections, CancellationToken ct)
    {
        if (db.Database.IsRelational())
        {
            if (db.Database.CurrentTransaction is null)
                throw new BusinessRuleException(MessageCodes.ChangeControlGateTransactionRequired,
                    "A database transaction is required.");

            foreach (var sid in distinctSections)
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"""SELECT "Id" FROM "QualitySectionSettings" WHERE "SectionId" = {sid} FOR SHARE""", ct);
        }

        return await db.QualitySectionSettings.AsNoTracking()
            .AnyAsync(s => distinctSections.Contains(s.SectionId) && s.ChangeControlRequired, ct);
    }

    private static BusinessRuleException GateRequired() => new(MessageCodes.ChangeControlGateRequired,
        "This laboratory requires an approved change control for this change.");

    private async Task<ChangeControlGrant?> EnsureAllowedCoreAsync(
        IReadOnlyList<int> sectionIds,
        Func<IReadOnlyList<LinkCandidate>, LinkCandidate?> matchLink,
        CancellationToken ct, bool bindPlannedTarget = false, bool requireSiteWide = false)
    {
        var distinctSections = sectionIds.Distinct().OrderBy(id => id).ToArray();
        if (distinctSections.Length == 0)
            return null;

        if (!await IsRequiredAsync(distinctSections, ct))
            return null;

        if (RehearsalFinding is { } report)
        {
            report(GateRequired());
            return null;
        }

        var number = context.Number;
        if (string.IsNullOrWhiteSpace(number))
            throw GateRequired();

        FormattableString lockRecord = bindPlannedTarget
            ? (FormattableString)$"""SELECT "Id" AS "Value" FROM "QualityRecords" WHERE "Number" = {number} AND "Type" = {(int)QualityRecordType.ChangeControl} FOR NO KEY UPDATE"""
            : $"""SELECT "Id" AS "Value" FROM "QualityRecords" WHERE "Number" = {number} AND "Type" = {(int)QualityRecordType.ChangeControl} FOR SHARE""";
        var recordId = await db.Database.SqlQuery<int>(lockRecord)
            .FirstOrDefaultAsync(ct);

        if (recordId == 0)
            throw new BusinessRuleException(MessageCodes.ChangeControlGateNotFound,
                $"Change control {number} was not found.",
                new Dictionary<string, string> { ["number"] = number });

        var info = await db.QualityRecords.AsNoTracking()
            .Where(r => r.Id == recordId)
            .Select(r => new
            {
                r.IsCancelled,
                r.SectionId,
                Status = r.ChangeControlDetail != null ? (ChangeControlStatus?)r.ChangeControlDetail.Status : null
            })
            .SingleOrDefaultAsync(ct);

        if (info is null || info.IsCancelled || info.Status != ChangeControlStatus.ApprovedForImplementation)
            throw new BusinessRuleException(MessageCodes.ChangeControlGateNotApproved,
                $"Change control {number} is not approved for implementation.",
                new Dictionary<string, string> { ["number"] = number });

        if (info.SectionId is int ccSectionId && (requireSiteWide || distinctSections.Any(s => s != ccSectionId)))
            throw new BusinessRuleException(MessageCodes.ChangeControlGateWrongLaboratory,
                $"Change control {number} belongs to another laboratory.",
                new Dictionary<string, string> { ["number"] = number });

        var links = await db.QualityRecordLinks.AsNoTracking()
            .Where(l => l.RecordId == recordId && l.IsAffectedByChange)
            .OrderBy(l => l.Id)
            .Select(l => new LinkCandidate(l.Id, l.TargetType, l.TargetId, l.NewRecordCode))
            .ToListAsync(ct);

        var matched = matchLink(links)
            ?? throw new BusinessRuleException(MessageCodes.ChangeControlGateRecordNotListed,
                $"Change control {number} does not list this record.",
                new Dictionary<string, string> { ["number"] = number });

        var priorAudits = new HashSet<AuditLog>(
            db.ChangeTracker.Entries<AuditLog>().Select(e => e.Entity),
            ReferenceEqualityComparer.Instance);

        return new ChangeControlGrant(recordId, number, matched.Id, priorAudits);
    }
}
