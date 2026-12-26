using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Identification;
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
        var sectionIds = rows.Select(r => r.SectionId).Distinct().ToList();
        var sections = await db.DocumentSections.AsNoTracking().Where(s => sectionIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => new { s.Name, s.Code }, ct);
        var items = rows.Select(r => new MyWorkItem(
            $"Identification:{r.TestOrderId}:{r.Source}:{r.SourceRef}", Key, r.IsolateNumber ?? r.SourceRef.ToString(), Title(r.Source),
            null, null, MyWorkUrgencyLevel.Later, ctx.NowUtc, false, null,
            // A queue row opens the identification queues. A location reading is past its test step: without a
            // test order the target opens the sample summary.
            r.Source is "UnmappedName" or "ConfirmationNeeded" ? new MyWorkTarget("identification-queue", r.SampleId)
                : new MyWorkTarget(Key, r.SampleId, r.Source is "EmRoom" or "WaterPoint" ? null : r.TestOrderId), [],
            r.SectionId, sections.GetValueOrDefault(r.SectionId)?.Name, sections.GetValueOrDefault(r.SectionId)?.Code)).ToArray();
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
        var queue = IdentificationQueries.Queue(db, sections, configure, confirm, ctx.UserId)
            .Select(row => new IdentificationWorkRow
            {
                SampleId = row.SampleId, TestOrderId = row.TestOrderId, SectionId = row.SectionId,
                Source = row.Status == IdentificationStatus.HeldUnmapped ? "UnmappedName" : "ConfirmationNeeded",
                SourceRef = row.AttemptId, RequiredCount = 0, IdentifiedCount = 0, IsolateNumber = row.IsolateNumber
            });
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
