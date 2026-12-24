using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record ExcursionRequest(int EquipmentId, DateTimeOffset FromUtc, DateTimeOffset ToUtc,
    decimal ExtremeValue, string Description);

public sealed record StabilityExcursionResponse(int Id, int DeviationRecordId, IReadOnlyList<int> ProtocolIds);

public sealed class StabilityDeviationService(IMicroLimsDbContext db, StabilityAccess access, ChamberService chambers,
    ReferenceNumberGenerator numbers, ILabClock clock, IStabilityNotifier notifier)
{
    public const string MissedProcessName = "StabilityPullWorker";

    internal async Task<int> MarkMissedAsync(CancellationToken ct)
    {
        var oldUser = db.CurrentUserId;
        var oldProcess = db.CurrentSystemProcessName;
        db.CurrentUserId = null;
        db.CurrentSystemProcessName = MissedProcessName;
        try
        {
            return await UnitOfWork.RunAsync(db, async () =>
            {
                await LockWritesAsync(db, ct);
                var today = clock.LabToday;
                var now = clock.UtcNow.UtcDateTime;
                var missed = await (from pull in db.StabilityPulls.AsNoTracking()
                                    join placement in db.StabilityPlacements.AsNoTracking() on pull.PlacementId equals placement.Id
                                    join protocol in db.StabilityProtocols.AsNoTracking() on placement.ProtocolId equals protocol.Id
                                    join batch in db.StabilityBatches.AsNoTracking() on placement.BatchId equals batch.Id
                                    join point in db.StabilityTimePoints.AsNoTracking() on pull.TimePointId equals point.Id
                                    join study in db.StabilityStudyConditions.AsNoTracking() on placement.StudyConditionId equals study.Id
                                    join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                                    where pull.Status == StabilityPullStatus.Scheduled && pull.WindowEnd < today
                                        && pull.DeviationRecordId == null
                                    orderby pull.Id
                                    select new { PullId = pull.Id, pull.WindowEnd, placement.EquipmentId, protocol.Id, protocol.Number,
                                        protocol.ItemId, protocol.SectionId, batch.BatchNumber, point.Months, condition.Code })
                    .ToListAsync(ct);
                var pullIds = missed.Select(m => m.PullId).ToArray();
                var pulls = pullIds.Length == 0
                    ? new Dictionary<int, StabilityPull>()
                    : await db.StabilityPulls.AsTracking().Where(p => pullIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id, ct);
                foreach (var row in missed)
                {
                    var pull = pulls[row.PullId];
                    var description = FormattableString.Invariant(
                        $"Stability pull {pull.Id} for {row.Number}, {row.Code}, {row.Months} M, batch {row.BatchNumber}, was not performed by {row.WindowEnd:yyyy-MM-dd}.");
                    var title = FormattableString.Invariant(
                        $"Missed stability pull {row.Number} {row.Code} {row.Months} M, batch {row.BatchNumber}");
                    var deviation = await RaiseAsync(title, description, row.SectionId, now, now, null, MissedProcessName,
                        [(QualityLinkTargetType.Item, row.ItemId), (QualityLinkTargetType.StabilityProtocol, row.Id),
                            (QualityLinkTargetType.Equipment, row.EquipmentId)], ct);
                    pull.Status = StabilityPullStatus.Missed;
                    pull.DeviationRecordId = deviation.Id;
                    db.SetNextAuditReason(pull, description);
                    db.AfterCommit(() => notifier.NotifyAsync(deviation.Id));
                    await db.SaveChangesAsync(ct);
                }
                return missed.Count;
            }, ct);
        }
        finally
        {
            db.CurrentUserId = oldUser;
            db.CurrentSystemProcessName = oldProcess;
        }
    }

    // G89: the deviation of a replacement pulled after its window, or of a time point closed as missed because no
    // replacement is possible. Raised in the caller's transaction like the missed-pull deviation; the caller links it.
    internal async Task<int> RaiseReplacementAsync(StabilityPull voided, bool closedAsMissed, string reason, int actor, CancellationToken ct)
    {
        var row = await (from placement in db.StabilityPlacements.AsNoTracking()
                         join protocol in db.StabilityProtocols.AsNoTracking() on placement.ProtocolId equals protocol.Id
                         join batch in db.StabilityBatches.AsNoTracking() on placement.BatchId equals batch.Id
                         join point in db.StabilityTimePoints.AsNoTracking() on voided.TimePointId equals point.Id
                         join study in db.StabilityStudyConditions.AsNoTracking() on placement.StudyConditionId equals study.Id
                         join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                         where placement.Id == voided.PlacementId
                         select new { placement.EquipmentId, protocol.Id, protocol.Number, protocol.ItemId, protocol.SectionId,
                             batch.BatchNumber, point.Months, condition.Code }).SingleAsync(ct);
        var sample = voided.SampleId is int sampleId
            ? await db.Samples.AsNoTracking().Where(s => s.Id == sampleId).Select(s => s.ReferenceNumber).SingleOrDefaultAsync(ct)
            : null;
        // Say which sample was really voided: the pulled sample, or the retest the report would use.
        var ownVoided = voided.SampleId is int own && await db.Samples.AsNoTracking().IgnoreQueryFilters()
            .AnyAsync(s => s.Id == own && s.Status == SampleStatus.Voided, ct);
        var retest = ownVoided || voided.SampleId is not int origin ? null
            : (await StabilityRetests.ResolveAsync(db, [(origin, voided.TimePointId)], ct)).GetValueOrDefault((origin, voided.TimePointId))?.VoidedSampleReference;
        var now = clock.UtcNow.UtcDateTime;
        var what = FormattableString.Invariant(
            $"{row.Number}, {row.Code}, {row.Months} M, batch {row.BatchNumber} (pull {voided.Id}, sample {sample})");
        var title = closedAsMissed
            ? FormattableString.Invariant($"Stability time point closed as missed {row.Number} {row.Code} {row.Months} M, batch {row.BatchNumber}")
            : FormattableString.Invariant($"Late replacement of a voided stability sample {row.Number} {row.Code} {row.Months} M, batch {row.BatchNumber}");
        if (reason.Length > StabilityPullService.MaxReasonLength)
            throw new BusinessRuleException(MessageCodes.StabilityReasonTooLong, "The reason is too long.",
                new Dictionary<string, string> { ["max"] = StabilityPullService.MaxReasonLength.ToString(CultureInfo.InvariantCulture) });
        var description = closedAsMissed
            ? $"{VoidedText(what, retest, sample)} and no replacement is possible. The time point is closed as missed. Reason: {reason}"
            : FormattableString.Invariant($"{VoidedText(what, retest, sample)}. The replacement was pulled after the window ended on {voided.WindowEnd:yyyy-MM-dd}. Reason: {reason}");
        var deviation = await RaiseAsync(title, description, row.SectionId, now, now, actor, null,
            [(QualityLinkTargetType.Item, row.ItemId), (QualityLinkTargetType.StabilityProtocol, row.Id),
                (QualityLinkTargetType.Equipment, row.EquipmentId)], ct);
        db.AfterCommit(() => notifier.NotifyAsync(deviation.Id));
        return deviation.Id;
    }

    private static string VoidedText(string what, string? retest, string? sample) =>
        retest is null ? $"The sample of stability pull {what} was voided"
            : $"Retest sample {retest} of sample {sample} of stability pull {what} was voided";

    public Task<StabilityExcursionResponse> RecordExcursionAsync(ExcursionRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityPull, async () =>
        {
            var chamber = await chambers.LoadAsync(request.EquipmentId, actor, SectionAccess.Write, ct);
            var from = request.FromUtc.UtcDateTime;
            var to = request.ToUtc.UtcDateTime;
            var now = clock.UtcNow.UtcDateTime;
            if (from == default || from > to || to > now)
                throw StabilityProtocolService.Invalid("Provide a valid excursion period ending at or before the current time.");
            var description = RequiredText(request.Description, 4000, "excursion description");
            var protocolIds = await AffectedProtocolsAsync(chamber.Id, chamber.SectionId, from, to, ct);
            var deviation = await RaiseAsync($"Stability chamber excursion {chamber.Code}", description,
                chamber.SectionId, from, now, actor, null,
                protocolIds.Select(id => (QualityLinkTargetType.StabilityProtocol, id))
                    .Append((QualityLinkTargetType.Equipment, chamber.Id)), ct);
            var excursion = new ChamberExcursion
            {
                EquipmentId = chamber.Id, FromUtc = from, ToUtc = to, ExtremeValue = request.ExtremeValue,
                Description = description, RecordedByUserId = actor, RecordedAtUtc = now, DeviationRecordId = deviation.Id
            };
            db.ChamberExcursions.Add(excursion);
            db.SetNextAuditReason(excursion, description);
            db.AfterCommit(() => notifier.NotifyAsync(deviation.Id));
            await db.SaveChangesAsync(ct);
            return new StabilityExcursionResponse(excursion.Id, deviation.Id, protocolIds);
        }, ct);

    private async Task<int[]> AffectedProtocolsAsync(int equipmentId, int sectionId, DateTime from, DateTime to, CancellationToken ct)
    {
        var lastDate = DateOnly.FromDateTime(clock.ToLabLocal(to));
        var candidates = await (from placement in db.StabilityPlacements.AsNoTracking()
                                join protocol in db.StabilityProtocols.AsNoTracking() on placement.ProtocolId equals protocol.Id
                                where protocol.SectionId == sectionId && placement.PlacementDate <= lastDate
                                    && (placement.EquipmentId == equipmentId || db.StabilityUnitMoves.Any(m =>
                                        m.PlacementId == placement.Id && m.ToEquipmentId == equipmentId && m.MovedAtUtc <= to))
                                select new { placement.Id, placement.ProtocolId, placement.EquipmentId,
                                    placement.PlacementDate, placement.Units }).ToListAsync(ct);
        var ids = candidates.Select(p => p.Id).ToArray();
        var moves = db.StabilityUnitMoves.AsNoTracking()
            .Where(m => ids.Contains(m.PlacementId) && m.MovedAtUtc <= to
                && (m.ToEquipmentId == equipmentId || m.FromEquipmentId == equipmentId))
            .Select(m => new StockChange(m.PlacementId, m.MovedAtUtc, m.ToEquipmentId == equipmentId ? m.Units : -m.Units));
        var pulls = from p in db.StabilityPulls.AsNoTracking()
                    join placement in db.StabilityPlacements.AsNoTracking() on p.PlacementId equals placement.Id
                    where ids.Contains(p.PlacementId) && p.Status == StabilityPullStatus.Pulled && p.PulledAtUtc.HasValue
                        && p.PulledAtUtc <= to && (p.EquipmentId ?? placement.EquipmentId) == equipmentId
                    select new StockChange(p.PlacementId, p.PulledAtUtc.GetValueOrDefault(), -(p.UnitsTaken ?? 0));
        var changes = (await moves.ToListAsync(ct)).Concat(await pulls.ToListAsync(ct)).ToLookup(e => e.PlacementId);

        return candidates.Where(p =>
        {
            var entries = changes[p.Id];
            if (p.EquipmentId == equipmentId)
                entries = entries.Append(new(p.Id, StabilityReminders.LabMidnightUtc(p.PlacementDate, clock.LabTimeZone), p.Units));
            var balance = entries.Where(e => e.At <= from).Sum(e => (long)e.Delta);
            if (balance > 0) return true;
            foreach (var group in entries.Where(e => e.At > from && e.At <= to).GroupBy(e => e.At).OrderBy(g => g.Key))
            {
                balance += group.Sum(e => (long)e.Delta);
                if (balance > 0) return true;
            }
            return false;
        }).Select(p => p.ProtocolId).Distinct().Order().ToArray();
    }

    private sealed record StockChange(int PlacementId, DateTime At, int Delta);

    private async Task<QualityRecord> RaiseAsync(string title, string description, int sectionId, DateTime occurred, DateTime now,
        int? actor, string? process, IEnumerable<(QualityLinkTargetType Type, int Id)> links, CancellationToken ct)
    {
        var record = new QualityRecord
        {
            Number = await numbers.GenerateQualityNumberAsync(QualityRecordType.Deviation, ct),
            Type = QualityRecordType.Deviation, Title = title.Length <= 200 ? title : title[..200],
            Description = description, SectionId = sectionId, RaisedByUserId = actor,
            RaisedBySystemProcess = process, RaisedAtUtc = now,
            DeviationDetail = new() { Status = QualityDeviationStatus.Raised, OccurredAtUtc = occurred },
            Links = links.Select(link => new QualityRecordLink
            {
                TargetType = link.Type, TargetId = link.Id, AddedByUserId = actor, AddedAtUtc = now
            }).ToList()
        };
        db.QualityRecords.Add(record);
        await db.SaveChangesAsync(ct);
        return record;
    }
}
