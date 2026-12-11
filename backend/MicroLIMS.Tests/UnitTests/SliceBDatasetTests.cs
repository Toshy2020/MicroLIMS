using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SliceBDatasetTests
{
    private static readonly DateTimeOffset FixedNow = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    private sealed class FakeClock(DateTimeOffset utcNow) : ILabClock
    {
        public DateTimeOffset UtcNow => utcNow;
        public TimeZoneInfo LabTimeZone => TimeZoneInfo.Utc;
        public DateTime ToLabLocal(DateTime utcDateTime) => DateTime.SpecifyKind(utcDateTime, DateTimeKind.Utc);
        public DateOnly LabToday => DateOnly.FromDateTime(utcNow.UtcDateTime);
    }

    private static MicroLimsDbContext NewInMemoryDb() => new(
        new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options);

    [Fact]
    [Trait("Requirement", "FS-RPT-020")]
    [Trait("Requirement", "FS-RPT-021")]
    [Trait("Requirement", "FS-RPT-022")]
    public void Registry_contains_slice_b_datasets_without_unbacked_fields()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var clock = new FakeClock(FixedNow);
        var registry = new ReportDatasetRegistry(
        [
            new ResultsDataset(db),
            new MediaDataset(db),
            new EquipmentDataset(db, clock),
            new StockDataset(db, clock)
        ]);

        var list = registry.List();
        Assert.Equal(["equipment", "media", "results", "stock"], list.Select(d => d.Key).OrderBy(k => k).ToArray());

        var media = registry.Resolve("media");
        Assert.Contains(media.Fields, f => f.Key == "evaluationType");
        Assert.Contains(media.Fields, f => f.Key == "evaluationOutcome");
        Assert.DoesNotContain(media.Fields, f => f.Key == "gptOutcome");
        Assert.DoesNotContain(media.Fields, f => f.Key.Contains("steril", StringComparison.OrdinalIgnoreCase));

        var equipment = registry.Resolve("equipment");
        Assert.Equal("status", equipment.HistoryFieldKey);
        Assert.Contains(equipment.Fields, f => f.Key == "instrumentType");
        Assert.Contains(equipment.Fields, f => f.Key == "manufacturer");
        Assert.Contains(equipment.Fields, f => f.Key == "location");
        Assert.Contains(equipment.Fields, f => f.Key == "isCalibrationOverdue");
        Assert.DoesNotContain(equipment.Fields, f => f.Key == "name");

        var stock = registry.Resolve("stock");
        Assert.Equal("material", stock.TestFieldKey);
        Assert.Equal("historyState", stock.HistoryFieldKey);
        var qty = Assert.Single(stock.Fields, f => f.Key == "quantityRemaining");
        Assert.True(qty.Summable);
        Assert.Equal("unit", qty.UnitKey);
    }

    [Theory]
    [InlineData(null, 5.0, StockStatus.InStock)]
    [InlineData(null, 0.0, StockStatus.Depleted)]
    [InlineData(null, -1.0, StockStatus.Depleted)]
    [InlineData("2026-12-07T23:59:59Z", 5.0, StockStatus.Expired)]
    [InlineData("2026-12-07T23:59:59Z", 0.0, StockStatus.Expired)]
    [InlineData("2026-12-08T00:00:00Z", 5.0, StockStatus.InStock)]
    [InlineData("2026-12-08T00:00:00Z", 0.0, StockStatus.Depleted)]
    [InlineData("2026-12-08T23:59:59Z", 5.0, StockStatus.InStock)]
    [InlineData("2026-12-09T00:00:00Z", 5.0, StockStatus.InStock)]
    [Trait("Requirement", "FS-RPT-022")]
    public void Stock_status_sql_expression_matches_material_StatusAt_for_every_branch(
        string? expiryIso, double remaining, StockStatus expected)
    {
        DateTime? expiry = expiryIso is null
            ? null
            : DateTimeOffset.Parse(expiryIso).UtcDateTime;
        var entity = new Material
        {
            Id = 1,
            SectionId = 10,
            Section = new DocumentSection { Id = 10, Name = "Micro" },
            MaterialType = MaterialType.Chemical,
            MaterialName = "NaCl",
            BatchNumber = "B1",
            ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
            ExpiryDate = expiry,
            QuantityReceived = 10m,
            QuantityRemaining = (decimal)remaining,
            Unit = MaterialUnit.Gram,
        };

        Assert.Equal(expected, entity.StatusAt(FixedNow.UtcDateTime));

        using var db = NewInMemoryDb();
        db.DocumentSections.Add(entity.Section!);
        db.Materials.Add(entity);
        db.SaveChanges();

        var clock = new FakeClock(FixedNow);
        var dataset = new StockDataset(db, clock);
        var row = Assert.Single(dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false, clock));
        Assert.Equal(expected, row.StockStatus);
        Assert.Equal(entity.StatusAt(FixedNow.UtcDateTime), row.StockStatus);
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("2026-12-07T23:59:59Z", true)]
    [InlineData("2026-12-08T00:00:00Z", false)]
    [InlineData("2026-12-08T23:59:59Z", false)]
    [InlineData("2026-12-09T00:00:00Z", false)]
    [Trait("Requirement", "FS-RPT-021")]
    public void Equipment_overdue_sql_expression_matches_IsCalibrationOverdueAt_and_uses_passed_clock(
        string? dueIso, bool expectedOverdue)
    {
        DateTime? due = dueIso is null
            ? null
            : DateTimeOffset.Parse(dueIso).UtcDateTime;
        var entity = new EquipmentInventory
        {
            Id = 1,
            Code = "EQ-001",
            InstrumentType = "Balance",
            ManufacturerName = "Mettler",
            Location = "Lab 1",
            SectionId = 10,
            Section = new DocumentSection { Id = 10, Name = "Micro" },
            Status = EquipmentOperationalStatus.InService,
            CalibrationDueDate = due,
        };

        Assert.Equal(expectedOverdue, entity.IsCalibrationOverdueAt(FixedNow.UtcDateTime));

        using var db = NewInMemoryDb();
        db.DocumentSections.Add(entity.Section!);
        db.EquipmentInventories.Add(entity);
        db.SaveChanges();

        var dataset = new EquipmentDataset(db, new FakeClock(FixedNow.AddDays(30)));
        var row = Assert.Single(dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false, new FakeClock(FixedNow)));
        Assert.Equal(expectedOverdue, row.IsCalibrationOverdue);

        if (due is not null)
        {
            // Advancing the clock passed into Query flips a future/today due date to overdue without touching DateTime.UtcNow.
            var laterRow = Assert.Single(dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false, new FakeClock(FixedNow.AddDays(5))));
            Assert.True(laterRow.IsCalibrationOverdue);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-022")]
    public void Stock_dataset_refuses_quantity_sum_or_avg_without_grouping_by_material_and_unit()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var dataset = new StockDataset(db, new FakeClock(FixedNow));

        var missingMaterial = new ReportSpec
        {
            Dataset = "stock",
            GroupBy = ["unit"],
            Aggregates = [new("quantityRemaining", ReportFunction.Sum)]
        };
        Assert.Equal(MessageCodes.Reports.MixedUnits,
            Assert.Throws<BusinessRuleException>(() => ReportSpecValidator.Validate(missingMaterial, dataset)).Code);

        var missingUnit = new ReportSpec
        {
            Dataset = "stock",
            GroupBy = ["material"],
            Aggregates = [new("quantityRemaining", ReportFunction.Avg)]
        };
        Assert.Equal(MessageCodes.Reports.MixedUnits,
            Assert.Throws<BusinessRuleException>(() => ReportSpecValidator.Validate(missingUnit, dataset)).Code);

        var valid = new ReportSpec
        {
            Dataset = "stock",
            GroupBy = ["material", "unit"],
            Aggregates = [new("quantityRemaining", ReportFunction.Sum)]
        };
        ReportSpecValidator.Validate(valid, dataset);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-020")]
    public void Media_evaluationType_defaults_to_GrowthPromotion_when_no_evaluation_exists()
    {
        using var db = NewInMemoryDb();
        var section = new DocumentSection { Id = 10, Name = "Micro" };
        var material = new Material
        {
            Id = 20, SectionId = 10, Section = section, MaterialType = MaterialType.DehydratedMedia,
            MaterialName = "TSA", BatchNumber = "B1", ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
            QuantityReceived = 100m, QuantityRemaining = 90m, Unit = MaterialUnit.Gram
        };
        var withoutEval = new Media
        {
            Id = 1, MaterialId = 20, Material = material, LotNumber = "LOT-NONE",
            PreparedAt = FixedNow.UtcDateTime.AddDays(-1), ExpiryDate = FixedNow.UtcDateTime.AddDays(30),
            Status = MediaStatus.Prepared, ApprovalStatus = ApprovalGateStatus.PendingReview
        };
        var withEval = new Media
        {
            Id = 2, MaterialId = 20, Material = material, LotNumber = "LOT-IND",
            PreparedAt = FixedNow.UtcDateTime.AddDays(-1), ExpiryDate = FixedNow.UtcDateTime.AddDays(30),
            Status = MediaStatus.Active, ApprovalStatus = ApprovalGateStatus.Approved, IsReleasedForUse = true
        };
        db.DocumentSections.Add(section);
        db.Materials.Add(material);
        db.Media.AddRange(withoutEval, withEval);
        db.MediaEvaluations.Add(new MediaEvaluation
        {
            Id = 1, MediaId = 2, EvaluationType = EvaluationType.IndicationInhibition,
            Status = MediaEvaluationStatus.Completed, Outcome = EvaluationOutcome.Conform
        });
        db.SaveChanges();

        var dataset = new MediaDataset(db);
        var rows = dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false).OrderBy(r => r.Id).ToList();
        Assert.Equal(2, rows.Count);
        Assert.Equal(EvaluationType.GrowthPromotion, rows[0].EvaluationType);
        Assert.Null(rows[0].EvaluationOutcome);
        Assert.Equal(EvaluationType.IndicationInhibition, rows[1].EvaluationType);
        Assert.Equal(EvaluationOutcome.Conform, rows[1].EvaluationOutcome);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-021")]
    public void Equipment_retired_rows_are_excluded_unless_include_history_is_true()
    {
        using var db = NewInMemoryDb();
        var section = new DocumentSection { Id = 10, Name = "Micro" };
        db.DocumentSections.Add(section);
        db.EquipmentInventories.AddRange(
            new EquipmentInventory
            {
                Id = 1, Code = "EQ-ACT", InstrumentType = "Balance", ManufacturerName = "Mettler",
                Location = "Lab 1", SectionId = 10, Section = section, Status = EquipmentOperationalStatus.InService
            },
            new EquipmentInventory
            {
                Id = 2, Code = "EQ-RET", InstrumentType = "Pipette", ManufacturerName = "Eppendorf",
                Location = "Lab 1", SectionId = 10, Section = section, Status = EquipmentOperationalStatus.Retired
            });
        db.SaveChanges();

        var clock = new FakeClock(FixedNow);
        var dataset = new EquipmentDataset(db, clock);

        var activeOnly = dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false, clock).ToList();
        Assert.Equal("EQ-ACT", Assert.Single(activeOnly).Code);

        var withHistory = dataset.Query(new ReportPrincipal(1, [10]), includeHistory: true, clock).OrderBy(r => r.Id).ToList();
        Assert.Equal(2, withHistory.Count);
        Assert.Equal(EquipmentOperationalStatus.Retired, withHistory[1].Status);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-020")]
    public void Media_without_material_projects_null_sectionId_and_laboratory()
    {
        using var db = NewInMemoryDb();
        db.Media.Add(new Media
        {
            Id = 1, MaterialId = 999, Material = null, LotNumber = "LOT-NOMAT",
            PreparedAt = FixedNow.UtcDateTime.AddDays(-1), ExpiryDate = FixedNow.UtcDateTime.AddDays(30),
            Status = MediaStatus.Active, ApprovalStatus = ApprovalGateStatus.Approved, IsReleasedForUse = true
        });
        db.SaveChanges();

        var dataset = new MediaDataset(db);
        // Restricted user sees nothing when Material is absent; ViewAll sees null SectionId and null Laboratory.
        Assert.Empty(dataset.Query(new ReportPrincipal(1, [10]), includeHistory: false).ToList());
        var row = Assert.Single(dataset.Query(new ReportPrincipal(1, null), includeHistory: false).ToList());
        Assert.Null(row.SectionId);
        Assert.Null(row.Laboratory);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-020")]
    [Trait("Requirement", "FS-RPT-021")]
    [Trait("Requirement", "FS-RPT-022")]
    public void Postgres_provider_translates_media_equipment_and_stock_queries_to_sql()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var clock = new FakeClock(FixedNow);

        IReportDataset media = new MediaDataset(db);
        var mediaSql = media.Compile(new ReportPrincipal(1, [11]), new ReportSpec
        {
            Dataset = "media",
            GroupBy = ["status"],
            Aggregates = [new("lotNumber", ReportFunction.Count)],
            IncludeHistory = true,
            Filters = [new("evaluationOutcome", ReportOperator.Eq, ["Conform"])]
        }, clock).Query.ToQueryString();
        Assert.Contains("GROUP BY", mediaSql);
        Assert.Contains("MediaEvaluations", mediaSql);
        Assert.Matches(@"\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", mediaSql);

        IReportDataset equipment = new EquipmentDataset(db, clock);
        var equipmentSql = equipment.Compile(new ReportPrincipal(1, [11]), new ReportSpec
        {
            Dataset = "equipment",
            Columns = ["code", "instrumentType", "manufacturer", "location", "status", "lastCalibratedOn", "calibrationDueDate", "isCalibrationOverdue", "laboratory"],
            Filters = [new("isCalibrationOverdue", ReportOperator.Eq, ["true"])]
        }, clock).Query.ToQueryString();
        Assert.Contains("CalibrationDueDate", equipmentSql);
        Assert.Matches(@"\bWHERE\b[\s\S]*""SectionId""\s+IS NOT NULL[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", equipmentSql);
        Assert.Contains("@", equipmentSql);

        IReportDataset stock = new StockDataset(db, clock);
        var stockSql = stock.Compile(new ReportPrincipal(1, [11]), new ReportSpec
        {
            Dataset = "stock",
            GroupBy = ["material", "unit"],
            Aggregates = [new("quantityRemaining", ReportFunction.Sum)],
            IncludeHistory = true,
            Filters = [new("stockStatus", ReportOperator.Eq, ["InStock"])]
        }, clock).Query.ToQueryString();
        Assert.Contains("GROUP BY", stockSql);
        Assert.Contains("sum(", stockSql, StringComparison.OrdinalIgnoreCase);
        Assert.Matches(@"\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", stockSql);
        Assert.Contains("@", stockSql);
    }
}
