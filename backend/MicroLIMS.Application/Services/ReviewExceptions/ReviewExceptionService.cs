using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Merges the exception sources for one section of one sample. It reads no clock: every time a source
// compares is a recorded time. A source that throws makes the whole call throw, so the review cannot
// be completed on a partial list.
internal sealed class ReviewExceptionService(
    IMicroLimsDbContext db, IUserSectionScopeService scope, IEnumerable<IReviewExceptionSource> sources) : IReviewExceptionService
{
    public async Task<IReadOnlyList<ReviewException>> GetForReviewerAsync(
        int sampleId, int sectionId, int userId, CancellationToken ct = default)
    {
        // One refusal for every way the section can be out of reach, so the answer never reveals which it was.
        var sample = await LoadShellAsync(sampleId, ct) ?? throw NotFound(sampleId);
        if (!SampleSectionRollup.SectionIds(sample).Contains(sectionId))
            throw NotFound(sampleId);
        var memberSections = await scope.GetMemberSectionIdsAsync(userId, ct);
        if (!memberSections.Contains(sectionId))
            throw NotFound(sampleId);
        return await ComputeAsync(sample, sectionId, ct);
    }

    public async Task<IReadOnlyList<ReviewException>> ComputeAsync(int sampleId, int sectionId, CancellationToken ct = default)
    {
        var sample = await LoadShellAsync(sampleId, ct) ?? throw NotFound(sampleId);
        return await ComputeAsync(sample, sectionId, ct);
    }

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(Sample sample, int sectionId, CancellationToken ct)
    {
        var current = SampleSectionRollup.CurrentOrders(sample, sectionId)
            .Select(o => new ReviewExceptionOrder(o.Id, o.TestCode)).ToList();
        var superseded = sample.TestOrders.Where(o => o.IsSuperseded && o.SectionId == sectionId)
            .Select(o => new ReviewExceptionOrder(o.Id, o.TestCode)).ToList();
        if (current.Count == 0 && superseded.Count == 0)
            return Array.Empty<ReviewException>();

        var context = new ReviewExceptionContext(sample.Id, sectionId, current, superseded, ct2 => LoadStepsAsync(current, ct2));
        var all = new List<ReviewException>();
        foreach (var source in sources)
            all.AddRange(await source.GetAsync(context, ct));

        return all
            .OrderBy(e => e.TestOrderId).ThenBy(e => e.Group).ThenBy(e => e.Kind).ThenBy(e => e.Key, StringComparer.Ordinal)
            .ToList();
    }

    // The sample's sections and orders, without any result data: just what SampleSectionRollup needs.
    private async Task<Sample?> LoadShellAsync(int sampleId, CancellationToken ct)
    {
        var header = await db.Samples.AsNoTracking().Where(s => s.Id == sampleId)
            .Select(s => new { s.Id, s.AwaitingTestSelection, s.PendingTargetSectionIds })
            .FirstOrDefaultAsync(ct);
        if (header is null) return null;

        var orders = await db.TestOrders.AsNoTracking().Where(o => o.SampleId == sampleId)
            .Select(o => new TestOrder { Id = o.Id, SampleId = o.SampleId, TestCode = o.TestCode, SectionId = o.SectionId, IsSuperseded = o.IsSuperseded })
            .ToListAsync(ct);
        var signoffSections = await db.SampleSectionSignoffs.AsNoTracking().Where(s => s.SampleId == sampleId)
            .Select(s => s.SectionId).ToListAsync(ct);

        return new Sample
        {
            Id = header.Id,
            AwaitingTestSelection = header.AwaitingTestSelection,
            PendingTargetSectionIds = header.PendingTargetSectionIds,
            TestOrders = orders,
            SectionSignoffs = signoffSections.Select(id => new SampleSectionSignoff { SampleId = sampleId, SectionId = id }).ToList()
        };
    }

    private async Task<IReadOnlyDictionary<string, IReadOnlyList<TestWorkflowStep>>> LoadStepsAsync(
        IReadOnlyList<ReviewExceptionOrder> orders, CancellationToken ct)
    {
        var codes = orders.Select(o => o.TestCode).Distinct().ToList();
        var definitions = await db.TestDefinitions.AsNoTracking().Where(d => codes.Contains(d.Code))
            .Select(d => new { d.Id, d.Code }).ToListAsync(ct);
        var definitionIds = definitions.Select(d => d.Id).ToList();
        var steps = await db.TestWorkflowSteps.AsNoTracking()
            .Where(s => definitionIds.Contains(s.TestDefinitionId))
            .Include(s => s.StepMedia).Include(s => s.IncubationStages)
            .AsSplitQuery()
            .OrderBy(s => s.StepOrder)
            .ToListAsync(ct);
        return definitions.ToDictionary(
            d => d.Code,
            d => (IReadOnlyList<TestWorkflowStep>)steps.Where(s => s.TestDefinitionId == d.Id).ToList());
    }

    private static NotFoundException NotFound(int sampleId) =>
        new(MessageCodes.SampleNotFound, $"Sample {sampleId} not found.",
            new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });
}
