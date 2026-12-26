using System.Globalization;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Application.Services.Spc;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class LegacyExportPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeProvider Time = new FixedTimeProvider(Now);
    private static readonly LabClock Clock = new(Time, TimeZoneInfo.Utc);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Results_pdf_exports_only_scoped_rows_and_logs_before_return()
    {
        var world = await SeedResults();
        var filters = ResultsFilters(world.Suffix);
        await using (var db = fixture.CreateDbContext())
        {
            var api = Legacy(db, world.AnalystAId);
            var file = Assert.IsType<FileContentResult>(await api.ExportResults(new(filters, "all", null), default));
            AssertPdf(file, $"REF-A-{world.Suffix}", $"REF-B-{world.Suffix}");
        }
        await AssertLog(world.AnalystAId, "ResultsPdf", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Results_pdf_all_mode_over_cap_is_refused_and_logs_nothing()
    {
        var world = await SeedResults(extraOwnCount: 2);
        var filters = ResultsFilters(world.Suffix);
        await using (var db = fixture.CreateDbContext())
        {
            var api = new LegacyReportExportsController(
                new ReportingQueryService(db), new MediaGptReportService(db, LabClock.Default), new ReferenceStrainReportService(db),
                new UserSectionScopeService(db), Writer(db), new DataExportAuditService(db, Time), Clock)
            {
                ControllerContext = Context(world.AnalystAId),
                MaxResultsExportRows = 1
            };
            Assert.Equal(ReportingController.MaxExportRows, Legacy(db, world.AnalystAId).MaxResultsExportRows);
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(
                () => api.ExportResults(new(filters, "all", null), default));
            Assert.Equal(MessageCodes.Reports.RowLimit, refusal.Code);
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == world.AnalystAId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Selected_csv_keeps_existing_log_and_refuses_foreign_ids()
    {
        var world = await SeedResults();
        await using (var db = fixture.CreateDbContext())
        {
            var ids = await db.ResultRecords.AsNoTracking().Where(r => r.TestCode == world.Suffix).OrderBy(r => r.ReferenceNumber)
                .Select(r => r.Id).ToArrayAsync();
            var api = Legacy(db, world.AnalystAId);
            var request = new ResultsPdfRequest(ResultsFilters(world.Suffix), "selected", ids);
            Assert.IsType<ForbidResult>(await api.ExportSelectedCsv(request, default));
            var file = Assert.IsType<FileContentResult>(await api.ExportSelectedCsv(request with { RecordIds = [ids[0]] }, default));
            var csv = Encoding.UTF8.GetString(file.FileContents);
            Assert.StartsWith("\ufeffExported by", csv);
            Assert.Contains("Export ID", csv);
            Assert.Contains($"REF-A-{world.Suffix}", csv);
            Assert.DoesNotContain($"REF-B-{world.Suffix}", csv);
        }
        await AssertLog(world.AnalystAId, "ListCsv:reports.results", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Selected_results_pdf_and_csv_export_ids_beyond_first_page_and_refuse_missing_or_foreign_ids()
    {
        var world = await SeedResults(extraOwnCount: 27);
        int[] ownIds;
        int foreignId;
        await using (var readDb = fixture.CreateDbContext())
        {
            var all = await readDb.ResultRecords.AsNoTracking().Where(r => r.TestCode == world.Suffix)
                .OrderBy(r => r.Id).Select(r => new { r.Id, r.ReferenceNumber }).ToListAsync();
            ownIds = all.Where(r => !r.ReferenceNumber.StartsWith("REF-B", StringComparison.Ordinal)).Select(r => r.Id).ToArray();
            foreignId = all.First(r => r.ReferenceNumber.StartsWith("REF-B", StringComparison.Ordinal)).Id;
        }

        var beyondPageIds = new[] { ownIds[0], ownIds[^2], ownIds[^1] };
        var filters = ResultsFilters(world.Suffix);
        await using (var db = fixture.CreateDbContext())
        {
            var api = Legacy(db, world.AnalystAId);
            var emptyPdf = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportResults(new(filters, "selected", []), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, emptyPdf.Code);
            var emptyCsv = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportSelectedCsv(new(filters, "selected", null), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, emptyCsv.Code);
            Assert.IsType<ForbidResult>(await api.ExportResults(new(filters, "selected", [ownIds[0], foreignId]), default));

            var pdf = Assert.IsType<FileContentResult>(await api.ExportResults(new(filters, "selected", beyondPageIds), default));
            AssertPdf(pdf, $"REF-AX27-{world.Suffix}", $"REF-B-{world.Suffix}");
            using (var doc = PdfDocument.Open(pdf.FileContents))
            {
                var text = string.Join(" ", doc.GetPages().Select(p => p.Text));
                Assert.Contains($"REF-A-{world.Suffix}", text);
                Assert.Contains($"REF-AX26-{world.Suffix}", text);
            }

            var csvFile = Assert.IsType<FileContentResult>(await api.ExportSelectedCsv(new(filters, "selected", beyondPageIds), default));
            var csv = Encoding.UTF8.GetString(csvFile.FileContents);
            Assert.Contains($"REF-A-{world.Suffix}", csv);
            Assert.Contains($"REF-AX26-{world.Suffix}", csv);
            Assert.Contains($"REF-AX27-{world.Suffix}", csv);
        }

        await AssertLog(world.AnalystAId, "ResultsPdf", world.Suffix, 3);
        await AssertLog(world.AnalystAId, "ListCsv:reports.results", world.Suffix, 3);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Legacy_export_whose_pdf_render_fails_logs_nothing()
    {
        var world = await SeedResults();
        await using (var db = fixture.CreateDbContext())
        {
            var writer = new LegacyReportWriter(new FailingPdfGenerator(), new DataExportAuditService(db, Time), db, Clock);
            var api = new LegacyReportExportsController(
                new ReportingQueryService(db), new MediaGptReportService(db, LabClock.Default), new ReferenceStrainReportService(db),
                new UserSectionScopeService(db), writer, new DataExportAuditService(db, Time), Clock)
                { ControllerContext = Context(world.AnalystAId) };
            await Assert.ThrowsAsync<InvalidOperationException>(
                () => api.ExportResults(new(ResultsFilters(world.Suffix), "all", null), default));
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == world.AnalystAId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Media_pdf_exports_only_scoped_lots_and_logs_before_return()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        await using (var db = fixture.CreateDbContext())
        {
            var file = Assert.IsType<FileContentResult>(await Legacy(db, world.AnalystAId)
                .ExportMedia(new(new MediaGptSearchRequest(Search: world.Suffix), null), default));
            AssertPdf(file, $"LOT-A-{world.Suffix}", $"LOT-B-{world.Suffix}");
        }
        await AssertLog(world.AnalystAId, "MediaGptPdf", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Media_pdf_selected_exports_ids_beyond_first_page_and_refuses_missing_or_foreign_ids()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        var extraIds = new List<int>();
        await using (var seedDb = fixture.CreateDbContext())
        {
            var extras = Enumerable.Range(1, 26).Select(i => new Media
            {
                MaterialId = world.MaterialAId,
                LotNumber = $"LOT-AX{i}-{world.Suffix}",
                IsReleasedForUse = true,
                Status = MediaStatus.Active,
                ApprovalStatus = ApprovalGateStatus.Approved,
                PreparedByUserId = world.AnalystAId,
                PreparedAt = Now.UtcDateTime.AddMinutes(-i),
                ExpiryDate = Now.UtcDateTime.AddDays(30)
            }).ToList();
            seedDb.Media.AddRange(extras);
            await seedDb.SaveChangesAsync();
            extraIds.AddRange(extras.Select(e => e.Id));
        }

        var selectedIds = new[] { world.MediaAId, extraIds[^2], extraIds[^1] };
        var filters = new MediaGptSearchRequest(Search: world.Suffix);
        await using (var db = fixture.CreateDbContext())
        {
            var api = Legacy(db, world.AnalystAId);
            var empty = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportMedia(new(filters, [], "selected"), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, empty.Code);
            var nullSelected = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportMedia(new(filters, null, "selected"), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, nullSelected.Code);
            var emptyImplicit = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportMedia(new(filters, []), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, emptyImplicit.Code);

            Assert.IsType<ForbidResult>(await api.ExportMedia(new(filters, [world.MediaAId, world.MediaBId]), default));
            Assert.IsType<ForbidResult>(await api.ExportMedia(new(filters, [world.MediaAId, -1], "selected"), default));
            Assert.False(await db.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == world.AnalystAId));

            var file = Assert.IsType<FileContentResult>(await api.ExportMedia(new(filters, selectedIds, "selected"), default));
            AssertPdf(file, $"LOT-AX26-{world.Suffix}", $"LOT-B-{world.Suffix}");
            using var doc = PdfDocument.Open(file.FileContents);
            var text = string.Join(" ", doc.GetPages().Select(p => p.Text));
            Assert.Contains($"LOT-A-{world.Suffix}", text);
            Assert.Contains($"LOT-AX25-{world.Suffix}", text);
        }

        await AssertLog(world.AnalystAId, "MediaGptPdf", world.Suffix, 3);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Reference_strains_pdf_exports_only_scoped_batches_and_logs_before_return()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        await using (var db = fixture.CreateDbContext())
        {
            var file = Assert.IsType<FileContentResult>(await Legacy(db, world.AnalystAId)
                .ExportStrains(new(new ReferenceStrainSearchRequest(Search: world.Suffix), null), default));
            AssertPdf(file, $"CRYO-A-{world.Suffix}", $"CRYO-B-{world.Suffix}");
        }
        await AssertLog(world.AnalystAId, "ReferenceStrainPdf", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Reference_strains_pdf_selected_exports_ids_beyond_first_page_and_refuses_missing_or_foreign_ids()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        var extraIds = new List<int>();
        await using (var seedDb = fixture.CreateDbContext())
        {
            var organismId = await seedDb.Cryovials.AsNoTracking().Where(c => c.Id == world.CryovialAId).Select(c => c.OrganismId).SingleAsync();
            var extras = Enumerable.Range(1, 26).Select(i => new Cryovial
            {
                MaterialId = world.MaterialAId,
                Code = $"CRYO-AX{i}-{world.Suffix}",
                OrganismId = organismId,
                OrganismNameSnapshot = $"Test Strain {world.Suffix}",
                ManufacturerName = "BioTest",
                PreparedAt = Now.UtcDateTime.AddMinutes(-i),
                ExpiryDate = Now.UtcDateTime.AddDays(30),
                NumberOfVialsPrepared = 5,
                VialsRemaining = 5,
                PreparedByUserId = world.AnalystAId,
                ApprovalStatus = ApprovalGateStatus.Approved
            }).ToList();
            seedDb.Cryovials.AddRange(extras);
            await seedDb.SaveChangesAsync();
            extraIds.AddRange(extras.Select(e => e.Id));
        }

        var selectedIds = new[] { world.CryovialAId, extraIds[^2], extraIds[^1] };
        var filters = new ReferenceStrainSearchRequest(Search: world.Suffix);
        await using (var db = fixture.CreateDbContext())
        {
            var api = Legacy(db, world.AnalystAId);
            var empty = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportStrains(new(filters, [], "selected"), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, empty.Code);
            var nullSelected = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportStrains(new(filters, null, "selected"), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, nullSelected.Code);
            var emptyImplicit = await Assert.ThrowsAsync<BusinessRuleException>(() => api.ExportStrains(new(filters, []), default));
            Assert.Equal(MessageCodes.Reports.RecordIdsRequired, emptyImplicit.Code);

            Assert.IsType<ForbidResult>(await api.ExportStrains(new(filters, [world.CryovialAId, world.CryovialBId]), default));
            Assert.IsType<ForbidResult>(await api.ExportStrains(new(filters, [world.CryovialAId, -1], "selected"), default));
            Assert.False(await db.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == world.AnalystAId));

            var file = Assert.IsType<FileContentResult>(await api.ExportStrains(new(filters, selectedIds, "selected"), default));
            AssertPdf(file, $"CRYO-AX26-{world.Suffix}", $"CRYO-B-{world.Suffix}");
            using var doc = PdfDocument.Open(file.FileContents);
            var text = string.Join(" ", doc.GetPages().Select(p => p.Text));
            Assert.Contains($"CRYO-A-{world.Suffix}", text);
            Assert.Contains($"CRYO-AX25-{world.Suffix}", text);
        }

        await AssertLog(world.AnalystAId, "ReferenceStrainPdf", world.Suffix, 3);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Control_chart_csv_exports_scoped_points_and_logs_before_return()
    {
        var world = await SeedResults();
        await using (var db = fixture.CreateDbContext())
        {
            var api = Charts(db, world.AnalystAId);
            var file = Assert.IsType<FileContentResult>(await api.ExportPoints(
                new(world.Suffix, "Location A", SampleCategory.FinishedProduct, null, null, null, null, false, new()), default));
            Assert.True(file.FileContents.AsSpan().StartsWith(Encoding.UTF8.GetPreamble()));
            var csv = Encoding.UTF8.GetString(file.FileContents);
            Assert.Contains("# Report name: Control chart", csv);
            Assert.Contains("# Filters:", csv);
            Assert.Contains("# Run by:", csv);
            Assert.Contains("# Run time:", csv);
            Assert.Contains("# Row count: 1", csv);
            Assert.Contains("In calculation", csv);
            Assert.Contains($"REF-A-{world.Suffix}", csv);
            Assert.DoesNotContain($"REF-B-{world.Suffix}", csv);
            var lines = csv.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
            var header = Assert.Single(lines, l => l.Contains("In calculation")).Split(',');
            Assert.Equal(["P95", "P99", "Percentile basis"], header[^3..].Select(h => h.Trim('"')));
            // One result: both percentiles are that result.
            var row = Assert.Single(lines, l => l.Contains($"REF-A-{world.Suffix}")).Split(',').Select(v => v.Trim('"')).ToArray();
            var plotted = row[Array.FindIndex(header, h => h.Trim('"') == "Plotted value")];
            Assert.Equal([plotted, plotted, "1 result(s); P95 and P99 are close to the highest result"], row[^3..]);
        }
        await AssertLog(world.AnalystAId, "ControlChartCsv", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Limit_review_csv_exports_scoped_locations_and_logs_before_return()
    {
        var world = await SeedResults();
        await using (var db = fixture.CreateDbContext())
        {
            var api = Charts(db, world.AnalystAId);
            var file = Assert.IsType<FileContentResult>(await api.ExportReview(
                new(world.Suffix, SampleCategory.FinishedProduct, null, null, false, new()), default));
            Assert.True(file.FileContents.AsSpan().StartsWith(Encoding.UTF8.GetPreamble()));
            var csv = Encoding.UTF8.GetString(file.FileContents);
            Assert.Contains("# Report name: Control chart limit review", csv);
            Assert.Contains("# Row count: 1", csv);
            Assert.Contains("Location A", csv);
            Assert.DoesNotContain("Foreign location", csv);
        }
        await AssertLog(world.AnalystAId, "ControlChartLimitReviewCsv", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Control_chart_csv_neutralises_formula_subject_name_and_includes_header()
    {
        var world = await SeedResults(ownSubjectName: "=SUM(A1:A2)");
        await using (var db = fixture.CreateDbContext())
        {
            var api = Charts(db, world.AnalystAId);
            var reviewFile = Assert.IsType<FileContentResult>(await api.ExportReview(
                new(world.Suffix, SampleCategory.FinishedProduct, null, null, false, new()), default));
            var reviewCsv = Encoding.UTF8.GetString(reviewFile.FileContents);
            Assert.Contains("# Report name: Control chart limit review", reviewCsv);
            Assert.Contains("# Row count: 1", reviewCsv);
            Assert.Contains("'=SUM(A1:A2)", reviewCsv);

            var pointsFile = Assert.IsType<FileContentResult>(await api.ExportPoints(
                new(world.Suffix, "=SUM(A1:A2)", SampleCategory.FinishedProduct, null, null, null, null, false, new()), default));
            var pointsCsv = Encoding.UTF8.GetString(pointsFile.FileContents);
            Assert.Contains("# Report name: Control chart", pointsCsv);
            Assert.Contains("Subject: =SUM(A1:A2)", pointsCsv);
            Assert.Contains($"REF-A-{world.Suffix}", pointsCsv);
        }
        await AssertLog(world.AnalystAId, "ControlChartLimitReviewCsv", world.Suffix, 1);
        await AssertLog(world.AnalystAId, "ControlChartCsv", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Kpi_pdf_enforces_own_workload_without_team_permission_and_logs_before_return()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        await using (var db = fixture.CreateDbContext())
        {
            var scope = new UserSectionScopeService(db);
            var audit = Audit(db);
            var signature = new ElectronicSignatureService(db, Time);
            var profiles = new WorkflowProfileService(db, signature, audit, Time);
            var viewer = world.AnalystAId;
            var api = new KpiExportController(new KpiDashboardService(db, new KpiRegistry([]), scope, Time),
                new AnalystWorkloadService(db, profiles, scope, Time), Writer(db))
                { ControllerContext = Context(viewer) };
            var request = new KpiPdfRequest(new(2026, 12, 1), new(2026, 12, 8), null, null, world.Suffix, world.AnalystBId);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => api.Export(request, default));
            var file = Assert.IsType<FileContentResult>(await api.Export(request with { AnalystId = null }, default));
            AssertPdf(file, $"Analyst A {world.Suffix}", $"Analyst B {world.Suffix}");
            using var pdf = PdfDocument.Open(file.FileContents);
            Assert.Contains("Showing the viewer's own numbers only", string.Join(" ", pdf.GetPages().Select(p => p.Text)));
        }
        await AssertLog(world.AnalystAId, "KpiPdf", world.Suffix, 1);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Kpi_pdf_when_workload_unavailable_writes_fixed_server_sentence()
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        await using (var db = fixture.CreateDbContext())
        {
            var scope = new UserSectionScopeService(db);
            var audit = Audit(db);
            var signature = new ElectronicSignatureService(db, Time);
            var profiles = new WorkflowProfileService(db, signature, audit, Time);
            var api = new KpiExportController(new KpiDashboardService(db, new KpiRegistry([]), scope, Time),
                new AnalystWorkloadService(db, profiles, scope, Time), Writer(db))
                { ControllerContext = Context(world.AnalystAId) };
            var file = Assert.IsType<FileContentResult>(await api.Export(
                new(new(2026, 12, 1), new(2026, 12, 8), null, null, world.Suffix, null, IncludeWorkload: false), default));
            using var pdf = PdfDocument.Open(file.FileContents);
            Assert.Contains("Workload is not included in this report.", string.Join(" ", pdf.GetPages().Select(p => p.Text)));
        }
        await AssertLog(world.AnalystAId, "KpiPdf", world.Suffix, 0);
    }

    private async Task<QaScopeTestSeed.World> SeedResults(int extraOwnCount = 0, string ownSubjectName = "Location A")
    {
        var world = await QaScopeTestSeed.SeedWorldAsync(fixture);
        await using var db = fixture.CreateDbContext();
        db.TestDefinitions.Add(new TestDefinition
        {
            Code = world.Suffix, DisplayName = world.Suffix, SectionId = world.SectionAId,
            WorkflowType = WorkflowType.CountTest, IsActive = true
        });
        db.ResultRecords.AddRange(
            Row(world.SampleAId, world.OrderAId, world.AnalystAId, 1, "A", ownSubjectName),
            Row(world.SampleBId, world.OrderBId, world.AnalystBId, 2, "B", "Location A"),
            Row(world.SampleBId, world.OrderBId, world.AnalystBId, 3, "B2", "Foreign location"));
        for (var i = 1; i <= extraOwnCount; i++)
            db.ResultRecords.Add(Row(world.SampleAId, world.OrderAId, world.AnalystAId, 100 + i, $"AX{i}", ownSubjectName));
        await db.SaveChangesAsync();
        return world;

        ResultRecord Row(int sample, int order, int user, int source, string marker, string subject) => new()
        {
            SampleId = sample, TestOrderId = order, SourceId = source, SourceTable = $"Legacy-{world.Suffix}",
            Category = SampleCategory.FinishedProduct, ReferenceNumber = $"REF-{marker}-{world.Suffix}",
            SubjectName = subject, TestCode = world.Suffix, TestDisplayName = world.Suffix, ResultEnteredAt = Now.UtcDateTime,
            NumericValue = source, ReportedValue = source.ToString(CultureInfo.InvariantCulture), Unit = "U",
            ResultEnteredByUserId = user, ResultEnteredByName = "Export fixture", SampleStatus = SampleStatus.Approved
        };
    }

    private static ResultRecordSearchRequest ResultsFilters(string code) => new(null, null, code, null, null, null, null, null, null, null);
    private LegacyReportExportsController Legacy(MicroLimsDbContext db, int userId) =>
        new(new ReportingQueryService(db), new MediaGptReportService(db, LabClock.Default), new ReferenceStrainReportService(db),
            new UserSectionScopeService(db), Writer(db), new DataExportAuditService(db, Time), Clock)
            { ControllerContext = Context(userId) };

    private ControlChartExportsController Charts(MicroLimsDbContext db, int userId) =>
        new(new ControlChartService(db, new ElectronicSignatureService(db, Time), Audit(db)),
            new UserSectionScopeService(db), new DataExportAuditService(db, Time), Clock) { ControllerContext = Context(userId) };

    private AuditEventService Audit(MicroLimsDbContext db) => new(db, fixture.CreateSequenceHelper(db), Time);
    private static LegacyReportWriter Writer(MicroLimsDbContext db) => new(new PdfGenerator(), new DataExportAuditService(db, Time), db, Clock);
    private static ControllerContext Context(int userId) => new()
    {
        HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, userId.ToString(CultureInfo.InvariantCulture))], "Test")) }
    };

    private sealed class FailingPdfGenerator : IPdfGenerator
    {
        public Task<byte[]> GenerateReportAsync(ReportDocument document) =>
            throw new InvalidOperationException("PDF render failed.");
        public Task<byte[]> GenerateCertificateAsync(CertificateOfAnalysisDto certificate) =>
            throw new NotSupportedException();
    }

    private static void AssertPdf(FileContentResult file, string own, string foreign)
    {
        using var pdf = PdfDocument.Open(file.FileContents);
        var text = string.Join(" ", pdf.GetPages().Select(p => p.Text));
        Assert.Contains(own, text);
        Assert.DoesNotContain(foreign, text);
        Assert.True(pdf.GetPage(1).Width > pdf.GetPage(1).Height);
    }

    private async Task AssertLog(int user, string type, string filter, int count)
    {
        await using var db = fixture.CreateDbContext();
        var log = await db.DataExportLogs.AsNoTracking().SingleAsync(l => l.UserId == user && l.ExportType == type);
        Assert.Contains(filter, log.FilterJson);
        Assert.Equal(Now.UtcDateTime, log.ExportedAt);
        Assert.Equal(count, log.RowCount);
        Assert.Contains(filter, log.UserName);
    }
}
