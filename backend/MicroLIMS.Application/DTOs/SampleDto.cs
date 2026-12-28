namespace MicroLIMS.Application.DTOs;

public class TestOrderSummaryDto
{
    public SopCaptureDto? SopCapture { get; set; }
    public NewerSopRevisionDto? NewerSopRevision { get; set; }
    public int TestOrderId { get; set; }
    public int SectionId { get; set; }
    public string TestCode { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public string CurrentStep { get; set; } = string.Empty;

    // Pathogen-Session-Aware Effective Workflow State
    public string WorkflowState { get; set; } = string.Empty;
    public string WorkflowStateDisplay { get; set; } = string.Empty;
    public string WorkflowStatus { get; set; } = "Pending";
    public bool UsesSharedTsb { get; set; }
    public bool IsWorkflowLocked { get; set; }
    public bool IsResultEntryAllowed { get; set; }
    // FP tests have no preparation stage (PreparationRules), so they stay
    // open on a mixed sample that still needs preparation for its micro tests.
    public bool SkipsPreparation { get; set; }
    public string? ResultLockReason { get; set; }

    // Number of SampleLocation rows under this TestOrder - 0 for
    // Product/RM/PM/Water TestOrders, which don't use SampleLocation at
    // all. EM/AfterCleaning use it to show "TAMC (3 rooms)" instead of
    // one chip per location.
    public int LocationCount { get; set; }

    // Read-only display of TestOrder.AssignedAnalystId, resolved to a
    // name here so the frontend never needs its own user-list call.
    public int? AssignedAnalystId { get; set; }
    public string? AssignedAnalystName { get; set; }
    // The external laboratory when this test was outsourced; its result is entered from that lab's report.
    public string? OutsourcedToLab { get; set; }
}

// Object transferred between API and Frontend - never exposes internal
// domain/persistence details (Frozen Principle #3).
public class SampleDto
{
    public Services.Stability.StabilitySampleContext? Stability { get; set; }
    public int? CustomerId { get; set; }
    // The current customer by code and name, only on the single-sample read and only for a user who may change it.
    public string? CustomerCode { get; set; }
    public string? CustomerName { get; set; }
    public string LabTimeZoneId { get; set; } = "UTC";
    public DateTime? SopCaptureStartDateUtc { get; set; }
    public int SampleId { get; set; }
    // Alias for SampleId so creation/receipt responses expose `id` alongside
    // `referenceNumber` without renaming `sampleId` for existing callers.
    public int Id => SampleId;
    // The sample's row version, sent back as If-Match with a correction.
    public uint Version { get; set; }
    // Changes to this sample waiting for a second signature, for the notice on its row.
    public IReadOnlyList<Services.SignatureRequests.PendingSignatureRequest> WaitingRequests { get; set; } = [];
    public int? ItemId { get; set; }
    public string ReferenceNumber { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty; // Item name, or Sampling Point/Department/Machine name
    public int? DepartmentId { get; set; }
    public int? MachineId { get; set; }
    public int? WaterDepartmentId { get; set; }
    public int? LabSectionId { get; set; }
    public string? ProductionStage { get; set; }
    public string CauseOfTesting { get; set; } = string.Empty;
    public int CauseOfTestingId { get; set; }
    public string? BatchNumber { get; set; }
    public string? Grade { get; set; }
    // Periodic retest still waiting for a Section Head / Supervisor to choose its tests.
    public bool AwaitingTestSelection { get; set; }
    public string ControlNumber { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public string PreparationStatus { get; set; } = string.Empty;
    public DateTime ReceivedAt { get; set; }
    // When this open sample becomes overdue (null once closed), and whether it
    // already is - from SampleWorkflowQueues, the same rule as the Overdue tile.
    public DateTime? DueAt { get; set; }
    public bool IsOverdue { get; set; }

    public string? SampleQuantity { get; set; }
    public string SampledBy { get; set; } = string.Empty;
    public DateTime? MfgDate { get; set; }
    public DateTime? ExpDate { get; set; }
    public string? WaterSamplingPointCode { get; set; }
    public string? WaterSamplingPointLocation { get; set; }
    public string? StorageCondition { get; set; }
    public int? StorageTimeHours { get; set; }

    // True once any Incubation record exists for any of this sample's TestOrders.
    public bool IncubationStarted { get; set; }

    // Display hints for the signed correction dialog - SampleCorrectionService
    // re-checks both. Details are correctable until submitted for review; the
    // item / location only until any test work exists.
    public bool CanEditDetails { get; set; }
    public bool CanChangeItemOrLocation { get; set; }

    public int? AssignedAnalystId { get; set; }
    public string? AssignedAnalystName { get; set; }

    // After Cleaning Previous Product Traceability (historical free text)
    public string? PreviousProductName { get; set; }
    public string? PreviousProductBatchNumber { get; set; }
    public int? PreviousProductItemId { get; set; }
    public string[]? CleaningTechniques { get; set; }

    // Retest spin-off linkage (for nested sub-row rendering in register)
    public int? OriginSampleId { get; set; }
    public string? OriginReferenceNumber { get; set; }
    public string? OosGroupCode { get; set; }

    public List<TestOrderSummaryDto> AssignedTests { get; set; } = new();
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}
