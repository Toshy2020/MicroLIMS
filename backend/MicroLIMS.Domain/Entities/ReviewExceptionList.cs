namespace MicroLIMS.Domain.Entities;

// The header of the review exceptions the reviewer confirmed when signing one section's review: bound to the
// review's electronic signature (one list per signature) and written for every completed review, including one
// with no exceptions, so a reader can tell "reviewed with none shown" from "reviewed before review by exception".
// Append-only (database trigger). ListSha256 is the SHA-256 of the sorted keys joined by "|".
public class ReviewExceptionList
{
    public int Id { get; set; }

    public int ReviewSignatureId { get; set; }
    public ElectronicSignature? ReviewSignature { get; set; }

    public int SampleId { get; set; }
    public Sample? Sample { get; set; }

    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    public int ReviewerUserId { get; set; }
    public User? ReviewerUser { get; set; }

    public int ExceptionCount { get; set; }
    public string ListSha256 { get; set; } = string.Empty;
    public DateTime RecordedAtUtc { get; set; }

    public List<ReviewExceptionRecord> Records { get; set; } = [];
}
