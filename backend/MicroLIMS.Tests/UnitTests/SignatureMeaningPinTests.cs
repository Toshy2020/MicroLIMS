using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// Groundwork pin: SignatureMeaning values are stored as numbers in signed records.
// These values are stored as numbers in signed records; never renumber, rename or
// insert. Append new values at the end and extend this list in the same commit.
public class SignatureMeaningPinTests
{
    [Fact]
    public void Every_member_keeps_its_name_and_number()
    {
        var expected = new (string Name, int Number)[]
        {
            ("Reviewed", 0),
            ("Approved", 1),
            ("Rejected", 2),
            ("RetestRequested", 3),
            ("InvestigationOrdered", 4),
            ("PreparationConfirmed", 5),
            ("SampleCorrected", 6),
            ("SampleVoided", 7),
            ("MasterDataChanged", 8),
            ("SuitabilityRunPerformed", 9),
            ("ResultRecorded", 10),
            ("CalibrationRunPerformed", 11),
            ("CalibrationRunWithdrawn", 12),
            ("TestingClosed", 13),
            ("LaboratoryAdded", 14),
            ("TitrantStandardized", 15),
            ("TitrantDueAcknowledged", 16),
            ("BiologicalWasteDestroyed", 17),
            ("MonitoringPlanApproved", 18),
            ("MonitoringOccurrenceSkipped", 19),
            ("MonitoringOccurrenceWindowChanged", 20),
            ("MonitoringDeviationClosed", 21),
            ("EquipmentPlanApproved", 22),
            ("CalibrationRecorded", 23),
            ("MaintenanceEntryRecorded", 24),
            ("MaintenanceEntryVoided", 25),
            ("UserDeleted", 26),
            ("UserRoleChanged", 27),
            ("RolePermissionsChanged", 28),
            ("RoleDeleted", 29),
            ("SystemSettingChanged", 30),
            ("AccessReviewSigned", 31),
            ("TestsSelected", 32),
            ("NotApplicableHeadApproved", 33),
            ("NotApplicableFinalApproved", 34),
            ("NotApplicableWithdrawn", 35),
            ("TestOutsourced", 36),
            ("SampleAssignedToRun", 37),
            ("AuditTrailReviewed", 38),
            ("OosPhaseOneConcluded", 39),
            ("OosRetestPlanApproved", 40),
            ("OosInvestigationConcluded", 41),
            ("OosInvestigationReopened", 42),
            ("ExcursionReviewClosed", 43),
            ("NewSampleRequested", 44),
            ("AnalystQualified", 45),
            ("AnalystQualificationWithdrawn", 46),
            ("CompetencyOverride", 47),
            ("CompetencyGateChanged", 48),
            ("DeviationAssessed", 49),
            ("DeviationRejected", 50),
            ("QualityLabConclusion", 51),
            ("QualityApproved", 52),
            ("QualityClosed", 53),
            ("QualityCancelled", 54),
            ("CapaPlanApproved", 55),
            ("CapaCompletionVerified", 56),
            ("CapaEffectivenessChecked", 57),
            ("ChangeImpactAssessed", 58),
            ("ChangeApproved", 59),
            ("ChangeRejected", 60),
            ("ComplaintConcluded", 61),
            ("QualityExtensionDecided", 62),
            ("ChangeControlGateChanged", 63),
            ("ErpCorrectionApproved", 64),
            ("ErpHeldMessageReleased", 65),
            ("StabilityProtocolAuthored", 66),
            ("StabilityProtocolApproved", 67),
            ("StabilityAmendmentAuthored", 68),
            ("StabilityAmendmentApproved", 69),
            ("StabilityDiscontinued", 70),
            ("StabilityTimeZeroLinked", 71),
            ("StabilityPullJustified", 72),
            ("StabilityConclusionSigned", 73),
            ("StabilityReportApproved", 74),
            ("DisposalRequested", 75),
            ("DisposalApproved", 76),
            ("IdentificationConfirmed", 77),
            ("StabilityPullReplacedLate", 78),
            ("StabilityPullClosedMissed", 79),
            ("IdentificationReplacementRequested", 80),
            ("SampleVoidRequested", 81),
            ("LaboratoryAddedRequested", 82),
            ("MonitoringOccurrenceWindowChangeRequested", 83),
            ("MonitoringDeviationClosureRequested", 84),
            ("EquipmentStatusChanged", 85),
            ("CryovialBatchWithdrawn", 86),
            ("ObsolescenceApproved", 87),
        };

        var actual = Enum.GetValues<SignatureMeaning>()
            .Select(v => (v.ToString(), (int)v))
            .ToArray();

        Assert.Equal(expected, actual);
    }
}
