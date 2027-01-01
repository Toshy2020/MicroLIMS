using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using System.Text.Json.Serialization;

namespace MicroLIMS.Application.DTOs;

// Request bodies of the master-data endpoints (api/masterdata/...).
// The Application services take them directly.

public record CreateWaterSamplingPointRequest(string Code, string Location, string TestingFrequency, List<string> AssignedTestCodes, int? WaterDepartmentId, FrequencyRuleDto? Frequency = null);
public record UpdateWaterSamplingPointRequest(string Code, string Location, string TestingFrequency, List<string> AssignedTestCodes, int? WaterDepartmentId, bool? IsActive = null, FrequencyRuleDto? Frequency = null);
public record SetWaterPointLabFrequencyRequest(
    FrequencyType? FrequencyType = null,
    FrequencyType? Type = null,
    int? FrequencyInterval = null,
    int? Interval = null,
    DayOfWeek? SamplingWeekday = null,
    int? FrequencyAnchorMonth = null,
    int? AnchorMonth = null,
    int? FrequencyWeekOfMonth = null,
    int? WeekOfMonth = null)
{
    public FrequencyRuleDto ToRuleDto() => new(
        Type ?? FrequencyType,
        Interval ?? FrequencyInterval,
        SamplingWeekday,
        AnchorMonth ?? FrequencyAnchorMonth,
        WeekOfMonth ?? FrequencyWeekOfMonth);
}
public record CreateWaterDepartmentRequest(string Name);
public record UpdateWaterDepartmentRequest(string Name, bool? IsActive = null);
public record CreateWaterSamplingConfigRequest(
    int WaterSamplingPointId,
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    string? Unit = null,
    LimitType? LimitType = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool LowerInclusive = true,
    bool UpperInclusive = true,
    string? ExpectedResultText = null);
public record UpdateWaterSamplingConfigRequest(
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    string? Unit = null,
    LimitType? LimitType = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool LowerInclusive = true,
    bool UpperInclusive = true,
    string? ExpectedResultText = null);
public record CreateDepartmentRequest(string Name, string Class, string TestingFrequency, FrequencyRuleDto? Frequency = null);
public record CreateRoomRequest(string Name, int DepartmentId, string GradeClassification, RoomKind Kind = RoomKind.Room, int? ParentRoomId = null, FrequencyRuleDto? Frequency = null, int? GradeId = null);
public record UpdateDepartmentRequest(string Name, string Class, string TestingFrequency, bool? IsActive = null, FrequencyRuleDto? Frequency = null);
public record UpdateRoomRequest(string Name, int DepartmentId, string GradeClassification, bool? IsActive = null, RoomKind? Kind = null, int? ParentRoomId = null, FrequencyRuleDto? Frequency = null, int? GradeId = null);
public record UpdateRoomTestConfigRequest(string TestType, string TestCode, string AlertLimit, string ActionLimit, string SpecLimit, string? Unit = null, bool? IsActive = null);
public record CreateMachineRequest(string Name);
public record UpdateMachineRequest(string Name, bool? IsActive = null);
public record CreateMachinePartRequest(string Name, int MachineId);
public record UpdateMachinePartRequest(string Name, int MachineId, bool? IsActive = null);
public record UpdateMachinePartConfigRequest(
    string TestType,
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    bool IsPathogenTest = false,
    string? Unit = null,
    bool? IsActive = null,
    LimitType? LimitType = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool LowerInclusive = true,
    bool UpperInclusive = true,
    string? ExpectedResultText = null);
