using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed record OpenIdentification(int SampleId, int TestOrderId, string Source, int SourceRef,
    int RequiredCount, int IdentifiedCount)
{
    // Filled for the open-identifications register only.
    public string? SampleReference { get; init; }
    public string? TestName { get; init; }
    public string? PlaceName { get; init; }
    // Section code of the order, so the link opens that laboratory's workspace.
    public string? Lab { get; init; }
}
internal sealed class IdentificationWorkRow
{
    public int SampleId { get; init; }
    public int TestOrderId { get; init; }
    public int SectionId { get; init; }
    public string Source { get; init; } = string.Empty;
    public int SourceRef { get; init; }
    public int RequiredCount { get; init; }
    public int IdentifiedCount { get; init; }
    // Queue rows only; an open requirement has no isolate of its own.
    public string? IsolateNumber { get; init; }
}

public sealed class IdentificationRequirementService(IMicroLimsDbContext db)
{
    public async Task<IReadOnlyList<OpenIdentification>> GetOpenAsync(int sampleId, CancellationToken ct = default) =>
        await Project(Query(null, sampleId)).ToListAsync(ct);

    public async Task<IReadOnlyList<OpenIdentification>> GetOpenForSectionsAsync(int sampleId,
        IReadOnlyList<int>? sectionIds, CancellationToken ct = default) =>
        await Project(Query(sectionIds, sampleId)).ToListAsync(ct);

    public async Task<IReadOnlyList<OpenIdentification>> ListOpenAsync(IReadOnlyList<int>? sectionIds, int page,
        int pageSize, CancellationToken ct = default)
    {
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        var offset = (int)Math.Min(int.MaxValue, ((long)normalizedPage - 1) * size);
        return await Project(Query(sectionIds)).Skip(offset).Take(size).ToListAsync(ct);
    }

    // The same page as ListOpenAsync, with the real total and the names a person reads. The rows that are open
    // and how they are counted come from Query alone; the names are looked up for the returned rows only.
    public async Task<PagedResult<OpenIdentification>> OpenPageAsync(IReadOnlyList<int>? sectionIds, int page,
        int pageSize, CancellationToken ct = default)
    {
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        var rows = await ListOpenAsync(sectionIds, page, pageSize, ct);
        var total = await Query(sectionIds).CountAsync(ct);

        var sampleIds = rows.Select(r => r.SampleId).Distinct().ToList();
        var samples = await db.Samples.AsNoTracking().Where(s => sampleIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.ReferenceNumber, ct);
        var orderIds = rows.Select(r => r.TestOrderId).Distinct().ToList();
        var tests = await db.TestOrders.AsNoTracking().Where(o => orderIds.Contains(o.Id))
            .Select(o => new
            {
                o.Id, o.TestCode,
                Lab = db.DocumentSections.Where(d => d.Id == o.SectionId).Select(d => d.Code).FirstOrDefault(),
                Name = db.TestDefinitions.Where(d => d.Code == o.TestCode).Select(d => d.DisplayName).FirstOrDefault()
            }).ToDictionaryAsync(o => o.Id, ct);
        var stepIds = rows.Where(r => r.Source == PathogenSource).Select(r => r.SourceRef).Distinct().ToList();
        var steps = await db.TestWorkflowSteps.AsNoTracking().Where(s => stepIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.StepName, ct);
        var locationIds = rows.Where(r => r.Source != PathogenSource).Select(r => r.SourceRef).Distinct().ToList();
        var locations = await db.SampleLocations.AsNoTracking().Where(l => locationIds.Contains(l.Id))
            .Select(l => new
            {
                l.Id,
                Point = l.WaterSamplingPoint!.Code,
                ConfiguredPoint = l.SamplingConfiguration!.WaterSamplingPoint!.Code,
                Part = l.MachinePartConfiguration!.MachinePart!.Name,
                Room = l.RoomTestConfiguration!.Room!.Name
            }).ToDictionaryAsync(l => l.Id, l => l.Point ?? l.ConfiguredPoint ?? l.Part ?? l.Room, ct);

        return new()
        {
            Page = normalizedPage, PageSize = size, TotalCount = total,
            Items = rows.Select(r => r with
            {
                SampleReference = samples.GetValueOrDefault(r.SampleId),
                TestName = tests.TryGetValue(r.TestOrderId, out var test)
                    ? string.IsNullOrWhiteSpace(test.Name) ? test.TestCode : test.Name : null,
                Lab = test?.Lab,
                PlaceName = r.Source == PathogenSource
                    ? steps.GetValueOrDefault(r.SourceRef)
                    : locations.GetValueOrDefault(r.SourceRef)
            }).ToList()
        };
    }

