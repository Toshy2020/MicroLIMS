using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using ClosedXML.Excel;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Json;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Reports;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ReportBuilderPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeProvider Time = new FixedTimeProvider(Now);
    private static readonly LabClock Clock = new(Time, TimeZoneInfo.Utc);
    private sealed record Seeded(int UserId, int SectionId, string Tag);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    [Trait("Requirement", "FS-RPT-013")]
    public async Task Grouped_counts_respect_scope()
    {
        var seed = await SeedAsync(2, includeForeign: true);
        await using var db = fixture.CreateDbContext();
        var spec = Spec(seed) with
        {
            GroupBy = ["testCode", "unit"],
            Aggregates = Enum.GetValues<ReportFunction>().Select(fn => new ReportAggregate("numericValue", fn)).ToArray()
        };
        var result = await Runner(db).PreviewAsync(spec, seed.UserId);
        Assert.Equal(new object?[] { "Test 1", "U", 2, 4m, 2m, 2m, 2m }, Assert.Single(result.Rows));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    public Task Superseded_results_are_excluded_by_default_and_labelled_when_included() =>
        AssertHistoryStateAsync("Superseded row", ResultHistoryState.Superseded);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    public Task Voided_results_are_excluded_by_default_and_labelled_when_included() =>
        AssertHistoryStateAsync("Voided row", ResultHistoryState.Voided);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    public Task Invalidated_results_are_excluded_by_default_and_labelled_when_included() =>
        AssertHistoryStateAsync("Invalidated row", ResultHistoryState.Invalidated);

    private async Task AssertHistoryStateAsync(string label, ResultHistoryState state)
    {
        var seed = await SeedAsync(1, history: true);
        await using var db = fixture.CreateDbContext();
        var runner = Runner(db);
        var active = await runner.PreviewAsync(Spec(seed), seed.UserId);
        Assert.Equal("Current row", Assert.Single(active.Rows)[0]);
        Assert.DoesNotContain(active.Columns, column => column.Key == "historyState");
        var all = await runner.PreviewAsync(Spec(seed) with { IncludeHistory = true }, seed.UserId);
        Assert.Equal("historyState", all.Columns[^1].Key);
        Assert.Equal(state, Assert.Single(all.Rows, row => Equals(row[0], label))[1]);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    public async Task History_state_precedence_and_group_labels()
    {
        var seed = await SeedAsync(1, history: true);
        await using var db = fixture.CreateDbContext();
        var runner = Runner(db);
        var all = await runner.PreviewAsync(Spec(seed) with { IncludeHistory = true }, seed.UserId);
        Assert.Equal("historyState", all.Columns[^1].Key);
        var states = all.Rows.ToDictionary(row => Assert.IsType<string>(row[0]), row => Assert.IsType<ResultHistoryState>(row[1]));
        Assert.Equal(6, states.Count);
        Assert.Equal(ResultHistoryState.Current, states["Current row"]);
        Assert.Equal(ResultHistoryState.Superseded, states["Superseded row"]);
        Assert.Equal(ResultHistoryState.Voided, states["Voided row"]);
        Assert.Equal(ResultHistoryState.Invalidated, states["Invalidated row"]);
        Assert.Equal(ResultHistoryState.Voided, states["Voided and superseded row"]);
        Assert.Equal(ResultHistoryState.Invalidated, states["Invalidated and superseded row"]);

        var grouped = await runner.PreviewAsync(Spec(seed) with
        {
            IncludeHistory = true, GroupBy = ["unit"], Aggregates = [new("reportedValue", ReportFunction.Count)]
        }, seed.UserId);
        var group = Assert.Single(grouped.Rows);
        Assert.Equal(6, group[1]);
        var label = Assert.IsType<string>(group[2]);
        Assert.All(Enum.GetNames<ResultHistoryState>(), state => Assert.Contains(state, label));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-014")]
    public async Task Preview_limits_rows_and_groups_to_100()
    {
        var seed = await SeedAsync(103, distinctTests: true);
        await using var db = fixture.CreateDbContext();
        var runner = Runner(db);
        var spec = Spec(seed) with { Sort = [new("id")] };
        var rows = await runner.PreviewAsync(spec, seed.UserId);
        Assert.Equal(100, rows.Rows.Count);
        Assert.Equal("Current row", rows.Rows[0][0]);
        Assert.Equal("Current row 100", rows.Rows[^1][0]);
        var groups = await runner.PreviewAsync(spec with { GroupBy = ["testCode"], Sort = [] }, seed.UserId);
        Assert.Equal(100, groups.Rows.Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-013")]
    public async Task Generated_sql_has_no_user_strings()
    {
        var seed = await SeedAsync(1);
        await using var db = fixture.CreateDbContext();
        var filterText = seed.Tag + " 'literal'";
        var spec = Spec(seed) with { Filters = [new("subjectName", ReportOperator.Contains, [filterText])] };
        IReportDataset dataset = new ResultsDataset(db);
        // Provider annotations may print a bound parameter value as a comment. Inspect the SQL statement itself.
        var sql = string.Join('\n', dataset.Compile(new ReportPrincipal(seed.UserId, [seed.SectionId]), spec, Clock)
            .Query.ToQueryString().Split('\n').Where(line => !line.TrimStart().StartsWith("--", StringComparison.Ordinal)));
        Assert.Contains("@", sql);
        Assert.DoesNotContain(filterText, sql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(seed.Tag, sql, StringComparison.OrdinalIgnoreCase);
        Assert.Empty((await Runner(db).PreviewAsync(spec, seed.UserId)).Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Over_limit_and_failed_render_do_not_log()
    {
        var seed = await SeedAsync(2);
        await using (var db = fixture.CreateDbContext())
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(
                () => Exporter(db, 1, new CsvReportExporter()).ExportAsync(Spec(seed), "csv", seed.UserId));
            Assert.Equal(MessageCodes.Reports.RowLimit, refusal.Code);
            Assert.Equal("Narrow the filters to 1 rows or fewer.", refusal.Message);
            await Assert.ThrowsAsync<InvalidOperationException>(
                () => Exporter(db, 2, new FailedExporter()).ExportAsync(Spec(seed), "csv", seed.UserId));
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == seed.UserId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-013")]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Builder_pdf_export_with_count_per_test_bar_chart()
    {
        var seed = await SeedAsync(2);
        var spec = new ReportSpec
        {
            Dataset = "results",
            GroupBy = ["testCode"],
            Aggregates = [new("reportedValue", ReportFunction.Count)],
            Filters = [new("subjectName", ReportOperator.Eq, [seed.Tag])],
            Chart = new(ReportChartType.Bar, "testCode", "Count:reportedValue")
        };
        await using (var db = fixture.CreateDbContext())
        {
            var file = await Exporter(db, 10, new PdfReportExporter(new PdfGenerator())).ExportAsync(spec, "pdf", seed.UserId);
            using var pdf = PdfDocument.Open(file.Content);
            var text = string.Join(" ", pdf.GetPages().Select(p => p.Text));
            Assert.Contains("Test 1", text);
            Assert.Contains("CHART VALUES", text);
            Assert.NotEmpty(pdf.GetPages().SelectMany(p => p.GetImages()));
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.Equal(1, await assertDb.DataExportLogs.AsNoTracking()
            .Where(l => l.UserId == seed.UserId && l.ExportType == "Report:pdf")
            .Select(l => l.RowCount)
            .SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    public async Task Sections_view_all_sees_all_sections_and_zero_section_user_sees_none()
    {
        var seed = await SeedAsync(1, includeForeign: true);
        int viewAllUserId;
        int zeroSectionUserId;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var tag = Guid.NewGuid().ToString("N")[..10];
            var viewAllRole = new Role { Name = $"ViewAll {tag}", Type = RoleType.Qa, IsActive = true };
            var zeroRole = new Role { Name = $"Zero {tag}", Type = RoleType.Analyst, IsActive = true };
            var viewAllPermission = await arrangeDb.Permissions.SingleAsync(p => p.Code == PermissionConstants.SectionsViewAll);
            arrangeDb.AddRange(viewAllRole, zeroRole);
            await arrangeDb.SaveChangesAsync();
            arrangeDb.RolePermissions.Add(new RolePermission { RoleId = viewAllRole.Id, PermissionId = viewAllPermission.Id });
            var viewAllUser = new User { FullName = $"ViewAll {tag}", Username = $"va_{tag}", PasswordHash = "test", RoleId = viewAllRole.Id, IsActive = true };
            var zeroUser = new User { FullName = $"Zero {tag}", Username = $"z_{tag}", PasswordHash = "test", RoleId = zeroRole.Id, IsActive = true };
            arrangeDb.AddRange(viewAllUser, zeroUser);
            await arrangeDb.SaveChangesAsync();
            viewAllUserId = viewAllUser.Id;
            zeroSectionUserId = zeroUser.Id;
        }

        await using var db = fixture.CreateDbContext();
        var runner = Runner(db);
        var allRows = await runner.PreviewAsync(Spec(seed), viewAllUserId);
        Assert.Equal(2, allRows.Rows.Count);
        Assert.Contains(allRows.Rows, r => Equals(r[0], "Foreign row"));

        var zeroRows = await runner.PreviewAsync(Spec(seed), zeroSectionUserId);
        Assert.Empty(zeroRows.Rows);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-012")]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Exports_are_scoped_and_log_spec_row_count_format_actor_and_time()
    {
        var seed = await SeedAsync(1, includeForeign: true, history: true);
        var spec = Spec(seed) with { IncludeHistory = true };
        var exporters = new IReportExporter[] { new CsvReportExporter(), new ExcelReportExporter(), new PdfReportExporter(new PdfGenerator()) };
        foreach (var exporter in exporters)
        {
            await using (var db = fixture.CreateDbContext())
            {
                var file = await Exporter(db, 10, exporter).ExportAsync(spec, exporter.Format, seed.UserId);
                var text = ReadExport(exporter.Format, file.Content);
                Assert.Contains("Current row", text);
                Assert.Contains("Invalidated", text);
                Assert.DoesNotContain("Foreign row", text);
            }

            await using var assertDb = fixture.CreateDbContext();
            var type = $"Report:{exporter.Format}";
            var entry = await assertDb.DataExportLogs.AsNoTracking()
                .SingleAsync(l => l.UserId == seed.UserId && l.ExportType == type);
            Assert.Equal($"Report reader {seed.Tag}", entry.UserName);
            Assert.Equal(Now.UtcDateTime, entry.ExportedAt);
            Assert.Equal(6, entry.RowCount);
            using var json = JsonDocument.Parse(entry.FilterJson);
            Assert.Equal("results", json.RootElement.GetProperty("dataset").GetString());
            Assert.True(json.RootElement.GetProperty("includeHistory").GetBoolean());
            Assert.Equal(seed.Tag, json.RootElement.GetProperty("filters")[0].GetProperty("values")[0].GetString());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-017")]
    public async Task Reports_build_without_data_export_receives_http_403()
    {
        var seed = await SeedAsync(1);
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(seed);
        builder.Services.AddAuthentication("ReportTest").AddScheme<AuthenticationSchemeOptions, ReportTestAuth>("ReportTest", _ => { });
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddScoped(_ => fixture.CreateDbContext());
        builder.Services.AddScoped(db => Registry(db.GetRequiredService<MicroLimsDbContext>()));
        builder.Services.AddScoped(db => Runner(db.GetRequiredService<MicroLimsDbContext>()));
        builder.Services.AddScoped(db => Exporter(db.GetRequiredService<MicroLimsDbContext>(), 10, new CsvReportExporter()));
        builder.Services.AddControllers().AddApplicationPart(typeof(ReportsBuilderController).Assembly)
            .AddJsonOptions(opts => ApiJsonOptions.Configure(opts.JsonSerializerOptions));
        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        using var client = app.GetTestClient();
        using var preview = await client.PostAsJsonAsync("/api/reports/preview", Spec(seed));
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        using var response = await client.PostAsJsonAsync("/api/reports/export?format=csv", Spec(seed));
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == seed.UserId));
    }

    private sealed class ReportTestAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger,
        UrlEncoder encoder, Seeded seed) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity(
                [new(ClaimTypes.NameIdentifier, seed.UserId.ToString()), new("permission", PermissionConstants.ReportsBuild)], Scheme.Name);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
        }
    }

    private sealed class FailedExporter : IReportExporter
    {
        public string Format => "csv";
        public Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
            ReportRunResult run, ReportHeader header, CancellationToken ct = default) =>
            throw new InvalidOperationException("Renderer failed.");
    }

    private static string ReadExport(string format, byte[] bytes)
    {
        if (format == "csv") return Encoding.UTF8.GetString(bytes);
        if (format == "xlsx")
        {
            using var workbook = new XLWorkbook(new MemoryStream(bytes));
            return string.Join(" ", workbook.Worksheet("Report").CellsUsed().Select(cell => cell.GetString()));
        }
        using var pdf = PdfDocument.Open(bytes);
        return string.Join(" ", pdf.GetPages().Select(page => page.Text));
    }

    private static ReportSpec Spec(Seeded seed) => new()
    {
        Dataset = "results", Columns = ["reportedValue"],
        Filters = [new("subjectName", ReportOperator.Eq, [seed.Tag])]
    };

    private static ReportDatasetRegistry Registry(MicroLimsDbContext db) => new([new ResultsDataset(db)]);
    private static ReportRunner Runner(MicroLimsDbContext db) => new(Registry(db), new UserSectionScopeService(db), Clock);
    private static ReportExportService Exporter(MicroLimsDbContext db, int max, IReportExporter exporter) =>
        new(Runner(db), Registry(db), [exporter], db, Clock, new DataExportAuditService(db, Time),
            Options.Create(new ReportOptions { MaxExportRows = max }));

    private async Task<Seeded> SeedAsync(int count, bool includeForeign = false, bool history = false, bool distinctTests = false)
    {
        await using var db = fixture.CreateDbContext();
        var tag = Guid.NewGuid().ToString("N")[..10];
        var own = fixture.SeededSectionId;
        var foreign = new DocumentSection { Name = $"Other {tag}", Code = $"O{tag}", DepartmentId = fixture.SeededDepartmentId };
        var role = new Role { Name = $"Report {tag}", Type = RoleType.Analyst, IsActive = true };
        var user = new User { FullName = $"Report reader {tag}", Username = tag, PasswordHash = "test", Role = role, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Report cause {tag}" };
        db.AddRange(foreign, user, cause);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = own });

        var entries = new List<(int Section, string Value, bool Voided, bool Superseded, bool Invalidated)>();
        for (var i = 1; i <= count; i++)
            entries.Add((own, i == 1 ? "Current row" : $"Current row {i}", false, false, false));
        if (includeForeign) entries.Add((foreign.Id, "Foreign row", false, false, false));
        if (history)
        {
            entries.Add((own, "Superseded row", false, true, false));
            entries.Add((own, "Voided row", true, false, false));
            entries.Add((own, "Invalidated row", false, false, true));
            entries.Add((own, "Voided and superseded row", true, true, false));
            entries.Add((own, "Invalidated and superseded row", false, true, true));
        }

        var iRow = 0;
        foreach (var entry in entries)
        {
            var reference = $"R{tag}{++iRow:D3}";
            var status = entry.Voided ? SampleStatus.Voided : SampleStatus.Approved;
            var sample = new Sample
            {
                ReferenceNumber = reference, CauseOfTestingId = cause.Id, ReceivedByUserId = user.Id,
                ReceivedAt = Now.UtcDateTime, Status = SampleStatus.Approved
            };
            var testOrder = new TestOrder
            {
                Sample = sample, SectionId = entry.Section, TestCode = $"Test {(distinctTests ? iRow : 1)}",
                IsSuperseded = entry.Superseded
            };
            testOrder.Status = ApprovalStatus.Approved;
            db.ResultRecords.Add(new ResultRecord
            {
                Sample = sample, TestOrder = testOrder, ReferenceNumber = reference, SourceTable = $"report{tag}",
                SourceId = iRow, TestCode = testOrder.TestCode, SubjectName = tag, Unit = "U",
                NumericValue = 2m, ReportedValue = entry.Value, ResultEnteredAt = Now.UtcDateTime,
                ResultEnteredByUserId = user.Id, ResultEnteredByName = user.FullName, SampleStatus = status
            });
            if (!entry.Invalidated) continue;
            await db.SaveChangesAsync();
            db.OosInvestigations.Add(new OosInvestigation
            {
                Number = $"O{tag}{iRow:D3}", SampleId = sample.Id, SectionId = entry.Section, Kind = OosInvestigationKind.Oos,
                OpenedAtUtc = Now.UtcDateTime, OpenedByUserId = user.Id, TemplateSnapshotJson = "{}",
                Results = [new OosInvestigationResult { TestOrderId = testOrder.Id, IsInvalidated = true,
                    AddedAtUtc = Now.UtcDateTime, InvalidatedAtUtc = Now.UtcDateTime }]
            });
        }
        await db.SaveChangesAsync();
        return new Seeded(user.Id, own, tag);
    }
}
