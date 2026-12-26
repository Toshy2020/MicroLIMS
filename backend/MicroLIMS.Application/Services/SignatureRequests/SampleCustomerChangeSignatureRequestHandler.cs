using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.SignatureRequests;

public sealed record SampleCustomerChangePayload(
    int? OldCustomerId,
    string? OldCustomerLabel,
    int? NewCustomerId,
    string? NewCustomerLabel);

// Real handler for Case 3 (SampleCustomerChange on a decided SAP-linked sample).
// Reuses SampleCustomerService.CheckCustomerRulesAsync and ApplyCustomerChangeAsync with zero duplicated rules.
public sealed class SampleCustomerChangeSignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions,
    IUserSectionScopeService scope) : ISignatureRequestHandler
{
    public SignatureRequestKind Kind => SignatureRequestKind.SampleCustomerChange;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.ErpCorrectionApproved;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.SamplesCorrect, ct))
            return "The requester no longer holds permission to change sample customers; submit a new request.";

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

            if (await SampleCustomerService.IsDecidedAsync(db, sampleId, ct)
                && !await SampleCustomerService.IsActiveSectionHeadAsync(db, request.RequestedByUserId, ct))
            {
                return "The requester is no longer an active Section Head; submit a new request.";
            }
        }

        return null;
    }

    public Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
        IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct) =>
        PostDecisionCorrectionGate.QaIndependenceRefusalsAsync(db, requests, signerUserId, ct);

    public async Task LockTargetsAsync(SignatureRequest request, CancellationToken ct)
    {
        if (request.SampleId is int sampleId)
            await OosGate.LockSampleDecisionAsync(db, sampleId, ct);
    }

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        if (request.SampleId is not int sampleId)
            return "Sample reference is missing.";

        var sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return "The sample no longer exists.";
        if (sample.Status == SampleStatus.Voided)
            return "The sample has been voided.";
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
        var payload = JsonSerializer.Deserialize<SampleCustomerChangePayload>(request.ProposedPayloadJson)
            ?? throw new JsonException("The stored customer change payload is empty.");

        var sample = await db.Samples.SingleAsync(s => s.Id == sampleId, ct);
        await SampleCustomerService.CheckCustomerRulesAsync(db, sample, payload.NewCustomerId, request.RequestedByUserId, ct);
        await SampleCustomerService.ApplyCustomerChangeAsync(db, sample, payload.NewCustomerId, request.Reason, ct);
    }
}
