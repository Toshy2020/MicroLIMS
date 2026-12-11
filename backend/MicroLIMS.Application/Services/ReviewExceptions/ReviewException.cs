namespace MicroLIMS.Application.Services.ReviewExceptions;

// Stored as text by the review record (lane 23): members are never renamed or renumbered.
public enum ReviewExceptionGroup { Values = 1, Incubation, MaterialsEquipment, ResultsHistory }

// Stored as text by the review record (lane 23): members are never renamed or renumbered.
public enum ReviewExceptionKind
{
    EarlierEntryReplaced = 1, ReasonedAuditEntry,                                                // Values
    ReadOutsideWindow, MinimumDurationOverridden,                                                // Incubation
    ExpiredAtUse, NearExpiryAtUse, CalibrationOverdueAtUse,                                      // Materials and equipment
    AlertLimitExceeded, ActionLimitExceeded, OutOfSpecification, Detected, NoSpecification, ReturnedToAnalyst, // Results and history
    CouldNotBeChecked,                                                                           // any group; the group says where
    ManualValueEntered,                                                                          // Values (lane 24)
    CompetencyOverrideUsed, PhotoAddedLater                                                      // Results and history (lane 24)
}

// One thing the reviewer must see before completing a section review. The server computes the list
// (the facts, never a verdict) and the reviewer confirms each item.
public sealed record ReviewException(
    string Key, ReviewExceptionGroup Group, ReviewExceptionKind Kind,
    int TestOrderId, string TestCode,
    string Summary,                                 // plain English, for the signed record and the PDF
    IReadOnlyDictionary<string, string> Details,    // invariant culture; times ISO-8601 UTC "o"; for the translated UI
    string? EvidenceRef);                           // "<kind>:<id>", e.g. "incubation:12", "auditLog:345", "oosInvestigation:7"

public interface IReviewExceptionService
{
    // Scope-checked read for a reviewer. NotFoundException when the sample does not exist, the section
    // is not on the sample, or the section is not among the user's member sections. This is the same
    // scope that review uses (FS-REV-001). Sections.ViewAll does not widen it.
    Task<IReadOnlyList<ReviewException>> GetForReviewerAsync(int sampleId, int sectionId, int userId, CancellationToken ct = default);

    // Unchecked compute for SampleReviewService, which has already checked scope.
    Task<IReadOnlyList<ReviewException>> ComputeAsync(int sampleId, int sectionId, CancellationToken ct = default);
}
