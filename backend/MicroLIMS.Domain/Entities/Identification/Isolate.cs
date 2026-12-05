namespace MicroLIMS.Domain.Entities.Identification;

public class Isolate : IVersionedEntity
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public int TestOrderId { get; set; }
    public int? WorkflowStepResultId { get; set; }
    public int? SampleLocationId { get; set; }
    public int? ParentIsolateId { get; set; }
    public string? Medium { get; set; }
    public string? PlateRef { get; set; }
    public string ColonyDescription { get; set; } = string.Empty;
    public int PickedByUserId { get; set; }
    public DateTime PickedAtUtc { get; set; }
    public DateTime? VoidedAtUtc { get; set; }
    public int? VoidedByUserId { get; set; }
    public string? VoidReason { get; set; }
    public int? FinalAttemptId { get; set; }
    public uint Version { get; set; }
}
