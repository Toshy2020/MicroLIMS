using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Stability;


public sealed class StabilityPlacement : IVersionedEntity
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public int BatchId { get; set; }
    public int StudyConditionId { get; set; }
    public int EquipmentId { get; set; }
    public int Units { get; set; }
    public DateOnly PlacementDate { get; set; }
    public uint Version { get; set; }
}

public sealed class StabilityPull : IVersionedEntity
{
    public int Id { get; set; }
    public int PlacementId { get; set; }
    public int TimePointId { get; set; }
    public DateOnly TargetDate { get; set; }
    public DateOnly WindowStart { get; set; }
    public DateOnly WindowEnd { get; set; }
    public StabilityPullStatus Status { get; set; }
    public int? LimitSetId { get; set; }
    public int? SampleId { get; set; }
    public int? PulledByUserId { get; set; }
    public DateTime? PulledAtUtc { get; set; }
    public int? UnitsTaken { get; set; }
    public int? EquipmentId { get; set; }
    public string? CalibrationJustification { get; set; }
    public int? JustificationSignatureId { get; set; }
    public int? TimeZeroSignatureId { get; set; }
    public int? DeviationRecordId { get; set; }
    public uint Version { get; set; }
}
