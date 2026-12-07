using System.Text.Json;
using System.Text.Json.Serialization;
using MicroLIMS.Application.Services.Spc;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public enum EmTrendPeriod { Month, Quarter, Season }
public enum EmIdentityLevel { Species, Genus }
public sealed record EmTrendIdentity(int? OrganismId, string? Genus);
public sealed record EmTrendPoint(int ResultId, DateOnly Date, ResultStatus? Status, decimal? Count,
    IReadOnlyList<EmTrendIdentity> Identities)
{
    public bool Alert => Status is ResultStatus.AlertLimitExceeded or ResultStatus.ActionLimitExceeded or ResultStatus.OutOfSpecification;
    public bool Growth => Count is decimal count ? count > 0 : Status == ResultStatus.Detected;
}
public sealed record TrendHit(IReadOnlyList<int> ResultIds, string Description);
public sealed record EmTrendSeries(IReadOnlyList<EmTrendPoint> Points, DateOnly? ClosedBefore = null,
    DateOnly? EffectiveFrom = null, DateOnly? EffectiveUntil = null);
public sealed record EmControlChartOverrides(LimitMethod? Method, double? AlertK, double? ActionK,
    double? AlertPercentile, double? ActionPercentile, int? MovingRangeLength, LimitRounding? Rounding,
    int? MinimumPoints, bool? ExcludeOutOfSpec);
public sealed record EmTrendParameters(int? N, int? X, int? WindowSamples, int? WindowDays, decimal? MaxPercent,
    EmTrendPeriod? Period, int? K, int? Days, EmIdentityLevel? Level, int[]? Rules, EmControlChartOverrides? Settings)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    public static EmTrendParameters Parse(EmTrendRuleType type, string json)
    {
        EmTrendParameters? p;
        try { p = JsonSerializer.Deserialize<EmTrendParameters>(json, JsonOptions); }
        catch (JsonException) { throw Invalid(); }
        if (p is null || !(type switch
        {
            EmTrendRuleType.ConsecutiveAlert => p.N is >= 1,
            EmTrendRuleType.CountInWindow => p.X is >= 1 &&
                (p.WindowSamples >= p.X && p.WindowDays is null || p.WindowSamples is null && p.WindowDays is >= 1),
            EmTrendRuleType.RecoveryRate => p.MaxPercent is > 0 and <= 100 && p.Period is EmTrendPeriod.Month or EmTrendPeriod.Quarter,
            EmTrendRuleType.RepeatOrganism => p.K is >= 2 && p.Days is >= 1 && p.Level is EmIdentityLevel.Species or EmIdentityLevel.Genus,
            EmTrendRuleType.ControlChart => p.Rules is { Length: > 0 } && p.Rules.All(ControlChartCalculator.RuleDescriptions.ContainsKey),
            _ => false
        }))
            throw Invalid();

        if (type == EmTrendRuleType.ControlChart)
        {
            var settings = p.ChartSettings();
            if (!Enum.IsDefined(settings.Method) || !Enum.IsDefined(settings.Rounding) || settings.MinimumPoints < 1 ||
                settings.AlertK <= 0 || settings.ActionK <= 0 || settings.AlertPercentile <= 0 || settings.ActionPercentile <= 0)
                throw Invalid();
            ControlChartCalculator.Validate(settings);
        }
        return p;
    }

    public ControlChartSettings ChartSettings()
    {
        var defaults = new ControlChartSettings();
        return defaults with
        {
            Method = Settings?.Method ?? defaults.Method,
            AlertK = Settings?.AlertK ?? defaults.AlertK,
            ActionK = Settings?.ActionK ?? defaults.ActionK,
            AlertPercentile = Settings?.AlertPercentile ?? defaults.AlertPercentile,
            ActionPercentile = Settings?.ActionPercentile ?? defaults.ActionPercentile,
            MovingRangeLength = Settings?.MovingRangeLength ?? defaults.MovingRangeLength,
            Rounding = Settings?.Rounding ?? defaults.Rounding,
            MinimumPoints = Settings?.MinimumPoints ?? defaults.MinimumPoints,
            ExcludeOutOfSpec = Settings?.ExcludeOutOfSpec ?? defaults.ExcludeOutOfSpec,
            Rules = Rules
        };
    }

    private static BusinessRuleException Invalid() =>
        new(MessageCodes.EmRuleParametersInvalid, "Provide valid parameters for the selected trend rule.");
}

