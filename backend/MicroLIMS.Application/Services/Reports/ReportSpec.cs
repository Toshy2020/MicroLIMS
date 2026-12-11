namespace MicroLIMS.Application.Services.Reports;

public enum ReportFieldType { Text, Number, Date, DateTime, Enum, Bool }
public enum ReportOperator { Eq, Neq, In, Contains, Gt, Gte, Lt, Lte, Between, IsEmpty, RelativeDays }
public enum ReportFunction { Count, Sum, Avg, Min, Max }
public enum ReportChartType { Bar, Line, Pie }

public sealed record FieldDef(string Key, string Label, ReportFieldType Type, bool Summable = false, string? UnitKey = null);
public sealed record ReportFilter(string Field, ReportOperator Op, string[] Values);
public sealed record ReportAggregate(string Field, ReportFunction Fn)
{
    internal string Key => $"{Fn}:{Field}";
}
public sealed record ReportSort(string Field, bool Descending = false);
public sealed record ReportChart(ReportChartType Type, string X, string Y);

public sealed record ReportSpec
{
    public string Dataset { get; init; } = "";
    public string[] Columns { get; init; } = [];
    public ReportFilter[] Filters { get; init; } = [];
    public string[] GroupBy { get; init; } = [];
    public ReportAggregate[] Aggregates { get; init; } = [];
    public ReportSort[] Sort { get; init; } = [];
    public bool IncludeHistory { get; init; }
    public ReportChart? Chart { get; init; }
}

public sealed record ReportPrincipal(int UserId, IReadOnlyList<int>? ReadableSectionIds);
public sealed record ReportDatasetInfo(string Key, IReadOnlyList<FieldDef> Fields);
public sealed record ReportRunResult(
    ReportSpec Spec, IReadOnlyList<FieldDef> Columns, IReadOnlyList<object?[]> Rows, string TimeZoneId);

public sealed class ReportOptions
{
    public const int DefaultMaxExportRows = 50_000;
    public const int DefaultSnapshotRetentionDays = 90;

    public int MaxExportRows { get; set; } = DefaultMaxExportRows;
    public int SnapshotRetentionDays { get; set; } = DefaultSnapshotRetentionDays;
}