public record SpecificationStageDto(int? Id, int StageNumber, string StageLabel, string AcceptanceCriteriaText);
public record CreateSpecificationRequest(
    int ItemId,
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    string? Unit = null,
    decimal? DilutionFactor = null,
    string? ParameterName = null,
    int? DisplayOrder = null,
    LimitType? LimitType = null,
    string? ReferenceStandard = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool? LowerInclusive = null,
    bool? UpperInclusive = null,
    decimal? Target = null,
    decimal? Tolerance = null,
    ToleranceMode? ToleranceMode = null,
    string? ExpectedResultText = null,
    ExpectedPresence? ExpectedState = null,
    decimal? SampleQuantity = null,
    string? SampleQuantityUnit = null,
    List<SpecificationStageDto>? Stages = null,
    ResultBasis? ResultBasis = null,
    decimal? LabelClaim = null,
    string? LabelClaimUnit = null,
    DosageForm? DosageForm = null,
    int? HplcMethodAnalyteId = null,
    ProductionStageRole? ProductionStageRole = null,
    int? IcpTestElementId = null,
    string? Grade = null,
    RelatedSubstanceRow? RelatedSubstanceRow = null,
    int? HplcMethodImpurityId = null);

public record UpdateSpecificationRequest(
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    string? Unit = null,
    decimal? DilutionFactor = null,
    string? ParameterName = null,
    int? DisplayOrder = null,
    LimitType? LimitType = null,
    string? ReferenceStandard = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool? LowerInclusive = null,
    bool? UpperInclusive = null,
    decimal? Target = null,
    decimal? Tolerance = null,
    ToleranceMode? ToleranceMode = null,
    string? ExpectedResultText = null,
    ExpectedPresence? ExpectedState = null,
    decimal? SampleQuantity = null,
    string? SampleQuantityUnit = null,
    List<SpecificationStageDto>? Stages = null,
    ResultBasis? ResultBasis = null,
    decimal? LabelClaim = null,
    string? LabelClaimUnit = null,
    DosageForm? DosageForm = null,
    int? HplcMethodAnalyteId = null,
    ProductionStageRole? ProductionStageRole = null,
    int? IcpTestElementId = null,
    string? Grade = null,
    RelatedSubstanceRow? RelatedSubstanceRow = null,
    int? HplcMethodImpurityId = null);

// GET shape for specifications - every field the frontend already binds to,
// unchanged, plus CanEdit/SectionName so the UI can show the other lab's
// rows read-only (Task 9 - specification rows are owned by their test's lab).
public record SpecificationRowDto(
    int Id,
    int ItemId,
    string TestCode,
    string AlertLimit,
    string ActionLimit,
    string SpecLimit,
    string Unit,
    decimal? DilutionFactor,
    string ParameterName,
    int DisplayOrder,
    LimitType LimitType,
    string? ReferenceStandard,
    decimal? LowerLimit,
    decimal? UpperLimit,
    bool LowerInclusive,
    bool UpperInclusive,
    decimal? Target,
    decimal? Tolerance,
    ToleranceMode? ToleranceMode,
    string? ExpectedResultText,
    ExpectedPresence? ExpectedState,
    decimal? SampleQuantity,
    string? SampleQuantityUnit,
    ResultBasis? ResultBasis,
    decimal? LabelClaim,
    string? LabelClaimUnit,
    DosageForm? DosageForm,
    List<SpecificationStageResponse> Stages,
    bool CanEdit,
    string SectionName,
    int? HplcMethodAnalyteId = null,
    ProductionStageRole? ProductionStageRole = null,
    int? IcpTestElementId = null,
    string? Grade = null,
    RelatedSubstanceRow? RelatedSubstanceRow = null,
    int? HplcMethodImpurityId = null)
{
    // The record's row version, sent back as If-Match with an edit.
    public uint Version { get; init; }
    public bool IsRetired { get; init; }
    public DateTime? RetiredAt { get; init; }
    public int? RetiredByUserId { get; init; }
}
public record CreateProductionStageRequest(string Name, ProductionStageRole Role);
public record UpdateProductionStageRequest(string Name, ProductionStageRole Role);
public record CreateEquipmentRequest(
    string Name,
    string Code,
    EquipmentType Type,
    string? Location,
    decimal? SetPointTemperature,
    DateTime? CalibrationDueDate,
    string? Vendor = null,
    CdsSoftware? CdsSoftware = null,
    string? ConnectionSettings = null,
    int? SectionId = null,
    int? EquipmentInventoryId = null);

