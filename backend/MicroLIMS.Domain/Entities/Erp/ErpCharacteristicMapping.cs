namespace MicroLIMS.Domain.Entities.Erp;

// Maps a MicroLIMS test code (and optional parameter name) to an SAP inspection characteristic.
public class ErpCharacteristicMapping : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string TestCode { get; set; } = string.Empty;
    public string? ParameterName { get; set; }
    public string Characteristic { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
}
