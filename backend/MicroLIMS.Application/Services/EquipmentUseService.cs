using System.Globalization;
using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services;

public enum EquipmentActivityKind { Incubation, IdentityConfirmation, MediaLot, VialBatch, Run }

public enum EquipmentActivityEntityType { Sample, Media, Cryovial, HplcRun, IcpRun }

// Null means "not recorded". A name, a date or an end that nobody recorded is never filled in.
public record EquipmentActivityDto(
    int ActivityId,
    EquipmentActivityKind Kind,
    string? ItemName,
    string ItemCode,
    string? MediaName,
    string? MediaLot,
    int? Quantity,
    MediaStorageForm? QuantityForm,
    DateTime? StartedOn,
    string? StartedBy,
    DateTime? PlannedEnd,
    bool RemovalNotRecorded,
    DateTime? EndedOn,
    string? EndedBy,
    int? EntityId,
    EquipmentActivityEntityType? EntityType);

public record EquipmentActivityHistoryDto(List<EquipmentActivityDto> Items, bool Truncated);

public record EquipmentInUseKindDto(EquipmentActivityKind Kind, int Count);

public record EquipmentInUseDto(int EquipmentId, int Total, int RemovalNotRecorded, List<EquipmentInUseKindDto> Kinds);

public record EquipmentPlaceDto(
    int? EquipmentId,
    string? EquipmentCode,
    string? EquipmentName,
    string? Location,
    EquipmentUseStatus? UseStatus,
    EquipmentActivityDto Activity);

public record WhereIsItResultDto(string SearchTerm, List<EquipmentPlaceDto> Now, List<EquipmentPlaceDto> Earlier, bool Truncated);

// What is in an instrument now, what was in it before, and where an item is.
//
// The register (EquipmentInventory) and the configuration list (Equipment) are two tables. Storage records point
// at the register; incubations, confirmations and runs point at the configuration list. The two are joined by the
// recorded link. Only where neither side has a link are they joined by code (ignoring case), inside one laboratory:
// two laboratories may use the same code for different instruments.
//
// An incubation stays "in use" until its end is recorded or its test is finished. The planned end passing is not a
// removal: the plates may still be inside, so it is reported as "removal not recorded".
public class EquipmentUseService
{
    public const int HistoryCap = 200;
    public const int SearchCap = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly ILabClock _clock;

    public EquipmentUseService(IMicroLimsDbContext db, IUserSectionScopeService scope, ILabClock clock)
    {
        _db = db;
        _scope = scope;
        _clock = clock;
    }

    private DateTime NowUtc => _clock.UtcNow.UtcDateTime;

    private static readonly Expression<Func<Incubation, bool>> IsInside = i =>
        i.CompletedAt == null
        && ((i.TestOrder == null && (i.Media == null || i.Media.Status != MediaStatus.Destroyed))
            || (i.TestOrder != null && i.TestOrder.Status != ApprovalStatus.Approved
                && i.TestOrder.Status != ApprovalStatus.Rejected
                && i.TestOrder.Status != ApprovalStatus.Voided
                && i.TestOrder.Status != ApprovalStatus.Cancelled
                && i.TestOrder.CurrentStep != WorkflowStep.Ready
                && i.TestOrder.CurrentStep != WorkflowStep.Reviewed
                && i.TestOrder.CurrentStep != WorkflowStep.Approved
                && !i.TestOrder.IsSuperseded
                && (i.TestOrder.Sample == null
                    || (i.TestOrder.Sample.Status != SampleStatus.UnderReview
                        && i.TestOrder.Sample.Status != SampleStatus.UnderApproval
                        && i.TestOrder.Sample.Status != SampleStatus.Approved
                        && i.TestOrder.Sample.Status != SampleStatus.Rejected
                        && i.TestOrder.Sample.Status != SampleStatus.Cancelled
                        && i.TestOrder.Sample.Status != SampleStatus.Voided))));

    private static readonly Expression<Func<Incubation, bool>> IsFinished =
        Expression.Lambda<Func<Incubation, bool>>(Expression.Not(IsInside.Body), IsInside.Parameters);

