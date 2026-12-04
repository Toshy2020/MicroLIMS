using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Urgency is computed here, server-side, and returned as an enum rather
// than a raw due timestamp - GMP dashboards must not let the frontend
// re-derive what's "overdue" from a clock it doesn't control.
public enum TaskUrgency { Overdue, DueSoon, DueToday, DueTomorrow }

public record MyTaskDto(
    string TaskType,
    string Title,
    string Subtitle,
    string ReferenceId,
    DateTime DueAt,
    TaskUrgency Urgency,
    int? SampleId,
    int? TestOrderId,
    int? MediaId,
    bool IsReturned = false,
    string? ReturnReason = null,
    int? StabilityProtocolId = null,
    int? StabilityPullId = null,
    int? SectionId = null);

// "My Tasks" for the Analyst dashboard. Product/Water/EM/After Cleaning
// all flow through the same Sample -> TestOrder -> Incubation tables (no
// separate entity per category), so TestOrder.AssignedAnalystId already
// covers all four uniformly. Media/GPT tasks are unioned in separately
// from Media.PreparedByUserId - there is no generic "AssignedTo" concept
// anywhere in the schema, so ownership is read from whichever existing
// audit field represents "the analyst responsible for this item" per
// domain, rather than adding a new column.
public class MyTasksService
{
    private static readonly TimeSpan DueSoonWindow = TimeSpan.FromHours(4);
    private static readonly TimeSpan LookaheadWindow = TimeSpan.FromDays(2);

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly TimeProvider _time;

    private readonly Stability.StabilityReminders? _stability;

    public MyTasksService(IMicroLimsDbContext db, IUserSectionScopeService scope, TimeProvider? timeProvider = null,
        Stability.StabilityReminders? stability = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _scope = scope;
        _stability = stability;
    }

