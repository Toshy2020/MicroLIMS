using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Retention;

/// <summary>
/// Hierarchical storage location (Room -> Unit -> Shelf -> Box) for retained samples.
/// </summary>
public sealed class StorageLocation : IVersionedEntity
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public StorageLevel Level { get; set; }
    public int? ParentId { get; set; }
    public StorageLocation? Parent { get; set; }
    public ICollection<StorageLocation> Children { get; set; } = new List<StorageLocation>();
    public int? EquipmentId { get; set; }
    public EquipmentInventory? Equipment { get; set; }
    public int? GridRows { get; set; }
    public int? GridColumns { get; set; }
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }
    public bool IsActive { get; set; } = true;
    public string? StorageCondition { get; set; }
    public string? Notes { get; set; }
    public int CreatedByUserId { get; set; }
    public User? CreatedBy { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public uint Version { get; set; }
}
