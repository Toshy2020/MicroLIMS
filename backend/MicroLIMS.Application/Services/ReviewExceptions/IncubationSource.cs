using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// Incubation group: completed incubations read outside their configured window, minimum-duration overrides,
// and incubations whose window cannot be determined. It reads only recorded times (start, completion), never "now".
//
// Stage 1 window: the step medium of the lot used (IncubationWindowResolver.ForIncubation, step found by
// IncubationStepMatch.StepFor). Stage 2 and later: the step's TestWorkflowStepIncubationStage with the same
// StageNumber, the row the stage 2 start (IncubationStepRecorder) and the transfer gate read.
internal sealed class IncubationSource(IMicroLimsDbContext db) : IReviewExceptionSource
{
    private sealed record Row(
        int Id, int TestOrderId, string StepName, int StageNumber, int? MediaId,
        DateTime StartedAt, DateTime? IncubationStartUtc, DateTime CompletedAt,
        int? OverriddenByUserId, DateTime? OverriddenAt, bool NoPlateRead);

    private sealed record Window(int MinHours, int MaxHours)
    {
        public DateTime MinReadyAt(DateTime startUtc) => startUtc.AddHours(MinHours);
        public DateTime EndAt(DateTime startUtc) => startUtc.AddHours(MaxHours);
        public string Text => $"{MinHours.ToString(CultureInfo.InvariantCulture)}-{MaxHours.ToString(CultureInfo.InvariantCulture)} hours";
    }

