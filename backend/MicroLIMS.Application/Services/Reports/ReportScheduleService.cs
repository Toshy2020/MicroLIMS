using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed record ReportScheduleRecipientUserDto(int Id, string FullName, string Username);
public sealed record ReportScheduleRecipientSectionDto(int Id, string Name);

public sealed record ReportScheduleDto(
    int Id,
    uint Version,
    int ReportId,
    ReportScheduleFrequency Frequency,
    DayOfWeek? Weekday,
    int? DayOfMonth,
    TimeOnly LocalTime,
    IReadOnlyList<int> RecipientUserIds,
    IReadOnlyList<int> RecipientSectionIds,
    IReadOnlyList<ReportScheduleRecipientUserDto> RecipientUsers,
    IReadOnlyList<ReportScheduleRecipientSectionDto> RecipientSections,
    bool IsActive,
    int ConsecutiveFailures,
    DateTime? PausedAtUtc,
    DateTime NextRunAtUtc,
    DateTime? LastRunAtUtc,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc);

public sealed record SaveReportScheduleRequest(
    ReportScheduleFrequency Frequency,
    DayOfWeek? Weekday,
    int? DayOfMonth,
    TimeOnly LocalTime,
    int[]? RecipientUserIds = null,
    int[]? RecipientSectionIds = null);

public sealed record UpdateReportScheduleRequest(
    ReportScheduleFrequency Frequency,
    DayOfWeek? Weekday,
    int? DayOfMonth,
    TimeOnly LocalTime,
    int[]? RecipientUserIds = null,
    int[]? RecipientSectionIds = null,
    uint? Version = null);

