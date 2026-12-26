using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.SignatureRequests;
using System.Text.Json;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Monitoring;

public record OccurrenceSummaryResponse(
    int Id, uint Version, MonitoringCategory Category, string Target, string? Group, string PeriodKey,
    DateOnly? TargetDate, DateOnly WindowStart, DateOnly WindowEnd, DateOnly OriginalWindowEnd,
    OccurrenceStatus Status, bool Late, int ItemsTotal, int ItemsPerformed, bool Manual,
    int? LabSectionId = null, string? LabSectionCode = null, PendingSignatureRequest? Waiting = null);

public record OccurrenceItemResponse(int ItemId, string Label, ItemProgress Progress, string? SampleReference);

public record OccurrenceEventResponse(
    int Id, OccurrenceEventType EventType, string? OldValue, string? NewValue, string? Reason,
    string PerformedBy, DateTime PerformedAt, bool Signed, string? SecondSigner);

public record OccurrenceDetailResponse(
    OccurrenceSummaryResponse Summary, string FrequencySnapshot, DateOnly? OriginalTargetDate,
    List<OccurrenceItemResponse> Items, List<OccurrenceEventResponse> Events,
    int? LabSectionId = null, string? LabSectionCode = null);

public record MonthSummaryResponse(int Month, int Total, int Performed, int InProgress, int Overdue, int Upcoming, int Skipped);

public record YearSummaryResponse(int Year, List<MonthSummaryResponse> Months);

public record DueResponse(DateOnly Today, int WarningDayOfMonth, bool ShowWarning, List<OccurrenceSummaryResponse> Items);

// Day: due on TargetDate (with the After Cleaning tolerances). Week: due any
// time in the lab week holding TargetDate. Month: due any time in TargetDate's month.
public enum ManualWindowKind
{
    Day,
    Week,
    Month
}

public record CreateManualOccurrenceRequest(
    int? MachineId = null, DateOnly TargetDate = default, List<int>? MachinePartConfigurationIds = null, string? Reason = null,
    ManualWindowKind Kind = ManualWindowKind.Day,
    int? WaterSamplingPointId = null, int? LabSectionId = null);

// A skip is signed once, by a Section Head. A window change is requested by one person and takes effect only
// when a second person who holds the approve permission signs it on their own screen.
public record SkipOccurrenceRequest(string Reason, string Password);

public record ChangeWindowRequest(
    DateOnly? NewTargetDate, DateOnly NewWindowEnd, string Reason, string Password);

// What a waiting window change asks for, next to what the occurrence had when it was asked.
public record MonitoringWindowChangePayload(
    string Target, string PeriodKey, DateOnly WindowStart, DateOnly? OldTargetDate, DateOnly? NewTargetDate,
    DateOnly OldWindowEnd, DateOnly NewWindowEnd);

// Reading the plan (calendar, due list, detail) and the changes a person may
// make to one occurrence: a manual After Cleaning entry, a skip, a new
// window. Every change is a signed, append-only event (spec 7, 12).
public class MonitoringOccurrenceService
{
    private const int MaxCalendarDays = 400;

    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;
    private readonly OccurrenceStatusService _status;
    private readonly IElectronicSignatureService _signatures;
    private readonly IUserSectionScopeService _scope;
    private readonly SignatureRequestService _signatureRequests;

    public MonitoringOccurrenceService(
        IMicroLimsDbContext db, ILabClock clock, OccurrenceStatusService status, IElectronicSignatureService signatures,
        IUserSectionScopeService scope, SignatureRequestService signatureRequests)
    {
        _signatureRequests = signatureRequests;
        _db = db;
        _clock = clock;
        _status = status;
        _signatures = signatures;
        _scope = scope;
    }

    // ---- reading ----

    // Occurrences whose window touches the range, for the calendar grids.
    public async Task<List<OccurrenceSummaryResponse>> GetCalendarAsync(
        int userId, DateOnly from, DateOnly to, MonitoringCategory? category, bool includeRetired, int? labSectionId = null)
    {
        if (to < from)
            throw new BusinessRuleException(
                MessageCodes.MonitoringRangeEndBeforeStart,
                "The end of the range is before its start.");
        if (to.DayNumber - from.DayNumber > MaxCalendarDays)
            throw new BusinessRuleException(
                MessageCodes.MonitoringRangeTooLong,
                $"Choose a range of at most {MaxCalendarDays} days.",
                new Dictionary<string, string> { ["maxDays"] = MaxCalendarDays.ToString() });

        var readable = await _scope.GetReadableSectionIdsAsync(userId);
        var query = LiveQuery().Where(o => o.WindowEnd >= from && o.WindowStart <= to);
        if (category.HasValue) query = query.Where(o => o.Category == category.Value);
        if (!includeRetired) query = query.Where(o => o.RetiredByRevisionId == null);

        if (readable is not null)
        {
            query = query.Where(o => o.Category != MonitoringCategory.Water || (o.LabSectionId != null && readable.Contains(o.LabSectionId.Value)));
        }
        if (labSectionId.HasValue)
        {
            query = query.Where(o => o.LabSectionId == labSectionId.Value);
        }

        var occurrences = await query.Include(o => o.Items).Include(o => o.LabSection).AsNoTracking()
            .OrderBy(o => o.WindowStart).ThenBy(o => o.Id).ToListAsync();
        return await SummariesAsync(occurrences);
    }

