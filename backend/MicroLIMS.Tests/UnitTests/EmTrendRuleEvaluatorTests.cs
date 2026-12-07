using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-EMA-006")]
public sealed class EmTrendRuleEvaluatorTests
{
    private static readonly DateOnly Start = new(2026, 1, 1);

    private static EmTrendRuleVersion Version(EmTrendRuleType type, string json, DateOnly? start = null) =>
        new() { Rule = new EmTrendRule { Type = type }, EffectiveFrom = start ?? Start, ParametersJson = json };

    private static EmTrendPoint Point(int id, int day, bool alert = true, int count = 0) =>
        new(id, Start.AddDays(day), alert ? ResultStatus.AlertLimitExceeded : ResultStatus.WithinLimits, count, []);

    [Fact]
    public void Consecutive_alert_resets_on_non_alert_and_hits_at_threshold()
    {
        var version = Version(EmTrendRuleType.ConsecutiveAlert, """{"n":2}""");
        var readings = new[] { Point(1, 0), Point(2, 1, false), Point(3, 2), Point(4, 3) };
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(version, new(readings[..3])));
        Assert.Equal(new[] { 3, 4 }, Assert.Single(EmTrendRuleEvaluator.Evaluate(version, new(readings))).ResultIds);
    }

    [Theory]
    [InlineData("{\"x\":2,\"windowDays\":3}", 2, true)]
    [InlineData("{\"x\":2,\"windowDays\":3}", 3, false)]
    [InlineData("{\"x\":2,\"windowSamples\":3}", 2, true)]
    [InlineData("{\"x\":2,\"windowSamples\":3}", 3, false)]
    public void Count_window_evicts_at_exclusive_cutoff(string json, int gap, bool hit)
    {
        var readings = Enumerable.Range(0, gap + 1).Select(i => Point(i + 1, i, i == 0 || i == gap)).ToArray();
        var hits = EmTrendRuleEvaluator.Evaluate(Version(EmTrendRuleType.CountInWindow, json), new(readings));
        if (hit) Assert.Equal(new[] { 1, gap + 1 }, Assert.Single(hits).ResultIds);
        else Assert.Empty(hits);
    }

    [Fact]
    public void Recovery_rule_uses_closed_period_strict_threshold_and_positive_readings_only()
    {
        var readings = new[] { Point(1, 0, count: 1), Point(2, 1) };
        var below = Version(EmTrendRuleType.RecoveryRate, """{"maxPercent":49,"period":"Month"}""");
        var equal = Version(EmTrendRuleType.RecoveryRate, """{"maxPercent":50,"period":"Month"}""");
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(below, new(readings, Start.AddDays(30))));
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(equal, new(readings, Start.AddMonths(1))));
        Assert.Equal(new[] { 1 }, Assert.Single(EmTrendRuleEvaluator.Evaluate(below, new(readings, Start.AddMonths(1)))).ResultIds);
    }

    [Fact]
    public void Recovery_rate_respects_quarter_boundary_and_presence_results()
    {
        var march = new DateOnly(2026, 3, 31);
        var april = march.AddDays(1);
        var readings = new[]
        {
            new EmTrendPoint(1, march, ResultStatus.Detected, null, []),
            new EmTrendPoint(2, march, ResultStatus.Absent, null, []),
            new EmTrendPoint(3, march, ResultStatus.NotDetected, null, []),
            new EmTrendPoint(4, april, ResultStatus.Detected, null, [])
        };
        var rule = Version(EmTrendRuleType.RecoveryRate, """{"maxPercent":30,"period":"Quarter"}""");
        var above = Version(EmTrendRuleType.RecoveryRate, """{"maxPercent":34,"period":"Quarter"}""");
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(above, new(readings, april)));
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(rule, new(readings, march)));
        Assert.Equal(new[] { 1 }, Assert.Single(EmTrendRuleEvaluator.Evaluate(rule, new(readings, april))).ResultIds);
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(rule, new(readings, april, Start, march)));
        Assert.Equal(new[] { 1 }, Assert.Single(EmTrendRuleEvaluator.Evaluate(rule, new(readings, april, Start, april))).ResultIds);
    }

    [Fact]
    public void Repeat_rule_counts_readings_once_and_respects_species_genus_and_days()
    {
        var genus = Guid.NewGuid().ToString();
        var first = Point(1, 0) with { Identities = [new(1, genus), new(1, genus)] };
        var second = Point(2, 1) with { Identities = [new(2, genus)] };
        var speciesRule = Version(EmTrendRuleType.RepeatOrganism, """{"k":2,"days":2,"level":"Species"}""");
        var genusRule = Version(EmTrendRuleType.RepeatOrganism, """{"k":2,"days":2,"level":"Genus"}""");
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(genusRule, new([first])));
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(speciesRule, new([first, second])));
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(genusRule, new([first, second with { Date = Start.AddDays(2) }])));
        Assert.Equal(new[] { 1, 2 }, Assert.Single(EmTrendRuleEvaluator.Evaluate(genusRule, new([first, second]))).ResultIds);
    }

    [Fact]
    public void Chart_rule_uses_defaults_and_respects_minimum_point_override()
    {
        var version = Version(EmTrendRuleType.ControlChart, """{"rules":[3],"settings":{"minimumPoints":6}}""");
        var readings = Enumerable.Range(0, 6).Select(i => Point(i + 1, i, count: i)).ToArray();
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(version, new(readings[..5])));
        Assert.Equal(Enumerable.Range(1, 6), Assert.Single(EmTrendRuleEvaluator.Evaluate(version, new(readings))).ResultIds);
        Assert.Empty(EmTrendRuleEvaluator.Evaluate(Version(EmTrendRuleType.ControlChart, """{"rules":[3]}"""), new(readings)));
    }

    [Theory]
    [InlineData(EmTrendRuleType.ConsecutiveAlert, "{\"n\":0}")]
    [InlineData(EmTrendRuleType.CountInWindow, "{\"x\":1}")]
    [InlineData(EmTrendRuleType.CountInWindow, "{\"x\":1,\"windowDays\":1,\"windowSamples\":1}")]
    [InlineData(EmTrendRuleType.CountInWindow, "{\"x\":2,\"windowSamples\":1}")]
    [InlineData(EmTrendRuleType.RecoveryRate, "{\"maxPercent\":-1,\"period\":\"Month\"}")]
    [InlineData(EmTrendRuleType.RepeatOrganism, "{\"k\":1,\"days\":1,\"level\":\"Species\"}")]
    [InlineData(EmTrendRuleType.ControlChart, "{\"rules\":[9]}")]
    [InlineData(EmTrendRuleType.ControlChart, "{\"rules\":[]}")]
    public void Invalid_parameters_are_rejected_with_a_code(EmTrendRuleType type, string json) =>
        Assert.Equal(MessageCodes.EmRuleParametersInvalid,
            Assert.Throws<BusinessRuleException>(() => EmTrendParameters.Parse(type, json)).Code);

    [Fact]
    [Trait("Requirement", "FS-EMA-005")]
    public void Recovery_rate_without_samples_is_no_data()
    {
        Assert.Null(new EmTrendBucket("1", "Room", Start, null, null, 0, 0, 0, 0).RecoveryRatePercent);
        Assert.Equal(0m, new EmTrendBucket("1", "Room", Start, null, null, 1, 0, 0, 0).RecoveryRatePercent);
    }

    [Fact]
    [Trait("Requirement", "FS-EMA-007")]
    public void Adverse_trend_takes_precedence_over_action()
    {
        Assert.Equal(EmMarkerState.AdverseTrend,
            EmStateService.DetermineState([new(ResultStatus.ActionLimitExceeded, 1)], true, true));
    }
}
