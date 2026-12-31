using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// Auto-created by the WorkflowEngine when a Sample is received - never
// created manually by a user (Frozen Principle: "No manual test creation").
public class TestOrder
{
    public int Id { get; set; }
    public int SampleId { get; set; }
    public Sample? Sample { get; set; }
    public string TestCode { get; set; } = string.Empty;

    // Copied from the TestDefinition at creation; never recomputed if the test later moves section.
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    public ApprovalStatus Status { get; set; } = ApprovalStatus.Pending;
    public WorkflowStep CurrentStep { get; set; } = WorkflowStep.Waiting;
    public int? AssignedAnalystId { get; set; }

    // Set true when a RetestRetainedSample decision creates a fresh
    // TestOrder to replace this one - the workflow engine's step
    // completion check treats a step as permanently done once any result
    // row exists for it, so a retest can never reuse the same row. Old
    // superseded rows are kept (never deleted) as history.
    public bool IsSuperseded { get; set; }

    // EM only - which Room this TestOrder's checked (Room x TestType)
    // preparation selection came from. Needed so TestWorkflowEngine can
    // look up this Room's RoomTestConfiguration limits at result time
    // (the same way Product uses Specification and Water uses
    // SamplingConfiguration) instead of trusting a client-supplied limit.
    public int? RoomId { get; set; }
    public Room? Room { get; set; }

    // Set when the lab closes its testing after another lab rejected the
    // sample: the step (and incubation stage, when there was one) the test
    // had reached, shown in the sample summary.
    public WorkflowStep? CancelledAtStep { get; set; }
    public int? CancelledAtStage { get; set; }

    public string? OutsourcedToLab { get; set; }
    public DateTime? OutsourcedAt { get; set; }
    public int? OutsourcedByUserId { get; set; }

    // The specification rows this order's result was judged against (JSON). A retest is judged against
    // the rows of the first result (FirstResultLimits).
    public string? JudgedLimitsJson { get; set; }

    // The settings outside those rows that decide pass or fail (stage rules, bands, method limits).
    public string? JudgedSettingsJson { get; set; }

    // SOP revision in force at the first recorded step of this test. Written
    // once and frozen by a database trigger; never re-resolved later.
    public SopCaptureStatus? SopCaptureStatus { get; set; }
    public int? SopDocumentMasterId { get; set; }
    public string? SopDocumentCode { get; set; }
    public string? SopDocumentTitle { get; set; }
    public int? SopRevisionId { get; set; }
    public string? SopRevisionNumber { get; set; }
    public DateTime? SopEffectiveDateUtc { get; set; }
    public DateTime? SopCapturedAtUtc { get; set; }

    public List<Result> Results { get; set; } = new();
    public List<Incubation> Incubations { get; set; } = new();
    public List<WorkflowHistory> WorkflowHistory { get; set; } = new();
}
