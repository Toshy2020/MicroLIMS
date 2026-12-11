using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Results and history group: results that are not plainly within limits, and every return to the analyst.
//
// The statuses are read from the same rows, with the same filters, as OosOpeningRule.LoadOrderOutcomesAsync, and
// the same TestOrderConformance.Outcomes decides which rows count for which kind of test, so this list and the OOS
// gate cannot disagree about a test. Each row keeps its ID: it is carried through Outcomes in the spec-limit slot
// (which Outcomes passes through and the verdict never reads) as "Table:Id".
// Superseded orders contribute only their return history.
internal sealed class ResultsHistorySource(IMicroLimsDbContext db) : IReviewExceptionSource
{
    private const string Location = nameof(Domain.Entities.SampleLocation);
    private const string Parameter = nameof(Domain.Entities.ParameterResult);
    private const string Reading = nameof(Domain.Entities.CountTestReading);
    private const string Step = nameof(Domain.Entities.WorkflowStepResult);
    private const string Observation = nameof(Domain.Entities.PathogenObservation);
    private const string ResultTable = nameof(Domain.Entities.Result);

    private sealed record Limits(string? Alert, string? Action, string? Spec);

    private sealed record Outcome(ResultStatus? Status, string? Value, string? Unit, string? Token);

    private sealed record Link(int TestOrderId, int? SampleLocationId, int InvestigationId, string Number);