public record UpdateEquipmentRequest(
    string Name,
    string Code,
    EquipmentType Type,
    string? Location,
    decimal? SetPointTemperature,
    DateTime? CalibrationDueDate,
    string? Vendor = null,
    CdsSoftware? CdsSoftware = null,
    string? ConnectionSettings = null,
    int? SectionId = null,
    int? EquipmentInventoryId = null);
public record CreateRoomTestConfigRequest(int RoomId, string TestType, string TestCode, string AlertLimit, string ActionLimit, string SpecLimit, string? Unit = null);
public record CreateMachinePartConfigRequest(
    int MachinePartId,
    string TestType,
    string TestCode,
    string? AlertLimit = null,
    string? ActionLimit = null,
    string? SpecLimit = null,
    bool IsPathogenTest = false,
    string? Unit = null,
    LimitType? LimitType = null,
    decimal? LowerLimit = null,
    decimal? UpperLimit = null,
    bool LowerInclusive = true,
    bool UpperInclusive = true,
    string? ExpectedResultText = null);
public record CreateMediaProductRequest(string Name, string Code);
public record UpdateMediaProductRequest(string Name);
public record ChangeMediaProductCodeRequest(string Code, string Reason, string Password);
public record ChangeMaterialMasterEntryCodeRequest(string Code, string Reason, string Password);
public record ChangeReferenceOrganismCodeRequest(string Code, string Reason, string Password);
public record CreateMediaIncubationConditionRequest(int MediaProductId, int IncubationMinHours, int IncubationMaxHours, decimal TemperatureMin, decimal TemperatureMax);
public record UpdateMediaIncubationConditionRequest(int IncubationMinHours, int IncubationMaxHours, decimal TemperatureMin, decimal TemperatureMax);
public record CreateMediaConfigurationChallengeRequest(int OrganismId, ChallengeRole? ChallengeRole, string? ExpectedDescription, string? InitialInoculum);
public record CreateMediaConfigurationRequest(int MediaProductId, EvaluationType EvaluationType, int MediaIncubationConditionId, decimal? RecoveryPercentMin, decimal? RecoveryPercentMax, List<CreateMediaConfigurationChallengeRequest>? Challenges);
public record UpdateMediaConfigurationRequest(int MediaProductId, EvaluationType EvaluationType, int MediaIncubationConditionId, decimal? RecoveryPercentMin, decimal? RecoveryPercentMax, List<CreateMediaConfigurationChallengeRequest>? Challenges);
public record CreateOrganismRequest(string ScientificName, string? AtccNumber, string? CommonName, string? Description, string? Genus = null);
public record UpdateOrganismRequest(string ScientificName, string? AtccNumber, string? CommonName, string? Description, string? Genus = null);
public record CreateTestDefinitionRequest(
    string Code,
    string DisplayName,
    int? SectionId = null,
    WorkflowType WorkflowType = WorkflowType.Observation,
    EquationType EquationType = EquationType.None,
    bool RequiresSystemSuitability = false,
    string? MethodAbbreviation = null,
    decimal? SstMaxRsdPercent = null,
    decimal? SstMinResolution = null,
    decimal? SstMaxTailingFactor = null,
    decimal? SstMinTheoreticalPlates = null,
    int? ReplicateCount = null,
    MeasurementEvaluationBasis? EvaluationBasis = null,
    string? ConditionFields = null,
    bool? UsesTare = null,
    decimal? DissolutionS1Offset = null,
    decimal? DissolutionS2MinOffset = null,
    decimal? DissolutionS3MinOffset = null,
    decimal? DissolutionS3MaxBelowS2Min = null,
    int? DisintegrationStage1Units = null,
    int? DisintegrationStage2Units = null,
    int? DisintegrationMaxStage1Failures = null,
    int? DisintegrationMinPassTotal = null,
    int? WvUnitCount = null,
    decimal? WvTabletBand1MaxMg = null,
    decimal? WvTabletBand1Percent = null,
    decimal? WvTabletBand2MaxMg = null,
    decimal? WvTabletBand2Percent = null,
    decimal? WvTabletBand3Percent = null,
    int? WvTabletMaxOutside = null,
    decimal? WvCapsuleInnerPercent = null,
    decimal? WvCapsuleOuterPercent = null,
    int? WvCapsuleS1MaxOutside = null,
    int? WvCapsuleS1MaxForRetest = null,
    int? WvCapsuleS2ExtraUnits = null,
    int? WvCapsuleS2MaxOutside = null,
    int? HplcMethodId = null,
    TitrationType? TitrationType = null,
    bool? TitrationNonAqueous = null,
    TitrationMode? TitrationMode = null,
    TitrationCalculation? TitrationCalculation = null,
    int? TitrantSolutionMasterId = null,
    decimal? TitrationEquivalencyFactor = null,
    bool? TitrationBlankRequired = null,
    int? TitrationExcessSolutionMasterId = null,
    decimal? TitrationExcessVolumeMl = null,
    decimal? TitrationMaxRsdPercent = null,
    TitrationEndpoint? TitrationEndpoint = null,
    int? TitrationIndicatorEntryId = null,
    bool? TitrationTempCorrection = null,
    decimal? TitrationExpansionCoefficient = null,
    int? TitrationStandardEntryId = null,
    PhyschemArea? PhyschemArea = null,
    bool? PerContainer = null,
    MoistureRole? MoistureRole = null,
    UvCalculationMode? UvCalculationMode = null,
    decimal? UvSpecificAbsorbance = null,
    decimal? UvTotalVolumeMl = null,
    decimal? UvStandardVolumeMl = null,
    int? UvStandardEntryId = null)
{
    // System.Text.Json cannot bind a constructor with more than 64 parameters
    // and this one has more, so the body is bound through this constructor and
    // the init setters instead. Without it every POST/PUT fails model binding.
    [JsonConstructor]
    public CreateTestDefinitionRequest() : this(string.Empty, string.Empty) { }

    // ICP method assay tests (set through init for the same reason as above).
    public IcpTestMode? IcpMode { get; init; }
    public IcpSampleForm? IcpSampleForm { get; init; }
    public decimal? IcpTheoreticalAmount { get; init; }
    public decimal? IcpSpecificGravity { get; init; }
    public List<MicroLIMS.Application.Services.MasterData.IcpTestElementInput>? IcpElements { get; init; }

    // Certificate of Analysis position inside the test's group (1-9999); null = none.
    public int? CoaDisplayOrder { get; init; }

    // Group in after cleaning; see CleaningTechniques. Null keeps the stored group.
    public CleaningGroup? CleaningGroup { get; init; }
}

