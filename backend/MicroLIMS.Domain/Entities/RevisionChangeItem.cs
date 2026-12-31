using MicroLIMS.Domain.Enums;
namespace MicroLIMS.Domain.Entities;

public class RevisionChangeItem : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public int DocumentRevisionId { get; set; }
    public DocumentRevision DocumentRevision { get; set; } = null!;

    public string SectionNumber { get; set; } = string.Empty;
    public string SectionTitle { get; set; } = string.Empty;
    public string DescriptionOfChange { get; set; } = string.Empty;
    public string ChangeRationale { get; set; } = string.Empty;
    public string ChangeCategory { get; set; } = string.Empty; // e.g., "Addition", "Modification", "Deletion", "Clarification"
    public RevisionChangeItemStatus Status { get; set; } = RevisionChangeItemStatus.Draft;

    // Controlled records are never deleted (DC-URS-184, BR-015, FS-1a-170):
    // removing a change item from the active list is a deactivation that
    // retains the record, mirroring DocumentMasterAssignment.IsActive. Status
    // above tracks workflow progress and must not be overloaded for this.
    public bool IsActive { get; set; } = true;

    public int? OriginatingReviewFindingId { get; set; }
    public DocumentReviewFinding? OriginatingReviewFinding { get; set; }

    // Set when the item was copied from a periodic review note (FS-1b-051, source = PeriodicReview).
    public int? OriginatingPeriodicReviewFindingId { get; set; }
    public PeriodicReviewFinding? OriginatingPeriodicReviewFinding { get; set; }

    public int CreatedByUserId { get; set; }
    public User CreatedByUser { get; set; } = null!;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime? ModifiedAt { get; set; }
}
