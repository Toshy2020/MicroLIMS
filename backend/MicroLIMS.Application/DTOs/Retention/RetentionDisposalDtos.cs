using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Retention;

public sealed record RetentionRuleDto(int Id, int SectionId, SampleCategory Category, int? ItemId,
    RetentionBasis Basis, int Months, bool IsActive, uint Version);
public sealed record CreateRetentionRuleRequest(int SectionId, SampleCategory Category, int? ItemId,
    RetentionBasis Basis, int Months, bool IsActive = true);
public sealed record UpdateRetentionRuleRequest(RetentionBasis Basis, int Months, bool IsActive);
public sealed record RetentionReasonRequest(string Reason);

public sealed record CreateDisposalRequest(int SectionId, IReadOnlyList<int>? RetainedSampleIds = null);
public sealed record AddDisposalItemsRequest(IReadOnlyList<int> RetainedSampleIds);
public sealed record SignDisposalRequest(string Password, string Reason);
public sealed record DisposalRemoval(int RetainedSampleId, string Reason);
public sealed record ApproveDisposalRequest(string Password, string Reason, IReadOnlyList<DisposalRemoval>? Removals = null);
public sealed record DisposeRetainedSampleRequest(string Method, string? Scan = null, int? RetainedSampleId = null);

public sealed record DisposalRequestSummaryDto(int Id, string Number, int SectionId, DisposalRequestStatus Status,
    int? RequestedByUserId, int? ApprovedByUserId, uint Version);
public sealed record DisposalItemDto(int RetainedSampleId, string Number, string? RemovedReason,
    DateTime? DisposedAtUtc, int? DisposedByUserId, string? Method,
    // What the signer decides about; read from the retained sample, never stored on the request.
    string SampleReferenceNumber, string? ItemName, string? BatchNumber, decimal RemainingQuantity, string Unit,
    DateOnly? RetentionEndDate, string? LocationCode, string? Position);
public sealed record DisposalSignatureDto(int Id, string Signer, DateTimeOffset SignedAtUtc,
    SignatureMeaning Meaning, string MeaningText, string? Comment);
public sealed record DisposalRequestDetailDto(DisposalRequestSummaryDto Summary, IReadOnlyList<DisposalItemDto> Items,
    IReadOnlyList<DisposalSignatureDto> Signatures)
{
    private static readonly IReadOnlyDictionary<string, string> Meanings = new[]
    {
        SignatureMeaning.DisposalRequested,
        SignatureMeaning.DisposalApproved
    }.ToDictionary(meaning => meaning.ToString(), meaning => ReportVocabulary.SignatureMeaning(meaning.ToString()));

    public IReadOnlyDictionary<string, string> SignatureMeanings => Meanings;
}