public sealed record SaveTestWithStepsRequest(
    CreateTestDefinitionRequest Test,
    IReadOnlyList<CreateTestWorkflowStepRequest> Steps,
    IReadOnlyList<CreateTestDefinitionStageReplicateRequest> Stages);

// SectionId: move the test to another laboratory section (null = keep). Test
// orders already created keep the section they were created with.
public record UpdateTestDefinitionRequest(
    string Code,
    string DisplayName,
    int? SectionId = null,
    WorkflowType? WorkflowType = null,
    EquationType? EquationType = null,
    bool? RequiresSystemSuitability = null,
    string? MethodAbbreviation = null,
    decimal? SstMaxRsdPercent = null,
    decimal? SstMinResolution = null,
    decimal? SstMaxTailingFactor = null,
    decimal? SstMinTheoreticalPlates = null,
    int? ReplicateCount = null,
    MeasurementEvaluationBasis? EvaluationBasis = null,
    string? ConditionFields = null,
    bool? UsesTare = null,
    decimal? DissolutionS1Offset = null,
    decimal? DissolutionS2MinOffset = null,
    decimal? DissolutionS3MinOffset = null,
    decimal? DissolutionS3MaxBelowS2Min = null,
    int? DisintegrationStage1Units = null,
    int? DisintegrationStage2Units = null,
    int? DisintegrationMaxStage1Failures = null,
    int? DisintegrationMinPassTotal = null,
    int? WvUnitCount = null,
    decimal? WvTabletBand1MaxMg = null,
    decimal? WvTabletBand1Percent = null,
    decimal? WvTabletBand2MaxMg = null,
    decimal? WvTabletBand2Percent = null,
    decimal? WvTabletBand3Percent = null,
    int? WvTabletMaxOutside = null,
    decimal? WvCapsuleInnerPercent = null,
    decimal? WvCapsuleOuterPercent = null,
    int? WvCapsuleS1MaxOutside = null,
    int? WvCapsuleS1MaxForRetest = null,
    int? WvCapsuleS2ExtraUnits = null,
    int? WvCapsuleS2MaxOutside = null,
    int? HplcMethodId = null,
    TitrationType? TitrationType = null,
    bool? TitrationNonAqueous = null,
    TitrationMode? TitrationMode = null,
    TitrationCalculation? TitrationCalculation = null,
    int? TitrantSolutionMasterId = null,
    decimal? TitrationEquivalencyFactor = null,
    bool? TitrationBlankRequired = null,
    int? TitrationExcessSolutionMasterId = null,
    decimal? TitrationExcessVolumeMl = null,
    decimal? TitrationMaxRsdPercent = null,
    TitrationEndpoint? TitrationEndpoint = null,
    int? TitrationIndicatorEntryId = null,
    bool? TitrationTempCorrection = null,
    decimal? TitrationExpansionCoefficient = null,
    int? TitrationStandardEntryId = null,
    PhyschemArea? PhyschemArea = null,
    bool? PerContainer = null,
    MoistureRole? MoistureRole = null,
    UvCalculationMode? UvCalculationMode = null,
    decimal? UvSpecificAbsorbance = null,
    decimal? UvTotalVolumeMl = null,
    decimal? UvStandardVolumeMl = null,
    int? UvStandardEntryId = null)
{
    // System.Text.Json cannot bind a constructor with more than 64 parameters
    // and this one has more, so the body is bound through this constructor and
    // the init setters instead. Without it every POST/PUT fails model binding.
    [JsonConstructor]
    public UpdateTestDefinitionRequest() : this(string.Empty, string.Empty) { }

    private readonly int? _requalificationMonths;
    internal bool HasRequalificationMonths { get; private init; }

    // An omitted field preserves the stored interval. Explicit null clears it.
    public int? RequalificationMonths
    {
        get => _requalificationMonths;
        init
        {
            _requalificationMonths = value;
            HasRequalificationMonths = true;
        }
    }

    // ICP method assay tests (set through init for the same reason as above).
    public IcpTestMode? IcpMode { get; init; }
    public IcpSampleForm? IcpSampleForm { get; init; }
    public decimal? IcpTheoreticalAmount { get; init; }
    public decimal? IcpSpecificGravity { get; init; }
    public List<MicroLIMS.Application.Services.MasterData.IcpTestElementInput>? IcpElements { get; init; }

    // Required (5-500 chars) when a titration setting changes; see TitrationDefinitionRules.Snapshot.
    public string? ChangeReason { get; init; }

    // Certificate of Analysis position inside the test's group: null keeps the
    // current value, 0 clears it, 1-9999 sets it.
    public int? CoaDisplayOrder { get; init; }

    // Group in after cleaning; see CleaningTechniques. Null keeps the stored group.
    public CleaningGroup? CleaningGroup { get; init; }
}
public record SpecificationDeleteOutcome(string Outcome, int Id);

