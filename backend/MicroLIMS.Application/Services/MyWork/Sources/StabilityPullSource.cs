using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.MyWork.Sources;

public sealed class StabilityPullSource(StabilityReminders reminders) : IMyWorkSource
{
    public string Key => "StabilityPull";
    public bool AppliesTo(MyWorkContext ctx) => ctx.Permissions.Contains(PermissionConstants.StabilityPull);

    public async Task<MyWorkSourceResult> GetAsync(MyWorkContext ctx, int take, CancellationToken ct)
    {
        var tasks = await reminders.TasksAsync(ctx.UserId, ctx.MemberSectionIds, ct);
        var items = tasks.Select(t => new MyWorkItem($"StabilityPull:{t.ReferenceId}", Key, t.ReferenceId, t.Title,
            t.Subtitle, t.DueAt, Urgency(t), t.DueAt, false, null,
            new MyWorkTarget(Key, StabilityProtocolId: t.StabilityProtocolId, StabilityPullId: t.StabilityPullId),
            [], t.SectionId, null, null))
            .OrderBy(t => t.Urgency).ThenBy(t => t.SortAtUtc).Take(take).ToList();
        return new(items, new Dictionary<string, int> { [Key] = tasks.Count }, new Dictionary<string, int>());
    }

    public async Task<IReadOnlyDictionary<MyWorkUrgencyLevel, int>> CountAsync(MyWorkContext ctx, CancellationToken ct)
    {
        var tasks = await reminders.TasksAsync(ctx.UserId, ctx.MemberSectionIds, ct);
        return tasks.GroupBy(Urgency).ToDictionary(g => g.Key, g => g.Count());
    }

    private static MyWorkUrgencyLevel Urgency(MyTaskDto task) => task.Urgency switch
    {
        TaskUrgency.Overdue => MyWorkUrgencyLevel.Overdue,
        TaskUrgency.DueToday => MyWorkUrgencyLevel.Today,
        _ => MyWorkUrgencyLevel.Later
    };
}