public sealed class ReportScheduleService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scopes,
    PermissionService permissions,
    ILabClock clock)
{
    public async Task<IReadOnlyList<ReportScheduleDto>> ListAsync(int userId, int reportId, CancellationToken ct = default)
    {
        await EnsureOwnerAsync(userId, reportId, ct);

        var rows = await ProjectRows(
            db.ReportSchedules.AsNoTracking()
                .Where(s => s.ReportId == reportId)
                .OrderBy(s => s.Id))
            .ToListAsync(ct);

        return rows.Select(ToDto).ToArray();
    }

    public async Task<ReportScheduleDto> CreateAsync(
        int userId, int reportId, SaveReportScheduleRequest request, CancellationToken ct = default)
    {
        await EnsureOwnerAsync(userId, reportId, ct);
        await EnsureBuildPermissionAsync(userId, ct);

        if (request is null)
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid schedule settings.");

        ReportScheduleCalendar.ValidateSchedule(request.Frequency, request.Weekday, request.DayOfMonth);
        var (recipientUserIds, recipientSectionIds) = await ValidateAndNormalizeRecipientsAsync(
            userId, request.RecipientUserIds, request.RecipientSectionIds, ct);

        var weekday = request.Frequency == ReportScheduleFrequency.Weekly ? request.Weekday : null;
        var dayOfMonth = request.Frequency == ReportScheduleFrequency.Monthly ? request.DayOfMonth : null;
        var now = clock.UtcNow.UtcDateTime;

        var schedule = new ReportSchedule
        {
            ReportId = reportId,
            Frequency = request.Frequency,
            Weekday = weekday,
            DayOfMonth = dayOfMonth,
            LocalTime = request.LocalTime,
            IsActive = true,
            ConsecutiveFailures = 0,
            PausedAtUtc = null,
            NextRunAtUtc = ReportScheduleCalendar.NextRun(
                request.Frequency, weekday, dayOfMonth, request.LocalTime, now, clock.LabTimeZone),
            LastRunAtUtc = null,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        foreach (var recipientUserId in recipientUserIds)
            schedule.Recipients.Add(new ReportScheduleRecipient { UserId = recipientUserId });

        foreach (var recipientSectionId in recipientSectionIds)
            schedule.Recipients.Add(new ReportScheduleRecipient { SectionId = recipientSectionId });

        db.ReportSchedules.Add(schedule);
        await db.SaveChangesAsync(ct);

        return await GetDtoAsync(schedule.Id, ct);
    }

    public async Task<ReportScheduleDto> UpdateAsync(
        int userId, int reportId, int scheduleId, UpdateReportScheduleRequest request, CancellationToken ct = default)
    {
        await EnsureOwnerAsync(userId, reportId, ct);

        var schedule = await LoadScheduleForMutationAsync(reportId, scheduleId, ct);
        EnsureVersion(schedule, request?.Version);
        await EnsureBuildPermissionAsync(userId, ct);

        if (request is null)
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid schedule settings.");

        ReportScheduleCalendar.ValidateSchedule(request.Frequency, request.Weekday, request.DayOfMonth);
        var (recipientUserIds, recipientSectionIds) = await ValidateAndNormalizeRecipientsAsync(
            userId, request.RecipientUserIds, request.RecipientSectionIds, ct);

        var weekday = request.Frequency == ReportScheduleFrequency.Weekly ? request.Weekday : null;
        var dayOfMonth = request.Frequency == ReportScheduleFrequency.Monthly ? request.DayOfMonth : null;
        var now = clock.UtcNow.UtcDateTime;

        schedule.Frequency = request.Frequency;
        schedule.Weekday = weekday;
        schedule.DayOfMonth = dayOfMonth;
        schedule.LocalTime = request.LocalTime;
        schedule.NextRunAtUtc = ReportScheduleCalendar.NextRun(
            request.Frequency, weekday, dayOfMonth, request.LocalTime, now, clock.LabTimeZone);
        schedule.UpdatedAtUtc = now;
        db.Entry(schedule).Property(s => s.UpdatedAtUtc).IsModified = true;

        SyncRecipients(schedule, recipientUserIds, recipientSectionIds);

        await db.SaveChangesAsync(ct);

        return await GetDtoAsync(schedule.Id, ct);
    }

    public async Task DeleteAsync(int userId, int reportId, int scheduleId, CancellationToken ct = default)
    {
        await EnsureOwnerAsync(userId, reportId, ct);

        var schedule = await LoadScheduleForMutationAsync(reportId, scheduleId, ct);
        RecordVersion.EnsureCurrent(db, schedule);

        if (schedule.Recipients.Count > 0)
            db.ReportScheduleRecipients.RemoveRange(schedule.Recipients);

        db.ReportSchedules.Remove(schedule);
        await db.SaveChangesAsync(ct);
    }

    public async Task<ReportScheduleDto> ResumeAsync(int userId, int reportId, int scheduleId, CancellationToken ct = default)
    {
        await EnsureOwnerAsync(userId, reportId, ct);

        var schedule = await LoadScheduleForMutationAsync(reportId, scheduleId, ct);
        RecordVersion.EnsureCurrent(db, schedule);
        await EnsureBuildPermissionAsync(userId, ct);

        var currentUserIds = schedule.Recipients
            .Where(r => r.UserId.HasValue)
            .Select(r => r.UserId!.Value)
            .ToArray();
        var currentSectionIds = schedule.Recipients
            .Where(r => r.SectionId.HasValue)
            .Select(r => r.SectionId!.Value)
            .ToArray();

        await ValidateAndNormalizeRecipientsAsync(userId, currentUserIds, currentSectionIds, ct);

        var now = clock.UtcNow.UtcDateTime;
        schedule.IsActive = true;
        schedule.PausedAtUtc = null;
        schedule.ConsecutiveFailures = 0;
        schedule.NextRunAtUtc = ReportScheduleCalendar.NextRun(schedule, now, clock.LabTimeZone);
        schedule.UpdatedAtUtc = now;
        db.Entry(schedule).Property(s => s.UpdatedAtUtc).IsModified = true;

        await db.SaveChangesAsync(ct);

        return await GetDtoAsync(schedule.Id, ct);
    }

    private async Task EnsureOwnerAsync(int userId, int reportId, CancellationToken ct)
    {
        var ownerUserId = await db.SavedReports.AsNoTracking()
            .Where(r => r.Id == reportId)
            .Select(r => (int?)r.OwnerUserId)
            .SingleOrDefaultAsync(ct);

        if (ownerUserId is null)
            throw ReportNotFound();

        if (ownerUserId.Value == userId)
            return;

        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var isSharedWithUser = await db.ReportShares.AsNoTracking()
            .AnyAsync(s => s.ReportId == reportId && (s.SectionId == null || readable == null || readable.Contains(s.SectionId.Value)), ct);

        if (!isSharedWithUser)
            throw ReportNotFound();

        throw Refuse(MessageCodes.Reports.OwnerOnly, "Only the report owner can modify, share or delete this saved report.");
    }

    private async Task EnsureBuildPermissionAsync(int userId, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.ReportsBuild, ct))
            throw AccessDenied(MessageCodes.Reports.ScheduleBuildPermissionRequired, "You do not have permission to schedule reports.");
    }

    private async Task<ReportSchedule> LoadScheduleForMutationAsync(int reportId, int scheduleId, CancellationToken ct) =>
        await db.ReportSchedules
            .Include(s => s.Recipients)
            .SingleOrDefaultAsync(s => s.Id == scheduleId && s.ReportId == reportId, ct)
        ?? throw ScheduleNotFound();

    private void EnsureVersion(ReportSchedule schedule, uint? bodyVersion)
    {
        RecordVersion.EnsureCurrent(db, schedule);
        if (bodyVersion is uint v && v != schedule.Version)
            throw new DbUpdateConcurrencyException(
                $"ReportSchedule changed after the form was loaded (version {v}, now {schedule.Version}).");
    }

    private async Task<(int[] UserIds, int[] SectionIds)> ValidateAndNormalizeRecipientsAsync(
        int ownerUserId, int[]? rawUserIds, int[]? rawSectionIds, CancellationToken ct)
    {
        var userIds = (rawUserIds ?? []).Distinct().ToArray();
        var sectionIds = (rawSectionIds ?? []).Distinct().ToArray();

        if (userIds.Length == 0 && sectionIds.Length == 0)
            throw Refuse(MessageCodes.Reports.ScheduleRecipientRequired, "Choose at least one recipient user or laboratory.");

        var hasOtherRecipients = sectionIds.Length > 0 || userIds.Any(id => id != ownerUserId);
        if (hasOtherRecipients && !await permissions.UserHasPermissionAsync(ownerUserId, PermissionConstants.ReportsShare, ct))
            throw AccessDenied(
                MessageCodes.Reports.ScheduleSharePermissionRequired,
                "You do not have permission to schedule reports for other users or laboratories.");

        if (userIds.Length > 0)
        {
            var activeUsers = await db.Users.AsNoTracking()
                .Where(u => userIds.Contains(u.Id) && u.IsActive)
                .Select(u => u.Id)
                .ToListAsync(ct);

            if (activeUsers.Count != userIds.Length)
                throw Refuse(MessageCodes.Reports.ScheduleRecipientUserInactive, "Every scheduled recipient user must be active.");
        }

        if (sectionIds.Length > 0)
        {
            var activeSections = await db.DocumentSections.AsNoTracking()
                .Where(s => sectionIds.Contains(s.Id) && s.IsActive)
                .Select(s => s.Id)
                .ToListAsync(ct);

            if (activeSections.Count != sectionIds.Length)
                throw Refuse(MessageCodes.Reports.ScheduleSectionNotFound, "The selected laboratory section was not found.");

            var readable = await scopes.GetReadableSectionIdsAsync(ownerUserId, ct);
            if (readable is not null && sectionIds.Any(sid => !readable.Contains(sid)))
                throw Refuse(MessageCodes.Reports.ScheduleSectionNotReadable, "You can only schedule a report for laboratories you can read.");
        }

        return (userIds, sectionIds);
    }

    private void SyncRecipients(ReportSchedule schedule, int[] desiredUserIds, int[] desiredSectionIds)
    {
        var desiredUsers = desiredUserIds.ToHashSet();
        var desiredSections = desiredSectionIds.ToHashSet();

        var toRemove = schedule.Recipients
            .Where(r =>
                (r.UserId is { } uid && !desiredUsers.Contains(uid)) ||
                (r.SectionId is { } sid && !desiredSections.Contains(sid)))
            .ToList();

        if (toRemove.Count > 0)
            db.ReportScheduleRecipients.RemoveRange(toRemove);

        var existingUsers = schedule.Recipients
            .Where(r => r.UserId.HasValue)
            .Select(r => r.UserId!.Value)
            .ToHashSet();
        var existingSections = schedule.Recipients
            .Where(r => r.SectionId.HasValue)
            .Select(r => r.SectionId!.Value)
            .ToHashSet();

        foreach (var uid in desiredUserIds)
        {
            if (!existingUsers.Contains(uid))
                db.ReportScheduleRecipients.Add(new ReportScheduleRecipient { ScheduleId = schedule.Id, UserId = uid });
        }

        foreach (var sid in desiredSectionIds)
        {
            if (!existingSections.Contains(sid))
                db.ReportScheduleRecipients.Add(new ReportScheduleRecipient { ScheduleId = schedule.Id, SectionId = sid });
        }
    }

    private async Task<ReportScheduleDto> GetDtoAsync(int scheduleId, CancellationToken ct)
    {
        var row = await ProjectRows(db.ReportSchedules.AsNoTracking().Where(s => s.Id == scheduleId))
            .SingleAsync(ct);
        return ToDto(row);
    }

    private static IQueryable<ReportScheduleRow> ProjectRows(IQueryable<ReportSchedule> query) =>
        query.Select(s => new ReportScheduleRow(
            s.Id,
            s.Version,
            s.ReportId,
            s.Frequency,
            s.Weekday,
            s.DayOfMonth,
            s.LocalTime,
            s.IsActive,
            s.ConsecutiveFailures,
            s.PausedAtUtc,
            s.NextRunAtUtc,
            s.LastRunAtUtc,
            s.CreatedAtUtc,
            s.UpdatedAtUtc,
            s.Recipients
                .Where(r => r.UserId != null)
                .OrderBy(r => r.User != null ? r.User.FullName : string.Empty)
                .ThenBy(r => r.UserId)
                .Select(r => new ReportScheduleRecipientUserDto(
                    r.UserId ?? 0,
                    r.User != null ? r.User.FullName : string.Empty,
                    r.User != null ? r.User.Username : string.Empty))
                .ToList(),
            s.Recipients
                .Where(r => r.SectionId != null)
                .OrderBy(r => r.Section != null ? r.Section.Name : string.Empty)
                .ThenBy(r => r.SectionId)
                .Select(r => new ReportScheduleRecipientSectionDto(
                    r.SectionId ?? 0,
                    r.Section != null ? r.Section.Name : string.Empty))
                .ToList()));

    private static ReportScheduleDto ToDto(ReportScheduleRow row) => new(
        row.Id,
        row.Version,
        row.ReportId,
        row.Frequency,
        row.Weekday,
        row.DayOfMonth,
        row.LocalTime,
        row.RecipientUsers.Select(u => u.Id).ToArray(),
        row.RecipientSections.Select(s => s.Id).ToArray(),
        row.RecipientUsers,
        row.RecipientSections,
        row.IsActive,
        row.ConsecutiveFailures,
        row.PausedAtUtc,
        row.NextRunAtUtc,
        row.LastRunAtUtc,
        row.CreatedAtUtc,
        row.UpdatedAtUtc);

    private static BusinessRuleException Refuse(string code, string message) => new(code, message);
    private static NotFoundException ReportNotFound() => new(MessageCodes.Reports.SavedReportNotFound, "Saved report was not found.");
    private static NotFoundException ScheduleNotFound() => new(MessageCodes.Reports.ScheduleNotFound, "Report schedule was not found.");
    private static CodedAccessDeniedException AccessDenied(string code, string message) => new(code, message);

    private sealed record ReportScheduleRow(
        int Id,
        uint Version,
        int ReportId,
        ReportScheduleFrequency Frequency,
        DayOfWeek? Weekday,
        int? DayOfMonth,
        TimeOnly LocalTime,
        bool IsActive,
        int ConsecutiveFailures,
        DateTime? PausedAtUtc,
        DateTime NextRunAtUtc,
        DateTime? LastRunAtUtc,
        DateTime CreatedAtUtc,
        DateTime UpdatedAtUtc,
        List<ReportScheduleRecipientUserDto> RecipientUsers,
        List<ReportScheduleRecipientSectionDto> RecipientSections);
}
