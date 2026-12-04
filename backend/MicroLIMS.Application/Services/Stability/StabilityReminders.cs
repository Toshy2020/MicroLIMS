using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record StabilityReminderSetting(int SectionId, int? StabilityReminderLeadWorkingDays, uint? Version);
public sealed record StabilityReminderRequest(int? StabilityReminderLeadWorkingDays);

public sealed class StabilityReminders(IMicroLimsDbContext db, StabilityAccess access, IUserSectionScopeService sections, ILabClock clock)
{
    public Task<StabilityReminderSetting> GetAsync(int sectionId, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            await access.RequireSectionAsync(actor, sectionId, SectionAccess.Read, ct);
            if (!await db.DocumentSections.AsNoTracking().AnyAsync(s => s.Id == sectionId, ct))
                throw Missing("laboratory section");
            return await db.StabilitySectionSettings.AsNoTracking().Where(s => s.SectionId == sectionId)
                .Select(s => new StabilityReminderSetting(s.SectionId, s.StabilityReminderLeadWorkingDays, s.Version))
                .SingleOrDefaultAsync(ct) ?? new StabilityReminderSetting(sectionId, null, null);
        }, ct);

    public Task<StabilityReminderSetting> SaveAsync(int sectionId, StabilityReminderRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            await access.RequireSectionAsync(actor, sectionId, SectionAccess.Configure, ct);
            if (!await db.DocumentSections.AsNoTracking().AnyAsync(s => s.Id == sectionId && s.IsActive, ct))
                throw Missing("laboratory section");
            if (request.StabilityReminderLeadWorkingDays < 0)
                throw StabilityProtocolService.Invalid("Provide a nonnegative reminder lead in working days.");
            var setting = await db.StabilitySectionSettings.AsTracking().SingleOrDefaultAsync(s => s.SectionId == sectionId, ct);
            if (setting is null)
            {
                if (db.ExpectedVersion is not null) throw new StabilityConcurrencyException();
                setting = new() { SectionId = sectionId };
                db.StabilitySectionSettings.Add(setting);
            }
            else
            {
                access.RequireVersion(setting);
            }
            setting.StabilityReminderLeadWorkingDays = request.StabilityReminderLeadWorkingDays;
            await db.SaveChangesAsync(ct);
            return new StabilityReminderSetting(sectionId, setting.StabilityReminderLeadWorkingDays, setting.Version);
        }, ct);

    internal async Task<IReadOnlyList<MyTaskDto>> TasksAsync(int actor, IReadOnlyCollection<int>? dashboardSections, CancellationToken ct)
    {
        var permission = await (from u in db.Users.AsNoTracking()
                                join rp in db.RolePermissions.AsNoTracking() on u.RoleId equals rp.RoleId
                                join p in db.Permissions.AsNoTracking() on rp.PermissionId equals p.Id
                                where u.Id == actor && u.IsActive && u.Role != null && u.Role.IsActive
                                    && p.Code == PermissionConstants.StabilityPull
                                select u.Id).AnyAsync(ct);
        if (!permission) return [];

        var memberSections = await sections.GetMemberSectionIdsAsync(actor, ct);
        var scope = dashboardSections is null ? memberSections : memberSections.Intersect(dashboardSections).ToArray();
        var now = clock.UtcNow.UtcDateTime;
        var today = clock.LabToday;
        var due = await (from pull in db.StabilityPulls.AsNoTracking()
                         join placement in db.StabilityPlacements.AsNoTracking() on pull.PlacementId equals placement.Id
                         join protocol in db.StabilityProtocols.AsNoTracking() on placement.ProtocolId equals protocol.Id
                         join batch in db.StabilityBatches.AsNoTracking() on placement.BatchId equals batch.Id
                         join point in db.StabilityTimePoints.AsNoTracking() on pull.TimePointId equals point.Id
                         join study in db.StabilityStudyConditions.AsNoTracking() on placement.StudyConditionId equals study.Id
                         join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                         join setting in db.StabilitySectionSettings.AsNoTracking() on protocol.SectionId equals setting.SectionId into settings
                         from setting in settings.DefaultIfEmpty()
                         where scope.Contains(protocol.SectionId) && protocol.Status == StabilityProtocolStatus.Approved
                             && pull.Status == StabilityPullStatus.Scheduled
                         orderby pull.WindowStart, pull.Id
                         select new { pull.Id, ProtocolId = protocol.Id, protocol.SectionId, protocol.Number, batch.BatchNumber, point.Months,
                             condition.Code, pull.WindowStart, pull.WindowEnd,
                             Lead = setting == null ? null : setting.StabilityReminderLeadWorkingDays }).ToListAsync(ct);
        if (due.Count == 0) return [];
        var weekdays = await db.MonitoringSettings.AsNoTracking().Select(s => (int?)s.WorkingWeekdays).FirstOrDefaultAsync(ct)
            ?? new MonitoringSettings().WorkingWeekdays;
        var max = due.Max(p => p.WindowStart);
        var holidays = await db.LabCalendarDates.AsNoTracking().Where(d => d.Date >= today && d.Date <= max)
            .Select(d => d.Date).ToHashSetAsync(ct);

        return due.Where(p => IsDueForReminder(today, p.WindowStart, p.Lead ?? 0, weekdays, holidays)).Select(p =>
        {
            var end = LabMidnightUtc(p.WindowEnd.AddDays(1), clock.LabTimeZone).AddTicks(-1);
            return new MyTaskDto("StabilityPull", $"Stability pull {p.Number}",
                FormattableString.Invariant($"{p.Code}, {p.Months} M, batch {p.BatchNumber}"),
                p.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), end,
                end < now ? TaskUrgency.Overdue : p.WindowEnd == today ? TaskUrgency.DueToday :
                p.WindowEnd == today.AddDays(1) ? TaskUrgency.DueTomorrow : TaskUrgency.DueSoon,
                SampleId: null, TestOrderId: null, MediaId: null, StabilityProtocolId: p.ProtocolId, StabilityPullId: p.Id, SectionId: p.SectionId);
        }).ToList();
    }

    internal static DateOnly ReminderDate(DateOnly windowStart, int leadWorkingDays, int workingWeekdays, IReadOnlySet<DateOnly> nonWorkingDates) =>
        leadWorkingDays <= 0
            ? windowStart
            : PlanWindowCalculator.AddWorkingDays(windowStart, -leadWorkingDays, workingWeekdays, nonWorkingDates);

    internal static bool IsDueForReminder(DateOnly today, DateOnly windowStart, int leadWorkingDays, int workingWeekdays,
        IReadOnlySet<DateOnly> nonWorkingDates) =>
        today >= ReminderDate(windowStart, leadWorkingDays, workingWeekdays, nonWorkingDates);

    internal static DateTime LabMidnightUtc(DateOnly date, TimeZoneInfo zone)
    {
        var local = date.ToDateTime(TimeOnly.MinValue);
        while (zone.IsInvalidTime(local))
            local = local.AddMinutes(1);
        return TimeZoneInfo.ConvertTimeToUtc(local, zone);
    }
}
