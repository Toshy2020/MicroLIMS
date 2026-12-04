using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Retention;

public sealed class DisposalRequest : IVersionedEntity
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public int SectionId { get; set; }
    public int CreatedByUserId { get; set; }
    public DisposalRequestStatus Status { get; set; }
    public int? RequestedByUserId { get; set; }
    public int? RequestSignatureId { get; set; }
    public ElectronicSignature? RequestSignature { get; set; }
    public int? ApprovedByUserId { get; set; }
    public int? ApprovalSignatureId { get; set; }
    public ElectronicSignature? ApprovalSignature { get; set; }
    public uint Version { get; set; }
    public ICollection<DisposalRequestItem> Items { get; set; } = new List<DisposalRequestItem>();
}

public sealed class DisposalRequestItem
{
    public int RequestId { get; set; }
    public int RetainedSampleId { get; set; }
    public required RetainedSample RetainedSample { get; set; }
    public int AddedByUserId { get; set; }
    public RetainedSampleStatus? PreviousStatus { get; set; }
    public string? RemovedReason { get; set; }
    public DateTime? DisposedAtUtc { get; set; }
    public int? DisposedByUserId { get; set; }
    public string? Method { get; set; }
}