public static class EmTrendRuleEvaluator
{
    public static IReadOnlyList<TrendHit> Evaluate(EmTrendRuleVersion version, EmTrendSeries series)
    {
        var type = version.Rule.Type;
        var p = EmTrendParameters.Parse(type, version.ParametersJson);
        var points = series.Points.Where(r => r.Date >= version.EffectiveFrom && (series.EffectiveUntil == null || r.Date < series.EffectiveUntil)).OrderBy(r => r.Date).ToArray();
        return type switch
        {
            EmTrendRuleType.ConsecutiveAlert => Windows(points, p.N.GetValueOrDefault(), p.N.GetValueOrDefault(), null),
            EmTrendRuleType.CountInWindow => Windows(points, p.X.GetValueOrDefault(), p.WindowSamples, p.WindowDays),
            EmTrendRuleType.RecoveryRate => Recovery(points, p, series, series.EffectiveFrom ?? version.EffectiveFrom),
            EmTrendRuleType.RepeatOrganism => Repeat(points, p),
            EmTrendRuleType.ControlChart => Chart(points, p.ChartSettings()),
            _ => []
        };
    }

    private static TrendHit[] Windows(EmTrendPoint[] points, int threshold, int? samples, int? days)
    {
        var hits = new List<TrendHit>();
        var alerts = new Queue<int>();
        for (var i = 0; i < points.Length; i++)
        {
            if (!points[i].Alert) continue;
            while (alerts.TryPeek(out var first) &&
                (i - first >= samples || points[i].Date.DayNumber - points[first].Date.DayNumber >= days))
                alerts.Dequeue();
            alerts.Enqueue(i);
            if (alerts.Count >= threshold)
                hits.Add(new(alerts.Select(index => points[index].ResultId).ToArray(), "Alert-level readings within the configured window."));
        }
        return hits.ToArray();
    }

    internal static DateOnly PeriodStart(DateOnly date, EmTrendPeriod period) =>
        new(date.Year, period == EmTrendPeriod.Quarter ? (date.Month - 1) / 3 * 3 + 1 : date.Month, 1);

    private static TrendHit[] Recovery(EmTrendPoint[] points, EmTrendParameters p, EmTrendSeries series, DateOnly effectiveFrom) =>
        points.GroupBy(r => PeriodStart(r.Date, p.Period.GetValueOrDefault()))
            .Where(g => effectiveFrom <= g.Key && series.ClosedBefore != null &&
                g.Key < PeriodStart(series.ClosedBefore.Value, p.Period.GetValueOrDefault()) &&
                (series.EffectiveUntil == null || series.EffectiveUntil >= g.Key.AddMonths(p.Period == EmTrendPeriod.Quarter ? 3 : 1)))
            .Select(g => new { Total = g.Count(), Growth = g.Where(r => r.Growth).Select(r => r.ResultId).ToArray() })
            .Where(g => g.Growth.Length * 100m > p.MaxPercent * g.Total)
            .Select(g => new TrendHit(g.Growth, "Growth recovery exceeded the configured maximum.")).ToArray();

    private static TrendHit[] Repeat(EmTrendPoint[] points, EmTrendParameters p)
    {
        var hits = new List<TrendHit>();
        var groups = points.SelectMany(point => point.Identities
            .Select(identity => p.Level == EmIdentityLevel.Species ? identity.OrganismId?.ToString(System.Globalization.CultureInfo.InvariantCulture) : identity.Genus)
            .Where(key => !string.IsNullOrWhiteSpace(key)).Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(key => (Key: key, Point: point))).GroupBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase);

        foreach (var group in groups)
        {
            var window = new Queue<EmTrendPoint>();
            foreach (var (_, point) in group)
            {
                while (window.TryPeek(out var first) && point.Date.DayNumber - first.Date.DayNumber >= p.Days)
                    window.Dequeue();
                window.Enqueue(point);
                if (window.Count >= p.K)
                    hits.Add(new(window.Select(r => r.ResultId).ToArray(), "An identity repeated within the configured window."));
            }
        }
        return hits.ToArray();
    }

    private static TrendHit[] Chart(EmTrendPoint[] points, ControlChartSettings settings)
    {
        var numeric = points.Where(r => r.Count.HasValue).ToArray();
        var values = numeric.Select(r => (double)r.Count.GetValueOrDefault()).ToArray();
        var baseline = numeric.Select(r => !settings.ExcludeOutOfSpec || r.Status != ResultStatus.OutOfSpecification).ToArray();
        var chart = ControlChartCalculator.Compute(values, settings, inCalculation: baseline);
        if (chart.BelowMinimumPoints) return [];
        int[] spans = [0, 1, 9, 6, 14, 3, 5, 15, 8];
        return chart.RuleViolations.SelectMany((rules, index) => rules.Select(rule =>
            new TrendHit(numeric.Skip(index + 1 - spans[rule]).Take(spans[rule]).Select(r => r.ResultId).ToArray(),
                ControlChartCalculator.RuleDescriptions[rule]))).ToArray();
    }
}
