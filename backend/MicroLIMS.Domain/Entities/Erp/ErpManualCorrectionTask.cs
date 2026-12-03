namespace MicroLIMS.Domain.Entities.Erp;

// Manual SAP correction task created when QA approves a post-decision correction on an SAP-linked sample.
public class ErpManualCorrectionTask : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public int SampleId { get; set; }
    public Sample? Sample { get; set; }
    public string InspectionLotNumber { get; set; } = string.Empty;

    public DateTime CreatedAtUtc { get; set; }
    public int CreatedByUserId { get; set; }
    public string Reason { get; set; } = string.Empty;

    public int? ClosedByUserId { get; set; }
    public DateTime? ClosedAtUtc { get; set; }
    public string? ClosedComment { get; set; }
}