public record ValidateSpecificationRequest
{
    public int? Id { get; init; }
    public int? ItemId { get; init; }
    public string TestCode { get; init; } = string.Empty;
    public string? AlertLimit { get; init; }
    public string? ActionLimit { get; init; }
    public string? SpecLimit { get; init; }
    public string? Unit { get; init; }
    public decimal? DilutionFactor { get; init; }
    public string? ParameterName { get; init; }
    public int? DisplayOrder { get; init; }
    public LimitType? LimitType { get; init; }
    public string? ReferenceStandard { get; init; }
    public decimal? LowerLimit { get; init; }
    public decimal? UpperLimit { get; init; }
    public bool? LowerInclusive { get; init; }
    public bool? UpperInclusive { get; init; }
    public decimal? Target { get; init; }
    public decimal? Tolerance { get; init; }
    public ToleranceMode? ToleranceMode { get; init; }
    public string? ExpectedResultText { get; init; }
    public ExpectedPresence? ExpectedState { get; init; }
    public decimal? SampleQuantity { get; init; }
    public string? SampleQuantityUnit { get; init; }
    public List<SpecificationStageDto>? Stages { get; init; }
    public ResultBasis? ResultBasis { get; init; }
    public decimal? LabelClaim { get; init; }
    public string? LabelClaimUnit { get; init; }
    public DosageForm? DosageForm { get; init; }
    public int? HplcMethodAnalyteId { get; init; }
    public ProductionStageRole? ProductionStageRole { get; init; }
    public int? IcpTestElementId { get; init; }
    public string? Grade { get; init; }
    public RelatedSubstanceRow? RelatedSubstanceRow { get; init; }
    public int? HplcMethodImpurityId { get; init; }
}