    private const string PathogenSource = "PathogenStep";

    internal IQueryable<IdentificationWorkRow> Query(IReadOnlyList<int>? sectionIds, int? sampleId = null)
    {
        var orders = db.TestOrders.AsNoTracking().Where(o => (sampleId == null || o.SampleId == sampleId)
            && (sectionIds == null || sectionIds.Contains(o.SectionId)));
        var live = db.Set<Isolate>().AsNoTracking().Where(i => i.VoidedAtUtc == null);
        var locations =
            from order in orders
            join location in IdentificationReadingCriteria(db.SampleLocations.AsNoTracking()) on order.Id equals location.TestOrderId
            where !live.Any(i => i.SampleLocationId == location.Id && i.FinalAttemptId != null)
            select new IdentificationWorkRow
            {
                SampleId = order.SampleId, TestOrderId = order.Id, SectionId = order.SectionId,
                Source = location.LocationType == LocationType.Room ? "EmRoom" : "WaterPoint",
                SourceRef = location.Id, RequiredCount = 1, IdentifiedCount = 0, IsolateNumber = null
            };

        var steps = db.TestWorkflowSteps.AsNoTracking();
        var results = db.WorkflowStepResults.AsNoTracking();
        var pathogen =
            from order in orders
            join definition in db.TestDefinitions.AsNoTracking() on order.TestCode equals definition.Code
            join step in steps on definition.Id equals step.TestDefinitionId
            where step.StepType == StepType.BiochemicalTest
                && !results.Any(r => r.TestOrderId == order.Id && r.StepName == step.StepName && r.StepType == StepType.BiochemicalTest)
            let prior = steps.Where(p => p.TestDefinitionId == definition.Id && p.StepOrder < step.StepOrder
                    && (p.StepType == StepType.SelectivePlating || p.StepType == StepType.ConfirmatoryPlating))
                .OrderByDescending(p => p.StepOrder).Select(p => p.StepName).FirstOrDefault()
            let plateId = results.Where(r => r.TestOrderId == order.Id && r.StepName == prior)
                .OrderByDescending(r => r.Id).Select(r => (int?)r.Id).FirstOrDefault()
            where plateId != null && live.Any(i => i.WorkflowStepResultId == plateId && i.FinalAttemptId == null)
            select new IdentificationWorkRow
            {
                SampleId = order.SampleId, TestOrderId = order.Id, SectionId = order.SectionId,
                Source = PathogenSource, SourceRef = step.Id, RequiredCount = 0,
                IdentifiedCount = live.Count(i => i.WorkflowStepResultId == plateId && i.FinalAttemptId != null),
                IsolateNumber = null
            };

        return locations.Concat(pathogen);
    }

    private IQueryable<SampleLocation> IdentificationReadingCriteria(IQueryable<SampleLocation> locations) =>
        locations.Where(l => (l.LocationType == LocationType.Room || l.LocationType == LocationType.WaterSamplingPoint)
            && (l.Status == ResultStatus.ActionLimitExceeded || l.Status == ResultStatus.OutOfSpecification ||
                db.SampleLocationTrendFlags.Any(f => f.SampleLocationId == l.Id)));

    private static IQueryable<OpenIdentification> Project(IQueryable<IdentificationWorkRow> rows) =>
        rows.OrderBy(r => r.SampleId).ThenBy(r => r.TestOrderId).ThenBy(r => r.Source).ThenBy(r => r.SourceRef)
            .Select(r => new OpenIdentification(r.SampleId, r.TestOrderId, r.Source, r.SourceRef, r.RequiredCount, r.IdentifiedCount));
}