    // Month totals for the year view. An occurrence belongs to the month of
    // its target date, or of the end of its window when it has none.
    public async Task<YearSummaryResponse> GetYearSummaryAsync(int userId, int year, MonitoringCategory? category, int? labSectionId = null)
    {
        if (year is < 2000 or > 2100)
            throw new BusinessRuleException(
                MessageCodes.MonitoringInvalidPlanYear,
                "Choose a plan year between 2000 and 2100.");
        var first = new DateOnly(year, 1, 1);
        var last = new DateOnly(year, 12, 31);

        var readable = await _scope.GetReadableSectionIdsAsync(userId);
        var query = LiveQuery().Where(o => o.RetiredByRevisionId == null && o.WindowEnd >= first && o.WindowStart <= last);
        if (category.HasValue) query = query.Where(o => o.Category == category.Value);

        if (readable is not null)
        {
            query = query.Where(o => o.Category != MonitoringCategory.Water || (o.LabSectionId != null && readable.Contains(o.LabSectionId.Value)));
        }
        if (labSectionId.HasValue)
        {
            query = query.Where(o => o.LabSectionId == labSectionId.Value);
        }

        var occurrences = await query.Include(o => o.Items).Include(o => o.LabSection).AsNoTracking().ToListAsync();
        var details = await _status.ComputeAsync(occurrences);

        var months = Enumerable.Range(1, 12).Select(m => new int[5]).ToArray();
        var totals = new int[12];
        foreach (var o in occurrences)
        {
            var on = o.TargetDate ?? o.WindowEnd;
            if (on.Year != year) continue;
            var m = on.Month - 1;
            totals[m]++;
            switch (details[o.Id].Result.Status)
            {
                case OccurrenceStatus.Performed:
                case OccurrenceStatus.PerformedExcursion: months[m][0]++; break;
                case OccurrenceStatus.Overdue:
                case OccurrenceStatus.Missed: months[m][2]++; break;
                case OccurrenceStatus.Upcoming: months[m][3]++; break;
                case OccurrenceStatus.Skipped: months[m][4]++; break;
                default: months[m][1]++; break;
            }
        }

        return new YearSummaryResponse(year, Enumerable.Range(0, 12)
            .Select(m => new MonthSummaryResponse(m + 1, totals[m], months[m][0], months[m][1], months[m][2], months[m][3], months[m][4]))
            .ToList());
    }

    // What is still to do this lab month, plus anything overdue.
    public async Task<DueResponse> GetDueAsync(int userId, MonitoringCategory? category, int? labSectionId = null)
    {
        var today = _clock.LabToday;
        var monthEnd = new DateOnly(today.Year, today.Month, 1).AddMonths(1).AddDays(-1);
        var settings = await _db.MonitoringSettings.AsNoTracking().FirstOrDefaultAsync() ?? new MonitoringSettings();

        var readable = await _scope.GetReadableSectionIdsAsync(userId);
        var query = LiveQuery().Where(o => o.RetiredByRevisionId == null
            && o.ExceptionState == OccurrenceExceptionState.None
            && o.WindowEnd >= new DateOnly(today.Year - 1, 1, 1)
            && o.WindowStart <= monthEnd);
        if (category.HasValue) query = query.Where(o => o.Category == category.Value);

        if (readable is not null)
        {
            query = query.Where(o => o.Category != MonitoringCategory.Water || (o.LabSectionId != null && readable.Contains(o.LabSectionId.Value)));
        }
        if (labSectionId.HasValue)
        {
            query = query.Where(o => o.LabSectionId == labSectionId.Value);
        }

        var occurrences = await query.Include(o => o.Items).Include(o => o.LabSection).AsNoTracking().ToListAsync();

        var details = await _status.ComputeAsync(occurrences);
        // A missed occurrence whose deviation has been closed has been dealt with; it is not work to do.
        var dealtWith = (await _db.MonitoringDeviations.AsNoTracking()
                .Where(d => d.Kind == DeviationKind.MissedOccurrence && d.Status == DeviationStatus.Closed)
                .Select(d => d.MonitoringOccurrenceId).ToListAsync())
            .ToHashSet();
        var open = occurrences
            .Where(o => !dealtWith.Contains(o.Id) && details[o.Id].Items.Any(i => i.Progress == ItemProgress.None))
            .OrderBy(o => o.WindowEnd).ThenBy(o => o.Id)
            .ToList();

        return new DueResponse(today, settings.WarningDayOfMonth, today.Day >= settings.WarningDayOfMonth,
            await SummariesAsync(open, details));
    }