public record ValidateTestDefinitionRequest
{
    public int? Id { get; init; }
    public string Code { get; init; } = string.Empty;
    public string DisplayName { get; init; } = string.Empty;
    public int? SectionId { get; init; }
    public WorkflowType? WorkflowType { get; init; }
    public EquationType? EquationType { get; init; }
    public bool? RequiresSystemSuitability { get; init; }
    public string? MethodAbbreviation { get; init; }
    public decimal? SstMaxRsdPercent { get; init; }
    public decimal? SstMinResolution { get; init; }
    public decimal? SstMaxTailingFactor { get; init; }
    public decimal? SstMinTheoreticalPlates { get; init; }
    public int? ReplicateCount { get; init; }
    public MeasurementEvaluationBasis? EvaluationBasis { get; init; }
    public string? ConditionFields { get; init; }
    public bool? UsesTare { get; init; }
    public decimal? DissolutionS1Offset { get; init; }
    public decimal? DissolutionS2MinOffset { get; init; }
    public decimal? DissolutionS3MinOffset { get; init; }
    public decimal? DissolutionS3MaxBelowS2Min { get; init; }
    public int? DisintegrationStage1Units { get; init; }
    public int? DisintegrationStage2Units { get; init; }
    public int? DisintegrationMaxStage1Failures { get; init; }
    public int? DisintegrationMinPassTotal { get; init; }
    public int? WvUnitCount { get; init; }
    public decimal? WvTabletBand1MaxMg { get; init; }
    public decimal? WvTabletBand1Percent { get; init; }
    public decimal? WvTabletBand2MaxMg { get; init; }
    public decimal? WvTabletBand2Percent { get; init; }
    public decimal? WvTabletBand3Percent { get; init; }
    public int? WvTabletMaxOutside { get; init; }
    public decimal? WvCapsuleInnerPercent { get; init; }
    public decimal? WvCapsuleOuterPercent { get; init; }
    public int? WvCapsuleS1MaxOutside { get; init; }
    public int? WvCapsuleS1MaxForRetest { get; init; }
    public int? WvCapsuleS2ExtraUnits { get; init; }
    public int? WvCapsuleS2MaxOutside { get; init; }
    public int? HplcMethodId { get; init; }
    public TitrationType? TitrationType { get; init; }
    public bool? TitrationNonAqueous { get; init; }
    public TitrationMode? TitrationMode { get; init; }
    public TitrationCalculation? TitrationCalculation { get; init; }
    public int? TitrantSolutionMasterId { get; init; }
    public decimal? TitrationEquivalencyFactor { get; init; }
    public bool? TitrationBlankRequired { get; init; }
    public int? TitrationExcessSolutionMasterId { get; init; }
    public decimal? TitrationExcessVolumeMl { get; init; }
    public decimal? TitrationMaxRsdPercent { get; init; }
    public TitrationEndpoint? TitrationEndpoint { get; init; }
    public int? TitrationIndicatorEntryId { get; init; }
    public bool? TitrationTempCorrection { get; init; }
    public decimal? TitrationExpansionCoefficient { get; init; }
    public int? TitrationStandardEntryId { get; init; }
    public PhyschemArea? PhyschemArea { get; init; }
    public bool? PerContainer { get; init; }
    public MoistureRole? MoistureRole { get; init; }
    public UvCalculationMode? UvCalculationMode { get; init; }
    public decimal? UvSpecificAbsorbance { get; init; }
    public decimal? UvTotalVolumeMl { get; init; }
    public decimal? UvStandardVolumeMl { get; init; }
    public int? UvStandardEntryId { get; init; }
    public IcpTestMode? IcpMode { get; init; }
    public IcpSampleForm? IcpSampleForm { get; init; }
    public decimal? IcpTheoreticalAmount { get; init; }
    public decimal? IcpSpecificGravity { get; init; }
    public List<MicroLIMS.Application.Services.MasterData.IcpTestElementInput>? IcpElements { get; init; }
    public int? CoaDisplayOrder { get; init; }

