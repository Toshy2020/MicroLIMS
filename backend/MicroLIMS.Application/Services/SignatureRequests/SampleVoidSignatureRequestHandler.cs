using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Real handler for Case 2 (SampleVoid on a decided SAP-linked sample).
// Reuses SampleCorrectionService.CheckVoidAsync and ApplyVoidStateAsync with zero duplicated rules.
public sealed class SampleVoidSignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions,
    IUserSectionScopeService scope,
    IAuditEventService audit,
    TimeProvider? clock = null) : ISignatureRequestHandler
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public SignatureRequestKind Kind => SignatureRequestKind.SampleVoid;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.ErpCorrectionApproved;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.SamplesCorrect, ct))
            return "The requester no longer holds permission to void samples; submit a new request.";

        if (request.SampleId is int sampleId)
        {
            try
            {
                await scope.EnsureSampleAccessAsync(request.RequestedByUserId, sampleId, ct: ct);
            }
            catch (UnauthorizedAccessException)
            {
                return "The requester no longer has access to this sample; submit a new request.";
            }
        }

        return null;
    }

    public Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
        IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct) =>
        PostDecisionCorrectionGate.QaIndependenceRefusalsAsync(db, requests, signerUserId, ct);

    public async Task LockTargetsAsync(SignatureRequest request, CancellationToken ct)
    {
        if (request.SampleId is not int sampleId)
            return;
        // Exact same lock order as SampleCorrectionService.VoidCoreAsync.
        await db.LockSampleForVoidAsync(sampleId, ct);
        await OosGate.LockSampleDecisionAsync(db, sampleId, ct);
        await TestOrderLocks.LockSampleOrdersAsync(db, sampleId, ct);
    }

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        if (request.SampleId is not int sampleId)
            return "Sample reference is missing.";

        var sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return "The sample no longer exists.";
        if (sample.Status == SampleStatus.Voided)
            return "The sample has already been voided.";
        if ((long)sample.Version != request.ExpectedVersion)
            return $"The sample changed after this request was submitted (expected v{request.ExpectedVersion}, now v{sample.Version}).";

        return null;
    }

    public async Task<long?> GetSampleVersionForSecondSignatureAsync(SignatureRequest request, CancellationToken ct)
    {
        if (request.SampleId is not int sampleId)
            return null;
        // Read the xmin as it is: PostgreSQL has no cast from xid to bigint.
        return await db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => (uint?)s.Version)
            .SingleOrDefaultAsync(ct);
    }

    public async Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct)
    {
        var sampleId = request.SampleId!.Value;
        var sample = await SampleCorrectionService.LoadSampleForVoidAsync(db, sampleId, ct);
        (await SampleCorrectionService.CheckVoidAsync(db, sample, ct)).ThrowIfRefused();

        // db.CurrentUserId is set to request.RequestedByUserId by SignatureRequestService.SignAsync,
        // so the void's review event and SampleVoided audit entry truthfully attribute the action to the requester.
        await SampleCorrectionService.ApplyVoidStateAsync(
            db, audit, sample, request.Reason, request.RequestedByUserId, _clock.GetUtcNow().UtcDateTime, ct);
    }
}
