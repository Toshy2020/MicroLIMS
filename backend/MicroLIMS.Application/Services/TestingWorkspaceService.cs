using System.Linq.Expressions;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services;

public class TestingWorkspaceService : ITestWorkspaceService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly TimeProvider _time;
    private readonly string _labTimeZoneId;
    private readonly ISopCaptureStartDateReader? _sopCaptureStartDateReader;

    public TestingWorkspaceService(IMicroLimsDbContext db, IUserSectionScopeService scope, TimeProvider? timeProvider = null, ILabClock? labClock = null, ISopCaptureStartDateReader? sopCaptureStartDateReader = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _scope = scope;
        _labTimeZoneId = TestOrderSopDisplay.LabTimeZoneId(labClock?.LabTimeZone);
        _sopCaptureStartDateReader = sopCaptureStartDateReader;
    }

    private static readonly Expression<Func<Sample, string>> SampleDisplayNameExpression = s =>
        s.Category == SampleCategory.AfterCleaning
            ? (s.Machine != null ? s.Machine.Name : string.Empty)
            : s.Category == SampleCategory.Water
                ? (s.WaterSamplingPoint != null ? s.WaterSamplingPoint.Code : (s.WaterDepartment != null ? s.WaterDepartment.Name : string.Empty))
                : s.Category == SampleCategory.EnvironmentalMonitoring
                    ? (s.Department != null ? s.Department.Name : string.Empty)
                    : (s.Item != null ? s.Item.Name : string.Empty);

    private static readonly IReadOnlyDictionary<string, Func<IQueryable<Sample>, bool, IOrderedQueryable<Sample>>> SampleSortAllowList =
        new Dictionary<string, Func<IQueryable<Sample>, bool, IOrderedQueryable<Sample>>>(StringComparer.OrdinalIgnoreCase)
        {
            ["item"] = (q, asc) => ServerSort.ApplyOrder(q, SampleDisplayNameExpression, asc, s => s.Id),
            ["displayName"] = (q, asc) => ServerSort.ApplyOrder(q, SampleDisplayNameExpression, asc, s => s.Id),
            ["receivedAt"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.ReceivedAt, asc, s => s.Id),
            ["sampleId"] = (q, asc) => asc ? q.OrderBy(s => s.Id) : q.OrderByDescending(s => s.Id),
            ["referenceNumber"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.ReferenceNumber, asc, s => s.Id),
            ["category"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.Category, asc, s => s.Id),
            ["sampledBy"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.SampledBy, asc, s => s.Id),
            ["batchControl"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.BatchNumber ?? s.ControlNumber, asc, s => s.Id),
            ["batchNumber"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.BatchNumber ?? string.Empty, asc, s => s.Id),
            ["controlNumber"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.ControlNumber, asc, s => s.Id),
            ["sampleStatus"] = (q, asc) => ServerSort.ApplyOrder(q, s => s.Status, asc, s => s.Id),
            ["due"] = (q, asc) => ServerSort.ApplyOrderWithGroup(
                q,
                s => SampleWorkflowQueues.ClosedSampleStatuses.Contains(s.Status) ? 1 : 0,
                s => s.ReceivedAt,
                asc,
                s => s.Id),
        };

    public async Task<SamplePageDto> GetActiveSamplesAsync(TestingWorkspaceFilterDto filter, int? currentUserId = null, CancellationToken cancellationToken = default)
    {
        var (page, pageSize) = Paging.Normalize(filter.Page, filter.PageSize, defaultPageSize: 50);

        var scope = currentUserId.HasValue
            ? await _scope.GetReadableSectionIdsAsync(currentUserId.Value)
            : null;
        // Narrow to the one laboratory the workspace page asked for.
        scope = LabScope.Narrow(scope, filter.LabSectionId);
        var categories = await ResolveAreaAsync(filter.LabSectionId, filter.Area, currentUserId);
        var includesPreparingLab = await IncludesPreparingLabAsync(scope);

        var query = _db.Samples.AsNoTracking();
        if (categories != null)
        {
            query = query.Where(s => categories.Contains(s.Category));
        }
        if (scope != null)
        {
            var inScope = SampleWorkflowQueues.VisibleInSections(scope, includesPreparingLab);
            if (filter.LabSectionId == null)
            {
                // The register (not a lab workspace) also lists periodic retests
                // that have no tests yet, for the laboratories they were received for.
                var awaiting = await AwaitingSampleIdsInAsync(scope);
                var visible = _db.Samples.AsNoTracking().Where(inScope).Select(x => x.Id);
                query = query.Where(s => awaiting.Contains(s.Id) || visible.Contains(s.Id));
            }
            else
            {
                query = query.Where(inScope);
            }
        }

        if (!string.IsNullOrWhiteSpace(filter.Categories))
        {
            var wanted = filter.Categories.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(x => Enum.TryParse<SampleCategory>(x, true, out var c) ? c : (SampleCategory?)null)
                .Where(c => c != null).Select(c => c!.Value).ToList();
            query = query.Where(s => wanted.Contains(s.Category));
        }
        if (filter.LaboratoryId is int laboratoryId)
        {
            query = await InLaboratoryAsync(query, laboratoryId, scope);
        }

        var now = _time.GetUtcNow().UtcDateTime;

        // 1. Workload Tile Filter (when clicking or deep-linking to a specific tile)
        if (!string.IsNullOrWhiteSpace(filter.WorkloadFilter))
        {
            var wf = filter.WorkloadFilter.Trim();
            if (string.Equals(wf, "needsPreparation", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(SampleWorkflowQueues.NeedsPreparationIn(scope, includesPreparingLab));
            }
            else if (string.Equals(wf, "readyToRead", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(SampleWorkflowQueues.HasTestReadyToRead(now, scope));
            }
            else if (string.Equals(wf, "awaitingReview", StringComparison.OrdinalIgnoreCase))
            {
                query = SectionReviewQueues.Candidates(query, SectionSignoffStatus.UnderReview, scope);
            }
            else if (string.Equals(wf, "overdue", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(SampleWorkflowQueues.IsOverdue(now));
            }
            else if (string.Equals(wf, "mine", StringComparison.OrdinalIgnoreCase))
            {
                if (currentUserId.HasValue)
                {
                    query = query.Where(SampleWorkflowQueues.HasTestAssignedTo(currentUserId.Value, scope));
                }
            }
            else if (string.Equals(wf, "unassigned", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(SampleWorkflowQueues.IsUnassignedIn(scope));
            }
            else if (string.Equals(wf, "retestInProgress", StringComparison.OrdinalIgnoreCase))
            {
                query = query.WhereRetestInProgress();
            }
            else if (string.Equals(wf, "reviewOverdue", StringComparison.OrdinalIgnoreCase))
            {
                var overdueIds = await SectionReviewQueues.OverdueSampleIdsAsync(_db, SectionSignoffStatus.UnderReview, now, TimeSpan.FromHours(24), scope);
                query = query.Where(s => overdueIds.Contains(s.Id));
            }
            else if (string.Equals(wf, "approvalOverdue", StringComparison.OrdinalIgnoreCase))
            {
                var overdueIds = await SectionReviewQueues.OverdueSampleIdsAsync(_db, SectionSignoffStatus.UnderApproval, now, TimeSpan.FromHours(24), scope);
                query = query.Where(s => overdueIds.Contains(s.Id));
            }
        }

        // 2. Free Text Search
        // Matches sampleId, displayName (machine name, water point/department name, EM department name, or item name),
        // referenceNumber, batchNumber, controlNumber, causeOfTesting, sampledBy
        if (!string.IsNullOrWhiteSpace(filter.Search))
        {
            var q = filter.Search.Trim().ToLower();
            var register = filter.Register;
            var namedLabs = register
                ? await _db.DocumentSections.AsNoTracking()
                    .Where(d => d.Name.ToLower().Contains(q) && (scope == null || scope.Contains(d.Id)))
                    .Select(d => d.Id).ToListAsync(cancellationToken)
                : new List<int>();
            query = query.Where(s =>
                (register && s.OriginSample != null && s.OriginSample.ReferenceNumber.ToLower().Contains(q)) ||
                (register && s.OosGroupCode != null && s.OosGroupCode.ToLower().Contains(q)) ||
                (register && (s.TestOrders.Any(t => !t.IsSuperseded && namedLabs.Contains(t.SectionId))
                    || (s.LabSectionId != null && namedLabs.Contains(s.LabSectionId.Value)))) ||
                s.Id.ToString().Contains(q) ||
                (s.ReferenceNumber != null && s.ReferenceNumber.ToLower().Contains(q)) ||
                (s.BatchNumber != null && s.BatchNumber.ToLower().Contains(q)) ||
                (s.ControlNumber != null && s.ControlNumber.ToLower().Contains(q)) ||
                (s.SampledBy != null && s.SampledBy.ToLower().Contains(q)) ||
                (s.CauseOfTesting != null && s.CauseOfTesting.Name.ToLower().Contains(q)) ||
                (s.Category == SampleCategory.AfterCleaning && s.Machine != null && s.Machine.Name.ToLower().Contains(q)) ||
                (s.Category == SampleCategory.Water && (
                    (s.WaterSamplingPoint != null && s.WaterSamplingPoint.Code.ToLower().Contains(q)) ||
                    (s.WaterDepartment != null && s.WaterDepartment.Name.ToLower().Contains(q)))) ||
                (s.Category == SampleCategory.EnvironmentalMonitoring && s.Department != null && s.Department.Name.ToLower().Contains(q)) ||
                (s.Category != SampleCategory.AfterCleaning && s.Category != SampleCategory.Water && s.Category != SampleCategory.EnvironmentalMonitoring && s.Item != null && s.Item.Name.ToLower().Contains(q))
            );
        }

        // 3. Category Filter
        if (!string.IsNullOrWhiteSpace(filter.Category) && !filter.Category.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            if (Enum.TryParse<SampleCategory>(filter.Category, true, out var cat))
            {
                query = query.Where(s => s.Category == cat);
            }
        }

        // 4. Sample Status Filter
        // Note: The UI options define PendingReview (which expands to UnderReview and UnderApproval)
        // and RetestRequested (which represents Cancelled / Voided / RetestRequested in GMP domain).
        var sampleStatus = filter.ResolvedSampleStatus;
        if (!string.IsNullOrWhiteSpace(sampleStatus) && !sampleStatus.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            if (string.Equals(sampleStatus, "PendingReview", StringComparison.OrdinalIgnoreCase))
            {
                // Ambiguity Note: Client TSX matches "UnderReview", "UnderApproval", or "PendingReview".
                // In Domain.Enums.SampleStatus, samples awaiting review/approval are UnderReview or UnderApproval.
                // Per section: a sample one of whose (visible) sections is
                // under review or approval, even while another section of it
                // is still in testing.
                var underReview = SectionReviewQueues.Candidates(_db.Samples, SectionSignoffStatus.UnderReview, scope).Select(s => s.Id);
                var underApproval = SectionReviewQueues.Candidates(_db.Samples, SectionSignoffStatus.UnderApproval, scope).Select(s => s.Id);
                query = query.Where(s => underReview.Contains(s.Id) || underApproval.Contains(s.Id));
            }
            else if (string.Equals(sampleStatus, "RetestRequested", StringComparison.OrdinalIgnoreCase))
            {
                // The client this replaced matched RetestRequested, Cancelled and
                // Voided together. When that was written the latter two were not
                // members of SampleStatus, so those two comparisons were dead and
                // this filter was narrowed to RetestRequested alone. They exist
                // now, so the original intent is restored: this option means
                // "closed without an approval", whichever of the three it was.
                query = query.Where(s => s.Status == SampleStatus.RetestRequested
                                      || s.Status == SampleStatus.Cancelled
                                      || s.Status == SampleStatus.Voided);
            }
            else if (Enum.TryParse<SampleStatus>(sampleStatus, true, out var parsedSampleStatus))
            {
                query = query.Where(s => s.Status == parsedSampleStatus);
            }
        }

        // 5. Test Status Filter
        if (!string.IsNullOrWhiteSpace(filter.TestStatus) && !filter.TestStatus.Equals("ALL", StringComparison.OrdinalIgnoreCase))
        {
            var ts = filter.TestStatus.Trim();
            // Ambiguity Note: Client checks t.status against "Waiting", "Pending", "InProgress", "Running", "Incubating",
            // "ResultEntered", "UnderReview", "Reviewed", "ReadyToRead". In Domain, TestOrder.Status is ApprovalStatus
            // and TestOrder.CurrentStep is WorkflowStep. We map each predicate to its underlying domain representations.
            if (string.Equals(ts, "Waiting", StringComparison.OrdinalIgnoreCase) || string.Equals(ts, "Pending", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && (t.Status == ApprovalStatus.Pending || t.CurrentStep == WorkflowStep.Waiting)));
            }
            else if (string.Equals(ts, "InProgress", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && (t.Status == ApprovalStatus.InProgress || t.CurrentStep == WorkflowStep.Running || t.CurrentStep == WorkflowStep.Incubating)));
            }
            else if (string.Equals(ts, "ReadyToRead", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(SampleWorkflowQueues.HasTestReadyToRead(now, scope));
            }
            else if (string.Equals(ts, "ResultEntered", StringComparison.OrdinalIgnoreCase) || string.Equals(ts, "UnderReview", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && (t.Status == ApprovalStatus.ResultEntered || t.Status == ApprovalStatus.Reviewed)));
            }
            else if (string.Equals(ts, "Reviewed", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.Status == ApprovalStatus.Reviewed));
            }
            else if (string.Equals(ts, "Approved", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.Status == ApprovalStatus.Approved));
            }
            else if (string.Equals(ts, "Rejected", StringComparison.OrdinalIgnoreCase))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.Status == ApprovalStatus.Rejected));
            }
            else if (Enum.TryParse<ApprovalStatus>(ts, true, out var parsedApprovalStatus))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.Status == parsedApprovalStatus));
            }
            else if (Enum.TryParse<WorkflowStep>(ts, true, out var parsedWorkflowStep))
            {
                query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.CurrentStep == parsedWorkflowStep));
            }
        }

        // 6. Analyst ID Filter
        if (filter.AnalystId.HasValue)
        {
            query = query.Where(s => s.TestOrders.Any(t => !t.IsSuperseded && t.AssignedAnalystId == filter.AnalystId.Value));
        }

        // 7. Urgency Filter
        // Ambiguity Note: Client TSX specifically checks urgencyFilter === "overdue" using WORKLOAD_PREDICATES.overdue.
        // A sample is overdue if open (not closed: Approved, Rejected, RetestRequested) and received > 24 hours ago.
        if (string.Equals(filter.Urgency, "overdue", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(SampleWorkflowQueues.IsOverdue(now));
        }

        // 8. Date Range Filters
        // Client compares slice(0,10): fromDate <= dateStr <= toDate
        if (!string.IsNullOrWhiteSpace(filter.FromDate) && DateTime.TryParse(filter.FromDate, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var fromDt))
        {
            var fromUtc = DateTime.SpecifyKind(fromDt.Date, DateTimeKind.Utc);
            query = query.Where(s => s.ReceivedAt >= fromUtc);
        }

        if (!string.IsNullOrWhiteSpace(filter.ToDate) && DateTime.TryParse(filter.ToDate, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var toDt))
        {
            var toUtcInclusiveEnd = DateTime.SpecifyKind(toDt.Date.AddDays(1), DateTimeKind.Utc);
            query = query.Where(s => s.ReceivedAt < toUtcInclusiveEnd);
        }

        // The laboratories whose tests a row shows: those in scope, or every one.
        var shownLabs = scope?.ToList()
            ?? await _db.DocumentSections.AsNoTracking().Select(d => d.Id).ToListAsync(cancellationToken);

        RegisterStatusCountsDto? statusCounts = null;
        if (filter.Register)
        {
            statusCounts = new RegisterStatusCountsDto
            {
                All = await query.CountAsync(cancellationToken),
                Received = await query.CountAsync(Shows(shownLabs, SampleStatus.Received), cancellationToken),
                InTesting = await query.CountAsync(Shows(shownLabs, SampleStatus.InTesting), cancellationToken),
                UnderReview = await query.CountAsync(Shows(shownLabs, SampleStatus.UnderReview), cancellationToken),
                UnderApproval = await query.CountAsync(Shows(shownLabs, SampleStatus.UnderApproval), cancellationToken),
                Approved = await query.CountAsync(Shows(shownLabs, SampleStatus.Approved), cancellationToken)
            };
        }
        if (!string.IsNullOrWhiteSpace(filter.StatusGroup) && Enum.TryParse<SampleStatus>(filter.StatusGroup, true, out var shown))
        {
            query = query.Where(Shows(shownLabs, shown));
        }

        // In the register a retest whose original also matches travels with it and takes no place on the page.
        var rows = query;
        if (filter.Register)
        {
            var matchingIds = query.Select(s => s.Id);
            rows = query.Where(s => s.OriginSampleId == null || !matchingIds.Contains(s.OriginSampleId.Value));
        }

        // Validate sort inputs before executing CountAsync so invalid queries fail fast.
        IOrderedQueryable<Sample> orderedQuery;
        if (string.IsNullOrWhiteSpace(filter.SortBy))
        {
            if (!string.IsNullOrWhiteSpace(filter.SortDir))
                ServerSort.ParseAscending(filter.SortDir);
            orderedQuery = rows.OrderByDescending(s => s.ReceivedAt).ThenBy(s => s.Id);
        }
        else if (filter.Register && string.Equals(filter.SortBy.Trim(), "assignedTo", StringComparison.OrdinalIgnoreCase))
        {
            // By the name the row shows first: the earliest test in view that has an analyst.
            orderedQuery = ServerSort.ApplyOrder(rows, s => s.TestOrders
                    .Where(t => t.AssignedAnalystId != null && shownLabs.Contains(t.SectionId))
                    .OrderBy(t => t.Id)
                    .Select(t => _db.Users.Where(u => u.Id == t.AssignedAnalystId).Select(u => u.FullName).FirstOrDefault())
                    .FirstOrDefault(),
                ServerSort.ParseAscending(filter.SortDir), s => s.Id);
        }
        else
        {
            var key = filter.SortBy.Trim();
            if (!SampleSortAllowList.TryGetValue(key, out var applySort))
                throw new BusinessRuleException(
                    MessageCodes.DocumentUnsupportedSortColumn,
                    $"Unsupported sort column '{filter.SortBy}'.",
                    new Dictionary<string, string> { ["column"] = filter.SortBy });

            var ascending = ServerSort.ParseAscending(filter.SortDir);
            orderedQuery = applySort(rows, ascending);
        }

        var totalCount = await rows.CountAsync(cancellationToken);
        var matchingCount = filter.Register ? await query.CountAsync(cancellationToken) : totalCount;

        var pageIds = await orderedQuery
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);

        if (filter.Register)
        {
            var parents = pageIds.ToList();
            while (parents.Count > 0)
            {
                var known = pageIds.ToList();
                parents = await query
                    .Where(s => s.OriginSampleId != null && parents.Contains(s.OriginSampleId.Value) && !known.Contains(s.Id))
                    .OrderBy(s => s.ReceivedAt).ThenBy(s => s.Id)
                    .Select(s => s.Id)
                    .ToListAsync(cancellationToken);
                pageIds.AddRange(parents);
            }
        }

        var loaded = await _db.Samples.AsNoTracking()
            .Where(s => pageIds.Contains(s.Id))
            .Include(s => s.OriginSample)
            .Include(s => s.Item)
            .Include(s => s.WaterSamplingPoint)
            .Include(s => s.WaterDepartment)
            .Include(s => s.Department)
            .Include(s => s.Machine)
            .Include(s => s.CauseOfTesting)
            .Include(s => s.TestOrders)
            .Include(s => s.SectionSignoffs)
            .ToDictionaryAsync(s => s.Id, cancellationToken);
        var pagedSamples = pageIds.Select(id => loaded[id]).ToList();

        var dtos = await MapSamplesToDtosAsync(pagedSamples, scope, cancellationToken);

        return new SamplePageDto
        {
            Items = dtos,
            TotalCount = totalCount,
            MatchingCount = matchingCount,
            StatusCounts = statusCounts,
            Page = page,
            PageSize = pageSize
        };
    }

    // The samples whose row shows this status: LabStatus, written for the database.
    private static Expression<Func<Sample, bool>> Shows(List<int> labs, SampleStatus status)
    {
        SectionSignoffStatus? signoff = status switch
        {
            SampleStatus.UnderReview => SectionSignoffStatus.UnderReview,
            SampleStatus.UnderApproval => SectionSignoffStatus.UnderApproval,
            SampleStatus.Approved => SectionSignoffStatus.Approved,
            _ => null
        };
        return s =>
            (signoff != null
                && s.TestOrders.Where(t => labs.Contains(t.SectionId)).Select(t => t.SectionId).Distinct().Count() == 1
                && s.SectionSignoffs.Any(x => x.Status == signoff
                    && s.TestOrders.Any(t => labs.Contains(t.SectionId) && t.SectionId == x.SectionId)))
            || (s.Status == status
                && !(s.TestOrders.Where(t => labs.Contains(t.SectionId)).Select(t => t.SectionId).Distinct().Count() == 1
                    && s.SectionSignoffs.Any(x => x.Status != SectionSignoffStatus.InTesting
                        && s.TestOrders.Any(t => labs.Contains(t.SectionId) && t.SectionId == x.SectionId))));
    }

    // Samples of one laboratory, the same way the register decides what a laboratory's member sees.
    private async Task<IQueryable<Sample>> InLaboratoryAsync(IQueryable<Sample> query, int laboratoryId, IReadOnlyCollection<int>? scope)
    {
        if (scope != null && !scope.Contains(laboratoryId)) return query.Where(s => false);
        int[] one = [laboratoryId];
        var awaiting = await AwaitingSampleIdsInAsync(one);
        var visible = _db.Samples.AsNoTracking()
            .Where(SampleWorkflowQueues.VisibleInSections(one, await IncludesPreparingLabAsync(one)))
            .Select(x => x.Id);
        return query.Where(s => awaiting.Contains(s.Id) || visible.Contains(s.Id));
    }

    // Periodic retests with no tests yet that were received for at least one of the laboratories in scope.
    private async Task<List<int>> AwaitingSampleIdsInAsync(IReadOnlyCollection<int> scope)
    {
        // ponytail: loads every awaiting sample; they are few (cleared on selection).
        var awaiting = await _db.Samples.AsNoTracking().Where(s => s.AwaitingTestSelection).ToListAsync();
        return awaiting.Where(s => SampleSectionRollup.PendingSectionIds(s).Any(scope.Contains)).Select(s => s.Id).ToList();
    }

    // Water, EM and After Cleaning samples get their tests when the Microbiology
    // lab prepares them, so until then only a scope holding that lab lists them.
    // No scope (Sections.ViewAll, no lab picked) is unfiltered anyway.
    private async Task<bool> IncludesPreparingLabAsync(IReadOnlyCollection<int>? scope) =>
        scope == null || await _db.DocumentSections.AsNoTracking()
            .AnyAsync(d => scope.Contains(d.Id) && d.Code == LaboratoryCodes.Microbiology);

    // The Physicochemical workspace is split into FP and RM & PM areas by sample category.
    // Returns the categories to keep, or null for any other laboratory (unchanged behaviour).
    private async Task<IReadOnlyList<SampleCategory>?> ResolveAreaAsync(int? labSectionId, string? area, int? userId)
    {
        if (!labSectionId.HasValue) return null;
        var code = await _db.DocumentSections.AsNoTracking().Where(s => s.Id == labSectionId.Value).Select(s => s.Code).FirstOrDefaultAsync();
        if (code != PhyschemAreas.SectionCode) return null;

        var parsed = PhyschemAreas.Parse(area)
            ?? throw new BusinessRuleException(
                MessageCodes.TestPhyschemAreaRequired,
                "area is required for the Physicochemical Laboratory workspace.");
        if (userId.HasValue && !(await _scope.GetPhyschemAreasAsync(userId.Value, access: SectionAccess.Read)).Contains(parsed))
            throw new UnauthorizedAccessException("You do not have access to this Physicochemical Laboratory area.");
        return PhyschemAreas.CategoriesOf(parsed);
    }

    public async Task<WorkspaceTileCountsDto> GetWorkloadCountsAsync(int? currentUserId = null, int? labSectionId = null, string? area = null)
    {
        var scope = currentUserId.HasValue
            ? await _scope.GetReadableSectionIdsAsync(currentUserId.Value)
            : null;
        // Narrow to the one laboratory the workspace page asked for.
        scope = LabScope.Narrow(scope, labSectionId);
        var categories = await ResolveAreaAsync(labSectionId, area, currentUserId);
        var includesPreparingLab = await IncludesPreparingLabAsync(scope);

        var now = _time.GetUtcNow().UtcDateTime;

        var baseQuery = _db.Samples.AsNoTracking();
        if (categories != null)
        {
            baseQuery = baseQuery.Where(s => categories.Contains(s.Category));
        }
        if (scope != null)
        {
            baseQuery = baseQuery.Where(SampleWorkflowQueues.VisibleInSections(scope, includesPreparingLab));
        }

        var needsPrep = await baseQuery
            .CountAsync(SampleWorkflowQueues.NeedsPreparationIn(scope, includesPreparingLab));

        var readyToRead = await baseQuery
            .CountAsync(SampleWorkflowQueues.HasTestReadyToRead(now, scope));

        var awaitingReview = await SectionReviewQueues.Candidates(baseQuery, SectionSignoffStatus.UnderReview, scope).CountAsync();

        var overdue = await baseQuery
            .CountAsync(SampleWorkflowQueues.IsOverdue(now));

        var mine = currentUserId.HasValue
            ? await baseQuery
                .CountAsync(SampleWorkflowQueues.HasTestAssignedTo(currentUserId.Value, scope))
            : 0;

        var unassigned = await baseQuery
            .CountAsync(SampleWorkflowQueues.IsUnassignedIn(scope));

        return new WorkspaceTileCountsDto
        {
            NeedsPreparation = needsPrep,
            ReadyToRead = readyToRead,
            AwaitingReview = awaitingReview,
            Overdue = overdue,
            Mine = mine,
            Unassigned = unassigned
        };
    }

    // Sample.Status rolls up the least advanced lab, so a mixed sample reads
    // InTesting while Microbiology tests - even with Physicochemical already
    // under approval. When the tests in view (already narrowed to the
    // workspace's lab) belong to one lab that has moved past testing, show
    // that lab's own stage instead.
    private static SampleStatus LabStatus(Sample s)
    {
        var sectionIds = s.TestOrders.Select(t => t.SectionId).Distinct().ToList();
        if (sectionIds.Count != 1) return s.Status;
        var signoff = s.SectionSignoffs.FirstOrDefault(x => x.SectionId == sectionIds[0]);
        return signoff?.Status switch
        {
            SectionSignoffStatus.UnderReview => SampleStatus.UnderReview,
            SectionSignoffStatus.UnderApproval => SampleStatus.UnderApproval,
            SectionSignoffStatus.Approved => SampleStatus.Approved,
            SectionSignoffStatus.Rejected => SampleStatus.Rejected,
            SectionSignoffStatus.RetestRequested => SampleStatus.RetestRequested,
            SectionSignoffStatus.Cancelled => SampleStatus.Cancelled,
            SectionSignoffStatus.Voided => SampleStatus.Voided,
            _ => s.Status
        };
    }

    private async Task<List<SampleDto>> MapSamplesToDtosAsync(List<Sample> samples, IReadOnlyCollection<int>? scope = null, CancellationToken ct = default)
    {
        if (scope != null)
        {
            foreach (var s in samples)
            {
                s.TestOrders = s.TestOrders.Where(t => scope.Contains(t.SectionId)).ToList();
            }
        }
        var testOrderIds = samples.SelectMany(s => s.TestOrders.Select(t => t.Id)).ToList();
        var allTestCodes = samples.SelectMany(s => s.TestOrders.Select(t => t.TestCode)).Distinct().ToList();

        var testDefs = await _db.TestDefinitions
            .AsNoTracking()
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(sm => sm.MediaProduct)
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(sm => sm.IncubationCondition)
            .Include(t => t.Steps)
                .ThenInclude(s => s.IncubationStages)
            .Where(t => allTestCodes.Contains(t.Code))
            .ToDictionaryAsync(t => t.Code);

        var incubations = await _db.Incubations
            .AsNoTracking()
            .Include(i => i.Media)
                .ThenInclude(m => m!.Material)
            .Where(i => i.TestOrderId != null && testOrderIds.Contains(i.TestOrderId.Value))
            .ToListAsync();

        var locationCounts = await GetLocationCountsAsync(testOrderIds);
        var analystNames = await GetAnalystNamesAsync(samples.SelectMany(s => s.TestOrders.Select(t => t.AssignedAnalystId)));

        // ToDto used to filter the whole incubation list for every sample it
        // mapped, which is quadratic: at 3,200 samples over 29,056 incubations
        // that was ~93M comparisons and 87% of this request. Bucket them once
        // instead, in a single ordered pass.
        //
        // Grouping is by sample rather than by test order on purpose. The list
        // ToDto receives has to keep the order it had when it was one filtered
        // pass over `incubations`, because TsbDetectionHelper picks the shared
        // TSB incubation with FirstOrDefault - a different order there would
        // resolve a different incubation and change reported workflow state.
        var sampleIdByTestOrderId = new Dictionary<int, int>();
        foreach (var s in samples)
            foreach (var t in s.TestOrders)
                sampleIdByTestOrderId[t.Id] = s.Id;

        var incubationsBySampleId = new Dictionary<int, List<Incubation>>();
        foreach (var i in incubations)
        {
            if (!i.TestOrderId.HasValue) continue;
            if (!sampleIdByTestOrderId.TryGetValue(i.TestOrderId.Value, out var sampleId)) continue;
            if (!incubationsBySampleId.TryGetValue(sampleId, out var bucket))
                incubationsBySampleId[sampleId] = bucket = new List<Incubation>();
            bucket.Add(i);
        }

        var mediaLookup = incubations
            .Where(i => i.MediaId.HasValue && i.Media != null)
            .GroupBy(i => i.MediaId!.Value)
            .ToDictionary(
                g => g.Key,
                g => (MaterialId: g.First().Media!.MaterialId, MediaProductId: g.First().Media!.Material?.MediaProductId));

        var noPreparationSectionIds = (await _db.DocumentSections
            .AsNoTracking()
            .Where(s => s.Code == MicroLIMS.Application.Workflows.PreparationRules.NoPreparationSectionCode)
            .Select(s => s.Id)
            .ToListAsync()).ToHashSet();

        var now = _time.GetUtcNow().UtcDateTime;
        var sopNotices = await TestOrderSopDisplay.ReadNoticesAsync(_db, samples.SelectMany(s => s.TestOrders), now, ct);
        var result = samples
            .Select(s => ToDto(s, testDefs, incubations, locationCounts, analystNames, incubationsBySampleId, mediaLookup, noPreparationSectionIds, now))
            .ToList();
        var sopCaptureStartDateUtc = _sopCaptureStartDateReader is null
            ? null
            : await _sopCaptureStartDateReader.GetStartDateUtcAsync(ct);
        var calibrationWarnings = await StabilitySampleWarning.ReadAffectedSampleIdsAsync(_db, samples, ct);
        var stability = await StabilitySampleContext.ReadAsync(_db, samples.Select(s => s.StabilityPullId), ct);
        var samplePulls = samples.ToDictionary(s => s.Id, s => s.StabilityPullId);
        var waiting = await SignatureRequests.SignatureRequestNotices.BySampleAsync(
            _db, samples.Select(s => s.Id).ToArray(), ct, scope);
        foreach (var dto in result)
        {
            dto.WaitingRequests = waiting[dto.Id].ToList();
            if (samplePulls[dto.Id] is int pullId)
                dto.Stability = stability.GetValueOrDefault(pullId);
            if (calibrationWarnings.Contains(dto.Id))
                dto.Warnings = StabilitySampleWarning.AddTo(dto.Warnings);
            dto.LabTimeZoneId = _labTimeZoneId;
            dto.SopCaptureStartDateUtc = sopCaptureStartDateUtc;
        }
        foreach (var test in result.SelectMany(s => s.AssignedTests))
            test.NewerSopRevision = sopNotices.GetValueOrDefault(test.TestOrderId);
        return result;
    }

    public async Task<SampleDto?> GetSampleAsync(int sampleId, int? currentUserId = null, int? labSectionId = null, string? area = null, CancellationToken cancellationToken = default, bool includeCustomer = false)
    {
        var scope = currentUserId.HasValue
            ? await _scope.GetReadableSectionIdsAsync(currentUserId.Value)
            : null;
        // Narrow to the one laboratory the workspace page asked for - same
        // pattern as GetActiveSamplesAsync/GetWorkloadCountsAsync, so a card
        // refreshed via this single-sample fetch inside a lab workspace
        // can't carry the caller's other lab's tests onto it (Task 13c).
        scope = LabScope.Narrow(scope, labSectionId);
        var categories = await ResolveAreaAsync(labSectionId, area, currentUserId);

        var sample = await _db.Samples
            .AsNoTracking()
            .Include(s => s.OriginSample)
            .Include(s => s.Item)
            .Include(s => s.WaterSamplingPoint)
            .Include(s => s.WaterDepartment)
            .Include(s => s.Department)
            .Include(s => s.Machine)
            .Include(s => s.CauseOfTesting)
            .Include(s => s.TestOrders)
            .Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId);
        if (sample is null) return null;
        // Another area's sample is not found here (the user's own access was checked above).
        if (categories != null && !categories.Contains(sample.Category)) return null;

        if (scope != null)
        {
            var hasInScopeNonSuperseded = sample.TestOrders.Any(t => !t.IsSuperseded && scope.Contains(t.SectionId))
                || (labSectionId == null && SampleSectionRollup.PendingSectionIds(sample).Any(scope.Contains));
            var awaitingPrepInScope = SampleWorkflowQueues.IsAwaitingPreparationWithoutTests(sample)
                && (sample.LabSectionId != null ? scope.Contains(sample.LabSectionId.Value) : await IncludesPreparingLabAsync(scope));
            if (!hasInScopeNonSuperseded && !awaitingPrepInScope)
                return null;
        }

        var dtos = await MapSamplesToDtosAsync(new List<Sample> { sample }, scope, cancellationToken);
        var dto = dtos.FirstOrDefault();
        // Whoever may change the customer sees who it is now, retired or not. The certificate setting
        // governs certificates and reports, not this.
        if (includeCustomer && dto is not null && sample.CustomerId is int customerId)
        {
            var customer = await _db.Customers.AsNoTracking().Where(c => c.Id == customerId)
                .Select(c => new { c.Code, c.Name }).SingleOrDefaultAsync(cancellationToken);
            dto.CustomerCode = customer?.Code;
            dto.CustomerName = customer?.Name;
        }
        return dto;
    }

    private async Task<Dictionary<int, int>> GetLocationCountsAsync(List<int> testOrderIds)
    {
        if (testOrderIds == null || testOrderIds.Count == 0)
            return new Dictionary<int, int>();

        return await _db.SampleLocations
            .AsNoTracking()
            .Where(l => testOrderIds.Contains(l.TestOrderId))
            .GroupBy(l => l.TestOrderId)
            .Select(g => new { TestOrderId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.TestOrderId, x => x.Count);
    }

    private async Task<Dictionary<int, string>> GetAnalystNamesAsync(IEnumerable<int?> assignedAnalystIds)
    {
        var ids = assignedAnalystIds.Where(id => id != null).Select(id => id!.Value).Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<int, string>();
        return await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName);
    }

    internal static async Task<SampleDto> ToStoredDtoAsync(IMicroLimsDbContext db, Sample sample, DateTime nowUtc, CancellationToken ct)
    {
        var dto = ToDto(sample, nowUtc: nowUtc);
        if (sample.StabilityPullId is int pullId)
            dto.Stability = (await StabilitySampleContext.ReadAsync(db, [pullId], ct)).GetValueOrDefault(pullId);
        var affected = await StabilitySampleWarning.ReadAffectedSampleIdsAsync(db, [sample], ct);
        if (affected.Contains(sample.Id))
            dto.Warnings = StabilitySampleWarning.AddTo(dto.Warnings);
        return dto;
    }

    public static SampleDto ToDto(
        Sample s,
        Dictionary<string, TestDefinition>? testDefs = null,
        List<Incubation>? allIncubations = null,
        Dictionary<int, int>? locationCountsByTestOrderId = null,
        Dictionary<int, string>? analystNamesByUserId = null,
        // Callers mapping more than one sample pass this so the incubation list
        // is not re-scanned per sample. Buckets must be in the same order a
        // filtered pass over allIncubations would have produced - see the call
        // site in GetActiveSamplesAsync.
        Dictionary<int, List<Incubation>>? incubationsBySampleId = null,
        IReadOnlyDictionary<int, (int MaterialId, int? MediaProductId)>? mediaLookup = null,
        // Sections whose tests skip the preparation gate (PreparationRules: FP).
        IReadOnlySet<int>? noPreparationSectionIds = null,
        // The instant the workflow state is resolved at. Callers holding
        // an injected TimeProvider pass it; defaults to the system clock.
        DateTime? nowUtc = null)
    {
        var now = nowUtc ?? TimeProvider.System.GetUtcNow().UtcDateTime;
        var locationCounts = locationCountsByTestOrderId
            ?? (s.Locations != null
                ? s.Locations.GroupBy(l => l.TestOrderId).ToDictionary(g => g.Key, g => g.Count())
                : new Dictionary<int, int>());
        var analystNames = analystNamesByUserId ?? new Dictionary<int, string>();
        var toIds = s.TestOrders.Select(t => t.Id).ToHashSet();
        var sampleIncubations =
            incubationsBySampleId != null
                ? (incubationsBySampleId.TryGetValue(s.Id, out var bucket) ? bucket : new List<Incubation>())
                : (allIncubations ?? new List<Incubation>())
                    .Where(i => i.TestOrderId.HasValue && toIds.Contains(i.TestOrderId.Value))
                    .ToList();

        var lookup = mediaLookup ?? sampleIncubations
            .Where(i => i.MediaId.HasValue && i.Media != null)
            .GroupBy(i => i.MediaId!.Value)
            .ToDictionary(
                g => g.Key,
                g => (MaterialId: g.First().Media!.MaterialId, MediaProductId: g.First().Media!.Material?.MediaProductId));

        var assignedTests = s.TestOrders.Select(t =>
        {
            TestDefinition? def = null;
            testDefs?.TryGetValue(t.TestCode, out def);

            bool usesTsb = def?.Steps.Any(step =>
                step.StepType is StepType.BrothEnrichment or StepType.SelectiveBroth ||
                (!string.IsNullOrEmpty(step.StepName) && step.StepName.Contains("TSB", StringComparison.OrdinalIgnoreCase))) ?? false;

            var testIncubations = sampleIncubations.Where(i => i.TestOrderId == t.Id).ToList();
            var stateResult = WorkflowStateResolver.Resolve(t, usesTsb, testIncubations, null, now, def?.Steps, s.Status, lookup);

            return new TestOrderSummaryDto
            {
                TestOrderId = t.Id,
                SopCapture = TestOrderSopDisplay.Capture(t),
                SectionId = t.SectionId,
                TestCode = t.TestCode,
                Status = t.Status.ToString(),
                CurrentStep = t.CurrentStep.ToString(),
                WorkflowState = stateResult.WorkflowState,
                WorkflowStateDisplay = stateResult.WorkflowStateDisplay,
                WorkflowStatus = stateResult.WorkflowStatus,
                UsesSharedTsb = usesTsb,
                IsWorkflowLocked = stateResult.IsWorkflowLocked,
                IsResultEntryAllowed = stateResult.IsResultEntryAllowed,
                SkipsPreparation = noPreparationSectionIds?.Contains(t.SectionId) ?? false,
                ResultLockReason = stateResult.LockReason,
                LocationCount = locationCounts.GetValueOrDefault(t.Id),
                AssignedAnalystId = t.AssignedAnalystId,
                AssignedAnalystName = t.AssignedAnalystId is { } id ? analystNames.GetValueOrDefault(id) : null,
                OutsourcedToLab = t.OutsourcedToLab
            };
        }).ToList();

        string displayName = s.Category switch
        {
            SampleCategory.AfterCleaning => s.Machine?.Name ?? string.Empty,
            SampleCategory.Water => s.WaterSamplingPoint?.Code ?? s.WaterDepartment?.Name ?? string.Empty,
            SampleCategory.EnvironmentalMonitoring => s.Department?.Name ?? string.Empty,
            _ => s.Item?.Name ?? string.Empty
        };

        return new()
        {
            SampleId = s.Id,
            Version = s.Version,
            CustomerId = s.CustomerId,
            ItemId = s.ItemId,
            ReferenceNumber = s.ReferenceNumber,
            Category = s.Category.ToString(),
            DisplayName = displayName,
            DepartmentId = s.DepartmentId,
            MachineId = s.MachineId,
            WaterDepartmentId = s.WaterDepartmentId,
            LabSectionId = s.LabSectionId,
            ProductionStage = s.ProductionStage,
            CauseOfTesting = s.CauseOfTesting?.Name ?? string.Empty,
            CauseOfTestingId = s.CauseOfTestingId,
            BatchNumber = s.BatchNumber,
            Grade = s.Grade,
            AwaitingTestSelection = s.AwaitingTestSelection,
            ControlNumber = s.ControlNumber,
            Status = LabStatus(s).ToString(),
            // TestOrders are already narrowed to the labs in view: when none of
            // them waits for preparation (Physicochemical only), it is not
            // pending work here even though the sample's micro tests need it.
            PreparationStatus = (s.PreparationStatus == SamplePreparationStatus.NeedsPreparation
                    && s.TestOrders.Count > 0
                    && s.TestOrders.All(t => noPreparationSectionIds?.Contains(t.SectionId) ?? false)
                ? SamplePreparationStatus.Ready
                : s.PreparationStatus).ToString(),
            ReceivedAt = s.ReceivedAt,
            DueAt = SampleWorkflowQueues.DueAt(s.Status, s.ReceivedAt),
            IsOverdue = SampleWorkflowQueues.IsOverdueAt(s.Status, s.ReceivedAt, now),
            SampleQuantity = s.SampleQuantity,
            SampledBy = s.SampledBy,
            MfgDate = s.MfgDate,
            ExpDate = s.ExpDate,
            WaterSamplingPointCode = s.WaterSamplingPoint?.Code,
            WaterSamplingPointLocation = s.WaterSamplingPoint?.Location,
            StorageCondition = s.StorageCondition,
            StorageTimeHours = s.StorageTimeHours,
            IncubationStarted = sampleIncubations.Count > 0,
            CanEditDetails = SampleCorrectionService.IsCorrectable(s.Status),
            CanChangeItemOrLocation = s.Status == SampleStatus.Received
                && !s.AwaitingTestSelection
                && s.OriginSampleId == null
                && sampleIncubations.Count == 0
                && s.TestOrders.All(t => t.CurrentStep == WorkflowStep.Waiting),
            AssignedAnalystId = assignedTests.FirstOrDefault(t => t.AssignedAnalystId != null)?.AssignedAnalystId,
            AssignedAnalystName = assignedTests.FirstOrDefault(t => !string.IsNullOrEmpty(t.AssignedAnalystName))?.AssignedAnalystName,
            AssignedTests = assignedTests,
            PreviousProductName = s.Category == SampleCategory.AfterCleaning ? s.PreviousProductName : null,
            PreviousProductBatchNumber = s.Category == SampleCategory.AfterCleaning ? (s.PreviousProductBatchNumber ?? s.BatchNumber) : null,
            PreviousProductItemId = s.Category == SampleCategory.AfterCleaning ? s.PreviousProductItemId : null,
            CleaningTechniques = s.Category == SampleCategory.AfterCleaning && !string.IsNullOrWhiteSpace(s.CleaningTechniques)
                ? s.CleaningTechniques.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                : null,
            OriginSampleId = s.OriginSampleId,
            OriginReferenceNumber = s.OriginSample?.ReferenceNumber,
            OosGroupCode = s.OosGroupCode,
            Warnings = s.Warnings
        };
    }
}