    // Group in after cleaning; see CleaningTechniques. Null keeps the stored group.
    public CleaningGroup? CleaningGroup { get; init; }

    public CreateTestDefinitionRequest ToCreateRequest() => new(
        Code, DisplayName, SectionId, WorkflowType ?? Domain.Enums.WorkflowType.CountTest,
        EquationType ?? Domain.Enums.EquationType.None, RequiresSystemSuitability ?? false,
        MethodAbbreviation, SstMaxRsdPercent, SstMinResolution, SstMaxTailingFactor, SstMinTheoreticalPlates,
        ReplicateCount, EvaluationBasis, ConditionFields, UsesTare,
        DissolutionS1Offset, DissolutionS2MinOffset, DissolutionS3MinOffset, DissolutionS3MaxBelowS2Min,
        DisintegrationStage1Units, DisintegrationStage2Units, DisintegrationMaxStage1Failures, DisintegrationMinPassTotal,
        WvUnitCount, WvTabletBand1MaxMg, WvTabletBand1Percent, WvTabletBand2MaxMg, WvTabletBand2Percent,
        WvTabletBand3Percent, WvTabletMaxOutside, WvCapsuleInnerPercent, WvCapsuleOuterPercent,
        WvCapsuleS1MaxOutside, WvCapsuleS1MaxForRetest, WvCapsuleS2ExtraUnits, WvCapsuleS2MaxOutside,
        HplcMethodId, TitrationType, TitrationNonAqueous, TitrationMode, TitrationCalculation,
        TitrantSolutionMasterId, TitrationEquivalencyFactor, TitrationBlankRequired,
        TitrationExcessSolutionMasterId, TitrationExcessVolumeMl, TitrationMaxRsdPercent,
        TitrationEndpoint, TitrationIndicatorEntryId, TitrationTempCorrection, TitrationExpansionCoefficient,
        TitrationStandardEntryId, PhyschemArea, PerContainer, MoistureRole,
        UvCalculationMode, UvSpecificAbsorbance, UvTotalVolumeMl, UvStandardVolumeMl, UvStandardEntryId)
    {
        IcpMode = IcpMode,
        IcpSampleForm = IcpSampleForm,
        IcpTheoreticalAmount = IcpTheoreticalAmount,
        IcpSpecificGravity = IcpSpecificGravity,
        IcpElements = IcpElements,
        CoaDisplayOrder = CoaDisplayOrder,
        CleaningGroup = CleaningGroup
    };

