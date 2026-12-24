using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Services.Oos;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

// G89 (D2): which retest samples a stability result would report. The results grid and the "retest sample was voided"
// rule use this one selection, so they can never disagree about which retest counts.
internal static class StabilityRetests
{
    // True when the origin order itself is not reported and no investigation is still open: its result comes from a retest.
    internal static bool IsRetestDriven(TestOrder order, bool originInvalidated, bool originOpen) =>
        (order.IsSuperseded || originInvalidated) && !originOpen;

    // The retest orders a superseded or invalidated origin order is replaced by. With an investigation only the
    // signed plan's reportable retest counts; without one every live retest of the same test does.
    internal static List<TestOrder> Candidates(TestOrder order, bool hasOriginInvestigation, IReadOnlyList<TestOrder> effective,
        IReadOnlyDictionary<int, ResolvedPlanRetest> reportable) =>
        hasOriginInvestigation
            ? effective.Where(o => o.Id != order.Id && o.TestCode == order.TestCode && !o.IsSuperseded && reportable.ContainsKey(o.Id)).ToList()
            : effective.Where(o => o.Id != order.Id && o.TestCode == order.TestCode && !o.IsSuperseded).ToList();

    // ReportedSampleIds: every retest (descendant) sample of the origin, all of which approval locks. VoidedSampleId: when every
    // retest the result would use is voided, the first of them.
    internal sealed record RetestUse(IReadOnlySet<int> ReportedSampleIds, int? VoidedSampleId, string? VoidedSampleReference);

    // Per origin sample AND time point, for the tests of that time point only (a retest of any other test is not
    // reported). One release sample can be linked at month zero in several storage conditions that test different things.
    // A set-based query first finds the origins that have a voided sample among their own retests; only those are
    // evaluated in full, so a study without a voided retest costs a few queries, not several per sample and test.
    internal static async Task<Dictionary<(int SampleId, int TimePointId), RetestUse>> ResolveAsync(IMicroLimsDbContext db,
        IReadOnlyCollection<(int SampleId, int TimePointId)> origins, CancellationToken ct)
    {
        var result = new Dictionary<(int SampleId, int TimePointId), RetestUse>();
        if (origins.Count == 0) return result;
        var timePointsOf = origins.Distinct().ToLookup(o => o.SampleId, o => o.TimePointId);
        var ids = timePointsOf.Select(g => g.Key).ToArray();

        // Descendants (retests, also of retests) with their root origin, level by level.
        var rootOf = new Dictionary<int, int>();
        var voidedRoots = new HashSet<int>();
        var frontier = ids.ToDictionary(id => id, id => id);
        for (var depth = 0; depth < 10 && frontier.Count > 0; depth++)
        {
            var parents = frontier.Keys.ToArray();
            var children = await db.Samples.AsNoTracking().IgnoreQueryFilters()
                .Where(s => s.OriginSampleId != null && parents.Contains(s.OriginSampleId.Value))
                .Select(s => new { s.Id, Parent = s.OriginSampleId.GetValueOrDefault(), s.Status }).ToListAsync(ct);
            var next = new Dictionary<int, int>();
            foreach (var child in children)
            {
                var root = frontier[child.Parent];
                rootOf[child.Id] = root;
                next[child.Id] = root;
                if (child.Status == SampleStatus.Voided) voidedRoots.Add(root);
            }
            frontier = next;
        }
        foreach (var id in ids)
        {
            var retests = rootOf.Where(r => r.Value == id).Select(r => r.Key).ToHashSet();
            foreach (var timePointId in timePointsOf[id])
                result[(id, timePointId)] = new(retests, null, null);
        }
        if (voidedRoots.Count == 0) return result;

        var heavy = voidedRoots.ToArray();
        var heavyTimePoints = heavy.SelectMany(id => timePointsOf[id]).Distinct().ToArray();
        var codesOf = (await db.StabilityTimePointTests.AsNoTracking().Where(t => heavyTimePoints.Contains(t.TimePointId))
            .Select(t => new { t.TimePointId, t.TestCode }).ToListAsync(ct)).ToLookup(t => t.TimePointId, t => t.TestCode);
        var origins2 = await db.Samples.AsNoTracking().IgnoreQueryFilters().Where(s => heavy.Contains(s.Id))
            .Select(EffectiveSampleTestOrders.Projection).ToListAsync(ct);
        foreach (var origin in origins2)
        {
            var tested = timePointsOf[origin.Id].SelectMany(t => codesOf[t]).ToHashSet();
            var (effective, _, reportable) = await EffectiveSampleTestOrders.ResolveAsync(db,
                id => db.Samples.AsNoTracking().IgnoreQueryFilters().Where(s => s.OriginSampleId == id).Select(EffectiveSampleTestOrders.Projection),
                origin, ct: ct);
            var originOrderIds = origin.TestOrders.Select(o => o.Id).ToArray();
            var links = await (from link in db.OosInvestigationResults.AsNoTracking()
                               join investigation in db.OosInvestigations.AsNoTracking() on link.InvestigationId equals investigation.Id
                               where originOrderIds.Contains(link.TestOrderId) && investigation.Kind == OosInvestigationKind.Oos
                               orderby investigation.Id descending
                               select new { link.TestOrderId, link.IsInvalidated, Open = investigation.Status != OosInvestigationStatus.Concluded })
                .ToListAsync(ct);
            // The voided retest each test would report.
            var voided = new List<(string TestCode, int SampleId)>();
            foreach (var order in origin.TestOrders.Where(o => tested.Contains(o.TestCode)))
            {
                var linked = links.Where(l => l.TestOrderId == order.Id).ToList();
                var chosen = linked.FirstOrDefault(l => l.Open) ?? linked.FirstOrDefault();
                if (!IsRetestDriven(order, chosen?.IsInvalidated == true, chosen?.Open == true)) continue;
                var candidates = Candidates(order, chosen is not null, effective, reportable);
                var candidateIds = candidates.Select(c => c.SampleId).ToArray();
                var states = await db.Samples.AsNoTracking().IgnoreQueryFilters()
                    .Where(s => candidateIds.Contains(s.Id)).Select(s => new { s.Id, s.Status }).ToListAsync(ct);
                if (candidates.Count > 0 && states.Count > 0 && states.All(s => s.Status == SampleStatus.Voided))
                    voided.Add((order.TestCode, states.Min(s => s.Id)));
            }
            if (voided.Count == 0) continue;
            var voidedIds = voided.Select(v => v.SampleId).Distinct().ToArray();
            var references = await db.Samples.AsNoTracking().IgnoreQueryFilters().Where(s => voidedIds.Contains(s.Id))
                .Select(s => new { s.Id, s.ReferenceNumber }).ToDictionaryAsync(s => s.Id, s => s.ReferenceNumber, ct);
            foreach (var timePointId in timePointsOf[origin.Id])
            {
                var mine = voided.Where(v => codesOf[timePointId].Contains(v.TestCode)).Select(v => v.SampleId).ToList();
                if (mine.Count == 0) continue;
                var first = mine.Min();
                result[(origin.Id, timePointId)] = result[(origin.Id, timePointId)] with
                {
                    VoidedSampleId = first, VoidedSampleReference = references[first]
                };
            }
        }
        return result;
    }
}
