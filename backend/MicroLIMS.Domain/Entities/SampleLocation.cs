using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// One row per Room/MachinePart included in an EM/After Cleaning batch
// sample's TestOrder - replaces the old model where each location got
// its own TestOrder. A TestOrder now represents one TestCode for the
// whole batch; this table is where the per-location result lives.
public class SampleLocation
{
    public int Id { get; set; }
    public int SampleId { get; set; }
    public Sample? Sample { get; set; }
    public int TestOrderId { get; set; }
    public TestOrder? TestOrder { get; set; }
    public LocationType LocationType { get; set; }
    public int? RoomTestConfigurationId { get; set; }
    public RoomTestConfiguration? RoomTestConfiguration { get; set; }
    public int? MachinePartConfigurationId { get; set; }
    public MachinePartConfiguration? MachinePartConfiguration { get; set; }
    public int? WaterSamplingPointId { get; set; }
    public WaterSamplingPoint? WaterSamplingPoint { get; set; }
    public int? SamplingConfigurationId { get; set; }   // count-test limits source; null for pathogen locations
    public SamplingConfiguration? SamplingConfiguration { get; set; }

    // The Annual Monitoring Plan occurrence this location fulfils, if the
    // session was started from the plan. A voided or cancelled test keeps
    // its link as history but no longer counts as fulfilling it.
    public int? MonitoringOccurrenceId { get; set; }
    public MonitoringOccurrence? MonitoringOccurrence { get; set; }

    public string? RawReadings { get; set; }   // comma-joined plate readings (water count only)

    // Shared across every location in the batch - set once when the
    // analyst opens the result grid for this TestOrder.
    public decimal DilutionFactor { get; set; }

    public decimal? CFUResult { get; set; }
    public decimal? CalculatedResult { get; set; }
    public string? ReportedResult { get; set; }

    // Snapshotted from the RoomTestConfiguration/MachinePartConfiguration
    // at result entry time, same reasoning as CountTestReading's own
    // Alert/Action/Spec snapshot - never re-read live after the fact.
    public string? AlertLimit { get; set; }
    public string? ActionLimit { get; set; }
    public string? SpecLimit { get; set; }
    public ResultStatus? Status { get; set; }

    // Set alongside CalculatedResult/Status in RecordBatchResultsAsync/
    // RecordWaterBatchReadingsAsync (IncubationStepRecorder.DeriveBatchLocationUnit)
    // - null for pathogen (Detected/Absent) locations, which have no unit.
    // EM/After Cleaning locations do NOT share Water/Product's
    // SamplePreparation.Unit-based derivation (TestWorkflowEngine.GetCfuUnit):
    // batch locations have no SamplePreparation row at all, so the unit is
    // keyed on RoomTestConfiguration.TestType / MachinePartConfiguration.TestType
    // instead, per QC Microbiology Supervisor sign-off (2026-08-22).
    public string? Unit { get; set; }

    // The location of the original test this retest location repeats; null on a first test.
    public int? OriginLocationId { get; set; }

    // The complete limit a chemistry result was judged against, kept so that a retest is judged
    // against the limit of the first result. Null for counts and for older records.
    public LimitType? JudgedLimitType { get; set; }
    public decimal? JudgedLowerLimit { get; set; }
    public decimal? JudgedUpperLimit { get; set; }
    public bool? JudgedLowerInclusive { get; set; }
    public bool? JudgedUpperInclusive { get; set; }
    public string? JudgedExpectedResultText { get; set; }
    public string? JudgedUnit { get; set; }

    public DateTime? EnteredAt { get; set; }
    public int? EnteredByUserId { get; set; }
    public bool PhotoRequiredAtReading { get; set; }
}
