using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Values group: entries that were replaced, audit entries that carry a reason, and values typed by hand on
// fields that can be read from an instrument (the sample's own values only: media and solutions are not covered).
internal sealed class ValuesSource(IMicroLimsDbContext db) : IReviewExceptionSource
{
    private sealed record Earlier(
        string Table, int Id, int TestOrderId, string Value, int? UserId, DateTime? AtUtc, string EvidenceRef,
        string? ParameterName = null, string? Reason = null, DateTime? ReplacedAtUtc = null, int? ReplacedByUserId = null);

    private sealed record Reasoned(int Id, int TestOrderId, string EntityName, string EntityId, string Action, int? UserId, DateTime Timestamp, string Reason);

    private sealed record Manual(
        string Table, int Id, int TestOrderId, string Field, string Value, string? Unit, string? Reason,
        int? UserId, DateTime? AtUtc, string EvidenceRef);

    public async Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return Array.Empty<ReviewException>();

        var earlier = await LoadEarlierAsync(orderIds, ct);
        var reasoned = await LoadReasonedAsync(orderIds, ct);
        var manual = await LoadManualAsync(orderIds, ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db,
            earlier.SelectMany(e => new[] { e.UserId, e.ReplacedByUserId }).Concat(reasoned.Select(r => r.UserId)).Concat(manual.Select(m => m.UserId)), ct);

