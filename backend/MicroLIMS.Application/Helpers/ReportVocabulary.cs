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
        ["NewSampleRequested"] = "I request a new sample.",
        ["TestsSelected"] = "I choose these tests for this periodic retest.",
        ["PreparationConfirmed"] = "I confirm that the preparation was performed as stated in this record.",
        ["ResultRecorded"] = "I confirm that these results are complete and accurate, and I record them.",
        ["TestOutsourced"] = "I send this test to an outside laboratory and take responsibility for this decision.",
        ["TestingClosed"] = "I close this laboratory's testing on this sample; it will not be resumed.",
        ["SuitabilityRunPerformed"] = "I confirm the recorded results of this system suitability or calibration run.",
        ["SampleAssignedToRun"] = "I assign the listed samples to this run.",
        ["TitrantStandardized"] = "I confirm that this titrant was standardized according to the SOP and that the recorded values are accurate.",
        ["TitrantDueAcknowledged"] = "I acknowledge that this titrant is due for standardization and accept its use for this result.",
        ["BiologicalWasteDestroyed"] = "I confirm that the listed items were destroyed as biological waste.",
        ["CalibrationRecorded"] = "I confirm that this calibration is recorded accurately.",
        ["CryovialBatchWithdrawn"] = "I withdraw this cryovial batch from use.",
        ["EquipmentStatusChanged"] = "I change the service status of this instrument for the reason stated.",
        ["CryovialBatchWithdrawn"] = "I withdraw this cryovial batch from use.",
        ["ObsolescenceApproved"] = "I approve making this document obsolete.",
        ["MaintenanceEntryRecorded"] = "I confirm that this logbook entry is accurate.",
        ["MaintenanceEntryVoided"] = "I void this logbook entry.",
        ["MonitoringPlanApproved"] = "I approve this monitoring plan revision.",
        ["EquipmentPlanApproved"] = "I approve this equipment calibration and maintenance plan revision.",
        ["MonitoringOccurrenceSkipped"] = "I skip this monitoring occurrence; it is removed from the work due.",
        ["OosPhaseOneConcluded"] = "I conclude phase I of this investigation.",
        ["OosRetestPlanApproved"] = "I approve this retest plan.",
        ["OosInvestigationConcluded"] = "I conclude this investigation.",
        ["OosInvestigationReopened"] = "I reopen this investigation.",
        ["ExcursionReviewClosed"] = "I close this excursion review.",
        ["DeviationAssessed"] = "I have assessed this deviation.",
        ["DeviationRejected"] = "I reject this deviation report.",
        ["QualityLabConclusion"] = "I sign the laboratory conclusion of this quality record.",
        ["QualityApproved"] = "I approve this quality record.",
        ["QualityClosed"] = "I close this quality record.",
        ["QualityCancelled"] = "I cancel this quality record.",
        ["CapaPlanApproved"] = "I approve this CAPA plan.",
        ["CapaCompletionVerified"] = "I have verified that the actions of this CAPA are complete.",
        ["CapaEffectivenessChecked"] = "I have checked the effectiveness of this CAPA and sign the recorded outcome.",
        ["ChangeImpactAssessed"] = "I have assessed the impact of this change.",
        ["ChangeApproved"] = "I approve this change.",
        ["ChangeRejected"] = "I reject this change.",
        ["ComplaintConcluded"] = "I conclude this complaint.",
        ["QualityExtensionDecided"] = "I sign the recorded decision on this due date extension.",
        ["StabilityProtocolAuthored"] = "I sign this stability protocol as its author.",
        ["StabilityProtocolApproved"] = "I approve this stability protocol.",
        ["StabilityAmendmentAuthored"] = "I sign this protocol amendment as its author.",
        ["StabilityAmendmentApproved"] = "I approve this protocol amendment.",
        ["StabilityDiscontinued"] = "I discontinue this stability study.",
        ["StabilityTimeZeroLinked"] = "I link this release sample as the time zero of the study.",
        ["StabilityPullJustified"] = "I justify this stability pull for the reason stated.",
        ["StabilityPullReplacedLate"] = "I confirm that this replacement pull was taken after its window, for the reason stated.",
        ["StabilityPullClosedMissed"] = "I close this time point as missed; no replacement is possible.",
        ["StabilityConclusionSigned"] = "I sign the conclusion of this stability report.",
        ["StabilityReportApproved"] = "I approve this stability report.",
        ["DisposalRequested"] = "I request the disposal of the listed samples.",
        ["DisposalApproved"] = "I approve the disposal of the listed samples.",
        ["AnalystQualified"] = "I certify that this analyst is qualified to perform this test.",
        ["AnalystQualificationWithdrawn"] = "I withdraw this analyst's qualification for this test.",
        ["CompetencyOverride"] = "I grant a one-time competency override for this test order, for the reason stated.",
        ["CompetencyGateChanged"] = "I change the competency gate setting of this laboratory section.",
        ["ChangeControlGateChanged"] = "I change the change control gate setting of this laboratory section.",
        ["NotApplicableHeadApproved"] = "I approve this test as not applicable, as Section Head.",
        ["NotApplicableFinalApproved"] = "I give final approval that this test is not applicable, as QC Manager.",
        ["NotApplicableWithdrawn"] = "I withdraw the not-applicable declaration for this test.",
        ["MasterDataChanged"] = "I make this change to the master data.",
        ["RolePermissionsChanged"] = "I set the permissions of this role.",
        ["RoleDeleted"] = "I delete this role.",
        ["UserRoleChanged"] = "I change the role of this user.",
        ["SystemSettingChanged"] = "I change this system setting.",
        ["AccessReviewSigned"] = "I have reviewed this access review report and its findings and attest to the conclusion.",
        ["AuditTrailReviewed"] = "I have reviewed the audit trail entries in scope and attest to the conclusion.",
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

    // Approved, Rejected and Reviewed are signed on different kinds of record.
    // Keyed "meaning:EntityType"; anything not listed reads as the meaning alone.
    private static readonly Dictionary<string, string> RecordSentences = new()
    {
        ["Approved:WorkingStandardQualification"] = "I approve this working standard qualification and release the standard for analytical testing.",
        ["Rejected:WorkingStandardQualification"] = "I reject this working standard qualification.",
        ["Rejected:Media"] = "I reject this record; it is not released for use.",
        ["Rejected:Material"] = "I reject this record; it is not released for use.",
        ["Rejected:SolutionPreparation"] = "I reject this record; it is not released for use.",
        ["Rejected:Cryovial"] = "I reject this record; it is not released for use.",
        ["Approved:DocumentRevision"] = "I approve this document revision.",
        ["Reviewed:MasterDataImport"] = "I have verified this load against the approved source documents.",
    };

    // The "meaning:EntityType" keys that have their own sentence.
    public static IEnumerable<string> RecordSentenceKeys => RecordSentences.Keys;

    public static string SignatureMeaning(string? meaning, string? entityType = null) =>
        meaning is not null && entityType is not null && RecordSentences.TryGetValue($"{meaning}:{entityType}", out var specific)
            ? specific
            : meaning is not null && SignatureMeanings.TryGetValue(meaning, out var text) ? text : Humanize(meaning);

    // For a recorded signature: an identification signature attests to the decision named in its comment.
    public static string RecordedSignatureMeaning(string? meaning, string? comment, string? entityType = null) =>
        meaning == "IdentificationConfirmed"
            ? Services.Identification.IdentificationSignatureComment.SentenceFor(comment)
            : SignatureMeaning(meaning, entityType);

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
