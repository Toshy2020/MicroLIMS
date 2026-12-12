using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class LegacyReportExportValidationTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeProvider Time = new FixedClockProvider(Now);
    private static readonly ILabClock Clock = new FixedLabClock(Time, TimeZoneInfo.Utc);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("invalid")]
    [InlineData("PAGE")]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Legacy_results_pdf_and_selected_csv_refuse_invalid_mode_with_coded_400(string? mode)
    {
        await using var db = NewDb();
        var api = Controller(db, 1);
        var filters = new ResultRecordSearchRequest(null, null, null, null, null, null, null, null, null, null);

        var pdfEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportResults(new(filters, mode!, null), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, pdfEx.Code);

        var csvEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportSelectedCsv(new(filters, mode!, [1]), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, csvEx.Code);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Legacy_results_pdf_and_selected_csv_refuse_null_filters_with_coded_400()
    {
        await using var db = NewDb();
        var api = Controller(db, 1);

        var pdfEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportResults(new(null!, "page", null), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, pdfEx.Code);

        var csvEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportSelectedCsv(new(null!, "selected", [1]), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, csvEx.Code);

        var mediaEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportMedia(new(null!, null), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, mediaEx.Code);

        var strainsEx = await Assert.ThrowsAsync<BusinessRuleException>(
            () => api.ExportStrains(new(null!, null), default));
        Assert.Equal(MessageCodes.Reports.InvalidShape, strainsEx.Code);
    }

    [Theory]
    [InlineData("page")]
    [InlineData("selected")]
    [InlineData("all")]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Legacy_results_pdf_and_selected_csv_accept_all_three_modes(string mode)
    {
        await using var db = NewDb();
        db.DocumentSections.Add(new DocumentSection { Id = 1, Name = "Micro", Code = "MIC", DepartmentId = 1, IsActive = true });
        db.Users.Add(new User { Id = 1, FullName = "Test User", Username = "u1", Email = "u1@test.local", PasswordHash = "x" });
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = 1, DepartmentId = 1, SectionId = 1 });
        db.TestOrders.Add(new TestOrder { Id = 1, SampleId = 1, TestCode = "TAMC", SectionId = 1, CurrentStep = WorkflowStep.Waiting, Status = ApprovalStatus.Pending });
        db.ResultRecords.Add(new ResultRecord
        {
            Id = 10,
            SampleId = 1,
            TestOrderId = 1,
            SourceTable = "T",
            SourceId = 1,
            ReferenceNumber = "REF-10",
            Category = SampleCategory.FinishedProduct,
            SubjectName = "Loc A",
            TestCode = "TAMC",
            TestDisplayName = "TAMC",
            ResultEnteredAt = Now.UtcDateTime,
            ReportedValue = "5",
            ResultEnteredByUserId = 1,
            ResultEnteredByName = "Test User",
            SampleStatus = SampleStatus.Approved
        });
        await db.SaveChangesAsync();

        var api = Controller(db, 1);
        var filters = new ResultRecordSearchRequest(null, null, null, null, null, null, null, null, null, null);

        var pdf = Assert.IsType<FileContentResult>(await api.ExportResults(
            new(filters, mode, mode == "selected" ? [10] : null), default));
        Assert.Equal("application/pdf", pdf.ContentType);

        var csv = Assert.IsType<FileContentResult>(await api.ExportSelectedCsv(
            new(filters, mode, [10]), default));
        Assert.Equal("text/csv; charset=utf-8", csv.ContentType);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Kpi_pdf_without_workload_prints_not_included_sentence()
    {
        await using var db = NewDb();
        db.Users.Add(new User { Id = 1, FullName = "Test User", Username = "u1", Email = "u1@test.local", PasswordHash = "x" });
        await db.SaveChangesAsync();

        var scope = new UserSectionScopeService(db);
        var audit = new DataExportAuditService(db, Time);
        var writer = new LegacyReportWriter(new PdfGenerator(), audit, db, Clock);
        var profiles = new WorkflowProfileService(db, new ElectronicSignatureService(db, Time), new AuditEventService(db, null!, Time), Time);
        var controller = new KpiExportController(
            new KpiDashboardService(db, new KpiRegistry([]), scope, Time),
            new AnalystWorkloadService(db, profiles, scope, Time),
            writer)
        {
            ControllerContext = Context(1)
        };

        var file = Assert.IsType<FileContentResult>(await controller.Export(
            new(new(2026, 12, 1), new(2026, 12, 8), null, null, null, null, IncludeWorkload: false), default));
        using var pdf = PdfDocument.Open(file.FileContents);
        var text = string.Join(" ", pdf.GetPages().Select(p => p.Text));
        Assert.Contains("Workload is not included in this report.", text);
        Assert.DoesNotContain("Workload could not be loaded.", text);
    }

    private static MicroLimsDbContext NewDb() =>
        new(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    private static LegacyReportExportsController Controller(MicroLimsDbContext db, int userId)
    {
        var audit = new DataExportAuditService(db, Time);
        return new(
            new ReportingQueryService(db, Time),
            new MediaGptReportService(db, LabClock.Default),
            new ReferenceStrainReportService(db),
            new UserSectionScopeService(db),
            new LegacyReportWriter(new PdfGenerator(), audit, db, Clock),
            audit,
            Clock)
        {
            ControllerContext = Context(userId)
        };
    }

    private static ControllerContext Context(int userId) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, userId.ToString(CultureInfo.InvariantCulture))], "Test"))
        }
    };

    private sealed class FixedClockProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class FixedLabClock(TimeProvider time, TimeZoneInfo zone) : ILabClock
    {
        public DateTimeOffset UtcNow => time.GetUtcNow();
        public TimeZoneInfo LabTimeZone => zone;
        public DateOnly LabToday => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(UtcNow, LabTimeZone).Date);
        public DateTime ToLabLocal(DateTime utcDateTime) => TimeZoneInfo.ConvertTimeFromUtc(utcDateTime, LabTimeZone);
    }
}
