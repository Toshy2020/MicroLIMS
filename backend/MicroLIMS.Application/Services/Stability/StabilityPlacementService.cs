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
            var required = placementPulls.Where(p => p.Pull.Status == StabilityPullStatus.Scheduled)
                .Sum(p => (long)p.UnitsRequired + entry.UnitsPerPullSpare);
            var left = stock.Sum(s => s.UnitsLeft);
            return new StabilityInventory(placement.Id, placement.Version, placement.BatchId, placement.StudyConditionId,
                placement.Units, stock.Sum(s => s.UnitsPulled), stock.Sum(s => s.UnitsMovedOut), left, required,
                Math.Max(0, required - left), stock, placementPulls.Select(p => StabilityPullResponse.From(p.Pull, protocol.Status, today)).ToList(),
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
