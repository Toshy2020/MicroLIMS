using System.Data.Common;
using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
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
// G89: a replacement pull for a voided sample. LateReason and Password are needed only after the window has closed
// (and Justification and Password when the chamber calibration has expired); one password covers every signature.
public sealed record ReplaceVoidedPullRequest(int EquipmentId, int UnitsTaken, string? Justification = null, string? Password = null,
    string? LateReason = null);
public sealed record CloseMissedPullRequest(string Reason, string Password);

public sealed class StabilityPullService(IMicroLimsDbContext db, StabilityAccess access, ChamberService chambers,
    StabilityPlacementService placements, IProductWorkflowEngine receipt, IElectronicSignatureService signatures, ILabClock clock, IUserSectionScopeService sections, StabilityDeviationService deviations)
{
    // The reason of a late replacement or of closing as missed becomes part of the deviation description (4000
    // characters at most, with a fixed prefix of the study, batch and sample). The limit leaves the prefix room.
    public const int MaxReasonLength = 3000;

    // A reason that becomes part of a deviation: empty is invalid, too long is refused with its own message, never cut.
    private static string RequiredReason(string? value, string field)
    {
        if (value is not null && value.Trim().Length > MaxReasonLength)
            throw new BusinessRuleException(MessageCodes.StabilityReasonTooLong,
                $"The reason is too long. Use at most {MaxReasonLength} characters.",
                new Dictionary<string, string> { ["max"] = MaxReasonLength.ToString(CultureInfo.InvariantCulture) });
        return RequiredText(value, 4000, field);
    }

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
            return await TakeAsync(pull, placement, protocol, request, null, null, actor, today, ipAddress, ct);
        }, ct);

    // The one place a stability sample is taken: units, chamber, calibration, sample, limit set. Used for a scheduled
    // pull and for the new row that replaces a voided one. A late reason adds its own signature (and the deviation
    // is raised by the caller before this runs); the same password covers it and the calibration justification.
    private async Task<StabilityPullResponse> TakeAsync(StabilityPull pull, StabilityPlacement placement, StabilityProtocol protocol,
        PullStabilityRequest request, string? lateReason, int? lateDeviationId, int actor, DateOnly today, string? ipAddress, CancellationToken ct)
    {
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

        // The first save that records the late flag, signature, reason or deviation link must carry the reason too.
        var auditReason = lateReason is not null ? (justification is null ? lateReason : $"{lateReason} / {justification}")
            : justification ?? (pull.ReplacesPullId is int replaced ? $"Replaces voided pull {replaced}" : null);
        if (auditReason is not null) db.SetNextAuditReason(pull, auditReason);
        if (justification is not null)
            justificationSignatureId = await SignAsync(db, signatures, actor, request.Password ?? string.Empty,
                SignatureMeaning.StabilityPullJustified, nameof(StabilityPull), pull.Id, pull.Version, justification, ipAddress, ct);
        if (lateReason is not null)
        {
            pull.ReplacementSignatureId = await SignAsync(db, signatures, actor, request.Password ?? string.Empty,
                SignatureMeaning.StabilityPullReplacedLate, nameof(StabilityPull), pull.Id, pull.Version, lateReason, ipAddress, ct);
            pull.ReplacementReason = lateReason;
            pull.ReplacedLate = true;
            pull.DeviationRecordId = lateDeviationId;
        }
        if (auditReason is not null) db.SetNextAuditReason(pull, auditReason);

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
        if (auditReason is not null) db.SetNextAuditReason(pull, auditReason);
        placements.TouchInventory(placement);
        await db.SaveChangesAsync(ct);
        return StabilityPullResponse.From(pull, protocol.Status, today);
    }

    // G89 -------------------------------------------------------------------------------------------------------
    // A pull whose sample was voided is replaced by a new pull row of the same placement and time point (the earlier
    // row is never touched). The same checks as a normal pull apply; after the window only Stability.Manage with a
    // signed reason, and a deviation is raised and linked on the new row.
    public Task<StabilityPullResponse> ReplaceVoidedAsync(int id, ReplaceVoidedPullRequest request, int actor,
        CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityPull, async () =>
        {
            var (voided, placement, protocol) = await LoadAsync(id, actor, ct);
            await RequireReplaceableAsync(voided, StabilityPullStatus.Pulled, ct);
            var today = clock.LabToday;
            var discontinued = await placements.IsDiscontinuedAsync(placement, ct);
            var blocked = StabilityPullEligibility.ReplaceBlockedReason(voided, protocol.Status, discontinued,
                await ReportIssuedAsync(protocol.Id, ct), today);
            if (blocked is not null)
                throw blocked switch
                {
                    MessageCodes.StabilityPullNotOpen => WindowError(blocked, "This pull opens on", voided.WindowStart),
                    MessageCodes.StabilityProtocolNotApproved => new BusinessRuleException(blocked, "The protocol is not approved."),
                    MessageCodes.StabilityReportIssued => new BusinessRuleException(blocked, ReportIssuedText),
                    _ => new BusinessRuleException(blocked, "This operation is unavailable in the current stability record state.")
                };

            string? lateReason = null;
            if (today > voided.WindowEnd)
            {
                await access.RequirePermissionAsync(actor, PermissionConstants.StabilityManage, ct);
                if (string.IsNullOrWhiteSpace(request.LateReason) || string.IsNullOrWhiteSpace(request.Password))
                    throw new BusinessRuleException(MessageCodes.StabilityReplacementSignatureRequired,
                        "The pull window has closed. Give the reason for the late replacement and sign it with your password.");
                lateReason = RequiredReason(request.LateReason, "late replacement reason");
            }

            var row = await AddReplacementRowAsync(voided, StabilityPullStatus.Scheduled, lateReason ?? $"Replaces voided pull {voided.Id}", ct);
            int? deviationId = lateReason is null ? null : await deviations.RaiseReplacementAsync(voided, false, lateReason, actor, ct);
            return await TakeAsync(row, placement, protocol, new PullStabilityRequest(request.EquipmentId, request.UnitsTaken,
                request.Justification, request.Password), lateReason, deviationId, actor, today, ipAddress, ct);
        }, ct);

    // Month zero: another approved release sample is linked on a new row; signed as the first link is.
    public Task<StabilityPullResponse> ReplaceTimeZeroAsync(int id, LinkTimeZeroRequest request, int actor,
        CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (voided, placement, protocol) = await LoadAsync(id, actor, ct);
            await RequireReplaceableAsync(voided, StabilityPullStatus.LinkedTimeZero, ct);
            await RequireReportNotIssuedAsync(protocol.Id, ct);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved && !await placements.IsDiscontinuedAsync(placement, ct));
            await RequireNotEarlierSampleAsync(voided, request.SampleId, ct);
            var sample = await FindReleaseSampleAsync(placement, protocol, request.SampleId, actor, ct);
            var row = await AddReplacementRowAsync(voided, StabilityPullStatus.LinkedTimeZero, $"Replaces voided release sample of pull {voided.Id}", ct);
            row.TimeZeroSignatureId = await SignAsync(db, signatures, actor, request.Password, SignatureMeaning.StabilityTimeZeroLinked,
                nameof(StabilityPull), row.Id, row.Version, $"Approved release sample {sample.ReferenceNumber} (v{sample.Version})", ipAddress, ct);
            row.SampleId = sample.Id;
            row.PulledByUserId = actor;
            row.PulledAtUtc = clock.UtcNow.UtcDateTime;
            db.SetNextAuditReason(row, $"Replaces voided release sample of pull {voided.Id}");
            await db.SaveChangesAsync(ct);
            return StabilityPullResponse.From(row, protocol.Status, clock.LabToday);
        }, ct);

    // No replacement is possible (for example no units are left): the time point is closed as missed with a linked
    // deviation. The new row has no sample and takes no units.
    public Task<StabilityPullResponse> CloseMissedAsync(int id, CloseMissedPullRequest request, int actor,
        CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (voided, _, protocol) = await LoadAsync(id, actor, ct);
            await RequireReplaceableAsync(voided, null, ct);
            await RequireReportNotIssuedAsync(protocol.Id, ct);
            if (StabilityPullEligibility.CloseMissedBlockedReason(protocol.Status, false) is not null)
                throw new BusinessRuleException(MessageCodes.StabilityProtocolNotApproved, "The protocol is not approved.");
            var reason = RequiredReason(request.Reason, "reason for closing the time point as missed");
            var row = await AddReplacementRowAsync(voided, StabilityPullStatus.Missed, reason, ct);
            row.DeviationRecordId = await deviations.RaiseReplacementAsync(voided, true, reason, actor, ct);
            db.SetNextAuditReason(row, reason);
            row.ReplacementSignatureId = await SignAsync(db, signatures, actor, request.Password, SignatureMeaning.StabilityPullClosedMissed,
                nameof(StabilityPull), row.Id, row.Version, reason, ipAddress, ct);
            row.ReplacementReason = reason;
            row.PulledByUserId = null;
            db.SetNextAuditReason(row, reason);
            await db.SaveChangesAsync(ct);
            return StabilityPullResponse.From(row, protocol.Status, clock.LabToday);
        }, ct);

    // The release sample on the replaced row, or on any earlier row of the chain, cannot be linked again.
    private async Task RequireNotEarlierSampleAsync(StabilityPull voided, int sampleId, CancellationToken ct)
    {
        var cursor = voided.Id;
        for (var guard = 0; guard < 100; guard++)
        {
            var row = await db.StabilityPulls.AsNoTracking().Where(p => p.Id == cursor)
                .Select(p => new { p.SampleId, p.ReplacesPullId }).SingleAsync(ct);
            if (row.SampleId == sampleId)
                throw new BusinessRuleException(MessageCodes.StabilityReleaseSampleAlreadyLinked,
                    "This release sample was already linked to this time point. Choose another approved release sample.");
            if (row.ReplacesPullId is not int previous) return;
            cursor = previous;
        }
    }

    private const string ReportIssuedText = "The study report has been issued. A voided sample can no longer be replaced or closed as missed.";

    private Task<bool> ReportIssuedAsync(int protocolId, CancellationToken ct) =>
        db.StabilityReports.AsNoTracking().AnyAsync(r => r.ProtocolId == protocolId && r.IssuedAtUtc != null, ct);

    private async Task RequireReportNotIssuedAsync(int protocolId, CancellationToken ct)
    {
        if (await ReportIssuedAsync(protocolId, ct))
            throw new BusinessRuleException(MessageCodes.StabilityReportIssued, ReportIssuedText);
    }

    // Only a pull whose own sample is voided and that nobody replaces yet. Under the stability write lock, so two
    // users replacing the same pull are serialized and the second is refused here; the unique index is the backstop.
    private async Task RequireReplaceableAsync(StabilityPull voided, StabilityPullStatus? required, CancellationToken ct)
    {
        if (await db.StabilityPulls.AnyAsync(p => p.ReplacesPullId == voided.Id, ct))
            throw new BusinessRuleException(MessageCodes.StabilityPullAlreadyReplaced, "This pull has already been replaced.");
        var isVoided = voided.SampleId is int sampleId && voided.Status is StabilityPullStatus.Pulled or StabilityPullStatus.LinkedTimeZero
            && (await db.Samples.AsNoTracking().IgnoreQueryFilters().AnyAsync(s => s.Id == sampleId && s.Status == SampleStatus.Voided, ct)
                // D2: or the retest sample whose result the report would use is voided.
                || (await StabilityRetests.ResolveAsync(db, [(sampleId, voided.TimePointId)], ct)).GetValueOrDefault((sampleId, voided.TimePointId))?.VoidedSampleId is not null);
        if (!isVoided)
            throw new BusinessRuleException(MessageCodes.StabilityPullNotVoided, "Only a pull whose sample was voided can be replaced.");
        if (required is not null && voided.Status != required)
            throw new BusinessRuleException(MessageCodes.StabilityTransitionRefused,
                "This operation is unavailable in the current stability record state.");
    }

    private async Task<StabilityPull> AddReplacementRowAsync(StabilityPull voided, StabilityPullStatus status, string auditReason, CancellationToken ct)
    {
        var row = new StabilityPull
        {
            PlacementId = voided.PlacementId, TimePointId = voided.TimePointId, TargetDate = voided.TargetDate,
            WindowStart = voided.WindowStart, WindowEnd = voided.WindowEnd, Status = status, ReplacesPullId = voided.Id
        };
        db.StabilityPulls.Add(row);
        db.SetNextAuditReason(row, auditReason);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex is not DbUpdateConcurrencyException && ex.InnerException is DbException { SqlState: "23505" })
        {
            throw new StabilityConcurrencyException(ex);
        }
        return row;
    }

    public Task<StabilityPullResponse> LinkTimeZeroAsync(int id, LinkTimeZeroRequest request, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (pull, placement, protocol) = await LoadAsync(id, actor, ct);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved && pull.Status == StabilityPullStatus.Scheduled);
            RequireState(await db.StabilityTimePoints.AnyAsync(p => p.Id == pull.TimePointId && p.Months == 0, ct));
            var sample = await FindReleaseSampleAsync(placement, protocol, request.SampleId, actor, ct);

            pull.TimeZeroSignatureId = await SignAsync(db, signatures, actor, request.Password, SignatureMeaning.StabilityTimeZeroLinked,
                nameof(StabilityPull), pull.Id, pull.Version, $"Approved release sample {sample.ReferenceNumber} (v{sample.Version})", ipAddress, ct);
            pull.SampleId = sample.Id;
            pull.PulledByUserId = actor;
            pull.PulledAtUtc = clock.UtcNow.UtcDateTime;
            pull.Status = StabilityPullStatus.LinkedTimeZero;
            await db.SaveChangesAsync(ct);
            return StabilityPullResponse.From(pull, protocol.Status, clock.LabToday);
        }, ct);

    private async Task<Sample> FindReleaseSampleAsync(StabilityPlacement placement, StabilityProtocol protocol, int sampleId, int actor, CancellationToken ct)
    {
        var batch = await db.StabilityBatches.AsNoTracking().SingleAsync(b => b.Id == placement.BatchId, ct);
        var number = batch.BatchNumber.Trim().ToLowerInvariant();
        var sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == sampleId && s.ItemId == protocol.ItemId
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

        return sample;
    }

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
