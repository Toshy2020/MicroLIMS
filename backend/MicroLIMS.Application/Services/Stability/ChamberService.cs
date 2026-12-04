using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record AssignChamberRequest(int StorageConditionId);

public sealed class ChamberService(IMicroLimsDbContext db, StabilityAccess access, ILabClock clock)
{
    public Task<ChamberAssignmentResponse> AssignAsync(int equipmentId, AssignChamberRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var chamber = await LoadAsync(equipmentId, actor, SectionAccess.Configure, ct);
            access.RequireVersion(chamber);
            var prior = await db.ChamberConditionAssignments.AsTracking()
                .SingleOrDefaultAsync(a => a.EquipmentId == equipmentId && a.ToUtc == null, ct);
            if (prior?.StorageConditionId == request.StorageConditionId)
                return ChamberAssignmentResponse.From(prior, chamber.Version);

            if (!await db.StorageConditions.AnyAsync(c => c.Id == request.StorageConditionId && c.IsActive, ct))
                throw new BusinessRuleException(MessageCodes.StabilityConditionInvalid, "Choose an active storage condition.");

            var stock = await (from placement in db.StabilityPlacements.AsNoTracking()
                               join condition in db.StabilityStudyConditions.AsNoTracking() on placement.StudyConditionId equals condition.Id
                               where condition.StorageConditionId != request.StorageConditionId &&
                                   (placement.EquipmentId == equipmentId ||
                                    db.StabilityUnitMoves.Any(m => m.PlacementId == placement.Id && m.ToEquipmentId == equipmentId))
                               select placement).ToListAsync(ct);
            foreach (var placement in stock)
            {
                if (await UnitsInChamberAsync(placement, equipmentId, ct) > 0)
                    throw new BusinessRuleException(MessageCodes.StabilityChamberOccupied, "This chamber contains units assigned to another condition.");
            }

            var now = clock.UtcNow.UtcDateTime;
            if (prior is not null)
            {
                prior.ToUtc = now;
                await db.SaveChangesAsync(ct);
            }

            var assignment = new ChamberConditionAssignment
            {
                EquipmentId = equipmentId, StorageConditionId = request.StorageConditionId, FromUtc = now
            };
            db.ChamberConditionAssignments.Add(assignment);
            db.Entry(chamber).Property(e => e.Type).IsModified = true;
            await db.SaveChangesAsync(ct);
            return ChamberAssignmentResponse.From(assignment, chamber.Version);
        }, ct);

    internal async Task<Equipment> LoadAsync(int equipmentId, int actor, SectionAccess scope, CancellationToken ct)
    {
        var equipment = await db.Equipment.AsTracking().SingleOrDefaultAsync(e => e.Id == equipmentId, ct)
            ?? throw Missing("chamber");
        await access.RequireSectionAsync(actor, equipment.SectionId, scope, ct);
        if (equipment.Type != EquipmentType.StabilityChamber)
            throw new BusinessRuleException(MessageCodes.StabilityChamberRequired, "Choose a stability chamber.");
        return equipment;
    }

    internal async Task RequireConditionAsync(int equipmentId, int storageConditionId, DateOnly date, CancellationToken ct)
    {
        var assignments = await db.ChamberConditionAssignments.AsNoTracking().Where(a => a.EquipmentId == equipmentId)
            .OrderByDescending(a => a.FromUtc).ThenByDescending(a => a.Id).ToListAsync(ct);
        var current = assignments.FirstOrDefault();
        var onDate = assignments.FirstOrDefault(a => DateOnly.FromDateTime(clock.ToLabLocal(a.FromUtc)) <= date);
        if (current?.ToUtc is not null || current?.StorageConditionId != storageConditionId || onDate?.Id != current?.Id)
            throw new BusinessRuleException(MessageCodes.StabilityChamberConditionMismatch, "The chamber is not assigned to this storage condition.");
    }

    internal async Task<int> UnitsInChamberAsync(StabilityPlacement placement, int equipmentId, CancellationToken ct)
    {
        var moves = db.StabilityUnitMoves.AsNoTracking().Where(m => m.PlacementId == placement.Id);
        var received = await moves.Where(m => m.ToEquipmentId == equipmentId).SumAsync(m => (long)m.Units, ct);
        var movedOut = await moves.Where(m => m.FromEquipmentId == equipmentId).SumAsync(m => (long)m.Units, ct);
        var pulled = await db.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == placement.Id && p.Status == StabilityPullStatus.Pulled
                && (p.EquipmentId ?? placement.EquipmentId) == equipmentId).SumAsync(p => (long?)p.UnitsTaken, ct) ?? 0;
        return checked((int)((placement.EquipmentId == equipmentId ? placement.Units : 0) + received - movedOut - pulled));
    }
}