    public async Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct)
    {
        var orderIds = context.CurrentOrderIds;
        if (orderIds.Count == 0) return Array.Empty<ReviewException>();

        var rows = await db.Incubations.AsNoTracking()
            .Where(i => i.TestOrderId != null && orderIds.Contains(i.TestOrderId.Value) && i.CompletedAt != null)
            .OrderBy(i => i.Id)
            .Select(i => new Row(i.Id, i.TestOrderId!.Value, i.StepName, i.StageNumber, i.MediaId,
                i.StartedAt, i.IncubationStartUtc, i.CompletedAt!.Value, i.MinimumDurationOverriddenByUserId, i.MinimumDurationOverriddenAt,
                // A session confirmatory start (it saved its locations) that closed without any plate read for its order
                // and locations: its close time is not a reading time, so it is not judged against the medium window.
                i.CoveredLocations.Any() && !db.ConfirmatoryPlateObservations.Any(p =>
                    p.LocationPathogenObservation!.TestOrderId == i.TestOrderId
                    && i.CoveredLocations.Any(l => l.SampleLocationId == p.LocationPathogenObservation.SampleLocationId))))
            .ToListAsync(ct);
        if (rows.Count == 0) return Array.Empty<ReviewException>();

        var steps = await context.GetStepsAsync(ct);
        var lotIds = rows.Where(r => r.StageNumber == 1 && r.MediaId != null).Select(r => r.MediaId!.Value).Distinct().ToList();
        var lots = lotIds.Count == 0
            ? new Dictionary<int, (int MaterialId, int? MediaProductId)>()
            : await db.Media.AsNoTracking().Where(m => lotIds.Contains(m.Id))
                .Select(m => new { m.Id, m.MaterialId, m.Material!.MediaProductId })
                .ToDictionaryAsync(m => m.Id, m => (m.MaterialId, m.MediaProductId), ct);
        var names = await ReviewExceptionLookups.UserNamesAsync(db, rows.Select(r => r.OverriddenByUserId), ct);

        var result = new List<ReviewException>();
        foreach (var row in rows)
        {
            var code = context.TestCodeOf(row.TestOrderId);
            var evidence = $"incubation:{ReviewExceptionKey.Fact(row.Id)}";
            var start = row.IncubationStartUtc ?? row.StartedAt;

            if (!row.NoPlateRead)
            {
                var (window, missing) = Resolve(row, steps.TryGetValue(code, out var list) ? list : null, lots);
                if (window is null)
                    result.Add(CouldNotBeChecked(row, code, evidence, missing!));
                else if (OutsideWindow(row, window, start, code, evidence) is { } outside)
                    result.Add(outside);
            }

            if (row.OverriddenByUserId is int userId)
                result.Add(Overridden(row, userId, code, evidence, names));
        }
        return result;
    }

    // The window of a completed incubation, or what was missing to find it.
    private static (Window? Window, string? Missing) Resolve(
        Row row, IReadOnlyList<TestWorkflowStep>? stepList, IReadOnlyDictionary<int, (int MaterialId, int? MediaProductId)> lots)
    {
        var probe = new Incubation { Id = row.Id, StepName = row.StepName, MediaId = row.MediaId, StageNumber = row.StageNumber };
        var step = IncubationStepMatch.StepFor(stepList, probe);
        if (step is null) return (null, $"no workflow step named \"{row.StepName}\" on the test");

        if (row.StageNumber >= 2)
        {
            var stage = step.IncubationStages.FirstOrDefault(s => s.StageNumber == row.StageNumber);
            return stage is null
                ? (null, $"step \"{row.StepName}\" has no stage {row.StageNumber.ToString(CultureInfo.InvariantCulture)} window")
                : (new Window(stage.IncubationMinHours, stage.IncubationMaxHours), null);
        }

        if (row.MediaId is null) return (null, "no medium lot recorded on the incubation");
        var medium = IncubationWindowResolver.MediumForIncubation(step, probe, lots);
        if (medium is null) return (null, "the medium lot is unknown or matches none of the step's media");
        var resolved = IncubationWindowResolver.TryGet(medium);
        return resolved is null
            ? (null, "the incubation window of the medium is not configured")
            : (new Window(resolved.MinHours, resolved.MaxHours), null);
    }

    private static ReviewException? OutsideWindow(Row row, Window window, DateTime start, string code, string evidence)
    {
        string direction;
        TimeSpan difference;
        if (row.CompletedAt < window.MinReadyAt(start))
        {
            direction = "early";
            difference = window.MinReadyAt(start) - row.CompletedAt;
        }
        else if (row.CompletedAt > window.EndAt(start))
        {
            direction = "late";
            difference = row.CompletedAt - window.EndAt(start);
        }
        else return null;

        // Whole minutes, rounded up so that any real difference shows as at least one minute.
        var minutes = (long)Math.Ceiling(difference.TotalMinutes);
        var details = new Dictionary<string, string>
        {
            ["step"] = row.StepName,
            ["stage"] = ReviewExceptionKey.Fact(row.StageNumber),
            ["window"] = window.Text,
            ["startUtc"] = ReviewExceptionKey.Iso(start),
            ["readAtUtc"] = ReviewExceptionKey.Iso(row.CompletedAt),
            ["direction"] = direction,
            ["differenceMinutes"] = minutes.ToString(CultureInfo.InvariantCulture)
        };
        return new ReviewException(
            ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, row.TestOrderId,
                [ReviewExceptionKey.Fact(row.Id), ReviewExceptionKey.Iso(row.CompletedAt)]),
            ReviewExceptionGroup.Incubation, ReviewExceptionKind.ReadOutsideWindow, row.TestOrderId, code,
            $"Incubation of step \"{row.StepName}\" was read {minutes.ToString(CultureInfo.InvariantCulture)} minutes {direction} " +
            $"(window {window.Text}, started {ReviewExceptionKey.Iso(start)}, read {ReviewExceptionKey.Iso(row.CompletedAt)}).",
            details, evidence);
    }

    private static ReviewException Overridden(
        Row row, int userId, string code, string evidence, IReadOnlyDictionary<int, string> names)
    {
        var who = ReviewExceptionLookups.NameOf(names, userId);
        var details = new Dictionary<string, string>
        {
            ["step"] = row.StepName,
            ["stage"] = ReviewExceptionKey.Fact(row.StageNumber),
            ["overriddenBy"] = who,
            ["overriddenByUserId"] = ReviewExceptionKey.Fact(userId)
        };
        if (row.OverriddenAt is DateTime at) details["overriddenAtUtc"] = ReviewExceptionKey.Iso(at);
        var when = row.OverriddenAt is DateTime a ? $" at {ReviewExceptionKey.Iso(a)}" : string.Empty;
        return new ReviewException(
            ReviewExceptionKey.For(ReviewExceptionKind.MinimumDurationOverridden, row.TestOrderId, [ReviewExceptionKey.Fact(row.Id)]),
            ReviewExceptionGroup.Incubation, ReviewExceptionKind.MinimumDurationOverridden, row.TestOrderId, code,
            $"The minimum incubation duration of step \"{row.StepName}\" was overridden by {who}{when}.",
            details, evidence);
    }

    private static ReviewException CouldNotBeChecked(Row row, string code, string evidence, string missing) =>
        new(ReviewExceptionKey.For(ReviewExceptionKind.CouldNotBeChecked, row.TestOrderId, [ReviewExceptionKey.Fact(row.Id), "window"]),
            ReviewExceptionGroup.Incubation, ReviewExceptionKind.CouldNotBeChecked, row.TestOrderId, code,
            $"The incubation window of step \"{row.StepName}\" could not be checked: {missing}.",
            new Dictionary<string, string>
            {
                ["step"] = row.StepName,
                ["stage"] = ReviewExceptionKey.Fact(row.StageNumber),
                ["missing"] = missing
            },
            evidence);
}