    // `lab` (a laboratory dashboard) narrows the tasks to that laboratory:
    // its test orders, and media-lot evaluations only from Microbiology
    // material. Without it every laboratory the analyst belongs to counts.
    public async Task<List<MyTaskDto>> GetMyTasksAsync(int userId, DashboardLabScope? lab = null, CancellationToken ct = default)
    {
        var scope = lab?.LabCode != null ? lab.SectionIds : await _scope.GetReadableSectionIdsAsync(userId);
        var now = _time.GetUtcNow().UtcDateTime;
        var horizon = now.Add(LookaheadWindow);
        var tasks = new List<MyTaskDto>();

        var testOrdersQuery = _db.TestOrders
            .Where(t => t.AssignedAnalystId == userId)
            // Closed tests (decided, voided, cancelled or superseded by a
            // retest) are nobody's task.
            .Where(t => !t.IsSuperseded
                && t.Status != ApprovalStatus.Approved
                && t.Status != ApprovalStatus.Rejected
                && t.Status != ApprovalStatus.Voided
                && t.Status != ApprovalStatus.Cancelled);

        if (scope != null)
        {
            testOrdersQuery = testOrdersQuery.Where(t => scope.Contains(t.SectionId));
        }

        var testOrders = await testOrdersQuery
            .Include(t => t.Sample!).ThenInclude(s => s.Item)
            .Include(t => t.Sample!).ThenInclude(s => s.WaterSamplingPoint)
            .Include(t => t.Sample!).ThenInclude(s => s.Department)
            .Include(t => t.Sample!).ThenInclude(s => s.Machine)
            .Include(t => t.Incubations)
            .ToListAsync();

        var pendingReturns = await TestReturnHelper.GetPendingReturnsForOrdersAsync(_db, testOrders.Select(t => t.Id));

        foreach (var t in testOrders)
        {
            var sample = t.Sample!;
            var location = sample.Item?.Name ?? sample.WaterSamplingPoint?.Code ?? sample.Department?.Name ?? sample.Machine?.Name ?? sample.ReferenceNumber;

            if (pendingReturns.TryGetValue(t.Id, out var returnInfo))
            {
                var returnReasonSubtitle = string.IsNullOrWhiteSpace(returnInfo.Reason)
                    ? $"{sample.ReferenceNumber} · {t.TestCode} · Returned for revision"
                    : $"{sample.ReferenceNumber} · {t.TestCode} · Returned: {returnInfo.Reason}";

                tasks.Add(new MyTaskDto(
                    TaskType: "Revise Test",
                    Title: $"Revise {t.TestCode}: {location}",
                    Subtitle: returnReasonSubtitle,
                    ReferenceId: sample.ReferenceNumber,
                    DueAt: returnInfo.ReturnedAt,
                    Urgency: TaskUrgency.Overdue,
                    SampleId: sample.Id,
                    TestOrderId: t.Id,
                    MediaId: null,
                    IsReturned: true,
                    ReturnReason: returnInfo.Reason));
                continue;
            }

            // An open incubation is a task when it can be read now (the one rule shared with My Work and the
            // incubation overview) or is expected within the look-ahead. A ready one is due since the time
            // it was expected or ended, never in the future.
            var openIncubation = t.Incubations
                .Where(i => i.CompletedAt == null)
                .Select(i => (Incubation: i, DueAt: SampleWorkflowQueues.IsIncubationReadyToRead(i, now)
                    ? Min(now, i.ExpectedReadingAt ?? i.IncubationEndUtc ?? now)
                    : i.ExpectedReadingAt))
                .Where(x => x.DueAt is { } due && due <= horizon)
                .OrderBy(x => x.DueAt)
                .FirstOrDefault();
            if (openIncubation.DueAt is not { } dueAt) continue;

            tasks.Add(new MyTaskDto(
                TaskType: "Read Test",
                Title: $"Read {t.TestCode}: {location}",
                Subtitle: $"{sample.ReferenceNumber} · {t.TestCode} · {openIncubation.Incubation.StepName}",
                ReferenceId: sample.ReferenceNumber,
                DueAt: dueAt,
                Urgency: ComputeUrgency(dueAt, now),
                SampleId: sample.Id,
                TestOrderId: t.Id,
                MediaId: null));
        }

        var mediaEvaluationsQuery = _db.MediaEvaluations
            .Where(e => e.Status != MediaEvaluationStatus.Completed)
            .Include(e => e.Media!).ThenInclude(m => m.Material)
            .Include(e => e.Challenges).ThenInclude(c => c.Incubation)
            .Where(e => e.Media!.PreparedByUserId == userId);

        // A prepared media lot belongs to the section of its Material.
        if (lab?.LabCode != null && scope != null)
        {
            mediaEvaluationsQuery = mediaEvaluationsQuery.Where(e => scope.Contains(e.Media!.Material!.SectionId));
        }

        var mediaEvaluations = await mediaEvaluationsQuery.ToListAsync();

        foreach (var e in mediaEvaluations)
        {
            var openIncubation = e.Challenges
                .Select(c => c.Incubation)
                .Where(i => i != null && i.CompletedAt == null && i.ExpectedReadingAt != null)
                .OrderBy(i => i!.ExpectedReadingAt)
                .FirstOrDefault();
            if (openIncubation?.ExpectedReadingAt is not { } dueAt || dueAt > horizon) continue;

            var media = e.Media!;
            tasks.Add(new MyTaskDto(
                TaskType: e.EvaluationType.ToString(),
                Title: $"{FormatEvaluationType(e.EvaluationType)}: Media lot {media.LotNumber}",
                Subtitle: $"{media.Material?.MaterialName} · {media.LotNumber}",
                ReferenceId: media.LotNumber,
                DueAt: dueAt,
                Urgency: ComputeUrgency(dueAt, now),
                SampleId: null,
                TestOrderId: null,
                MediaId: media.Id));
        }

        // Thawed vials this analyst thawed that are still not destroyed
        // 48 hours later (CryovialThaw.DestructionReminderAfter).
        var reminderCutoff = now - CryovialThaw.DestructionReminderAfter;
        var undestroyedQuery = _db.ThawEvents
            .Where(t => t.ThawedByUserId == userId && t.DestructionItem == null && t.ThawedAt <= reminderCutoff);
        if (lab?.LabCode != null && scope != null)
        {
            undestroyedQuery = undestroyedQuery.Where(t => scope.Contains(t.Cryovial!.Material!.SectionId));
        }
        var undestroyed = await undestroyedQuery.Include(t => t.Cryovial).ToListAsync();
        foreach (var t in undestroyed)
        {
            var dueAt = t.ThawedAt.Add(CryovialThaw.DestructionReminderAfter);
            tasks.Add(new MyTaskDto(
                TaskType: "VialDestruction",
                Title: $"Destroy thawed vial: {t.Cryovial!.Code}",
                Subtitle: $"{t.Cryovial.OrganismNameSnapshot} · thawed {t.ThawedAt:dd-MMM-yyyy HH:mm}",
                ReferenceId: t.Cryovial.Code,
                DueAt: dueAt,
                Urgency: ComputeUrgency(dueAt, now),
                SampleId: null,
                TestOrderId: null,
                MediaId: null));
        }

        if (_stability is not null)
            tasks.AddRange(await _stability.TasksAsync(userId, lab?.LabCode is not null ? lab.SectionIds : null, ct));

        return tasks.OrderBy(x => x.DueAt).ToList();
    }

    private static DateTime Min(DateTime a, DateTime b) => a < b ? a : b;

    private static string FormatEvaluationType(EvaluationType type) => type switch
    {
        EvaluationType.GrowthPromotion => "Growth promotion test",
        EvaluationType.IndicationInhibition => "Indication/inhibition test",
        EvaluationType.EnrichmentCharacteristics => "Enrichment characteristics test",
        _ => type.ToString()
    };

    private static TaskUrgency ComputeUrgency(DateTime dueAt, DateTime now)
    {
        if (dueAt < now) return TaskUrgency.Overdue;
        if (dueAt - now <= DueSoonWindow) return TaskUrgency.DueSoon;
        if (dueAt.Date == now.Date) return TaskUrgency.DueToday;
        return TaskUrgency.DueTomorrow;
    }
}
