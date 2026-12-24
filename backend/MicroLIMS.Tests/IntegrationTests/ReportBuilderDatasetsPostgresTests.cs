using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ReportBuilderDatasetsPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeProvider Time = new FixedTimeProvider(Now);
    private static readonly LabClock Clock = new(Time, TimeZoneInfo.Utc);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-020")]
    public async Task Media_dataset_enforces_scope_grouped_counts_history_filter_and_aggregate()
    {
        var tag = Tag();
        int sectionAId, sectionBId, userAId, viewAllUserId, zeroUserId;

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionAId = await CreateSectionAsync(arrangeDb, $"MediaA_{tag}", $"MA{tag}", fixture.SeededDepartmentId);
            sectionBId = await CreateSectionAsync(arrangeDb, $"MediaB_{tag}", $"MB{tag}", fixture.SeededDepartmentId);
            userAId = await CreateUserAsync(arrangeDb, $"ma_{tag}", [sectionAId], RoleType.Analyst);
            viewAllUserId = await CreateUserAsync(arrangeDb, $"mva_{tag}", [], RoleType.Qa, PermissionConstants.SectionsViewAll);
            zeroUserId = await CreateUserAsync(arrangeDb, $"mz_{tag}", [], RoleType.Analyst);

            var product = new MediaProduct { Name = $"TSA {tag}", Code = $"T{tag[..4]}" };
            var matA = CreateMaterial(sectionAId, userAId, $"Dehydrated {tag}", $"B-A-{tag}", MaterialType.DehydratedMedia, 100m, product);
            var matB = CreateMaterial(sectionBId, userAId, $"Dehydrated B {tag}", $"B-B-{tag}", MaterialType.DehydratedMedia, 100m, product);
            var autoclave = new Equipment { Name = $"Autoclave {tag}", Code = $"AUT{tag}", Type = EquipmentType.Autoclave, SectionId = sectionAId };
            arrangeDb.AddRange(product, matA, matB, autoclave);
            await arrangeDb.SaveChangesAsync();

            var released = new Media
            {
                MaterialId = matA.Id, LotNumber = $"LOT-{tag}-REL", ManufacturerLot = "ML1", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 1, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-2), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.Active, ApprovalStatus = ApprovalGateStatus.Approved,
                ApprovedByUserId = viewAllUserId, ApprovedAt = Now.UtcDateTime.AddDays(-1), IsReleasedForUse = true
            };
            var pending = new Media
            {
                MaterialId = matA.Id, LotNumber = $"LOT-{tag}-PEN", ManufacturerLot = "ML1", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 2, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-1), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.Prepared, ApprovalStatus = ApprovalGateStatus.PendingReview,
                IsReleasedForUse = false
            };
            var rejected = new Media
            {
                MaterialId = matA.Id, LotNumber = $"LOT-{tag}-REJ", ManufacturerLot = "ML1", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 3, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-3), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.QuarantineFailed, ApprovalStatus = ApprovalGateStatus.Rejected,
                ApprovedByUserId = viewAllUserId, ApprovedAt = Now.UtcDateTime.AddDays(-2), IsReleasedForUse = false
            };
            var quarantine = new Media
            {
                MaterialId = matA.Id, LotNumber = $"LOT-{tag}-QNT", ManufacturerLot = "ML1", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 4, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-4), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.QuarantineFailed, ApprovalStatus = ApprovalGateStatus.PendingReview,
                IsReleasedForUse = false
            };
            var destroyed = new Media
            {
                MaterialId = matA.Id, LotNumber = $"LOT-{tag}-DST", ManufacturerLot = "ML1", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 5, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-5), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.Destroyed, ApprovalStatus = ApprovalGateStatus.Approved,
                IsReleasedForUse = false
            };
            var foreign = new Media
            {
                MaterialId = matB.Id, LotNumber = $"LOT-{tag}-FOR", ManufacturerLot = "ML2", ManufacturerName = "Oxoid",
                TotalWeight = 10m, TotalVolume = "250ml", AutoclaveEquipmentId = autoclave.Id, AutoclaveProgram = "P01",
                LoadType = "Liquid", Temperature = 121m, CycleTime = 15, CycleNumber = 6, Ph = 7.2m,
                PreparedAt = Now.UtcDateTime.AddDays(-1), ExpiryDate = Now.UtcDateTime.AddDays(30),
                PreparedByUserId = userAId, Status = MediaStatus.Active, ApprovalStatus = ApprovalGateStatus.Approved,
                IsReleasedForUse = true
            };
            arrangeDb.AddRange(released, pending, rejected, quarantine, destroyed, foreign);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.MediaEvaluations.AddRange(
                new MediaEvaluation { MediaId = released.Id, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.Completed, Outcome = EvaluationOutcome.Conform, AssignedAt = Now.UtcDateTime.AddDays(-2) },
                new MediaEvaluation { MediaId = pending.Id, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.InProgress, Outcome = null, AssignedAt = Now.UtcDateTime.AddDays(-1) },
                new MediaEvaluation { MediaId = rejected.Id, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.Completed, Outcome = EvaluationOutcome.Conform, AssignedAt = Now.UtcDateTime.AddDays(-3) },
                new MediaEvaluation { MediaId = quarantine.Id, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.Completed, Outcome = EvaluationOutcome.NonConform, AssignedAt = Now.UtcDateTime.AddDays(-4) },
                new MediaEvaluation { MediaId = foreign.Id, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.Completed, Outcome = EvaluationOutcome.Conform, AssignedAt = Now.UtcDateTime.AddDays(-1) });
            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var runner = Runner(actDb);
        var baseSpec = new ReportSpec
        {
            Dataset = "media",
            Columns = ["medium", "lotNumber", "status", "approvalStatus", "evaluationType", "evaluationOutcome", "releasedAt", "releasedByName", "laboratory"],
            Filters = [new("lotNumber", ReportOperator.Contains, [$"LOT-{tag}-"])],
            Sort = [new("id")]
        };

        var currentA = await runner.PreviewAsync(baseSpec, userAId);
        Assert.Equal(2, currentA.Rows.Count);
        Assert.Equal($"LOT-{tag}-REL", currentA.Rows[0][1]);
        Assert.Equal(EvaluationType.GrowthPromotion, currentA.Rows[0][4]);
        Assert.Equal(EvaluationOutcome.Conform, currentA.Rows[0][5]);
        Assert.Equal(Now.UtcDateTime.AddDays(-1), currentA.Rows[0][6]);
        Assert.Equal($"User {tag}", currentA.Rows[0][7]);
        Assert.Equal($"MediaA_{tag}", currentA.Rows[0][8]);
        Assert.Equal($"LOT-{tag}-PEN", currentA.Rows[1][1]);
        Assert.Null(currentA.Rows[1][5]);
        Assert.Null(currentA.Rows[1][6]);
        Assert.Null(currentA.Rows[1][7]);
        Assert.DoesNotContain(currentA.Rows, r => Equals(r[1], $"LOT-{tag}-FOR"));

        // History flag includes Rejected, QuarantineFailed, and Destroyed lots with historyState column.
        var historyA = await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, userAId);
        Assert.Equal(5, historyA.Rows.Count);
        Assert.Equal("historyState", historyA.Columns[^1].Key);
        var statesByLot = historyA.Rows.ToDictionary(r => (string)r[1]!, r => (MediaHistoryState)r[^1]!);
        Assert.Equal(MediaHistoryState.Current, statesByLot[$"LOT-{tag}-REL"]);
        Assert.Equal(MediaHistoryState.Current, statesByLot[$"LOT-{tag}-PEN"]);
        Assert.Equal(MediaHistoryState.Rejected, statesByLot[$"LOT-{tag}-REJ"]);
        Assert.Equal(MediaHistoryState.QuarantineFailed, statesByLot[$"LOT-{tag}-QNT"]);
        Assert.Equal(MediaHistoryState.Destroyed, statesByLot[$"LOT-{tag}-DST"]);
        // Destroyed lot has no MediaEvaluation row and defaults evaluationType to GrowthPromotion.
        Assert.Equal(EvaluationType.GrowthPromotion, historyA.Rows.Single(r => Equals(r[1], $"LOT-{tag}-DST"))[4]);
        // Rejected lot has no release timestamp or actor even though ApprovedByUserId/ApprovedAt recorded the rejection.
        var rejectedRow = historyA.Rows.Single(r => Equals(r[1], $"LOT-{tag}-REJ"));
        Assert.Null(rejectedRow[6]);
        Assert.Null(rejectedRow[7]);

        // Grouped count respects section scope (must not count section B's Active lot).
        var grouped = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "media",
            GroupBy = ["status"],
            Aggregates = [new("lotNumber", ReportFunction.Count)],
            Filters = [new("lotNumber", ReportOperator.Contains, [$"LOT-{tag}-"])],
            Sort = [new("status")]
        }, userAId);
        Assert.Equal(2, grouped.Rows.Count);
        Assert.Equal(new object?[] { MediaStatus.Prepared, 1 }, grouped.Rows[0]);
        Assert.Equal(new object?[] { MediaStatus.Active, 1 }, grouped.Rows[1]);

        // Filter + aggregate on Conform outcomes in A.
        var filteredCount = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "media",
            GroupBy = ["evaluationOutcome"],
            Aggregates = [new("id", ReportFunction.Count)],
            Filters =
            [
                new("lotNumber", ReportOperator.Contains, [$"LOT-{tag}-"]),
                new("evaluationOutcome", ReportOperator.Eq, ["Conform"])
            ]
        }, userAId);
        Assert.Equal(new object?[] { EvaluationOutcome.Conform, 1 }, Assert.Single(filteredCount.Rows));

        // ViewAll sees foreign lot; zero-section user sees none.
        var viewAll = await runner.PreviewAsync(baseSpec, viewAllUserId);
        Assert.Equal(3, viewAll.Rows.Count);
        Assert.Contains(viewAll.Rows, r => Equals(r[1], $"LOT-{tag}-FOR"));
        Assert.Empty((await runner.PreviewAsync(baseSpec, zeroUserId)).Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-021")]
    public async Task Equipment_dataset_enforces_scope_including_null_section_overdue_clock_filter_and_aggregate()
    {
        var tag = Tag();
        int sectionAId, sectionBId, userAId, viewAllUserId, zeroUserId;

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionAId = await CreateSectionAsync(arrangeDb, $"EqA_{tag}", $"EA{tag}", fixture.SeededDepartmentId);
            sectionBId = await CreateSectionAsync(arrangeDb, $"EqB_{tag}", $"EB{tag}", fixture.SeededDepartmentId);
            userAId = await CreateUserAsync(arrangeDb, $"ea_{tag}", [sectionAId], RoleType.Analyst);
            viewAllUserId = await CreateUserAsync(arrangeDb, $"eva_{tag}", [], RoleType.Qa, PermissionConstants.SectionsViewAll);
            zeroUserId = await CreateUserAsync(arrangeDb, $"ez_{tag}", [], RoleType.Analyst);

            arrangeDb.EquipmentInventories.AddRange(
                new EquipmentInventory
                {
                    Code = $"EQ-{tag}-OVR", InstrumentType = "Balance", ManufacturerName = "Mettler", Location = "Room 1",
                    SectionId = sectionAId, Status = EquipmentOperationalStatus.InService,
                    LastCalibratedOn = new DateOnly(2025, 12, 1), CalibrationDueDate = Now.UtcDateTime.Date.AddDays(-1),
                    CreatedByUserId = userAId, LastModifiedByUserId = userAId
                },
                new EquipmentInventory
                {
                    Code = $"EQ-{tag}-DUE", InstrumentType = "pH Meter", ManufacturerName = "Hanna", Location = "Room 1",
                    SectionId = sectionAId, Status = EquipmentOperationalStatus.OutOfService,
                    LastCalibratedOn = new DateOnly(2026, 6, 1), CalibrationDueDate = Now.UtcDateTime.Date,
                    CreatedByUserId = userAId, LastModifiedByUserId = userAId
                },
                new EquipmentInventory
                {
                    Code = $"EQ-{tag}-RET", InstrumentType = "Pipette", ManufacturerName = "Eppendorf", Location = "Room 2",
                    SectionId = sectionAId, Status = EquipmentOperationalStatus.Retired,
                    CreatedByUserId = userAId, LastModifiedByUserId = userAId
                },
                new EquipmentInventory
                {
                    Code = $"EQ-{tag}-FOR", InstrumentType = "Balance", ManufacturerName = "Mettler", Location = "Room B",
                    SectionId = sectionBId, Status = EquipmentOperationalStatus.InService,
                    CalibrationDueDate = Now.UtcDateTime.Date.AddDays(-2),
                    CreatedByUserId = userAId, LastModifiedByUserId = userAId
                },
                new EquipmentInventory
                {
                    Code = $"EQ-{tag}-NUL", InstrumentType = "Thermometer", ManufacturerName = "Testo", Location = "Shared",
                    SectionId = null, Status = EquipmentOperationalStatus.InService,
                    CalibrationDueDate = Now.UtcDateTime.Date.AddDays(-3),
                    CreatedByUserId = userAId, LastModifiedByUserId = userAId
                });
            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var runner = Runner(actDb);
        var baseSpec = new ReportSpec
        {
            Dataset = "equipment",
            Columns = ["code", "instrumentType", "manufacturer", "location", "laboratory", "status", "lastCalibratedOn", "calibrationDueDate", "isCalibrationOverdue"],
            Filters = [new("code", ReportOperator.Contains, [$"EQ-{tag}-"])],
            Sort = [new("id")]
        };

        // Retired equipment is hidden by default (IncludeHistory = false).
        var rowsA = await runner.PreviewAsync(baseSpec, userAId);
        Assert.Equal(2, rowsA.Rows.Count);
        Assert.Equal($"EQ-{tag}-OVR", rowsA.Rows[0][0]);
        Assert.Equal("Balance", rowsA.Rows[0][1]);
        Assert.Equal("Mettler", rowsA.Rows[0][2]);
        Assert.Equal("Room 1", rowsA.Rows[0][3]);
        Assert.Equal(new DateOnly(2025, 12, 1), rowsA.Rows[0][6]);
        Assert.Equal(true, rowsA.Rows[0][8]);
        // Due today (midnight UTC == Now.Date) is NOT overdue per EquipmentInventory.IsCalibrationOverdueAt.
        Assert.Equal($"EQ-{tag}-DUE", rowsA.Rows[1][0]);
        Assert.Equal(false, rowsA.Rows[1][8]);
        Assert.DoesNotContain(rowsA.Rows, r => Equals(r[0], $"EQ-{tag}-RET") || Equals(r[0], $"EQ-{tag}-FOR") || Equals(r[0], $"EQ-{tag}-NUL"));

        // IncludeHistory = true reveals Retired equipment via status.
        var historyA = await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, userAId);
        Assert.Equal(3, historyA.Rows.Count);
        var retiredRow = Assert.Single(historyA.Rows, r => Equals(r[0], $"EQ-{tag}-RET"));
        Assert.Equal(EquipmentOperationalStatus.Retired, retiredRow[5]);

        // ViewAll sees section B and null-SectionId rows (excluding Retired unless IncludeHistory); zero-section user sees none.
        var viewAll = await runner.PreviewAsync(baseSpec, viewAllUserId);
        Assert.Equal(4, viewAll.Rows.Count);
        Assert.Contains(viewAll.Rows, r => Equals(r[0], $"EQ-{tag}-NUL"));
        Assert.DoesNotContain(viewAll.Rows, r => Equals(r[0], $"EQ-{tag}-RET"));
        Assert.Empty((await runner.PreviewAsync(baseSpec, zeroUserId)).Rows);

        // Filter + grouped aggregate respect scope and IncludeHistory.
        var overdueCount = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "equipment",
            GroupBy = ["status"],
            Aggregates = [new("code", ReportFunction.Count)],
            Filters =
            [
                new("code", ReportOperator.Contains, [$"EQ-{tag}-"]),
                new("isCalibrationOverdue", ReportOperator.Eq, ["true"])
            ]
        }, userAId);
        Assert.Equal(new object?[] { EquipmentOperationalStatus.InService, 1 }, Assert.Single(overdueCount.Rows));

        var groupedWithHistory = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "equipment",
            GroupBy = ["status"],
            Aggregates = [new("code", ReportFunction.Count)],
            IncludeHistory = true,
            Filters = [new("code", ReportOperator.Contains, [$"EQ-{tag}-"])],
            Sort = [new("status")]
        }, userAId);
        Assert.Equal(3, groupedWithHistory.Rows.Count);
        Assert.Equal(new object?[] { EquipmentOperationalStatus.Retired, 1 }, groupedWithHistory.Rows[2]);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-022")]
    public async Task Stock_dataset_enforces_scope_status_characterisation_history_filter_and_unit_aggregate()
    {
        var tag = Tag();
        int sectionAId, sectionBId, userAId, viewAllUserId, zeroUserId;
        var expectedByBatch = new Dictionary<string, StockStatus>();

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionAId = await CreateSectionAsync(arrangeDb, $"StkA_{tag}", $"SA{tag}", fixture.SeededDepartmentId);
            sectionBId = await CreateSectionAsync(arrangeDb, $"StkB_{tag}", $"SB{tag}", fixture.SeededDepartmentId);
            userAId = await CreateUserAsync(arrangeDb, $"sa_{tag}", [sectionAId], RoleType.Analyst);
            viewAllUserId = await CreateUserAsync(arrangeDb, $"sva_{tag}", [], RoleType.Qa, PermissionConstants.SectionsViewAll);
            zeroUserId = await CreateUserAsync(arrangeDb, $"sz_{tag}", [], RoleType.Analyst);

            var inStock1 = CreateMaterial(sectionAId, userAId, $"Agar {tag}", $"STK-{tag}-1", MaterialType.Chemical, 12.5m, expiry: Now.UtcDateTime.Date);
            var inStock2 = CreateMaterial(sectionAId, userAId, $"Agar {tag}", $"STK-{tag}-2", MaterialType.Chemical, 7.5m, expiry: Now.UtcDateTime.AddDays(10));
            var expired = CreateMaterial(sectionAId, userAId, $"Salt {tag}", $"STK-{tag}-EXP", MaterialType.Chemical, 5m, expiry: Now.UtcDateTime.Date.AddSeconds(-1));
            var expiredDepleted = CreateMaterial(sectionAId, userAId, $"Salt {tag}", $"STK-{tag}-EXD", MaterialType.Chemical, 0m, expiry: Now.UtcDateTime.Date.AddDays(-1));
            var depleted = CreateMaterial(sectionAId, userAId, $"Buffer {tag}", $"STK-{tag}-DEP", MaterialType.ReferenceBuffer, 0m, unit: MaterialUnit.Bottle, expiry: Now.UtcDateTime.AddDays(5));
            var workingStd = CreateMaterial(sectionAId, userAId, $"WS {tag}", $"STK-{tag}-WS", MaterialType.WorkingStandard, 3m, code: $"WS-{tag}", expiry: Now.UtcDateTime.AddDays(20));
            var rejected = CreateMaterial(sectionAId, userAId, $"Agar {tag}", $"STK-{tag}-REJ", MaterialType.Chemical, 4m, approval: ApprovalGateStatus.Rejected, expiry: Now.UtcDateTime.AddDays(10));
            var foreign = CreateMaterial(sectionBId, userAId, $"Agar {tag}", $"STK-{tag}-FOR", MaterialType.Chemical, 99m, expiry: Now.UtcDateTime.AddDays(10));

            var seeded = new[] { inStock1, inStock2, expired, expiredDepleted, depleted, workingStd, rejected, foreign };
            foreach (var item in seeded)
                expectedByBatch[item.BatchNumber] = item.StatusAt(Now.UtcDateTime);

            arrangeDb.Materials.AddRange(seeded);
            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var runner = Runner(actDb);
        var baseSpec = new ReportSpec
        {
            Dataset = "stock",
            Columns = ["material", "lotNumber", "receivedAt", "expiryDate", "quantityRemaining", "unit", "approvalStatus", "stockStatus", "laboratory"],
            Filters = [new("material", ReportOperator.Contains, [tag])],
            Sort = [new("id")]
        };

        var currentA = await runner.PreviewAsync(baseSpec, userAId);
        Assert.Equal(6, currentA.Rows.Count);
        Assert.DoesNotContain(currentA.Rows, r => Equals(r[1], $"STK-{tag}-REJ") || Equals(r[1], $"STK-{tag}-FOR"));
        Assert.Equal(StockStatus.InStock, currentA.Rows[0][7]);
        Assert.Equal(StockStatus.InStock, currentA.Rows[1][7]);
        Assert.Equal(StockStatus.Expired, currentA.Rows[2][7]);
        Assert.Equal(StockStatus.Expired, currentA.Rows[3][7]);
        Assert.Equal(StockStatus.Depleted, currentA.Rows[4][7]);
        Assert.Equal($"WS-{tag}", currentA.Rows[5][1]);

        Assert.Equal(expectedByBatch[$"STK-{tag}-1"], currentA.Rows[0][7]);
        Assert.Equal(expectedByBatch[$"STK-{tag}-EXP"], currentA.Rows[2][7]);
        Assert.Equal(expectedByBatch[$"STK-{tag}-EXD"], currentA.Rows[3][7]);
        Assert.Equal(expectedByBatch[$"STK-{tag}-DEP"], currentA.Rows[4][7]);

        // History includes rejected lot and labels historyState.
        var historyA = await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, userAId);
        Assert.Equal(7, historyA.Rows.Count);
        Assert.Equal("historyState", historyA.Columns[^1].Key);
        var rejRow = Assert.Single(historyA.Rows, r => Equals(r[1], $"STK-{tag}-REJ"));
        Assert.Equal(StockHistoryState.Rejected, rejRow[^1]);

        // Filter + Sum aggregate grouped by material and unit respects section scope (excludes B's 99 and Rejected's 4).
        var sumSpec = new ReportSpec
        {
            Dataset = "stock",
            GroupBy = ["material", "unit"],
            Aggregates = [new("quantityRemaining", ReportFunction.Sum), new("id", ReportFunction.Count)],
            Filters =
            [
                new("material", ReportOperator.Eq, [$"Agar {tag}"]),
                new("stockStatus", ReportOperator.Eq, ["InStock"])
            ]
        };
        var sumRows = await runner.PreviewAsync(sumSpec, userAId);
        Assert.Equal(new object?[] { $"Agar {tag}", MaterialUnit.Gram, 20m, 2 }, Assert.Single(sumRows.Rows));

        // Unit-mixing refusal when material or unit is omitted from GroupBy.
        var mixedEx = await Assert.ThrowsAsync<BusinessRuleException>(() => runner.PreviewAsync(sumSpec with { GroupBy = ["unit"] }, userAId));
        Assert.Equal(MessageCodes.Reports.MixedUnits, mixedEx.Code);

        // ViewAll sees foreign lot; zero-section user sees none.
        var viewAll = await runner.PreviewAsync(baseSpec, viewAllUserId);
        Assert.Equal(7, viewAll.Rows.Count);
        Assert.Contains(viewAll.Rows, r => Equals(r[1], $"STK-{tag}-FOR"));
        Assert.Empty((await runner.PreviewAsync(baseSpec, zeroUserId)).Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-023")]
    public async Task Quality_dataset_enforces_scope_including_null_section_analyst_ownership_history_filter_and_aggregate()
    {
        var tag = Tag();
        int sectionAId, sectionBId, reviewerAId, analystAId, liftedAnalystAId, viewAllUserId, qualityOnlyUserId, zeroSectionQualityUserId, zeroPermUserId;
        var closedAt = Now.UtcDateTime.AddHours(-3);

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionAId = await CreateSectionAsync(arrangeDb, $"QualA_{tag}", $"QA{tag}", fixture.SeededDepartmentId);
            sectionBId = await CreateSectionAsync(arrangeDb, $"QualB_{tag}", $"QB{tag}", fixture.SeededDepartmentId);
            reviewerAId = await CreateUserAsync(arrangeDb, $"qrev_{tag}", [sectionAId], RoleType.Reviewer,
                PermissionConstants.QualityView, PermissionConstants.OosView);
            analystAId = await CreateUserAsync(arrangeDb, $"qana_{tag}", [sectionAId], RoleType.Analyst,
                PermissionConstants.QualityView, PermissionConstants.OosView);
            liftedAnalystAId = await CreateUserAsync(arrangeDb, $"qlift_{tag}", [sectionAId], RoleType.Analyst,
                PermissionConstants.QualityView, PermissionConstants.OosView, PermissionConstants.OosManage, PermissionConstants.QualityApprove);
            viewAllUserId = await CreateUserAsync(arrangeDb, $"qva_{tag}", [], RoleType.Qa,
                PermissionConstants.SectionsViewAll, PermissionConstants.QualityView, PermissionConstants.OosView);
            qualityOnlyUserId = await CreateUserAsync(arrangeDb, $"qqo_{tag}", [sectionAId], RoleType.Reviewer,
                PermissionConstants.QualityView);
            zeroSectionQualityUserId = await CreateUserAsync(arrangeDb, $"qzsq_{tag}", [], RoleType.Reviewer,
                PermissionConstants.QualityView);
            zeroPermUserId = await CreateUserAsync(arrangeDb, $"qzp_{tag}", [sectionAId], RoleType.Reviewer);

            var causeOfTesting = await arrangeDb.CausesOfTesting.FirstOrDefaultAsync();
            if (causeOfTesting is null)
            {
                causeOfTesting = new CauseOfTesting { Name = $"Routine_{tag}", IsActive = true };
                arrangeDb.CausesOfTesting.Add(causeOfTesting);
                await arrangeDb.SaveChangesAsync();
            }

            var sampleA1 = new Sample
            {
                ReferenceNumber = $"QA1-{tag}", Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = causeOfTesting.Id, ReceivedByUserId = reviewerAId,
                ReceivedAt = Now.UtcDateTime.AddDays(-6), Status = SampleStatus.UnderApproval
            };
            var sampleA2 = new Sample
            {
                ReferenceNumber = $"QA2-{tag}", Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = causeOfTesting.Id, ReceivedByUserId = reviewerAId,
                ReceivedAt = Now.UtcDateTime.AddDays(-5), Status = SampleStatus.UnderApproval
            };
            var sampleA3 = new Sample
            {
                ReferenceNumber = $"QA3-{tag}", Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = causeOfTesting.Id, ReceivedByUserId = reviewerAId,
                ReceivedAt = Now.UtcDateTime.AddDays(-4), Status = SampleStatus.UnderApproval
            };
            var sampleB = new Sample
            {
                ReferenceNumber = $"QB1-{tag}", Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = causeOfTesting.Id, ReceivedByUserId = reviewerAId,
                ReceivedAt = Now.UtcDateTime.AddDays(-4), Status = SampleStatus.UnderApproval
            };
            arrangeDb.Samples.AddRange(sampleA1, sampleA2, sampleA3, sampleB);
            await arrangeDb.SaveChangesAsync();

            var sampleA3Retest = new Sample
            {
                ReferenceNumber = $"QA3R-{tag}", Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = causeOfTesting.Id, ReceivedByUserId = reviewerAId,
                OriginSampleId = sampleA3.Id,
                ReceivedAt = Now.UtcDateTime.AddDays(-2), Status = SampleStatus.UnderApproval
            };
            arrangeDb.Samples.Add(sampleA3Retest);
            await arrangeDb.SaveChangesAsync();

            var orderA1 = new TestOrder { SampleId = sampleA1.Id, SectionId = sectionAId, TestCode = "TAMC", AssignedAnalystId = analystAId };
            var orderA2 = new TestOrder { SampleId = sampleA2.Id, SectionId = sectionAId, TestCode = "TYMC", AssignedAnalystId = reviewerAId };
            var orderA3 = new TestOrder { SampleId = sampleA3.Id, SectionId = sectionAId, TestCode = "TAMC", AssignedAnalystId = reviewerAId };
            var orderA3Retest = new TestOrder { SampleId = sampleA3Retest.Id, SectionId = sectionAId, TestCode = "TAMC", AssignedAnalystId = analystAId };
            var orderB = new TestOrder { SampleId = sampleB.Id, SectionId = sectionBId, TestCode = "TAMC", AssignedAnalystId = analystAId };
            arrangeDb.TestOrders.AddRange(orderA1, orderA2, orderA3, orderA3Retest, orderB);
            await arrangeDb.SaveChangesAsync();

            var oosA3 = new OosInvestigation
            {
                Number = $"OOS-{tag}-A3", Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.AwaitingRetest,
                SampleId = sampleA3.Id, SectionId = sectionAId, OpenedAtUtc = Now.UtcDateTime.AddDays(-3),
                OpenedByUserId = reviewerAId, TemplateSnapshotJson = """{"items":[]}""",
                Results = [new OosInvestigationResult { TestOrderId = orderA3.Id, OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "OOS", AddedAtUtc = Now.UtcDateTime.AddDays(-3) }]
            };
            arrangeDb.OosInvestigations.AddRange(
                new OosInvestigation
                {
                    Number = $"OOS-{tag}-A1", Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.Concluded,
                    SampleId = sampleA1.Id, SectionId = sectionAId, OpenedAtUtc = Now.UtcDateTime.AddDays(-5),
                    OpenedByUserId = reviewerAId, DueDate = new DateOnly(2026, 12, 14), ConcludedAtUtc = closedAt,
                    Conclusion = OosConclusion.Confirmed, RootCauseCategoryId = 2,
                    TemplateSnapshotJson = """{"items":[]}""",
                    Results = [new OosInvestigationResult { TestOrderId = orderA1.Id, OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "OOS", AddedAtUtc = Now.UtcDateTime.AddDays(-5) }]
                },
                new OosInvestigation
                {
                    Number = $"OOS-{tag}-A2", Kind = OosInvestigationKind.Excursion, Status = OosInvestigationStatus.PhaseOne,
                    SampleId = sampleA2.Id, SectionId = sectionAId, OpenedAtUtc = Now.UtcDateTime.AddDays(-3),
                    OpenedByUserId = reviewerAId, TemplateSnapshotJson = """{"items":[]}""",
                    Results = [new OosInvestigationResult { TestOrderId = orderA2.Id, OutcomeAtOpening = OosOutcomeClass.ActionLimitExceeded, ResultSummaryAtOpening = "Action", AddedAtUtc = Now.UtcDateTime.AddDays(-3) }]
                },
                oosA3,
                new OosInvestigation
                {
                    Number = $"OOS-{tag}-B1", Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.PhaseTwo,
                    SampleId = sampleB.Id, SectionId = sectionBId, OpenedAtUtc = Now.UtcDateTime.AddDays(-2),
                    OpenedByUserId = reviewerAId, TemplateSnapshotJson = """{"items":[]}""",
                    Results = [new OosInvestigationResult { TestOrderId = orderB.Id, OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "OOS", AddedAtUtc = Now.UtcDateTime.AddDays(-2) }]
                });

            var sig = new ElectronicSignature
            {
                UserId = viewAllUserId, UserFullNameSnapshot = $"User {tag}", UsernameSnapshot = $"qva_{tag}",
                RoleSnapshot = nameof(RoleType.Qa), MeaningOfSignature = SignatureMeaning.QualityClosed,
                EntityType = nameof(QualityRecord), EntityId = 0, SignedAt = closedAt
            };
            var retestSig = new ElectronicSignature
            {
                UserId = reviewerAId, UserFullNameSnapshot = $"User {tag}", UsernameSnapshot = $"qrev_{tag}",
                RoleSnapshot = nameof(RoleType.Reviewer), MeaningOfSignature = SignatureMeaning.OosRetestPlanApproved,
                EntityType = nameof(OosRetestPlan), EntityId = 0, SignedAt = Now.UtcDateTime.AddDays(-2)
            };
            arrangeDb.ElectronicSignatures.AddRange(sig, retestSig);
            await arrangeDb.SaveChangesAsync();

            var retestPlan = new OosRetestPlan
            {
                InvestigationId = oosA3.Id,
                Revision = 1,
                Source = OosRetestSource.RetainedSample,
                RetestCount = 1,
                TestOrderIdsJson = $"[{orderA3.Id}]",
                AnalystUserIdsJson = $"[{analystAId}]",
                JudgingRule = "All pass",
                SignedAtUtc = Now.UtcDateTime.AddDays(-2),
                SignedByUserId = reviewerAId,
                SignatureId = retestSig.Id
            };
            arrangeDb.OosRetestPlans.Add(retestPlan);
            await arrangeDb.SaveChangesAsync();
            arrangeDb.OosRetestPlanSamples.Add(new OosRetestPlanSample
            {
                PlanId = retestPlan.Id,
                SampleId = sampleA3Retest.Id
            });

            var devA = new QualityRecord
            {
                Number = $"DEV-{tag}-A", Type = QualityRecordType.Deviation, Title = $"Dev {tag}", Description = "Desc",
                SectionId = sectionAId, ClassificationId = 2, RaisedByUserId = reviewerAId, OwnerUserId = reviewerAId,
                RaisedAtUtc = Now.UtcDateTime.AddDays(-4), DueDate = new DateOnly(2026, 12, 20),
                DeviationDetail = new DeviationDetail
                {
                    Status = QualityDeviationStatus.Closed, OccurredAtUtc = Now.UtcDateTime.AddDays(-4),
                    ImmediateAction = "Isolated", RootCauseCategoryId = 2
                },
                Steps =
                [
                    new QualityRecordStep
                    {
                        Kind = QualityStepKind.DeviationClosed, SignedByUserId = viewAllUserId,
                        SignedAtUtc = closedAt, SignatureId = sig.Id
                    }
                ]
            };
            var capaSiteWide = new QualityRecord
            {
                Number = $"CAP-{tag}-SW", Type = QualityRecordType.Capa, Title = $"Capa {tag}", Description = "Desc",
                SectionId = null, RaisedByUserId = reviewerAId, OwnerUserId = reviewerAId,
                RaisedAtUtc = Now.UtcDateTime.AddDays(-3), DueDate = new DateOnly(2026, 12, 25),
                CapaDetail = new CapaDetail { Status = CapaStatus.PlanApproved },
                Actions =
                [
                    new QualityAction
                    {
                        Kind = QualityActionKind.Corrective, Description = "Complete fix",
                        ResponsibleUserId = analystAId, DueDate = new DateOnly(2026, 12, 18)
                    }
                ]
            };
            var cmpCancelled = new QualityRecord
            {
                Number = $"CMP-{tag}-CN", Type = QualityRecordType.Complaint, Title = $"Cmp {tag}", Description = "Desc",
                SectionId = sectionAId, ClassificationId = 1, RaisedByUserId = viewAllUserId, OwnerUserId = reviewerAId,
                RaisedAtUtc = Now.UtcDateTime.AddDays(-2), IsCancelled = true, CancelReason = "Duplicate",
                ComplaintDetail = new ComplaintDetail
                {
                    Status = ComplaintStatus.Cancelled, Source = "Customer",
                    ReceivedOn = new DateOnly(2026, 12, 6), ComplaintText = "Complaint"
                }
            };
            var ccB = new QualityRecord
            {
                Number = $"CC-{tag}-B1", Type = QualityRecordType.ChangeControl, Title = $"CC {tag}", Description = "Desc",
                SectionId = sectionBId, RaisedByUserId = analystAId, OwnerUserId = analystAId,
                RaisedAtUtc = Now.UtcDateTime.AddDays(-1),
                ChangeControlDetail = new ChangeControlDetail { Status = ChangeControlStatus.Proposed, Reason = "Update" }
            };
            arrangeDb.QualityRecords.AddRange(devA, capaSiteWide, cmpCancelled, ccB);
            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var runner = Runner(actDb);
        var baseSpec = new ReportSpec
        {
            Dataset = "quality",
            Columns = ["type", "number", "status", "classification", "laboratory", "raisedAtUtc", "dueDate", "closedAtUtc", "causeCategory"],
            Filters = [new("number", ReportOperator.Contains, [tag])],
            Sort = [new("number")]
        };

        // Section-restricted Reviewer sees section A OOS/Excursion + section A Deviation + site-wide (null SectionId) CAPA; excludes section B and cancelled Complaint.
        var currentA = await runner.PreviewAsync(baseSpec, reviewerAId);
        Assert.Equal(5, currentA.Rows.Count);
        Assert.Equal([$"CAP-{tag}-SW", $"DEV-{tag}-A", $"OOS-{tag}-A1", $"OOS-{tag}-A2", $"OOS-{tag}-A3"],
            currentA.Rows.Select(r => (string)r[1]!).ToArray());
        var devRow = currentA.Rows[1];
        Assert.Equal(QualityReportRecordType.Deviation, devRow[0]);
        Assert.Equal("Closed", devRow[2]);
        Assert.Equal("Major", devRow[3]);
        Assert.Equal($"QualA_{tag}", devRow[4]);
        Assert.Equal(closedAt, devRow[7]);
        Assert.Equal("Equipment", devRow[8]);
        Assert.Null(currentA.Rows[2][3]); // OosInvestigation has no classification.
        Assert.Null(currentA.Rows[0][4]); // Site-wide QualityRecord has null laboratory.

        // IncludeHistory reveals cancelled record with status = Cancelled and historyState = Cancelled.
        var historyA = await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, reviewerAId);
        Assert.Equal(6, historyA.Rows.Count);
        Assert.Equal("historyState", historyA.Columns[^1].Key);
        var cancelledRow = Assert.Single(historyA.Rows, r => Equals(r[1], $"CMP-{tag}-CN"));
        Assert.Equal("Cancelled", cancelledRow[2]);
        Assert.Equal(QualityHistoryState.Cancelled, cancelledRow[^1]);

        // Grouped count respects section scope and excludes cancelled records by default.
        var grouped = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "quality",
            GroupBy = ["type"],
            Aggregates = [new("number", ReportFunction.Count)],
            Filters = [new("number", ReportOperator.Contains, [tag])],
            Sort = [new("type")]
        }, reviewerAId);
        Assert.Equal(4, grouped.Rows.Count);
        Assert.Equal(new object?[] { QualityReportRecordType.Oos, 2 }, grouped.Rows[0]);
        Assert.Equal(new object?[] { QualityReportRecordType.Excursion, 1 }, grouped.Rows[1]);
        Assert.Equal(new object?[] { QualityReportRecordType.Deviation, 1 }, grouped.Rows[2]);
        Assert.Equal(new object?[] { QualityReportRecordType.Capa, 1 }, grouped.Rows[3]);

        // Filter + aggregate on causeCategory = Equipment (finds closed Deviation + concluded OOS in section A).
        var causeGrouped = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "quality",
            GroupBy = ["causeCategory"],
            Aggregates = [new("number", ReportFunction.Count)],
            Filters =
            [
                new("number", ReportOperator.Contains, [tag]),
                new("causeCategory", ReportOperator.Eq, ["Equipment"])
            ]
        }, reviewerAId);
        Assert.Equal(new object?[] { "Equipment", 2 }, Assert.Single(causeGrouped.Rows));

        // Restricted Analyst sees only own/action-assigned QualityRecords and opening- or signed-retest-plan-owned OosInvestigations in readable sections.
        var analystRows = await runner.PreviewAsync(baseSpec, analystAId);
        Assert.Equal([$"CAP-{tag}-SW", $"OOS-{tag}-A1", $"OOS-{tag}-A3"], analystRows.Rows.Select(r => (string)r[1]!).ToArray());

        // Analyst with Oos.Manage and Quality.Approve sees ALL section-A OOS and quality rows (plus site-wide CAPA), still excluding section B.
        var liftedAnalystRows = await runner.PreviewAsync(baseSpec, liftedAnalystAId);
        Assert.Equal([$"CAP-{tag}-SW", $"DEV-{tag}-A", $"OOS-{tag}-A1", $"OOS-{tag}-A2", $"OOS-{tag}-A3"],
            liftedAnalystRows.Rows.Select(r => (string)r[1]!).ToArray());

        // ViewAll sees section B too; Quality-only sees no OOS rows; Quality.View with zero sections sees only site-wide records; zero-permission sees none.
        var viewAll = await runner.PreviewAsync(baseSpec, viewAllUserId);
        Assert.Equal(7, viewAll.Rows.Count);
        Assert.Contains(viewAll.Rows, r => Equals(r[1], $"OOS-{tag}-B1"));
        Assert.Contains(viewAll.Rows, r => Equals(r[1], $"CC-{tag}-B1"));
        Assert.Equal([$"CAP-{tag}-SW", $"DEV-{tag}-A"],
            (await runner.PreviewAsync(baseSpec, qualityOnlyUserId)).Rows.Select(r => (string)r[1]!).ToArray());
        Assert.Equal([$"CAP-{tag}-SW"],
            (await runner.PreviewAsync(baseSpec, zeroSectionQualityUserId)).Rows.Select(r => (string)r[1]!).ToArray());
        Assert.Empty((await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, zeroPermUserId)).Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-024")]
    public async Task Samples_dataset_enforces_scope_per_lab_stages_longest_incubation_ontime_tie_rounding_and_history()
    {
        var tag = Tag();
        int sectionAId, sectionBId, userAId, viewAllUserId, zeroUserId;
        int s1Id, s2Id, s3Id, s4Id, s5Id, s6Id, s7Id, s8Id, s9Id, s10Id, s11Id;
        var t0 = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionAId = await CreateSectionAsync(arrangeDb, $"SmpA_{tag}", $"SMA{tag}", fixture.SeededDepartmentId);
            sectionBId = await CreateSectionAsync(arrangeDb, $"SmpB_{tag}", $"SMB{tag}", fixture.SeededDepartmentId);
            userAId = await CreateUserAsync(arrangeDb, $"sma_{tag}", [sectionAId], RoleType.Analyst);
            viewAllUserId = await CreateUserAsync(arrangeDb, $"smva_{tag}", [], RoleType.Qa, PermissionConstants.SectionsViewAll);
            zeroUserId = await CreateUserAsync(arrangeDb, $"smz_{tag}", [], RoleType.Analyst);

            var causeId = await arrangeDb.CausesOfTesting.OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();
            var item = new Item
            {
                Name = $"Item_{tag}", Code = $"IT{tag[..4]}", Category = SampleCategory.FinishedProduct,
                SopNumber = "SOP-1", IsActive = true
            };
            arrangeDb.Items.Add(item);

            var tamcCode = $"TAMC_{tag}";
            var tymcCode = $"TYMC_{tag}";
            var chemCode = $"CHEM_{tag}";
            var unprofCode = $"UNPR_{tag}";
            arrangeDb.TestDefinitions.AddRange(
                new TestDefinition { Code = tamcCode, DisplayName = "TAMC", SectionId = sectionAId, WorkflowType = WorkflowType.CountTest, IsActive = true },
                new TestDefinition { Code = tymcCode, DisplayName = "TYMC", SectionId = sectionAId, WorkflowType = WorkflowType.CountTest, IsActive = true },
                new TestDefinition { Code = chemCode, DisplayName = "CHEM", SectionId = sectionBId, WorkflowType = WorkflowType.Measurement, IsActive = true },
                new TestDefinition { Code = unprofCode, DisplayName = "UNPROF", SectionId = sectionAId, WorkflowType = WorkflowType.HplcMethodAssay, IsActive = true });

            arrangeDb.WorkflowProfileVersions.AddRange(
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = null, WorkUnits = 2m, TargetAnalystDays = 5m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Count default", CreatedByUserId = viewAllUserId, CreatedAt = t0
                },
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = tymcCode, WorkUnits = 3m, TargetAnalystDays = 10m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "TYMC override", CreatedByUserId = viewAllUserId, CreatedAt = t0
                },
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.Measurement, TestCode = null, WorkUnits = 4m, TargetAnalystDays = 3m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Chem default", CreatedByUserId = viewAllUserId, CreatedAt = t0
                },
                // Future override after S11 approval (2026-10-08) and before Now (2026-12-08): must be ignored for S11.
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = tamcCode, WorkUnits = 2m, TargetAnalystDays = 15m,
                    EffectiveFrom = new DateOnly(2026, 10, 20), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Future TAMC override", CreatedByUserId = viewAllUserId, CreatedAt = t0
                });

            Sample MakeSample(string control, SampleStatus status, ApprovalDecision? decision, DateTime? approvedAt, string batch) => new()
            {
                ReferenceNumber = $"R-{tag}-{control}",
                ControlNumber = $"{tag}-{control}",
                Category = SampleCategory.FinishedProduct,
                Item = item,
                BatchNumber = batch,
                CauseOfTestingId = causeId,
                SampledBy = "Sampler",
                ReceivedByUserId = viewAllUserId,
                ReceivedAt = t0,
                Status = status,
                ApprovalDecision = decision,
                ApprovedAt = approvedAt,
                ApprovedByUserId = approvedAt.HasValue ? viewAllUserId : null
            };

            // S1: multi-lab (A + B) approved 10-10 01:00Z (9.0416...d -> 9.04m); A on time, B late.
            var s1 = MakeSample("S1", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(9).AddHours(1), "B1");
            // S2: tie rounding in SQL (0.125d -> 0.12m, 0.005d -> 0.00m, 0.625d -> 0.62m, 1.115d -> 1.12m); unprofiled test -> 7d default, onTime=true.
            var s2 = MakeSample("S2", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddHours(3), "B2");
            // S3: approved without SamplePreparation -> OnTime = null, TestingDays = null.
            var s3 = MakeSample("S3", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(2), "B3");
            // S4: in-progress (Section B approved, Section A not submitted -> Sample.ApprovedAt = null) -> OnTime = null, SampleTatDays = null for both labs.
            var s4 = MakeSample("S4", SampleStatus.InTesting, null, null, "B4");
            // S5: voided after approval -> excluded by default, shown with HistoryState.Voided when IncludeHistory = true.
            // A voided sample is read only (G88): seeded Approved, voided with the last save below.
            var s5 = MakeSample("S5", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(2), "B5");
            // S6: retest-superseded in section A (all orders IsSuperseded = true) -> excluded by default, shown as Superseded with IncludeHistory = true.
            var s6 = MakeSample("S6", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(3), "B6");
            // S7: section B only -> never returned to userAId.
            var s7 = MakeSample("S7", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(1), "B7");
            // S9: negative review duration (-3h = -0.125d -> -0.12m symmetric half-to-even in SQL).
            var s9 = MakeSample("S9", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddHours(12), "B9");
            // S10: submitted at day 7 with TYMC override (10m) vs CountTest default (5m) -> onTime = true.
            var s10 = MakeSample("S10", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(8), "B10");
            // S11: approved 2026-10-08 (t0+7d), submitted at day 6 with active TAMC (5m default; future 2026-10-20 15m ignored) + superseded TYMC (10m ignored) -> onTime = false.
            var s11 = MakeSample("S11", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(7), "B11");

            arrangeDb.Samples.AddRange(s1, s2, s3, s4, s5, s6, s7, s9, s10, s11);
            await arrangeDb.SaveChangesAsync();

            // S8: approved retest clone (OriginSampleId set) -> SampleTatDays must be null while per-lab stage times and OnTime stay populated.
            var s8 = MakeSample("S8", SampleStatus.Approved, ApprovalDecision.Approve, t0.AddDays(10), "B8");
            s8.OriginSampleId = s1.Id;
            s8.ReceivedAt = t0.AddDays(8);
            arrangeDb.Samples.Add(s8);
            await arrangeDb.SaveChangesAsync();

            s1Id = s1.Id; s2Id = s2.Id; s3Id = s3.Id; s4Id = s4.Id; s5Id = s5.Id; s6Id = s6.Id; s7Id = s7.Id;
            s8Id = s8.Id; s9Id = s9.Id; s10Id = s10.Id; s11Id = s11.Id;

            arrangeDb.SamplePreparations.AddRange(
                new SamplePreparation { SampleId = s1Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s2Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                // s3 has no preparation
                new SamplePreparation { SampleId = s4Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s5Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s6Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s7Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = viewAllUserId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s8Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0.AddDays(8) },
                new SamplePreparation { SampleId = s9Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s10Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 },
                new SamplePreparation { SampleId = s11Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userAId, PreparedAt = t0 });

            var o1aAct = new TestOrder { SampleId = s1Id, SectionId = sectionAId, TestCode = tymcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o1aSup = new TestOrder { SampleId = s1Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = true };
            var o1b = new TestOrder { SampleId = s1Id, SectionId = sectionBId, TestCode = chemCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = viewAllUserId, IsSuperseded = false };
            var o2a = new TestOrder { SampleId = s2Id, SectionId = sectionAId, TestCode = unprofCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o3a = new TestOrder { SampleId = s3Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o4a = new TestOrder { SampleId = s4Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.InProgress, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = userAId, IsSuperseded = false };
            var o4b = new TestOrder { SampleId = s4Id, SectionId = sectionBId, TestCode = chemCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = viewAllUserId, IsSuperseded = false };
            var o5a = new TestOrder { SampleId = s5Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Voided, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o6a = new TestOrder { SampleId = s6Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = true };
            var o7b = new TestOrder { SampleId = s7Id, SectionId = sectionBId, TestCode = chemCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = viewAllUserId, IsSuperseded = false };
            var o8a = new TestOrder { SampleId = s8Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o9a = new TestOrder { SampleId = s9Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o10a = new TestOrder { SampleId = s10Id, SectionId = sectionAId, TestCode = tymcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o11aAct = new TestOrder { SampleId = s11Id, SectionId = sectionAId, TestCode = tamcCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = false };
            var o11aSup = new TestOrder { SampleId = s11Id, SectionId = sectionAId, TestCode = tymcCode, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userAId, IsSuperseded = true };
            arrangeDb.TestOrders.AddRange(o1aAct, o1aSup, o1b, o2a, o3a, o4a, o4b, o5a, o6a, o7b, o8a, o9a, o10a, o11aAct, o11aSup);
            await arrangeDb.SaveChangesAsync();

            var s2Sub = t0.AddSeconds(432);              // 0.005d -> 0.00m (ToEven)
            var s2Rev = s2Sub.AddHours(3);               // 0.125d -> 0.12m (ToEven)
            var s2App = s2Rev.AddHours(15);              // 0.625d -> 0.62m (ToEven)

            arrangeDb.SampleSectionSignoffs.AddRange(
                new SampleSectionSignoff { SampleId = s1Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(2), ReviewedAt = t0.AddDays(3), ApprovedAt = t0.AddDays(4), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s1Id, SectionId = sectionBId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(7), ReviewedAt = t0.AddDays(8).AddHours(1), ApprovedAt = t0.AddDays(9).AddHours(1), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s2Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = s2Sub, ReviewedAt = s2Rev, ApprovedAt = s2App, ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s3Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(1).AddHours(12), ApprovedAt = t0.AddDays(2), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s4Id, SectionId = sectionBId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(1).AddHours(12), ApprovedAt = t0.AddDays(2), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s5Id, SectionId = sectionAId, Status = SectionSignoffStatus.Voided, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(1).AddHours(12), ApprovedAt = t0.AddDays(2), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s6Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(1), ReviewedAt = t0.AddDays(2), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s7Id, SectionId = sectionBId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddHours(12), ReviewedAt = t0.AddHours(18), ApprovedAt = t0.AddDays(1), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s8Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(9), ReviewedAt = t0.AddDays(9).AddHours(12), ApprovedAt = t0.AddDays(10), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s9Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddHours(6), ReviewedAt = t0.AddHours(3), ApprovedAt = t0.AddHours(12), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s10Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(7), ReviewedAt = t0.AddDays(7).AddHours(12), ApprovedAt = t0.AddDays(8), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = s11Id, SectionId = sectionAId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = t0.AddDays(6), ReviewedAt = t0.AddDays(6).AddHours(12), ApprovedAt = t0.AddDays(7), ApprovalDecision = ApprovalDecision.Approve });

            arrangeDb.Incubations.AddRange(
                // S1 Section A: 0.125d, 0.625d, plus 1.115d (96336s -> 1.12m) on superseded order (counted -> longest = 1.12m), open + media-challenge ignored.
                new Incubation { TestOrderId = o1aAct.Id, StepNumber = 1, StepName = "Inc1", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddHours(3) },
                new Incubation { TestOrderId = o1aAct.Id, StepNumber = 2, StepName = "Inc2", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddHours(15) },
                new Incubation { TestOrderId = o1aSup.Id, StepNumber = 1, StepName = "IncSup", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddSeconds(96336) },
                new Incubation { TestOrderId = o1aAct.Id, StepNumber = 3, StepName = "IncOpen", StageNumber = 1, StartedAt = t0, CompletedAt = null },
                new Incubation { TestOrderId = null, StepNumber = 1, StepName = "MediaChallenge", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddDays(10) },
                // S1 Section B: 15h = 0.625d -> 0.62m (ToEven).
                new Incubation { TestOrderId = o1b.Id, StepNumber = 1, StepName = "IncB", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddHours(15) },
                // S2 Section A: 96336s = 1.115d -> 1.12m (ToEven).
                new Incubation { TestOrderId = o2a.Id, StepNumber = 1, StepName = "IncS2", StageNumber = 1, StartedAt = t0, CompletedAt = t0.AddSeconds(96336) });

            await arrangeDb.SaveChangesAsync();

            (await arrangeDb.Samples.SingleAsync(x => x.Id == s5Id)).Status = SampleStatus.Voided;
            await arrangeDb.SaveChangesAsync();
        }

        await using (var assertDb = fixture.CreateDbContext(Time))
        {
            Assert.Equal(11, await assertDb.Samples.AsNoTracking().CountAsync(s => s.ControlNumber.StartsWith($"{tag}-")));
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var runner = Runner(actDb);
        var baseSpec = new ReportSpec
        {
            Dataset = "samples",
            Columns =
            [
                "sampleId", "controlNumber", "sectionId", "laboratory", "sampleTatDays",
                "testingDays", "incubationDays", "reviewDays", "approvalDays", "onTime"
            ],
            Filters = [new("controlNumber", ReportOperator.Contains, [$"{tag}-"])]
        };

        // 1. Section-A reader sees S1(A), S2(A), S3(A), S4(A), S8(A), S9(A), S10(A), S11(A) — excludes S5(voided), S6(superseded), S7(section B), S1(B), S4(B).
        var currentA = await runner.PreviewAsync(baseSpec, userAId);
        int[] expectedA = [s1Id, s2Id, s3Id, s4Id, s8Id, s9Id, s10Id, s11Id];
        // Rows come back in the dataset's stable sort (sample id ascending); look them up by id.
        Assert.Equal(expectedA.Order().ToArray(), currentA.Rows.Select(r => (int)r[0]!).ToArray());
        var rowA = currentA.Rows.ToDictionary(r => (int)r[0]!);

        // S1 Section A
        Assert.Equal(9.04m, rowA[s1Id][4]);
        Assert.Equal(2m, rowA[s1Id][5]);
        Assert.Equal(1.12m, rowA[s1Id][6]); // longest incubation (incl. superseded order)
        Assert.Equal(1m, rowA[s1Id][7]);
        Assert.Equal(1m, rowA[s1Id][8]);
        Assert.Equal(true, rowA[s1Id][9]);

        // S2 Section A — SQL half-to-even ties (0.125 -> 0.12, 0.005 -> 0.00, 1.115 -> 1.12, 0.125 -> 0.12, 0.625 -> 0.62)
        Assert.Equal(0.12m, rowA[s2Id][4]);
        Assert.Equal(0.00m, rowA[s2Id][5]);
        Assert.Equal(1.12m, rowA[s2Id][6]);
        Assert.Equal(0.12m, rowA[s2Id][7]);
        Assert.Equal(0.62m, rowA[s2Id][8]);
        Assert.Equal(true, rowA[s2Id][9]);

        // S3 Section A — no preparation -> OnTime is null, TestingDays is null
        Assert.Equal(2m, rowA[s3Id][4]);
        Assert.Null(rowA[s3Id][5]);
        Assert.Null(rowA[s3Id][9]);

        // S4 Section A — in testing, not submitted, not approved -> SampleTatDays null, OnTime null
        Assert.Null(rowA[s4Id][4]);
        Assert.Null(rowA[s4Id][9]);

        // S8 Section A — retest clone -> SampleTatDays null, per-lab stages and OnTime populated
        Assert.Null(rowA[s8Id][4]);
        Assert.Equal(1m, rowA[s8Id][5]);
        Assert.Equal(0.5m, rowA[s8Id][7]);
        Assert.Equal(0.5m, rowA[s8Id][8]);
        Assert.Equal(true, rowA[s8Id][9]);

        // S9 Section A — negative duration (-0.125d -> -0.12m symmetric half-to-even in SQL)
        Assert.Equal(-0.12m, rowA[s9Id][7]);
        Assert.Equal(0.38m, rowA[s9Id][8]);

        // S10 Section A — day 7 submitted with TYMC override (10m) vs CountTest default (5m) -> onTime = true
        Assert.Equal(true, rowA[s10Id][9]);

        // S11 Section A — day 6 submitted with active TAMC (5m default; future 15m ignored) + superseded TYMC (10m ignored) -> onTime = false
        Assert.Equal(false, rowA[s11Id][9]);

        // 2. ViewAll sees both laboratories on S1 and S4 with distinct per-lab stage times, plus S7(B).
        var viewAll = await runner.PreviewAsync(baseSpec, viewAllUserId);
        var s1Rows = viewAll.Rows.Where(r => (int)r[0]! == s1Id).ToList();
        Assert.Equal(2, s1Rows.Count);
        Assert.Equal(sectionAId, s1Rows[0][2]);
        Assert.Equal(true, s1Rows[0][9]);
        Assert.Equal(sectionBId, s1Rows[1][2]);
        Assert.Equal(9.04m, s1Rows[1][4]);  // whole-sample Sample.ApprovedAt
        Assert.Equal(7m, s1Rows[1][5]);     // Section B testingDays
        Assert.Equal(0.62m, s1Rows[1][6]);  // Section B incubation tie (0.625 -> 0.62)
        Assert.Equal(1.04m, s1Rows[1][7]);  // Section B reviewDays (25h)
        Assert.Equal(1m, s1Rows[1][8]);     // Section B approvalDays (24h)
        Assert.Equal(false, s1Rows[1][9]);  // Section B late (7d > 3d and 25h > 24h)

        var s4SectionB = viewAll.Rows.Single(r => (int)r[0]! == s4Id && (int)r[2]! == sectionBId);
        Assert.Null(s4SectionB[4]);         // Sample not yet approved -> SampleTatDays null
        Assert.Null(s4SectionB[9]);         // Sample not yet approved -> OnTime null

        // 3. IncludeHistory = true reveals voided S5 and superseded S6 with HistoryState labels.
        var historyA = await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, userAId);
        Assert.Equal(new[] { s1Id, s2Id, s3Id, s4Id, s5Id, s6Id, s8Id, s9Id, s10Id, s11Id }.Order().ToArray(), historyA.Rows.Select(r => (int)r[0]!).ToArray());
        Assert.Equal(SampleTurnaroundHistoryState.Voided, historyA.Rows.Single(r => (int)r[0]! == s5Id)[^1]);
        Assert.Equal(SampleTurnaroundHistoryState.Superseded, historyA.Rows.Single(r => (int)r[0]! == s6Id)[^1]);

        // 4. Grouped count respects section scope (excludes section B rows and voided/superseded rows by default).
        var groupedA = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "samples",
            GroupBy = ["category"],
            Aggregates = [new("sampleId", ReportFunction.Count)],
            Filters = [new("controlNumber", ReportOperator.Contains, [$"{tag}-"])]
        }, userAId);
        Assert.Equal(new object?[] { SampleCategory.FinishedProduct, 8 }, Assert.Single(groupedA.Rows));

        var groupedAll = await runner.PreviewAsync(new ReportSpec
        {
            Dataset = "samples",
            GroupBy = ["laboratory"],
            Aggregates = [new("sampleId", ReportFunction.Count)],
            Filters = [new("controlNumber", ReportOperator.Contains, [$"{tag}-"])],
            Sort = [new("laboratory")]
        }, viewAllUserId);
        Assert.Equal(2, groupedAll.Rows.Count);
        Assert.Equal(new object?[] { $"SmpA_{tag}", 8 }, groupedAll.Rows[0]);
        Assert.Equal(new object?[] { $"SmpB_{tag}", 3 }, groupedAll.Rows[1]);

        // 5. Zero-section user sees nothing even with IncludeHistory.
        Assert.Empty((await runner.PreviewAsync(baseSpec with { IncludeHistory = true }, zeroUserId)).Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-024")]
    public async Task Samples_dataset_resolves_profile_by_utc_date_under_non_utc_session_and_keeps_fractional_targets()
    {
        var tag = Tag();
        int sectionId, userId;
        int tzBeforeId, tzAfterId, fracOnTimeId, fracLateId;
        var t0 = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);
        var beforeUtcMidnight = new DateTime(2026, 10, 11, 23, 30, 0, DateTimeKind.Utc);
        var afterUtcMidnight = new DateTime(2026, 10, 12, 0, 30, 0, DateTimeKind.Utc);

        await using (var arrangeDb = fixture.CreateDbContext(Time))
        {
            sectionId = await CreateSectionAsync(arrangeDb, $"TzFrac_{tag}", $"TF{tag}", fixture.SeededDepartmentId);
            userId = await CreateUserAsync(arrangeDb, $"tf_{tag}", [sectionId], RoleType.Analyst);

            var causeId = await arrangeDb.CausesOfTesting.OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();
            var item = new Item
            {
                Name = $"ItemTF_{tag}", Code = $"TF{tag[..4]}", Category = SampleCategory.FinishedProduct,
                SopNumber = "SOP-1", IsActive = true
            };
            arrangeDb.Items.Add(item);

            var tzCode = $"TZ_{tag}";
            var fracCode = $"FRC_{tag}";
            arrangeDb.TestDefinitions.AddRange(
                new TestDefinition { Code = tzCode, DisplayName = "TZ", SectionId = sectionId, WorkflowType = WorkflowType.CountTest, IsActive = true },
                new TestDefinition { Code = fracCode, DisplayName = "FRAC", SectionId = sectionId, WorkflowType = WorkflowType.CountTest, IsActive = true });

            arrangeDb.WorkflowProfileVersions.AddRange(
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = tzCode, WorkUnits = 2m, TargetAnalystDays = 5m,
                    EffectiveFrom = new DateOnly(2026, 10, 11), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Oct 11 target", CreatedByUserId = userId, CreatedAt = t0
                },
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = tzCode, WorkUnits = 2m, TargetAnalystDays = 10m,
                    EffectiveFrom = new DateOnly(2026, 10, 12), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Oct 12 target", CreatedByUserId = userId, CreatedAt = t0
                },
                new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = fracCode, WorkUnits = 2m, TargetAnalystDays = 2.5m,
                    EffectiveFrom = new DateOnly(2026, 10, 1), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "Fractional 2.5d target", CreatedByUserId = userId, CreatedAt = t0
                });

            Sample MakeSample(string control, DateTime receivedAt, DateTime approvedAt) => new()
            {
                ReferenceNumber = $"R-{tag}-{control}",
                ControlNumber = $"{tag}-{control}",
                Category = SampleCategory.FinishedProduct,
                Item = item,
                BatchNumber = control,
                CauseOfTestingId = causeId,
                SampledBy = "Sampler",
                ReceivedByUserId = userId,
                ReceivedAt = receivedAt,
                Status = SampleStatus.Approved,
                ApprovalDecision = ApprovalDecision.Approve,
                ApprovedAt = approvedAt,
                ApprovedByUserId = userId
            };

            // Approved 23:30Z on Oct 11 (= 02:30+03 on Oct 12 in Asia/Riyadh): UTC date is Oct 11 -> 5d target -> day 7 is late (false).
            var tzBefore = MakeSample("TZ1", beforeUtcMidnight.AddDays(-8), beforeUtcMidnight);
            // Approved 00:30Z on Oct 12: UTC date is Oct 12 -> 10d target -> day 7 is on time (true).
            var tzAfter = MakeSample("TZ2", afterUtcMidnight.AddDays(-8), afterUtcMidnight);
            // Target 2.5d: submitted at 2.4d -> on time (true); submitted at 2.6d -> late (false).
            var fracOnTime = MakeSample("F1", t0, t0.AddDays(3));
            var fracLate = MakeSample("F2", t0, t0.AddDays(3));

            arrangeDb.Samples.AddRange(tzBefore, tzAfter, fracOnTime, fracLate);
            await arrangeDb.SaveChangesAsync();

            tzBeforeId = tzBefore.Id; tzAfterId = tzAfter.Id; fracOnTimeId = fracOnTime.Id; fracLateId = fracLate.Id;

            arrangeDb.SamplePreparations.AddRange(
                new SamplePreparation { SampleId = tzBeforeId, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userId, PreparedAt = beforeUtcMidnight.AddDays(-8) },
                new SamplePreparation { SampleId = tzAfterId, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userId, PreparedAt = afterUtcMidnight.AddDays(-8) },
                new SamplePreparation { SampleId = fracOnTimeId, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userId, PreparedAt = t0 },
                new SamplePreparation { SampleId = fracLateId, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = userId, PreparedAt = t0 });

            arrangeDb.TestOrders.AddRange(
                new TestOrder { SampleId = tzBeforeId, SectionId = sectionId, TestCode = tzCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userId, IsSuperseded = false },
                new TestOrder { SampleId = tzAfterId, SectionId = sectionId, TestCode = tzCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userId, IsSuperseded = false },
                new TestOrder { SampleId = fracOnTimeId, SectionId = sectionId, TestCode = fracCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userId, IsSuperseded = false },
                new TestOrder { SampleId = fracLateId, SectionId = sectionId, TestCode = fracCode, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = userId, IsSuperseded = false });

            var f1Sub = t0.AddDays(2.4);
            var f2Sub = t0.AddDays(2.6);
            arrangeDb.SampleSectionSignoffs.AddRange(
                new SampleSectionSignoff { SampleId = tzBeforeId, SectionId = sectionId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = beforeUtcMidnight.AddDays(-1), ReviewedAt = beforeUtcMidnight.AddHours(-12), ApprovedAt = beforeUtcMidnight, ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = tzAfterId, SectionId = sectionId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = afterUtcMidnight.AddDays(-1), ReviewedAt = afterUtcMidnight.AddHours(-12), ApprovedAt = afterUtcMidnight, ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = fracOnTimeId, SectionId = sectionId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = f1Sub, ReviewedAt = f1Sub.AddHours(6), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Approve },
                new SampleSectionSignoff { SampleId = fracLateId, SectionId = sectionId, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = f2Sub, ReviewedAt = f2Sub.AddHours(6), ApprovedAt = t0.AddDays(3), ApprovalDecision = ApprovalDecision.Approve });

            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext(Time);
        var conn = actDb.Database.GetDbConnection();
        await actDb.Database.OpenConnectionAsync();
        try
        {
            await using (var tzCmd = conn.CreateCommand())
            {
                tzCmd.CommandText = "SET TIME ZONE 'Asia/Riyadh';";
                await tzCmd.ExecuteNonQueryAsync();
            }

            var result = await Runner(actDb).PreviewAsync(new ReportSpec
            {
                Dataset = "samples",
                Columns = ["sampleId", "onTime"],
                Filters = [new("controlNumber", ReportOperator.Contains, [$"{tag}-"])]
            }, userId);

            Assert.Equal(4, result.Rows.Count);
            Assert.Equal(false, result.Rows.Single(r => (int)r[0]! == tzBeforeId)[1]);
            Assert.Equal(true, result.Rows.Single(r => (int)r[0]! == tzAfterId)[1]);
            Assert.Equal(true, result.Rows.Single(r => (int)r[0]! == fracOnTimeId)[1]);
            Assert.Equal(false, result.Rows.Single(r => (int)r[0]! == fracLateId)[1]);
        }
        finally
        {
            await using var resetCmd = conn.CreateCommand();
            resetCmd.CommandText = "RESET TIME ZONE;";
            await resetCmd.ExecuteNonQueryAsync();
            await actDb.Database.CloseConnectionAsync();
        }
    }

    private static string Tag() => Guid.NewGuid().ToString("N")[..8];

    private static ReportRunner Runner(MicroLimsDbContext db) => new(
        new ReportDatasetRegistry([new ResultsDataset(db), new SamplesTurnaroundDataset(db), new MediaDataset(db), new EquipmentDataset(db, Clock), new StockDataset(db, Clock), new QualityRecordsDataset(db)]),
        new UserSectionScopeService(db),
        Clock);

    private static async Task<int> CreateSectionAsync(MicroLimsDbContext db, string name, string code, int departmentId)
    {
        var section = new DocumentSection { Name = name, Code = code, DepartmentId = departmentId, IsActive = true };
        db.DocumentSections.Add(section);
        await db.SaveChangesAsync();
        return section.Id;
    }

    private async Task<int> CreateUserAsync(
        MicroLimsDbContext db, string username, int[] sectionIds, RoleType roleType, params string[] permissions)
    {
        var role = new Role { Name = $"Role_{username}", Type = roleType, IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        if (permissions.Length > 0)
        {
            var permIds = await db.Permissions.Where(p => permissions.Contains(p.Code)).Select(p => p.Id).ToListAsync();
            foreach (var permId in permIds)
                db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
        }

        var tag = username.Split('_')[^1];
        var user = new User { FullName = $"User {tag}", Username = username, PasswordHash = "hash", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        foreach (var sectionId in sectionIds)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sectionId });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static Material CreateMaterial(
        int sectionId, int userId, string name, string batch, MaterialType type, decimal remaining,
        MediaProduct? product = null, MaterialUnit unit = MaterialUnit.Gram, DateTime? expiry = null,
        string? code = null, ApprovalGateStatus? approval = null) => new()
        {
            SectionId = sectionId,
            MaterialType = type,
            MaterialName = name,
            ManufacturerName = "Merck",
            BatchNumber = batch,
            ReceivingDate = Now.UtcDateTime.AddDays(-5),
            ExpiryDate = expiry,
            Code = code,
            Location = "Shelf A",
            MediaProduct = product,
            QuantityReceived = remaining > 0 ? remaining : 10m,
            QuantityRemaining = remaining,
            Unit = unit,
            ApprovalStatus = approval,
            CreatedByUserId = userId,
            LastModifiedByUserId = userId,
            CreatedAt = Now.UtcDateTime.AddDays(-5),
            LastModifiedAt = Now.UtcDateTime.AddDays(-5)
        };
}
