using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Email;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Reports;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ReportSnapshotsPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 9, 8, 5, 0, TimeSpan.Zero);
    private static readonly TimeZoneInfo CairoPlus2 = TimeZoneInfo.CreateCustomTimeZone(
        "CairoPlus2", TimeSpan.FromHours(2), "Cairo+2", "Cairo+2");

    private static int _seedSourceSeq;

    private sealed class RecordingEmailSender : IEmailSender
    {
        public List<(string To, string Subject, string Body)> Sent { get; } = [];

        public Task SendAsync(string toEmail, string subject, string body)
        {
            Sent.Add((toEmail, subject, body));
            return Task.CompletedTask;
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    [Trait("Requirement", "FS-RPT-027")]
    public async Task Due_schedule_creates_snapshot_with_sectionId_summary_audit_and_link_only_emails()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var sectionB = await CreateSectionInDepartmentAsync(deptId, tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB], "owner@" + tag + ".test");
        var secUserId = await CreateUserAsync(tag + "sec", deptId, [PermissionConstants.ReportsBuild], [sectionA], "secuser@" + tag + ".test");
        var inactiveId = await CreateUserAsync(tag + "ina", deptId, [PermissionConstants.ReportsBuild], [sectionA], "inactive@" + tag + ".test", isActive: false);
        var outsiderId = await CreateUserAsync(tag + "out", deptId, [PermissionConstants.ReportsBuild, PermissionConstants.SectionsViewAll], [sectionB], "outsider@" + tag + ".test");

        const string secretValueA = "VAL-SEC-A-991";
        const string secretValueB = "VAL-SEC-B-992";
        await SeedResultAsync(tag, sectionA, ownerId, secretValueA, 10m);
        await SeedResultAsync(tag, sectionB, ownerId, secretValueB, 25m);

        var reportName = "Daily Scheduled " + tag;
        var reportId = await CreateSavedReportAsync(ownerId, reportName, new ReportSpec
        {
            Dataset = "results",
            Columns = ["referenceNumber", "reportedValue"],
            Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int scheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            // Owner included via sectionA AND direct recipient: must still be de-duplicated to 1 email & 1 notification.
            var created = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Daily, null, null, new TimeOnly(10, 0), [ownerId], [sectionA]));
            scheduleId = created.Id;

            // Force due at 08:00 UTC (10:00 Cairo+2) on T0.
            var sched = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == scheduleId);
            sched.NextRunAtUtc = new DateTime(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc);
            await arrangeDb.SaveChangesAsync();
        }

        var emailSender = new RecordingEmailSender();
        int processed;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var processor = Processor(actDb, T0, emailSender);
            processed = await processor.RunDueAsync();
        }

        Assert.True(processed >= 1);
        var reportMails = emailSender.Sent.Where(m => m.Subject.Contains(reportName)).ToList();
        // Active owner + active secUser only (inactive user excluded, outsider not a recipient, owner de-duplicated).
        Assert.Equal(2, reportMails.Count);

        int snapshotId;
        await using (var assertDb = fixture.CreateDbContext())
        {
            var snapshot = await assertDb.ScheduledReportSnapshots.AsNoTracking()
                .SingleAsync(s => s.ScheduleId == scheduleId);
            snapshotId = snapshot.Id;

            Assert.Equal(reportId, snapshot.ReportId);
            Assert.Equal(reportName, snapshot.ReportName);
            Assert.Equal(ownerId, snapshot.OwnerUserId);
            Assert.Equal(2, snapshot.RowCount);
            Assert.Equal(T0.UtcDateTime, snapshot.RunAtUtc);
            Assert.Equal([ownerId], snapshot.RecipientUserIds);
            Assert.Equal([sectionA], snapshot.RecipientSectionIds);

            var decoded = ReportSnapshotPayload.Decompress(snapshot.RowsJson);
            Assert.Contains("sectionId", decoded.Columns);
            Assert.Equal(2, decoded.Rows.Length);
            Assert.Equal(
                Convert.ToHexString(SHA256.HashData(snapshot.RowsJson)).ToLowerInvariant(),
                snapshot.RowsSha256);

            var decodedFieldDefs = decoded.Columns.Select(k => new FieldDef(k, k, ReportFieldType.Text)).ToArray();
            var decodedRowObjs = decoded.Rows.Select(r => r.Select(c => (object?)c).ToArray()).ToArray();
            var (_, recompressedSha) = ReportSnapshotPayload.Compress(decodedFieldDefs, decodedRowObjs);
            Assert.Equal(snapshot.RowsSha256, recompressedSha);

            var schedule = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == scheduleId);
            Assert.Equal(T0.UtcDateTime, schedule.LastRunAtUtc);
            Assert.Equal(0, schedule.ConsecutiveFailures);
            Assert.Equal(new DateTime(2026, 12, 10, 8, 0, 0, DateTimeKind.Utc), schedule.NextRunAtUtc);

            // Explicit summary AuditLog exists with metadata + SHA-256 and NO row data.
            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ScheduledReportSnapshot) && a.EntityId == snapshotId.ToString() && a.Action == "Create");
            Assert.Equal(ownerId, audit.UserId);
            Assert.Equal(ActorType.User, audit.ActorType);
            Assert.Equal(ReportScheduleProcessor.WorkerProcessName, audit.SystemProcessName);
            Assert.Equal(T0.UtcDateTime, audit.Timestamp);
            Assert.NotNull(audit.CorrelationId);
            Assert.Null(audit.PreviousValue);
            Assert.NotNull(audit.NewValue);
            Assert.DoesNotContain(secretValueA, audit.NewValue);
            Assert.DoesNotContain(secretValueB, audit.NewValue);
            Assert.DoesNotContain("RowsJson", audit.NewValue);

            var newJson = JsonDocument.Parse(audit.NewValue!).RootElement;
            Assert.Equal(snapshotId, newJson.GetProperty("Id").GetInt32());
            Assert.Equal(reportId, newJson.GetProperty("ReportId").GetInt32());
            Assert.Equal(reportName, newJson.GetProperty("ReportName").GetString());
            Assert.Equal(scheduleId, newJson.GetProperty("ScheduleId").GetInt32());
            Assert.Equal(ownerId, newJson.GetProperty("OwnerUserId").GetInt32());
            Assert.Equal(2, newJson.GetProperty("RowCount").GetInt32());
            Assert.Equal(snapshot.RowsSha256, newJson.GetProperty("RowsSha256").GetString());

            // In-app notifications and EmailOutbox rows written and marked sent.
            var notifUsers = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "ScheduledReportReady" && n.TargetId == snapshotId)
                .Select(n => new { n.UserId, n.EmailSent, n.Message })
                .ToListAsync();
            Assert.Equal(new[] { secUserId, ownerId }.Order(), notifUsers.Select(n => n.UserId).Order());
            Assert.All(notifUsers, n =>
            {
                Assert.True(n.EmailSent);
                Assert.Contains($"/reports/snapshots/{snapshotId}", n.Message);
                Assert.DoesNotContain(secretValueA, n.Message);
                Assert.DoesNotContain(secretValueB, n.Message);
            });

            var outbox = await assertDb.EmailOutbox.AsNoTracking()
                .Where(e => e.Subject.Contains(reportName))
                .ToListAsync();
            Assert.Equal(2, outbox.Count);
            Assert.All(outbox, row => Assert.NotNull(row.SentAt));
        }

        // Link-only email check: report name, run time with lab zone, link; NO field values or lab row counts.
        Assert.All(reportMails, mail =>
        {
            Assert.Contains(reportName, mail.Subject);
            Assert.Contains(reportName, mail.Body);
            Assert.Contains("2026-12-09 10:05 (CairoPlus2)", mail.Body);
            Assert.Contains($"/reports/snapshots/{snapshotId}", mail.Body);
            Assert.DoesNotContain(secretValueA, mail.Body);
            Assert.DoesNotContain(secretValueB, mail.Body);
        });

        // Not-recipient outsider (even with Sections.ViewAll) -> 404 via service and HTTP.
        await using (var outsiderDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            await Assert.ThrowsAsync<NotFoundException>(() => SnapshotService(outsiderDb, T0).GetAsync(outsiderId, snapshotId));
        }
        await using (var outsiderHost = await StartHostAsync(outsiderId, [PermissionConstants.ReportsBuild, PermissionConstants.SectionsViewAll]))
        {
            var resp = await outsiderHost.GetTestClient().GetAsync($"/api/reports/snapshots/{snapshotId}");
            Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
        }

        // Inactive user recipient -> 404.
        await using (var inactiveDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            await Assert.ThrowsAsync<NotFoundException>(() => SnapshotService(inactiveDb, T0).GetAsync(inactiveId, snapshotId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-027")]
    public async Task Snapshot_filtered_to_current_reader_access()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var sectionB = await CreateSectionInDepartmentAsync(deptId, tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB], "own@" + tag + ".test");
        var readerId = await CreateUserAsync(tag + "rdr", deptId, [PermissionConstants.ReportsBuild], [sectionA, sectionB], "rdr@" + tag + ".test");

        await SeedResultAsync(tag, sectionA, ownerId, "A-VAL", 10m);
        await SeedResultAsync(tag, sectionB, ownerId, "B-VAL", 25m);

        // Grouped report (without sectionId in GroupBy) so re-aggregation on read is verified end-to-end.
        var reportId = await CreateSavedReportAsync(ownerId, "Grouped Snap " + tag, new ReportSpec
        {
            Dataset = "results",
            GroupBy = ["testCode", "unit"],
            Aggregates = [new("numericValue", ReportFunction.Sum), new("id", ReportFunction.Count)],
            Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int scheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            var created = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [readerId], []));
            scheduleId = created.Id;
            var sched = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == created.Id);
            sched.NextRunAtUtc = T0.AddMinutes(-5).UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        await using (var runDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
            Assert.True(await Processor(runDb, T0, new RecordingEmailSender()).RunScheduleAsync(scheduleId));

        int snapshotId;
        await using (var readDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            snapshotId = await readDb.ScheduledReportSnapshots.AsNoTracking()
                .Where(s => s.ReportId == reportId).Select(s => s.Id).SingleAsync();

            var full = await SnapshotService(readDb, T0).GetAsync(readerId, snapshotId);
            var row = Assert.Single(full.Rows);
            Assert.Equal(35m, Convert.ToDecimal(row[2]));
            Assert.Equal(2, Convert.ToInt32(row[3]));
        }

        // Recipient loses sectionB after the run.
        await using (var revokeDb = fixture.CreateDbContext())
        {
            var membershipB = await revokeDb.UserOrgMemberships.SingleAsync(m => m.UserId == readerId && m.SectionId == sectionB);
            revokeDb.UserOrgMemberships.Remove(membershipB);
            await revokeDb.SaveChangesAsync();
        }

        // Now reader sees only sectionA rows (sum=10, count=1).
        await using (var afterDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var filtered = await SnapshotService(afterDb, T0).GetAsync(readerId, snapshotId);
            var row = Assert.Single(filtered.Rows);
            Assert.Equal(10m, Convert.ToDecimal(row[2]));
            Assert.Equal(1, Convert.ToInt32(row[3]));
        }

        // Recipient loses sectionA too -> still allowed to open (user recipient), sees 0 rows.
        await using (var revokeADb = fixture.CreateDbContext())
        {
            var membershipA = await revokeADb.UserOrgMemberships.SingleAsync(m => m.UserId == readerId && m.SectionId == sectionA);
            revokeADb.UserOrgMemberships.Remove(membershipA);
            await revokeADb.SaveChangesAsync();
        }

        await using (var emptyHost = await StartHostAsync(readerId, [PermissionConstants.ReportsBuild]))
        {
            var resp = await emptyHost.GetTestClient().GetAsync($"/api/reports/snapshots/{snapshotId}");
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
            var data = body.GetProperty("data");
            Assert.Equal(0, data.GetProperty("rowCount").GetInt32());
            Assert.Empty(data.GetProperty("rows").EnumerateArray());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    public async Task Over_limit_and_three_failures_pause_schedule_and_notify_owner_without_partial_snapshot()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "ownfail@" + tag + ".test");

        await SeedResultAsync(tag, sectionA, ownerId, "R1", 1m);
        await SeedResultAsync(tag, sectionA, ownerId, "R2", 2m);

        var reportName = "Over Limit " + tag;
        var reportId = await CreateSavedReportAsync(ownerId, reportName, new ReportSpec
        {
            Dataset = "results",
            Columns = ["reportedValue"],
            Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int scheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            var created = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []));
            scheduleId = created.Id;
            var sched = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == scheduleId);
            sched.NextRunAtUtc = T0.UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        var emailSender = new RecordingEmailSender();
        // Run 1, 2, 3 with maxExportRows=1 (over-limit failure each time; advance clock to next run).
        for (var attempt = 1; attempt <= 3; attempt++)
        {
            var runTime = T0.AddDays(attempt - 1).AddMinutes(1);
            await using var actDb = fixture.CreateDbContext(new FixedTimeProvider(runTime));
            var processor = Processor(actDb, runTime, emailSender, maxExportRows: 1);
            Assert.True(await processor.RunScheduleAsync(scheduleId));
        }

        Assert.Equal(3, emailSender.Sent.Count);
        Assert.DoesNotContain("Paused", emailSender.Sent[0].Body);
        Assert.DoesNotContain("Paused", emailSender.Sent[1].Body);
        Assert.Contains("Paused after 3 consecutive failures", emailSender.Sent[2].Body);
        Assert.All(emailSender.Sent, m => Assert.Contains($"/reports/saved/{reportId}", m.Body));

        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.ScheduleId == scheduleId));
            var schedule = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == scheduleId);
            Assert.False(schedule.IsActive);
            Assert.Equal(3, schedule.ConsecutiveFailures);
            Assert.Equal(T0.AddDays(2).AddMinutes(1).UtcDateTime, schedule.PausedAtUtc);

            var notices = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "ScheduledReportFailed" && n.UserId == ownerId && n.TargetId == reportId)
                .OrderBy(n => n.CreatedAt)
                .ToListAsync();
            Assert.Equal(3, notices.Count);
            Assert.Contains("paused", notices[2].Message, StringComparison.OrdinalIgnoreCase);
        }

        // Subsequent tick after pause does nothing.
        await using (var afterPauseDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddDays(4))))
        {
            Assert.False(await Processor(afterPauseDb, T0.AddDays(4), emailSender, maxExportRows: 1).RunScheduleAsync(scheduleId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    public async Task Snapshot_creation_and_audit_roll_back_together_on_failure()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "rb@" + tag + ".test");
        await SeedResultAsync(tag, sectionA, ownerId, "RB-1", 5m);

        var reportId = await CreateSavedReportAsync(ownerId, "Rollback " + tag, new ReportSpec
        {
            Dataset = "results",
            Columns = ["reportedValue"],
            Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int scheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            var created = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(
                ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []));
            scheduleId = created.Id;
            var sched = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == scheduleId);
            sched.NextRunAtUtc = T0.UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        var emailSender = new RecordingEmailSender();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var processor = Processor(actDb, T0, emailSender);
            processor.OnBeforeCommitAsync = _ => throw new InvalidOperationException("Simulated commit failure");
            await processor.RunScheduleAsync(scheduleId);
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.ScheduleId == scheduleId));
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ScheduledReportSnapshot) && a.UserId == ownerId));
        Assert.False(await assertDb.NotificationLogs.AsNoTracking().AnyAsync(n => n.Type == "ScheduledReportReady" && n.UserId == ownerId));
        Assert.False(await assertDb.EmailOutbox.AsNoTracking().AnyAsync(e => e.UserId == ownerId && e.Subject.StartsWith("Scheduled report ready:")));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-028")]
    public async Task Retention_deletes_only_old_snapshots_with_atomic_summary_audit_and_survives_report_delete()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "ret@" + tag + ".test");
        var reportId = await CreateSavedReportAsync(ownerId, "Retention " + tag, new ReportSpec
        {
            Dataset = "results",
            Columns = ["reportedValue"]
        });

        int oldId;
        int freshId;
        var oldRunAt = T0.AddDays(-91).UtcDateTime;
        var freshRunAt = T0.AddDays(-89).UtcDateTime;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var oldSnap = new ScheduledReportSnapshot
            {
                ReportId = reportId,
                ReportName = "Old " + tag,
                Dataset = "results",
                OwnerUserId = ownerId,
                RecipientUserIds = [ownerId],
                RecipientSectionIds = [],
                RunAtUtc = oldRunAt,
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                RowsJson = ReportSnapshotPayload.Compress([new("reportedValue", "Reported value", ReportFieldType.Text)], [["SECRET-OLD"]]).CompressedBytes,
                RowCount = 1,
                RowsSha256 = new string('b', 64)
            };
            var freshSnap = new ScheduledReportSnapshot
            {
                ReportId = reportId,
                ReportName = "Fresh " + tag,
                Dataset = "results",
                OwnerUserId = ownerId,
                RecipientUserIds = [ownerId],
                RecipientSectionIds = [],
                RunAtUtc = freshRunAt,
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                RowsJson = ReportSnapshotPayload.Compress([new("reportedValue", "Reported value", ReportFieldType.Text)], [["SECRET-FRESH"]]).CompressedBytes,
                RowCount = 1,
                RowsSha256 = new string('c', 64)
            };
            arrangeDb.ScheduledReportSnapshots.AddRange(oldSnap, freshSnap);
            await arrangeDb.SaveChangesAsync();
            oldId = oldSnap.Id;
            freshId = freshSnap.Id;
        }

        // Deleting the SavedReport sets ReportId = null on snapshots while keeping them readable.
        await using (var delReportDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            delReportDb.CurrentUserId = ownerId;
            await ReportService(delReportDb, T0).DeleteAsync(ownerId, reportId);
        }

        // Rollback check on retention before actual purge.
        await using (var rollbackDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var retention = new ScheduledReportSnapshotRetentionService(
                rollbackDb, new LabClock(new FixedTimeProvider(T0), CairoPlus2),
                Options.Create(new ReportOptions { SnapshotRetentionDays = 90 }));
            retention.OnBeforeCommitAsync = _ => throw new InvalidOperationException("Simulated retention abort");
            await Assert.ThrowsAsync<InvalidOperationException>(() => retention.PurgeExpiredAsync());
        }

        await using (var checkAfterRollback = fixture.CreateDbContext())
        {
            Assert.True(await checkAfterRollback.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.Id == oldId));
            Assert.False(await checkAfterRollback.AuditLogs.AsNoTracking()
                .AnyAsync(a => a.EntityName == nameof(ScheduledReportSnapshot) && a.EntityId == oldId.ToString() && a.Action == "Delete"));
        }

        int deletedCount;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var retention = new ScheduledReportSnapshotRetentionService(
                actDb, new LabClock(new FixedTimeProvider(T0), CairoPlus2),
                Options.Create(new ReportOptions { SnapshotRetentionDays = 90 }));
            deletedCount = await retention.PurgeExpiredAsync();
        }

        Assert.Equal(1, deletedCount);

        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.Id == oldId));
            var kept = await assertDb.ScheduledReportSnapshots.AsNoTracking().SingleAsync(s => s.Id == freshId);
            Assert.Null(kept.ReportId);

            var delAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ScheduledReportSnapshot) && a.EntityId == oldId.ToString() && a.Action == "Delete");
            Assert.Null(delAudit.UserId);
            Assert.Equal(ActorType.System, delAudit.ActorType);
            Assert.Equal(ScheduledReportSnapshotRetentionService.WorkerProcessName, delAudit.SystemProcessName);
            Assert.Equal(T0.UtcDateTime, delAudit.Timestamp);
            Assert.NotNull(delAudit.CorrelationId);
            Assert.Null(delAudit.NewValue);
            Assert.NotNull(delAudit.PreviousValue);
            Assert.DoesNotContain("SECRET-OLD", delAudit.PreviousValue);
            Assert.Contains(oldSnapSha(oldId), delAudit.PreviousValue);
        }

        static string oldSnapSha(int _) => new string('b', 64);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-027")]
    public async Task Quality_snapshot_re_gates_by_reader_permissions_and_analyst_ownership_before_grouping()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(
            tag + "own", deptId,
            [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare, PermissionConstants.OosView, PermissionConstants.QualityView],
            [sectionA], "qown@" + tag + ".test", roleType: RoleType.Qa);
        var noOosMemberId = await CreateUserAsync(
            tag + "noos", deptId,
            [PermissionConstants.ReportsBuild, PermissionConstants.QualityView],
            [sectionA], "noos@" + tag + ".test", roleType: RoleType.Reviewer);
        var restrictedAnalystId = await CreateUserAsync(
            tag + "ana", deptId,
            [PermissionConstants.ReportsBuild, PermissionConstants.OosView, PermissionConstants.QualityView],
            [sectionA], "ana@" + tag + ".test", roleType: RoleType.Analyst);

        await using (var seedDb = fixture.CreateDbContext())
        {
            var cause = new CauseOfTesting { Name = $"QCause {tag}"[..16], IsActive = true };
            seedDb.CausesOfTesting.Add(cause);
            await seedDb.SaveChangesAsync();

            var sOwn = new Sample { ReferenceNumber = $"QO{tag}1", CauseOfTestingId = cause.Id, ReceivedByUserId = ownerId, ReceivedAt = T0.UtcDateTime, Status = SampleStatus.UnderApproval };
            var sAna = new Sample { ReferenceNumber = $"QA{tag}2", CauseOfTestingId = cause.Id, ReceivedByUserId = ownerId, ReceivedAt = T0.UtcDateTime, Status = SampleStatus.UnderApproval };
            seedDb.Samples.AddRange(sOwn, sAna);
            await seedDb.SaveChangesAsync();

            var ordOwn = new TestOrder { SampleId = sOwn.Id, SectionId = sectionA, TestCode = "TAMC", AssignedAnalystId = ownerId };
            var ordAna = new TestOrder { SampleId = sAna.Id, SectionId = sectionA, TestCode = "TAMC", AssignedAnalystId = restrictedAnalystId };
            seedDb.TestOrders.AddRange(ordOwn, ordAna);
            await seedDb.SaveChangesAsync();

            seedDb.OosInvestigations.AddRange(
                new OosInvestigation
                {
                    Number = $"OOS-{tag}-OWN", Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.PhaseOne,
                    SampleId = sOwn.Id, SectionId = sectionA, OpenedAtUtc = T0.UtcDateTime, OpenedByUserId = ownerId,
                    TemplateSnapshotJson = """{"items":[]}""",
                    Results = [new OosInvestigationResult { TestOrderId = ordOwn.Id, OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "Fail", AddedAtUtc = T0.UtcDateTime }]
                },
                new OosInvestigation
                {
                    Number = $"OOS-{tag}-ANA", Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.PhaseOne,
                    SampleId = sAna.Id, SectionId = sectionA, OpenedAtUtc = T0.UtcDateTime, OpenedByUserId = ownerId,
                    TemplateSnapshotJson = """{"items":[]}""",
                    Results = [new OosInvestigationResult { TestOrderId = ordAna.Id, OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "Fail", AddedAtUtc = T0.UtcDateTime }]
                });

            seedDb.QualityRecords.AddRange(
                new QualityRecord
                {
                    Number = $"DEV-{tag}-OWN", Type = QualityRecordType.Deviation, Title = "Own Dev", Description = "D",
                    SectionId = sectionA, RaisedByUserId = ownerId, OwnerUserId = ownerId, RaisedAtUtc = T0.UtcDateTime,
                    DeviationDetail = new DeviationDetail { Status = QualityDeviationStatus.Raised, OccurredAtUtc = T0.UtcDateTime, ImmediateAction = "None" }
                },
                new QualityRecord
                {
                    Number = $"DEV-{tag}-ANA", Type = QualityRecordType.Deviation, Title = "Ana Dev", Description = "D",
                    SectionId = sectionA, RaisedByUserId = restrictedAnalystId, OwnerUserId = restrictedAnalystId, RaisedAtUtc = T0.UtcDateTime,
                    DeviationDetail = new DeviationDetail { Status = QualityDeviationStatus.Raised, OccurredAtUtc = T0.UtcDateTime, ImmediateAction = "None" }
                },
                new QualityRecord
                {
                    Number = $"CAP-{tag}-SW", Type = QualityRecordType.Capa, Title = "Site Capa", Description = "D",
                    SectionId = null, RaisedByUserId = ownerId, OwnerUserId = ownerId, RaisedAtUtc = T0.UtcDateTime,
                    CapaDetail = new CapaDetail { Status = CapaStatus.Plan }
                });

            await seedDb.SaveChangesAsync();
        }

        var groupedReportId = await CreateSavedReportAsync(ownerId, "Quality Grouped " + tag, new ReportSpec
        {
            Dataset = "quality",
            GroupBy = ["type"],
            Aggregates = [new("number", ReportFunction.Count)],
            Filters = [new("number", ReportOperator.Contains, [tag])]
        });
        var ungroupedReportId = await CreateSavedReportAsync(ownerId, "Quality Ungrouped " + tag, new ReportSpec
        {
            Dataset = "quality",
            Columns = ["status"],
            Filters = [new("number", ReportOperator.Contains, [tag])]
        });

        int groupedScheduleId;
        int ungroupedScheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            var s1 = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, groupedReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [noOosMemberId, restrictedAnalystId], [sectionA]));
            var s2 = await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, ungroupedReportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [noOosMemberId, restrictedAnalystId], [sectionA]));
            groupedScheduleId = s1.Id;
            ungroupedScheduleId = s2.Id;
            var rows = await arrangeDb.ReportSchedules.Where(s => s.Id == groupedScheduleId || s.Id == ungroupedScheduleId).ToListAsync();
            foreach (var r in rows) r.NextRunAtUtc = T0.UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        await using (var runDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var proc = Processor(runDb, T0, new RecordingEmailSender());
            Assert.True(await proc.RunScheduleAsync(groupedScheduleId));
            Assert.True(await proc.RunScheduleAsync(ungroupedScheduleId));
        }

        int groupedSnapId;
        int ungroupedSnapId;
        await using (var lookupDb = fixture.CreateDbContext())
        {
            groupedSnapId = await lookupDb.ScheduledReportSnapshots.AsNoTracking().Where(s => s.ScheduleId == groupedScheduleId).Select(s => s.Id).SingleAsync();
            ungroupedSnapId = await lookupDb.ScheduledReportSnapshots.AsNoTracking().Where(s => s.ScheduleId == ungroupedScheduleId).Select(s => s.Id).SingleAsync();
        }

        await using (var readDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var svc = SnapshotService(readDb, T0);

            // Owner sees all 5 rows across Oos(2), Deviation(2), Capa(1).
            var ownerView = await svc.GetAsync(ownerId, groupedSnapId);
            var ownerCounts = ownerView.Rows.ToDictionary(r => (QualityReportRecordType)r[0]!, r => Convert.ToInt32(r[1]));
            Assert.Equal(2, ownerCounts[QualityReportRecordType.Oos]);
            Assert.Equal(2, ownerCounts[QualityReportRecordType.Deviation]);
            Assert.Equal(1, ownerCounts[QualityReportRecordType.Capa]);

            // Reader without OosView sees 0 OOS rows, plus Deviation(2) and site-wide Capa(1).
            var noOosGrouped = await svc.GetAsync(noOosMemberId, groupedSnapId);
            var noOosCounts = noOosGrouped.Rows.ToDictionary(r => (QualityReportRecordType)r[0]!, r => Convert.ToInt32(r[1]));
            Assert.False(noOosCounts.ContainsKey(QualityReportRecordType.Oos));
            Assert.Equal(2, noOosCounts[QualityReportRecordType.Deviation]);
            Assert.Equal(1, noOosCounts[QualityReportRecordType.Capa]);

            // Ungrouped projection strips internal keys (type, number, sectionId) and filters to the 3 visible rows.
            var noOosUngrouped = await svc.GetAsync(noOosMemberId, ungroupedSnapId);
            Assert.Equal(["status"], noOosUngrouped.Columns.Select(c => c.Key));
            Assert.Equal(3, noOosUngrouped.RowCount);

            // Restricted analyst sees only the 1 OOS + 1 Deviation they own (0 unowned CAPA / 0 owner records).
            var analystGrouped = await svc.GetAsync(restrictedAnalystId, groupedSnapId);
            var analystCounts = analystGrouped.Rows.ToDictionary(r => (QualityReportRecordType)r[0]!, r => Convert.ToInt32(r[1]));
            Assert.Equal(1, analystCounts[QualityReportRecordType.Oos]);
            Assert.Equal(1, analystCounts[QualityReportRecordType.Deviation]);
            Assert.False(analystCounts.ContainsKey(QualityReportRecordType.Capa));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    public async Task Pre_run_owner_checks_pause_immediately_without_running_or_counting_failure()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var inactiveOwnerId = await CreateUserAsync(tag + "iown", deptId, [PermissionConstants.ReportsBuild], [sectionA], "iown@" + tag + ".test");
        var lostShareOwnerId = await CreateUserAsync(tag + "sown", deptId, [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA], "sown@" + tag + ".test");
        var recipientId = await CreateUserAsync(tag + "rec", deptId, [PermissionConstants.ReportsBuild], [sectionA], "rec@" + tag + ".test");

        await SeedResultAsync(tag, sectionA, inactiveOwnerId, "VAL-1", 1m);

        var spec = new ReportSpec { Dataset = "results", Columns = ["reportedValue"], Filters = [new("subjectName", ReportOperator.Eq, [tag])] };
        var r1 = await CreateSavedReportAsync(inactiveOwnerId, "Inactive Own " + tag, spec);
        var r2 = await CreateSavedReportAsync(lostShareOwnerId, "Lost Share " + tag, spec);

        int s1Id;
        int s2Id;
        var initialNextRun = T0.UtcDateTime;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = inactiveOwnerId;
            s1Id = (await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(inactiveOwnerId, r1,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [inactiveOwnerId], []))).Id;
            arrangeDb.CurrentUserId = lostShareOwnerId;
            s2Id = (await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(lostShareOwnerId, r2,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [recipientId], []))).Id;

            var sRows = await arrangeDb.ReportSchedules.Where(s => s.Id == s1Id || s.Id == s2Id).ToListAsync();
            foreach (var s in sRows) s.NextRunAtUtc = initialNextRun;
            await arrangeDb.SaveChangesAsync();

            var inactiveUser = await arrangeDb.Users.SingleAsync(u => u.Id == inactiveOwnerId);
            inactiveUser.IsActive = false;

            var shareOwnerRoleId = await arrangeDb.Users.Where(u => u.Id == lostShareOwnerId).Select(u => u.RoleId).SingleAsync();
            var sharePermId = await arrangeDb.Permissions.Where(p => p.Code == PermissionConstants.ReportsShare).Select(p => p.Id).SingleAsync();
            var rp = await arrangeDb.RolePermissions.SingleAsync(x => x.RoleId == shareOwnerRoleId && x.PermissionId == sharePermId);
            arrangeDb.RolePermissions.Remove(rp);
            await arrangeDb.SaveChangesAsync();
        }

        var emailSender = new RecordingEmailSender();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var proc = Processor(actDb, T0, emailSender);
            Assert.True(await proc.RunScheduleAsync(s1Id));
            Assert.True(await proc.RunScheduleAsync(s2Id));
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.ScheduleId == s1Id || s.ScheduleId == s2Id));

        var s1 = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == s1Id);
        Assert.False(s1.IsActive);
        Assert.Equal(T0.UtcDateTime, s1.PausedAtUtc);
        Assert.Equal(0, s1.ConsecutiveFailures);
        Assert.Equal(initialNextRun, s1.NextRunAtUtc);
        Assert.False(await assertDb.NotificationLogs.AsNoTracking().AnyAsync(n => n.UserId == inactiveOwnerId && n.Type == "ScheduledReportFailed"));
        Assert.DoesNotContain(emailSender.Sent, m => m.To.Contains("iown@" + tag));

        var s2 = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == s2Id);
        Assert.False(s2.IsActive);
        Assert.Equal(T0.UtcDateTime, s2.PausedAtUtc);
        Assert.Equal(0, s2.ConsecutiveFailures);
        Assert.Equal(initialNextRun, s2.NextRunAtUtc);
        Assert.True(await assertDb.NotificationLogs.AsNoTracking().AnyAsync(n => n.UserId == lostShareOwnerId && n.Type == "ScheduledReportFailed" && n.TargetId == r2));
        var sharePauseMail = Assert.Single(emailSender.Sent, m => m.To == "sown@" + tag + ".test");
        Assert.Contains($"/reports/saved/{r2}", sharePauseMail.Body);
        Assert.Contains("Scheduled report paused:", sharePauseMail.Subject);
        Assert.Contains("Status: Paused", sharePauseMail.Body);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    public async Task Concurrent_schedule_edit_skips_pass_without_failure_and_loop_survives_record_failure()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "conc@" + tag + ".test");
        await SeedResultAsync(tag, sectionA, ownerId, "C1", 3m);

        var r1 = await CreateSavedReportAsync(ownerId, "Conc " + tag, new ReportSpec
        {
            Dataset = "results", Columns = ["reportedValue"], Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });
        var r2 = await CreateSavedReportAsync(ownerId, "Loop2 " + tag, new ReportSpec
        {
            Dataset = "results", Columns = ["reportedValue"], Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int s1Id;
        int s2Id;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1))))
        {
            arrangeDb.CurrentUserId = ownerId;
            s1Id = (await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, r1,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []))).Id;
            s2Id = (await ScheduleService(arrangeDb, T0.AddHours(-1)).CreateAsync(ownerId, r2,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []))).Id;
            var s1 = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == s1Id);
            s1.NextRunAtUtc = T0.UtcDateTime;
            var s2 = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == s2Id);
            s2.NextRunAtUtc = T0.AddMinutes(1).UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        // 1) DbUpdateConcurrencyException during processing skips the pass cleanly without failure count.
        var email1 = new RecordingEmailSender();
        await using (var concDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var proc = Processor(concDb, T0, email1);
            proc.OnBeforeCommitAsync = _ => throw new DbUpdateConcurrencyException("Simulated concurrent edit");
            Assert.False(await proc.RunScheduleAsync(s1Id));
        }

        await using (var checkConcDb = fixture.CreateDbContext())
        {
            var s1AfterConc = await checkConcDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == s1Id);
            Assert.True(s1AfterConc.IsActive);
            Assert.Equal(0, s1AfterConc.ConsecutiveFailures);
            Assert.False(await checkConcDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.ScheduleId == s1Id));
            Assert.Empty(email1.Sent);
        }

        // 2) Exception from commit/failure path on s1 is caught and RunDueAsync still processes due s2.
        var tBoth = T0.AddMinutes(2);
        var email2 = new RecordingEmailSender();
        await using (var prepDb = fixture.CreateDbContext())
        {
            var s1Row = await prepDb.ReportSchedules.Include(s => s.Report).SingleAsync(s => s.Id == s1Id);
            var badOwnerId = await CreateUserAsync(tag + "bad", deptId, [PermissionConstants.ReportsBuild], [sectionA], "bad@" + tag + ".test", isActive: false);
            s1Row.Report!.OwnerUserId = badOwnerId;
            s1Row.NextRunAtUtc = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            var s2Row = await prepDb.ReportSchedules.SingleAsync(s => s.Id == s2Id);
            s2Row.NextRunAtUtc = new DateTime(2020, 1, 2, 0, 0, 0, DateTimeKind.Utc);
            await prepDb.SaveChangesAsync();
        }

        await using (var loopDb = fixture.CreateDbContext(new FixedTimeProvider(tBoth)))
        {
            var proc = Processor(loopDb, tBoth, email2);
            var firstCall = true;
            proc.OnBeforeCommitAsync = _ =>
            {
                if (firstCall)
                {
                    firstCall = false;
                    throw new InvalidOperationException("Simulated unhandled DB abort on schedule 1");
                }
                return Task.CompletedTask;
            };

            var handled = await proc.RunDueAsync();
            Assert.True(handled >= 1);
        }

        await using (var afterLoopDb = fixture.CreateDbContext())
        {
            Assert.True(await afterLoopDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.ScheduleId == s2Id));
            var s1Cleanup = await afterLoopDb.ReportSchedules.SingleAsync(s => s.Id == s1Id);
            s1Cleanup.IsActive = false;
            await afterLoopDb.SaveChangesAsync();
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-026")]
    public async Task Catch_up_after_downtime_runs_once_then_moves_to_next_future_slot()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "cu@" + tag + ".test");
        await SeedResultAsync(tag, sectionA, ownerId, "CU-1", 4m);

        var reportId = await CreateSavedReportAsync(ownerId, "Catchup " + tag, new ReportSpec
        {
            Dataset = "results", Columns = ["reportedValue"], Filters = [new("subjectName", ReportOperator.Eq, [tag])]
        });

        int scheduleId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddDays(-6))))
        {
            arrangeDb.CurrentUserId = ownerId;
            scheduleId = (await ScheduleService(arrangeDb, T0.AddDays(-6)).CreateAsync(ownerId, reportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(9, 0), [ownerId], []))).Id;
            var sched = await arrangeDb.ReportSchedules.SingleAsync(s => s.Id == scheduleId);
            // Missed 5 daily runs (2026-12-04 07:00 UTC); now is 2026-12-09 08:05 UTC (10:05 CairoPlus2).
            sched.NextRunAtUtc = new DateTime(2026, 12, 4, 7, 0, 0, DateTimeKind.Utc);
            await arrangeDb.SaveChangesAsync();
        }

        await using (var run1Db = fixture.CreateDbContext(new FixedTimeProvider(T0)))
            Assert.True(await Processor(run1Db, T0, new RecordingEmailSender()).RunDueAsync() >= 1);

        await using (var run2Db = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(1))))
            Assert.Equal(0, await Processor(run2Db, T0.AddMinutes(1), new RecordingEmailSender()).RunDueAsync());

        await using var assertDb = fixture.CreateDbContext();
        var snaps = await assertDb.ScheduledReportSnapshots.AsNoTracking().Where(s => s.ScheduleId == scheduleId).ToListAsync();
        Assert.Single(snaps);
        var after = await assertDb.ReportSchedules.AsNoTracking().SingleAsync(s => s.Id == scheduleId);
        Assert.Equal(new DateTime(2026, 12, 10, 7, 0, 0, DateTimeKind.Utc), after.NextRunAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-028")]
    public async Task Retention_enforces_90_day_cutoff_boundary_and_purges_over_100_rows_across_batches()
    {
        var tag = Tag();
        var (deptId, sectionA) = await CreateDepartmentAndSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", deptId, [PermissionConstants.ReportsBuild], [sectionA], "retb@" + tag + ".test");

        var compressed = ReportSnapshotPayload.Compress([new("reportedValue", "Reported value", ReportFieldType.Text)], [["ROW"]]).CompressedBytes;
        var cutoff = T0.UtcDateTime.AddDays(-90);
        int exactBoundaryId;
        int justInsideId;
        var expiredIds = new List<int>(103);

        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var expired = Enumerable.Range(0, 103).Select(i => new ScheduledReportSnapshot
            {
                ReportName = $"Exp {tag} {i}",
                Dataset = "results",
                OwnerUserId = ownerId,
                RecipientUserIds = [ownerId],
                RecipientSectionIds = [],
                RunAtUtc = cutoff.AddMinutes(-15 - i), // > 90.01 days old
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                RowsJson = compressed,
                RowCount = 1,
                RowsSha256 = new string('d', 64)
            }).ToList();

            var exact = new ScheduledReportSnapshot
            {
                ReportName = $"Exact {tag}",
                Dataset = "results",
                OwnerUserId = ownerId,
                RecipientUserIds = [ownerId],
                RecipientSectionIds = [],
                RunAtUtc = cutoff, // 90.00 days exactly -> not < cutoff
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                RowsJson = compressed,
                RowCount = 1,
                RowsSha256 = new string('e', 64)
            };

            var fresh = new ScheduledReportSnapshot
            {
                ReportName = $"Fresh {tag}",
                Dataset = "results",
                OwnerUserId = ownerId,
                RecipientUserIds = [ownerId],
                RecipientSectionIds = [],
                RunAtUtc = cutoff.AddMinutes(15), // 89.99 days old -> kept
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                RowsJson = compressed,
                RowCount = 1,
                RowsSha256 = new string('f', 64)
            };

            arrangeDb.ScheduledReportSnapshots.AddRange(expired);
            arrangeDb.ScheduledReportSnapshots.AddRange(exact, fresh);
            await arrangeDb.SaveChangesAsync();

            expiredIds.AddRange(expired.Select(s => s.Id));
            exactBoundaryId = exact.Id;
            justInsideId = fresh.Id;
        }

        int deletedCount;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var retention = new ScheduledReportSnapshotRetentionService(
                actDb, new LabClock(new FixedTimeProvider(T0), CairoPlus2),
                Options.Create(new ReportOptions { SnapshotRetentionDays = 90 }));
            deletedCount = await retention.PurgeExpiredAsync();
        }

        Assert.True(deletedCount >= 103);

        await using var assertDb = fixture.CreateDbContext();
        Assert.Equal(0, await assertDb.ScheduledReportSnapshots.AsNoTracking().CountAsync(s => expiredIds.Contains(s.Id)));
        Assert.True(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.Id == exactBoundaryId));
        Assert.True(await assertDb.ScheduledReportSnapshots.AsNoTracking().AnyAsync(s => s.Id == justInsideId));

        var expiredIdStrings = expiredIds.Select(id => id.ToString()).ToArray();
        Assert.Equal(103, await assertDb.AuditLogs.AsNoTracking().CountAsync(a =>
            a.EntityName == nameof(ScheduledReportSnapshot) && a.Action == "Delete" && expiredIdStrings.Contains(a.EntityId)));
    }

    private static string Tag() => Guid.NewGuid().ToString("N")[..10];

    private static ReportScheduleProcessor Processor(
        MicroLimsDbContext db, DateTimeOffset now, IEmailSender emailSender, int maxExportRows = 100)
    {
        var time = new FixedTimeProvider(now);
        var clock = new LabClock(time, CairoPlus2);
        var registry = new ReportDatasetRegistry([new ResultsDataset(db), new QualityRecordsDataset(db)]);
        var scopes = new UserSectionScopeService(db);
        var runner = new ReportRunner(registry, scopes, clock);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Frontend:Origin"] = "http://localhost:5173" })
            .Build();
        var publisher = new NotificationPublisher(db, time, config, clock);
        var outboxSender = new EmailOutboxSender(db, emailSender, time);
        return new ReportScheduleProcessor(
            db, registry, runner, publisher, clock,
            Options.Create(new ReportOptions { MaxExportRows = maxExportRows }),
            outboxSender, config);
    }

    private static ReportSnapshotService SnapshotService(MicroLimsDbContext db, DateTimeOffset now)
    {
        var clock = new LabClock(new FixedTimeProvider(now), CairoPlus2);
        var registry = new ReportDatasetRegistry([new ResultsDataset(db), new QualityRecordsDataset(db)]);
        return new ReportSnapshotService(db, registry, new UserSectionScopeService(db), clock);
    }

    private static ReportScheduleService ScheduleService(MicroLimsDbContext db, DateTimeOffset now)
    {
        var clock = new LabClock(new FixedTimeProvider(now), CairoPlus2);
        return new ReportScheduleService(db, new UserSectionScopeService(db), new PermissionService(db), clock);
    }

    private static SavedReportService ReportService(MicroLimsDbContext db, DateTimeOffset now)
    {
        var time = new FixedTimeProvider(now);
        var clock = new LabClock(time, CairoPlus2);
        var registry = new ReportDatasetRegistry([new ResultsDataset(db), new QualityRecordsDataset(db)]);
        var scopes = new UserSectionScopeService(db);
        var runner = new ReportRunner(registry, scopes, clock);
        var exports = new ReportExportService(
            runner, registry,
            [new CsvReportExporter(), new ExcelReportExporter(), new PdfReportExporter(new PdfGenerator())],
            db, clock, new DataExportAuditService(db, time),
            Options.Create(new ReportOptions { MaxExportRows = 100 }));
        return new SavedReportService(db, registry, runner, exports, scopes, new PermissionService(db), clock);
    }

    private async Task<(int DepartmentId, int SectionId)> CreateDepartmentAndSectionAsync(string name)
    {
        await using var db = fixture.CreateDbContext();
        var dept = new DocumentDepartment { Name = $"Dept {name}", Code = $"D{name}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var section = new DocumentSection { Name = $"Sec {name}", Code = $"S{name}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.Add(section);
        await db.SaveChangesAsync();
        return (dept.Id, section.Id);
    }

    private async Task<int> CreateSectionInDepartmentAsync(int departmentId, string name)
    {
        await using var db = fixture.CreateDbContext();
        var section = new DocumentSection { Name = $"Sec {name}", Code = $"S{name}", DepartmentId = departmentId, IsActive = true };
        db.DocumentSections.Add(section);
        await db.SaveChangesAsync();
        return section.Id;
    }

    private async Task<int> CreateUserAsync(
        string tag, int departmentId, string[] permissionCodes, int[] sectionIds, string email,
        bool isActive = true, RoleType roleType = RoleType.Analyst)
    {
        await using var db = fixture.CreateDbContext();
        var role = new Role { Name = $"R {tag}", Type = roleType, IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var permIds = await db.Permissions.Where(p => permissionCodes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        Assert.Equal(permissionCodes.Length, permIds.Count);
        foreach (var pid in permIds)
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pid });

        var user = new User
        {
            FullName = $"User {tag}",
            Username = $"snap_{tag}",
            Email = email,
            PasswordHash = "test",
            RoleId = role.Id,
            IsActive = isActive
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        foreach (var sid in sectionIds)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = departmentId, SectionId = sid });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> CreateSavedReportAsync(int ownerId, string name, ReportSpec spec)
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0.AddHours(-1)));
        db.CurrentUserId = ownerId;
        var created = await ReportService(db, T0.AddHours(-1)).CreateAsync(ownerId, new SaveReportRequest(name, spec));
        return created.Id;
    }

    private async Task SeedResultAsync(string tag, int sectionId, int userId, string reportedValue, decimal numericValue)
    {
        await using var db = fixture.CreateDbContext();
        var cause = new CauseOfTesting { Name = $"Cause {tag}_{sectionId}_{Guid.NewGuid():N}"[..32] };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();

        var reference = $"SN{tag}{sectionId}_{Guid.NewGuid():N}"[..20]; // Sample.ReferenceNumber is varchar(20)
        var sample = new Sample
        {
            ReferenceNumber = reference, CauseOfTestingId = cause.Id, ReceivedByUserId = userId,
            ReceivedAt = T0.UtcDateTime, Status = SampleStatus.Approved
        };
        var testOrder = new TestOrder
        {
            Sample = sample, SectionId = sectionId, TestCode = "PH", Status = ApprovalStatus.Approved
        };
        var sourceSeq = Interlocked.Increment(ref _seedSourceSeq);
        db.ResultRecords.Add(new ResultRecord
        {
            Sample = sample, TestOrder = testOrder, ReferenceNumber = reference, SourceTable = $"sn_{tag}",
            SourceId = sourceSeq, TestCode = "PH", SubjectName = tag, Unit = "pH",
            NumericValue = numericValue, ReportedValue = reportedValue, ResultEnteredAt = T0.UtcDateTime,
            ResultEnteredByUserId = userId, ResultEnteredByName = "Owner", SampleStatus = SampleStatus.Approved
        });
        await db.SaveChangesAsync();
    }

    private async Task<WebApplication> StartHostAsync(int userId, string[] permissions)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(new TestIdentity(userId, permissions));
        builder.Services.AddAuthentication("ReportSnapshotTest")
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("ReportSnapshotTest", _ => { });
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddSingleton<IErrorCaptureService, NoErrorCapture>();
        builder.Services.AddScoped(_ => fixture.CreateDbContext());
        builder.Services.AddScoped(db => SnapshotService(db.GetRequiredService<MicroLimsDbContext>(), T0));
        builder.Services.AddControllers().AddApplicationPart(typeof(ReportSnapshotsController).Assembly)
            .AddJsonOptions(opts => ApiJsonOptions.Configure(opts.JsonSerializerOptions));
        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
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
