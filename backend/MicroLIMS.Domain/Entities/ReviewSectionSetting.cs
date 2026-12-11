namespace MicroLIMS.Domain.Entities;

// Per-section settings of the review exception list. An absent row, or a null NearExpiryDays, switches
// the near-expiry warning off. Configuration under automatic audit capture; read-only in this release
// (the Section Head screen and its write endpoint come later).
public class ReviewSectionSetting : IVersionedEntity
{
    public int Id { get; set; }
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    // A lot or standard is flagged when it was used within this many days of its expiry date (1 to 365).
    public int? NearExpiryDays { get; set; }

    public int UpdatedByUserId { get; set; }
    public User? UpdatedByUser { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
    public uint Version { get; set; }
}
