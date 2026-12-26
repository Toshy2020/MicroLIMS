using MicroLIMS.Application.Helpers;
using System.Linq.Expressions;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Identification;

public sealed record IsolateDto(int Id, string Number, int TestOrderId, int? WorkflowStepResultId,
    int? SampleLocationId, int? ParentIsolateId, string? Medium, string? PlateRef, string ColonyDescription,
    int PickedByUserId, DateTime PickedAtUtc, DateTime? VoidedAtUtc, int? VoidedByUserId, string? VoidReason,
    int? FinalAttemptId, uint Version)
{
    public FinalIdentityDto? FinalIdentity { get; init; }
    public IReadOnlyList<IdentificationManifestation>? FinalIdentitySignatures { get; init; }
    public string? PickedByName { get; init; }

    internal static readonly Expression<Func<Isolate, IsolateDto>> Projection = i => new IsolateDto(
        i.Id, i.Number, i.TestOrderId, i.WorkflowStepResultId, i.SampleLocationId, i.ParentIsolateId,
        i.Medium, i.PlateRef, i.ColonyDescription, i.PickedByUserId, i.PickedAtUtc, i.VoidedAtUtc,
        i.VoidedByUserId, i.VoidReason, i.FinalAttemptId, i.Version);

    internal static readonly Func<Isolate, IsolateDto> From = Projection.Compile();
}

public sealed record FinalIdentityDto(IdentificationChoice? Choice, string? OrganismOrGenus);

public sealed record KitDetails(string KitName, string KitLot, string ProfileNumber, decimal? PercentId, string? KitComment);
public sealed record VitekDetails(string CardType, string? Bionumber, decimal? Probability);
public sealed record SimpleTestDetails(PhenotypicTestType TestType, string Result, string? Morphology);

public sealed record AttemptDto(int Id, int IsolateId, IdentificationMethod Method, string? ReportedName, int? OrganismId,
    string? GenusOnly, decimal? Confidence, string? ConfidenceText, IdentificationStatus Status,
    IdentificationChoice? AnalystChoice, string? ChoiceReason, int? ConfirmedByUserId, DateTime? ConfirmedAtUtc,
    int RecordedByUserId, DateTime RecordedAtUtc, string? RawSha256, int? IngestVersionId, string? EntryReason,
    KitDetails? Kit, VitekDetails? Vitek, IReadOnlyList<SimpleTestDetails> SimpleTests,
    decimal? AppliedMinConfidence, int? ChosenByUserId, string? ChosenGenus, uint Version)
{
    public IReadOnlyList<IdentificationManifestation>? Signatures { get; init; }
    public string? RecordedByName { get; init; }
    public string? ChosenByName { get; init; }
    public string? OrganismName { get; init; }
    // The identity this attempt names, worded as the reports do: what becomes final if it is accepted.
    public string? IdentityText { get; init; }

    internal static readonly Expression<Func<IdentificationAttempt, AttemptDto>> Projection = a => new AttemptDto(
        a.Id, a.IsolateId, a.Method, a.ReportedName, a.OrganismId, a.GenusOnly, a.Confidence, a.ConfidenceText,
        a.Status, a.AnalystChoice, a.ChoiceReason, a.ConfirmedByUserId, a.ConfirmedAtUtc, a.RecordedByUserId,
        a.RecordedAtUtc, a.RawSha256, a.IngestVersionId, a.EntryReason,
        a.Kit == null ? null : new KitDetails(a.Kit.KitName, a.Kit.KitLot, a.Kit.ProfileNumber, a.Kit.PercentId, a.Kit.KitComment),
        a.Vitek == null ? null : new VitekDetails(a.Vitek.CardType, a.Vitek.Bionumber, a.Vitek.Probability),
        a.SimpleTests.OrderBy(t => t.Id).Select(t => new SimpleTestDetails(t.TestType, t.Result, t.Morphology)).ToList(),
        a.AppliedMinConfidence, a.ChosenByUserId, a.ChosenGenus, a.Version);

    internal static readonly Func<IdentificationAttempt, AttemptDto> From = Projection.Compile();
}

public sealed record IdentificationManifestation(string PrintedName, DateTime SignedAtUtc, SignatureMeaning Meaning,
    uint SignedAttemptVersion, IdentificationDecision Decision)
{
    // A requested replacement is worded as the request the Section Head signed, not as a done approval.
    public string MeaningText => Meaning == SignatureMeaning.IdentificationReplacementRequested
        ? ReportVocabulary.SignatureMeaning(Meaning.ToString())
        : IdentificationSignatureComment.Sentence(Decision);
}

public sealed record IdentityReplacementContext(bool SignatureRequired, bool QaApprovalRequired, uint? SampleVersion)
{
    public string SignatureMeaningCode => QaApprovalRequired
        ? nameof(Domain.Enums.SignatureMeaning.IdentificationReplacementRequested)
        : nameof(Domain.Enums.SignatureMeaning.IdentificationConfirmed);

    // The sentence for the replacement signature; this context is only used when an identity is replaced.
    public string SignatureMeaning => QaApprovalRequired
        ? ReportVocabulary.SignatureMeaning(nameof(Domain.Enums.SignatureMeaning.IdentificationReplacementRequested))
        : IdentificationSignatureComment.ReplaceSentence;
}

// A QA approval of a post-decision identification change. It binds to the sample, not to one attempt,
// so the detail lists the sample's approvals of identification changes rather than claiming a link.
public sealed record QaApprovalManifestation(string PrintedName, DateTime SignedAtUtc, SignatureMeaning Meaning,
    string? Reason)
{
    public string MeaningText => Helpers.ReportVocabulary.SignatureMeaning(Meaning.ToString());
}

public sealed record IsolateDetails(IsolateDto Isolate, IReadOnlyList<AttemptDto> Attempts,
    IdentityReplacementContext ReplacementContext)
{
    public IReadOnlyList<QaApprovalManifestation> SampleQaApprovals { get; init; } = [];
    // The identity replacement of this isolate waiting for QA, if any.
    public IReadOnlyList<SignatureRequests.PendingSignatureRequest> WaitingRequests { get; init; } = [];
}

public sealed class IdentificationQueueItem
{
    // Signing this row would replace the isolate's final identity.
    public bool ReplacesFinalIdentity { get; init; }
    public int SampleId { get; init; }
    public uint SampleVersion { get; init; }
    public int TestOrderId { get; init; }
    public int SectionId { get; init; }
    public int IsolateId { get; init; }
    public required string IsolateNumber { get; init; }
    public int AttemptId { get; init; }
    public IdentificationMethod Method { get; init; }
    public IdentificationStatus Status { get; init; }
    public string? ReportedName { get; init; }
    public string SignatureMeaning => IdentificationSignatureComment.ConfirmSentence;
    public string RejectSignatureMeaning => IdentificationSignatureComment.RejectSentence;
}
