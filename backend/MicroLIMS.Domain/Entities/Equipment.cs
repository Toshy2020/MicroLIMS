using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// General Section Head equipment list (Autoclave, Incubator, LAF
// Cabinet, etc.). Incubator-type equipment additionally carries a set
// point temperature and calibration due date.
public class Equipment : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Code { get; set; } = string.Empty; // e.g. INC-002, LAF-037
    public EquipmentType Type { get; set; }
    public string? Location { get; set; }

    // Incubator-only fields (null for other equipment types).
    public decimal? SetPointTemperature { get; set; }
    public DateTime? CalibrationDueDate { get; set; }

    // Section segregation
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    // Optional link to the physical asset register (EquipmentInventory) for barcode scan resolution.
    public int? EquipmentInventoryId { get; set; }
    public EquipmentInventory? EquipmentInventory { get; set; }

    // Finished Product / HPLC fields
    public string? Vendor { get; set; }
    public CdsSoftware? CdsSoftware { get; set; }
    public string? ConnectionSettings { get; set; }

    // Instrument connectivity (E1)
    public int? InstrumentFormatId { get; set; }
    public MicroLIMS.Domain.Entities.Instruments.InstrumentFormat? InstrumentFormat { get; set; }
    public decimal? MinimumWeight { get; set; }
    public string? MinimumWeightUnit { get; set; }

    // Many-to-many relationship with compatible columns (HPLC instruments only)
    public List<ChromatographyColumn> CompatibleColumns { get; set; } = new();
}
