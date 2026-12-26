using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Erp;

public enum PostDecisionChangeKind
{
    ResultCorrection,
    Reopen,
    Void,
    CustomerChange,
    IdentificationChange
}

// When a change to an SAP-linked sample needs QA, and who may be that QA. The change itself then waits as a
// signature request until QA signs on their own screen (Services/SignatureRequests).
public static class PostDecisionCorrectionGate
{
    public const string ApprovedActionCode = "ERP_POST_DECISION_CORRECTION_APPROVED";

    public static async Task<(bool Required, Sample? Sample)> RequiresQaApprovalAsync(
        IMicroLimsDbContext db,
        int sampleId,
        PostDecisionChangeKind kind,
        int? identificationSectionId,
        CancellationToken ct = default)
    {
        var sample = await db.Samples
            .Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return (false, null);

        // Non-SAP fast path: gate applies only to SAP-linked samples.
        if (sample.ExpectedSampleId is null)
            return (false, sample);

        // Pre-decision fast path: allow freely until the sample has reached Approved/Rejected
        // or an ERP UsageDecision outbox message exists (covers a second change after reopen).
        var hasUsageDecision = await db.IntegrationOutboxMessages.AsNoTracking()
            .AnyAsync(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.SampleId == sample.Id
                && m.Type == "UsageDecision", ct);
        var signedIdentificationSection = kind == PostDecisionChangeKind.IdentificationChange
            && identificationSectionId is int sectionId
            && sample.SectionSignoffs.Any(s => s.SectionId == sectionId && s.ReviewSignatureId != null);
        var required = sample.Status is SampleStatus.Approved or SampleStatus.Rejected
            || hasUsageDecision
            || signedIdentificationSection;
        return (required, sample);
    }

    // Pre-submit preview for the four sample change windows: whether QA is required and which signature meaning
    // code and text will be recorded. Reuses RequiresQaApprovalAsync so there is no second copy of the rule.
    public sealed record SampleChangeApprovalPreview(bool QaRequired, string? Meaning, string? MeaningText);

    public static async Task<SampleChangeApprovalPreview> GetChangeApprovalPreviewAsync(
        IMicroLimsDbContext db,
        int sampleId,
        PostDecisionChangeKind kind,
        int? sectionId,
        CancellationToken ct = default)
    {
        var (qaRequired, _) = await RequiresQaApprovalAsync(db, sampleId, kind, sectionId, ct);
        return kind switch
        {
            PostDecisionChangeKind.Void => qaRequired
                ? new(true, nameof(SignatureMeaning.SampleVoidRequested), Helpers.ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.SampleVoidRequested)))
                : new(false, nameof(SignatureMeaning.SampleVoided), Helpers.ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.SampleVoided))),
            PostDecisionChangeKind.Reopen => qaRequired
                ? new(true, nameof(SignatureMeaning.LaboratoryAddedRequested), Helpers.ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.LaboratoryAddedRequested)))
                : new(false, nameof(SignatureMeaning.LaboratoryAdded), Helpers.ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.LaboratoryAdded))),
            PostDecisionChangeKind.CustomerChange => new(qaRequired, null, null),
            PostDecisionChangeKind.IdentificationChange => qaRequired
                ? new(true, nameof(SignatureMeaning.IdentificationReplacementRequested), Helpers.ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.IdentificationReplacementRequested)))
                : new(false, nameof(SignatureMeaning.IdentificationConfirmed), Identification.IdentificationSignatureComment.ReplaceSentence),
            _ => new(qaRequired, null, null)
        };
    }

    public static void EnsureExpectedMeaning(string? expectedMeaning, SignatureMeaning actualMeaning)
    {
        if (!string.IsNullOrWhiteSpace(expectedMeaning)
            && !string.Equals(expectedMeaning.Trim(), actualMeaning.ToString(), StringComparison.Ordinal))
        {
            throw new Shared.Exceptions.BusinessRuleException(
                Shared.Messages.MessageCodes.SignatureRequestMeaningChanged,
                "The required signature changed because the sample state changed. Reload the signing text and try again.");
        }
    }

    // Segregation of duties: QA signer cannot be an original approver of the sample.
    // Returns null if independent, or the refusal message if disqualified.
    public static async Task<string?> CheckQaIndependenceAsync(
        IMicroLimsDbContext db,
        int sampleId,
        int qaUserId,
        CancellationToken ct = default)
    {
        return await SamplesOriginallyApprovedBy(db, qaUserId).AnyAsync(id => id == sampleId, ct)
            ? OriginalApproverRefusal
            : null;
    }

    private const string OriginalApproverRefusal =
        "Segregation of duties: the QA approver cannot be an original approver of this sample.";

    // The same rule for many signature requests at once, in one query: request id to refusal.
    public static async Task<IReadOnlyDictionary<int, string>> QaIndependenceRefusalsAsync(
        IMicroLimsDbContext db, IReadOnlyCollection<SignatureRequest> requests, int qaUserId, CancellationToken ct)
    {
        var sampleIds = requests.Where(r => r.SampleId != null).Select(r => r.SampleId!.Value).Distinct().ToArray();
        var approved = sampleIds.Length == 0
            ? []
            : await SamplesOriginallyApprovedBy(db, qaUserId).Where(id => sampleIds.Contains(id)).ToListAsync(ct);
        return requests.Where(r => r.SampleId is int id && approved.Contains(id))
            .ToDictionary(r => r.Id, _ => OriginalApproverRefusal);
    }

    // The samples this user approved, and so may never act on as their second (QA) signer.
    public static IQueryable<int> SamplesOriginallyApprovedBy(IMicroLimsDbContext db, int userId) =>
        db.Samples.AsNoTracking()
            .Where(s => s.ApprovedByUserId == userId
                || s.SectionSignoffs.Any(o => o.ApprovedByUserId == userId)
                || db.ElectronicSignatures.Any(e =>
                    e.EntityType == ReviewEntityTypes.Sample && e.EntityId == s.Id && e.UserId == userId
                    && (e.MeaningOfSignature == SignatureMeaning.Approved || e.MeaningOfSignature == SignatureMeaning.Rejected)))
            .Select(s => s.Id);
}
