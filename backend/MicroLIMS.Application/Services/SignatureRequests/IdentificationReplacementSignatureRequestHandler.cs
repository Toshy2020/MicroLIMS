using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Case 1: the replacement of a final identity on an SAP-linked record. The old identity stays final until QA signs.
// Current means the isolate and the attempt are as submitted; the sample may move on.
// Repeats IdentificationAcceptance.ConfirmAsync's own checks and applies its own change.
public sealed class IdentificationReplacementSignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions,
    IUserSectionScopeService scope,
    TimeProvider? clock = null) : ISignatureRequestHandler
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public SignatureRequestKind Kind => SignatureRequestKind.IdentificationReplacement;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.ErpCorrectionApproved;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.IdentificationConfirm, ct))
            return "The requester no longer holds permission to confirm identification; submit a new request.";
        var orderId = await db.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.Id == request.EntityId)
            .Join(db.Set<Isolate>(), a => a.IsolateId, i => i.Id, (_, i) => i.TestOrderId).SingleAsync(ct);
        try
        {
            await scope.EnsureTestOrderAccessAsync(request.RequestedByUserId, orderId, ct, SectionAccess.Write);
        }
        catch (UnauthorizedAccessException)
        {
            return "The requester no longer has access to this laboratory section; submit a new request.";
        }
        return null;
    }

    public Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
        IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct) =>
        PostDecisionCorrectionGate.QaIndependenceRefusalsAsync(db, requests, signerUserId, ct);

    public async Task LockTargetsAsync(SignatureRequest request, CancellationToken ct)
    {
        // The order of ConfirmAsync: the sample's decision lock, then the order, its plate and the isolate.
        await OosGate.LockSampleDecisionAsync(db, request.SampleId!.Value, ct);
        var source = await db.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.Id == request.EntityId)
            .Join(db.Set<Isolate>(), a => a.IsolateId, i => i.Id,
                (_, i) => new { i.Id, i.TestOrderId, i.WorkflowStepResultId }).SingleAsync(ct);
        await IdentificationRecording.LockIsolateRowsAsync(db, source.TestOrderId, source.WorkflowStepResultId, source.Id, ct);
    }

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        var sampleStatus = await db.Samples.AsNoTracking().Where(s => s.Id == request.SampleId).Select(s => s.Status).SingleAsync(ct);
        if (sampleStatus == SampleStatus.Voided)
            return "The sample has been voided.";

        var attemptVersion = await db.Set<IdentificationAttempt>().AsNoTracking()
            .Where(a => a.Id == request.EntityId).Select(a => a.Version).SingleAsync(ct);
        var target = await db.SignatureRequestTargets.AsNoTracking()
            .SingleAsync(t => t.SignatureRequestId == request.Id && t.EntityType == nameof(Isolate), ct);
        var isolateVersion = await db.Set<Isolate>().AsNoTracking()
            .Where(i => i.Id == target.EntityId).Select(i => i.Version).SingleAsync(ct);
        return attemptVersion == request.ExpectedVersion && isolateVersion == target.ExpectedVersion
            ? null
            : "The isolate or the identification attempt changed after this request was submitted.";
    }

    // QA signs the sample record as it is when signing.
    public async Task<long?> GetSampleVersionForSecondSignatureAsync(SignatureRequest request, CancellationToken ct) =>
        await db.Samples.AsNoTracking().Where(s => s.Id == request.SampleId).Select(s => s.Version).SingleAsync(ct);

    public async Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct)
    {
        var attempt = await db.Set<IdentificationAttempt>().SingleAsync(a => a.Id == request.EntityId, ct);
        var isolate = await db.Set<Isolate>().SingleAsync(i => i.Id == attempt.IsolateId, ct);
        IdentificationRecording.EnsureOpen(isolate);
        IdentificationAcceptance.EnsureDecidable(attempt);
        IdentificationAcceptance.EnsureIndependent(attempt, request.RequestedByUserId);
        if (!IdentificationAcceptance.AcceptingChoices.Contains(attempt.AnalystChoice)
            || isolate.FinalAttemptId is not int current || current == attempt.Id)
            throw new BusinessRuleException(MessageCodes.IdentificationDecisionInvalid,
                "This identification decision is unavailable for the current attempt.");

        // db.CurrentUserId is the requester here: the Section Head's decision takes effect, recorded when it does.
        using var auditReason = AuditReasonScope.Append(db, request.Reason);
        IdentificationAcceptance.ApplyDecision(attempt, isolate, request.RequestedByUserId, accepted: true,
            _clock.GetUtcNow().UtcDateTime);
        await db.SaveChangesAsync(ct);
    }
}