        var result = new List<ReviewException>();
        foreach (var e in earlier)
        {
            var who = ReviewExceptionLookups.NameOf(names, e.UserId);
            var details = new Dictionary<string, string>
            {
                ["table"] = e.Table,
                ["rowId"] = ReviewExceptionKey.Fact(e.Id),
                ["earlierValue"] = e.Value,
                ["enteredBy"] = who
            };
            if (e.UserId is int uid) details["enteredByUserId"] = ReviewExceptionKey.Fact(uid);
            if (e.AtUtc is DateTime at) details["enteredAtUtc"] = ReviewExceptionKey.Iso(at);
            if (e.ParameterName is not null) details["parameter"] = e.ParameterName;
            if (e.Reason is not null) details["reason"] = e.Reason;
            if (e.ReplacedAtUtc is DateTime replacedAt) details["replacedAtUtc"] = ReviewExceptionKey.Iso(replacedAt);
            if (e.ReplacedByUserId is int rid) details["replacedBy"] = ReviewExceptionLookups.NameOf(names, rid);

            var when = e.AtUtc is DateTime a ? $" on {ReviewExceptionKey.Iso(a)}" : string.Empty;
            var why = e.Reason is null ? string.Empty : $" Reason: {e.Reason}";
            result.Add(new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.EarlierEntryReplaced, e.TestOrderId,
                    [e.Table, ReviewExceptionKey.Fact(e.Id)]),
                ReviewExceptionGroup.Values, ReviewExceptionKind.EarlierEntryReplaced,
                e.TestOrderId, context.TestCodeOf(e.TestOrderId),
                $"Earlier entry replaced: {e.Value}, entered by {who}{when}.{why}",
                details, e.EvidenceRef));
        }

        foreach (var r in reasoned)
        {
            var who = ReviewExceptionLookups.NameOf(names, r.UserId);
            var details = new Dictionary<string, string>
            {
                ["entity"] = r.EntityName,
                ["entityId"] = r.EntityId,
                ["action"] = r.Action,
                ["user"] = who,
                ["timeUtc"] = ReviewExceptionKey.Iso(r.Timestamp),
                ["reason"] = r.Reason
            };
            result.Add(new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.ReasonedAuditEntry, r.TestOrderId, [ReviewExceptionKey.Fact(r.Id)]),
                ReviewExceptionGroup.Values, ReviewExceptionKind.ReasonedAuditEntry,
                r.TestOrderId, context.TestCodeOf(r.TestOrderId),
                $"{r.Action} on {r.EntityName} {r.EntityId} by {who} at {ReviewExceptionKey.Iso(r.Timestamp)}. Reason: {r.Reason}",
                details, $"auditLog:{r.Id.ToString(CultureInfo.InvariantCulture)}"));
        }

        foreach (var m in manual)
        {
            var details = new Dictionary<string, string>
            {
                ["table"] = m.Table,
                ["rowId"] = ReviewExceptionKey.Fact(m.Id),
                ["field"] = m.Field,
                ["value"] = m.Value
            };
            if (m.Unit is not null) details["unit"] = m.Unit;
            if (m.Reason is not null) details["reason"] = m.Reason;
            if (m.UserId is int uid)
            {
                details["enteredBy"] = ReviewExceptionLookups.NameOf(names, uid);
                details["enteredByUserId"] = ReviewExceptionKey.Fact(uid);
            }
            if (m.AtUtc is DateTime at) details["enteredAtUtc"] = ReviewExceptionKey.Iso(at);

            var shown = m.Value.Length == 0 ? "(no value shown)" : m.Unit is null ? m.Value : $"{m.Value} {m.Unit}";
            result.Add(new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.ManualValueEntered, m.TestOrderId,
                    [m.Table, ReviewExceptionKey.Fact(m.Id), m.Field, m.Value]),
                ReviewExceptionGroup.Values, ReviewExceptionKind.ManualValueEntered,
                m.TestOrderId, context.TestCodeOf(m.TestOrderId),
                $"Value typed by hand on an instrument field: {m.Field} = {shown}." +
                    (m.Reason is null ? " No reason recorded." : $" Reason: {m.Reason}"),
                details, m.EvidenceRef));
        }

        return result;
    }

    // Values whose provenance says Manual, on the section's current orders' own records. The path from an order to
    // the record: HplcRunSample.TestOrderId (assigned, not removed) -> HplcSampleReplicate, and -> run -> SST record
    // -> HplcSstAnalyte; IcpRunSample.TestOrderId (assigned); the active TestAnalysis of the order, whose
    // conditions and calculation snapshots carry the provenance of weight-variation, UV and titration weights.
    private async Task<List<Manual>> LoadManualAsync(IReadOnlyList<int> orderIds, CancellationToken ct)
    {
        var rows = new List<Manual>();

        rows.AddRange((await (from r in db.HplcSampleReplicates.AsNoTracking()
                              join s in db.HplcRunSamples.AsNoTracking() on r.HplcRunSampleId equals s.Id
                              where s.TestOrderId != null && orderIds.Contains(s.TestOrderId.Value) && s.Status == HplcRunSampleStatus.Assigned
                                  && r.WeightProvenance != null && r.WeightProvenance.Source == ValueSource.Manual
                              orderby r.Id
                              select new { r.Id, TestOrderId = s.TestOrderId!.Value, r.ReplicateNo, r.ActualWeightMg, Reason = r.WeightProvenance!.ManualReason })
                .ToListAsync(ct))
            .Select(r => new Manual("HplcSampleReplicate", r.Id, r.TestOrderId, $"replicate {r.ReplicateNo.ToString(CultureInfo.InvariantCulture)} weight",
                Plain(r.ActualWeightMg), "mg", Clean(r.Reason), null, null,
                $"hplcSampleReplicate:{r.Id.ToString(CultureInfo.InvariantCulture)}")));

        // The standard is the run's, shared by every sample assigned to it, so it counts for each order on the run.
        rows.AddRange((await (from a in db.HplcSstAnalytes.AsNoTracking()
                              join st in db.HplcSstRecords.AsNoTracking() on a.HplcSstRecordId equals st.Id
                              join s in db.HplcRunSamples.AsNoTracking() on st.HplcRunId equals s.HplcRunId
                              where s.TestOrderId != null && orderIds.Contains(s.TestOrderId.Value) && s.Status == HplcRunSampleStatus.Assigned
                                  && a.StandardWeightProvenance != null && a.StandardWeightProvenance.Source == ValueSource.Manual
                              orderby a.Id
                              select new { a.Id, TestOrderId = s.TestOrderId!.Value, a.AnalyteName, a.StandardWeightMg, Reason = a.StandardWeightProvenance!.ManualReason })
                .Distinct().ToListAsync(ct))
            .Select(a => new Manual("HplcSstAnalyte", a.Id, a.TestOrderId, $"{a.AnalyteName} standard weight",
                a.StandardWeightMg is decimal sw ? Plain(sw) : string.Empty, "mg", Clean(a.Reason), null, null,
                $"hplcSstAnalyte:{a.Id.ToString(CultureInfo.InvariantCulture)}")));

        rows.AddRange((await db.IcpRunSamples.AsNoTracking()
                .Where(s => orderIds.Contains(s.TestOrderId) && s.Status == IcpRunSampleStatus.Assigned
                    && s.WeightProvenance != null && s.WeightProvenance.Source == ValueSource.Manual)
                .OrderBy(s => s.Id)
                .Select(s => new { s.Id, s.TestOrderId, s.ActualWeightG, Reason = s.WeightProvenance!.ManualReason })
                .ToListAsync(ct))
            .Select(s => new Manual("IcpRunSample", s.Id, s.TestOrderId, "sample weight",
                s.ActualWeightG is decimal aw ? Plain(aw) : string.Empty, "g", Clean(s.Reason), null, null,
                $"icpRunSample:{s.Id.ToString(CultureInfo.InvariantCulture)}")));

        // The snapshots of each active analysis (its conditions and its active parameter results' calculations) are read
        // by the sample summary's own extractor, so the field keys are the ones the reviewer already sees there. The
        // snapshots are jsonb, so they are not filtered as text in SQL: the active analyses of the section's current
        // orders are few, and the extractor decides which entries are manual.
        var analyses = await db.TestAnalyses.AsNoTracking()
            .Where(a => orderIds.Contains(a.TestOrderId) && a.IsActive)
            .OrderBy(a => a.Id)
            .Select(a => new
            {
                a.Id, a.TestOrderId, a.AnalysisType, a.ConditionsJson, a.EnteredByUserId, a.EnteredAt,
                Calculations = a.ParameterResults.Where(p => p.IsActive).OrderBy(p => p.Id).Select(p => p.CalculationJson).ToList()
            })
            .ToListAsync(ct);
        foreach (var a in analyses)
        {
            foreach (var found in ProvenanceSummaryExtractor.ReadEntries(a.ConditionsJson, a.Calculations, a.AnalysisType))
            {
                if (found.Entry.Source != ValueSource.Manual) continue;
                rows.Add(new Manual("TestAnalysis", a.Id, a.TestOrderId, found.Entry.FieldKey, found.Value ?? string.Empty, found.Unit,
                    Clean(found.Entry.ManualReason), a.EnteredByUserId, a.EnteredAt,
                    $"testAnalysis:{a.Id.ToString(CultureInfo.InvariantCulture)}"));
            }
        }

        return rows.DistinctBy(r => (r.Table, r.Id, r.TestOrderId, r.Field, r.Value)).ToList();
    }

    // A stored decimal keeps its column scale (25.5000000000); the value shown is the number without storage zeros, never rounded.
    private static string Plain(decimal value) => value.ToString("0.############################", CultureInfo.InvariantCulture);

    private static string? Clean(string? reason) => string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();

    private async Task<List<Earlier>> LoadEarlierAsync(IReadOnlyList<int> orderIds, CancellationToken ct)
    {
        var rows = new List<Earlier>();

        rows.AddRange((await db.CountTestReadings.AsNoTracking()
                .Where(r => orderIds.Contains(r.TestOrderId) && !r.IsActive)
                .Select(r => new { r.Id, r.TestOrderId, r.ReportedResult, r.EnteredByUserId, r.EnteredAt })
                .ToListAsync(ct))
            .Select(r => new Earlier("CountTestReading", r.Id, r.TestOrderId, r.ReportedResult, r.EnteredByUserId, r.EnteredAt,
                $"countTestReading:{r.Id.ToString(CultureInfo.InvariantCulture)}")));

        var analyses = await db.TestAnalyses.AsNoTracking()
            .Where(a => orderIds.Contains(a.TestOrderId) && !a.IsActive)
            .Select(a => new { a.Id, a.TestOrderId, a.EnteredByUserId, a.EnteredAt })
            .ToListAsync(ct);
        if (analyses.Count > 0)
        {
            var analysisIds = analyses.Select(a => a.Id).ToList();
            var parameters = (await db.ParameterResults.AsNoTracking()
                    .Where(p => analysisIds.Contains(p.TestAnalysisId))
                    .OrderBy(p => p.Id)
                    .Select(p => new { p.TestAnalysisId, p.ParameterName, p.ReportedDisplay, p.Unit })
                    .ToListAsync(ct))
                .ToLookup(p => p.TestAnalysisId);
            rows.AddRange(analyses.Select(a => new Earlier("TestAnalysis", a.Id, a.TestOrderId,
                string.Join("; ", parameters[a.Id].Select(p => $"{p.ParameterName}: {Display(p.ReportedDisplay, p.Unit)}")),
                a.EnteredByUserId, a.EnteredAt, $"testAnalysis:{a.Id.ToString(CultureInfo.InvariantCulture)}")));
        }

        rows.AddRange((await db.ParameterResults.AsNoTracking()
                // Under an inactive analysis the analysis itself is the one entry (it lists its parameters).
                .Where(p => orderIds.Contains(p.TestOrderId) && !p.IsActive && p.TestAnalysis!.IsActive)
                .Select(p => new
                {
                    p.Id, p.TestOrderId, p.ParameterName, p.ReportedDisplay, p.Unit,
                    EnteredByUserId = (int?)p.TestAnalysis!.EnteredByUserId, EnteredAt = (DateTime?)p.TestAnalysis.EnteredAt
                })
                .ToListAsync(ct))
            .Select(p => new Earlier("ParameterResult", p.Id, p.TestOrderId, Display(p.ReportedDisplay, p.Unit), p.EnteredByUserId, p.EnteredAt,
                $"parameterResult:{p.Id.ToString(CultureInfo.InvariantCulture)}", ParameterName: p.ParameterName)));

        // The global filter hides invalidated results from every normal read; this is the one place that wants them.
        rows.AddRange((await db.Results.IgnoreQueryFilters().AsNoTracking()
                .Where(r => orderIds.Contains(r.TestOrderId) && r.InvalidatedAt != null)
                .Select(r => new { r.Id, r.TestOrderId, r.RawValue, r.EnteredByUserId, r.EnteredAt, r.InvalidationReason, r.InvalidatedAt, r.InvalidatedByUserId })
                .ToListAsync(ct))
            .Select(r => new Earlier("Result", r.Id, r.TestOrderId, r.RawValue, r.EnteredByUserId, r.EnteredAt,
                $"result:{r.Id.ToString(CultureInfo.InvariantCulture)}",
                Reason: string.IsNullOrWhiteSpace(r.InvalidationReason) ? null : r.InvalidationReason,
                ReplacedAtUtc: r.InvalidatedAt, ReplacedByUserId: r.InvalidatedByUserId)));

        return rows;
    }

    private async Task<List<Reasoned>> LoadReasonedAsync(IReadOnlyList<int> orderIds, CancellationToken ct)
    {
        var rows = await db.AuditLogs.AsNoTracking()
            // Instrument provenance rows carry a routine reason on every adopted or typed value (lead decision
            // 2026-12-11); a value typed on a connected field is its own kind, from ValueProvenance (lane 24).
            .Where(a => a.TestOrderId != null && orderIds.Contains(a.TestOrderId.Value) && a.Reason != null
                && (a.ActionCode == null || a.ActionCode != InstrumentResultProvenanceHelper.ActionCode))
            .Select(a => new { a.Id, TestOrderId = a.TestOrderId!.Value, a.EntityName, a.EntityId, a.Action, a.UserId, a.Timestamp, a.Reason })
            .ToListAsync(ct);
        // Blank is judged here as well as in SQL: only a reason someone actually wrote counts.
        return rows.Where(a => !string.IsNullOrWhiteSpace(a.Reason))
            .Select(a => new Reasoned(a.Id, a.TestOrderId, a.EntityName, a.EntityId, a.Action, a.UserId, a.Timestamp, a.Reason!.Trim()))
            .ToList();
    }

    private static string Display(string display, string? unit) =>
        string.IsNullOrWhiteSpace(unit) || display.EndsWith(unit, StringComparison.Ordinal) ? display : $"{display} {unit}";
}
