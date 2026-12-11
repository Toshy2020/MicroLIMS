using System.Globalization;
using System.Net.Mail;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed class ReportScheduleProcessor(
    IMicroLimsDbContext db,
    ReportDatasetRegistry datasets,
    ReportRunner runner,
    INotificationPublisher notifications,
    ILabClock clock,
    IOptions<ReportOptions> reportOptions,
    EmailOutboxSender? emailOutboxSender = null,
    IConfiguration? configuration = null,
    ILogger<ReportScheduleProcessor>? logger = null,
    IUserSectionScopeService? scopes = null,
    PermissionService? permissions = null)
{
    public const string WorkerProcessName = "ReportScheduleWorker";
    public const int MaxConsecutiveFailures = 3;
    private const int MaxEmailAddressLength = 320;

    /// <summary>Test seam: fault-injection hook invoked before transaction commit; null in production.</summary>
    internal Func<CancellationToken, Task>? OnBeforeCommitAsync { get; set; }

    public async Task<int> RunDueAsync(CancellationToken ct = default)
    {
        var nowUtc = clock.UtcNow.UtcDateTime;
        var dueIds = await db.ReportSchedules.AsNoTracking()
            .Where(s => s.IsActive && s.NextRunAtUtc <= nowUtc)
            .OrderBy(s => s.NextRunAtUtc)
            .ThenBy(s => s.Id)
            .Select(s => s.Id)
            .ToListAsync(ct);

        var processed = 0;
        var queuedEmails = 0;

        foreach (var scheduleId in dueIds)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                var outcome = await ProcessSingleAsync(scheduleId, ct);
                if (outcome.Handled)
                    processed++;
                queuedEmails += outcome.QueuedEmails;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                db.ChangeTracker.Clear();
                logger?.LogError(ex,
                    "[{Worker}] Unhandled failure while processing schedule {ScheduleId}; continuing pass.",
                    WorkerProcessName, scheduleId);
            }
        }

        if (queuedEmails > 0 && emailOutboxSender is not null && db.Database.CurrentTransaction is null)
        {
            await emailOutboxSender.SendDueAsync(Math.Max(50, queuedEmails), ct);
        }

        return processed;
    }

    /// <summary>Test seam: runs a single due schedule by id via the production processing path and dispatches queued email.</summary>
    internal async Task<bool> RunScheduleAsync(int scheduleId, CancellationToken ct = default)
    {
        var outcome = await ProcessSingleAsync(scheduleId, ct);
        if (outcome.QueuedEmails > 0 && emailOutboxSender is not null && db.Database.CurrentTransaction is null)
        {
            await emailOutboxSender.SendDueAsync(Math.Max(50, outcome.QueuedEmails), ct);
        }

        return outcome.Handled;
    }

    internal async Task<(bool Handled, int QueuedEmails)> ProcessSingleAsync(int scheduleId, CancellationToken ct)
    {
        var nowUtc = clock.UtcNow.UtcDateTime;
        var correlationId = Guid.NewGuid();

        var scheduleMeta = await db.ReportSchedules.AsNoTracking()
            .Where(s => s.Id == scheduleId)
            .Select(s => new
            {
                s.Id,
                s.IsActive,
                s.NextRunAtUtc,
                s.ReportId,
                ReportName = s.Report != null ? s.Report.Name : string.Empty,
                OwnerUserId = s.Report != null ? s.Report.OwnerUserId : 0,
                Dataset = s.Report != null ? s.Report.Dataset : string.Empty,
                SpecJson = s.Report != null ? s.Report.SpecJson : string.Empty,
                Recipients = s.Recipients.Select(r => new { r.UserId, r.SectionId }).ToList()
            })
            .SingleOrDefaultAsync(ct);

        if (scheduleMeta is null || !scheduleMeta.IsActive || scheduleMeta.NextRunAtUtc > nowUtc)
            return (false, 0);

        var metaRecipientUsers = scheduleMeta.Recipients
            .Where(r => r.UserId.HasValue)
            .Select(r => r.UserId!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToArray();
        var metaRecipientSections = scheduleMeta.Recipients
            .Where(r => r.SectionId.HasValue)
            .Select(r => r.SectionId!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToArray();

        var (ownerEligible, ownerActive) = await CheckOwnerEligibilityAsync(
            scheduleMeta.OwnerUserId, metaRecipientUsers, metaRecipientSections, ct);
        if (!ownerEligible)
        {
            try
            {
                var pausedOutcome = await PauseIneligibleScheduleAsync(scheduleId, ownerActive, nowUtc, ct);
                db.ChangeTracker.Clear();
                return pausedOutcome;
            }
            catch (DbUpdateConcurrencyException ex)
            {
                db.ChangeTracker.Clear();
                logger?.LogInformation(ex,
                    "[{Worker}] Schedule {ScheduleId} changed concurrently during owner-eligibility pause; skipping pass.",
                    WorkerProcessName, scheduleId);
                return (false, 0);
            }
        }

        try
        {
            if (!ReportSpecSanitizer.TryDeserializeSpec(scheduleMeta.SpecJson, scheduleMeta.Dataset, out var parsedSpec))
            {
                const string code = MessageCodes.Reports.SpecUnreadable;
                throw new BusinessRuleException(code, "This saved report's definition can no longer be read.");
            }

            var dataset = datasets.Resolve(parsedSpec.Dataset);
            var sanitized = ReportSpecSanitizer.StripRemovedFields(parsedSpec, dataset);
            var effectiveSpec = sanitized.Spec;
            ReportSpecValidator.Validate(effectiveSpec, dataset, clock.LabTimeZone);

            var ungroupedSpec = ReportSnapshotPayload.BuildUngroupedSpec(effectiveSpec, dataset);
            var maxRows = reportOptions.Value.MaxExportRows > 0
                ? reportOptions.Value.MaxExportRows
                : ReportOptions.DefaultMaxExportRows;

            var runResult = await runner.RunAsync(ungroupedSpec, scheduleMeta.OwnerUserId, maxRows, ct);
            var (compressedBytes, sha256) = ReportSnapshotPayload.Compress(runResult.Columns, runResult.Rows);

            var queuedEmails = await UnitOfWork.RunAsync(db, async () =>
            {
                if (!await TryClaimScheduleRowAsync(scheduleId, nowUtc, ct))
                    return -1;

                db.CurrentUserId = null;
                db.CurrentSystemProcessName = WorkerProcessName;

                var schedule = await db.ReportSchedules
                    .Include(s => s.Report)
                    .Include(s => s.Recipients)
                    .SingleOrDefaultAsync(s => s.Id == scheduleId, ct);

                if (schedule is null || !schedule.IsActive || schedule.NextRunAtUtc > nowUtc || schedule.Report is null)
                    return -1;

                var recipientUserIds = schedule.Recipients
                    .Where(r => r.UserId.HasValue)
                    .Select(r => r.UserId!.Value)
                    .Distinct()
                    .OrderBy(id => id)
                    .ToArray();

                var recipientSectionIds = schedule.Recipients
                    .Where(r => r.SectionId.HasValue)
                    .Select(r => r.SectionId!.Value)
                    .Distinct()
                    .OrderBy(id => id)
                    .ToArray();

                var snapshot = new ScheduledReportSnapshot
                {
                    ReportId = schedule.ReportId,
                    ScheduleId = schedule.Id,
                    ReportName = scheduleMeta.ReportName,
                    Dataset = effectiveSpec.Dataset,
                    OwnerUserId = scheduleMeta.OwnerUserId,
                    RecipientUserIds = recipientUserIds,
                    RecipientSectionIds = recipientSectionIds,
                    RunAtUtc = nowUtc,
                    SpecJson = scheduleMeta.SpecJson,
                    RowsJson = compressedBytes,
                    RowCount = runResult.Rows.Count,
                    RowsSha256 = sha256
                };

                db.ScheduledReportSnapshots.Add(snapshot);
                await db.SaveChangesAsync(ct);

                db.AuditLogs.Add(new AuditLog
                {
                    EntityName = nameof(ScheduledReportSnapshot),
                    EntityId = snapshot.Id.ToString(CultureInfo.InvariantCulture),
                    Action = "Create",
                    ActionCode = "ScheduledReportSnapshotCreated",
                    ActionCategory = AuditActionCategory.ImportExport,
                    UserId = scheduleMeta.OwnerUserId,
                    ActorType = ActorType.User,
                    SystemProcessName = WorkerProcessName,
                    Timestamp = nowUtc,
                    CorrelationId = correlationId,
                    PreviousValue = null,
                    NewValue = ReportSnapshotPayload.BuildAuditSummaryJson(snapshot)
                });

                schedule.LastRunAtUtc = nowUtc;
                schedule.NextRunAtUtc = ReportScheduleCalendar.NextRun(schedule, nowUtc, clock.LabTimeZone);
                schedule.ConsecutiveFailures = 0;
                schedule.UpdatedAtUtc = nowUtc;

                var emails = await StageSuccessNoticesAsync(
                    snapshot.Id,
                    scheduleMeta.ReportName,
                    scheduleMeta.OwnerUserId,
                    recipientUserIds,
                    recipientSectionIds,
                    nowUtc,
                    ct);

                await db.SaveChangesAsync(ct);

                if (OnBeforeCommitAsync is not null)
                    await OnBeforeCommitAsync(ct);

                return emails;
            }, ct);

            db.ChangeTracker.Clear();
            return queuedEmails < 0 ? (false, 0) : (true, queuedEmails);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            db.ChangeTracker.Clear();
            logger?.LogInformation(ex,
                "[{Worker}] Schedule {ScheduleId} changed concurrently; skipping pass without failure count.",
                WorkerProcessName, scheduleId);
            return (false, 0);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            db.ChangeTracker.Clear();
            logger?.LogWarning(ex,
                "[{Worker}] Scheduled report run failed for schedule {ScheduleId} (report {ReportId}).",
                WorkerProcessName, scheduleId, scheduleMeta.ReportId);

            try
            {
                var failureEmails = await RecordFailureAsync(scheduleId, nowUtc, ct);
                db.ChangeTracker.Clear();
                return (true, failureEmails);
            }
            catch (DbUpdateConcurrencyException concurrencyEx)
            {
                db.ChangeTracker.Clear();
                logger?.LogInformation(concurrencyEx,
                    "[{Worker}] Schedule {ScheduleId} changed concurrently while recording failure; skipping pass.",
                    WorkerProcessName, scheduleId);
                return (false, 0);
            }
        }
    }

    private async Task<(bool Eligible, bool OwnerActive)> CheckOwnerEligibilityAsync(
        int ownerUserId, int[] recipientUserIds, int[] recipientSectionIds, CancellationToken ct)
    {
        var ownerActive = await db.Users.AsNoTracking()
            .AnyAsync(u => u.Id == ownerUserId && u.IsActive, ct);
        if (!ownerActive)
            return (false, false);

        var permissionService = permissions ?? new PermissionService(db);
        if (!await permissionService.UserHasPermissionAsync(ownerUserId, PermissionConstants.ReportsBuild, ct))
            return (false, true);

        var hasOtherRecipients = recipientSectionIds.Length > 0 || recipientUserIds.Any(id => id != ownerUserId);
        if (hasOtherRecipients && !await permissionService.UserHasPermissionAsync(ownerUserId, PermissionConstants.ReportsShare, ct))
            return (false, true);

        if (recipientSectionIds.Length > 0)
        {
            var activeSections = await db.DocumentSections.AsNoTracking()
                .CountAsync(s => recipientSectionIds.Contains(s.Id) && s.IsActive, ct);
            if (activeSections != recipientSectionIds.Length)
                return (false, true);

            var scopeService = scopes ?? new UserSectionScopeService(db);
            var ownerReadable = await scopeService.GetReadableSectionIdsAsync(ownerUserId, ct);
            if (ownerReadable is not null && recipientSectionIds.Any(sid => !ownerReadable.Contains(sid)))
                return (false, true);
        }

        return (true, true);
    }

    private async Task<(bool Handled, int QueuedEmails)> PauseIneligibleScheduleAsync(
        int scheduleId, bool notifyOwner, DateTime nowUtc, CancellationToken ct)
    {
        return await UnitOfWork.RunAsync(db, async () =>
        {
            if (!await TryClaimScheduleRowAsync(scheduleId, nowUtc, ct))
                return (false, 0);

            db.CurrentUserId = null;
            db.CurrentSystemProcessName = WorkerProcessName;

            var schedule = await db.ReportSchedules
                .Include(s => s.Report)
                .SingleOrDefaultAsync(s => s.Id == scheduleId, ct);

            if (schedule is null || !schedule.IsActive || schedule.NextRunAtUtc > nowUtc || schedule.Report is null)
                return (false, 0);

            schedule.IsActive = false;
            schedule.PausedAtUtc = nowUtc;
            schedule.UpdatedAtUtc = nowUtc;

            var queued = notifyOwner
                ? await StageFailureNoticeAsync(
                    schedule.Id,
                    schedule.Report.Id,
                    schedule.Report.Name,
                    schedule.Report.OwnerUserId,
                    schedule.ConsecutiveFailures,
                    paused: true,
                    nowUtc,
                    ct,
                    ownerEligibilityPaused: true)
                : 0;

            await db.SaveChangesAsync(ct);

            if (OnBeforeCommitAsync is not null)
                await OnBeforeCommitAsync(ct);

            return (true, queued);
        }, ct);
    }

    private async Task<int> RecordFailureAsync(int scheduleId, DateTime nowUtc, CancellationToken ct)
    {
        return await UnitOfWork.RunAsync(db, async () =>
        {
            if (!await TryClaimScheduleRowAsync(scheduleId, nowUtc, ct))
                return 0;

            db.CurrentUserId = null;
            db.CurrentSystemProcessName = WorkerProcessName;

            var schedule = await db.ReportSchedules
                .Include(s => s.Report)
                .SingleOrDefaultAsync(s => s.Id == scheduleId, ct);

            if (schedule is null || !schedule.IsActive || schedule.NextRunAtUtc > nowUtc)
                return 0;

            schedule.ConsecutiveFailures++;
            schedule.UpdatedAtUtc = nowUtc;
            schedule.NextRunAtUtc = ReportScheduleCalendar.NextRun(schedule, nowUtc, clock.LabTimeZone);

            var paused = schedule.ConsecutiveFailures >= MaxConsecutiveFailures;
            if (paused)
            {
                schedule.IsActive = false;
                schedule.PausedAtUtc = nowUtc;
            }

            var queued = 0;
            if (schedule.Report is { } report)
            {
                queued = await StageFailureNoticeAsync(
                    schedule.Id,
                    report.Id,
                    report.Name,
                    report.OwnerUserId,
                    schedule.ConsecutiveFailures,
                    paused,
                    nowUtc,
                    ct);
            }

            await db.SaveChangesAsync(ct);
            return queued;
        }, ct);
    }

    private async Task<bool> TryClaimScheduleRowAsync(int scheduleId, DateTime nowUtc, CancellationToken ct)
    {
        var efDb = db as DbContext;
        if (efDb is null || !efDb.Database.IsRelational() ||
            efDb.Database.ProviderName?.Contains("Npgsql", StringComparison.OrdinalIgnoreCase) != true)
            return true;

        var claimed = await efDb.Database
            .SqlQuery<int>($@"
                SELECT ""Id"" AS ""Value""
                FROM ""ReportSchedules""
                WHERE ""Id"" = {scheduleId}
                  AND ""IsActive"" = TRUE
                  AND ""NextRunAtUtc"" <= {nowUtc}
                FOR UPDATE SKIP LOCKED")
            .ToListAsync(ct);

        return claimed.Count == 1;
    }

    private async Task<int> StageSuccessNoticesAsync(
        int snapshotId,
        string reportName,
        int ownerUserId,
        int[] recipientUserIds,
        int[] recipientSectionIds,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var recipientEmails = await ResolveRecipientEmailsAsync(ownerUserId, recipientUserIds, recipientSectionIds, ct);
        if (recipientEmails.Count == 0)
            return 0;

        var runTimeText = FormatLabTime(nowUtc);
        var linkPath = $"/reports/snapshots/{snapshotId}";
        var appBaseUrl = NotificationEmailComposer.ResolveAppBaseUrl(configuration);
        var fullLink = $"{appBaseUrl}{linkPath}";
        var dedupeKey = $"report-snapshot:{snapshotId}";

        await notifications.PublishAsync(new NotificationRequest(
            Type: "ScheduledReportReady",
            UserIds: recipientEmails.Keys.ToArray(),
            Message: $"Report \"{reportName}\" ran at {runTimeText}. Open: {linkPath}",
            TargetType: nameof(ScheduledReportSnapshot),
            TargetId: snapshotId,
            SectionId: null,
            DedupeKey: dedupeKey), ct);

        var subject = $"Scheduled report ready: {reportName}";
        var body = $"Report: {reportName}\nRun time: {runTimeText}\nLink: {fullLink}";

        return StageOutboxRows(recipientEmails, dedupeKey, subject, body, nowUtc);
    }

    private async Task<int> StageFailureNoticeAsync(
        int scheduleId,
        int reportId,
        string reportName,
        int ownerUserId,
        int consecutiveFailures,
        bool paused,
        DateTime nowUtc,
        CancellationToken ct,
        bool ownerEligibilityPaused = false)
    {
        var owner = await db.Users.AsNoTracking()
            .Where(u => u.Id == ownerUserId && u.IsActive)
            .Select(u => new { u.Id, u.Email })
            .SingleOrDefaultAsync(ct);

        if (owner is null)
            return 0;

        var runTimeText = FormatLabTime(nowUtc);
        var linkPath = $"/reports/saved/{reportId}";
        var appBaseUrl = NotificationEmailComposer.ResolveAppBaseUrl(configuration);
        var fullLink = $"{appBaseUrl}{linkPath}";
        var dedupeKey = $"report-schedule-failed:{scheduleId}:{nowUtc.Ticks}:{consecutiveFailures}:{(ownerEligibilityPaused ? "inelig" : "run")}";

        var message = ownerEligibilityPaused
            ? $"Scheduled report \"{reportName}\" was paused at {runTimeText} because owner permissions or recipient laboratory access changed. Open: {linkPath}"
            : paused
                ? $"Scheduled report \"{reportName}\" failed at {runTimeText} and has been paused after {consecutiveFailures} consecutive failures. Open: {linkPath}"
                : $"Scheduled report \"{reportName}\" failed at {runTimeText} (attempt {consecutiveFailures} of {MaxConsecutiveFailures}). Open: {linkPath}";

        await notifications.PublishAsync(new NotificationRequest(
            Type: "ScheduledReportFailed",
            UserIds: [owner.Id],
            Message: message,
            TargetType: nameof(SavedReport),
            TargetId: reportId,
            SectionId: null,
            DedupeKey: dedupeKey,
            Severity: paused ? "error" : "warning"), ct);

        var subject = paused
            ? $"Scheduled report paused: {reportName}"
            : $"Scheduled report failed: {reportName}";
        var statusLine = ownerEligibilityPaused
            ? "Status: Paused because owner permissions or recipient laboratory access changed."
            : paused
                ? $"Status: Paused after {consecutiveFailures} consecutive failures."
                : $"Status: Run failed (attempt {consecutiveFailures} of {MaxConsecutiveFailures}).";
        var body = $"Report: {reportName}\nRun time: {runTimeText}\n{statusLine}\nLink: {fullLink}";

        return StageOutboxRows(new Dictionary<int, string?> { [owner.Id] = owner.Email }, dedupeKey, subject, body, nowUtc);
    }

    private int StageOutboxRows(
        Dictionary<int, string?> recipientEmails,
        string dedupeKey,
        string subject,
        string body,
        DateTime nowUtc)
    {
        var staged = 0;
        foreach (var (userId, rawEmail) in recipientEmails)
        {
            if (string.IsNullOrWhiteSpace(rawEmail))
                continue;
            if (!MailAddress.TryCreate(rawEmail.Trim(), out var addr) || addr.Address.Length > MaxEmailAddressLength)
                continue;

            var localLog = db.NotificationLogs.Local
                .FirstOrDefault(n => n.UserId == userId && n.DedupeKey == dedupeKey);

            db.EmailOutbox.Add(new EmailOutbox
            {
                NotificationLog = localLog,
                UserId = userId,
                ToAddress = addr.Address,
                Subject = subject,
                Body = body,
                Kind = EmailOutboxKind.Immediate,
                CreatedAt = nowUtc,
                NextAttemptAt = nowUtc,
                Attempts = 0
            });
            staged++;
        }

        return staged;
    }

    private async Task<Dictionary<int, string?>> ResolveRecipientEmailsAsync(
        int ownerUserId, int[] recipientUserIds, int[] recipientSectionIds, CancellationToken ct)
    {
        var directUserIds = recipientUserIds.Append(ownerUserId).Distinct().ToArray();
        var activeDirectUsers = await db.Users.AsNoTracking()
            .Where(u => directUserIds.Contains(u.Id) && u.IsActive)
            .Select(u => new { u.Id, u.Email })
            .ToListAsync(ct);

        var result = new Dictionary<int, string?>();
        foreach (var u in activeDirectUsers)
            result[u.Id] = u.Email;

        if (recipientSectionIds.Length > 0)
        {
            var activeSections = await db.DocumentSections.AsNoTracking()
                .Where(s => recipientSectionIds.Contains(s.Id) && s.IsActive)
                .Select(s => new { s.Id, s.DepartmentId, DepartmentActive = s.Department.IsActive })
                .ToListAsync(ct);

            var secIds = activeSections.Select(s => s.Id).ToArray();
            var deptIds = activeSections.Where(s => s.DepartmentActive).Select(s => s.DepartmentId).Distinct().ToArray();

            if (secIds.Length > 0 || deptIds.Length > 0)
            {
                var sectionUsers = await db.Users.AsNoTracking()
                    .Where(u => u.IsActive && db.UserOrgMemberships.Any(m =>
                        m.UserId == u.Id &&
                        ((m.SectionId != null && secIds.Contains(m.SectionId.Value)) ||
                         (m.SectionId == null && deptIds.Contains(m.DepartmentId)))))
                    .Select(u => new { u.Id, u.Email })
                    .ToListAsync(ct);

                foreach (var u in sectionUsers)
                    result.TryAdd(u.Id, u.Email);
            }
        }

        return result;
    }

    private string FormatLabTime(DateTime utc)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), clock.LabTimeZone);
        return $"{local.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)} ({clock.LabTimeZone.Id})";
    }
}
