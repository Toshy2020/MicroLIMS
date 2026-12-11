using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.API.BackgroundServices;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportSnapshotUnitTests
{
    private static readonly TimeZoneInfo CairoPlus2 = TimeZoneInfo.CreateCustomTimeZone(
        "CairoPlus2", TimeSpan.FromHours(2), "Cairo+2", "Cairo+2");

    private sealed class FixedSnapshotClock(DateTimeOffset utcNow) : ILabClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
        public DateTime ToLabLocal(DateTime utcDateTime) => TimeZoneInfo.ConvertTimeFromUtc(utcDateTime, LabTimeZone);
        public DateOnly LabToday => DateOnly.FromDateTime(ToLabLocal(UtcNow.UtcDateTime));
        public TimeZoneInfo LabTimeZone => CairoPlus2;
    }

    private static MicroLimsDbContext UnusedDb() =>
        new(new DbContextOptionsBuilder<MicroLimsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    [Fact]
    [Trait("Requirement", "FS-RPT-026")]
    public void BuildUngroupedSpec_includes_sectionId_grouping_aggregates_and_history_fields()
    {
        using var db = UnusedDb();
        var dataset = new ResultsDataset(db);
        var spec = new ReportSpec
        {
            Dataset = "results",
            GroupBy = ["testCode", "unit"],
            Aggregates = [new("numericValue", ReportFunction.Avg), new("id", ReportFunction.Count)],
            Sort = [new("Avg:numericValue", Descending: true)],
            IncludeHistory = true,
            Chart = new(ReportChartType.Bar, "testCode", "Avg:numericValue")
        };

        var ungrouped = ReportSnapshotPayload.BuildUngroupedSpec(spec, dataset);

        Assert.Empty(ungrouped.GroupBy);
        Assert.Empty(ungrouped.Aggregates);
        Assert.Null(ungrouped.Chart);
        Assert.True(ungrouped.IncludeHistory);
        Assert.Contains("sectionId", ungrouped.Columns);
        Assert.Contains("testCode", ungrouped.Columns);
        Assert.Contains("unit", ungrouped.Columns);
        Assert.Contains("numericValue", ungrouped.Columns);
        Assert.Contains("id", ungrouped.Columns);
        Assert.Contains("historyState", ungrouped.Columns);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-027")]
    public void Ungrouped_snapshot_filters_by_reader_sections_and_strips_internal_sectionId()
    {
        using var db = UnusedDb();
        var dataset = new ResultsDataset(db);
        var clock = new FixedSnapshotClock(new DateTimeOffset(2026, 12, 9, 8, 0, 0, TimeSpan.Zero));
        var userSpec = new ReportSpec
        {
            Dataset = "results",
            Columns = ["referenceNumber", "reportedValue"],
            Filters = [new("resultEnteredAt", ReportOperator.RelativeDays, ["1"])],
            Sort = [new("referenceNumber")]
        };

        var ungrouped = ReportSnapshotPayload.BuildUngroupedSpec(userSpec, dataset);
        var sourceRows = new[]
        {
            new ResultsReportRow
            {
                Id = 1, ReferenceNumber = "S-001", ReportedValue = "10", SectionId = 101,
                ResultEnteredAt = new DateTime(2026, 12, 9, 7, 0, 0, DateTimeKind.Utc)
            },
            new ResultsReportRow
            {
                Id = 2, ReferenceNumber = "S-002", ReportedValue = "20", SectionId = 102,
                ResultEnteredAt = new DateTime(2026, 12, 9, 7, 5, 0, DateTimeKind.Utc)
            }
        }.AsQueryable();

        var compiled = new ReportQueryCompiler(dataset).Compile(sourceRows, ungrouped, clock);
        var (compressed, sha) = ReportSnapshotPayload.Compress(compiled.Columns, compiled.Query.ToArray());
        Assert.Equal(64, sha.Length);

        var decoded = ReportSnapshotPayload.Decompress(compressed);

        // Advance the clock by 60 days so RelativeDays=1 would exclude everything if re-applied on read.
        var laterClock = new FixedSnapshotClock(clock.UtcNow.AddDays(60));
        var (readerCols, readerRows) = ReportSnapshotPayload.ProjectForReader(
            dataset, userSpec, decoded, [101], laterClock);

        Assert.Equal(["referenceNumber", "reportedValue"], readerCols.Select(c => c.Key));
        var single = Assert.Single(readerRows);
        Assert.Equal("S-001", single[0]);
        Assert.Equal("10", single[1]);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-027")]
    public void Grouped_snapshot_filters_rows_by_reader_access_before_reaggregating()
    {
        using var db = UnusedDb();
        var dataset = new ResultsDataset(db);
        var clock = new FixedSnapshotClock(new DateTimeOffset(2026, 12, 9, 8, 0, 0, TimeSpan.Zero));
        var groupedSpec = new ReportSpec
        {
            Dataset = "results",
            GroupBy = ["testCode", "unit"],
            Aggregates = [new("numericValue", ReportFunction.Sum), new("id", ReportFunction.Count)],
            Sort = [new("testCode")]
        };

        var ungrouped = ReportSnapshotPayload.BuildUngroupedSpec(groupedSpec, dataset);
        var sourceRows = new[]
        {
            new ResultsReportRow { Id = 1, TestCode = "PH", Unit = "pH", NumericValue = 7.0m, SectionId = 10 },
            new ResultsReportRow { Id = 2, TestCode = "PH", Unit = "pH", NumericValue = 5.0m, SectionId = 20 },
            new ResultsReportRow { Id = 3, TestCode = "COND", Unit = "uS", NumericValue = 1.5m, SectionId = 20 }
        }.AsQueryable();

        var compiled = new ReportQueryCompiler(dataset).Compile(sourceRows, ungrouped, clock);
        var (compressed, _) = ReportSnapshotPayload.Compress(compiled.Columns, compiled.Query.ToArray());
        var decoded = ReportSnapshotPayload.Decompress(compressed);

        // Reader with access to section 10 only: sees PH sum=7.0, count=1; COND hidden completely.
        var (cols10, rows10) = ReportSnapshotPayload.ProjectForReader(dataset, groupedSpec, decoded, [10], clock);
        Assert.Equal(["testCode", "unit", "Sum:numericValue", "Count:id"], cols10.Select(c => c.Key));
        var row10 = Assert.Single(rows10);
        Assert.Equal("PH", row10[0]);
        Assert.Equal("pH", row10[1]);
        Assert.Equal(7.0m, row10[2]);
        Assert.Equal(1, row10[3]);

        // ViewAll reader (null scope): sees PH sum=12.0, count=2 and COND sum=1.5, count=1.
        var (_, rowsAll) = ReportSnapshotPayload.ProjectForReader(dataset, groupedSpec, decoded, null, clock);
        Assert.Equal(2, rowsAll.Length);
        Assert.Equal("COND", rowsAll[0][0]);
        Assert.Equal(1.5m, rowsAll[0][2]);
        Assert.Equal("PH", rowsAll[1][0]);
        Assert.Equal(12.0m, rowsAll[1][2]);
        Assert.Equal(2, rowsAll[1][3]);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-027")]
    public void Quality_dataset_snapshot_keeps_null_section_rows_and_filters_scoped_rows()
    {
        using var db = UnusedDb();
        var dataset = new QualityRecordsDataset(db);
        var clock = new FixedSnapshotClock(new DateTimeOffset(2026, 12, 9, 8, 0, 0, TimeSpan.Zero));
        var spec = new ReportSpec
        {
            Dataset = "quality",
            Columns = ["number", "status"]
        };

        var ungrouped = ReportSnapshotPayload.BuildUngroupedSpec(spec, dataset);
        var sourceRows = new[]
        {
            new QualityRecordReportRow { Type = QualityReportRecordType.ChangeControl, Number = "CC-1", Status = "Proposed", SectionId = null },
            new QualityRecordReportRow { Type = QualityReportRecordType.Deviation, Number = "DEV-1", Status = "Raised", SectionId = 10 },
            new QualityRecordReportRow { Type = QualityReportRecordType.Deviation, Number = "DEV-2", Status = "Raised", SectionId = 20 }
        }.AsQueryable();

        var compiled = new ReportQueryCompiler(dataset).Compile(sourceRows, ungrouped, clock);
        var (compressed, _) = ReportSnapshotPayload.Compress(compiled.Columns, compiled.Query.ToArray());
        var decoded = ReportSnapshotPayload.Decompress(compressed);

        var (_, rows) = ReportSnapshotPayload.ProjectForReader(dataset, spec, decoded, [10], clock);
        Assert.Equal(2, rows.Length);
        Assert.Equal(["CC-1", "DEV-1"], rows.Select(r => (string)r[0]!).Order());
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-026")]
    [Trait("Requirement", "FS-RPT-028")]
    public void Workers_honor_catalog_classification_and_optional_configuration()
    {
        var services = new ServiceCollection().BuildServiceProvider();
        var scopes = services.GetRequiredService<IServiceScopeFactory>();
        var config = new ConfigurationBuilder().Build();

        var scheduleWorker = new ReportScheduleWorker(scopes, NullLogger<ReportScheduleWorker>.Instance);
        var retentionWorker = new ScheduledReportSnapshotRetentionWorker(
            scopes, NullLogger<ScheduledReportSnapshotRetentionWorker>.Instance, configuration: config);

        Assert.False(typeof(IBackgroundJobWork).IsAssignableFrom(typeof(ReportScheduleWorker)));
        Assert.True(typeof(IBackgroundJobWork).IsAssignableFrom(typeof(ScheduledReportSnapshotRetentionWorker)));
        Assert.Equal(BackgroundJobClassification.Gxp, BackgroundJobCatalog.Find(ReportScheduleWorker.ProcessName)!.Classification);
        Assert.Equal(BackgroundJobClassification.Housekeeping, BackgroundJobCatalog.Find(ScheduledReportSnapshotRetentionWorker.ProcessName)!.Classification);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-027")]
    public void Quality_snapshot_filters_by_visible_reader_keys_before_grouping_and_strips_internal_keys()
    {
        using var db = UnusedDb();
        var dataset = new QualityRecordsDataset(db);
        var clock = new FixedSnapshotClock(new DateTimeOffset(2026, 12, 9, 8, 0, 0, TimeSpan.Zero));
        var groupedSpec = new ReportSpec
        {
            Dataset = "quality",
            GroupBy = ["type"],
            Aggregates = [new("number", ReportFunction.Count)]
        };

        var ungrouped = ReportSnapshotPayload.BuildUngroupedSpec(groupedSpec, dataset);
        Assert.Contains("type", ungrouped.Columns);
        Assert.Contains("number", ungrouped.Columns);
        Assert.Contains("sectionId", ungrouped.Columns);

        var sourceRows = new[]
        {
            new QualityRecordReportRow { Type = QualityReportRecordType.Oos, Number = "OOS-1", Status = "PhaseOne", SectionId = 10 },
            new QualityRecordReportRow { Type = QualityReportRecordType.Deviation, Number = "DEV-1", Status = "Raised", SectionId = 10 },
            new QualityRecordReportRow { Type = QualityReportRecordType.Capa, Number = "CAP-1", Status = "Plan", SectionId = null }
        }.AsQueryable();

        var compiled = new ReportQueryCompiler(dataset).Compile(sourceRows, ungrouped, clock);
        var (compressed, _) = ReportSnapshotPayload.Compress(compiled.Columns, compiled.Query.ToArray());
        var decoded = ReportSnapshotPayload.Decompress(compressed);

        var extractedKeys = ReportSnapshotPayload.ExtractGateKeys(dataset, decoded);
        Assert.Equal(3, extractedKeys.Count);

        // Simulate a reader lacking OosView (and unowned CAPA) -> only DEV-1 key is visible.
        var visibleKeys = new HashSet<string>(StringComparer.Ordinal) { "[\"Deviation\",\"DEV-1\"]" };
        var (_, groupedRows) = ReportSnapshotPayload.ProjectForReader(
            dataset, groupedSpec, decoded, [10], clock, visibleKeys);

        var onlyGroup = Assert.Single(groupedRows);
        Assert.Equal(QualityReportRecordType.Deviation, onlyGroup[0]);
        Assert.Equal(1, Convert.ToInt32(onlyGroup[1]));

        // Ungrouped projection requesting only "status" must strip internal type, number, and sectionId.
        var statusOnlySpec = new ReportSpec { Dataset = "quality", Columns = ["status"] };
        var statusUngrouped = ReportSnapshotPayload.BuildUngroupedSpec(statusOnlySpec, dataset);
        var compiledStatus = new ReportQueryCompiler(dataset).Compile(sourceRows, statusUngrouped, clock);
        var (statusCompressed, _) = ReportSnapshotPayload.Compress(compiledStatus.Columns, compiledStatus.Query.ToArray());
        var decodedStatus = ReportSnapshotPayload.Decompress(statusCompressed);
        var (statusCols, statusRows) = ReportSnapshotPayload.ProjectForReader(
            dataset, statusOnlySpec, decodedStatus, [10], clock, visibleKeys);
        Assert.Single(statusCols);
        Assert.Equal("status", statusCols[0].Key);
        var statusRow = Assert.Single(statusRows);
        Assert.Single(statusRow);
        Assert.Equal("Raised", statusRow[0]);
    }
}
