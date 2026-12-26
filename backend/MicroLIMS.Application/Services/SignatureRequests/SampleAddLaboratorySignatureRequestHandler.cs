using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Case 4: a laboratory added to a decided SAP-linked sample. Nothing runs on the sample before QA signs.
// Repeats AddLaboratoryService's own checks and applies its own change.
public sealed class SampleAddLaboratorySignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions) : ISignatureRequestHandler
{
    public SignatureRequestKind Kind => SignatureRequestKind.SampleAddLaboratory;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.ErpCorrectionApproved;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct) =>
        await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.SamplesReceive, ct)
            ? null
            : "The requester no longer holds permission to add a laboratory; submit a new request.";

    public Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
        IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct) =>
        PostDecisionCorrectionGate.QaIndependenceRefusalsAsync(db, requests, signerUserId, ct);

    public Task LockTargetsAsync(SignatureRequest request, CancellationToken ct) =>
        OosGate.LockSampleDecisionAsync(db, request.SampleId!.Value, ct);

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        var sampleId = request.SampleId!.Value;
        var version = await CurrentSampleVersionAsync(sampleId, ct);
        if (version != request.ExpectedVersion)
            return $"The sample changed after this request was submitted (expected v{request.ExpectedVersion}, now v{version}).";

        // What the requester signed for is what is added: a changed test list needs a new request (Outdated + restore holds).
        var sectionId = request.SectionId!.Value;
        var sample = await AddLaboratoryService.LoadAsync(db, sampleId, ct);
        List<string> tests;
        try
        {
            tests = await AddLaboratoryService.CheckAddAsync(db, sample, sectionId, ct);
        }
        catch (BusinessRuleException ex) when (ex.Code == MessageCodes.ReceivingItemHasNoTestsForSection)
        {
            // The changed test list is now empty. Every other refusal stays a refusal and the request keeps waiting.
            return "The item has no tests left for this laboratory; submit a new request if one is still needed.";
        }
        var requested = JsonSerializer.Deserialize<AddLaboratoryPayload>(request.ProposedPayloadJson)
            ?? throw new JsonException("The add-laboratory request has no payload.");
        if (!requested.TestCodes.ToHashSet(StringComparer.Ordinal).SetEquals(tests))
            return "The item's tests for this laboratory changed after this request was submitted; submit a new request.";

        return null;
    }

    public async Task<long?> GetSampleVersionForSecondSignatureAsync(SignatureRequest request, CancellationToken ct) =>
        await CurrentSampleVersionAsync(request.SampleId!.Value, ct);

    public async Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct)
    {
        var sectionId = request.SectionId!.Value;
        var sample = await AddLaboratoryService.LoadAsync(db, request.SampleId!.Value, ct);
        var tests = await AddLaboratoryService.CheckAddAsync(db, sample, sectionId, ct);

        // db.CurrentUserId is the requester here (SignatureRequestService.SignAsync), who is recorded as adding it.
        await ReviewEventLog.LogAsync(db, ReviewEntityTypes.Sample, sample.Id, request.RequestedByUserId,
            ReviewWorkflowEventType.LaboratoryAdded, request.Reason, sectionId: sectionId);
        await AddLaboratoryService.ApplyAddAsync(db, sample, sectionId, tests, ct);
    }

    private Task<uint> CurrentSampleVersionAsync(int sampleId, CancellationToken ct) =>
        db.Samples.AsNoTracking().Where(s => s.Id == sampleId).Select(s => s.Version).SingleAsync(ct);
}
