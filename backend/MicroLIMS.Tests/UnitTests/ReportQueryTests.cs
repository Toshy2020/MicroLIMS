using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportQueryTests
{
    private sealed record Row(int Id, string? Text, decimal? Number, DateOnly Date, DateTime Time,
        DayOfWeek Kind, bool Flag, string Unit, string Test, DateTime? NullableTime = null);

    private sealed class Dataset : IReportDataset<Row>
    {
        public string Key => "test";
        public string StableSortKey => "id";
        public string TestFieldKey => "test";
        public IReadOnlyList<FieldDef> Fields { get; } =
        [
            new("id", "ID", ReportFieldType.Number),
            new("text", "Text", ReportFieldType.Text),
            new("number", "Number", ReportFieldType.Number, true, "unit"),
            new("date", "Date", ReportFieldType.Date),
            new("time", "Time", ReportFieldType.DateTime),
            new("kind", "Kind", ReportFieldType.Enum),
            new("flag", "Flag", ReportFieldType.Bool),
            new("unit", "Unit", ReportFieldType.Text),
            new("test", "Test", ReportFieldType.Text),
            new("nullableTime", "Nullable time", ReportFieldType.DateTime)
        ];

        public IQueryable<Row> Query(ReportPrincipal principal, bool includeHistory) => new[]
        {
            new Row(1, "Alpha", 2, new DateOnly(2026, 12, 7), At(7, 21), DayOfWeek.Monday, true, "u", "t"),
            new Row(2, "beta", null, new DateOnly(2026, 12, 8), At(7, 22), DayOfWeek.Tuesday, false, "u", "t"),
            new Row(3, "", 6, new DateOnly(2026, 12, 8), At(8, 10), DayOfWeek.Wednesday, false, "u", "t")
        }.AsQueryable();
    }

    private sealed class Clock(TimeZoneInfo? zone = null) : ILabClock
    {
        public DateTimeOffset UtcNow => new(At(8, 9));
        public DateTime ToLabLocal(DateTime utcDateTime) => TimeZoneInfo.ConvertTimeFromUtc(utcDateTime, LabTimeZone);
        public DateOnly LabToday => new(2026, 12, 8);
        public TimeZoneInfo LabTimeZone { get; } = zone ?? TimeZoneInfo.CreateCustomTimeZone("Test lab", TimeSpan.FromHours(2), "Test lab", "Test lab");
    }

    private static DateTime At(int day, int hour, int minute = 0, int second = 0) =>
        new(2026, 12, day, hour, minute, second, DateTimeKind.Utc);
    private static ReportSpec Spec => new() { Dataset = "test", Columns = ["id"] };

    [Theory]
    [InlineData("missing", MessageCodes.Reports.UnknownField)]
    [InlineData("operator", MessageCodes.Reports.InvalidOperator)]
    [InlineData("levels", MessageCodes.Reports.GroupLimit)]
    [InlineData("sum", MessageCodes.Reports.NotSummable)]
    [InlineData("chart", MessageCodes.Reports.InvalidChart)]
    [InlineData("chartNonGroupedX", MessageCodes.Reports.InvalidChart)]
    [InlineData("chartTextAggregate", MessageCodes.Reports.InvalidChart)]
    [InlineData("units", MessageCodes.Reports.MixedUnits)]
    [InlineData("unitsMax", MessageCodes.Reports.MixedUnits)]
    [InlineData("values", MessageCodes.Reports.InvalidValues)]
    [InlineData("emptyIn", MessageCodes.Reports.InvalidValues)]
    [InlineData("tooManyIn", MessageCodes.Reports.InvalidValues)]
    [InlineData("relZero", MessageCodes.Reports.InvalidValues)]
    [InlineData("relNegative", MessageCodes.Reports.InvalidValues)]
    [InlineData("relHuge", MessageCodes.Reports.InvalidValues)]
    [InlineData("tooManyColumns", MessageCodes.Reports.InvalidShape)]
    [InlineData("tooManyFilters", MessageCodes.Reports.InvalidShape)]
    [InlineData("tooManyAggregates", MessageCodes.Reports.InvalidShape)]
    [InlineData("tooManySorts", MessageCodes.Reports.InvalidShape)]
    [Trait("Requirement", "FS-RPT-013")]
    public void Invalid_specs_have_coded_refusals(string scenario, string code)
    {
        var spec = scenario switch
        {
            "missing" => Spec with { Columns = ["unknown"] },
            "operator" => Spec with { Filters = [new("flag", ReportOperator.Contains, ["true"])] },
            "levels" => Spec with { GroupBy = ["test", "unit", "text"] },
            "sum" => Spec with { GroupBy = ["test"], Aggregates = [new("id", ReportFunction.Sum)] },
            "chart" => Spec with { GroupBy = ["text"], Chart = new(ReportChartType.Bar, "text", "id") },
            "chartNonGroupedX" => Spec with
            {
                GroupBy = ["test"], Aggregates = [new("text", ReportFunction.Count)],
                Chart = new(ReportChartType.Bar, "unit", "Count:text")
            },
            "chartTextAggregate" => Spec with
            {
                GroupBy = ["test"], Aggregates = [new("text", ReportFunction.Min)],
                Chart = new(ReportChartType.Bar, "test", "Min:text")
            },
            "units" => Spec with { GroupBy = ["unit"], Aggregates = [new("number", ReportFunction.Min)] },
            "unitsMax" => Spec with { GroupBy = ["unit"], Aggregates = [new("number", ReportFunction.Max)] },
            "emptyIn" => Spec with { Filters = [new("text", ReportOperator.In, [])] },
            "tooManyIn" => Spec with { Filters = [new("text", ReportOperator.In, Enumerable.Range(1, 1001).Select(i => i.ToString()).ToArray())] },
            "relZero" => Spec with { Filters = [new("time", ReportOperator.RelativeDays, ["0"])] },
            "relNegative" => Spec with { Filters = [new("time", ReportOperator.RelativeDays, ["-1"])] },
            "relHuge" => Spec with { Filters = [new("time", ReportOperator.RelativeDays, ["3661"])] },
            "tooManyColumns" => Spec with { Columns = Enumerable.Range(1, 51).Select(_ => "id").ToArray() },
            "tooManyFilters" => Spec with { Filters = Enumerable.Range(1, 51).Select(_ => new ReportFilter("id", ReportOperator.Eq, ["1"])).ToArray() },
            "tooManyAggregates" => Spec with
            {
                GroupBy = ["test"],
                Aggregates = Enumerable.Range(1, 11).Select(_ => new ReportAggregate("id", ReportFunction.Count)).ToArray()
            },
            "tooManySorts" => Spec with { Sort = Enumerable.Range(1, 6).Select(_ => new ReportSort("id")).ToArray() },
            _ => Spec with { Filters = [new("number", ReportOperator.Between, ["2"])] }
        };
        Assert.Equal(code, Assert.Throws<BusinessRuleException>(() => ReportSpecValidator.Validate(spec, new Dataset())).Code);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Validator_accepts_count_and_sum_charts_and_max_allowed_limits()
    {
        var dataset = new Dataset();
        var countChart = new ReportSpec
        {
            Dataset = "test",
            GroupBy = ["test"],
            Aggregates = [new("text", ReportFunction.Count)],
            Chart = new(ReportChartType.Bar, "test", "Count:text")
        };
        var sumChart = new ReportSpec
        {
            Dataset = "test",
            GroupBy = ["test", "unit"],
            Aggregates = [new("number", ReportFunction.Sum)],
            Chart = new(ReportChartType.Line, "test", "Sum:number")
        };
        var boundarySpec = Spec with
        {
            Filters = [
                new("time", ReportOperator.RelativeDays, ["3660"]),
                new("text", ReportOperator.In, Enumerable.Range(1, 1000).Select(i => i.ToString()).ToArray())
            ]
        };
        ReportSpecValidator.Validate(countChart, dataset);
        ReportSpecValidator.Validate(sumChart, dataset);
        ReportSpecValidator.Validate(boundarySpec, dataset);
    }

    public static TheoryData<string, ReportOperator, string[], int[]> Operators => new()
    {
        { "text", ReportOperator.Eq, ["Alpha"], [1] },
        { "text", ReportOperator.Neq, ["Alpha"], [2, 3] },
        { "text", ReportOperator.In, ["Alpha", "beta"], [1, 2] },
        { "text", ReportOperator.Contains, ["ALP"], [1] },
        { "text", ReportOperator.IsEmpty, [], [3] },
        { "number", ReportOperator.Eq, ["2"], [1] },
        { "number", ReportOperator.Neq, ["2"], [2, 3] },
        { "number", ReportOperator.In, ["2", "6"], [1, 3] },
        { "number", ReportOperator.Gt, ["2"], [3] },
        { "number", ReportOperator.Gte, ["6"], [3] },
        { "number", ReportOperator.Lt, ["6"], [1] },
        { "number", ReportOperator.Lte, ["2"], [1] },
        { "number", ReportOperator.Between, ["2", "6"], [1, 3] },
        { "number", ReportOperator.IsEmpty, [], [2] },
        { "kind", ReportOperator.Eq, ["Tuesday"], [2] },
        { "kind", ReportOperator.Neq, ["Tuesday"], [1, 3] },
        { "kind", ReportOperator.In, ["Monday", "Wednesday"], [1, 3] },
        { "kind", ReportOperator.IsEmpty, [], [] },
        { "flag", ReportOperator.Eq, ["true"], [1] },
        { "flag", ReportOperator.Neq, ["true"], [2, 3] },
        { "flag", ReportOperator.In, ["false"], [2, 3] },
        { "flag", ReportOperator.IsEmpty, [], [] },
        { "date", ReportOperator.Eq, ["2026-12-08"], [2, 3] },
        { "date", ReportOperator.Neq, ["2026-12-08"], [1] },
        { "date", ReportOperator.In, ["2026-12-08"], [2, 3] },
        { "date", ReportOperator.Gt, ["2026-12-07"], [2, 3] },
        { "date", ReportOperator.Gte, ["2026-12-08"], [2, 3] },
        { "date", ReportOperator.Lt, ["2026-12-08"], [1] },
        { "date", ReportOperator.Lte, ["2026-12-07"], [1] },
        { "date", ReportOperator.Between, ["2026-12-07", "2026-12-08"], [1, 2, 3] },
        { "date", ReportOperator.RelativeDays, ["1"], [2, 3] },
        { "date", ReportOperator.IsEmpty, [], [] },
        { "time", ReportOperator.Eq, ["2026-12-07T22:00Z"], [2] },
        { "time", ReportOperator.Neq, ["2026-12-07T22:00Z"], [1, 3] },
        { "time", ReportOperator.In, ["2026-12-07T22:00Z"], [2] },
        { "time", ReportOperator.Gt, ["2026-12-07T22:00Z"], [3] },
        { "time", ReportOperator.Gte, ["2026-12-07T22:00Z"], [2, 3] },
        { "time", ReportOperator.Lt, ["2026-12-07T22:00Z"], [1] },
        { "time", ReportOperator.Lte, ["2026-12-07T22:00Z"], [1, 2] },
        { "time", ReportOperator.Between, ["2026-12-07T22:00Z", "2026-12-08T09:00Z"], [2] },
        { "time", ReportOperator.IsEmpty, [], [] }
    };

    [Theory]
    [MemberData(nameof(Operators))]
    [Trait("Requirement", "FS-RPT-013")]
    public void Operators_compile_and_select_matching_rows(string field, ReportOperator op, string[] values, int[] ids) =>
        Assert.Equal(ids, Run(Spec with { Filters = [new(field, op, values)] }).Select(r => Assert.IsType<int>(r[0])));

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Relative_dates_use_lab_clock() =>
        Assert.Equal(2, Assert.IsType<int>(Assert.Single(Run(Spec with { Filters = [new("time", ReportOperator.RelativeDays, ["1"])] }))[0]));

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Date_only_filters_on_datetime_use_lab_local_day_boundaries()
    {
        var dataset = new Dataset();
        var rows = new[]
        {
            new Row(1, "A", 1, new DateOnly(2026, 12, 7), At(7, 21, 59, 59), DayOfWeek.Monday, true, "u", "t", At(7, 21, 59, 59)), // 23:59:59 Dec 7 lab
            new Row(2, "B", 1, new DateOnly(2026, 12, 8), At(7, 22, 0, 0), DayOfWeek.Tuesday, false, "u", "t", At(7, 22, 0, 0)), // 00:00:00 Dec 8 lab
            new Row(3, "C", 1, new DateOnly(2026, 12, 8), At(8, 21, 59, 59), DayOfWeek.Tuesday, false, "u", "t", At(8, 21, 59, 59)), // 23:59:59 Dec 8 lab
            new Row(4, "D", 1, new DateOnly(2026, 12, 9), At(8, 22, 0, 0), DayOfWeek.Wednesday, false, "u", "t", null) // 00:00:00 Dec 9 lab; null nullableTime
        }.AsQueryable();

        int[] Filter(string field, ReportOperator op, params string[] values) =>
            new ReportQueryCompiler(dataset)
                .Compile(rows, Spec with { Filters = [new(field, op, values)] }, new Clock())
                .Query.Select(r => (int)r[0]!).ToArray();

        Assert.Equal([2, 3], Filter("time", ReportOperator.Eq, "2026-12-08"));
        Assert.Equal([1, 4], Filter("time", ReportOperator.Neq, "2026-12-08"));
        Assert.Equal([4], Filter("time", ReportOperator.Gt, "2026-12-08"));
        Assert.Equal([2, 3, 4], Filter("time", ReportOperator.Gt, "2026-12-07"));
        Assert.Equal([2, 3, 4], Filter("time", ReportOperator.Gte, "2026-12-08"));
        Assert.Equal([1], Filter("time", ReportOperator.Lt, "2026-12-08"));
        Assert.Equal([1, 2, 3], Filter("time", ReportOperator.Lte, "2026-12-08"));
        Assert.Equal([2, 3], Filter("time", ReportOperator.Between, "2026-12-08", "2026-12-08"));

        Assert.Equal([2, 3], Filter("nullableTime", ReportOperator.Eq, "2026-12-08"));
        Assert.Equal([1, 4], Filter("nullableTime", ReportOperator.Neq, "2026-12-08"));
        Assert.Equal([], Filter("nullableTime", ReportOperator.Gt, "2026-12-08"));
        Assert.Equal([2, 3], Filter("nullableTime", ReportOperator.Gte, "2026-12-08"));
        Assert.Equal([1], Filter("nullableTime", ReportOperator.Lt, "2026-12-08"));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Date_only_filters_on_datetime_handle_dst_transition_days()
    {
        // Base UTC-5 with +1h DST from 2026-03-08 02:00 (23-hour day) to 2026-11-01 02:00 (25-hour day).
        var dstZone = TimeZoneInfo.CreateCustomTimeZone(
            "Test-DST",
            TimeSpan.FromHours(-5),
            "Test DST",
            "Test DST",
            "Test DST Daylight",
            [
                TimeZoneInfo.AdjustmentRule.CreateAdjustmentRule(
                    new DateTime(2026, 1, 1),
                    new DateTime(2026, 12, 31),
                    TimeSpan.FromHours(1),
                    TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 2, 0, 0), 3, 8),
                    TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 2, 0, 0), 11, 1))
            ]);
        var midnightGapZone = TimeZoneInfo.CreateCustomTimeZone(
            "Test-Midnight-Gap",
            TimeSpan.FromHours(2),
            "Test Midnight Gap",
            "Test Midnight Gap",
            "Test Midnight Gap Daylight",
            [
                TimeZoneInfo.AdjustmentRule.CreateAdjustmentRule(
                    new DateTime(2026, 1, 1),
                    new DateTime(2026, 12, 31),
                    TimeSpan.FromHours(1),
                    TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 0, 0, 0), 3, 27),
                    TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 0, 0, 0), 10, 30))
            ]);

        var dataset = new Dataset();
        int[] Filter(TimeZoneInfo zone, Row[] data, ReportOperator op, params string[] values) =>
            new ReportQueryCompiler(dataset)
                .Compile(data.AsQueryable(), Spec with { Filters = [new("time", op, values)] }, new Clock(zone))
                .Query.Select(r => (int)r[0]!).ToArray();

        Row Make(int id, DateTime utc) => new(id, "A", 1, new DateOnly(2026, 3, 8), utc, DayOfWeek.Sunday, false, "u", "t");

        // Spring-forward 23h day: [2026-03-08 05:00Z, 2026-03-09 04:00Z)
        var springRows = new[]
        {
            Make(1, new DateTime(2026, 3, 8, 4, 59, 59, DateTimeKind.Utc)),
            Make(2, new DateTime(2026, 3, 8, 5, 0, 0, DateTimeKind.Utc)),
            Make(3, new DateTime(2026, 3, 9, 3, 59, 59, DateTimeKind.Utc)),
            Make(4, new DateTime(2026, 3, 9, 4, 0, 0, DateTimeKind.Utc)),
        };
        Assert.Equal([2, 3], Filter(dstZone, springRows, ReportOperator.Eq, "2026-03-08"));
        Assert.Equal([1, 4], Filter(dstZone, springRows, ReportOperator.Neq, "2026-03-08"));
        Assert.Equal([4], Filter(dstZone, springRows, ReportOperator.Gt, "2026-03-08"));
        Assert.Equal([2, 3, 4], Filter(dstZone, springRows, ReportOperator.Gte, "2026-03-08"));
        Assert.Equal([1], Filter(dstZone, springRows, ReportOperator.Lt, "2026-03-08"));

        // Fall-back 25h day: [2026-11-01 04:00Z, 2026-11-02 05:00Z)
        var fallRows = new[]
        {
            Make(1, new DateTime(2026, 11, 1, 3, 59, 59, DateTimeKind.Utc)),
            Make(2, new DateTime(2026, 11, 1, 4, 0, 0, DateTimeKind.Utc)),
            Make(3, new DateTime(2026, 11, 2, 4, 59, 59, DateTimeKind.Utc)),
            Make(4, new DateTime(2026, 11, 2, 5, 0, 0, DateTimeKind.Utc)),
        };
        Assert.Equal([2, 3], Filter(dstZone, fallRows, ReportOperator.Eq, "2026-11-01"));
        Assert.Equal([1, 4], Filter(dstZone, fallRows, ReportOperator.Neq, "2026-11-01"));
        Assert.Equal([4], Filter(dstZone, fallRows, ReportOperator.Gt, "2026-11-01"));
        Assert.Equal([2, 3, 4], Filter(dstZone, fallRows, ReportOperator.Gte, "2026-11-01"));
        Assert.Equal([1], Filter(dstZone, fallRows, ReportOperator.Lt, "2026-11-01"));

        // Midnight gap day (00:00 -> 01:00 on 2026-03-27 in UTC+2 -> UTC+3): [2026-03-26 22:00Z, 2026-03-27 21:00Z)
        var gapRows = new[]
        {
            Make(1, new DateTime(2026, 3, 26, 21, 59, 59, DateTimeKind.Utc)),
            Make(2, new DateTime(2026, 3, 26, 22, 0, 0, DateTimeKind.Utc)),
            Make(3, new DateTime(2026, 3, 27, 20, 59, 59, DateTimeKind.Utc)),
            Make(4, new DateTime(2026, 3, 27, 21, 0, 0, DateTimeKind.Utc)),
        };
        Assert.Equal([2, 3], Filter(midnightGapZone, gapRows, ReportOperator.Eq, "2026-03-27"));
        Assert.Equal([1, 4], Filter(midnightGapZone, gapRows, ReportOperator.Neq, "2026-03-27"));
        Assert.Equal([4], Filter(midnightGapZone, gapRows, ReportOperator.Gt, "2026-03-27"));
        Assert.Equal([2, 3, 4], Filter(midnightGapZone, gapRows, ReportOperator.Gte, "2026-03-27"));
        Assert.Equal([1], Filter(midnightGapZone, gapRows, ReportOperator.Lt, "2026-03-27"));
    }

    [Theory]
    [InlineData(ReportOperator.Eq)]
    [InlineData(ReportOperator.Neq)]
    [InlineData(ReportOperator.Gt)]
    [InlineData(ReportOperator.Gte)]
    [InlineData(ReportOperator.Lt)]
    [InlineData(ReportOperator.Lte)]
    [Trait("Requirement", "FS-RPT-013")]
    public void Unconvertible_date_only_midnight_returns_coded_invalid_values_refusal(ReportOperator op)
    {
        var dataset = new Dataset();
        var clock = new Clock();
        var spec = Spec with { Filters = [new("time", op, ["0001-01-01"])] };
        var validatorEx = Assert.Throws<BusinessRuleException>(() => ReportSpecValidator.Validate(spec, dataset, clock.LabTimeZone));
        Assert.Equal(MessageCodes.Reports.InvalidValues, validatorEx.Code);

        var compilerEx = Assert.Throws<BusinessRuleException>(() =>
            new ReportQueryCompiler(dataset).Compile(dataset.Query(new(1, null), false), spec, clock));
        Assert.Equal(MessageCodes.Reports.InvalidValues, compilerEx.Code);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Contains_ignores_null_text_rows()
    {
        var dataset = new Dataset();
        var rows = new[]
        {
            new Row(1, null, 1, new DateOnly(2026, 12, 8), At(8, 0), DayOfWeek.Tuesday, false, "u", "t"),
            new Row(2, "Target sample", 1, new DateOnly(2026, 12, 8), At(8, 0), DayOfWeek.Tuesday, false, "u", "t")
        }.AsQueryable();
        var result = new ReportQueryCompiler(dataset)
            .Compile(rows, Spec with { Filters = [new("text", ReportOperator.Contains, ["target"])] }, new Clock())
            .Query.ToArray();
        Assert.Equal(2, Assert.IsType<int>(Assert.Single(result)[0]));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-013")]
    public void Two_groups_compile_all_aggregates()
    {
        var spec = Spec with
        {
            GroupBy = ["test", "unit"],
            Aggregates = Enum.GetValues<ReportFunction>().Select(fn => new ReportAggregate("number", fn)).ToArray(),
            Sort = [new("Avg:number", true)]
        };
        Assert.Equal(new object?[] { "t", "u", 3, 8m, 4m, 2m, 6m }, Assert.Single(Run(spec)));
    }

    private static object?[][] Run(ReportSpec spec)
    {
        var dataset = new Dataset();
        return new ReportQueryCompiler(dataset).Compile(dataset.Query(new(1, null), false), spec, new Clock()).Query.ToArray();
    }
}
