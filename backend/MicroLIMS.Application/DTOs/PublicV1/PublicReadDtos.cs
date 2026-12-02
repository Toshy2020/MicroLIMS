namespace MicroLIMS.Application.DTOs.PublicV1;

// Public v1 serializes these names as strings. Keep names and values stable.
public enum PublicSampleCategory
{
    FinishedProduct = 0, RawMaterial = 1, PackagingMaterial = 2, Water = 3,
    EnvironmentalMonitoring = 4, AfterCleaning = 5, GPT = 6
}

public enum PublicSampleStatus
{
    Received = 0, InTesting = 1, UnderReview = 2, UnderApproval = 3, Approved = 4,
    Rejected = 5, RetestRequested = 6, Cancelled = 7, Voided = 8
}

public enum PublicSampleDecision
{
    Approve = 0, Reject = 1, RetestRetainedSample = 2, NewSampleRequest = 3,
    Investigation = 4, OOSInvestigation = 5
}

public enum PublicResultConformance
{
    Conforms = 0, DoesNotConform = 1, LimitsNotConfigured = 2, NoResult = 3
}

public sealed record PublicSample(string Number, PublicSampleCategory Category, string? ItemCode,
    string? ItemName, string? Batch, string ControlNumber, DateTime ReceivedAtUtc, DateTime? DecidedAtUtc,
    PublicSampleStatus Status, PublicSampleDecision? Decision, string? Customer);

public sealed record PublicResult(string TestName, string ReportedValue, string? Unit,
    string? SpecificationText, PublicResultConformance Conformance);

public sealed record PublicItem(string Code, string Name, PublicSampleCategory Category, bool Active);

public sealed record PublicPage<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount);
