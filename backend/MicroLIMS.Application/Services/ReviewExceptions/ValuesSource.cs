using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Instruments;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Values group: entries that were replaced, and audit entries that carry a reason.
internal sealed class ValuesSource(IMicroLimsDbContext db) : IReviewExceptionSource
{
    private sealed record Earlier(
        string Table, int Id, int TestOrderId, string Value, int? UserId, DateTime? AtUtc, string EvidenceRef,
        string? ParameterName = null, string? Reason = null, DateTime? ReplacedAtUtc = null, int? ReplacedByUserId = null);

    private sealed record Reasoned(int Id, int TestOrderId, string EntityName, string EntityId, string Action, int? UserId, DateTime Timestamp, string Reason);

    public async Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return Array.Empty<ReviewException>();

        var earlier = await LoadEarlierAsync(orderIds, ct);
        var reasoned = await LoadReasonedAsync(orderIds, ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db,
            earlier.SelectMany(e => new[] { e.UserId, e.ReplacedByUserId }).Concat(reasoned.Select(r => r.UserId)), ct);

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

        return result;
    }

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
