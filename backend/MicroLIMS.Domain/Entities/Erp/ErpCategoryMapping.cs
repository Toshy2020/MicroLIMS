using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Erp;

// Maps an SAP material category code to a MicroLIMS SampleCategory.
public class ErpCategoryMapping : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string SapCategory { get; set; } = string.Empty;
    public SampleCategory SampleCategory { get; set; }
    public bool IsActive { get; set; } = true;
}