    public async Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var result = new List<ReviewException>();
        result.AddRange(await StatusExceptionsAsync(context, ct));
        result.AddRange(await ReturnExceptionsAsync(context, ct));
        result.AddRange(await OverrideExceptionsAsync(context, ct));
        result.AddRange(await PhotoExceptionsAsync(context, ct));
        return result;
    }

    private async Task<List<ReviewException>> StatusExceptionsAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        var found = new List<ReviewException>();
        if (orderIds.Count == 0) return found;

        var locations = await db.SampleLocations.AsNoTracking().Where(l => orderIds.Contains(l.TestOrderId))
            .OrderBy(l => l.Id)
            .Select(l => new { l.Id, l.TestOrderId, l.Status, l.ReportedResult, l.Unit, l.CFUResult, l.CalculatedResult, l.AlertLimit, l.ActionLimit, l.SpecLimit })
            .ToListAsync(ct);
        var parameters = await db.TestAnalyses.AsNoTracking().Where(a => orderIds.Contains(a.TestOrderId) && a.IsActive)
            .SelectMany(a => a.ParameterResults.Where(p => p.IsActive)
                .Select(p => new { a.TestOrderId, AnalysisId = a.Id, p.Id, p.ComparisonStatus, p.ReportedDisplay, p.ReportedValue, p.Unit, p.SpecLimit }))
            .ToListAsync(ct);
        var readings = await db.CountTestReadings.AsNoTracking().Where(r => orderIds.Contains(r.TestOrderId) && r.IsActive)
            .Select(r => new { r.Id, r.TestOrderId, r.Status, r.ReportedResult, r.CalculatedResult, r.AlertLimit, r.ActionLimit, r.SpecLimit })
            .ToListAsync(ct);
        var biochemical = await db.WorkflowStepResults.AsNoTracking()
            .Where(r => orderIds.Contains(r.TestOrderId) && r.BiochemicalResultText != null && r.BiochemicalOrganismDetected != null)
            .Select(r => new { r.Id, r.TestOrderId, r.BiochemicalOrganismDetected })
            .ToListAsync(ct);
        var observations = await db.PathogenObservations.AsNoTracking().Where(p => orderIds.Contains(p.TestOrderId))
            .OrderBy(p => p.Id)
            .Select(p => new { p.Id, p.TestOrderId, p.Observation })
            .ToListAsync(ct);
        var results = await db.Results.AsNoTracking().Where(r => orderIds.Contains(r.TestOrderId))
            .Select(r => new { r.Id, r.TestOrderId, r.InterpretedValue, r.RawValue })
            .ToListAsync(ct);
        var links = await (from r in db.OosInvestigationResults.AsNoTracking()
                           join i in db.OosInvestigations.AsNoTracking() on r.InvestigationId equals i.Id
                           where orderIds.Contains(r.TestOrderId) && !r.IsInvalidated
                           select new Link(r.TestOrderId, r.SampleLocationId, i.Id, i.Number))
            .ToListAsync(ct);

        foreach (var order in context.CurrentOrders)
        {
            var limits = new Dictionary<string, Limits>();
            var orderLocations = locations.Where(l => l.TestOrderId == order.Id).ToList();
            var orderParameters = parameters.Where(p => p.TestOrderId == order.Id).OrderBy(p => p.AnalysisId).ThenBy(p => p.Id).ToList();
            // The rule's "latest active reading": highest ID.
            var reading = readings.Where(r => r.TestOrderId == order.Id).OrderByDescending(r => r.Id).FirstOrDefault();
            var step = biochemical.Where(r => r.TestOrderId == order.Id).OrderByDescending(r => r.Id).FirstOrDefault();
            var orderObservations = observations.Where(p => p.TestOrderId == order.Id).ToList();
            var lastResult = results.Where(r => r.TestOrderId == order.Id).OrderByDescending(r => r.Id).FirstOrDefault();

            string Token(string table, int id) => $"{table}:{id.ToString(CultureInfo.InvariantCulture)}";

            var summary = new TestOrderSummaryDetailDto
            {
                Locations = orderLocations.Select(l =>
                {
                    limits[Token(Location, l.Id)] = new Limits(l.AlertLimit, l.ActionLimit, l.SpecLimit);
                    return new SampleLocationDetailDto
                    {
                        Status = l.Status, ReportedResult = l.ReportedResult, Unit = l.Unit,
                        CFUResult = l.CFUResult, CalculatedResult = l.CalculatedResult, SpecLimit = Token(Location, l.Id)
                    };
                }).ToList(),
                Analysis = orderParameters.Count == 0 ? null : new AnalysisDetailDto
                {
                    ParameterResults = orderParameters.Select(p =>
                    {
                        limits[Token(Parameter, p.Id)] = new Limits(null, null, p.SpecLimit);
                        return new ParameterResultDetailDto
                        {
                            ComparisonStatus = p.ComparisonStatus, ReportedDisplay = p.ReportedDisplay,
                            ReportedValue = p.ReportedValue, Unit = p.Unit, SpecLimit = Token(Parameter, p.Id)
                        };
                    }).ToList()
                },
                CountTestReadings = reading is null ? new() : new()
                {
                    new CountTestReadingDetailDto
                    {
                        Status = reading.Status, ReportedResult = reading.ReportedResult, CalculatedResult = reading.CalculatedResult,
                        SpecLimit = Token(Reading, reading.Id)
                    }
                },
                BiochemicalResults = step is null ? new() : new() { new BiochemicalResultDetailDto { OrganismDetected = step.BiochemicalOrganismDetected } },
                PathogenObservations = orderObservations.Select(p => new PathogenObservationDetailDto { Observation = p.Observation.ToString() }).ToList(),
                Results = lastResult is null ? new() : new() { new ResultDetailDto { InterpretedValue = lastResult.InterpretedValue, RawValue = lastResult.RawValue } }
            };
            if (reading is not null)
                limits[Token(Reading, reading.Id)] = new Limits(reading.AlertLimit, reading.ActionLimit, reading.SpecLimit);

            var interpretation = lastResult?.InterpretedValue;
            var outcomes = TestOrderConformance.Outcomes(summary,
                (status, value, unit, token) => new Outcome(status, value, unit, token),
                (conformance, value) => new Outcome(QualitativeStatus(conformance, value, interpretation), value, null, null));

            foreach (var outcome in outcomes)
            {
                if (KindOf(outcome.Status) is not { } kind) continue;

                // A status-carrying row has its own token; the single qualitative call has none and
                // comes from the biochemical result, else the pathogen observations, else the result.
                var token = outcome.Token ?? (step is not null ? Token(Step, step.Id)
                    : orderObservations.Count > 0
                        ? Token(Observation, (orderObservations.FirstOrDefault(p => p.Observation == GrowthObservation.GrowthConforming) ?? orderObservations[0]).Id)
                        : lastResult is not null ? Token(ResultTable, lastResult.Id) : null);
                if (token is null) continue;

                found.Add(Build(context, order.Id, kind, outcome, token, limits.GetValueOrDefault(token), links));
            }
        }

        return found;
    }

    private static ReviewException Build(
        ReviewExceptionContext context, int orderId, ReviewExceptionKind kind, Outcome outcome, string token, Limits? limits, List<Link> links)
    {
        var split = token.Split(':');
        var table = split[0];
        var rowId = int.Parse(split[1], CultureInfo.InvariantCulture);
        var status = outcome.Status!.Value;

        // The investigation that took this very reading (its own location when it has one), the newest if several.
        var link = links.Where(l => l.TestOrderId == orderId &&
                (table == Location ? l.SampleLocationId == rowId : l.SampleLocationId is null))
            .OrderByDescending(l => l.InvestigationId).FirstOrDefault();

        var details = new Dictionary<string, string>
        {
            ["table"] = table,
            ["rowId"] = ReviewExceptionKey.Fact(rowId),
            ["status"] = status.ToString(),
            ["level"] = status.ToString()
        };
        if (!string.IsNullOrWhiteSpace(outcome.Value)) details["value"] = outcome.Value.Trim();
        if (!string.IsNullOrWhiteSpace(outcome.Unit)) details["unit"] = outcome.Unit.Trim();
        if (!string.IsNullOrWhiteSpace(limits?.Alert)) details["alertLimit"] = limits.Alert;
        if (!string.IsNullOrWhiteSpace(limits?.Action)) details["actionLimit"] = limits.Action;
        if (!string.IsNullOrWhiteSpace(limits?.Spec)) details["specLimit"] = limits.Spec;
        if (link is not null) details["oosInvestigation"] = link.Number;

        var shown = string.IsNullOrWhiteSpace(outcome.Value) ? "no value recorded" : $"{outcome.Value.Trim()}{(string.IsNullOrWhiteSpace(outcome.Unit) ? "" : " " + outcome.Unit.Trim())}";
        var summary = kind switch
        {
            ReviewExceptionKind.AlertLimitExceeded => $"Result {shown} is over the alert limit.",
            ReviewExceptionKind.ActionLimitExceeded => $"Result {shown} is over the action limit.",
            ReviewExceptionKind.OutOfSpecification => $"Result {shown} is out of specification.",
            ReviewExceptionKind.Detected => $"Result {shown} is a detection (the test fails).",
            _ => $"Result {shown} was accepted with no specification configured."
        };
        if (link is not null) summary += $" Out-of-specification investigation {link.Number}.";

        return new ReviewException(
            ReviewExceptionKey.For(kind, orderId, [table, ReviewExceptionKey.Fact(rowId), status.ToString()]),
            ReviewExceptionGroup.ResultsHistory, kind, orderId, context.TestCodeOf(orderId),
            summary, details,
            link is not null ? $"oosInvestigation:{link.InvestigationId.ToString(CultureInfo.InvariantCulture)}"
                : $"{char.ToLowerInvariant(table[0])}{table[1..]}:{rowId.ToString(CultureInfo.InvariantCulture)}");
    }

    private async Task<List<ReviewException>> ReturnExceptionsAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.AllOrderIds;
        if (orderIds.Count == 0) return new List<ReviewException>();

        var events = await db.TestReturnEvents.AsNoTracking().Where(e => orderIds.Contains(e.TestOrderId))
            .Select(e => new { e.Id, e.TestOrderId, e.ReviewerUserId, e.AssignedAnalystId, e.Reason, e.ReturnedAt })
            .ToListAsync(ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db,
            events.SelectMany(e => new int?[] { e.ReviewerUserId, e.AssignedAnalystId }), ct);

        return events.Select(e =>
        {
            var reviewer = ReviewExceptionLookups.NameOf(names, e.ReviewerUserId);
            var analyst = e.AssignedAnalystId is int ? ReviewExceptionLookups.NameOf(names, e.AssignedAnalystId) : null;
            var reason = string.IsNullOrWhiteSpace(e.Reason) ? null : e.Reason.Trim();
            var details = new Dictionary<string, string>
            {
                ["eventId"] = ReviewExceptionKey.Fact(e.Id),
                ["reviewer"] = reviewer,
                ["timeUtc"] = ReviewExceptionKey.Iso(e.ReturnedAt)
            };
            if (analyst is not null) details["analyst"] = analyst;
            if (reason is not null) details["reason"] = reason;
            return new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.ReturnedToAnalyst, e.TestOrderId, [ReviewExceptionKey.Fact(e.Id)]),
                ReviewExceptionGroup.ResultsHistory, ReviewExceptionKind.ReturnedToAnalyst,
                e.TestOrderId, context.TestCodeOf(e.TestOrderId),
                $"Returned to the analyst by {reviewer} at {ReviewExceptionKey.Iso(e.ReturnedAt)}." + (reason is null ? string.Empty : $" Reason: {reason}"),
                details, $"testReturnEvent:{e.Id.ToString(CultureInfo.InvariantCulture)}");
        }).ToList();
    }

    // One per competency override on a current order, whatever its end: completing a review ends the override,
    // and this list is computed before that.
    private async Task<List<ReviewException>> OverrideExceptionsAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return new List<ReviewException>();

        var overrides = await db.CompetencyOverrides.AsNoTracking().Where(o => orderIds.Contains(o.TestOrderId))
            .Select(o => new { o.Id, o.TestOrderId, o.AnalystUserId, o.Reason, o.GrantedByUserId, o.GrantedAtUtc, o.EndedAtUtc, o.EndReason })
            .ToListAsync(ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db,
            overrides.SelectMany(o => new int?[] { o.AnalystUserId, o.GrantedByUserId }), ct);

        return overrides.Select(o =>
        {
            var analyst = ReviewExceptionLookups.NameOf(names, o.AnalystUserId);
            var grantedBy = ReviewExceptionLookups.NameOf(names, o.GrantedByUserId);
            var details = new Dictionary<string, string>
            {
                ["overrideId"] = ReviewExceptionKey.Fact(o.Id),
                ["analyst"] = analyst,
                ["reason"] = o.Reason,
                ["grantedBy"] = grantedBy,
                ["grantedAtUtc"] = ReviewExceptionKey.Iso(o.GrantedAtUtc)
            };
            if (o.EndReason is { } end) details["endReason"] = end.ToString();
            if (o.EndedAtUtc is DateTime endedAt) details["endedAtUtc"] = ReviewExceptionKey.Iso(endedAt);
            return new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.CompetencyOverrideUsed, o.TestOrderId, [ReviewExceptionKey.Fact(o.Id)]),
                ReviewExceptionGroup.ResultsHistory, ReviewExceptionKind.CompetencyOverrideUsed,
                o.TestOrderId, context.TestCodeOf(o.TestOrderId),
                $"{analyst} worked on this test under a competency override granted by {grantedBy} at {ReviewExceptionKey.Iso(o.GrantedAtUtc)}. Reason: {o.Reason}",
                details, $"competencyOverride:{o.Id.ToString(CultureInfo.InvariantCulture)}");
        }).ToList();
    }

    // One per photo added after its record was locked, with the reason given then. The viewer opens it by its ID.
    private async Task<List<ReviewException>> PhotoExceptionsAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return new List<ReviewException>();

        var photos = await db.EvidencePhotos.AsNoTracking()
            .Where(p => p.AddedLater && p.TestOrderId != null && orderIds.Contains(p.TestOrderId.Value))
            .Select(p => new { p.Id, TestOrderId = p.TestOrderId!.Value, p.AddedLaterReason, p.UploadedByUserId, p.UploadedAtUtc, p.VoidedAtUtc })
            .ToListAsync(ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db, photos.Select(p => (int?)p.UploadedByUserId), ct);

        return photos.Select(p =>
        {
            var who = ReviewExceptionLookups.NameOf(names, p.UploadedByUserId);
            var reason = string.IsNullOrWhiteSpace(p.AddedLaterReason) ? null : p.AddedLaterReason.Trim();
            var details = new Dictionary<string, string>
            {
                ["photoId"] = ReviewExceptionKey.Fact(p.Id),
                ["addedBy"] = who,
                ["addedAtUtc"] = ReviewExceptionKey.Iso(p.UploadedAtUtc)
            };
            if (reason is not null) details["reason"] = reason;
            if (p.VoidedAtUtc is DateTime voided) details["voidedAtUtc"] = ReviewExceptionKey.Iso(voided);
            return new ReviewException(
                ReviewExceptionKey.For(ReviewExceptionKind.PhotoAddedLater, p.TestOrderId, [ReviewExceptionKey.Fact(p.Id)]),
                ReviewExceptionGroup.ResultsHistory, ReviewExceptionKind.PhotoAddedLater,
                p.TestOrderId, context.TestCodeOf(p.TestOrderId),
                $"A photo was added later by {who} at {ReviewExceptionKey.Iso(p.UploadedAtUtc)}." + (reason is null ? string.Empty : $" Reason: {reason}"),
                details, $"evidencePhoto:{p.Id.ToString(CultureInfo.InvariantCulture)}");
        }).ToList();
    }

    private static ReviewExceptionKind? KindOf(ResultStatus? status) => status switch
    {
        ResultStatus.AlertLimitExceeded => ReviewExceptionKind.AlertLimitExceeded,
        ResultStatus.ActionLimitExceeded => ReviewExceptionKind.ActionLimitExceeded,
        ResultStatus.OutOfSpecification => ReviewExceptionKind.OutOfSpecification,
        ResultStatus.Detected => ReviewExceptionKind.Detected,
        ResultStatus.LimitsNotConfigured => ReviewExceptionKind.NoSpecification,
        _ => null
    };

    // A copy of OosOpeningRule.QualitativeStatus (private there, and the rule is not changed by this lane); the
    // parity test Results_source_agrees_with_oos_opening_rule fails if the two drift.
    private static ResultStatus? QualitativeStatus(ResultConformance outcome, string? value, string? interpretation)
    {
        if (outcome == ResultConformance.DoesNotConform)
            return ResultStatus.Detected;

        return value is not null && value == interpretation &&
            (value.Equals(nameof(ResultStatus.OutOfSpecification), StringComparison.OrdinalIgnoreCase) ||
             value.EndsWith($" ({nameof(ResultStatus.OutOfSpecification)})", StringComparison.Ordinal))
            ? ResultStatus.OutOfSpecification
            : null;
    }
}
