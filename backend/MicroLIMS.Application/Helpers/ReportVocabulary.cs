using System.Text.RegularExpressions;

namespace MicroLIMS.Application.Helpers;

// The wording every controlled record shares - signature meanings and
// enum labels. It lives here once so the exported PDF, the archived copy
// and the on-screen printable report cannot drift apart: the frontend
// reads these strings from the DTOs (SignatureDto.MeaningText,
// SampleSummaryDto.StatusDisplay) instead of keeping its own copies.
public static class ReportVocabulary
{
    // 11.50(b) wants the meaning attested to, not the signature's type.
    // "Record" rather than "sample" because the same signatures appear on
    // media lot and cryovial records too.
    private static readonly Dictionary<string, string> SignatureMeanings = new()
    {
        ["IdentificationConfirmed"] = Services.Identification.IdentificationSignatureComment.ConfirmSentence,
        ["Reviewed"] = "I have reviewed the test data and confirm it is complete and accurate.",
        ["Approved"] = "I approve the release of this record for its intended use.",
        ["Rejected"] = "I reject this record; it does not conform to specification.",
        ["RetestRequested"] = "I am ordering a retest of the retained sample.",
        ["InvestigationOrdered"] = "I am ordering an investigation into these results.",
        ["SampleCorrected"] = "I confirm these corrections to the sample record are accurate and justified.",
        ["SampleVoided"] = "I void this sample record; it is struck from the register.",
        ["AuditTrailReviewed"] = "Audit trail review",
        ["AnalystQualified"] = "Analyst qualified",
        ["AnalystQualificationWithdrawn"] = "Analyst qualification withdrawn",
        ["CompetencyOverride"] = "Competency override",
        ["CompetencyGateChanged"] = "Competency gate changed",
        ["OosPhaseOneConcluded"] = "Phase I concluded",
        ["OosRetestPlanApproved"] = "Retest plan approved",
        ["OosInvestigationConcluded"] = "Investigation concluded",
        ["OosInvestigationReopened"] = "Investigation reopened",
        ["ExcursionReviewClosed"] = "Excursion review closed",
        ["NewSampleRequested"] = "New sample requested",
        ["DeviationAssessed"] = "Deviation assessed",
        ["DeviationRejected"] = "Deviation rejected",
        ["QualityLabConclusion"] = "Laboratory conclusion signed",
        ["QualityApproved"] = "Quality record approved",
        ["QualityClosed"] = "Quality record closed",
        ["QualityCancelled"] = "Quality record cancelled",
        ["CapaPlanApproved"] = "CAPA plan approved",
        ["CapaCompletionVerified"] = "CAPA completion verified",
        ["CapaEffectivenessChecked"] = "CAPA effectiveness checked",
        ["ChangeImpactAssessed"] = "Change impact assessed",
        ["ChangeApproved"] = "Change control approved",
        ["ChangeRejected"] = "Change control rejected",
        ["ComplaintConcluded"] = "Complaint concluded",
        ["QualityExtensionDecided"] = "Due-date extension decided",
        ["ChangeControlGateChanged"] = "Change control gate changed",
        ["StabilityProtocolAuthored"] = "Stability protocol authored",
        ["StabilityProtocolApproved"] = "Stability protocol approved",
        ["StabilityAmendmentAuthored"] = "Stability amendment authored",
        ["StabilityAmendmentApproved"] = "Stability amendment approved",
        ["StabilityDiscontinued"] = "Stability study discontinued",
        ["StabilityTimeZeroLinked"] = "Stability time zero linked",
        ["StabilityPullJustified"] = "Stability pull justified",
        ["StabilityPullReplacedLate"] = "Stability replacement pull taken after its window, reason signed",
        ["StabilityPullClosedMissed"] = "Stability time point closed as missed, no replacement possible",
        ["StabilityConclusionSigned"] = "Stability conclusion signed",
        ["StabilityReportApproved"] = "Stability report approved",
        ["DisposalRequested"] = "Disposal requested",
        ["DisposalApproved"] = "Disposal approved",
        ["ErpHeldMessageReleased"] = "I approve releasing this held ERP message for delivery.",
        ["ErpCorrectionApproved"] = "I approve this change to the ERP-linked sample after its final decision.",
        ["LaboratoryAdded"] = "I add this laboratory to the sample record.",
        ["MonitoringOccurrenceWindowChanged"] = "I change the window or target date of this monitoring occurrence.",
        ["MonitoringDeviationClosed"] = "I close the selected monitoring deviation(s).",
        ["IdentificationReplacementRequested"] = "I request replacing the final identity of this isolate. It takes effect only after QA signs.",
        ["SampleVoidRequested"] = "I request voiding this sample. It takes effect only after QA signs.",
        ["LaboratoryAddedRequested"] = "I request adding a laboratory to this sample. It takes effect only after QA signs.",
        ["MonitoringOccurrenceWindowChangeRequested"] = "I request changing the window or target date of this monitoring occurrence. It takes effect only after a second authorized person signs.",
        ["MonitoringDeviationClosureRequested"] = "I request closing the selected monitoring deviation(s). It takes effect only after a second authorized person signs.",
    };

    public static string SignatureMeaning(string? meaning) =>
        meaning is not null && SignatureMeanings.TryGetValue(meaning, out var text) ? text : Humanize(meaning);

    // For a recorded signature: an identification signature attests to the decision named in its comment.
    public static string RecordedSignatureMeaning(string? meaning, string? comment) =>
        meaning == "IdentificationConfirmed"
            ? Services.Identification.IdentificationSignatureComment.SentenceFor(comment)
            : SignatureMeaning(meaning);

    // Enum names arrive PascalCase; a controlled document should read as
    // English. Consecutive capitals are preserved so acronyms survive:
    // "TAMC" stays "TAMC", "OOSInvestigation" becomes "OOS investigation".
    public static string Humanize(string? v)
    {
        if (string.IsNullOrWhiteSpace(v)) return "-";
        var spaced = Regex.Replace(v, "([a-z0-9])([A-Z])", "$1 $2");
        spaced = Regex.Replace(spaced, "([A-Z]+)([A-Z][a-z])", "$1 $2");
        return Regex.Replace(spaced, @"\s+(.)", m => " " + char.ToLowerInvariant(m.Groups[1].Value[0]));
    }
}
