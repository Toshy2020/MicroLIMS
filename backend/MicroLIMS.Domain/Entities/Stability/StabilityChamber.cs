namespace MicroLIMS.Domain.Entities.Stability;

public sealed class ChamberConditionAssignment
{
    public int Id { get; set; }
    public int EquipmentId { get; set; }
    public int StorageConditionId { get; set; }
    public DateTime FromUtc { get; set; }
    public DateTime? ToUtc { get; set; }
}

public sealed class StabilityUnitMove
{
    public int Id { get; set; }
    public int PlacementId { get; set; }
    public int FromEquipmentId { get; set; }
    public int ToEquipmentId { get; set; }
    public int Units { get; set; }
    public string Reason { get; set; } = string.Empty;
    public int MovedByUserId { get; set; }
    public DateTime MovedAtUtc { get; set; }
}

public sealed class StabilityDiscontinuation
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public int? BatchId { get; set; }
    public int? StudyConditionId { get; set; }
    public string Reason { get; set; } = string.Empty;
    public int SignatureId { get; set; }
    public DateTime StoppedAtUtc { get; set; }
}
