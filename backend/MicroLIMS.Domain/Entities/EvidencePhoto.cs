namespace MicroLIMS.Domain.Entities;

// Append-only photographic evidence linked to a count reading, pathogen step
// result, EM/water/after-cleaning location, media evaluation challenge, or a
// pre-save pending target. Originals are never mutated or deleted; mistakes are
// voided with a reason.
public class EvidencePhoto
{
    public int Id { get; set; }

    public int? TestOrderId { get; set; }
    public TestOrder? TestOrder { get; set; }

    public int? MediaEvaluationId { get; set; }
    public MediaEvaluation? MediaEvaluation { get; set; }

    public int? CountTestReadingId { get; set; }
    public CountTestReading? CountTestReading { get; set; }

    public int? WorkflowStepResultId { get; set; }
    public WorkflowStepResult? WorkflowStepResult { get; set; }

    public int? SampleLocationId { get; set; }
    public SampleLocation? SampleLocation { get; set; }

    public int? MediaEvaluationChallengeId { get; set; }
    public MediaEvaluationChallenge? MediaEvaluationChallenge { get; set; }

    public string? PendingTargetKey { get; set; }
    public string? StepName { get; set; }
    public string? Caption { get; set; }

    public string OriginalStorageKey { get; set; } = string.Empty;
    public string DisplayStorageKey { get; set; } = string.Empty;
    public string ThumbStorageKey { get; set; } = string.Empty;
    public string Sha256 { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    public string ContentType { get; set; } = string.Empty;
    public string? DeviceCapturedAtText { get; set; }

    public int UploadedByUserId { get; set; }
    public User? UploadedByUser { get; set; }
    public DateTime UploadedAtUtc { get; set; }

    public bool AddedLater { get; set; }
    public string? AddedLaterReason { get; set; }

    public DateTime? VoidedAtUtc { get; set; }
    public int? VoidedByUserId { get; set; }
    public User? VoidedByUser { get; set; }
    public string? VoidReason { get; set; }
}