    public UpdateTestDefinitionRequest ToUpdateRequest() => new(
        Code, DisplayName, SectionId, WorkflowType, EquationType, RequiresSystemSuitability,
        MethodAbbreviation, SstMaxRsdPercent, SstMinResolution, SstMaxTailingFactor, SstMinTheoreticalPlates,
        ReplicateCount, EvaluationBasis, ConditionFields, UsesTare,
        DissolutionS1Offset, DissolutionS2MinOffset, DissolutionS3MinOffset, DissolutionS3MaxBelowS2Min,
        DisintegrationStage1Units, DisintegrationStage2Units, DisintegrationMaxStage1Failures, DisintegrationMinPassTotal,
        WvUnitCount, WvTabletBand1MaxMg, WvTabletBand1Percent, WvTabletBand2MaxMg, WvTabletBand2Percent,
        WvTabletBand3Percent, WvTabletMaxOutside, WvCapsuleInnerPercent, WvCapsuleOuterPercent,
        WvCapsuleS1MaxOutside, WvCapsuleS1MaxForRetest, WvCapsuleS2ExtraUnits, WvCapsuleS2MaxOutside,
        HplcMethodId, TitrationType, TitrationNonAqueous, TitrationMode, TitrationCalculation,
        TitrantSolutionMasterId, TitrationEquivalencyFactor, TitrationBlankRequired,
        TitrationExcessSolutionMasterId, TitrationExcessVolumeMl, TitrationMaxRsdPercent,
        TitrationEndpoint, TitrationIndicatorEntryId, TitrationTempCorrection, TitrationExpansionCoefficient,
        TitrationStandardEntryId, PhyschemArea, PerContainer, MoistureRole,
        UvCalculationMode, UvSpecificAbsorbance, UvTotalVolumeMl, UvStandardVolumeMl, UvStandardEntryId)
    {
        IcpMode = IcpMode,
        IcpSampleForm = IcpSampleForm,
        IcpTheoreticalAmount = IcpTheoreticalAmount,
        IcpSpecificGravity = IcpSpecificGravity,
        IcpElements = IcpElements,
        CoaDisplayOrder = CoaDisplayOrder,
        CleaningGroup = CleaningGroup
    };
}

public record UpdateWorkflowTypeRequest(WorkflowType WorkflowType);

public record StepMediaRequest(int MediaProductId, bool IsRequired, int DisplayOrder, int? MediaIncubationConditionId);
public record IncubationStageRequest(int StageNumber, decimal TempMin, decimal TempMax, int IncubationMinHours, int IncubationMaxHours);
// PhenotypicTestType (single) is kept alongside the new PhenotypicTestTypes
// list for backward compatibility - an older client sending only the single
// field still works. When the list is supplied, it drives the step's
// bundled phenotypic tests; the single field is still stored too (whatever
// the client sends) since some existing chained-step templates rely on it.
public record CreateTestWorkflowStepRequest(string StepName, int IncubationMinHours, int IncubationMaxHours, decimal TemperatureMin, decimal TemperatureMax, bool IsFinalStep, StepType StepType, int? TargetOrganismId, List<StepMediaRequest> StepMedia, bool RequiresIncubationTransfer, List<IncubationStageRequest>? IncubationStages, int? ConfirmatoryMediaCount, PhenotypicTestType? PhenotypicTestType, List<PhenotypicTestType>? PhenotypicTestTypes = null, bool PhotoRequired = false);
public record UpdateTestWorkflowStepRequest(string StepName, int IncubationMinHours, int IncubationMaxHours, decimal TemperatureMin, decimal TemperatureMax, bool IsFinalStep, StepType StepType, int? TargetOrganismId, List<StepMediaRequest> StepMedia, bool RequiresIncubationTransfer, List<IncubationStageRequest>? IncubationStages, int? ConfirmatoryMediaCount, PhenotypicTestType? PhenotypicTestType, List<PhenotypicTestType>? PhenotypicTestTypes = null, bool PhotoRequired = false);
public record MoveTestWorkflowStepRequest(string Direction);

// Backs the Items Master's category-dependent dynamic forms: Product ->
// Specification, Water -> Sampling Points, EM -> Rooms, After Cleaning
// -> Machine Parts (gap analysis - "Dynamic Forms").
public record SetAutoclaveProgramStatusHttpRequest(bool IsActive, string? Comment);

public record EquationTypeDto(
    string Code,
    string Name,
    string FormulaText,
    IReadOnlyList<string> RequiredInputs);
