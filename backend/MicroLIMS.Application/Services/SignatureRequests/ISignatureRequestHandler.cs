using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.SignatureRequests;

public sealed record SignatureRequestTargetSpec(string EntityType, int EntityId, long ExpectedVersion);

public sealed record EndedTargets(string EntityType, IReadOnlyCollection<int> EntityIds, string Reason);

public sealed record SubmitSignatureRequestCommand(
    SignatureRequestKind Kind,
    string EntityType,
    int EntityId,
    int? SampleId,
    int? SectionId,
    long ExpectedVersion,
    string ProposedPayloadJson,
    string SubjectSummary,
    string Reason,
    string RequiredPermission,
    int RequesterUserId,
    IReadOnlyList<SignatureRequestTargetSpec> Targets,
    SignatureMeaning? FirstSignatureMeaning = null,
    string? RequesterPassword = null,
    string? FirstSignatureComment = null,
    bool ApplyErpHold = false,
    bool TakeOverConfigurationHolds = false,
    string? IpAddress = null);

public sealed record SignRequestCommand(
    int RequestId,
    uint ExpectedRequestVersion,
    int SignerUserId,
    string Password,
    string Reason,
    string? IpAddress = null);

public sealed record RefuseOrWithdrawCommand(
    int RequestId,
    uint ExpectedRequestVersion,
    int ActorUserId,
    string Reason);

public sealed record SignatureRequestDto(
    int Id,
    uint Version,
    SignatureRequestKind Kind,
    SignatureRequestStatus Status,
    string EntityType,
    int EntityId,
    int? SampleId,
    int? SectionId,
    long ExpectedVersion,
    string SubjectSummary,
    string Reason,
    string RequiredPermission,
    // "Qa" or "MonitoringApprover": who the second signer must be.
    string RequiredSigner,
    int RequestedByUserId,
    string? RequestedByName,
    DateTime RequestedAtUtc,
    int? FirstSignatureId,
    int? DecidedByUserId,
    string? DecidedByName,
    DateTime? DecidedAtUtc,
    string? DecisionReason,
    int? SecondSignatureId,
    string? DeliveryWarning,
    // The sentence the second person signs.
    string? SecondSignatureMeaning,
    string? SecondSignatureMeaningText,
    SignatureRequestSignature? FirstSignature,
    SignatureRequestSignature? SecondSignature,
    // For the reader of this response, by the same rules the actions apply.
    bool CanSign,
    bool CanRefuse,
    bool CanWithdraw,
    IReadOnlyList<SignatureRequestChange> Changes);

// How a recorded signature is shown.
public sealed record SignatureRequestSignature(
    string PrintedName, string RoleName, DateTime SignedAtUtc, string Meaning, string MeaningText, string? Comment);

// Per-kind hook implemented by each of the six operations (Stages 2 and 3).
// Runs inside SignatureRequestService's transaction with the caller's existing lock order.
public interface ISignatureRequestHandler
{
    SignatureRequestKind Kind { get; }
    SignatureMeaning SecondSignatureMeaning { get; }

    // Extra checks on the requester at signing time (beyond active + RequiredPermission).
    // Return null if still eligible, or a refusal message if not.
    Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct) =>
        Task.FromResult<string?>(null);

    // Extra checks on the second signer (beyond active + RequiredPermission + != requester), for many requests
    // of this kind at once: request id to refusal message, only for the requests this user may not sign.
    Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
        IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct) =>
        Task.FromResult<IReadOnlyDictionary<int, string>>(new Dictionary<int, string>());

    // Acquires the existing record locks in the existing order before SignatureRequest FOR UPDATE.
    Task LockTargetsAsync(SignatureRequest request, CancellationToken ct) => Task.CompletedTask;

    // Compares the current record state/version against what was submitted.
    // Return null if still current, or a human-readable outdated reason to commit Outdated and refuse.
    Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct);

    // For ERP-linked second signatures, returns the Sample version to bind the QA signature to at signing
    // (Decision B: Case 1 binds to the Sample version current at signing, not the version at submission).
    Task<long?> GetSampleVersionForSecondSignatureAsync(SignatureRequest request, CancellationToken ct) =>
        Task.FromResult<long?>(request.SampleId.HasValue ? request.ExpectedVersion : null);

    // The targets this change, once applied, makes impossible for OTHER waiting requests. They end as Outdated
    // in the same transaction.
    Task<IReadOnlyList<EndedTargets>> EndedByApplyingAsync(SignatureRequest request, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<EndedTargets>>([]);

    // Repeats every business check of the original operation and applies the change inside the same transaction.
    Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct);
}
