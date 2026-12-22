using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed record IdentityReplacement(string SectionHeadUsername, string Password, string Reason, uint? SampleVersion,
    PostDecisionApproval? QaApproval);
public sealed record AcceptIdentificationRequest(IdentityReplacement? Replacement);
public sealed record ChooseIdentificationRequest(IdentificationChoice Choice, string Reason, string? Genus);
public sealed record ConfirmIdentificationRequest(bool Approve, string Password, string? Comment, uint AttemptVersion,
    IdentityReplacement? Replacement);

public sealed class IdentificationAcceptance(IMicroLimsDbContext db, IdentificationRecording recording,
    IUserSectionScopeService scope, PermissionService permissions, IElectronicSignatureService signatures,
    PostDecisionCorrectionGate correctionGate, ICompetencyGuard _competency, ISopRevisionCapture _sopCapture,
    ILabClock clock)
{
    public Task<AttemptDto> AcceptAsync(int id, uint version, int userId, IdentityReplacement? replacement,
        CancellationToken ct = default) => UnitOfWork.RunAsync(db, async () =>
    {
        var (attempt, isolate) = await LoadAsync(id, version, userId, confirm: false, ct);
        if (attempt.Status != IdentificationStatus.Proposed || !HasMapping(attempt))
            throw InvalidDecision();

        await EnsureReplacementAsync(attempt, isolate, replacement, ct);
        var competency = await _competency.EnsureAllowedAsync(userId, isolate.TestOrderId, ct);
        using var competencyAudit = AuditReasonScope.Append(db, competency.RecordingAuditReason);
        await _sopCapture.CaptureIfNeededAsync(await db.TestOrders.SingleAsync(o => o.Id == isolate.TestOrderId, ct), ct);
        using var reason = AuditReasonScope.Append(db, replacement?.Reason);
        attempt.Status = IdentificationStatus.Accepted;
        isolate.FinalAttemptId = attempt.Id;
        await db.SaveChangesAsync(ct);
        return AttemptDto.From(attempt);
    }, ct);

    public Task<AttemptDto> ChooseAsync(int id, uint version, ChooseIdentificationRequest request, int userId,
        CancellationToken ct = default) => UnitOfWork.RunAsync(db, async () =>
    {
        var (attempt, isolate) = await LoadAsync(id, version, userId, confirm: false, ct);
        var simple = attempt.Method == IdentificationMethod.SimpleTests;
        if (attempt.AnalystChoice != null || attempt.ConfirmedByUserId != null
            || (attempt.Status is not (IdentificationStatus.Proposed or IdentificationStatus.AwaitingConfirmation)
                && !(simple && attempt.Status == IdentificationStatus.Pending))
            || !Enum.IsDefined(request.Choice) || string.IsNullOrWhiteSpace(request.Reason)
            || (request.Choice == IdentificationChoice.Accept && (attempt.Status == IdentificationStatus.Proposed
                || !HasMapping(attempt)))
            || (request.Choice == IdentificationChoice.MorphologyOnly && !simple))
            throw InvalidDecision();

        string? genus = null;
        if (request.Choice == IdentificationChoice.GenusOnly)
        {
            genus = attempt.OrganismId is int organismId
                ? await db.Organisms.AsNoTracking().Where(o => o.Id == organismId).Select(o => o.Genus).SingleAsync(ct)
                : attempt.GenusOnly ?? (simple ? request.Genus?.Trim() : null);
            if (string.IsNullOrWhiteSpace(genus))
                throw new BusinessRuleException(MessageCodes.IdentificationGenusRequired, "A genus is required for this choice.");
        }

        var competency = await _competency.EnsureAllowedAsync(userId, isolate.TestOrderId, ct);
        using var competencyAudit = AuditReasonScope.Append(db, competency.RecordingAuditReason);
        await _sopCapture.CaptureIfNeededAsync(await db.TestOrders.SingleAsync(o => o.Id == isolate.TestOrderId, ct), ct);
        using var reason = AuditReasonScope.Append(db, request.Reason.Trim());
        attempt.Status = IdentificationStatus.AwaitingConfirmation;
        attempt.AnalystChoice = request.Choice;
        attempt.ChoiceReason = request.Reason.Trim();
        attempt.ChosenByUserId = userId;
        attempt.ChosenGenus = genus;
        if (simple && genus != null)
            attempt.GenusOnly = genus;
        await db.SaveChangesAsync(ct);
        return AttemptDto.From(attempt);
    }, ct);

    public Task<AttemptDto> ConfirmAsync(int id, uint version, ConfirmIdentificationRequest request, int userId,
        CancellationToken ct = default) => UnitOfWork.RunAsync(db, async () =>
    {
        await RequireConfirmAsync(userId, ct);
        var (attempt, isolate) = await LoadAsync(id, version, userId, confirm: true, ct);
        if (attempt.Status != IdentificationStatus.AwaitingConfirmation || attempt.AnalystChoice is null
            || attempt.ChosenByUserId is null || string.IsNullOrWhiteSpace(attempt.ChoiceReason)
            || (attempt.AnalystChoice == IdentificationChoice.GenusOnly && string.IsNullOrWhiteSpace(attempt.ChosenGenus))
            || (attempt.AnalystChoice == IdentificationChoice.Accept && !HasMapping(attempt)))
            throw InvalidDecision();
        EnsureIndependent(attempt, userId);
        if (request.AttemptVersion != AttemptVersion(attempt))
            throw new IsolateConcurrencyException();
        var accepted = request.Approve && attempt.AnalystChoice is IdentificationChoice.Accept or IdentificationChoice.GenusOnly
            or IdentificationChoice.NotIdentified or IdentificationChoice.MorphologyOnly;
        var signedReplacement = accepted && await EnsureReplacementAsync(attempt, isolate, request.Replacement, ct,
            userId, request.Password, request.Comment);
        if (!signedReplacement)
            await SignAsync(attempt, userId, request.Password, request.Comment, request.Approve ? IdentificationDecision.Confirm : IdentificationDecision.Reject, ct);

        using var reason = AuditReasonScope.Append(db, request.Replacement?.Reason ?? request.Comment);
        attempt.ConfirmedByUserId = userId;
        attempt.ConfirmedAtUtc = clock.UtcNow.UtcDateTime;
        attempt.Status = accepted ? IdentificationStatus.Accepted : IdentificationStatus.Rejected;
        if (accepted)
            isolate.FinalAttemptId = attempt.Id;
        await db.SaveChangesAsync(ct);
        return AttemptDto.From(attempt);
    }, ct);

    private async Task<(IdentificationAttempt Attempt, Isolate Isolate)> LoadAsync(int id, uint version, int actor,
        bool confirm, CancellationToken ct)
    {
        if (!confirm)
            await recording.RequirePermissionAsync(actor, ct);
        var attempts = db.Set<IdentificationAttempt>();
        var isolateId = await attempts.AsNoTracking().Where(a => a.Id == id).Select(a => (int?)a.IsolateId)
            .SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationAttemptNotFound, "The identification attempt was not found.");
        // Replacing a final identity needs the sample's decision lock (EnsureReplacementAsync). The approval takes the
        // sample first and then writes the orders, so take it here, before LoadForWriteAsync locks the order. Without a
        // final identity it is not needed and not taken: recorders hold the order and then write the sample. If another
        // request sets the final identity meanwhile, the isolate version check below refuses this one first.
        var sampleId = await db.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolateId && i.FinalAttemptId != null)
            .Join(db.TestOrders, i => i.TestOrderId, o => o.Id, (_, o) => (int?)o.SampleId).SingleOrDefaultAsync(ct);
        if (sampleId is int lockedSample)
            await OosGate.LockSampleDecisionAsync(db, lockedSample, ct);
        var isolate = await recording.LoadForWriteAsync(isolateId, actor, tracked: true, ct, requireExecute: false);
        if (isolate.Version != version)
            throw new IsolateConcurrencyException();
        IdentificationRecording.EnsureOpen(isolate);
        var attempt = await attempts.Include(a => a.Kit).Include(a => a.Vitek).Include(a => a.SimpleTests)
            .SingleAsync(a => a.Id == id, ct);
        return (attempt, isolate);
    }

    private async Task<bool> EnsureReplacementAsync(IdentificationAttempt attempt, Isolate isolate,
        IdentityReplacement? approval, CancellationToken ct, int? confirmer = null, string? confirmationPassword = null, string? confirmationComment = null)
    {
        if (isolate.FinalAttemptId is null)
            return false;

        var order = await db.TestOrders.AsNoTracking().Where(o => o.Id == isolate.TestOrderId)
            .Select(o => new { o.SampleId, o.SectionId }).SingleAsync(ct);
        await OosGate.LockSampleDecisionAsync(db, order.SampleId, ct);
        var context = await ReadReplacementContextAsync(db, order.SampleId, order.SectionId, ct);
        if (!context.SignatureRequired)
            return false;

        if (approval == null || string.IsNullOrWhiteSpace(approval.Reason))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignatureRequired,
                "A Section Head signature and reason are required to replace this final identity.");
        var signerId = await ResolveSignerAsync(approval.SectionHeadUsername, ct);
        await RequireConfirmAsync(signerId, ct);
        await IdentificationRecording.EnsureOrderAccessAsync(scope, signerId,
            isolate.TestOrderId, SectionAccess.Write, ct);
        EnsureIndependent(attempt, signerId);
        if (context.QaApprovalRequired)
        {
            var previousVersion = db.ExpectedVersion;
            try
            {
                db.ExpectedVersion = approval.SampleVersion;
                await correctionGate.EnsureAllowedAsync(order.SampleId, PostDecisionChangeKind.IdentificationChange,
                    approval.QaApproval, ipAddress: null, ct, order.SectionId);
            }
            catch (SignatureVerificationException)
            {
                throw new BusinessRuleException(MessageCodes.IdentificationPasswordInvalid, "The signature could not be verified.");
            }
            finally
            {
                db.ExpectedVersion = previousVersion;
            }
        }

        var sameSignature = confirmer == signerId && confirmationPassword == approval.Password;
        var reason = approval.Reason.Trim();
        if (sameSignature && !string.IsNullOrWhiteSpace(confirmationComment))
            reason += $" | {confirmationComment.Trim()}";
        await SignAsync(attempt, signerId, approval.Password,
            reason, IdentificationDecision.ReplaceFinalIdentity, ct);
        return sameSignature;
    }

    internal static Task<IdentityReplacementContext> ReadReplacementContextAsync(IMicroLimsDbContext db,
        int sampleId, int sectionId, CancellationToken ct) =>
        (from sample in db.Samples.AsNoTracking()
         where sample.Id == sampleId
         let required = sample.Status == SampleStatus.Approved || sample.Status == SampleStatus.Rejected
             || db.SampleSectionSignoffs.AsNoTracking().Any(s => s.SampleId == sampleId
                 && s.SectionId == sectionId && s.ReviewSignatureId != null)
         select new IdentityReplacementContext(required, required && sample.ExpectedSampleId != null, sample.Version))
        .SingleAsync(ct);

    private uint AttemptVersion(IdentificationAttempt attempt) => attempt.Version;

    private async Task SignAsync(IdentificationAttempt attempt, int userId, string? password, string? comment,
        IdentificationDecision decision, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(password))
            throw new BusinessRuleException(MessageCodes.IdentificationPasswordRequired, "Enter the signer's password.");
        try
        {
            await signatures.SignAsync(userId, password, SignatureMeaning.IdentificationConfirmed,
                nameof(IdentificationAttempt), attempt.Id, IdentificationSignatureComment.Format(decision, AttemptVersion(attempt), comment), null, ct);
        }
        catch (SignatureVerificationException)
        {
            throw new BusinessRuleException(MessageCodes.IdentificationPasswordInvalid, "The signature could not be verified.");
        }
    }

    // The signer is named by username, like the QA signer; the server resolves the account. An unknown or
    // inactive username answers exactly as a wrong password does, so it cannot be used to probe accounts.
    private async Task<int> ResolveSignerAsync(string? username, CancellationToken ct)
    {
        var lowered = username?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(lowered))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignatureRequired,
                "A Section Head signature and reason are required to replace this final identity.");
        var signerId = await db.Users.AsNoTracking().Where(u => u.Username.ToLower() == lowered && u.IsActive)
            .Select(u => (int?)u.Id).FirstOrDefaultAsync(ct);
        return signerId ?? throw new BusinessRuleException(MessageCodes.IdentificationPasswordInvalid,
            "The signature could not be verified.");
    }

    private async Task RequireConfirmAsync(int userId, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.IdentificationConfirm, ct))
            throw new CodedAccessDeniedException(MessageCodes.IdentificationConfirmDenied, "You do not have permission to confirm identification.");
    }

    private static void EnsureIndependent(IdentificationAttempt attempt, int userId)
    {
        if (userId == attempt.RecordedByUserId || userId == attempt.ChosenByUserId)
            throw new CodedAccessDeniedException(MessageCodes.IdentificationSelfConfirmation,
                "The recorder and the analyst who made the choice cannot sign this confirmation.");
    }

    private static bool HasMapping(IdentificationAttempt attempt) =>
        attempt.OrganismId != null || !string.IsNullOrWhiteSpace(attempt.GenusOnly);

    private static BusinessRuleException InvalidDecision() =>
        new(MessageCodes.IdentificationDecisionInvalid, "This identification decision is unavailable for the current attempt.");

}
