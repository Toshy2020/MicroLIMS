using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed record OpenIdentification(int SampleId, int TestOrderId, string Source, int SourceRef,
    int RequiredCount, int IdentifiedCount);
internal sealed class IdentificationWorkRow
{
    public int SampleId { get; init; }
    public int TestOrderId { get; init; }
    public int SectionId { get; init; }
    public string Source { get; init; } = string.Empty;
    public int SourceRef { get; init; }
    public int RequiredCount { get; init; }
    public int IdentifiedCount { get; init; }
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
                SourceRef = location.Id, RequiredCount = 1, IdentifiedCount = 0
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
                Source = "PathogenStep", SourceRef = step.Id, RequiredCount = 0,
                IdentifiedCount = live.Count(i => i.WorkflowStepResultId == plateId && i.FinalAttemptId != null)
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
