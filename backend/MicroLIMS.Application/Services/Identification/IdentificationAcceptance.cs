using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace MicroLIMS.Application.Services.Identification;

public sealed record IdentityReplacement(string SectionHeadUsername, string Password, string Reason, uint? SampleVersion);
// Waiting: the replacement of a final identity on an SAP-linked record needs QA; the attempt is as it was.
public sealed record ConfirmIdentificationOutcome(bool Waiting, AttemptDto Attempt, SignatureRequestDto? Request);
public sealed record IdentificationReplacementPayload(int IsolateId, string IsolateNumber, int SectionId,
    int OldAttemptId, string? OldIdentity, int NewAttemptId, string? NewIdentity, string? Comment);
public sealed record ChooseIdentificationRequest(IdentificationChoice Choice, string Reason, string? Genus);
public sealed record ConfirmIdentificationRequest(bool Approve, string Password, string? Comment, uint AttemptVersion,
    IdentityReplacement? Replacement, string? ExpectedMeaning = null);

public sealed class IdentificationAcceptance(IMicroLimsDbContext db, IdentificationRecording recording,
    IUserSectionScopeService scope, PermissionService permissions, IElectronicSignatureService signatures,
    SignatureRequestService signatureRequests, ICompetencyGuard _competency, ISopRevisionCapture _sopCapture,
    ILabClock clock)
{
    // The analyst's unsigned acceptance of a first identity. Replacing one is a Section Head's signed decision.
    // The choices that make the attempt the final identity when a Section Head approves them.
    internal static readonly IdentificationChoice?[] AcceptingChoices =
    [
        IdentificationChoice.Accept, IdentificationChoice.GenusOnly, IdentificationChoice.NotIdentified,
        IdentificationChoice.MorphologyOnly
    ];

    public Task<AttemptDto> AcceptAsync(int id, uint version, int userId,
        CancellationToken ct = default) => UnitOfWork.RunAsync(db, async () =>
    {
        var (attempt, isolate) = await LoadAsync(id, version, userId, confirm: false, ct);
        if (attempt.Status != IdentificationStatus.Proposed || !HasMapping(attempt))
            throw InvalidDecision();
        if (isolate.FinalAttemptId != null)
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementNeedsSectionHead,
                "This isolate already has a final identity. Propose the new identity; a Section Head must sign the replacement.");

        var competency = await _competency.EnsureAllowedAsync(userId, isolate.TestOrderId, ct);
        using var competencyAudit = AuditReasonScope.Append(db, competency.RecordingAuditReason);
        await _sopCapture.CaptureIfNeededAsync(await db.TestOrders.SingleAsync(o => o.Id == isolate.TestOrderId, ct), ct);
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
            // Accepting a proposed attempt is a choice only when it would replace a final identity.
            || (request.Choice == IdentificationChoice.Accept
                && ((attempt.Status == IdentificationStatus.Proposed && isolate.FinalAttemptId == null) || !HasMapping(attempt)))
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

    public Task<ConfirmIdentificationOutcome> ConfirmAsync(int id, uint version, ConfirmIdentificationRequest request, int userId,
        CancellationToken ct = default) => UnitOfWork.RunAsync(db, async () =>
    {
        await RequireConfirmAsync(userId, ct);
        var (attempt, isolate) = await LoadAsync(id, version, userId, confirm: true, ct);
        EnsureDecidable(attempt);
        EnsureIndependent(attempt, userId);
        if (request.AttemptVersion != AttemptVersion(attempt))
            throw new IsolateConcurrencyException();
        var accepted = request.Approve && AcceptingChoices.Contains(attempt.AnalystChoice);
        var replaces = accepted && isolate.FinalAttemptId is int current && current != attempt.Id;
        await EnsureNoReplacementWaitingAsync(isolate.Id, attempt.Id, accepted, ct);
        var (approvalRequired, signedAsReplacement, waiting) = accepted
            ? await EnsureReplacementAsync(attempt, isolate, request.Replacement, userId, request.Password, request.Comment, request.ExpectedMeaning, ct)
            : (false, false, null);
        // Replacement data the server does not ask for means the window showed another record state than this one.
        // Refused, so that the statement the signer read is the one recorded.
        if (request.Replacement != null && !approvalRequired)
            throw new IsolateConcurrencyException();
        if (waiting != null)
            return new ConfirmIdentificationOutcome(true, AttemptDto.From(attempt), waiting);
        if (!signedAsReplacement)
        {
            // Before the section review a replacement needs no further signer, but it is still signed as a
            // replacement, with its reason. A decided record has its replacement signature from the step above.
            var earlyReplacement = replaces && !approvalRequired;
            if (earlyReplacement && string.IsNullOrWhiteSpace(request.Comment))
                throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignatureRequired,
                    "A Section Head signature and reason are required to replace this final identity.");
            var decision = !request.Approve ? IdentificationDecision.Reject
                : earlyReplacement ? IdentificationDecision.ReplaceFinalIdentity : IdentificationDecision.Confirm;
            await SignAsync(attempt, userId, request.Password, request.Comment, decision, ct);
        }

        using var reason = AuditReasonScope.Append(db, request.Replacement?.Reason ?? request.Comment);
        ApplyDecision(attempt, isolate, userId, accepted, clock.UtcNow.UtcDateTime);
        await db.SaveChangesAsync(ct);
        return new ConfirmIdentificationOutcome(false, AttemptDto.From(attempt), null);
    }, ct);

    // What a signed Section Head decision writes, on the direct path and again when QA signs a replacement.
    internal static void ApplyDecision(IdentificationAttempt attempt, Isolate isolate, int sectionHeadUserId, bool accepted,
        DateTime nowUtc)
    {
        attempt.ConfirmedByUserId = sectionHeadUserId;
        attempt.ConfirmedAtUtc = nowUtc;
        attempt.Status = accepted ? IdentificationStatus.Accepted : IdentificationStatus.Rejected;
        if (accepted)
            isolate.FinalAttemptId = attempt.Id;
    }

    internal static void EnsureDecidable(IdentificationAttempt attempt)
    {
        if (attempt.Status != IdentificationStatus.AwaitingConfirmation || attempt.AnalystChoice is null
            || attempt.ChosenByUserId is null || string.IsNullOrWhiteSpace(attempt.ChoiceReason)
            || (attempt.AnalystChoice == IdentificationChoice.GenusOnly && string.IsNullOrWhiteSpace(attempt.ChosenGenus))
            || (attempt.AnalystChoice == IdentificationChoice.Accept && !HasMapping(attempt)))
            throw InvalidDecision();
    }

    // While a replacement waits for QA, its attempt takes no other decision and the isolate no other identity.
    private async Task EnsureNoReplacementWaitingAsync(int isolateId, int attemptId, bool accepted, CancellationToken ct)
    {
        var waiting = await db.SignatureRequests.AsNoTracking()
            .Where(r => r.Kind == SignatureRequestKind.IdentificationReplacement && r.Status == SignatureRequestStatus.Waiting
                && db.SignatureRequestTargets.Any(t => t.SignatureRequestId == r.Id
                    && t.EntityType == nameof(Isolate) && t.EntityId == isolateId))
            .Select(r => (int?)r.EntityId).FirstOrDefaultAsync(ct);
        if (waiting != null && (waiting == attemptId || accepted))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementAwaitingQa,
                "A replacement of this isolate's final identity is waiting for QA.");
    }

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

    // Whether replacing the final identity needs the decided-record signature, whether that signature was also the
    // confirmer's own, and, when QA must sign too, the request that now waits for them.
    private async Task<(bool Required, bool SignedByConfirmer, SignatureRequestDto? Waiting)> EnsureReplacementAsync(IdentificationAttempt attempt, Isolate isolate,
        IdentityReplacement? approval, int confirmer, string? confirmationPassword, string? confirmationComment, string? expectedMeaning, CancellationToken ct)
    {
        if (isolate.FinalAttemptId is null)
            return (false, false, null);

        var order = await db.TestOrders.AsNoTracking().Where(o => o.Id == isolate.TestOrderId)
            .Select(o => new { o.SampleId, o.SectionId }).SingleAsync(ct);
        await OosGate.LockSampleDecisionAsync(db, order.SampleId, ct);
        var context = await ReadReplacementContextAsync(db, order.SampleId, order.SectionId, ct);
        PostDecisionCorrectionGate.EnsureExpectedMeaning(
            expectedMeaning,
            context.QaApprovalRequired
                ? SignatureMeaning.IdentificationReplacementRequested
                : SignatureMeaning.IdentificationConfirmed);
        if (!context.SignatureRequired)
            return (false, false, null);

        if (approval == null || string.IsNullOrWhiteSpace(approval.Reason))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignatureRequired,
                "A Section Head signature and reason are required to replace this final identity.");
        await RequireOwnUsernameAsync(approval.SectionHeadUsername, confirmer, ct);
        var signerId = confirmer;
        await RequireConfirmAsync(signerId, ct);
        await IdentificationRecording.EnsureOrderAccessAsync(scope, signerId,
            isolate.TestOrderId, SectionAccess.Write, ct);
        EnsureIndependent(attempt, signerId);
        var sameSignature = confirmationPassword == approval.Password;
        var reason = approval.Reason.Trim();
        if (sameSignature && !string.IsNullOrWhiteSpace(confirmationComment))
            reason += $" | {confirmationComment.Trim()}";
        if (context.QaApprovalRequired)
        {
            // Nothing changes until QA signs on their own screen.
            var waiting = await RequestReplacementAsync(attempt, isolate, order.SampleId, order.SectionId, approval,
                signerId, sameSignature ? null : confirmationPassword, confirmationComment, reason, context.SampleVersion, ct);
            return (true, sameSignature, waiting);
        }

        await SignAsync(attempt, signerId, approval.Password,
            reason, IdentificationDecision.ReplaceFinalIdentity, ct);
        return (true, sameSignature, null);
    }

    private async Task<SignatureRequestDto> RequestReplacementAsync(IdentificationAttempt attempt, Isolate isolate, int sampleId,
        int sectionId, IdentityReplacement approval, int requester, string? otherPassword, string? comment, string reason,
        uint? sampleVersion, CancellationToken ct)
    {
        var sample = await db.Samples.AsNoTracking().Where(s => s.Id == sampleId)
            .Select(s => new { s.Status, s.ReferenceNumber }).SingleAsync(ct);
        ClosedSampleGuard.EnsureNotVoided(sample.Status);
        // Bound to the record version the requester saw.
        if (approval.SampleVersion is uint seen && seen != sampleVersion)
            throw new DbUpdateConcurrencyException($"Sample {sampleId} changed after the form was loaded.");
        if (string.IsNullOrWhiteSpace(approval.Password))
            throw new BusinessRuleException(MessageCodes.IdentificationPasswordRequired, "Enter the signer's password.");

        var payload = new IdentificationReplacementPayload(isolate.Id, isolate.Number, sectionId,
            isolate.FinalAttemptId!.Value, await IdentityTextAsync(isolate.FinalAttemptId.Value, ct),
            attempt.Id, await IdentityTextAsync(attempt.Id, ct), comment?.Trim());
        try
        {
            if (otherPassword != null)
                await signatures.VerifyPasswordAsync(requester, otherPassword, SignatureMeaning.IdentificationReplacementRequested,
                    nameof(IdentificationAttempt), attempt.Id, ct);
            return await signatureRequests.SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.IdentificationReplacement,
                EntityType: nameof(IdentificationAttempt),
                EntityId: attempt.Id,
                SampleId: sampleId,
                SectionId: sectionId,
                ExpectedVersion: AttemptVersion(attempt),
                ProposedPayloadJson: JsonSerializer.Serialize(payload),
                SubjectSummary: $"{sample.ReferenceNumber} / {isolate.Number}",
                Reason: reason,
                RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: requester,
                Targets: [new(nameof(Isolate), isolate.Id, isolate.Version)],
                FirstSignatureMeaning: SignatureMeaning.IdentificationReplacementRequested,
                RequesterPassword: approval.Password,
                ApplyErpHold: true), ct);
        }
        catch (SignatureVerificationException)
        {
            throw new BusinessRuleException(MessageCodes.IdentificationPasswordInvalid, "The signature could not be verified.");
        }
    }

    private async Task<string?> IdentityTextAsync(int attemptId, CancellationToken ct)
    {
        var row = await db.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.Id == attemptId)
            .Select(a => new
            {
                a.AnalystChoice, a.ChosenGenus, a.GenusOnly,
                MappedName = db.Organisms.AsNoTracking().Where(o => o.Id == a.OrganismId)
                    .Select(o => o.ScientificName).FirstOrDefault()
            }).SingleAsync(ct);
        return FinalIdentityText.Display(row.AnalystChoice,
            FinalIdentityText.OrganismOrGenus(row.AnalystChoice, row.ChosenGenus, row.GenusOnly, row.MappedName));
    }

    internal static async Task<IdentityReplacementContext> ReadReplacementContextAsync(IMicroLimsDbContext db,
        int sampleId, int sectionId, CancellationToken ct)
    {
        var sample = await db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => new { s.Status, s.Version })
            .SingleAsync(ct);
        var required = sample.Status is SampleStatus.Approved or SampleStatus.Rejected
            || await db.SampleSectionSignoffs.AsNoTracking().AnyAsync(s => s.SampleId == sampleId
                && s.SectionId == sectionId && s.ReviewSignatureId != null, ct);
        var (qaRequired, _) = required
            ? await PostDecisionCorrectionGate.RequiresQaApprovalAsync(
                db, sampleId, PostDecisionChangeKind.IdentificationChange, sectionId, ct)
            : (false, null);
        return new IdentityReplacementContext(required, qaRequired, sample.Version);
    }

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

    // Exactly one Section Head signs a replacement: the one confirming it. Any other name is refused without
    // looking it up, so it cannot be used to probe accounts.
    private async Task RequireOwnUsernameAsync(string? username, int confirmer, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(username))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignatureRequired,
                "A Section Head signature and reason are required to replace this final identity.");
        var own = await db.Users.AsNoTracking().Where(u => u.Id == confirmer).Select(u => u.Username).SingleAsync(ct);
        if (!string.Equals(own, username.Trim(), StringComparison.OrdinalIgnoreCase))
            throw new BusinessRuleException(MessageCodes.IdentificationReplacementSignerMismatch,
                "The replacement must be signed by the Section Head who is confirming it.");
    }

    private async Task RequireConfirmAsync(int userId, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.IdentificationConfirm, ct))
            throw new CodedAccessDeniedException(MessageCodes.IdentificationConfirmDenied, "You do not have permission to confirm identification.");
    }

    internal static void EnsureIndependent(IdentificationAttempt attempt, int userId)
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
