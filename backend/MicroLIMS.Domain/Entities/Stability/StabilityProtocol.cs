using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Stability;

public sealed class StabilityProtocol : IVersionedEntity
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public int ItemId { get; set; }
    public int SectionId { get; set; }
    public StabilityStudyType StudyType { get; set; }
    public string Reason { get; set; } = string.Empty;
    public StabilityProtocolStatus Status { get; set; }
    public int? AuthoredByUserId { get; set; }
    public DateTime? AuthoredAtUtc { get; set; }
    public int? AuthorSignatureId { get; set; }
    public int? ApprovedByUserId { get; set; }
    public DateTime? ApprovedAtUtc { get; set; }
    public int? ApprovalSignatureId { get; set; }
    public string? DiscontinuedReason { get; set; }
    public uint Version { get; set; }
}

public sealed class StabilityBatch
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public string BatchNumber { get; set; } = string.Empty;
    public DateOnly? MfgDate { get; set; }
    public DateOnly? ExpDate { get; set; }
    public string? BatchSize { get; set; }
    public string? PackagingDescription { get; set; }
}

public sealed class StabilityStudyCondition
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public int StorageConditionId { get; set; }
    public string Pack { get; set; } = string.Empty;
    public string? Orientation { get; set; }
    public int UnitsPerPullSpare { get; set; }
}

public sealed class StabilityTimePoint
{
    public int Id { get; set; }
    public int StudyConditionId { get; set; }
    public int Months { get; set; }
    public int WindowDaysBefore { get; set; }
    public int WindowDaysAfter { get; set; }
    public int UnitsRequired { get; set; }
    public bool IsRemoved { get; set; }
}

public sealed class StabilityTimePointTest
{
    public int TimePointId { get; set; }
    public string TestCode { get; set; } = string.Empty;
}

public sealed class StabilityLimitSet
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public int Sequence { get; set; }
    public int? CreatedByAmendmentId { get; set; }
    public DateTime EffectiveFromUtc { get; set; }
}

public sealed class StabilityAmendment : IVersionedEntity
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public int Number { get; set; }
    public string Reason { get; set; } = string.Empty;
    public string ChangeJson { get; set; } = "{}";
    public StabilityAmendmentStatus Status { get; set; }
    public int? AuthoredByUserId { get; set; }
    public DateTime? AuthoredAtUtc { get; set; }
    public int? AuthorSignatureId { get; set; }
    public int? ApprovedByUserId { get; set; }
    public DateTime? ApprovedAtUtc { get; set; }
    public int? ApprovalSignatureId { get; set; }
    public uint Version { get; set; }
}