    public async Task<OccurrenceDetailResponse> GetDetailAsync(int userId, int id)
    {
        var occurrence = await _db.MonitoringOccurrences.AsNoTracking().Include(o => o.Items).Include(o => o.LabSection)
            .FirstOrDefaultAsync(o => o.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringOccurrenceNotFound,
                $"Monitoring occurrence {id} not found.",
                new Dictionary<string, string> { ["occurrenceId"] = id.ToString() });

        if (occurrence.Category == MonitoringCategory.Water)
        {
            var readable = await _scope.GetReadableSectionIdsAsync(userId);
            if (readable is not null && (!occurrence.LabSectionId.HasValue || !readable.Contains(occurrence.LabSectionId.Value)))
                throw new NotFoundException(
                    MessageCodes.MonitoringOccurrenceNotFound,
                    $"Monitoring occurrence {id} not found.",
                    new Dictionary<string, string> { ["occurrenceId"] = id.ToString() });
        }

        var details = await _status.ComputeAsync(new[] { occurrence });
        var summary = (await SummariesAsync(new List<MonitoringOccurrence> { occurrence }, details)).Single();
        var labels = await OccurrenceNameResolver.ItemLabelsAsync(_db, new[] { occurrence });
        var items = details[id].Items
            .Select(i => new OccurrenceItemResponse(i.ItemId, labels.GetValueOrDefault(i.ItemId, "?"), i.Progress, i.SampleReference))
            .ToList();

        var events = await _db.MonitoringOccurrenceEvents.AsNoTracking()
            .Where(e => e.MonitoringOccurrenceId == id)
            .OrderBy(e => e.PerformedAt).ThenBy(e => e.Id)
            .ToListAsync();
        var userIds = events.Where(e => e.PerformedByUserId.HasValue).Select(e => e.PerformedByUserId!.Value).Distinct().ToList();
        var secondIds = events.Where(e => e.SecondElectronicSignatureId.HasValue).Select(e => e.SecondElectronicSignatureId!.Value).ToList();
        var users = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Username);
        var secondSigners = secondIds.Count == 0
            ? new Dictionary<int, string>()
            : await _db.ElectronicSignatures.AsNoTracking().Where(s => secondIds.Contains(s.Id))
                .Select(s => new { s.Id, s.User!.Username }).ToDictionaryAsync(s => s.Id, s => s.Username);

        var history = events.Select(e => new OccurrenceEventResponse(
            e.Id, e.EventType, e.OldValue, e.NewValue, e.Reason, e.PerformedByUserId is int by ? users.GetValueOrDefault(by, "?") : "System",
            e.PerformedAt, e.ElectronicSignatureId.HasValue,
            e.SecondElectronicSignatureId is int sid ? secondSigners.GetValueOrDefault(sid) : null)).ToList();

