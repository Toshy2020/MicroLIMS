namespace MicroLIMS.Domain.Entities.Erp;

// Maps a MicroLIMS final decision ("Approved" / "Rejected") to an SAP usage decision code.
public class ErpDecisionMapping : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string Decision { get; set; } = string.Empty;
    public string SapCode { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
}
