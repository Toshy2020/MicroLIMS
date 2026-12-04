using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record PullStabilityRequest(int EquipmentId, int UnitsTaken, string? Justification = null, string? Password = null);
public sealed record LinkTimeZeroRequest(int SampleId, string Password);

public sealed class StabilityPullService(IMicroLimsDbContext db, StabilityAccess access, ChamberService chambers,
    StabilityPlacementService placements, IProductWorkflowEngine receipt, IElectronicSignatureService signatures, ILabClock clock, IUserSectionScopeService sections, StabilityDeviationService deviations)
{
    public Task<int> MarkMissedAsync(CancellationToken ct = default) => deviations.MarkMissedAsync(ct);

    public Task<StabilityPullResponse> PullAsync(int id, PullStabilityRequest request, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityPull, async () =>
        {
            var (pull, placement, protocol) = await LoadAsync(id, actor, ct);
            var today = clock.LabToday;
            var blocked = StabilityPullEligibility.BlockedReason(pull, protocol.Status, today);
            if (blocked is not null)
                throw blocked switch
                {
                    MessageCodes.StabilityPullNotOpen => WindowError(blocked, "This pull opens on", pull.WindowStart),
                    MessageCodes.StabilityPullWindowClosed => WindowError(blocked, "This pull was missed on", pull.WindowEnd),
                    MessageCodes.StabilityPullNotScheduled => new BusinessRuleException(blocked, "This pull is not scheduled."),
                    _ => new BusinessRuleException(blocked, "The protocol is not approved.")
                };
            if (request.UnitsTaken <= 0)
                throw StabilityProtocolService.Invalid("Provide a positive number of units taken.");

            var chamber = await chambers.LoadAsync(request.EquipmentId, actor, SectionAccess.Write, ct);
            var available = await chambers.UnitsInChamberAsync(placement, chamber.Id, ct);
            StabilityPlacementService.RequireUnits(available, request.UnitsTaken);

            string? justification = null;
            int? justificationSignatureId = null;
            var now = clock.UtcNow.UtcDateTime;
            if (!EquipmentCalibration.IsCurrent(chamber, now))
            {
                await access.RequirePermissionAsync(actor, PermissionConstants.StabilityManage, ct);
                justification = RequiredText(request.Justification, 4000, "calibration justification");
                if (string.IsNullOrWhiteSpace(request.Password))
                    throw new BusinessRuleException(MessageCodes.StabilityCalibrationExpired,
                        "The chamber's calibration has expired. Sign a justification before pulling.");
                justificationSignatureId = await SignAsync(db, signatures, actor, request.Password,
                    SignatureMeaning.StabilityPullJustified, nameof(StabilityPull), pull.Id, pull.Version, justification, ipAddress, ct);
            }

            var batch = await db.StabilityBatches.AsNoTracking().SingleAsync(b => b.Id == placement.BatchId, ct);
            var testCodes = await db.StabilityTimePointTests.AsNoTracking().Where(t => t.TimePointId == pull.TimePointId)
                .Select(t => t.TestCode).ToListAsync(ct);
            var stage = await db.ProductionStages.AsNoTracking().Where(s => s.Role == ProductionStageRole.Stability && s.IsActive)
                .OrderByDescending(s => s.Name == "Stability").ThenBy(s => s.Id).Select(s => s.Name).FirstOrDefaultAsync(ct);
            var causeId = await db.CausesOfTesting.AsNoTracking().Where(c => c.IsActive && c.Name.ToLower() == "stability")
                .OrderBy(c => c.Id).Select(c => (int?)c.Id).FirstOrDefaultAsync(ct);
            var limitSet = await db.StabilityLimitSets.AsNoTracking().Where(s => s.ProtocolId == protocol.Id)
                .OrderByDescending(s => s.Sequence).Select(s => (int?)s.Id).FirstOrDefaultAsync(ct);
            if (stage is null || causeId is null || limitSet is null)
                throw new BusinessRuleException(MessageCodes.StabilitySetupMissing,
                    "Set up the stability production stage, cause of testing and protocol limit set before pulling.");
            var actorName = await db.Users.AsNoTracking().Where(u => u.Id == actor).Select(u => u.FullName).SingleAsync(ct);

            var sample = await receipt.ReceiveAsync(new ItemBasedReceiveRequest(protocol.ItemId, causeId.Value,
                $"{request.UnitsTaken.ToString(CultureInfo.InvariantCulture)} units", actorName, batch.BatchNumber,
                FormattableString.Invariant($"{protocol.Number}-P{pull.Id}"), ToUtcDate(batch.MfgDate), ToUtcDate(batch.ExpDate), stage, actor)
            {
                ExplicitTestCodes = testCodes, StabilityPullId = pull.Id, StabilityWarning = justification is null ? null : StabilitySampleWarning.ExpiredCalibration
            }, ct);

            pull.LimitSetId = limitSet;
            pull.JustificationSignatureId = justificationSignatureId;
            pull.CalibrationJustification = justification;
            pull.SampleId = sample.Id;
            pull.EquipmentId = chamber.Id;
            pull.PulledByUserId = actor;
            pull.PulledAtUtc = now;
            pull.UnitsTaken = request.UnitsTaken;
            pull.Status = StabilityPullStatus.Pulled;
            if (pull.CalibrationJustification is { } reason)
                db.SetNextAuditReason(pull, reason);
            placements.TouchInventory(placement);
            await db.SaveChangesAsync(ct);
            return StabilityPullResponse.From(pull, protocol.Status, today);
        }, ct);

    public Task<StabilityPullResponse> LinkTimeZeroAsync(int id, LinkTimeZeroRequest request, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (pull, placement, protocol) = await LoadAsync(id, actor, ct);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved && pull.Status == StabilityPullStatus.Scheduled);
            RequireState(await db.StabilityTimePoints.AnyAsync(p => p.Id == pull.TimePointId && p.Months == 0, ct));
            var batch = await db.StabilityBatches.AsNoTracking().SingleAsync(b => b.Id == placement.BatchId, ct);
            var number = batch.BatchNumber.Trim().ToLowerInvariant();
            var sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == request.SampleId && s.ItemId == protocol.ItemId
                && s.BatchNumber != null && s.BatchNumber.Trim().ToLower() == number && s.Status == SampleStatus.Approved && s.StabilityPullId == null, ct)
                ?? throw new BusinessRuleException(MessageCodes.StabilityTimeZeroSampleInvalid,
                    "Choose an approved release sample for the protocol's item and batch.");
            try
            {
                await sections.EnsureSampleAccessAsync(actor, sample.Id, ct, SectionAccess.Read);
            }
            catch (UnauthorizedAccessException)
            {
                throw Denied();
            }

            pull.TimeZeroSignatureId = await SignAsync(db, signatures, actor, request.Password, SignatureMeaning.StabilityTimeZeroLinked,
                nameof(StabilityPull), pull.Id, pull.Version, $"Approved release sample {sample.ReferenceNumber} (v{sample.Version})", ipAddress, ct);
            pull.SampleId = sample.Id;
            pull.PulledByUserId = actor;
            pull.PulledAtUtc = clock.UtcNow.UtcDateTime;
            pull.Status = StabilityPullStatus.LinkedTimeZero;
            await db.SaveChangesAsync(ct);
            return StabilityPullResponse.From(pull, protocol.Status, clock.LabToday);
        }, ct);

    private async Task<(StabilityPull Pull, StabilityPlacement Placement, StabilityProtocol Protocol)> LoadAsync(int id, int actor, CancellationToken ct)
    {
        var pull = await db.StabilityPulls.AsTracking().SingleOrDefaultAsync(p => p.Id == id, ct) ?? throw Missing("pull");
        var (placement, protocol) = await placements.LoadPlacementAsync(pull.PlacementId, actor, ct);
        access.RequireVersion(pull);
        return (pull, placement, protocol);
    }

    private static DateTime? ToUtcDate(DateOnly? date) => date?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    private static BusinessRuleException WindowError(string code, string message, DateOnly date)
    {
        var formatted = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return new BusinessRuleException(code, $"{message} {formatted}.", new Dictionary<string, string> { ["date"] = formatted });
    }
}
