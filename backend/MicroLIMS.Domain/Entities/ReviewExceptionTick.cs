namespace MicroLIMS.Domain.Entities;

// One "Seen" tick of one reviewer on one review exception of one section of a sample. A new row is added for every
// tick; unticking sets UntickedAtUtc and never deletes the row, so every tick and untick stays a row with its
// comment and both times. A tick is active while UntickedAtUtc is null (one active tick per reviewer and key).
// Key is the lowercase hex SHA-256 the exception service computed. There is deliberately no TestOrderId: a tick is
// the reviewer's own working record and must not appear in the exception sources of the review it belongs to.
public class ReviewExceptionTick
{
    public int Id { get; set; }

    public int SampleId { get; set; }
    public Sample? Sample { get; set; }

    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    public string Key { get; set; } = string.Empty;

    public int ReviewerUserId { get; set; }
    public User? ReviewerUser { get; set; }

    public string? Comment { get; set; }
    public DateTime TickedAtUtc { get; set; }
    public DateTime? UntickedAtUtc { get; set; }
}
