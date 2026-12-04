using MicroLIMS.Domain.Entities.Stability;
using System.ComponentModel.DataAnnotations.Schema;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

public class Sample : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    // System-generated internal reference number - replaces the old
    // paper "Samples Receiving Record Page No." concept entirely.
    // Format: {CategoryCode}{MM}{YY}{seq:D3}, e.g. FP0107026.
    public string ReferenceNumber { get; set; } = string.Empty;

    public SampleCategory Category { get; set; }
    public int? StabilityPullId { get; set; }
    public StabilityPull? StabilityPull { get; set; }

    public int? ItemId { get; set; }              // Product/RM/PM only
    public Item? Item { get; set; }

    // Raw material only - the grade (BP, USP, In-house ...) the sample is
    // tested against, chosen at receiving. Null = ungraded.
    public string? Grade { get; set; }

    // Quantity kept as the retained sample (Finished Product, Raw Material, or Packaging Material),
    // optionally recorded at receiving or captured at review (SampleReviewService).
    public decimal? RetentionQuantity { get; set; }
    public string? RetentionQuantityUnit { get; set; }

    // Periodic retest: received without test orders; a Section Head or
    // Supervisor picks the tests later (SampleTestSelectionService).
    public bool AwaitingTestSelection { get; set; }
    // The laboratories the sample was received for (comma-separated section
    // ids). Only kept while AwaitingTestSelection - once tests exist, the
    // orders themselves say which laboratories the sample is in.
    public string? PendingTargetSectionIds { get; set; }
    public int? TestSelectionSignatureId { get; set; }
    public ElectronicSignature? TestSelectionSignature { get; set; }
    public int? WaterSamplingPointId { get; set; } // Water only
    public WaterSamplingPoint? WaterSamplingPoint { get; set; }
    public int? DepartmentId { get; set; }         // EM only
    public Department? Department { get; set; }
    public int? MachineId { get; set; }            // After Cleaning only
    public Machine? Machine { get; set; }
    public string? PreviousProductName { get; set; } // After Cleaning only (free text)
    public string? PreviousProductBatchNumber { get; set; } // After Cleaning only (free text)
    public int? PreviousProductItemId { get; set; } // After Cleaning only
    public Item? PreviousProductItem { get; set; }
    public string? CleaningTechniques { get; set; } // After Cleaning only (comma list of "UV","HPLC","ICP")
    public int? WaterDepartmentId { get; set; }    // Water only (batch model)
    public WaterDepartment? WaterDepartment { get; set; }

    // Water / After Cleaning only: the lab that received the sample and prepares it
    public int? LabSectionId { get; set; }
    public DocumentSection? LabSection { get; set; }

    // Product only - descriptive, does not affect assigned tests. This is
    // the historical snapshot of what was recorded at receiving time -
    // kept exactly as typed/selected then, unaffected by a stage being
    // later renamed or deleted. Never read by code that needs the stage's
    // Role; use ProductionStageId for that.
    public string? ProductionStage { get; set; }

    // FK to the ProductionStage row resolved at receiving time (Finished
    // Product only, alongside the string above). Nullable and never
    // cascade-deleted - a sample must survive its ProductionStage being
    // deleted or renamed later, and an unrecognised/unreconciled stage
    // name leaves this null rather than guessing. This is what code reads
    // to get the sample's ProductionStageRole (via ProductionStage.Role).
    public int? ProductionStageId { get; set; }
    public ProductionStage? ProductionStageRef { get; set; }

    public int CauseOfTestingId { get; set; }
    public CauseOfTesting? CauseOfTesting { get; set; }

    public string? SampleQuantity { get; set; }    // not collected for EM/After Cleaning
    public string SampledBy { get; set; } = string.Empty; // free text
    public string? BatchNumber { get; set; }        // Product/RM/PM only
    public string ControlNumber { get; set; } = string.Empty;
    public DateTime? MfgDate { get; set; }           // Product/RM/PM only
    public DateTime? ExpDate { get; set; }           // Product/RM/PM only

    public int ReceivedByUserId { get; set; }
    public DateTime ReceivedAt { get; set; } = DateTime.UtcNow;
    // When the sample was taken, for Water, EM and After Cleaning samples; the
    // monitoring plan judges lateness on this. Null: the receipt time is used.
    public DateTime? SampledAt { get; set; }
    public SampleStatus Status { get; set; } = SampleStatus.Received;

    // EM/After Cleaning start here and need the checkbox preparation
    // step before any TestOrder exists; every other category is Ready immediately.
    public SamplePreparationStatus PreparationStatus { get; set; } = SamplePreparationStatus.Ready;

    // Water storage condition, captured at Test Preparation.
    public string? StorageCondition { get; set; } // "Refrigerator" or "RoomTemperature"
    public int? StorageTimeHours { get; set; }     // only if refrigerated

    public int? ReviewedByUserId { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public int? ApprovedByUserId { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public ApprovalDecision? ApprovalDecision { get; set; }

    // Customer-facing remark printed on the Certificate of Analysis,
    // typed by the Approver at the point of approval only - deliberately
    // separate from ElectronicSignature.Comment, which is internal QA
    // context (deviations/CAPA/conditional-release reasoning) shared by
    // both the Review and Approval steps and never meant to leave the
    // building on a controlled document. Never auto-derived; null/empty
    // renders as "No remarks." on the certificate. Lives here (not on
    // ElectronicSignature) for the same reason ApprovedByUserId/ApprovedAt
    // do: one current value per Sample, overwritten if a retested sample
    // is approved again, not a per-signing-event audit row.
    public string? CertificateRemarks { get; set; }

    // Set only on a Sample spun up as an OOS retest (RetestRetainedSample's
    // new sample, or either of NewSampleRequest's two new samples) -
    // points back at the Sample whose approval decision created it. Null
    // for every ordinarily-received Sample. Doubles as the OOS tracking
    // page's query key (WHERE OriginSampleId IS NOT NULL).
    public int? OriginSampleId { get; set; }
    public Sample? OriginSample { get; set; }

    // System-generated group code for out-of-specification investigation tracking (e.g. OOS0826001).
    // Generated on the root sample upon its first OOS decision and inherited by all descendant retests.
    public string? OosGroupCode { get; set; }

    // ERP / SAP QM integration link when the sample was received from an ExpectedSample.
    public int? CustomerId { get; set; }

    public int? ExpectedSampleId { get; set; }
    public ExpectedSample? ExpectedSample { get; set; }
    public string? InspectionLotNumber { get; set; }

    public List<TestOrder> TestOrders { get; set; } = new();
    public List<SampleSectionSignoff> SectionSignoffs { get; set; } = new();
    public List<SampleLocation> Locations { get; set; } = new();
    public SamplePreparation? SamplePreparation { get; set; }

    [NotMapped]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}
