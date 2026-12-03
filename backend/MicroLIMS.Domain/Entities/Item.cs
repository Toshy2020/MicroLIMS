using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// The Master Configuration record. Everything the WorkflowEngine does on
// sample receipt is driven from this entity (Frozen Principle #1).
public class Item : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Code { get; set; } = string.Empty;
    public string? ExternalCode { get; set; }
    public SampleCategory Category { get; set; }
    public string SopNumber { get; set; } = string.Empty;
    public List<Specification> Specifications { get; set; } = new();
    public List<SampleTest> AssignedTests { get; set; } = new();

    public decimal? MinSampleQuantity { get; set; }
    public decimal? MinRetestSampleQuantity { get; set; }
    public string? MinSampleQuantityUnit { get; set; }

    // Frozen items are kept for historical Sample traceability but can no
    // longer be used to receive new samples (see ProductWorkflowEngine.ReceiveAsync).
    public bool IsActive { get; set; } = true;
}
