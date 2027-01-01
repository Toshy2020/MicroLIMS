namespace MicroLIMS.Application.DTOs;

/// <summary>How many matching samples show each status, over every page.</summary>
public class RegisterStatusCountsDto
{
    public int All { get; set; }
    public int Received { get; set; }
    public int InTesting { get; set; }
    public int UnderReview { get; set; }
    public int UnderApproval { get; set; }
    public int Approved { get; set; }
}

public class SamplePageDto : MicroLIMS.Shared.Responses.PagedResult<SampleDto>
{
    /// <summary>Every sample that matches, retests included; TotalCount counts the rows the pages are cut from.</summary>
    public int MatchingCount { get; set; }

    /// <summary>Only for the register. Counted before StatusGroup is applied.</summary>
    public RegisterStatusCountsDto? StatusCounts { get; set; }
}

/// <summary>
/// Query string filter parameters for the Receiving &amp; Testing Workspace.
/// Supports free-text search, category, sample status, test status, analyst id,
/// urgency (overdue), date range, workload tile filter, and server-side paging.
/// </summary>
public class TestingWorkspaceFilterDto
{
    public string? Search { get; set; }
    public string? Category { get; set; }
    public string? Status { get; set; }
    public string? SampleStatus { get; set; }
    public string? TestStatus { get; set; }
    public int? AnalystId { get; set; }
    public string? Urgency { get; set; }
    public string? FromDate { get; set; }
    public string? ToDate { get; set; }
    public string? WorkloadFilter { get; set; }

    /// <summary>
    /// Narrows the workspace to one laboratory section (see LabScope.Narrow).
    /// </summary>
    public int? LabSectionId { get; set; }

    /// <summary>
    /// "fp" or "rmpm"; required when LabSectionId is the Physicochemical section.
    /// </summary>
    public string? Area { get; set; }
    public string? SortBy { get; set; }
    public string? SortDir { get; set; }

    /// <summary>
    /// The receiving register: search also matches the original's reference, the OOS code and the
    /// laboratory name; the answer carries the status counts; a retest is returned with its original
    /// and does not take a place on the page.
    /// </summary>
    public bool Register { get; set; }

    /// <summary>Several categories at once, comma separated; narrows like Category.</summary>
    public string? Categories { get; set; }

    /// <summary>
    /// Keeps the samples of one laboratory the caller may read. Unlike LabSectionId it does not narrow
    /// the tests or the status a row shows.
    /// </summary>
    public int? LaboratoryId { get; set; }

    /// <summary>Received, InTesting, UnderReview, UnderApproval or Approved: the status the row shows.</summary>
    public string? StatusGroup { get; set; }

    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;

    /// <summary>
    /// Returns SampleStatus if explicitly populated, falling back to Status (e.g. from deep link ?status=...).
    /// </summary>
    public string? ResolvedSampleStatus =>
        !string.IsNullOrWhiteSpace(SampleStatus) ? SampleStatus : Status;
}
