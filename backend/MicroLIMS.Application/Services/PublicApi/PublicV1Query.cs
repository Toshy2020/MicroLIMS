using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;


namespace MicroLIMS.Application.Services.PublicApi;

public sealed class PublicV1Query(IMicroLimsDbContext db, PublicApiScope scope,
    RecordArchiveService archive, DataExportAuditService exportAudit)
{
    private static readonly Expression<Func<Sample, PublicSample>> SampleProjection = s =>
        new(s.ReferenceNumber, (PublicSampleCategory)s.Category, s.Item == null ? null : s.Item.Code,
            s.Item == null ? null : s.Item.Name, s.BatchNumber, s.ControlNumber, s.ReceivedAt,
            s.Status == SampleStatus.Approved || s.Status == SampleStatus.Rejected
                ? s.ApprovedAt ?? s.SectionSignoffs.Max(so => so.ClosedAt ?? so.ApprovedAt)
                : null,
            (PublicSampleStatus)s.Status, (PublicSampleDecision?)s.ApprovalDecision, null);

    public async Task<PublicPage<PublicSample>?> SamplesAsync(PublicApiPrincipal principal, DateTimeOffset? changedSince,
        PublicSampleStatus? status, string? itemCode, string? batch, int page, int pageSize, CancellationToken ct = default)
    {
        if (!(await scope.LoadAsync(principal, ct)).HasResource(PublicApiResource.Samples)) return null;

        var query = scope.ApplySamples(db.Samples.AsNoTracking(), principal);
        if (changedSince is { } since)
        {
            var utc = since.UtcDateTime;
            var changes = Changes(nameof(Sample), utc);
            var itemChanges = Changes(nameof(Item), utc);
            query = query.Where(s => s.ReceivedAt >= utc || s.ReviewedAt >= utc || s.ApprovedAt >= utc
                || s.SectionSignoffs.Any(so => so.ReviewedAt >= utc || so.ApprovedAt >= utc || so.SubmittedForReviewAt >= utc || so.ClosedAt >= utc)
                || changes.Any(a => a.EntityId == s.Id.ToString())
                || (s.ItemId != null && itemChanges.Any(a => a.EntityId == s.ItemId.Value.ToString())));
        }

        if (status is { } value) query = query.Where(s => s.Status == (SampleStatus)value);
        if (itemCode is not null) query = query.Where(s => s.Item != null && s.Item.Code == itemCode);
        if (batch is not null) query = query.Where(s => s.BatchNumber == batch);
        return await PageAsync(query.OrderBy(s => s.Id).Select(SampleProjection), page, pageSize, ct);
    }

    public Task<PublicSample?> SampleAsync(PublicApiPrincipal principal, string number, CancellationToken ct = default) =>
        scope.ApplySamples(db.Samples.AsNoTracking(), principal)
            .Where(s => s.ReferenceNumber == number).Select(SampleProjection).SingleOrDefaultAsync(ct);

    public async Task<IReadOnlyList<PublicResult>?> ResultsAsync(PublicApiPrincipal principal, string number, CancellationToken ct = default)
    {
        var samples = scope.ApplySamples(db.Samples.AsNoTracking(), principal, PublicApiResource.Results)
            .Where(s => s.ReferenceNumber == number);
        var sample = await samples.Select(RetestSampleProjection).SingleOrDefaultAsync(ct);
        if (sample is null) return null;

        var (effectiveOrders, _, _) = await EffectiveSampleTestOrders.ResolveAsync(db,
            id => db.Samples.AsNoTracking().Where(s => s.OriginSampleId == id).Select(RetestSampleProjection),
            sample, ct: ct);
        var orderIds = effectiveOrders.Where(o => !o.IsSuperseded).Select(o => o.Id).ToArray();
        var rows = await ProjectResults(db, samples.Where(s => s.Id == sample.Id),
            scope.AllowedSections(principal, PublicApiResource.Results), orderIds).ToListAsync(ct);
        return rows.SelectMany(row => TestOrderConformance.Outcomes(row.ToReportOrder(),
                (status, value, unit, spec) => new PublicResult(row.TestDisplayName, value ?? "", unit, spec,
                    (PublicResultConformance)ResultConformanceRules.FromStatus(status)),
                (outcome, value) => new PublicResult(row.TestDisplayName, value ?? "", null, null, (PublicResultConformance)outcome)))
            .Where(r => r.Conformance != PublicResultConformance.NoResult && !string.IsNullOrWhiteSpace(r.ReportedValue))
            .ToList();
    }

    internal static readonly Expression<Func<Sample, Sample>> RetestSampleProjection = s => new Sample
    {
        Id = s.Id,
        ReferenceNumber = s.ReferenceNumber,
        OosGroupCode = s.OosGroupCode,
        TestOrders = s.TestOrders.Select(o => new TestOrder
        {
            Id = o.Id, TestCode = o.TestCode, IsSuperseded = o.IsSuperseded
        }).ToList()
    };

    internal sealed record LocationObservation(GrowthObservation Growth, string? ReportedResult,
        ResultStatus? Status, List<GrowthObservation> Plates);

    internal sealed record ProjectedResults(TestOrderSummaryDetailDto Order, List<LocationObservation> Observations)
    {
        internal string TestDisplayName => Order.TestDisplayName;

        internal TestOrderSummaryDetailDto ToReportOrder()
        {
            if (Order.Locations.Count == 1 && !TestOrderConformance.UsesLocationResults(1, Order.Analysis?.ParameterResults.Count > 0))
                Order.Locations = [];
            else if (Observations.Count > 0)
                Order.Locations = Observations.Select(o =>
                {
                    var (value, status) = TestOrderConformance.LocationPathogenResult(o.Growth, o.ReportedResult, o.Status, o.Plates);
                    return new SampleLocationDetailDto { ReportedResult = value, Status = status };
                }).ToList();
            return Order;
        }
    }

    internal static IQueryable<ProjectedResults> ProjectResults(IMicroLimsDbContext db,
        IQueryable<Sample> samples, IQueryable<int?> sections, int[] orderIds)
    {
        var orders = db.TestOrders.AsNoTracking().Where(o => orderIds.Contains(o.Id)
            && !o.IsSuperseded && o.Status == ApprovalStatus.Approved
            && sections.Any(section => section == null || section == o.SectionId)
            && samples.Any(s => s.Status != SampleStatus.Voided && s.Status != SampleStatus.Cancelled
                && (s.SectionSignoffs.Any(so => so.SectionId == o.SectionId && so.Status == SectionSignoffStatus.Approved)
                    || (s.Status == SampleStatus.Approved && !s.SectionSignoffs.Any()))
                && (s.Id == o.SampleId || db.Samples.Any(source => source.Id == o.SampleId
                    && source.Status != SampleStatus.Voided && source.Status != SampleStatus.Cancelled
                    && (source.SectionSignoffs.Any(so => so.SectionId == o.SectionId && so.Status == SectionSignoffStatus.Approved)
                        || (source.Status == SampleStatus.Approved && !source.SectionSignoffs.Any())))))
            && !db.OosInvestigationResults.Any(r => r.TestOrderId == o.Id && r.IsInvalidated));

        // Read the report's source rows and reuse its result selection and conformance rules.
        // Limits come from the recorded result snapshots.
        return orders.OrderBy(o => o.Id).Select(o => new ProjectedResults(new TestOrderSummaryDetailDto
        {
            TestDisplayName = db.TestDefinitions.Where(t => t.Code == o.TestCode).Select(t => t.DisplayName).FirstOrDefault() ?? o.TestCode,
            Locations = db.SampleLocations.Where(l => l.TestOrderId == o.Id).OrderBy(l => l.Id)
                .Select(l => new SampleLocationDetailDto
                {
                    Status = l.Status, ReportedResult = l.ReportedResult, CFUResult = l.CFUResult,
                    CalculatedResult = l.CalculatedResult, Unit = l.Unit, SpecLimit = l.SpecLimit
                }).ToList(),
            Analysis = db.TestAnalyses.Where(a => a.TestOrderId == o.Id && a.IsActive).OrderByDescending(a => a.Id)
                .Select(a => new AnalysisDetailDto
                {
                    ParameterResults = a.ParameterResults.Where(p => p.IsActive).OrderBy(p => p.Id)
                        .Select(p => new ParameterResultDetailDto
                        {
                            ComparisonStatus = p.ComparisonStatus, ReportedDisplay = p.ReportedDisplay,
                            ReportedValue = p.ReportedValue, Unit = p.Unit, SpecLimit = p.SpecLimit
                        }).ToList()
                }).FirstOrDefault(),
            CountTestReadings = db.CountTestReadings.Where(r => r.TestOrderId == o.Id && r.IsActive)
                .OrderByDescending(r => r.Id).Take(1).Select(r => new CountTestReadingDetailDto
                {
                    Status = r.Status, ReportedResult = r.ReportedResult, CalculatedResult = r.CalculatedResult,
                    SpecLimit = r.SpecLimit,
                    Unit = db.ResultRecords.Where(p => p.TestOrderId == o.Id && p.SourceTable == nameof(CountTestReading) && p.SourceId == r.Id)
                        .OrderByDescending(p => p.Round).Select(p => p.Unit).FirstOrDefault()
                }).ToList(),
            Results = o.Results.Where(r => r.InvalidatedAt == null).OrderByDescending(r => r.Id).Take(1)
                .Select(r => new ResultDetailDto { RawValue = r.RawValue, InterpretedValue = r.InterpretedValue }).ToList(),
            PathogenObservations = db.PathogenObservations.Where(p => p.TestOrderId == o.Id)
                .Select(p => new PathogenObservationDetailDto { Observation = p.Observation.ToString() }).ToList(),
            BiochemicalResults = db.WorkflowStepResults.Where(r => r.TestOrderId == o.Id && r.BiochemicalResultText != null
                    && r.BiochemicalOrganismDetected != null)
                .OrderByDescending(r => r.Id).Take(1)
                .Select(r => new BiochemicalResultDetailDto { OrganismDetected = r.BiochemicalOrganismDetected }).ToList()
        }, db.LocationPathogenObservations.Where(obs => obs.TestOrderId == o.Id)
            .OrderBy(obs => obs.ObservedAt)
            .Select(obs => new LocationObservation(obs.GrowthObservation,
                obs.SampleLocation == null ? null : obs.SampleLocation.ReportedResult,
                obs.SampleLocation == null ? null : obs.SampleLocation.Status,
                obs.ConfirmatoryPlateObservations.Select(p => p.Observation).ToList()))
            .ToList())).AsSplitQuery();
    }

    public async Task<(string FileName, byte[] Bytes, string Hash)?> CertificateAsync(
        PublicApiPrincipal principal, string number, CancellationToken ct = default)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Certificates);
        var samples = scope.ApplySampleSections(db.Samples.AsNoTracking(), principal, PublicApiResource.Certificates)
            .Where(s => s.ReferenceNumber == number
                && (s.Status == SampleStatus.Approved || s.Status == SampleStatus.Rejected));
        // The immutable full report cannot be redacted to a restricted section.
        samples = samples.Where(s => sections.Any(section => section == null)
            || (!s.AwaitingTestSelection && s.OosGroupCode == null
                && (s.LabSectionId == null || sections.Contains(s.LabSectionId))
                && !s.TestOrders.Any(o => !sections.Contains(o.SectionId))
                && !s.SectionSignoffs.Any(so => !sections.Contains(so.SectionId))));

        var archives = ApplyArchiveCustomerPredicate(db.ArchivedRecords.AsNoTracking(), principal)
            .Where(a => a.EntityType == ReviewEntityTypes.Sample);
        var archiveId = await (from s in samples
            join a in archives on s.Id equals a.EntityId
            where a.DocumentId == s.ReferenceNumber && a.GeneratedAt >= s.ReceivedAt
                && (s.ApprovedAt == null || a.GeneratedAt >= s.ApprovedAt)
                && !s.SectionSignoffs.Any(so => so.ClosedAt > a.GeneratedAt || so.ApprovedAt > a.GeneratedAt)
            orderby a.GeneratedAt descending, a.Id descending
            select (int?)a.Id).FirstOrDefaultAsync(ct);
        if (archiveId is null) return null;

        try
        {
            var file = await archive.ReadAsync(archiveId.Value, ct);
            if (file is not { IntegrityOk: true } verified) return null;

            await exportAudit.LogPublicCertificateAsync(principal, number, archiveId.Value, verified.Record.ContentSha256, ct);
            return (verified.Record.FileName, verified.Bytes, verified.Record.ContentSha256);
        }
        catch (StoredFileNotFoundException)
        {
            return null;
        }
    }

    // Certificate ownership follows the frozen archive even after a sample correction.
    internal static IQueryable<ArchivedRecord> ApplyArchiveCustomerPredicate(
        IQueryable<ArchivedRecord> archives, PublicApiPrincipal principal) =>
        principal.AccountType switch
        {
            ServiceAccountType.Internal => archives,
            ServiceAccountType.Customer when principal.CustomerId is > 0 =>
                archives.Where(a => a.CustomerId == principal.CustomerId),
            _ => archives.Where(_ => false)
        };

    public async Task<PublicPage<PublicItem>?> ItemsAsync(PublicApiPrincipal principal, DateTimeOffset? changedSince,
        int page, int pageSize, CancellationToken ct = default)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Items);
        if (!await sections.AnyAsync(ct)) return null;

        var query = db.Items.AsNoTracking().Where(i => sections.Any(section => section == null)
            || i.AssignedTests.Any(t => db.TestDefinitions.Any(d => d.Code == t.TestCode && sections.Contains(d.SectionId))));
        if (changedSince is { } since)
        {
            var changes = Changes(nameof(Item), since.UtcDateTime);
            query = query.Where(i => changes.Any(a => a.EntityId == i.Id.ToString()));
        }

        return await PageAsync(query.OrderBy(i => i.Id)
            .Select(i => new PublicItem(i.Code, i.Name, (PublicSampleCategory)i.Category, i.IsActive)), page, pageSize, ct);
    }

    private IQueryable<AuditLog> Changes(string entityName, DateTime utc) =>
        db.AuditLogs.AsNoTracking().Where(a => a.EntityName == entityName && a.Timestamp >= utc);

    private static async Task<PublicPage<T>> PageAsync<T>(IQueryable<T> query, int page, int pageSize, CancellationToken ct)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 25);
        var total = await query.CountAsync(ct);
        var offset = (page - 1L) * pageSize;
        var rows = offset >= total ? [] : await query.Skip((int)offset).Take(pageSize).ToListAsync(ct);
        return new(rows, page, pageSize, total);
    }
}
