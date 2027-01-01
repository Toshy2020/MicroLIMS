using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// The Test Master - the single canonical list of TestCode values used
// everywhere a test is assigned to something (Item.AssignedTests/
// Specifications, WaterSamplingPoint.AssignedTestCodes,
// RoomTestConfiguration, MachinePartConfiguration). Those places still
// store a plain TestCode string - this table exists so the UI can offer
// a picker sourced from one place instead of everyone free-typing a
// code by hand, which is exactly how a typo could silently misroute a
// sample.
//
// WorkflowType + Steps (TestWorkflowStep) are the configurable
// replacement for what used to be hardcoded per-test-code chains in
// PathogenWorkflowEngine/CountTestWorkflowEngine - TestWorkflowEngine
// reads these to know what to do for ANY test code, never comparing
// against a literal code itself.
public class TestDefinition : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public string Code { get; set; } = string.Empty; // e.g. "TAMC", "PATHOGEN_SALMONELLA"
    public string DisplayName { get; set; } = string.Empty; // e.g. "Total Aerobic Microbial Count", "Pathogen - Salmonella"

    public int? RequalificationMonths { get; set; }

    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    // Physicochemical section tests only (null elsewhere): which area(s) use the test.
    public PhyschemArea? PhyschemArea { get; set; }

    public WorkflowType WorkflowType { get; set; } = WorkflowType.Observation;

    // Position of the test on the one-row-per-test Certificate of Analysis
    // (Product, Raw Material, Packaging) inside its group, set by the Section
    // Head. The group itself comes from the section and workflow type (see
    // CoaTestOrdering); null sorts after numbered tests, by display name.
    public int? CoaDisplayOrder { get; set; }

    // Physicochemical tests that are not HPLC or ICP method assays (null elsewhere): whether
    // after cleaning treats the test as a UV scan or as an other test such as pH.
    public CleaningGroup? CleaningGroup { get; set; }

    // Qualitative tests only: one result per sample container instead of one per sample.
    public bool PerContainer { get; set; }

    // Which moisture measurement this test supplies (RM dried/anhydrous basis assays look it up).
    public MoistureRole MoistureRole { get; set; } = MoistureRole.None;
    public List<TestWorkflowStep> Steps { get; set; } = new();

    // Frozen tests are hidden from TestCodePicker/TestCodePickerMulti's
    // dropdown for new selections, but stay in the table (and keep
    // rendering correctly on anything that already references their
    // Code) so existing assignments aren't disrupted.
    public bool IsActive { get; set; } = true;

    // Finished Product / HPLC fields
    public EquationType EquationType { get; set; } = EquationType.None;
    public bool RequiresSystemSuitability { get; set; }
    public string? MethodAbbreviation { get; set; }

    // Acceptance criteria, all nullable (null = not checked)
    public decimal? SstMaxRsdPercent { get; set; }
    public decimal? SstMinResolution { get; set; }
    public decimal? SstMaxTailingFactor { get; set; }
    public decimal? SstMinTheoreticalPlates { get; set; }

    // Finished Product / Numeric Measurement criteria
    public int? ReplicateCount { get; set; }
    public MeasurementEvaluationBasis? EvaluationBasis { get; set; }

    // Finished Product / Gravimetric criteria
    public string? ConditionFields { get; set; }
    public bool? UsesTare { get; set; }

    // Finished Product / Dissolution criteria
    public decimal? DissolutionS1Offset { get; set; }
    public decimal? DissolutionS2MinOffset { get; set; }
    public decimal? DissolutionS3MinOffset { get; set; }
    public decimal? DissolutionS3MaxBelowS2Min { get; set; }

    // Finished Product / Disintegration criteria
    public int? DisintegrationStage1Units { get; set; }
    public int? DisintegrationStage2Units { get; set; }
    public int? DisintegrationMaxStage1Failures { get; set; }
    public int? DisintegrationMinPassTotal { get; set; }

    // Finished Product / Weight Variation criteria
    public int? WvUnitCount { get; set; }
    public decimal? WvTabletBand1MaxMg { get; set; }
    public decimal? WvTabletBand1Percent { get; set; }
    public decimal? WvTabletBand2MaxMg { get; set; }
    public decimal? WvTabletBand2Percent { get; set; }
    public decimal? WvTabletBand3Percent { get; set; }
    public int? WvTabletMaxOutside { get; set; }
    public decimal? WvCapsuleInnerPercent { get; set; }
    public decimal? WvCapsuleOuterPercent { get; set; }
    public int? WvCapsuleS1MaxOutside { get; set; }
    public int? WvCapsuleS1MaxForRetest { get; set; }
    public int? WvCapsuleS2ExtraUnits { get; set; }
    public int? WvCapsuleS2MaxOutside { get; set; }

    // HPLC chain S3 - HplcMethodAssay tests point at a method master instead
    // of carrying their own analytes/SST criteria (spec 3.4).
    public int? HplcMethodId { get; set; }
    public HplcMethod? HplcMethod { get; set; }

    // ICP workspace - IcpMethodAssay tests define their own elements (with target ppm) and sample basis.
    public IcpTestMode? IcpMode { get; set; }
    public IcpSampleForm? IcpSampleForm { get; set; }          // Assay mode only
    public decimal? IcpTheoreticalAmount { get; set; }         // Th.Wt (g, solid) or Th.Vol (mL, liquid); Assay mode only
    public decimal? IcpSpecificGravity { get; set; }           // Sp.gr; liquid only
    public List<TestDefinitionIcpElement> IcpElements { get; set; } = new();

    // Titration assay criteria (null for every other workflow)
    public TitrationType? TitrationType { get; set; }
    public bool? TitrationNonAqueous { get; set; }
    public TitrationMode? TitrationMode { get; set; }
    public TitrationCalculation? TitrationCalculation { get; set; }
    public int? TitrantSolutionMasterId { get; set; }
    public SolutionMaster? TitrantSolutionMaster { get; set; }
    public decimal? TitrationEquivalencyFactor { get; set; }   // F, mg per mEq/mmol
    public bool? TitrationBlankRequired { get; set; }
    public int? TitrationExcessSolutionMasterId { get; set; }  // Residual: the VS added in excess
    public SolutionMaster? TitrationExcessSolutionMaster { get; set; }
    public decimal? TitrationExcessVolumeMl { get; set; }
    public decimal? TitrationMaxRsdPercent { get; set; }
    public TitrationEndpoint? TitrationEndpoint { get; set; }
    public int? TitrationIndicatorEntryId { get; set; }        // Visual: Indicator entry in Reagents & Reference Standards
    public MaterialMasterEntry? TitrationIndicatorEntry { get; set; }
    public string? TitrationIndicator { get; set; }            // the indicator entry's name, copied on save
    public bool? TitrationTempCorrection { get; set; }
    public decimal? TitrationExpansionCoefficient { get; set; }
    public int? TitrationStandardEntryId { get; set; }         // Relative: reference standard master entry
    public MaterialMasterEntry? TitrationStandardEntry { get; set; }

    // Finished Product / Raw Material UV Spectrophotometry criteria
    public UvCalculationMode? UvCalculationMode { get; set; }
    public decimal? UvSpecificAbsorbance { get; set; }
    public decimal? UvTotalVolumeMl { get; set; }
    public decimal? UvStandardVolumeMl { get; set; }
    public int? UvStandardEntryId { get; set; }                // StandardComparison: the standard material entry; only its lots are accepted
    public MaterialMasterEntry? UvStandardEntry { get; set; }

    // Finished Product / Standard-Comparison Assay - per-stage-role
    // standard/sample replicate counts. See TestDefinitionStageReplicate.
    public List<TestDefinitionStageReplicate> StageReplicates { get; set; } = new();
}


