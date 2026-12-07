using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

public sealed class EmTrendNotificationDelivery
{
    public int Id { get; set; }
    public int SectionId { get; set; }
    public string EventType { get; set; } = string.Empty;
    public int TargetId { get; set; }
    public int? SampleId { get; set; }
    public int? ReviewId { get; set; }
    public string DedupKey { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; }
    public int Attempts { get; set; }
    public DateTime? DeliveredAtUtc { get; set; }
    public string? LastError { get; set; }
}

public sealed class EmSeason : IVersionedEntity
{
    public int SectionId { get; set; }
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public int StartMonth { get; set; }
    public int EndMonth { get; set; }
    public uint Version { get; set; }
}

public sealed class EmTrendRule : IVersionedEntity
{
    public int Id { get; set; }
    public EmTrendRuleType Type { get; init; }
    public int GradeId { get; init; }
    public int? RoomId { get; init; }
    public string? TestType { get; init; }
    public int SectionId { get; init; }
    public bool IsActive { get; set; }
    public int LatestVersionNo { get; set; }
    public uint Version { get; set; }
}

public sealed class EmTrendRuleVersion
{
    public int Id { get; set; }
    public int RuleId { get; set; }
    public EmTrendRule Rule { get; set; } = null!;
    public int VersionNo { get; set; }
    public DateOnly EffectiveFrom { get; set; }
    public string ParametersJson { get; set; } = string.Empty;
    public int CreatedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}

public sealed class EmTrendFiring
{
    public int Id { get; set; }
    public int RuleVersionId { get; set; }
    public int RoomId { get; set; }
    public string? TestType { get; set; }
    public string PatternKey { get; set; } = string.Empty;
    public DateTime FiredAtUtc { get; set; }
    public int? ExcursionReviewId { get; set; }
}

public sealed class SampleLocationTrendFlag
{
    public int Id { get; set; }
    public int SampleLocationId { get; set; }
    public int FiringId { get; set; }
    public EmTrendFiring Firing { get; set; } = null!;
    public DateTime FlaggedAtUtc { get; set; }
}

public sealed class EmTrendEvaluationRequest : IVersionedEntity
{
    public int Id { get; set; }
    public int SampleId { get; set; }
    public DateTime RequestedAtUtc { get; set; }
    public int Attempts { get; set; }
    public string? LastError { get; set; }
    public DateTime? DoneAtUtc { get; set; }
    public uint Version { get; set; }
}