    private static readonly Expression<Func<MediaStorageEntry, bool>> IsStoredMedia = e =>
        e.Quantity > 0 && e.Media!.Status != MediaStatus.Destroyed;

    private static readonly Expression<Func<Cryovial, bool>> IsStoredVial = c => !c.IsDestroyed && c.VialsRemaining > 0;

    // ---------------------------------------------------------------- counts

    // Only instruments with something in use, in a fixed number of queries however long the register is.
    public async Task<List<EquipmentInUseDto>> GetInUseAsync(IReadOnlyList<int>? scope, CancellationToken ct = default)
    {
        var now = NowUtc;
        var register = await _db.EquipmentInventories.AsNoTracking()
            .Where(e => scope == null || (e.SectionId != null && scope.Contains(e.SectionId.Value)))
            .Select(e => new RegisterKey(e.Id, e.Code, e.SectionId))
            .ToListAsync(ct);
        var registerIds = register.Select(e => e.Id).ToHashSet();
        var registerByConfig = (await ConfigurationLinksAsync(register, ct));
        var configIds = registerByConfig.Keys.ToList();

        var counts = new Dictionary<(int EquipmentId, EquipmentActivityKind Kind), int>();
        var notRecorded = new Dictionary<int, int>();
        void Add(int equipmentId, EquipmentActivityKind kind, int count) =>
            counts[(equipmentId, kind)] = counts.GetValueOrDefault((equipmentId, kind)) + count;

        var incubations = await _db.Incubations.AsNoTracking()
            .Where(IsInside)
            .Where(i => i.IncubatorEquipmentId != null && configIds.Contains(i.IncubatorEquipmentId.Value))
            .GroupBy(i => i.IncubatorEquipmentId!.Value)
            .Select(g => new
            {
                ConfigId = g.Key,
                Count = g.Count(),
                Late = g.Count(i => (i.IncubationEndUtc ?? i.ExpectedReadingAt) != null && (i.IncubationEndUtc ?? i.ExpectedReadingAt) <= now)
            })
            .ToListAsync(ct);
        foreach (var x in incubations)
        {
            Add(registerByConfig[x.ConfigId], EquipmentActivityKind.Incubation, x.Count);
            if (x.Late > 0)
                notRecorded[registerByConfig[x.ConfigId]] = notRecorded.GetValueOrDefault(registerByConfig[x.ConfigId]) + x.Late;
        }

        var confirmations = await _db.IdentityConfirmationEntries.AsNoTracking()
            .Where(i => i.IncubationEnd > now && configIds.Contains(i.IncubatorEquipmentId))
            .GroupBy(i => i.IncubatorEquipmentId)
            .Select(g => new { ConfigId = g.Key, Count = g.Count() })
            .ToListAsync(ct);
        foreach (var x in confirmations) Add(registerByConfig[x.ConfigId], EquipmentActivityKind.IdentityConfirmation, x.Count);

        var hplc = await _db.HplcRuns.AsNoTracking()
            .Where(r => r.Status == HplcRunStatus.Open && configIds.Contains(r.EquipmentId))
            .GroupBy(r => r.EquipmentId).Select(g => new { ConfigId = g.Key, Count = g.Count() }).ToListAsync(ct);
        foreach (var x in hplc) Add(registerByConfig[x.ConfigId], EquipmentActivityKind.Run, x.Count);

        var icp = await _db.IcpRuns.AsNoTracking()
            .Where(r => r.Status == IcpRunStatus.Open && configIds.Contains(r.EquipmentId))
            .GroupBy(r => r.EquipmentId).Select(g => new { ConfigId = g.Key, Count = g.Count() }).ToListAsync(ct);
        foreach (var x in icp) Add(registerByConfig[x.ConfigId], EquipmentActivityKind.Run, x.Count);

        var media = await _db.MediaStorageEntries.AsNoTracking()
            .Where(IsStoredMedia)
            .Where(e => e.EquipmentId != null && registerIds.Contains(e.EquipmentId.Value))
            .GroupBy(e => e.EquipmentId!.Value)
            .Select(g => new { EquipmentId = g.Key, Count = g.Count() }).ToListAsync(ct);
        foreach (var x in media) Add(x.EquipmentId, EquipmentActivityKind.MediaLot, x.Count);

        var vials = await _db.Cryovials.AsNoTracking()
            .Where(IsStoredVial)
            .Where(c => c.StorageEquipmentId != null && registerIds.Contains(c.StorageEquipmentId.Value))
            .GroupBy(c => c.StorageEquipmentId!.Value)
            .Select(g => new { EquipmentId = g.Key, Count = g.Count() }).ToListAsync(ct);
        foreach (var x in vials) Add(x.EquipmentId, EquipmentActivityKind.VialBatch, x.Count);

        return counts
            .GroupBy(c => c.Key.EquipmentId)
            .Select(g => new EquipmentInUseDto(
                g.Key,
                g.Sum(c => c.Value),
                notRecorded.GetValueOrDefault(g.Key),
                g.OrderBy(c => c.Key.Kind).Select(c => new EquipmentInUseKindDto(c.Key.Kind, c.Value)).ToList()))
            .OrderBy(e => e.EquipmentId)
            .ToList();
    }