        return new OccurrenceDetailResponse(summary, occurrence.FrequencySnapshot, occurrence.OriginalTargetDate, items, history, occurrence.LabSectionId, occurrence.LabSection?.Code);
    }

    // ---- manual After Cleaning entries ----

    // After Cleaning has no frequency: a section head adds an occurrence when a
    // machine is to be sampled after cleaning (spec 6.5). It is due on a day,
    // or any time in a chosen week or month.
    public async Task<OccurrenceSummaryResponse> CreateManualAsync(CreateManualOccurrenceRequest request, int userId)
    {
        var settings = await _db.MonitoringSettings.AsNoTracking().FirstOrDefaultAsync() ?? new MonitoringSettings();

        if (request.WaterSamplingPointId.HasValue)
        {
            if (request.LabSectionId is null)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringWaterLabSectionRequired,
                    "Lab section is required for water occurrences.");

            var point = await _db.WaterSamplingPoints.AsNoTracking().FirstOrDefaultAsync(p => p.Id == request.WaterSamplingPointId.Value)
                ?? throw new NotFoundException(
                    MessageCodes.MonitoringWaterPointNotFound,
                    $"Water sampling point {request.WaterSamplingPointId.Value} not found.",
                    new Dictionary<string, string> { ["pointId"] = request.WaterSamplingPointId.Value.ToString() });
            if (!point.IsActive)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringWaterPointInactive,
                    $"Water sampling point '{point.Code}' is inactive.",
                    new Dictionary<string, string> { ["point"] = point.Code });

            var section = await _db.DocumentSections.AsNoTracking().FirstOrDefaultAsync(s => s.Id == request.LabSectionId.Value)
                ?? throw new NotFoundException(
                    MessageCodes.MonitoringLabSectionNotFound,
                    $"Section {request.LabSectionId.Value} not found.",
                    new Dictionary<string, string> { ["sectionId"] = request.LabSectionId.Value.ToString() });

            var testCodes = await _db.TestDefinitions.AsNoTracking()
                .Where(t => point.AssignedTestCodes.Contains(t.Code) && t.SectionId == request.LabSectionId.Value)
                .Select(t => t.Code)
                .ToListAsync();
            var items = testCodes.Select(c => new MonitoringOccurrenceItem { TestCode = c }).ToList();

            var today = _clock.LabToday;
            var date = request.TargetDate;
            var nonWorking = await NonWorkingDatesAsync(date.AddDays(-45), date.AddDays(75));
            DateOnly? targetDate;
            DateOnly windowStart, windowEnd;
            string period, snapshot, described;
            switch (request.Kind)
            {
                case ManualWindowKind.Week:
                    var labWeekStart = PlanWindowCalculator.WeekStart(date, settings.LabWeekStartDay);
                    (windowStart, windowEnd) = PlanWindowCalculator.TrimToWorkingDays(
                        labWeekStart, labWeekStart.AddDays(6), settings.WorkingWeekdays, nonWorking);
                    targetDate = null;
                    period = $"manual-W{labWeekStart:yyyyMMdd}";
                    snapshot = "Manual entry, any day in the week";
                    described = $"the week {windowStart:yyyy-MM-dd} to {windowEnd:yyyy-MM-dd}";
                    break;
                case ManualWindowKind.Month:
                    (windowStart, windowEnd) = PlanWindowCalculator.TrimToWorkingDays(
                        new DateOnly(date.Year, date.Month, 1),
                        new DateOnly(date.Year, date.Month, DateTime.DaysInMonth(date.Year, date.Month)),
                        settings.WorkingWeekdays, nonWorking);
                    targetDate = null;
                    period = $"manual-M{date:yyyyMM}";
                    snapshot = "Manual entry, any day in the month";
                    described = date.ToString("MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture);
                    break;
                default:
                    if (!PlanWindowCalculator.IsWorkingDay(date, settings.WorkingWeekdays, nonWorking))
                        throw new BusinessRuleException(
                            MessageCodes.MonitoringNotAWorkingDay,
                            $"{date:yyyy-MM-dd} is not a working day. Choose a working day.",
                            new Dictionary<string, string> { ["date"] = date.ToString("yyyy-MM-dd") });
                    windowStart = PlanWindowCalculator.AddWorkingDays(date, -settings.WaterEarlyToleranceDays, settings.WorkingWeekdays, nonWorking);
                    windowEnd = PlanWindowCalculator.AddWorkingDays(date, settings.WaterLateToleranceDays, settings.WorkingWeekdays, nonWorking);
                    targetDate = date;
                    period = $"manual-{date:yyyyMMdd}";
                    snapshot = "Manual entry";
                    described = date.ToString("yyyy-MM-dd");
                    break;
            }
            if ((targetDate ?? windowEnd) < today)
            {
                var code = request.Kind == ManualWindowKind.Day
                    ? MessageCodes.MonitoringTargetDateInPast
                    : MessageCodes.MonitoringPeriodAlreadyEnded;
                throw new BusinessRuleException(
                    code,
                    request.Kind == ManualWindowKind.Day ? "The target date cannot be in the past." : "The week or month has already ended.");
            }

            var planYear = (targetDate ?? windowEnd).Year;
            var revision = await _db.MonitoringPlanRevisions
                .FirstOrDefaultAsync(r => r.Year == planYear && r.Status == PlanRevisionStatus.Approved)
                ?? throw new BusinessRuleException(
                    MessageCodes.MonitoringNoApprovedPlanForYear,
                    $"There is no approved monitoring plan for {planYear}. Approve the plan before adding entries.",
                    new Dictionary<string, string> { ["year"] = planYear.ToString() });

            var sequence = (await _db.MonitoringOccurrences.Where(o => o.TargetType == MonitoringTargetType.WaterSamplingPoint
                    && o.WaterSamplingPointId == point.Id && o.LabSectionId == request.LabSectionId && o.PeriodKey == period)
                .Select(o => (int?)o.Sequence).MaxAsync() ?? 0) + 1;

            var occurrence = new MonitoringOccurrence
            {
                CreatedByRevisionId = revision.Id,
                Category = MonitoringCategory.Water,
                TargetType = MonitoringTargetType.WaterSamplingPoint,
                WaterSamplingPointId = point.Id,
                LabSectionId = request.LabSectionId,
                PeriodKey = period,
                Sequence = sequence,
                FrequencySnapshot = snapshot,
                TargetDate = targetDate,
                OriginalTargetDate = targetDate,
                WindowStart = windowStart,
                WindowEnd = windowEnd,
                OriginalWindowEnd = windowEnd,
                Items = items
            };
            _db.MonitoringOccurrenceEvents.Add(new MonitoringOccurrenceEvent
            {
                MonitoringOccurrence = occurrence,
                EventType = OccurrenceEventType.Created,
                NewValue = $"Manual entry for {described}",
                Reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim(),
                PerformedByUserId = userId,
                PerformedAt = _clock.UtcNow.UtcDateTime
            });
            _db.MonitoringOccurrences.Add(occurrence);
            await _db.SaveChangesAsync();

            var created = await _db.MonitoringOccurrences.AsNoTracking().Include(o => o.Items).Include(o => o.LabSection).FirstAsync(o => o.Id == occurrence.Id);
            return (await SummariesAsync(new List<MonitoringOccurrence> { created })).Single();
        }

        if (request.MachineId.HasValue)
        {
            var machine = await _db.Machines.AsNoTracking().FirstOrDefaultAsync(m => m.Id == request.MachineId.Value)
                ?? throw new NotFoundException(
                    MessageCodes.MonitoringMachineNotFound,
                    $"Machine {request.MachineId.Value} not found.",
                    new Dictionary<string, string> { ["machineId"] = request.MachineId.Value.ToString() });
            if (!machine.IsActive)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringMachineInactive,
                    $"Machine '{machine.Name}' is inactive.",
                    new Dictionary<string, string> { ["machine"] = machine.Name });

            // The occurrence is for the machine itself: whichever parts are cleaned and sampled at the
            // session fulfil it. Naming parts is optional and only for entries that must cover exactly those.
            var partIds = (request.MachinePartConfigurationIds ?? new List<int>()).Distinct().ToList();
            var configs = new List<MachinePartConfiguration>();
            if (partIds.Count > 0)
            {
                configs = await _db.MachinePartConfigurations.AsNoTracking().Include(c => c.MachinePart)
                    .Where(c => partIds.Contains(c.Id)).ToListAsync();
                var missing = partIds.Except(configs.Select(c => c.Id)).ToList();
                if (missing.Count > 0)
                {
                    var missingText = string.Join(", ", missing);
                    throw new NotFoundException(
                        MessageCodes.MonitoringMachinePartConfigsNotFound,
                        $"Machine part configuration(s) not found: {missingText}.",
                        new Dictionary<string, string> { ["ids"] = missingText });
                }
                var wrong = configs.Where(c => c.MachinePart?.MachineId != machine.Id).ToList();
                if (wrong.Count > 0)
                {
                    var partsText = string.Join(", ", wrong.Select(c => c.MachinePart?.Name));
                    throw new BusinessRuleException(
                        MessageCodes.MonitoringMachinePartsWrongMachine,
                        $"Part(s) {partsText} do not belong to machine '{machine.Name}'.",
                        new Dictionary<string, string> { ["parts"] = partsText, ["machine"] = machine.Name });
                }
                var inactive = configs.Where(c => !c.IsActive || c.MachinePart?.IsActive == false).ToList();
                if (inactive.Count > 0)
                {
                    var partsText = string.Join(", ", inactive.Select(c => c.MachinePart?.Name));
                    throw new BusinessRuleException(
                        MessageCodes.MonitoringMachinePartsInactive,
                        $"Part(s) {partsText} are inactive.",
                        new Dictionary<string, string> { ["parts"] = partsText });
                }
            }

            var today = _clock.LabToday;
            var date = request.TargetDate;
            var nonWorking = await NonWorkingDatesAsync(date.AddDays(-45), date.AddDays(75));
            DateOnly? targetDate;
            DateOnly windowStart, windowEnd;
            string period, snapshot, described;
            switch (request.Kind)
            {
                case ManualWindowKind.Week:
                    var labWeekStart = PlanWindowCalculator.WeekStart(date, settings.LabWeekStartDay);
                    (windowStart, windowEnd) = PlanWindowCalculator.TrimToWorkingDays(
                        labWeekStart, labWeekStart.AddDays(6), settings.WorkingWeekdays, nonWorking);
                    targetDate = null;
                    period = $"manual-W{labWeekStart:yyyyMMdd}";
                    snapshot = "Manual entry, any day in the week";
                    described = $"the week {windowStart:yyyy-MM-dd} to {windowEnd:yyyy-MM-dd}";
                    break;
                case ManualWindowKind.Month:
                    (windowStart, windowEnd) = PlanWindowCalculator.TrimToWorkingDays(
                        new DateOnly(date.Year, date.Month, 1),
                        new DateOnly(date.Year, date.Month, DateTime.DaysInMonth(date.Year, date.Month)),
                        settings.WorkingWeekdays, nonWorking);
                    targetDate = null;
                    period = $"manual-M{date:yyyyMM}";
                    snapshot = "Manual entry, any day in the month";
                    described = date.ToString("MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture);
                    break;
                default:
                    if (!PlanWindowCalculator.IsWorkingDay(date, settings.WorkingWeekdays, nonWorking))
                        throw new BusinessRuleException(
                            MessageCodes.MonitoringNotAWorkingDay,
                            $"{date:yyyy-MM-dd} is not a working day. Choose a working day.",
                            new Dictionary<string, string> { ["date"] = date.ToString("yyyy-MM-dd") });
                    windowStart = PlanWindowCalculator.AddWorkingDays(date, -settings.AcEarlyToleranceDays, settings.WorkingWeekdays, nonWorking);
                    windowEnd = PlanWindowCalculator.AddWorkingDays(date, settings.AcLateToleranceDays, settings.WorkingWeekdays, nonWorking);
                    targetDate = date;
                    period = $"manual-{date:yyyyMMdd}";
                    snapshot = "Manual entry";
                    described = date.ToString("yyyy-MM-dd");
                    break;
            }
            if ((targetDate ?? windowEnd) < today)
            {
                var code = request.Kind == ManualWindowKind.Day
                    ? MessageCodes.MonitoringTargetDateInPast
                    : MessageCodes.MonitoringPeriodAlreadyEnded;
                throw new BusinessRuleException(
                    code,
                    request.Kind == ManualWindowKind.Day ? "The target date cannot be in the past." : "The week or month has already ended.");
            }

            var planYear = (targetDate ?? windowEnd).Year;
            var revision = await _db.MonitoringPlanRevisions
                .FirstOrDefaultAsync(r => r.Year == planYear && r.Status == PlanRevisionStatus.Approved)
                ?? throw new BusinessRuleException(
                    MessageCodes.MonitoringNoApprovedPlanForYear,
                    $"There is no approved monitoring plan for {planYear}. Approve the plan before adding entries.",
                    new Dictionary<string, string> { ["year"] = planYear.ToString() });

            var sequence = (await _db.MonitoringOccurrences.Where(o => o.TargetType == MonitoringTargetType.Machine
                    && o.MachineId == machine.Id && o.PeriodKey == period)
                .Select(o => (int?)o.Sequence).MaxAsync() ?? 0) + 1;

            var occurrence = new MonitoringOccurrence
            {
                CreatedByRevisionId = revision.Id,
                Category = MonitoringCategory.AfterCleaning,
                TargetType = MonitoringTargetType.Machine,
                MachineId = machine.Id,
                PeriodKey = period,
                Sequence = sequence,
                FrequencySnapshot = snapshot,
                TargetDate = targetDate,
                OriginalTargetDate = targetDate,
                WindowStart = windowStart,
                WindowEnd = windowEnd,
                OriginalWindowEnd = windowEnd,
                // No parts named: one item for the machine itself.
                Items = configs.Count == 0
                    ? new List<MonitoringOccurrenceItem> { new() }
                    : configs.Select(c => new MonitoringOccurrenceItem { MachinePartConfigurationId = c.Id }).ToList()
            };
            _db.MonitoringOccurrenceEvents.Add(new MonitoringOccurrenceEvent
            {
                MonitoringOccurrence = occurrence,
                EventType = OccurrenceEventType.Created,
                NewValue = $"Manual entry for {described}",
                Reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim(),
                PerformedByUserId = userId,
                PerformedAt = _clock.UtcNow.UtcDateTime
            });
            _db.MonitoringOccurrences.Add(occurrence);
            await _db.SaveChangesAsync();

            var created = await _db.MonitoringOccurrences.AsNoTracking().Include(o => o.Items).Include(o => o.LabSection).FirstAsync(o => o.Id == occurrence.Id);
            return (await SummariesAsync(new List<MonitoringOccurrence> { created })).Single();
        }

        throw new BusinessRuleException(
            MessageCodes.MonitoringTargetRequiredForManualEntry,
            "Either MachineId or WaterSamplingPointId must be provided.");
    }

    // ---- skip and window change ----

    public async Task<OccurrenceSummaryResponse> SkipAsync(int id, SkipOccurrenceRequest request, int userId, string? ipAddress)
    {
        var reason = RequireReason(request.Reason);
        var occurrence = await LoadChangeableAsync(id);
        if (await HasActiveLinksAsync(id))
            throw new BusinessRuleException(
                MessageCodes.MonitoringOccurrenceTestStartedCannotSkip,
                "A test has already been started for this occurrence, so it cannot be skipped.");

        var role = await _db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => (RoleType?)u.Role!.Type).FirstOrDefaultAsync();
        if (role != RoleType.SectionHead)
            throw new BusinessRuleException(
                MessageCodes.MonitoringOnlySectionHeadCanSkip,
                "Only a Section Head can skip an occurrence of the monitoring plan.");

        await UnitOfWork.RunAsync(_db, async () =>
        {
            var signature = await _signatures.SignAsync(userId, request.Password,
                SignatureMeaning.MonitoringOccurrenceSkipped, nameof(MonitoringOccurrence), id, reason, ipAddress);

            occurrence.ExceptionState = OccurrenceExceptionState.Skipped;
            _db.MonitoringOccurrenceEvents.Add(NewEvent(id, OccurrenceEventType.Skipped,
                Describe(occurrence.TargetDate, occurrence.WindowStart, occurrence.WindowEnd), "Skipped", reason, userId, signature, null));
            await _db.SaveChangesAsync();
            await MonitoringSignatureRequests.EndForDroppedAsync(
                _db, _signatureRequests, [id], userId, "The occurrence was skipped.");
        });

        return await SummaryOfAsync(id);
    }

    // Asks for the change; nothing moves until the second person signs (MonitoringWindowChangeSignatureRequestHandler).
    public async Task<SignatureRequestDto> ChangeWindowAsync(int id, ChangeWindowRequest request, int userId, string? ipAddress)
    {
        var reason = RequireReason(request.Reason);
        var occurrence = await LoadChangeableAsync(id);
        var newTarget = await CheckWindowChangeAsync(_db, occurrence, request.NewTargetDate, request.NewWindowEnd);

        var target = (await OccurrenceNameResolver.TargetNamesAsync(_db, new[] { occurrence }))
            .GetValueOrDefault(OccurrenceNameResolver.TargetKey(occurrence), "?");
        var payload = new MonitoringWindowChangePayload(target, occurrence.PeriodKey, occurrence.WindowStart,
            occurrence.TargetDate, newTarget, occurrence.WindowEnd, request.NewWindowEnd);

        return await _signatureRequests.SubmitAsync(new SubmitSignatureRequestCommand(
            Kind: SignatureRequestKind.MonitoringWindowChange,
            EntityType: nameof(MonitoringOccurrence),
            EntityId: id,
            SampleId: null,
            SectionId: occurrence.LabSectionId,
            ExpectedVersion: occurrence.Version,
            ProposedPayloadJson: JsonSerializer.Serialize(payload),
            SubjectSummary: $"{target} / {occurrence.PeriodKey}",
            Reason: reason,
            RequiredPermission: PermissionConstants.MonitoringPlanApprove,
            RequesterUserId: userId,
            Targets: [new(nameof(MonitoringOccurrence), id, occurrence.Version)],
            FirstSignatureMeaning: SignatureMeaning.MonitoringOccurrenceWindowChangeRequested,
            RequesterPassword: request.Password,
            IpAddress: ipAddress));
    }

    // Every rule of a window change, for the request and again when it is signed. Returns the target date it sets.
    internal static async Task<DateOnly?> CheckWindowChangeAsync(IMicroLimsDbContext db, MonitoringOccurrence occurrence,
        DateOnly? requestedTarget, DateOnly newWindowEnd, CancellationToken ct = default)
    {
        var newTarget = requestedTarget ?? occurrence.TargetDate;
        if (newWindowEnd < occurrence.WindowStart)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWindowEndBeforeStart,
                "The new end of the window cannot be before its start.");
        if (newTarget.HasValue && (newTarget < occurrence.WindowStart || newTarget > newWindowEnd))
            throw new BusinessRuleException(
                MessageCodes.MonitoringTargetDateOutsideWindow,
                "The target date must fall inside the window.");
        if (newTarget == occurrence.TargetDate && newWindowEnd == occurrence.WindowEnd)
            throw new BusinessRuleException(
                MessageCodes.MonitoringWindowUnchanged,
                "Nothing is changing: the target date and the end of the window are the same.");

        // Work is never planned on a day the lab does not work.
        var settings = await db.MonitoringSettings.AsNoTracking().FirstOrDefaultAsync(ct) ?? new MonitoringSettings();
        var lowest = newTarget.HasValue && newTarget < newWindowEnd ? newTarget.Value : newWindowEnd;
        var from = lowest.AddDays(-45);
        var to = newWindowEnd.AddDays(45);
        var nonWorking = (await db.LabCalendarDates.AsNoTracking().Where(d => d.Date >= from && d.Date <= to)
            .Select(d => d.Date).ToListAsync(ct)).ToHashSet();
        if (newWindowEnd != occurrence.WindowEnd
            && !PlanWindowCalculator.IsWorkingDay(newWindowEnd, settings.WorkingWeekdays, nonWorking))
            throw new BusinessRuleException(
                MessageCodes.MonitoringWindowEndNotWorkingDay,
                $"{newWindowEnd:yyyy-MM-dd} is not a working day. Choose a working day for the end of the window.",
                new Dictionary<string, string> { ["date"] = newWindowEnd.ToString("yyyy-MM-dd") });
        if (newTarget.HasValue && newTarget != occurrence.TargetDate
            && !PlanWindowCalculator.IsWorkingDay(newTarget.Value, settings.WorkingWeekdays, nonWorking))
            throw new BusinessRuleException(
                MessageCodes.MonitoringTargetDateNotWorkingDay,
                $"{newTarget:yyyy-MM-dd} is not a working day. Choose a working day for the target date.",
                new Dictionary<string, string> { ["date"] = newTarget.Value.ToString("yyyy-MM-dd") });
        return newTarget;
    }

    internal static void EnsureChangeable(MonitoringOccurrence occurrence)
    {
        if (occurrence.CreatedByRevision!.Status == PlanRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.MonitoringOccurrenceBelongsToDraftRevision,
                "This occurrence belongs to a plan revision that is not approved yet.");
        if (occurrence.RetiredByRevisionId != null)
            throw new BusinessRuleException(
                MessageCodes.MonitoringOccurrenceNoLongerInPlan,
                "This occurrence is no longer in the plan.");
        if (occurrence.ExceptionState != OccurrenceExceptionState.None)
            throw new BusinessRuleException(
                MessageCodes.MonitoringOccurrenceAlreadySkipped,
                "This occurrence has already been skipped.");
    }

    // ---- helpers ----

    private async Task<IReadOnlySet<DateOnly>> NonWorkingDatesAsync(DateOnly from, DateOnly to) =>
        (await _db.LabCalendarDates.AsNoTracking().Where(d => d.Date >= from && d.Date <= to).Select(d => d.Date).ToListAsync())
            .ToHashSet();

    private IQueryable<MonitoringOccurrence> LiveQuery() =>
        _db.MonitoringOccurrences.Where(o => o.CreatedByRevision!.Status != PlanRevisionStatus.Draft);

    private static string RequireReason(string? reason)
    {
        var trimmed = reason?.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Length < 5)
            throw new BusinessRuleException(
                MessageCodes.MonitoringReasonTooShort,
                "Give a reason of at least five characters.");
        return trimmed;
    }

    private async Task<MonitoringOccurrence> LoadChangeableAsync(int id)
    {
        var occurrence = await _db.MonitoringOccurrences.Include(o => o.CreatedByRevision).FirstOrDefaultAsync(o => o.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.MonitoringOccurrenceNotFound,
                $"Monitoring occurrence {id} not found.",
                new Dictionary<string, string> { ["occurrenceId"] = id.ToString() });
        RecordVersion.EnsureCurrent(_db, occurrence);
        EnsureChangeable(occurrence);
        return occurrence;
    }

    private async Task<bool> HasActiveLinksAsync(int occurrenceId)
    {
        var occurrence = await _db.MonitoringOccurrences.AsNoTracking().Include(o => o.Items).FirstAsync(o => o.Id == occurrenceId);
        var detail = (await _status.ComputeAsync(new[] { occurrence }))[occurrenceId];
        return detail.Items.Any(i => i.Progress != ItemProgress.None);
    }

    private MonitoringOccurrenceEvent NewEvent(
        int occurrenceId, OccurrenceEventType type, string? oldValue, string? newValue, string reason, int userId,
        ElectronicSignature first, ElectronicSignature? second) => new()
    {
        MonitoringOccurrenceId = occurrenceId,
        EventType = type,
        OldValue = oldValue,
        NewValue = newValue,
        Reason = reason,
        PerformedByUserId = userId,
        PerformedAt = _clock.UtcNow.UtcDateTime,
        ElectronicSignature = first,
        SecondElectronicSignature = second
    };

    private static string Describe(DateOnly? target, DateOnly start, DateOnly end) =>
        $"{(target.HasValue ? $"target {target:yyyy-MM-dd}, " : string.Empty)}window {start:yyyy-MM-dd} to {end:yyyy-MM-dd}";

    private async Task<OccurrenceSummaryResponse> SummaryOfAsync(int id)
    {
        var occurrence = await _db.MonitoringOccurrences.AsNoTracking().Include(o => o.Items).Include(o => o.LabSection).FirstAsync(o => o.Id == id);
        return (await SummariesAsync(new List<MonitoringOccurrence> { occurrence })).Single();
    }

    private async Task<List<OccurrenceSummaryResponse>> SummariesAsync(
        List<MonitoringOccurrence> occurrences, Dictionary<int, OccurrenceStatusDetail>? details = null)
    {
        if (occurrences.Count == 0) return new List<OccurrenceSummaryResponse>();
        details ??= await _status.ComputeAsync(occurrences);
        var targets = await OccurrenceNameResolver.TargetNamesAsync(_db, occurrences);
        var groups = await OccurrenceNameResolver.GroupNamesAsync(_db, occurrences);

        var sectionIds = occurrences.Where(o => o.LabSectionId.HasValue).Select(o => o.LabSectionId!.Value).Distinct().ToList();
        var sectionCodes = sectionIds.Count == 0
            ? new Dictionary<int, string>()
            : await _db.DocumentSections.AsNoTracking().Where(s => sectionIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Code);

        var waiting = await SignatureRequestNotices.ByTargetAsync(
            _db, nameof(MonitoringOccurrence), occurrences.Select(o => o.Id).ToArray());

        return occurrences.Select(o =>
        {
            var key = OccurrenceNameResolver.TargetKey(o);
            var r = details[o.Id].Result;
            var secCode = o.LabSection?.Code ?? (o.LabSectionId.HasValue ? sectionCodes.GetValueOrDefault(o.LabSectionId.Value) : null);
            return new OccurrenceSummaryResponse(
                o.Id, o.Version, o.Category, targets.GetValueOrDefault(key, "?"), groups.GetValueOrDefault(key),
                o.PeriodKey, o.TargetDate, o.WindowStart, o.WindowEnd, o.OriginalWindowEnd,
                r.Status, r.Late, r.ItemsTotal, r.ItemsPerformed, o.PeriodKey.StartsWith("manual-", StringComparison.Ordinal),
                o.LabSectionId, secCode, waiting.GetValueOrDefault(o.Id));
        }).ToList();
    }
}
