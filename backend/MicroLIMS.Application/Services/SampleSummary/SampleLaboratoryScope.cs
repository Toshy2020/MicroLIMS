using MicroLIMS.Application.Abstractions.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

// Every laboratory whose data can be inside the frozen PDF of a sample, failing closed.
//
// SampleSummarySectionsBuilder lists a sample's sections from its test orders (superseded
// ones included), its section sign-offs and its pending target sections. That is enough for
// the section list on screen, but the frozen report can show more: the laboratory a Water or
// After Cleaning sample was received in, the laboratory named on a review event or review
// exception list, and the orders of linked retest samples pulled into the report. All of
// those count here, as do laboratories added after the copy was made (the check runs now).
// A laboratory whose only trace is an approved "Not applicable" line does NOT count (user
// decision 2026-12-22). A laboratory that can be read from none of the sources leaves the set
// empty and the caller treats that as "cannot be determined".
//
// Only the needed columns are read, one query per source, distinct in SQL.
// EffectiveSampleTestOrders stays the single rule for which retest orders the report pulls in.
internal static class SampleLaboratoryScope
{
    internal static async Task<IReadOnlySet<int>> ResolveAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct = default)
    {
        var header = await db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => new { s.LabSectionId, s.AwaitingTestSelection, s.PendingTargetSectionIds })
            .FirstOrDefaultAsync(ct);
        if (header is null) return new HashSet<int>();

        var laboratories = new HashSet<int>();
        if (header.LabSectionId is int lab) laboratories.Add(lab);
        laboratories.UnionWith(SampleSectionRollup.PendingSectionIds(header.AwaitingTestSelection, header.PendingTargetSectionIds));

        // Every test order of the sample, superseded and cancelled ones included.
        laboratories.UnionWith(await db.TestOrders.AsNoTracking()
            .Where(o => o.SampleId == sampleId).Select(o => o.SectionId).Distinct().ToListAsync(ct));
        laboratories.UnionWith(await db.SampleSectionSignoffs.AsNoTracking()
            .Where(x => x.SampleId == sampleId).Select(x => x.SectionId).Distinct().ToListAsync(ct));
        laboratories.UnionWith(await db.ReviewWorkflowEvents.AsNoTracking()
            .Where(e => e.EntityType == ReviewEntityTypes.Sample && e.EntityId == sampleId && e.SectionId != null)
            .Select(e => e.SectionId!.Value).Distinct().ToListAsync(ct));
        laboratories.UnionWith(await db.ReviewExceptionLists.AsNoTracking()
            .Where(l => l.SampleId == sampleId).Select(l => l.SectionId).Distinct().ToListAsync(ct));

        // Orders of linked retest samples the summary and report pull in (same rule, same code).
        var sample = await db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId).Select(EffectiveSampleTestOrders.Projection).FirstAsync(ct);
        var (orders, _, _) = await EffectiveSampleTestOrders.ResolveAsync(db,
            id => db.Samples.AsNoTracking().Where(s => s.OriginSampleId == id).Select(EffectiveSampleTestOrders.Projection),
            sample, ct: ct);
        var ownIds = sample.TestOrders.Select(o => o.Id).ToHashSet();
        var pulledIds = orders.Select(o => o.Id).Where(id => !ownIds.Contains(id)).Distinct().ToList();
        if (pulledIds.Count > 0)
            laboratories.UnionWith(await db.TestOrders.AsNoTracking()
                .Where(o => pulledIds.Contains(o.Id)).Select(o => o.SectionId).Distinct().ToListAsync(ct));

        return laboratories;
    }
}