    // ---------------------------------------------------------------- one instrument

    public async Task<List<EquipmentActivityDto>> GetCurrentAsync(int equipmentId, int userId, CancellationToken ct = default)
    {
        var configIds = await OpenInstrumentAsync(equipmentId, userId, ct);
        var now = NowUtc;

        var rows = new List<Row>();
        rows.AddRange(await IncubationRows(_db.Incubations.Where(IsInside)
            .Where(i => i.IncubatorEquipmentId != null && configIds.Contains(i.IncubatorEquipmentId.Value))).ToListAsync(ct));
        rows.AddRange(await ConfirmationRows(_db.IdentityConfirmationEntries
            .Where(i => i.IncubationEnd > now && configIds.Contains(i.IncubatorEquipmentId))).ToListAsync(ct));
        rows.AddRange(await HplcRows(_db.HplcRuns
            .Where(r => r.Status == HplcRunStatus.Open && configIds.Contains(r.EquipmentId))).ToListAsync(ct));
        rows.AddRange(await IcpRows(_db.IcpRuns
            .Where(r => r.Status == IcpRunStatus.Open && configIds.Contains(r.EquipmentId))).ToListAsync(ct));
        rows.AddRange(await MediaRows(_db.MediaStorageEntries.Where(IsStoredMedia)
            .Where(e => e.EquipmentId == equipmentId)).ToListAsync(ct));
        rows.AddRange(await VialRows(_db.Cryovials.Where(IsStoredVial)
            .Where(c => c.StorageEquipmentId == equipmentId)).ToListAsync(ct));

        return await ToActivitiesAsync(rows, inUse: true, ct);
    }

