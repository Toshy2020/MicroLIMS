using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Reports;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportSpecSanitizerTests
{
    private sealed record Row(int Id, string? Text, decimal? Number, string Unit, string Test);

    private sealed class Dataset(bool includeUnit = true, bool includeText = true) : IReportDataset<Row>
    {
        public string Key => "test";
        public string StableSortKey => "id";
        public string TestFieldKey => "test";
        public IReadOnlyList<FieldDef> Fields { get; } = BuildFields(includeUnit, includeText);

        private static IReadOnlyList<FieldDef> BuildFields(bool includeUnit, bool includeText)
        {
            var list = new List<FieldDef>
            {
                new("id", "ID", ReportFieldType.Number),
                new("number", "Number", ReportFieldType.Number, true, "unit"),
                new("test", "Test", ReportFieldType.Text)
            };
            if (includeText) list.Add(new("text", "Text", ReportFieldType.Text));
            if (includeUnit) list.Add(new("unit", "Unit", ReportFieldType.Text));
            return list;
        }

        public IQueryable<Row> Query(ReportPrincipal principal, bool includeHistory) => new[]
        {
            new Row(1, "Alpha", 2m, "u", "t"),
            new Row(2, "Beta", 4m, "u", "t")
        }.AsQueryable();
    }

    private sealed class FixedClock : ILabClock
    {
        public DateTimeOffset UtcNow => new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
        public DateTime ToLabLocal(DateTime utcDateTime) => utcDateTime;
        public DateOnly LabToday => new(2026, 12, 8);
        public TimeZoneInfo LabTimeZone => TimeZoneInfo.Utc;
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public void Removed_fields_are_stripped_from_all_spec_parts_and_reported()
    {
        IReportDataset dataset = new Dataset(includeUnit: true, includeText: false);
        var spec = new ReportSpec
        {
            Dataset = "test",
            Columns = ["id", "legacyCol"],
            Filters =
            [
                new("text", ReportOperator.Eq, ["Alpha"]),
                new("legacyFilter", ReportOperator.Contains, ["x"]),
                new("id", ReportOperator.Gte, ["1"])
            ],
            GroupBy = ["test", "legacyGroup"],
            Aggregates =
            [
                new("id", ReportFunction.Count),
                new("legacyAgg", ReportFunction.Sum)
            ],
            Sort =
            [
                new("legacySort"),
                new("Sum:legacyAgg", true),
                new("Count:id")
            ],
            Chart = new(ReportChartType.Bar, "legacyGroup", "Sum:legacyAgg")
        };

        var sanitized = ReportSpecSanitizer.StripRemovedFields(spec, dataset);

        Assert.Equal(["legacyCol", "text", "legacyFilter", "legacyGroup", "legacyAgg", "legacySort"], sanitized.RemovedFields);
        Assert.Equal(["id"], sanitized.Spec.Columns);
        Assert.Single(sanitized.Spec.Filters);
        Assert.Equal("id", sanitized.Spec.Filters[0].Field);
        Assert.Equal(["test"], sanitized.Spec.GroupBy);
        var agg = Assert.Single(sanitized.Spec.Aggregates);
        Assert.Equal("Count:id", agg.Key);
        var sort = Assert.Single(sanitized.Spec.Sort);
        Assert.Equal("Count:id", sort.Field);
        Assert.Null(sanitized.Spec.Chart);

        ReportSpecValidator.Validate(sanitized.Spec, dataset);
        var rows = dataset.Compile(new ReportPrincipal(1, null), sanitized.Spec, new FixedClock()).Query.ToList();
        Assert.Single(rows);
        Assert.Equal(2, rows[0][1]);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public void Removed_grouping_field_clears_aggregates_and_chart_and_falls_back_to_default_column()
    {
        IReportDataset dataset = new Dataset(includeUnit: true, includeText: false);
        var spec = new ReportSpec
        {
            Dataset = "test",
            Columns = [],
            GroupBy = ["text"],
            Aggregates = [new("id", ReportFunction.Count)],
            Sort = [new("Count:id", true)],
            Chart = new(ReportChartType.Bar, "text", "Count:id")
        };

        var sanitized = ReportSpecSanitizer.StripRemovedFields(spec, dataset);

        Assert.Equal(["text"], sanitized.RemovedFields);
        Assert.Empty(sanitized.Spec.GroupBy);
        Assert.Empty(sanitized.Spec.Aggregates);
        Assert.Empty(sanitized.Spec.Sort);
        Assert.Null(sanitized.Spec.Chart);
        Assert.Equal(["id"], sanitized.Spec.Columns);

        ReportSpecValidator.Validate(sanitized.Spec, dataset);
        var rows = dataset.Compile(new ReportPrincipal(1, null), sanitized.Spec, new FixedClock()).Query.ToList();
        Assert.Equal(2, rows.Count);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public void Removed_unit_field_drops_dependent_aggregate_without_throwing_mixed_units()
    {
        var dataset = new Dataset(includeUnit: false, includeText: true);
        var spec = new ReportSpec
        {
            Dataset = "test",
            GroupBy = ["test", "unit"],
            Aggregates =
            [
                new("number", ReportFunction.Sum),
                new("id", ReportFunction.Count)
            ],
            Sort = [new("Sum:number", true)],
            Chart = new(ReportChartType.Bar, "test", "Sum:number")
        };

        var sanitized = ReportSpecSanitizer.StripRemovedFields(spec, dataset);

        Assert.Equal(["unit"], sanitized.RemovedFields);
        Assert.Equal(["test"], sanitized.Spec.GroupBy);
        var agg = Assert.Single(sanitized.Spec.Aggregates);
        Assert.Equal("Count:id", agg.Key);
        Assert.Empty(sanitized.Spec.Sort);
        Assert.Null(sanitized.Spec.Chart);

        ReportSpecValidator.Validate(sanitized.Spec, dataset);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public void Valid_spec_with_all_known_fields_returns_empty_removed_fields()
    {
        var dataset = new Dataset();
        var spec = new ReportSpec
        {
            Dataset = "test",
            Columns = ["id", "text"],
            Filters = [new("text", ReportOperator.Eq, ["Alpha"])],
            Sort = [new("id")]
        };

        var sanitized = ReportSpecSanitizer.StripRemovedFields(spec, dataset);

        Assert.Empty(sanitized.RemovedFields);
        Assert.Equal(spec.Columns, sanitized.Spec.Columns);
        Assert.Equal(spec.Filters, sanitized.Spec.Filters);
        Assert.Equal(spec.Sort, sanitized.Spec.Sort);
    }
}
