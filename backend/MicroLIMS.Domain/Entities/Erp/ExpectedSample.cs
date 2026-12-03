using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Erp;

// Inspection lot received from SAP QM awaiting (or linked to) laboratory sample receipt.
public class ExpectedSample : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string InspectionLotNumber { get; set; } = string.Empty;
    public string Origin { get; set; } = string.Empty;
    public int ItemId { get; set; }
    public Item? Item { get; set; }

    public int? CustomerId { get; set; }

    public string BatchNumber { get; set; } = string.Empty;
    public string? ControlNumber { get; set; }
    public string Plant { get; set; } = string.Empty;
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
    public string? Supplier { get; set; }
    public string? SupplierBatch { get; set; }
    public DateTime? MfgDate { get; set; }
    public DateTime? ExpDate { get; set; }

    public string SectionIdsJson { get; set; } = "[]";
    public ExpectedSampleStatus Status { get; set; }

    public int? SampleId { get; set; }
    public Sample? Sample { get; set; }

    public DateTime CreatedAtUtc { get; set; }
    public DateTime? ReceivedAtUtc { get; set; }
    public DateTime? CancelledAtUtc { get; set; }
    public string? CancelReason { get; set; }
}
