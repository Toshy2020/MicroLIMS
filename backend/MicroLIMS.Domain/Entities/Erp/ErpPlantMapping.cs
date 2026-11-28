namespace MicroLIMS.Domain.Entities.Erp;

// Maps an SAP plant code to one or more MicroLIMS laboratory sections.
public class ErpPlantMapping : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string Plant { get; set; } = string.Empty;
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }
    public bool IsActive { get; set; } = true;
}
