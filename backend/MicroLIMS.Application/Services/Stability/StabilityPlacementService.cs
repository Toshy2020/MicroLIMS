using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record PlaceStabilityRequest(int BatchId, int StudyConditionId, int EquipmentId, int Units, DateOnly PlacementDate);
public sealed record MoveStabilityUnitsRequest(int FromEquipmentId, int ToEquipmentId, int Units, string Reason);
public sealed record ChamberStock(int EquipmentId, long UnitsPlaced, long UnitsPulled, long UnitsMovedIn, long UnitsMovedOut, long UnitsLeft);
public sealed record StabilityInventory(int PlacementId, uint Version, int BatchId, int StudyConditionId, long UnitsPlaced,
    long UnitsPulled, long UnitsMoved, long UnitsLeft, long UnitsNeeded, long Shortfall, IReadOnlyList<ChamberStock> Chambers,
    IReadOnlyList<StabilityPullResponse> Pulls, IReadOnlyList<StabilitySignature> Signatures)
{
    public DateOnly? PlacementDate { get; init; }
}

public sealed class StabilityPlacementService(IMicroLimsDbContext db, StabilityAccess access, ChamberService chambers,
    StabilityProtocolService protocols, ILabClock clock)
{
    public Task<StabilityPlacementResponse> PlaceAsync(int protocolId, PlaceStabilityRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityPull, async () =>
        {
            var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved);
            var condition = await db.StabilityStudyConditions.AsNoTracking()
                .SingleOrDefaultAsync(c => c.Id == request.StudyConditionId && c.ProtocolId == protocolId, ct)
                ?? throw Missing("study condition");
            if (!await db.StabilityBatches.AnyAsync(b => b.Id == request.BatchId && b.ProtocolId == protocolId, ct))
                throw Missing("study batch");
            RequireState(!await protocols.IsDiscontinuedAsync(protocolId, request.BatchId, request.StudyConditionId, ct));
            if (await db.StabilityPlacements.AnyAsync(p => p.BatchId == request.BatchId && p.StudyConditionId == request.StudyConditionId, ct))
                throw new BusinessRuleException(MessageCodes.StabilityPlacementAlreadyExists, "This batch and condition already have a placement.");

            if (request.PlacementDate == default || request.PlacementDate > clock.LabToday)
                throw StabilityProtocolService.Invalid("Provide a placement date on or before today.");
            var chamber = await chambers.LoadAsync(request.EquipmentId, actor, SectionAccess.Write, ct);
            RequireChamberSection(chamber.SectionId, protocol.SectionId);
            await chambers.RequireConditionAsync(chamber.Id, condition.StorageConditionId, request.PlacementDate, ct);
            if (!EquipmentCalibration.IsCurrent(chamber, clock.UtcNow.UtcDateTime))
                throw new BusinessRuleException(MessageCodes.StabilityCalibrationExpired, "The chamber's calibration has expired.");

            var activePoints = await db.StabilityTimePoints.AsNoTracking()
                .Where(p => p.StudyConditionId == condition.Id && !p.IsRemoved).ToListAsync(ct);
            RequireState(activePoints.Count > 0);
            RequireUnits(request.Units, activePoints.Sum(p => (long)p.UnitsRequired + condition.UnitsPerPullSpare));
            var placement = new StabilityPlacement
            {
                ProtocolId = protocol.Id, BatchId = request.BatchId, StudyConditionId = condition.Id,
                EquipmentId = chamber.Id, Units = request.Units, PlacementDate = request.PlacementDate
            };
            db.StabilityPlacements.Add(placement);
            await db.SaveChangesAsync(ct);
            await StabilitySchedule.AddPullsAsync(db, placement, activePoints, ct);
            await db.SaveChangesAsync(ct);
            return StabilityPlacementResponse.From(placement);
        }, ct);

    public Task<StabilityMoveResponse> MoveUnitsAsync(int placementId, MoveStabilityUnitsRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityPull, async () =>
        {
            var (placement, protocol) = await LoadPlacementAsync(placementId, actor, ct);
            access.RequireVersion(placement);
            var reason = RequiredText(request.Reason, 4000, "move reason");
            if (request.FromEquipmentId == request.ToEquipmentId || request.Units <= 0)
                throw StabilityProtocolService.Invalid("Provide a positive number of units and two different chambers.");
            var from = await chambers.LoadAsync(request.FromEquipmentId, actor, SectionAccess.Write, ct);
            var to = await chambers.LoadAsync(request.ToEquipmentId, actor, SectionAccess.Write, ct);
            var conditionId = await db.StabilityStudyConditions.AsNoTracking().Where(c => c.Id == placement.StudyConditionId)
                .Select(c => c.StorageConditionId).SingleAsync(ct);
            RequireChamberSection(from.SectionId, protocol.SectionId);
            RequireChamberSection(to.SectionId, protocol.SectionId);
            await chambers.RequireConditionAsync(to.Id, conditionId, clock.LabToday, ct);
            if (!EquipmentCalibration.IsCurrent(to, clock.UtcNow.UtcDateTime))
                throw new BusinessRuleException(MessageCodes.StabilityCalibrationExpired, "The destination chamber's calibration has expired.");
            var available = await chambers.UnitsInChamberAsync(placement, from.Id, ct);
            RequireUnits(available, request.Units);
            var move = new StabilityUnitMove
            {
                PlacementId = placement.Id, FromEquipmentId = from.Id, ToEquipmentId = to.Id, Units = request.Units,
                Reason = reason, MovedByUserId = actor, MovedAtUtc = clock.UtcNow.UtcDateTime
            };
            db.StabilityUnitMoves.Add(move);
            db.SetNextAuditReason(move, reason);
            TouchInventory(placement);
            await db.SaveChangesAsync(ct);
            return StabilityMoveResponse.From(move, placement.Version);
        }, ct);

    public Task<IReadOnlyList<StabilityInventory>> GetInventoryAsync(int protocolId, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, () => ReadInventoryAsync(protocolId, actor, ct), ct);

    internal async Task<IReadOnlyList<StabilityInventory>> ReadInventoryAsync(int protocolId, int actor, CancellationToken ct)
    {
        var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
        var today = clock.LabToday;
        var inventory = await (from p in db.StabilityPlacements.AsNoTracking()
                               join c in db.StabilityStudyConditions.AsNoTracking() on p.StudyConditionId equals c.Id
                               where p.ProtocolId == protocolId
                               orderby p.Id
                               select new { Placement = p, c.UnitsPerPullSpare }).ToListAsync(ct);
        var ids = inventory.Select(i => i.Placement.Id).ToArray();
        var pulls = await (from p in db.StabilityPulls.AsNoTracking()
                           join point in db.StabilityTimePoints.AsNoTracking() on p.TimePointId equals point.Id
                           where ids.Contains(p.PlacementId)
                           orderby p.TargetDate, p.Id
                           select new { Pull = p, point.UnitsRequired }).ToListAsync(ct);
        var moves = await db.StabilityUnitMoves.AsNoTracking().Where(m => ids.Contains(m.PlacementId)).ToListAsync(ct);
        var pullIds = pulls.Select(p => p.Pull.Id).ToList();
        // G89: the sample of every pull (is it voided?) and, for a replacement, the sample it replaces.
        var sampleIds = pulls.SelectMany(p => new[] { p.Pull.SampleId }).OfType<int>().Distinct().ToArray();
        var samples = await db.Samples.AsNoTracking().IgnoreQueryFilters().Where(s => sampleIds.Contains(s.Id))
            .Select(s => new { s.Id, s.ReferenceNumber, s.Status }).ToDictionaryAsync(s => s.Id, ct);
        var stops = await db.StabilityDiscontinuations.AsNoTracking().Where(s => s.ProtocolId == protocolId)
            .Select(s => new { s.BatchId, s.StudyConditionId }).ToListAsync(ct);
        var reportIssued = await db.StabilityReports.AsNoTracking().AnyAsync(r => r.ProtocolId == protocolId && r.IssuedAtUtc != null, ct);
        // D2: a pull is also awaiting replacement when the retest sample its result would use was voided.
        var retestUse = await StabilityRetests.ResolveAsync(db,
            pulls.Where(p => p.Pull.SampleId.HasValue).Select(p => (p.Pull.SampleId.GetValueOrDefault(), p.Pull.TimePointId)).ToList(), ct);
        var signed = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == nameof(StabilityPull) && pullIds.Contains(s.EntityId))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new StabilitySignature(s.Id, s.EntityType, s.EntityId, s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature, s.Comment))
            .ToListAsync(ct);
        var signatures = signed.ToLookup(s => s.EntityId);
        var pullsByPlacement = pulls.ToLookup(p => p.Pull.PlacementId);
        var movesByPlacement = moves.ToLookup(m => m.PlacementId);
        return inventory.Select(entry =>
        {
            var placement = entry.Placement;
            var placementPulls = pullsByPlacement[placement.Id].ToList();
            var withdrawals = placementPulls.Where(p => p.Pull.Status == StabilityPullStatus.Pulled)
                .ToLookup(p => p.Pull.EquipmentId ?? placement.EquipmentId);
            var placementMoves = movesByPlacement[placement.Id].ToList();
            var equipmentIds = placementMoves.Select(m => m.ToEquipmentId).Append(placement.EquipmentId).Distinct();
            var stock = equipmentIds.Select(id =>
            {
                var placed = id == placement.EquipmentId ? placement.Units : 0;
                var pulled = withdrawals[id].Sum(p => (long?)p.Pull.UnitsTaken ?? 0);
                var received = placementMoves.Where(m => m.ToEquipmentId == id).Sum(m => (long)m.Units);
                var moved = placementMoves.Where(m => m.FromEquipmentId == id).Sum(m => (long)m.Units);
                return new ChamberStock(id, placed, pulled, received, moved, placed + received - moved - pulled);
            }).ToList();
            var discontinued = stops.Any(s => (s.BatchId == null || s.BatchId == placement.BatchId)
                && (s.StudyConditionId == null || s.StudyConditionId == placement.StudyConditionId));
            var awaiting = placementPulls.Where(p => !discontinued && p.Pull.Status == StabilityPullStatus.Pulled
                && !placementPulls.Any(r => r.Pull.ReplacesPullId == p.Pull.Id)
                && (samples.GetValueOrDefault(p.Pull.SampleId ?? 0)?.Status == SampleStatus.Voided
                    || (p.Pull.SampleId is int origin && retestUse.GetValueOrDefault((origin, p.Pull.TimePointId))?.VoidedSampleId is not null)));
            // M3: a voided pull awaiting replacement still needs its units (a time-zero link takes none); a discontinued
            // placement refuses the replacement, so it needs none.
            var required = placementPulls.Where(p => p.Pull.Status == StabilityPullStatus.Scheduled).Concat(awaiting)
                .Sum(p => (long)p.UnitsRequired + entry.UnitsPerPullSpare);
            var left = stock.Sum(s => s.UnitsLeft);
            var byId = placementPulls.ToDictionary(p => p.Pull.Id);
            return new StabilityInventory(placement.Id, placement.Version, placement.BatchId, placement.StudyConditionId,
                placement.Units, stock.Sum(s => s.UnitsPulled), stock.Sum(s => s.UnitsMovedOut), left, required,
                Math.Max(0, required - left), stock, placementPulls.Select(p =>
                {
                    var response = StabilityPullResponse.From(p.Pull, protocol.Status, today);
                    var own = p.Pull.SampleId is int sampleId ? samples.GetValueOrDefault(sampleId) : null;
                    var earlier = p.Pull.ReplacesPullId is int replaced && byId.TryGetValue(replaced, out var before)
                        ? before.Pull.SampleId is int earlierId ? samples.GetValueOrDefault(earlierId) : null : null;
                    var replacedByOther = placementPulls.Any(r => r.Pull.ReplacesPullId == p.Pull.Id);
                    var ownVoided = own?.Status == SampleStatus.Voided
                        && p.Pull.Status is StabilityPullStatus.Pulled or StabilityPullStatus.LinkedTimeZero;
                    var retest = !ownVoided && p.Pull.Status is StabilityPullStatus.Pulled or StabilityPullStatus.LinkedTimeZero
                        && p.Pull.SampleId is int originId ? retestUse.GetValueOrDefault((originId, p.Pull.TimePointId)) : null;
                    var retestVoided = retest?.VoidedSampleId is not null;
                    var voided = ownVoided;
                    var eligible = (ownVoided || retestVoided) && !replacedByOther;
                    var blocked = eligible
                        ? StabilityPullEligibility.ReplaceBlockedReason(p.Pull, protocol.Status, discontinued, reportIssued, today) : null;
                    return response with
                    {
                        SampleReference = own?.ReferenceNumber, SampleVoided = voided, IsReplaced = replacedByOther,
                        RetestSampleVoided = retestVoided, VoidedRetestReference = retest?.VoidedSampleReference,
                        ReplacedByPullId = placementPulls.FirstOrDefault(r => r.Pull.ReplacesPullId == p.Pull.Id)?.Pull.Id,
                        ReplacesRetestReference = p.Pull.ReplacesPullId is int before2 && byId.TryGetValue(before2, out var prior)
                            && earlier?.Status != SampleStatus.Voided && prior.Pull.SampleId is int priorSample
                            ? retestUse.GetValueOrDefault((priorSample, prior.Pull.TimePointId))?.VoidedSampleReference : null,
                        ReplacesSampleId = earlier?.Id, ReplacesSampleReference = earlier?.ReferenceNumber,
                        CanReplaceVoided = eligible && blocked is null,
                        ReplaceNeedsLateReason = eligible && blocked is null && p.Pull.Status == StabilityPullStatus.Pulled && today > p.Pull.WindowEnd,
                        CanCloseMissed = eligible && StabilityPullEligibility.CloseMissedBlockedReason(protocol.Status, reportIssued) is null,
                        ReplaceBlockedReason = blocked
                    };
                }).ToList(),
                placementPulls.SelectMany(p => signatures[p.Pull.Id]).ToList()) { PlacementDate = placement.PlacementDate };
        }).ToList();
    }

    internal async Task<(StabilityPlacement Placement, StabilityProtocol Protocol)> LoadPlacementAsync(int id, int actor, CancellationToken ct)
    {
        var placement = await db.StabilityPlacements.AsTracking().SingleOrDefaultAsync(p => p.Id == id, ct) ?? throw Missing("placement");
        var protocol = await access.ProtocolAsync(placement.ProtocolId, actor, SectionAccess.Write, ct);
        return (placement, protocol);
    }

    private static void RequireChamberSection(int chamberSectionId, int protocolSectionId)
    {
        if (chamberSectionId != protocolSectionId)
            throw new BusinessRuleException(MessageCodes.StabilityChamberSectionMismatch,
                "Choose a chamber in the protocol's laboratory section.");
    }

    internal Task<bool> IsDiscontinuedAsync(StabilityPlacement placement, CancellationToken ct) =>
        protocols.IsDiscontinuedAsync(placement.ProtocolId, placement.BatchId, placement.StudyConditionId, ct);

    internal void TouchInventory(StabilityPlacement placement) =>
        db.Entry(placement).Property(p => p.Units).IsModified = true;

    internal static void RequireUnits(long available, long required)
    {
        if (available >= required) return;
        var shortfall = required - available;
        throw new BusinessRuleException(MessageCodes.StabilityInsufficientUnits,
            $"Only {available} units are available, {required} are required (short by {shortfall}).",
            new Dictionary<string, string>
            {
                ["available"] = available.ToString(CultureInfo.InvariantCulture),
                ["required"] = required.ToString(CultureInfo.InvariantCulture),
                ["shortfall"] = shortfall.ToString(CultureInfo.InvariantCulture)
            });
    }
}
