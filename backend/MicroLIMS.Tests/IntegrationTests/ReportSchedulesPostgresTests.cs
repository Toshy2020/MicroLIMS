using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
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
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Reports;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ReportSchedulesPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeZoneInfo CairoPlus2 = TimeZoneInfo.CreateCustomTimeZone("CairoPlus2", TimeSpan.FromHours(2), "Cairo+2", "Cairo+2");

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-025")]
    public async Task Create_update_resume_and_delete_schedule_triad_persist_state_and_audit()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB]);
        var recipientId = await CreateUserAsync(tag + "rec", [PermissionConstants.ReportsBuild], [sectionA]);
        var reportId = await CreateSavedReportAsync(ownerId, "Sched Report " + tag);

        ReportScheduleDto created;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            actDb.CurrentUserId = ownerId;
            created = await ScheduleService(actDb, T0).CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Weekly, DayOfWeek.Wednesday, null, new TimeOnly(10, 0), [ownerId, recipientId], [sectionA]));
        }

        // T0 is Tue 2026-12-08 12:00 UTC (14:00 Cairo+2). Next Wednesday 10:00 Cairo+2 = 2026-12-09 08:00 UTC.
        Assert.Equal(new DateTime(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc), created.NextRunAtUtc);
        Assert.True(created.IsActive);
        Assert.Equal(0, created.ConsecutiveFailures);

        await using (var assertDb = fixture.CreateDbContext())
        {
            var row = await assertDb.ReportSchedules.AsNoTracking()
                .Include(s => s.Recipients)
                .SingleAsync(s => s.Id == created.Id);
            Assert.Equal(reportId, row.ReportId);
            Assert.Equal(ReportScheduleFrequency.Weekly, row.Frequency);
            Assert.Equal(DayOfWeek.Wednesday, row.Weekday);
            Assert.Null(row.DayOfMonth);
            Assert.Equal(new TimeOnly(10, 0), row.LocalTime);
            Assert.True(row.IsActive);
            Assert.Equal(0, row.ConsecutiveFailures);
            Assert.Null(row.PausedAtUtc);
            Assert.Equal(new DateTime(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc), row.NextRunAtUtc);
            Assert.Equal(T0.UtcDateTime, row.CreatedAtUtc);
            Assert.Equal(T0.UtcDateTime, row.UpdatedAtUtc);
            Assert.NotEqual(0u, row.Version);
            Assert.Equal([ownerId, recipientId], row.Recipients.Where(r => r.UserId.HasValue).Select(r => r.UserId!.Value).Order());
            Assert.Equal([sectionA], row.Recipients.Where(r => r.SectionId.HasValue).Select(r => r.SectionId!.Value));

            var createAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReportSchedule) && a.EntityId == created.Id.ToString() && a.Action == "Create");
            Assert.Equal(ownerId, createAudit.UserId);
            Assert.Null(createAudit.PreviousValue);
            Assert.Equal((int)ReportScheduleFrequency.Weekly, JsonDocument.Parse(createAudit.NewValue!).RootElement.GetProperty("Frequency").GetInt32());

            var recipientAudits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(ReportScheduleRecipient) && a.Action == "Create" && a.UserId == ownerId)
                .ToListAsync();
            Assert.True(recipientAudits.Count >= 3);
        }

        var t1 = T0.AddHours(1);
        ReportScheduleDto updated;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(t1)))
        {
            actDb.CurrentUserId = ownerId;
            actDb.ExpectedVersion = created.Version;
            updated = await ScheduleService(actDb, t1).UpdateAsync(ownerId, reportId, created.Id, new UpdateReportScheduleRequest(
                ReportScheduleFrequency.Monthly, null, 15, new TimeOnly(11, 30), [ownerId], [sectionB]));
        }

        Assert.NotEqual(created.Version, updated.Version);
        Assert.Equal(new DateTime(2026, 12, 15, 9, 30, 0, DateTimeKind.Utc), updated.NextRunAtUtc);

        await using (var assertDb = fixture.CreateDbContext())
        {
            var row = await assertDb.ReportSchedules.AsNoTracking()
                .Include(s => s.Recipients)
                .SingleAsync(s => s.Id == created.Id);
            Assert.Equal(ReportScheduleFrequency.Monthly, row.Frequency);
            Assert.Null(row.Weekday);
            Assert.Equal(15, row.DayOfMonth);
            Assert.Equal(new TimeOnly(11, 30), row.LocalTime);
            Assert.Equal(t1.UtcDateTime, row.UpdatedAtUtc);
            Assert.Equal([ownerId], row.Recipients.Where(r => r.UserId.HasValue).Select(r => r.UserId!.Value));
            Assert.Equal([sectionB], row.Recipients.Where(r => r.SectionId.HasValue).Select(r => r.SectionId!.Value));

            var updateAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReportSchedule) && a.EntityId == created.Id.ToString() && a.Action == "Update");
            Assert.Equal(ownerId, updateAudit.UserId);
            Assert.Equal((int)ReportScheduleFrequency.Weekly, JsonDocument.Parse(updateAudit.PreviousValue!).RootElement.GetProperty("Frequency").GetInt32());
            Assert.Equal((int)ReportScheduleFrequency.Monthly, JsonDocument.Parse(updateAudit.NewValue!).RootElement.GetProperty("Frequency").GetInt32());
        }

        // Simulate a paused schedule after 3 failures and verify owner resume resets state and bumps version.
        var t2 = t1.AddHours(2);
        await using (var pauseDb = fixture.CreateDbContext())
        {
            var entity = await pauseDb.ReportSchedules.SingleAsync(s => s.Id == created.Id);
            entity.IsActive = false;
            entity.ConsecutiveFailures = 3;
            entity.PausedAtUtc = t2.AddMinutes(-10).UtcDateTime;
            await pauseDb.SaveChangesAsync();
        }

        uint pausedVersion;
        await using (var readDb = fixture.CreateDbContext())
            pausedVersion = await readDb.ReportSchedules.AsNoTracking().Where(s => s.Id == created.Id).Select(s => s.Version).SingleAsync();

        ReportScheduleDto resumed;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(t2)))
        {
            actDb.CurrentUserId = ownerId;
            actDb.ExpectedVersion = pausedVersion;
            resumed = await ScheduleService(actDb, t2).ResumeAsync(ownerId, reportId, created.Id);
        }

        Assert.True(resumed.IsActive);
        Assert.Null(resumed.PausedAtUtc);
        Assert.Equal(0, resumed.ConsecutiveFailures);
        Assert.NotEqual(pausedVersion, resumed.Version);

        var t3 = t2.AddHours(1);
        await using (var delDb = fixture.CreateDbContext(new FixedTimeProvider(t3)))
        {
            delDb.CurrentUserId = ownerId;
            delDb.ExpectedVersion = resumed.Version;
            await ScheduleService(delDb, t3).DeleteAsync(ownerId, reportId, created.Id);
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.ReportSchedules.AsNoTracking().AnyAsync(s => s.Id == created.Id));
            Assert.False(await assertDb.ReportScheduleRecipients.AsNoTracking().AnyAsync(r => r.ScheduleId == created.Id));

            var deleteAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReportSchedule) && a.EntityId == created.Id.ToString() && a.Action == "Delete");
            Assert.Equal(ownerId, deleteAudit.UserId);
            Assert.NotNull(deleteAudit.PreviousValue);
            Assert.Null(deleteAudit.NewValue);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-025")]
    public async Task Deleting_saved_report_deletes_schedules_and_recipients_in_same_transaction_each_audited()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var recipientId = await CreateUserAsync(tag + "rec", [PermissionConstants.ReportsBuild], [sectionA]);
        var reportId = await CreateSavedReportAsync(ownerId, "Cascade Report " + tag);

        int schedule1Id;
        int schedule2Id;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            await ReportService(arrangeDb, T0).ShareAsync(ownerId, reportId, new ShareSavedReportRequest(false, [sectionA]));
            var schedSvc = ScheduleService(arrangeDb, T0);
            schedule1Id = (await schedSvc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []))).Id;
            schedule2Id = (await schedSvc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Weekly, DayOfWeek.Monday, null, new TimeOnly(11, 0), [recipientId], [sectionA]))).Id;
        }

        var tDel = T0.AddMinutes(30);
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(tDel)))
        {
            actDb.CurrentUserId = ownerId;
            await ReportService(actDb, tDel).DeleteAsync(ownerId, reportId);
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.SavedReports.AsNoTracking().AnyAsync(r => r.Id == reportId));
        Assert.False(await assertDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == reportId));
        Assert.False(await assertDb.ReportSchedules.AsNoTracking().AnyAsync(s => s.ReportId == reportId));
        Assert.False(await assertDb.ReportScheduleRecipients.AsNoTracking().AnyAsync(r => r.ScheduleId == schedule1Id || r.ScheduleId == schedule2Id));

        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(SavedReport) && a.EntityId == reportId.ToString() && a.Action == "Delete" && a.UserId == ownerId));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(ReportShare) && a.Action == "Delete" && a.UserId == ownerId));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(ReportSchedule) && a.EntityId == schedule1Id.ToString() && a.Action == "Delete" && a.UserId == ownerId));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(ReportSchedule) && a.EntityId == schedule2Id.ToString() && a.Action == "Delete" && a.UserId == ownerId));
        Assert.Equal(3, await assertDb.AuditLogs.AsNoTracking().CountAsync(a =>
            a.EntityName == nameof(ReportScheduleRecipient) && a.Action == "Delete" && a.UserId == ownerId && a.Timestamp == tDel.UtcDateTime));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-025")]
    public async Task Negative_rules_refuse_non_owner_missing_share_unreadable_lab_inactive_user_and_stale_version()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var noShareOwnerId = await CreateUserAsync(tag + "nos", [PermissionConstants.ReportsBuild], [sectionA]);
        var readerId = await CreateUserAsync(tag + "rdr", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var outsiderId = await CreateUserAsync(tag + "out", [PermissionConstants.ReportsBuild, PermissionConstants.SectionsViewAll, PermissionConstants.ReportsShare], []);
        var inactiveUserId = await CreateUserAsync(tag + "ina", [PermissionConstants.ReportsBuild], [sectionA], isActive: false);

        var sharedReportId = await CreateSavedReportAsync(ownerId, "Shared " + tag);
        var privateReportId = await CreateSavedReportAsync(ownerId, "Private " + tag);
        var noShareReportId = await CreateSavedReportAsync(noShareOwnerId, "NoShare " + tag);

        int scheduleId;
        uint initialVersion;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            await ReportService(arrangeDb, T0).ShareAsync(ownerId, sharedReportId, new ShareSavedReportRequest(false, [sectionA]));
            var created = await ScheduleService(arrangeDb, T0).CreateAsync(ownerId, sharedReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [ownerId], []));
            scheduleId = created.Id;
            initialVersion = created.Version;
        }

        // Anti-IDOR: outsider (even with ViewAll) gets 404 on a private report via service and HTTP.
        await using (var actDb = fixture.CreateDbContext())
        {
            var svc = ScheduleService(actDb, T0);
            await Assert.ThrowsAsync<NotFoundException>(() => svc.ListAsync(outsiderId, privateReportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.CreateAsync(outsiderId, privateReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [outsiderId], [])));
            // The shared report is visible to a ViewAll user (shared with section A, as
            // saved-report sharing works), so they get OwnerOnly, never a schedule change.
            foreach (var act in new Func<Task>[]
            {
                () => svc.UpdateAsync(outsiderId, sharedReportId, scheduleId,
                    new UpdateReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [outsiderId], [])),
                () => svc.DeleteAsync(outsiderId, sharedReportId, scheduleId),
                () => svc.ResumeAsync(outsiderId, sharedReportId, scheduleId),
            })
            {
                var refusal = await Assert.ThrowsAsync<BusinessRuleException>(act);
                Assert.Equal(MessageCodes.Reports.OwnerOnly, refusal.Code);
            }

            // Cross-report scheduleId mismatch -> 404 even for owner.
            await Assert.ThrowsAsync<NotFoundException>(() => svc.UpdateAsync(ownerId, privateReportId, scheduleId,
                new UpdateReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], [])));
        }

        await using (var outsiderApp = await StartHostAsync(outsiderId, [PermissionConstants.ReportsBuild]))
        {
            var client = outsiderApp.GetTestClient();
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/reports/saved/{privateReportId}/schedules")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsJsonAsync($"/api/reports/saved/{privateReportId}/schedules",
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [outsiderId], []))).StatusCode);
        }

        // Shared non-owner reader -> OwnerOnly on all schedule operations.
        await using (var readerDb = fixture.CreateDbContext())
        {
            var svc = ScheduleService(readerDb, T0);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ListAsync(readerId, sharedReportId))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.CreateAsync(readerId, sharedReportId,
                    new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [readerId], [])))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UpdateAsync(readerId, sharedReportId, scheduleId,
                    new UpdateReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [readerId], [])))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.DeleteAsync(readerId, sharedReportId, scheduleId))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ResumeAsync(readerId, sharedReportId, scheduleId))).Code);
        }

        // Others without Reports.Share -> 403 CodedAccessDeniedException; self-only succeeds.
        await using (var noShareDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            noShareDb.CurrentUserId = noShareOwnerId;
            var svc = ScheduleService(noShareDb, T0);
            var deniedUser = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => svc.CreateAsync(noShareOwnerId, noShareReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [readerId], [])));
            Assert.Equal(MessageCodes.Reports.ScheduleSharePermissionRequired, deniedUser.Code);

            var deniedSection = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => svc.CreateAsync(noShareOwnerId, noShareReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [], [sectionA])));
            Assert.Equal(MessageCodes.Reports.ScheduleSharePermissionRequired, deniedSection.Code);

            var selfOnly = await svc.CreateAsync(noShareOwnerId, noShareReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [noShareOwnerId], []));
            Assert.Equal([noShareOwnerId], selfOnly.RecipientUserIds);
        }

        // Unreadable lab and inactive user refused.
        await using (var ownerDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var svc = ScheduleService(ownerDb, T0);
            Assert.Equal(MessageCodes.Reports.ScheduleSectionNotReadable,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.CreateAsync(ownerId, sharedReportId,
                    new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [], [sectionB])))).Code);

            Assert.Equal(MessageCodes.Reports.ScheduleRecipientUserInactive,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.CreateAsync(ownerId, sharedReportId,
                    new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [inactiveUserId], [])))).Code);
        }

        // Update bumps version; stale version refused on Update, Resume, Delete (both service and HTTP If-Match 409).
        ReportScheduleDto updated;
        await using (var updateDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(5))))
        {
            updateDb.CurrentUserId = ownerId;
            updateDb.ExpectedVersion = initialVersion;
            updated = await ScheduleService(updateDb, T0.AddMinutes(5)).UpdateAsync(ownerId, sharedReportId, scheduleId,
                new UpdateReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(12, 0), [ownerId], []));
        }
        Assert.NotEqual(initialVersion, updated.Version);

        await using (var staleDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(6))))
        {
            staleDb.CurrentUserId = ownerId;
            staleDb.ExpectedVersion = initialVersion;
            var svc = ScheduleService(staleDb, T0.AddMinutes(6));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.UpdateAsync(ownerId, sharedReportId, scheduleId,
                new UpdateReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(13, 0), [ownerId], [])));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.ResumeAsync(ownerId, sharedReportId, scheduleId));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.DeleteAsync(ownerId, sharedReportId, scheduleId));
        }

        await using (var ownerApp = await StartHostAsync(ownerId, [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare]))
        {
            using var req = new HttpRequestMessage(HttpMethod.Put, $"/api/reports/saved/{sharedReportId}/schedules/{scheduleId}")
            {
                Content = JsonContent.Create(new UpdateReportScheduleRequest(
                    ReportScheduleFrequency.Daily, null, null, new TimeOnly(14, 0), [ownerId], []))
            };
            req.Headers.TryAddWithoutValidation("If-Match", $"\"{initialVersion}\"");
            using var resp = await ownerApp.GetTestClient().SendAsync(req);
            Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);
        }

        // Persisted state untouched by stale calls.
        await using var assertDb = fixture.CreateDbContext();
        var persisted = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == scheduleId);
        Assert.Equal(updated.Version, persisted.Version);
        Assert.Equal(new TimeOnly(12, 0), persisted.LocalTime);
    }

    private static string Tag() => Guid.NewGuid().ToString("N")[..10];

    private static ReportScheduleService ScheduleService(MicroLimsDbContext db, DateTimeOffset now)
    {
        var clock = new LabClock(new FixedTimeProvider(now), CairoPlus2);
        return new ReportScheduleService(db, new UserSectionScopeService(db), new PermissionService(db), clock);
    }

    private static SavedReportService ReportService(MicroLimsDbContext db, DateTimeOffset now)
    {
        var time = new FixedTimeProvider(now);
        var clock = new LabClock(time, CairoPlus2);
        var registry = new ReportDatasetRegistry([new ResultsDataset(db)]);
        var scopes = new UserSectionScopeService(db);
        var runner = new ReportRunner(registry, scopes, clock);
        var exports = new ReportExportService(
            runner, registry,
            [new CsvReportExporter(), new ExcelReportExporter(), new PdfReportExporter(new PdfGenerator())],
            db, clock, new DataExportAuditService(db, time),
            Options.Create(new ReportOptions { MaxExportRows = 100 }));
        return new SavedReportService(db, registry, runner, exports, scopes, new PermissionService(db), clock);
    }

    private async Task<int> CreateSectionAsync(string name)
    {
        await using var db = fixture.CreateDbContext();
        var section = new DocumentSection { Name = $"Sec {name}", Code = $"S{name}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        db.DocumentSections.Add(section);
        await db.SaveChangesAsync();
        return section.Id;
    }

    private async Task<int> CreateUserAsync(string tag, string[] permissionCodes, int[] sectionIds, bool isActive = true)
    {
        await using var db = fixture.CreateDbContext();
        var role = new Role { Name = $"R {tag}", Type = RoleType.Analyst, IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var permIds = await db.Permissions.Where(p => permissionCodes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        Assert.Equal(permissionCodes.Length, permIds.Count);
        foreach (var pid in permIds)
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pid });

        var user = new User { FullName = $"User {tag}", Username = $"rs_{tag}", PasswordHash = "test", RoleId = role.Id, IsActive = isActive };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        foreach (var sid in sectionIds)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sid });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> CreateSavedReportAsync(int ownerId, string name)
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        db.CurrentUserId = ownerId;
        var created = await ReportService(db, T0).CreateAsync(ownerId, new SaveReportRequest(name, new ReportSpec
        {
            Dataset = "results",
            Columns = ["reportedValue"]
        }));
        return created.Id;
    }

    private async Task<WebApplication> StartHostAsync(int userId, string[] permissions)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(new TestIdentity(userId, permissions));
        builder.Services.AddAuthentication("ReportScheduleTest")
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("ReportScheduleTest", _ => { });
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddSingleton<IErrorCaptureService, NoErrorCapture>();
        builder.Services.AddScoped(_ => fixture.CreateDbContext());
        builder.Services.AddScoped(db => ScheduleService(db.GetRequiredService<MicroLimsDbContext>(), T0));
        builder.Services.AddControllers().AddApplicationPart(typeof(ReportSchedulesController).Assembly)
            .AddJsonOptions(opts => ApiJsonOptions.Configure(opts.JsonSerializerOptions));
        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseMiddleware<RecordVersionMiddleware>();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }

    private sealed record TestIdentity(int UserId, string[] Permissions);

    private sealed class NoErrorCapture : IErrorCaptureService
    {
        public Task CaptureAsync(ErrorCaptureRequest request, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        TestIdentity identity) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, identity.UserId.ToString()) };
            claims.AddRange(identity.Permissions.Select(p => new Claim("permission", p)));
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }
}
