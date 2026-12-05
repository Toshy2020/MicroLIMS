using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.MyWork.Sources;

public sealed class IdentificationSource(IMicroLimsDbContext db, IdentificationRequirementService requirements) : IMyWorkSource
{
    public string Key => "Identification";

    public bool AppliesTo(MyWorkContext ctx) => ctx.Permissions.Contains(PermissionConstants.TestWorkflowExecute)
        || ctx.Permissions.Contains(PermissionConstants.IdentificationConfigure)
        || ctx.Permissions.Contains(PermissionConstants.IdentificationConfirm);

    public async Task<MyWorkSourceResult> GetAsync(MyWorkContext ctx, int take, CancellationToken ct)
    {
        var query = Tasks(ctx);
        var rows = await query.OrderBy(r => r.SampleId).ThenBy(r => r.TestOrderId).ThenBy(r => r.Source)
            .ThenBy(r => r.SourceRef).Take(take).ToListAsync(ct);
        var items = rows.Select(r => new MyWorkItem(
            $"Identification:{r.TestOrderId}:{r.Source}:{r.SourceRef}", Key, r.SourceRef.ToString(), Title(r.Source),
            null, null, MyWorkUrgencyLevel.Later, ctx.NowUtc, false, null,
            new MyWorkTarget(Key, r.SampleId, r.TestOrderId), [], r.SectionId, null, null)).ToArray();
        return new(items, new Dictionary<string, int> { [Key] = await query.CountAsync(ct) }, new Dictionary<string, int>());
    }

    public async Task<IReadOnlyDictionary<MyWorkUrgencyLevel, int>> CountAsync(MyWorkContext ctx, CancellationToken ct) =>
        new Dictionary<MyWorkUrgencyLevel, int> { [MyWorkUrgencyLevel.Later] = await Tasks(ctx).CountAsync(ct) };

    private IQueryable<IdentificationWorkRow> Tasks(MyWorkContext ctx)
    {
        var sections = ctx.MemberSectionIds.Where(id => ctx.ReadableSectionIds == null
            || ctx.ReadableSectionIds.Contains(id)).ToArray();
        var configure = ctx.Permissions.Contains(PermissionConstants.IdentificationConfigure);
        var confirm = ctx.Permissions.Contains(PermissionConstants.IdentificationConfirm);
        var queue =
            from attempt in db.Set<IdentificationAttempt>().AsNoTracking()
            join isolate in db.Set<Isolate>().AsNoTracking() on attempt.IsolateId equals isolate.Id
            join order in db.TestOrders.AsNoTracking() on isolate.TestOrderId equals order.Id
            where sections.Contains(order.SectionId) && isolate.VoidedAtUtc == null
                && ((configure && attempt.Status == IdentificationStatus.HeldUnmapped)
                    || (confirm && attempt.Status == IdentificationStatus.AwaitingConfirmation
                        && attempt.AnalystChoice != null && attempt.RecordedByUserId != ctx.UserId
                        && attempt.ChosenByUserId != ctx.UserId))
            select new IdentificationWorkRow
            {
                SampleId = order.SampleId, TestOrderId = order.Id, SectionId = order.SectionId,
                Source = attempt.Status == IdentificationStatus.HeldUnmapped ? "UnmappedName" : "ConfirmationNeeded",
                SourceRef = attempt.Id, RequiredCount = 0, IdentifiedCount = 0
            };
        return ctx.Permissions.Contains(PermissionConstants.TestWorkflowExecute)
            ? requirements.Query(sections).Concat(queue)
            : queue;
    }

    private static string Title(string source) => source switch
    {
        "UnmappedName" => "Unmapped name",
        "ConfirmationNeeded" => "Confirmation needed",
        _ => "Open identification"
    };
}
