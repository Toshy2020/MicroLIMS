using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Retention;

/// <summary>
/// Retained sample registered from receipt, section review, or manual registration.
/// RetentionEndDate and RetentionRuleId stay null until retention scheduling (lane 7).
/// </summary>
public sealed class RetainedSample : IVersionedEntity
{
    public int Id { get; set; }
    public string Number { get; set; } = string.Empty;
    public int SampleId { get; set; }
    public Sample? Sample { get; set; }
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }
    public decimal InitialQuantity { get; set; }
    public decimal RemainingQuantity { get; set; }
    public string Unit { get; set; } = string.Empty;
    public int? LocationId { get; set; }
    public StorageLocation? Location { get; set; }
    public string? Position { get; set; }
    public RetainedSampleStatus Status { get; set; }
    public DateOnly? RetentionEndDate { get; set; }
    public int? RetentionRuleId { get; set; }
    public DateTime? LastCheckedOutAtUtc { get; set; }
    public int? LastCheckedOutByUserId { get; set; }
    public User? LastCheckedOutBy { get; set; }
    public bool RegisteredAtReceipt { get; set; }
    public int CreatedByUserId { get; set; }
    public User? CreatedBy { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public uint Version { get; set; }

    public ICollection<RetainedSampleEvent> Events { get; set; } = new List<RetainedSampleEvent>();
}

/// <summary>
/// Append-only custody, withdrawal, and quantity-correction ledger for a retained sample.
/// Protected by database UPDATE/DELETE/TRUNCATE triggers.
/// </summary>
public sealed class RetainedSampleEvent
{
    public int Id { get; set; }
    public int RetainedSampleId { get; set; }
    public RetainedSample? RetainedSample { get; set; }
    public RetainedSampleEventKind Kind { get; set; }
    public int ActorUserId { get; set; }
    public User? Actor { get; set; }
    public DateTime OccurredAtUtc { get; set; }
    public int? FromLocationId { get; set; }
    public StorageLocation? FromLocation { get; set; }
    public string? FromPosition { get; set; }
    public int? ToLocationId { get; set; }
    public StorageLocation? ToLocation { get; set; }
    public string? ToPosition { get; set; }
    public int? FromUserId { get; set; }
    public int? ToUserId { get; set; }
    public int? ToSectionId { get; set; }
    public string? Purpose { get; set; }
    public int? CorrectsEventId { get; set; }
    public decimal? QuantityDelta { get; set; }
    public string? Reason { get; set; }
    public int? OosInvestigationId { get; set; }
    public OosInvestigation? OosInvestigation { get; set; }
    public int? DisposalAuthorizationId { get; set; }
}
