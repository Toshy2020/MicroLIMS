using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

internal static class EffectiveSampleTestOrders
{
    internal static readonly Expression<Func<Sample, Sample>> Projection = s => new Sample
    {
        Id = s.Id,
        ReferenceNumber = s.ReferenceNumber,
        OosGroupCode = s.OosGroupCode,
        TestOrders = s.TestOrders.Select(o => new TestOrder
        {
            Id = o.Id, SampleId = o.SampleId, TestCode = o.TestCode, IsSuperseded = o.IsSuperseded
        }).ToList()
    };

    // A retest can be partial - only the TestCode(s) actually selected for
    // retest go superseded on this sample, every other TestCode is left
    // live right here (SampleApprovalService.DecideAsync's retest branches
    // only touch `selectedOrders`). So pull-through has to work per
    // TestCode, never as an all-or-nothing decision for the whole sample:
    // otherwise a sample with e.g. three passing live tests and one
    // superseded (failing) one would show only the three passers, silently
    // dropping the very test that triggered the OOS investigation from its
    // own Summary/Report/COA. For each of this sample's own superseded
    // TestCodes, this pulls in the TestOrder(s) of whichever descendant(s)
    // actually carried that retest to its conclusion - recursing through
    // NewSampleRequest's two siblings and multi-level escalation the same
    // way SampleApprovalService.PropagateOosOutcomeAsync does.
    internal static async Task<(List<TestOrder> Orders, Dictionary<int, string> SourceReferenceByOrderId, Dictionary<int, ResolvedPlanRetest> ReportableByOrderId)> ResolveAsync(IMicroLimsDbContext db, Func<int, IQueryable<Sample>> childSamples, Sample sample, int depth = 0, CancellationToken ct = default)
    {
        var orders = new List<TestOrder>(sample.TestOrders);
        var sourceRef = new Dictionary<int, string>();
        var reportableByOrder = new Dictionary<int, ResolvedPlanRetest>();

        var supersededTestCodes = sample.TestOrders.Where(o => o.IsSuperseded).Select(o => o.TestCode).ToHashSet();
        if (supersededTestCodes.Count == 0 || sample.OosGroupCode is null || depth > 10)
            return (orders, sourceRef, reportableByOrder);

        HashSet<int>? excludedChildIds = null;
        Dictionary<int, ResolvedPlanRetest>? reportableBySample = null;
        if (depth == 0)
        {
            var resolution = await OosReportableRetest.ResolveAsync(db, sample.Id, ct);
            if (resolution.ByInvestigationId.Count > 0)
            {
                reportableBySample = resolution.ByInvestigationId.Values.ToDictionary(r => r.ReportableSampleId);
                excludedChildIds = resolution.SignedPlanSampleToInvestigationId
                    .Where(kv => resolution.ByInvestigationId.TryGetValue(kv.Value, out var resolved) && kv.Key != resolved.ReportableSampleId)
                    .Select(kv => kv.Key)
                    .ToHashSet();
            }
        }

        var children = await childSamples(sample.Id).ToListAsync(ct);

        foreach (var child in children)
        {
            if (excludedChildIds is not null && excludedChildIds.Contains(child.Id))
                continue;

            var (childOrders, childSourceRef, childReportable) = await ResolveAsync(db, childSamples, child, depth + 1, ct);
            foreach (var order in childOrders)
            {
                // Only pull in TestCodes this sample actually superseded -
                // a child only ever carries the tests selected for its
                // retest, so this is mostly a defensive filter.
                if (!supersededTestCodes.Contains(order.TestCode)) continue;
                orders.Add(order);
                sourceRef[order.Id] = childSourceRef.TryGetValue(order.Id, out var deeper) ? deeper : child.ReferenceNumber;
                if (childReportable.TryGetValue(order.Id, out var deeperRep))
                    reportableByOrder[order.Id] = deeperRep;
                else if (reportableBySample is not null && reportableBySample.TryGetValue(child.Id, out var directRep))
                    reportableByOrder[order.Id] = directRep;
            }
        }

        return (orders, sourceRef, reportableByOrder);
    }
}
