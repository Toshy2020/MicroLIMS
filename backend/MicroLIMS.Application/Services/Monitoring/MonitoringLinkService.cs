using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Monitoring;

// ChoiceIds is filled only before the sample exists: the chosen points, room tests or machine part tests that
// would fulfil the entry. An empty list means any chosen machine part does.
public record ChecklistItemResponse(int ItemId, string Label, List<int>? ChoiceIds = null);

public record ChecklistOccurrenceResponse(
    int OccurrenceId, string Target, string PeriodKey, DateOnly? TargetDate, DateOnly WindowStart, DateOnly WindowEnd,
    OccurrenceStatus Status, bool PreTicked, List<ChecklistItemResponse> RemainingItems);

public record ChecklistSectionResponse(string Key, string Title, List<ChecklistOccurrenceResponse> Occurrences);

public record MonitoringChecklistResponse(int SampleId, MonitoringCategory Category, List<ChecklistSectionResponse> Sections);

// Connects a monitoring session (an EM, Water or After Cleaning sample) to
// the plan occurrences it fulfils (spec 9). The checklist tells the analyst
// what is due for the sample's department, water department or machine; the
// engines call LinkAsync while preparing the sample so the links are saved
// in the same transaction as the locations.
public class MonitoringLinkService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;
    private readonly OccurrenceStatusService _status;
    private readonly IUserSectionScopeService _scope;

    public MonitoringLinkService(
        IMicroLimsDbContext db, ILabClock clock, OccurrenceStatusService status,
        IUserSectionScopeService scope)
    {
        _db = db;
        _clock = clock;
        _status = status;
        _scope = scope;
    }

    public static MonitoringCategory? CategoryOf(SampleCategory category) => category switch
    {
        SampleCategory.Water => MonitoringCategory.Water,
        SampleCategory.EnvironmentalMonitoring => MonitoringCategory.EnvironmentalMonitoring,
        SampleCategory.AfterCleaning => MonitoringCategory.AfterCleaning,
        _ => null
    };

    // ---- the checklist ----

    public async Task<MonitoringChecklistResponse> GetChecklistAsync(int sampleId)
    {
        var sample = await _db.Samples.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sampleId)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString() });
        return await ChecklistOfAsync(sample);
    }

    // The same checklist before the sample exists (receipt): by department, water department or machine, and laboratory.
    public async Task<MonitoringChecklistResponse> GetReceiptChecklistAsync(
        int userId, SampleCategory category, int groupId, int? labSectionId, CancellationToken ct = default)
    {
        var lab = category == SampleCategory.EnvironmentalMonitoring
            ? await _db.DocumentSections.Where(s => s.Code == LaboratoryCodes.Microbiology).Select(s => (int?)s.Id).FirstOrDefaultAsync(ct)
            : await _scope.ResolveSectionForCreateAsync(userId, labSectionId, ct);
        if (lab is int labId)
            await _scope.EnsureSectionsAccessAsync(userId, [labId], ct, SectionAccess.Read);

        return await ChecklistOfAsync(new Sample
        {
            Category = category,
            LabSectionId = lab,
            DepartmentId = category == SampleCategory.EnvironmentalMonitoring ? groupId : null,
            WaterDepartmentId = category == SampleCategory.Water ? groupId : null,
            MachineId = category == SampleCategory.AfterCleaning ? groupId : null
        });
    }

    private async Task<MonitoringChecklistResponse> ChecklistOfAsync(Sample sample)
    {
        var category = CategoryOf(sample.Category)
            ?? throw new BusinessRuleException(
                MessageCodes.MonitoringSampleCategoryNotInPlan,
                "Only Water, Environmental Monitoring and After Cleaning samples belong to the monitoring plan.");

        var today = _clock.LabToday;
        var monthEnd = new DateOnly(today.Year, today.Month, 1).AddMonths(1).AddDays(-1);
        var earliest = new DateOnly(today.Year - 1, 1, 1);

        var candidates = await GroupOccurrencesQuery(sample, category)
            .Where(o => o.RetiredByRevisionId == null
                        && o.ExceptionState == OccurrenceExceptionState.None
                        && o.CreatedByRevision!.Status != PlanRevisionStatus.Draft
                        && o.WindowEnd >= earliest
                        && o.WindowStart <= monthEnd)
            .Include(o => o.Items)
            .AsNoTracking()
            .ToListAsync();

        var details = await _status.ComputeAsync(candidates);
        var open = candidates
            .Where(o => details[o.Id].Items.Any(i => i.Progress == ItemProgress.None))
            .OrderBy(o => o.WindowEnd).ThenBy(o => o.WindowStart).ThenBy(o => o.Id)
            .ToList();

        var targets = await OccurrenceNameResolver.TargetNamesAsync(_db, open);
        var labels = await OccurrenceNameResolver.ItemLabelsAsync(_db, open);

        // One occurrence per target is ticked: a sample carries one location per
        // room test, so it can fulfil only the oldest due occurrence of each.
        var ticked = new HashSet<(MonitoringTargetType, int)>();
        ChecklistOccurrenceResponse Row(MonitoringOccurrence o, bool dueNow)
        {
            var key = OccurrenceNameResolver.TargetKey(o);
            var tick = dueNow && ticked.Add(key);
            var remaining = o.Items
                .Where(i => details[o.Id].Items.First(s => s.ItemId == i.Id).Progress == ItemProgress.None)
                .Select(i => new ChecklistItemResponse(i.Id, labels.GetValueOrDefault(i.Id, "?"), sample.Id == 0 ? ChoicesFulfilling(o, i) : null))
                .ToList();
            return new ChecklistOccurrenceResponse(
                o.Id, targets.GetValueOrDefault(key, "?"), o.PeriodKey, o.TargetDate, o.WindowStart, o.WindowEnd,
                details[o.Id].Result.Status, tick, remaining);
        }

        var overdue = open.Where(o => o.WindowEnd < today).Select(o => Row(o, true)).ToList();
        var dueNowRows = open.Where(o => o.WindowStart <= today && o.WindowEnd >= today).Select(o => Row(o, true)).ToList();
        var later = open.Where(o => o.WindowStart > today).Select(o => Row(o, false)).ToList();

        return new MonitoringChecklistResponse(sample.Id, category, new List<ChecklistSectionResponse>
        {
            new("overdue", "Overdue", overdue),
            new("dueNow", "Due now", dueNowRows),
            new("laterThisMonth", "Also due this month", later)
        });
    }

    // The same matching as OccurrenceItemMatcher, expressed as the ids a receipt sends.
    private static List<int> ChoicesFulfilling(MonitoringOccurrence occurrence, MonitoringOccurrenceItem item)
    {
        var id = occurrence.TargetType switch
        {
            MonitoringTargetType.Room => item.RoomTestConfigurationId,
            MonitoringTargetType.Machine => item.MachinePartConfigurationId,
            _ => occurrence.WaterSamplingPointId
        };
        return id is int value ? [value] : [];
    }

    // Occurrences of the sample's group: its department, water department or machine.
    private IQueryable<MonitoringOccurrence> GroupOccurrencesQuery(Sample sample, MonitoringCategory category)
    {
        var all = _db.MonitoringOccurrences.Where(o => o.Category == category);
        switch (category)
        {
            case MonitoringCategory.EnvironmentalMonitoring:
                var rooms = _db.Rooms.Where(r => r.DepartmentId == sample.DepartmentId).Select(r => r.Id);
                return all.Where(o => o.RoomId != null && rooms.Contains(o.RoomId.Value));
            case MonitoringCategory.Water:
                var points = _db.WaterSamplingPoints.Where(p => p.WaterDepartmentId == sample.WaterDepartmentId).Select(p => p.Id);
                return all.Where(o => o.WaterSamplingPointId != null && points.Contains(o.WaterSamplingPointId.Value) && o.LabSectionId == sample.LabSectionId);
            default:
                return all.Where(o => o.MachineId == sample.MachineId);
        }
    }

    // ---- linking while preparing a sample ----

    // Called by an engine after it added the sample's locations and before
    // it saves. Each ticked occurrence takes the new locations that match its
    // expected items, oldest window first. Nothing is saved here.
    // record false checks a draft of a sample that does not exist yet: no row lock and no event.
    public async Task LinkAsync(Sample sample, IReadOnlyCollection<int> occurrenceIds, int userId, bool record = true)
    {
        var ids = occurrenceIds.Distinct().ToList();
        if (ids.Count == 0) return;

        var category = CategoryOf(sample.Category)
            ?? throw new BusinessRuleException(
                MessageCodes.MonitoringSampleCategoryNotInPlan,
                "Only Water, Environmental Monitoring and After Cleaning samples belong to the monitoring plan.");

        // Two sessions ticking the same occurrence wait for each other, so an
        // item is fulfilled once.
        if (record && _db.Database.IsRelational())
            await _db.Database.ExecuteSqlRawAsync(
                "SELECT 1 FROM \"MonitoringOccurrences\" WHERE \"Id\" = ANY({0}) FOR UPDATE", new object[] { ids.ToArray() });

        var occurrences = await _db.MonitoringOccurrences.AsNoTracking()
            .Where(o => ids.Contains(o.Id))
            .Include(o => o.Items)
            .Include(o => o.CreatedByRevision)
            .ToListAsync();

        var missing = ids.Except(occurrences.Select(o => o.Id)).ToList();
        if (missing.Count > 0)
        {
            var missingText = string.Join(", ", missing);
            throw new NotFoundException(
                MessageCodes.MonitoringOccurrencesNotFound,
                $"Monitoring occurrence(s) not found: {missingText}.",
                new Dictionary<string, string> { ["ids"] = missingText });
        }

        var names = await OccurrenceNameResolver.TargetNamesAsync(_db, occurrences);
        var inGroup = await InSampleGroupAsync(sample, category, occurrences);
        foreach (var o in occurrences)
        {
            var label = $"{names.GetValueOrDefault(OccurrenceNameResolver.TargetKey(o), "?")} ({o.PeriodKey})";
            if (o.Category != category || !inGroup.Contains(o.Id))
            {
                var code = category switch
                {
                    MonitoringCategory.EnvironmentalMonitoring => MessageCodes.MonitoringOccurrenceWrongDepartment,
                    MonitoringCategory.Water => MessageCodes.MonitoringOccurrenceWrongWaterDepartment,
                    _ => MessageCodes.MonitoringOccurrenceWrongMachine
                };
                throw new BusinessRuleException(
                    code,
                    $"{label} does not belong to this sample's {GroupName(category)}.",
                    new Dictionary<string, string> { ["label"] = label });
            }
            if (o.ExceptionState != OccurrenceExceptionState.None || o.RetiredByRevisionId != null)
            {
                var code = o.ExceptionState == OccurrenceExceptionState.Skipped
                    ? MessageCodes.MonitoringOccurrenceSkippedCannotFulfil
                    : MessageCodes.MonitoringOccurrenceRetiredCannotFulfil;
                throw new BusinessRuleException(
                    code,
                    $"{label} is {(o.ExceptionState == OccurrenceExceptionState.Skipped ? "skipped" : "no longer in the plan")} and cannot be fulfilled.",
                    new Dictionary<string, string> { ["label"] = label });
            }
            if (o.CreatedByRevision!.Status == PlanRevisionStatus.Draft)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringOccurrenceInDraftRevision,
                    $"{label} is in a plan revision that is not approved yet.",
                    new Dictionary<string, string> { ["label"] = label });
        }

        var details = await _status.ComputeAsync(occurrences);
        var fresh = sample.Locations.Where(l => l.Id == 0 && l.MonitoringOccurrenceId == null).ToList();
        var now = _clock.UtcNow.UtcDateTime;

        foreach (var occurrence in occurrences.OrderBy(o => o.WindowEnd).ThenBy(o => o.WindowStart).ThenBy(o => o.Id))
        {
            var label = $"{names.GetValueOrDefault(OccurrenceNameResolver.TargetKey(occurrence), "?")} ({occurrence.PeriodKey})";
            var linked = 0;
            var machineLevel = false;
            foreach (var item in occurrence.Items)
            {
                var state = details[occurrence.Id].Items.First(s => s.ItemId == item.Id);
                var matches = fresh.Where(l => l.MonitoringOccurrenceId == null
                    && OccurrenceItemMatcher.Matches(occurrence, item,
                        new LocationFacts(l.RoomTestConfigurationId, l.MachinePartConfigurationId, l.WaterSamplingPointId, l.TestOrder?.TestCode ?? string.Empty)))
                    .ToList();
                if (matches.Count == 0) continue;

                if (state.Progress != ItemProgress.None)
                    throw new BusinessRuleException(
                        MessageCodes.MonitoringOccurrenceTestAlreadyFulfilled,
                        $"{label} already has this test fulfilled by sample {state.SampleReference}. Untick it, or void that sample first.",
                        new Dictionary<string, string>
                        {
                            ["label"] = label,
                            ["sampleReference"] = state.SampleReference ?? string.Empty
                        });

                // "The machine itself" takes every part sampled at this session; any other item takes one location.
                var isMachine = occurrence.TargetType == MonitoringTargetType.Machine && item.MachinePartConfigurationId is null;
                machineLevel |= isMachine;
                foreach (var location in isMachine ? matches : matches.Take(1))
                {
                    location.MonitoringOccurrenceId = occurrence.Id;
                    linked++;
                }
            }

            if (linked == 0)
                throw new BusinessRuleException(
                    MessageCodes.MonitoringNoLocationsFulfilOccurrence,
                    $"None of the locations in this sample fulfil {label}. Include its tests in the session, or untick it.",
                    new Dictionary<string, string> { ["label"] = label });

            if (record) _db.MonitoringOccurrenceEvents.Add(new MonitoringOccurrenceEvent
            {
                MonitoringOccurrenceId = occurrence.Id,
                EventType = OccurrenceEventType.Linked,
                NewValue = machineLevel
                    ? $"{sample.ReferenceNumber}: {linked} part(s) sampled"
                    : $"{sample.ReferenceNumber}: {linked} of {occurrence.Items.Count} test(s)",
                PerformedByUserId = userId,
                PerformedAt = now
            });
        }
    }

    private async Task<HashSet<int>> InSampleGroupAsync(Sample sample, MonitoringCategory category, List<MonitoringOccurrence> occurrences)
    {
        var ids = occurrences.Select(o => o.Id).ToList();
        var matching = await GroupOccurrencesQuery(sample, category).Where(o => ids.Contains(o.Id)).Select(o => o.Id).ToListAsync();
        return matching.ToHashSet();
    }

    private static string GroupName(MonitoringCategory category) => category switch
    {
        MonitoringCategory.EnvironmentalMonitoring => "department",
        MonitoringCategory.Water => "water department",
        _ => "machine"
    };
}
