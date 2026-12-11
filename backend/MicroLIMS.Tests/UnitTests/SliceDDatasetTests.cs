using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SliceDDatasetTests
{
    private static readonly DateTimeOffset FixedNow = new(2026, 12, 9, 12, 0, 0, TimeSpan.Zero);

    private sealed class FakeClock(DateTimeOffset utcNow) : ILabClock
    {
        public DateTimeOffset UtcNow => utcNow;
        public TimeZoneInfo LabTimeZone => TimeZoneInfo.Utc;
        public DateTime ToLabLocal(DateTime utcDateTime) => DateTime.SpecifyKind(utcDateTime, DateTimeKind.Utc);
        public DateOnly LabToday => DateOnly.FromDateTime(utcNow.UtcDateTime);
    }

    private static MicroLimsDbContext NewInMemoryDb(string name) => new(
        new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(name)
            .Options);

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void Registry_contains_samples_dataset_with_expected_fields_and_stable_sort()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var registry = new ReportDatasetRegistry([new SamplesTurnaroundDataset(db)]);

        var samples = registry.Resolve("samples");
        Assert.Equal("sampleId", samples.StableSortKey);
        Assert.Equal(["sampleId", "sectionId"], samples.StableSortKeys);
        Assert.Equal("historyState", samples.HistoryFieldKey);
        Assert.Null(samples.TestFieldKey);
        Assert.Equal(
            [
                "approvalDays", "approvedAt", "batchNumber", "category", "cause", "controlNumber",
                "decision", "historyState", "incubationDays", "item", "laboratory", "onTime",
                "receivedAt", "referenceNumber", "reviewDays", "reviewedAt", "sampleId",
                "sampleTatDays", "sectionId", "submittedForReviewAt", "testingDays", "testingStartedAt"
            ],
            samples.Fields.Select(f => f.Key).OrderBy(k => k).ToArray());

        foreach (var dayField in new[] { "sampleTatDays", "testingDays", "incubationDays", "reviewDays", "approvalDays" })
        {
            var def = Assert.Single(samples.Fields, f => f.Key == dayField);
            Assert.Equal(ReportFieldType.Number, def.Type);
            Assert.True(def.Summable);
            Assert.Null(def.UnitKey);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void Sql_days_and_half_to_even_rounding_expressions_equal_KpiScope_Days_across_ties_and_ranges()
    {
        var sqlDays = TurnaroundClockRules.InlineSqlExpression(TurnaroundClockRules.DaysExpression).Compile();
        var sqlRound = TurnaroundClockRules.RoundHalfToEven2Expression.Compile();
        var epoch = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);

        // Exact half-to-even ties (multiples of 0.005 days = 432 seconds) plus 1-ms/1-s neighbours.
        var tieDays = new[]
        {
            0.000m, 0.005m, 0.015m, 0.025m, 0.035m, 0.045m,
            0.125m, 0.135m, 0.375m, 0.625m, 0.875m,
            1.005m, 1.115m, 1.125m, 2.225m, 3.445m, 3.455m,
            10.005m, 10.125m, 99.995m, 365.625m,
            -0.005m, -0.125m, -0.135m, -0.625m, -1.115m
        };

        foreach (var d in tieDays)
        {
            var to = epoch.AddSeconds((double)(d * 86400m));
            Assert.Equal(KpiScope.Days(epoch, to), sqlDays(epoch, to));
            Assert.Equal(Math.Round(d, 2, MidpointRounding.ToEven), sqlRound(d));

            // 1 millisecond below and above the tie
            var below = to.AddMilliseconds(-1);
            var above = to.AddMilliseconds(1);
            Assert.Equal(KpiScope.Days(epoch, below), sqlDays(epoch, below));
            Assert.Equal(KpiScope.Days(epoch, above), sqlDays(epoch, above));
        }

        // Sweep hours, minutes, and odd seconds over 0..40 days.
        for (var minutes = 0; minutes <= 72 * 60; minutes += 7)
        {
            var to = epoch.AddMinutes(minutes).AddSeconds(minutes % 59);
            Assert.Equal(KpiScope.Days(epoch, to), sqlDays(epoch, to));
        }
        for (var hours = 0; hours <= 40 * 24; hours += 3)
        {
            var to = epoch.AddHours(hours);
            Assert.Equal(KpiScope.Days(epoch, to), sqlDays(epoch, to));
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void Postgres_provider_translates_samples_dataset_scope_rounding_and_grouping_to_sql()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var clock = new FakeClock(FixedNow);
        IReportDataset dataset = new SamplesTurnaroundDataset(db);

        var flatSql = dataset.Compile(new ReportPrincipal(1, [11, 12]), new ReportSpec
        {
            Dataset = "samples",
            Columns =
            [
                "sampleId", "controlNumber", "category", "item", "batchNumber", "cause",
                "receivedAt", "testingStartedAt", "submittedForReviewAt", "reviewedAt", "approvedAt", "decision",
                "laboratory", "sampleTatDays", "testingDays", "incubationDays", "reviewDays", "approvalDays", "onTime"
            ],
            IncludeHistory = true,
            Filters =
            [
                new("category", ReportOperator.Eq, ["FinishedProduct"]),
                new("onTime", ReportOperator.Eq, ["true"])
            ]
        }, clock).Query.ToQueryString();

        Assert.Contains("UNION", flatSql);
        Assert.Contains("SamplePreparations", flatSql);
        Assert.Contains("SampleSectionSignoffs", flatSql);
        Assert.Contains("Incubations", flatSql);
        Assert.Contains("WorkflowProfileVersions", flatSql);
        Assert.Contains("TestDefinitions", flatSql);
        Assert.Contains("floor(", flatSql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("round(", flatSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("AT TIME ZONE 'UTC' AS date", flatSql);
        Assert.DoesNotMatch(@"""ApprovedAt""::date", flatSql);
        Assert.Contains("double precision::text || ' days' AS interval", flatSql);
        Assert.Contains("\"OriginSampleId\" IS NULL", flatSql);
        Assert.Matches(@"""TestOrders""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", flatSql);
        Assert.Matches(@"""SampleSectionSignoffs""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", flatSql);
        Assert.Matches(@"ORDER BY\b[^\r\n]*""Id""[^\r\n]*""Id""", flatSql);

        var groupedSql = dataset.Compile(new ReportPrincipal(1, [11]), new ReportSpec
        {
            Dataset = "samples",
            GroupBy = ["laboratory"],
            Aggregates =
            [
                new("sampleId", ReportFunction.Count),
                new("sampleTatDays", ReportFunction.Avg),
                new("incubationDays", ReportFunction.Max)
            ],
            IncludeHistory = false
        }, clock).Query.ToQueryString();

        Assert.Contains("GROUP BY", groupedSql);
        Assert.Contains("count(", groupedSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("avg(", groupedSql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("max(", groupedSql, StringComparison.OrdinalIgnoreCase);
        Assert.Matches(@"""TestOrders""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", groupedSql);
        Assert.Matches(@"""SampleSectionSignoffs""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", groupedSql);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void Samples_dataset_computes_per_lab_stages_ontime_profile_resolution_and_history()
    {
        var dbName = Guid.NewGuid().ToString("N");
        var t0 = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);

        using (var arrangeDb = NewInMemoryDb(dbName))
        {
            var dept = new Department { Id = 1, Name = "QC" };
            var secA = new DocumentSection { Id = 10, DepartmentId = 1, Name = "Microbiology", Code = "MICRO" };
            var secB = new DocumentSection { Id = 20, DepartmentId = 1, Name = "Chemistry", Code = "CHEM" };
            var item = new Item { Id = 1, Name = "Amoxicillin 500mg", Code = "AMX", Category = SampleCategory.FinishedProduct, SopNumber = "SOP-1", IsActive = true };
            var cause = new CauseOfTesting { Id = 1, Name = "Routine", IsActive = true };
            arrangeDb.Departments.Add(dept);
            arrangeDb.DocumentSections.AddRange(secA, secB);
            arrangeDb.Items.Add(item);
            arrangeDb.CausesOfTesting.Add(cause);

            arrangeDb.TestDefinitions.AddRange(
                new TestDefinition { Id = 1, Code = "TAMC", DisplayName = "TAMC", SectionId = 10, WorkflowType = WorkflowType.CountTest },
                new TestDefinition { Id = 2, Code = "TYMC", DisplayName = "TYMC", SectionId = 10, WorkflowType = WorkflowType.CountTest },
                new TestDefinition { Id = 3, Code = "CHEM1", DisplayName = "CHEM1", SectionId = 20, WorkflowType = WorkflowType.Measurement });

            arrangeDb.WorkflowProfileVersions.AddRange(
                new WorkflowProfileVersion
                {
                    Id = 1, WorkflowType = WorkflowType.CountTest, TestCode = null, WorkUnits = 2m, TargetAnalystDays = 5m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective, ReasonForChange = "Default"
                },
                // WorkUnits-only override must inherit TargetAnalystDays (5m) from type default, not null or 7m.
                new WorkflowProfileVersion
                {
                    Id = 2, WorkflowType = WorkflowType.CountTest, TestCode = "TAMC", WorkUnits = 3m, TargetAnalystDays = null,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective, ReasonForChange = "Units only"
                },
                new WorkflowProfileVersion
                {
                    Id = 3, WorkflowType = WorkflowType.Measurement, TestCode = null, WorkUnits = 4m, TargetAnalystDays = 2m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective, ReasonForChange = "Chem default"
                });

            // S1: multi-lab approved sample; A on time (2d <= 5d, 12h, 12h), B late (3d > 2d).
            var s1 = new Sample
            {
                Id = 1, ReferenceNumber = "R-1", ControlNumber = "CN-1", Category = SampleCategory.FinishedProduct,
                ItemId = 1, BatchNumber = "B-1", CauseOfTestingId = 1, ReceivedAt = t0,
                Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(5)
            };
            // S2: all orders in section A superseded -> HistoryState = Superseded.
            var s2 = new Sample
            {
                Id = 2, ReferenceNumber = "R-2", ControlNumber = "CN-2", Category = SampleCategory.FinishedProduct,
                ItemId = 1, BatchNumber = "B-2", CauseOfTestingId = 1, ReceivedAt = t0,
                Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(4)
            };
            // S3: voided after approval -> HistoryState = Voided.
            var s3 = new Sample
            {
                Id = 3, ReferenceNumber = "R-3", ControlNumber = "CN-3", Category = SampleCategory.FinishedProduct,
                ItemId = 1, BatchNumber = "B-3", CauseOfTestingId = 1, ReceivedAt = t0,
                Status = SampleStatus.Voided, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(2)
            };
            // S4: approved retest clone (OriginSampleId set) -> SampleTatDays must be null, per-lab stages & OnTime stay populated.
            var s4 = new Sample
            {
                Id = 4, ReferenceNumber = "R-4", ControlNumber = "CN-4", Category = SampleCategory.FinishedProduct,
                OriginSampleId = 1, ItemId = 1, BatchNumber = "B-1", CauseOfTestingId = 1, ReceivedAt = t0.AddDays(1),
                Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(3)
            };
            arrangeDb.Samples.AddRange(s1, s2, s3, s4);

            arrangeDb.SamplePreparations.AddRange(
                new SamplePreparation { Id = 1, SampleId = 1, PreparedAt = t0, Technique = "PourPlate", Diluent = "P", Neutralizer = "N" },
                new SamplePreparation { Id = 2, SampleId = 2, PreparedAt = t0, Technique = "PourPlate", Diluent = "P", Neutralizer = "N" },
                new SamplePreparation { Id = 3, SampleId = 3, PreparedAt = t0, Technique = "PourPlate", Diluent = "P", Neutralizer = "N" },
                new SamplePreparation { Id = 4, SampleId = 4, PreparedAt = t0.AddDays(1), Technique = "PourPlate", Diluent = "P", Neutralizer = "N" });

            var o1aSup = new TestOrder { Id = 1, SampleId = 1, SectionId = 10, TestCode = "TYMC", AssignedAnalystId = 1, IsSuperseded = true };
            var o1aAct = new TestOrder { Id = 2, SampleId = 1, SectionId = 10, TestCode = "TAMC", AssignedAnalystId = 1, IsSuperseded = false };
            var o1b = new TestOrder { Id = 3, SampleId = 1, SectionId = 20, TestCode = "CHEM1", AssignedAnalystId = 2, IsSuperseded = false };
            var o2aSup = new TestOrder { Id = 4, SampleId = 2, SectionId = 10, TestCode = "TAMC", AssignedAnalystId = 1, IsSuperseded = true };
            var o3a = new TestOrder { Id = 5, SampleId = 3, SectionId = 10, TestCode = "TAMC", AssignedAnalystId = 1, IsSuperseded = false };
            var o4a = new TestOrder { Id = 6, SampleId = 4, SectionId = 10, TestCode = "TAMC", AssignedAnalystId = 1, IsSuperseded = false };
            arrangeDb.TestOrders.AddRange(o1aSup, o1aAct, o1b, o2aSup, o3a, o4a);

            arrangeDb.SampleSectionSignoffs.AddRange(
                new SampleSectionSignoff { Id = 1, SampleId = 1, SectionId = 10, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(2), ReviewedAt = t0.AddDays(2).AddHours(12), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { Id = 2, SampleId = 1, SectionId = 20, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(3), ReviewedAt = t0.AddDays(4), ApprovedAt = t0.AddDays(5), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { Id = 3, SampleId = 2, SectionId = 10, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(2), ApprovedAt = t0.AddDays(4), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { Id = 4, SampleId = 3, SectionId = 10, Status = SectionSignoffStatus.Voided, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(1).AddHours(12), ApprovedAt = t0.AddDays(2), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { Id = 5, SampleId = 4, SectionId = 10, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(2), ReviewedAt = t0.AddDays(2).AddHours(12), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Approve });

            arrangeDb.Incubations.AddRange(
                // 0.125d -> 0.12m (ToEven) on active order, 1.5d on superseded order (both count; longest wins = 1.5m), plus media-challenge ignored.
                new Incubation { Id = 1, TestOrderId = 2, StepNumber = 1, StepName = "Inc1", StartedAt = t0, CompletedAt = t0.AddHours(3) },
                new Incubation { Id = 2, TestOrderId = 1, StepNumber = 1, StepName = "IncSup", StartedAt = t0, CompletedAt = t0.AddHours(36) },
                new Incubation { Id = 3, TestOrderId = null, StepNumber = 1, StepName = "MediaChallenge", StartedAt = t0, CompletedAt = t0.AddDays(10) });

            arrangeDb.SaveChanges();
        }

        using var actDb = NewInMemoryDb(dbName);
        var dataset = new SamplesTurnaroundDataset(actDb);

        var current = dataset.Query(new ReportPrincipal(1, null), includeHistory: false)
            .OrderBy(r => r.SampleId).ThenBy(r => r.SectionId).ToList();
        Assert.Empty(actDb.ChangeTracker.Entries());
        Assert.Equal(3, current.Count);

        var row1A = current[0];
        Assert.Equal(10, row1A.SectionId);
        Assert.Equal("Microbiology", row1A.Laboratory);
        Assert.Equal("Amoxicillin 500mg", row1A.Item);
        Assert.Equal("Routine", row1A.Cause);
        Assert.Equal(5m, row1A.SampleTatDays);
        Assert.Equal(2m, row1A.TestingDays);
        Assert.Equal(1.5m, row1A.IncubationDays);
        Assert.Equal(0.5m, row1A.ReviewDays);
        Assert.Equal(0.5m, row1A.ApprovalDays);
        Assert.True(row1A.OnTime);
        Assert.Equal(SampleTurnaroundHistoryState.Current, row1A.HistoryState);

        var row1B = current[1];
        Assert.Equal(20, row1B.SectionId);
        Assert.Equal(5m, row1B.SampleTatDays);
        Assert.Equal(3m, row1B.TestingDays);
        Assert.Null(row1B.IncubationDays);
        Assert.Equal(1m, row1B.ReviewDays);
        Assert.Equal(1m, row1B.ApprovalDays);
        Assert.False(row1B.OnTime);

        var row4A = current[2];
        Assert.Equal(4, row4A.SampleId);
        Assert.Null(row4A.SampleTatDays); // retest clone: excluded from sampleTatDays just like KpiScope.ApprovedSamples
        Assert.Equal(1m, row4A.TestingDays);
        Assert.Equal(0.5m, row4A.ReviewDays);
        Assert.Equal(0.5m, row4A.ApprovalDays);
        Assert.True(row4A.OnTime);

        var withHistory = dataset.Query(new ReportPrincipal(1, null), includeHistory: true)
            .OrderBy(r => r.SampleId).ThenBy(r => r.SectionId).ToList();
        Assert.Equal(5, withHistory.Count);
        Assert.Equal(SampleTurnaroundHistoryState.Superseded, withHistory[2].HistoryState);
        Assert.Equal(SampleTurnaroundHistoryState.Voided, withHistory[3].HistoryState);

        // Section-restricted principal sees only section 10 rows.
        var secAOnly = dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false).ToList();
        Assert.Equal(2, secAOnly.Count);
        Assert.All(secAOnly, r => Assert.Equal(10, r.SectionId));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void Samples_dataset_returns_null_onTime_and_sampleTat_for_unapproved_missing_prep_or_unsubmitted()
    {
        var dbName = Guid.NewGuid().ToString("N");
        var t0 = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);

        using (var arrangeDb = NewInMemoryDb(dbName))
        {
            var dept = new Department { Id = 1, Name = "EM Dept" };
            var secA = new DocumentSection { Id = 10, DepartmentId = 1, Name = "Micro", Code = "MICRO" };
            var machine = new Machine { Id = 1, Name = "Filler 1" };
            var point = new WaterSamplingPoint { Id = 1, Code = "WSP-01", Location = "Loop" };
            var cause = new CauseOfTesting { Id = 1, Name = "Monitoring", IsActive = true };
            arrangeDb.Departments.Add(dept);
            arrangeDb.DocumentSections.Add(secA);
            arrangeDb.Machines.Add(machine);
            arrangeDb.WaterSamplingPoints.Add(point);
            arrangeDb.CausesOfTesting.Add(cause);

            arrangeDb.Samples.AddRange(
                // Approved, no preparation -> SampleTatDays set, OnTime = null.
                new Sample
                {
                    Id = 1, ReferenceNumber = "R-1", ControlNumber = "CN-1", Category = SampleCategory.Water,
                    WaterSamplingPointId = 1, CauseOfTestingId = 1, ReceivedAt = t0,
                    Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(2)
                },
                // Rejected (ApprovalDecision=Reject, ApprovedAt set) -> SampleTatDays = null, OnTime = null.
                new Sample
                {
                    Id = 2, ReferenceNumber = "R-2", ControlNumber = "CN-2", Category = SampleCategory.AfterCleaning,
                    MachineId = 1, CauseOfTestingId = 1, ReceivedAt = t0,
                    Status = SampleStatus.Rejected, ApprovalDecision = ApprovalDecision.Reject, ApprovedAt = t0.AddDays(3)
                },
                // Approved with prep, signoff missing SubmittedForReviewAt -> OnTime = null.
                new Sample
                {
                    Id = 3, ReferenceNumber = "R-3", ControlNumber = "CN-3", Category = SampleCategory.EnvironmentalMonitoring,
                    DepartmentId = 1, CauseOfTestingId = 1, ReceivedAt = t0,
                    Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve, ApprovedAt = t0.AddDays(1)
                });

            arrangeDb.SamplePreparations.AddRange(
                new SamplePreparation { Id = 1, SampleId = 2, PreparedAt = t0, Technique = "Swab", Diluent = "P", Neutralizer = "N" },
                new SamplePreparation { Id = 2, SampleId = 3, PreparedAt = t0, Technique = "Settle", Diluent = "P", Neutralizer = "N" });

            arrangeDb.TestOrders.AddRange(
                new TestOrder { Id = 1, SampleId = 1, SectionId = 10, TestCode = "TAMC" },
                new TestOrder { Id = 2, SampleId = 2, SectionId = 10, TestCode = "TAMC" },
                new TestOrder { Id = 3, SampleId = 3, SectionId = 10, TestCode = "TAMC" });

            arrangeDb.SampleSectionSignoffs.AddRange(
                new SampleSectionSignoff { Id = 1, SampleId = 1, SectionId = 10, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(1).AddHours(12), ApprovedAt = t0.AddDays(2), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { Id = 2, SampleId = 2, SectionId = 10, Status = SectionSignoffStatus.Rejected, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(2), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Reject },
                new SampleSectionSignoff { Id = 3, SampleId = 3, SectionId = 10, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = null, ReviewedAt = null, ApprovedAt = t0.AddDays(1), ApprovalDecision = ApprovalDecision.Approve });

            arrangeDb.SaveChanges();
        }

        using var actDb = NewInMemoryDb(dbName);
        var rows = new SamplesTurnaroundDataset(actDb).Query(new ReportPrincipal(1, null), includeHistory: false)
            .OrderBy(r => r.SampleId).ToList();

        Assert.Equal(3, rows.Count);
        Assert.Equal("WSP-01", rows[0].Item);
        Assert.Equal(2m, rows[0].SampleTatDays);
        Assert.Null(rows[0].TestingDays);
        Assert.Null(rows[0].OnTime);

        Assert.Equal("Filler 1", rows[1].Item);
        Assert.Null(rows[1].SampleTatDays);
        Assert.Equal(1m, rows[1].TestingDays);
        Assert.Null(rows[1].OnTime);

        Assert.Equal("EM Dept", rows[2].Item);
        Assert.Equal(1m, rows[2].SampleTatDays);
        Assert.Null(rows[2].TestingDays);
        Assert.Null(rows[2].OnTime);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-024")]
    public void IsSectionOnTime_matches_sql_expression_on_all_24h_and_target_boundaries()
    {
        var sqlOnTime = TurnaroundClockRules.InlineSqlExpression(TurnaroundClockRules.IsSectionOnTimeExpression).Compile();
        var t0 = new DateTime(2026, 10, 1, 8, 0, 0, DateTimeKind.Utc);

        var cases = new (DateTime sub, DateTime? rev, DateTime? app, decimal target, bool expected)[]
        {
            (t0.AddDays(5), t0.AddDays(6), t0.AddDays(7), 5m, true),                     // exact 5d, 24h, 24h
            (t0.AddDays(5).AddSeconds(1), t0.AddDays(6), t0.AddDays(7), 5m, false),      // analyst 1s late
            (t0.AddDays(4), t0.AddDays(5).AddSeconds(1), t0.AddDays(6), 5m, false),      // review 24h+1s
            (t0.AddDays(4), t0.AddDays(5), t0.AddDays(6).AddSeconds(1), 5m, false),      // approval 24h+1s
            (t0.AddDays(2.4), null, null, 2.5m, true),                                   // fractional target 2.5d, 2.4d on time
            (t0.AddDays(2.5), null, null, 2.5m, true),                                   // fractional target exact, null review/approval
            (t0.AddDays(2.5).AddSeconds(1), null, null, 2.5m, false),                    // fractional target +1s
            (t0.AddDays(2.6), null, null, 2.5m, false),                                  // fractional target 2.5d, 2.6d late
            (t0.AddDays(2), t0.AddDays(2).AddHours(12), null, 5m, true),                 // null approval
        };

        foreach (var (sub, rev, app, target, expected) in cases)
        {
            Assert.Equal(expected, TurnaroundClockRules.IsSectionOnTime(t0, sub, rev, app, target));
            Assert.Equal(expected, sqlOnTime(t0, sub, rev, app, target));
        }
    }
}