    // Finished use only, newest first. The dates are laboratory days and filter on when the use started.
    public async Task<EquipmentActivityHistoryDto> GetEarlierAsync(
        int equipmentId, int userId, string? itemCode = null, DateOnly? fromDate = null, DateOnly? toDate = null, CancellationToken ct = default)
    {
        var configIds = await OpenInstrumentAsync(equipmentId, userId, ct);
        var now = NowUtc;
        var from = fromDate is { } f ? LabMidnightUtc(f) : DateTime.MinValue;
        var before = toDate is { } t && t < DateOnly.MaxValue ? LabMidnightUtc(t.AddDays(1)) : DateTime.MaxValue;
        var hasFrom = fromDate.HasValue;
        var hasTo = toDate.HasValue;
        var q = itemCode?.Trim().ToLower() ?? string.Empty;
        const int take = HistoryCap + 1;

        var rows = new List<Row>();
        rows.AddRange(await IncubationRows(MatchIncubations(q, _db.Incubations.Where(IsFinished)
                .Where(i => i.IncubatorEquipmentId != null && configIds.Contains(i.IncubatorEquipmentId.Value))
                .Where(i => (!hasFrom || (i.IncubationStartUtc ?? i.StartedAt) >= from) && (!hasTo || (i.IncubationStartUtc ?? i.StartedAt) < before)))
            .OrderByDescending(i => i.IncubationStartUtc ?? i.StartedAt).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        rows.AddRange(await ConfirmationRows(MatchConfirmations(q, _db.IdentityConfirmationEntries
                .Where(i => i.IncubationEnd <= now && configIds.Contains(i.IncubatorEquipmentId))
                .Where(i => (!hasFrom || i.IncubationStart >= from) && (!hasTo || i.IncubationStart < before)))
            .OrderByDescending(i => i.IncubationStart).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        rows.AddRange(await HplcRows(_db.HplcRuns
                .Where(r => r.Status != HplcRunStatus.Open && configIds.Contains(r.EquipmentId))
                .Where(r => q == "" || r.Code.ToLower().Contains(q))
                .Where(r => (!hasFrom || r.StartedAt >= from) && (!hasTo || r.StartedAt < before))
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));
        rows.AddRange(await IcpRows(_db.IcpRuns
                .Where(r => r.Status != IcpRunStatus.Open && configIds.Contains(r.EquipmentId))
                .Where(r => q == "" || r.Code.ToLower().Contains(q))
                .Where(r => (!hasFrom || r.StartedAt >= from) && (!hasTo || r.StartedAt < before))
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));

        var items = await ToActivitiesAsync(rows, inUse: false, ct);
        return new EquipmentActivityHistoryDto(items.Take(HistoryCap).ToList(), items.Count > HistoryCap);
    }

    // ---------------------------------------------------------------- find an item

    // The item's laboratory decides who may find it: the test's laboratory, or the source material's laboratory for
    // media and vials. An incubation with neither can only be found by a holder of Sections.ViewAll (scope == null).
    public async Task<WhereIsItResultDto> WhereIsItAsync(string? query, IReadOnlyList<int>? scope, CancellationToken ct = default)
    {
        var term = query?.Trim() ?? string.Empty;
        if (term.Length == 0) return new WhereIsItResultDto(string.Empty, [], [], false);

        var q = term.ToLower();
        var now = NowUtc;
        const int take = SearchCap + 1;

        IQueryable<Incubation> incubations = MatchIncubations(q, _db.Incubations)
            .Where(i => scope == null
                || (i.TestOrder != null && scope.Contains(i.TestOrder.SectionId))
                || (i.TestOrder == null && i.Media != null && i.Media.Material != null && scope.Contains(i.Media.Material.SectionId)));
        IQueryable<IdentityConfirmationEntry> confirmations = MatchConfirmations(q, _db.IdentityConfirmationEntries)
            .Where(i => scope == null || scope.Contains(i.Cryovial!.Material!.SectionId));
        IQueryable<HplcRun> hplc = _db.HplcRuns.Where(r => r.Code.ToLower().Contains(q) && (scope == null || scope.Contains(r.SectionId)));
        IQueryable<IcpRun> icp = _db.IcpRuns.Where(r => r.Code.ToLower().Contains(q) && (scope == null || scope.Contains(r.SectionId)));

        var inside = new List<Row>();
        inside.AddRange(await IncubationRows(incubations.Where(IsInside)
            .OrderByDescending(i => i.IncubationStartUtc ?? i.StartedAt).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        inside.AddRange(await ConfirmationRows(confirmations.Where(i => i.IncubationEnd > now)
            .OrderByDescending(i => i.IncubationStart).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        inside.AddRange(await HplcRows(hplc.Where(r => r.Status == HplcRunStatus.Open)
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));
        inside.AddRange(await IcpRows(icp.Where(r => r.Status == IcpRunStatus.Open)
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));
        inside.AddRange(await MediaRows(_db.MediaStorageEntries.Where(IsStoredMedia)
            .Where(e => e.Media!.LotNumber.ToLower().Contains(q) || (e.Media.Material != null && e.Media.Material.MaterialName.ToLower().Contains(q)))
            .Where(e => scope == null || (e.Media!.Material != null && scope.Contains(e.Media.Material.SectionId)))
            .OrderByDescending(e => e.CreatedAt).ThenByDescending(e => e.Id).Take(take)).ToListAsync(ct));
        inside.AddRange(await VialRows(_db.Cryovials.Where(IsStoredVial)
            .Where(c => c.StorageEquipmentId != null)
            .Where(c => c.Code.ToLower().Contains(q) || c.OrganismNameSnapshot.ToLower().Contains(q))
            .Where(c => scope == null || (c.Material != null && scope.Contains(c.Material.SectionId)))
            .OrderByDescending(c => c.Id).Take(take)).ToListAsync(ct));

        var finished = new List<Row>();
        finished.AddRange(await IncubationRows(incubations.Where(IsFinished)
            .OrderByDescending(i => i.IncubationStartUtc ?? i.StartedAt).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        finished.AddRange(await ConfirmationRows(confirmations.Where(i => i.IncubationEnd <= now)
            .OrderByDescending(i => i.IncubationStart).ThenByDescending(i => i.Id).Take(take)).ToListAsync(ct));
        finished.AddRange(await HplcRows(hplc.Where(r => r.Status != HplcRunStatus.Open)
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));
        finished.AddRange(await IcpRows(icp.Where(r => r.Status != IcpRunStatus.Open)
            .OrderByDescending(r => r.StartedAt).ThenByDescending(r => r.Id).Take(take)).ToListAsync(ct));

        var places = await PlacesAsync(inside, finished, scope, ct);
        return new WhereIsItResultDto(
            term,
            places.Now.Take(SearchCap).ToList(),
            places.Earlier.Take(SearchCap).ToList(),
            places.Now.Count > SearchCap || places.Earlier.Count > SearchCap);
    }

    // ---------------------------------------------------------------- rows

    private sealed record RegisterKey(int Id, string Code, int? SectionId);

    // One shape for every source, so names, order and wording are decided in one place.
    private sealed class Row
    {
        public int Id { get; init; }
        public EquipmentActivityKind Kind { get; init; }
        public string? ItemName { get; init; }
        public string? ItemCode { get; init; }
        public string? MediaName { get; init; }
        public string? MediaLot { get; init; }
        public int? Quantity { get; init; }
        public MediaStorageForm? Form { get; init; }
        public DateTime? StartedOn { get; init; }
        public int? StartedByUserId { get; init; }
        public DateTime? PlannedEnd { get; init; }
        public DateTime? EndedOn { get; init; }
        public int? EndedByUserId { get; init; }
        public int? EntityId { get; init; }
        public EquipmentActivityEntityType? EntityType { get; init; }
        public int? ConfigId { get; init; }
        public int? RegisterId { get; init; }
        public string? LocationText { get; init; }
    }

    private static IQueryable<Row> IncubationRows(IQueryable<Incubation> source) => source.AsNoTracking().Select(i => new Row
    {
        Id = i.Id,
        Kind = EquipmentActivityKind.Incubation,
        ItemName = i.TestOrder != null && i.TestOrder.Sample != null && i.TestOrder.Sample.Item != null ? i.TestOrder.Sample.Item.Name : null,
        ItemCode = i.TestOrder != null && i.TestOrder.Sample != null ? i.TestOrder.Sample.ReferenceNumber : i.Media != null ? i.Media.LotNumber : null,
        MediaName = i.Media != null && i.Media.Material != null ? i.Media.Material.MaterialName : null,
        MediaLot = i.Media != null ? i.Media.LotNumber : null,
        StartedOn = i.IncubationStartUtc ?? i.StartedAt,
        StartedByUserId = i.StartedByUserId,
        PlannedEnd = i.IncubationEndUtc ?? i.ExpectedReadingAt,
        EndedOn = i.CompletedAt,
        EndedByUserId = i.CompletedByUserId,
        EntityId = i.TestOrder != null ? i.TestOrder.SampleId : i.MediaId,
        EntityType = i.TestOrder != null ? EquipmentActivityEntityType.Sample : i.MediaId != null ? EquipmentActivityEntityType.Media : null,
        ConfigId = i.IncubatorEquipmentId
    });

    // Who started a confirmation is not recorded. Its end is entered by the analyst with the observation.
    private static IQueryable<Row> ConfirmationRows(IQueryable<IdentityConfirmationEntry> source) => source.AsNoTracking().Select(i => new Row
    {
        Id = i.Id,
        Kind = EquipmentActivityKind.IdentityConfirmation,
        ItemName = i.Cryovial!.OrganismNameSnapshot,
        ItemCode = i.Cryovial.Code,
        MediaName = i.Media != null && i.Media.Material != null ? i.Media.Material.MaterialName : null,
        MediaLot = i.Media != null ? i.Media.LotNumber : null,
        StartedOn = i.IncubationStart,
        PlannedEnd = i.IncubationEnd,
        EndedOn = i.IncubationEnd,
        EntityId = i.CryovialId,
        EntityType = EquipmentActivityEntityType.Cryovial,
        ConfigId = i.IncubatorEquipmentId
    });

    private static IQueryable<Row> HplcRows(IQueryable<HplcRun> source) => source.AsNoTracking().Select(r => new Row
    {
        Id = r.Id,
        Kind = EquipmentActivityKind.Run,
        ItemName = r.HplcMethod != null ? r.HplcMethod.Name : null,
        ItemCode = r.Code,
        StartedOn = r.StartedAt,
        StartedByUserId = r.AnalystUserId,
        EndedOn = r.ClosedAt,
        EntityId = r.Id,
        EntityType = EquipmentActivityEntityType.HplcRun,
        ConfigId = r.EquipmentId
    });

    private static IQueryable<Row> IcpRows(IQueryable<IcpRun> source) => source.AsNoTracking().Select(r => new Row
    {
        Id = r.Id,
        Kind = EquipmentActivityKind.Run,
        ItemCode = r.Code,
        StartedOn = r.StartedAt,
        StartedByUserId = r.AnalystUserId,
        EndedOn = r.ClosedAt,
        EntityId = r.Id,
        EntityType = EquipmentActivityEntityType.IcpRun,
        ConfigId = r.EquipmentId
    });

    private static IQueryable<Row> MediaRows(IQueryable<MediaStorageEntry> source) => source.AsNoTracking().Select(e => new Row
    {
        Id = e.Id,
        Kind = EquipmentActivityKind.MediaLot,
        ItemName = e.Media!.Material != null ? e.Media.Material.MaterialName : null,
        ItemCode = e.Media.LotNumber,
        Quantity = e.Quantity,
        Form = e.Form,
        StartedOn = e.CreatedAt,
        StartedByUserId = e.CreatedByUserId,
        EntityId = e.MediaId,
        EntityType = EquipmentActivityEntityType.Media,
        RegisterId = e.EquipmentId,
        LocationText = e.LocationText
    });

    // The date and the person of the storage are not recorded for vials (only of the preparation).
    private static IQueryable<Row> VialRows(IQueryable<Cryovial> source) => source.AsNoTracking().Select(c => new Row
    {
        Id = c.Id,
        Kind = EquipmentActivityKind.VialBatch,
        ItemName = c.OrganismNameSnapshot,
        ItemCode = c.Code,
        Quantity = c.VialsRemaining,
        EntityId = c.Id,
        EntityType = EquipmentActivityEntityType.Cryovial,
        RegisterId = c.StorageEquipmentId
    });

    private static IQueryable<Incubation> MatchIncubations(string q, IQueryable<Incubation> source) => q == string.Empty ? source : source.Where(i =>
        (i.TestOrder != null && i.TestOrder.Sample != null
            && (i.TestOrder.Sample.ReferenceNumber.ToLower().Contains(q)
                || (i.TestOrder.Sample.Item != null && i.TestOrder.Sample.Item.Name.ToLower().Contains(q))))
        || (i.Media != null
            && (i.Media.LotNumber.ToLower().Contains(q)
                || (i.Media.Material != null && i.Media.Material.MaterialName.ToLower().Contains(q)))));

    private static IQueryable<IdentityConfirmationEntry> MatchConfirmations(string q, IQueryable<IdentityConfirmationEntry> source) =>
        q == string.Empty ? source : source.Where(i =>
            i.Cryovial!.Code.ToLower().Contains(q)
            || i.Cryovial.OrganismNameSnapshot.ToLower().Contains(q)
            || (i.Media != null
                && (i.Media.LotNumber.ToLower().Contains(q)
                    || (i.Media.Material != null && i.Media.Material.MaterialName.ToLower().Contains(q)))));

    // ---------------------------------------------------------------- helpers

    private async Task<List<int>> OpenInstrumentAsync(int equipmentId, int userId, CancellationToken ct)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(userId, equipmentId, ct, SectionAccess.Read);
        var key = await _db.EquipmentInventories.AsNoTracking()
            .Where(e => e.Id == equipmentId).Select(e => new RegisterKey(e.Id, e.Code, e.SectionId)).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentPlanEquipmentNotFound, $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });
        return (await ConfigurationLinksAsync([key], ct)).Keys.ToList();
    }

    // Configuration id -> register id.
    private async Task<Dictionary<int, int>> ConfigurationLinksAsync(IReadOnlyCollection<RegisterKey> register, CancellationToken ct)
    {
        var ids = register.Select(e => e.Id).ToHashSet();
        var configured = await _db.Equipment.AsNoTracking().Select(e => new { e.Id, e.Code, e.SectionId, e.EquipmentInventoryId }).ToListAsync(ct);
        var linkedIds = configured.Where(c => c.EquipmentInventoryId.HasValue).Select(c => c.EquipmentInventoryId!.Value).ToHashSet();
        var byCode = register.Where(e => !linkedIds.Contains(e.Id)).ToLookup(e => NormalCode(e.Code));
        var links = new Dictionary<int, int>();
        foreach (var c in configured)
        {
            if (c.EquipmentInventoryId is { } linked)
            {
                if (ids.Contains(linked)) links[c.Id] = linked;
            }
            else if (byCode[NormalCode(c.Code)].Where(e => SameLab(e.SectionId, c.SectionId)).MinBy(e => e.Id) is { } match) links[c.Id] = match.Id;
        }
        return links;
    }

    // An instrument registered before laboratories existed has none; it can only be opened with Sections.ViewAll.
    private static bool SameLab(int? registerSectionId, int configuredSectionId) =>
        registerSectionId is null || registerSectionId == configuredSectionId;

    private static string NormalCode(string code) => code.Trim().ToLowerInvariant();

    private async Task<Dictionary<int, string>> NamesAsync(IEnumerable<Row> rows, CancellationToken ct)
    {
        var ids = rows.SelectMany(r => new[] { r.StartedByUserId, r.EndedByUserId }).Where(i => i.HasValue).Select(i => i!.Value).Distinct().ToList();
        return await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
    }

    private EquipmentActivityDto ToActivity(Row r, bool inUse, IReadOnlyDictionary<int, string> names) => new(
        r.Id, r.Kind, Clean(r.ItemName), r.ItemCode ?? string.Empty, Clean(r.MediaName), Clean(r.MediaLot), r.Quantity, r.Form,
        r.StartedOn,
        r.StartedByUserId is { } s ? names.GetValueOrDefault(s) : null,
        r.PlannedEnd,
        inUse && r.Kind == EquipmentActivityKind.Incubation && r.PlannedEnd <= NowUtc,
        inUse ? null : r.EndedOn,
        inUse || r.EndedByUserId is not { } e ? null : names.GetValueOrDefault(e),
        r.EntityId, r.EntityType);

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text;

    private static IOrderedEnumerable<Row> NewestFirst(IEnumerable<Row> rows) =>
        rows.OrderByDescending(r => r.StartedOn.HasValue).ThenByDescending(r => r.StartedOn).ThenBy(r => r.Kind).ThenByDescending(r => r.Id);

    private async Task<List<EquipmentActivityDto>> ToActivitiesAsync(List<Row> rows, bool inUse, CancellationToken ct)
    {
        var names = await NamesAsync(rows, ct);
        return NewestFirst(rows).Select(r => ToActivity(r, inUse, names)).ToList();
    }

    private async Task<(List<EquipmentPlaceDto> Now, List<EquipmentPlaceDto> Earlier)> PlacesAsync(
        List<Row> inside, List<Row> finished, IReadOnlyList<int>? scope, CancellationToken ct)
    {
        var all = inside.Concat(finished).ToList();
        var names = await NamesAsync(all, ct);
        var today = _clock.LabToday;

        var configIds = all.Where(r => r.ConfigId.HasValue).Select(r => r.ConfigId!.Value).Distinct().ToList();
        var configured = await _db.Equipment.AsNoTracking().Where(e => configIds.Contains(e.Id))
            .Select(e => new { e.Id, e.Code, e.Name, e.Location, e.SectionId, e.EquipmentInventoryId }).ToDictionaryAsync(e => e.Id, ct);
        var registerIds = all.Where(r => r.RegisterId.HasValue).Select(r => r.RegisterId!.Value)
            .Concat(configured.Values.Where(c => c.EquipmentInventoryId.HasValue).Select(c => c.EquipmentInventoryId!.Value)).Distinct().ToList();
        var codes = configured.Values.Where(c => c.EquipmentInventoryId == null).Select(c => c.Code.Trim().ToLower()).Distinct().ToList();
        var register = await _db.EquipmentInventories.AsNoTracking()
            .Where(e => registerIds.Contains(e.Id) || codes.Contains(e.Code.Trim().ToLower())).ToListAsync(ct);
        var byId = register.ToDictionary(e => e.Id);
        var candidateIds = register.Select(e => e.Id).ToList();
        var linkedIds = (await _db.Equipment.AsNoTracking()
            .Where(e => e.EquipmentInventoryId != null && candidateIds.Contains(e.EquipmentInventoryId.Value))
            .Select(e => e.EquipmentInventoryId!.Value).ToListAsync(ct)).ToHashSet();
        var byCode = register.Where(e => !linkedIds.Contains(e.Id)).ToLookup(e => NormalCode(e.Code));

        EquipmentPlaceDto Place(Row r, bool inUse)
        {
            var config = r.ConfigId is { } c ? configured.GetValueOrDefault(c) : null;
            var instrument = r.RegisterId is { } id ? byId.GetValueOrDefault(id)
                : config?.EquipmentInventoryId is { } linked ? byId.GetValueOrDefault(linked)
                : config is not null ? byCode[NormalCode(config.Code)].Where(e => SameLab(e.SectionId, config.SectionId)).MinBy(e => e.Id) : null;
            // Another laboratory's instrument: say where the item is, but give no link and no status.
            var mayOpen = instrument is not null && (scope is null || (instrument.SectionId is { } s && scope.Contains(s)));
            return new EquipmentPlaceDto(
                mayOpen ? instrument!.Id : null,
                instrument?.Code ?? config?.Code,
                instrument?.InstrumentType ?? config?.Name,
                Clean(instrument?.Location ?? config?.Location ?? r.LocationText),
                mayOpen ? instrument!.UseStatusOn(today) : null,
                ToActivity(r, inUse, names));
        }

        return (NewestFirst(inside).Select(r => Place(r, true)).ToList(), NewestFirst(finished).Select(r => Place(r, false)).ToList());
    }

    private DateTime LabMidnightUtc(DateOnly day)
    {
        var local = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        while (_clock.LabTimeZone.IsInvalidTime(local)) local = local.AddMinutes(30); // the clock skips midnight when summer time starts
        return TimeZoneInfo.ConvertTimeToUtc(local, _clock.LabTimeZone);
    }
}
