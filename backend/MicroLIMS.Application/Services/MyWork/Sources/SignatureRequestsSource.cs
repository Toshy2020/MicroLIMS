using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.MyWork.Sources;

// Changes waiting for a second signature: a row for each person who may sign one, and for its requester while it
// waits. A refused or outdated request stays on the requester's list for EndedDays days.
public sealed class SignatureRequestsSource(IMicroLimsDbContext db) : IMyWorkSource
{
    public const string GroupKey = "signatureRequests";
    public const string TargetType = "signature-request";
    public const int EndedDays = 14;

    public string Key => GroupKey;

    public bool AppliesTo(MyWorkContext ctx) => true;

    public async Task<MyWorkSourceResult> GetAsync(MyWorkContext ctx, int take, CancellationToken ct)
    {
        var me = ctx.UserId;
        var query = Rows(ctx);
        var rows = await (
                from r in query
                join u in db.Users.AsNoTracking() on r.RequestedByUserId equals u.Id
                orderby r.Status != SignatureRequestStatus.Waiting || r.RequestedByUserId == me, r.RequestedAtUtc, r.Id
                select new
                {
                    r.Id, r.Kind, r.Status, r.SubjectSummary, r.RequiredPermission, r.RequestedByUserId, r.RequestedAtUtc,
                    r.DecidedAtUtc, r.DecisionReason, u.FullName
                })
            .Take(take)
            .ToListAsync(ct);

        var items = rows.Select(r =>
        {
            var toSign = r.Status == SignatureRequestStatus.Waiting && r.RequestedByUserId != me;
            var subject = Subject(r.Kind);
            var (title, context, actions) = toSign
                ? ($"Sign: {subject}", $"Requested by {r.FullName}", new[] { "sign" })
                : r.Status == SignatureRequestStatus.Waiting
                    ? ($"Your request: {subject}",
                        SignatureRequestService.RequiredSignerOf(r.RequiredPermission) == SignatureRequestService.QaSigner
                            ? "Waiting for QA" : "Waiting for a second approver",
                        new[] { "withdraw" })
                    : ($"Your request: {subject}", $"{r.Status}: {r.DecisionReason}", Array.Empty<string>());
            return new MyWorkItem($"{GroupKey}:{r.Id}", GroupKey, r.SubjectSummary, title, context, null,
                toSign ? MyWorkUrgency.ForStatusAge(r.RequestedAtUtc, ctx.NowUtc) : MyWorkUrgencyLevel.None,
                r.Status == SignatureRequestStatus.Waiting ? r.RequestedAtUtc : r.DecidedAtUtc!.Value,
                false, null, new MyWorkTarget(TargetType, SignatureRequestId: r.Id), actions, null, null, null);
        }).ToList();

        var total = await query.CountAsync(ct);
        return new MyWorkSourceResult(items,
            total == 0 ? new Dictionary<string, int>() : new Dictionary<string, int> { [GroupKey] = total },
            new Dictionary<string, int>());
    }

    public async Task<IReadOnlyDictionary<MyWorkUrgencyLevel, int>> CountAsync(MyWorkContext ctx, CancellationToken ct)
    {
        var me = ctx.UserId;
        var query = Rows(ctx);
        var total = await query.CountAsync(ct);
        var overdueBefore = ctx.NowUtc - SampleWorkflowQueues.OverdueAfter;
        var overdue = await query.CountAsync(r => r.Status == SignatureRequestStatus.Waiting
            && r.RequestedByUserId != me && r.RequestedAtUtc < overdueBefore, ct);
        return new Dictionary<MyWorkUrgencyLevel, int>
        {
            [MyWorkUrgencyLevel.Overdue] = overdue,
            [MyWorkUrgencyLevel.None] = total - overdue
        };
    }

    private IQueryable<SignatureRequest> Rows(MyWorkContext ctx)
    {
        var me = ctx.UserId;
        var since = ctx.NowUtc.AddDays(-EndedDays);
        var signable = SignatureRequestService.SignableBy(db, me, ctx.Permissions.ToArray()).Select(r => r.Id);
        return db.SignatureRequests.AsNoTracking()
            .Where(r => (r.Status == SignatureRequestStatus.Waiting && (r.RequestedByUserId == me || signable.Contains(r.Id)))
                || ((r.Status == SignatureRequestStatus.Refused || r.Status == SignatureRequestStatus.Outdated)
                    && r.RequestedByUserId == me && r.DecidedAtUtc >= since))
            // A voided record leaves no row behind.
            .Where(r => r.SampleId == null
                || !db.Samples.Any(s => s.Id == r.SampleId && s.Status == SampleStatus.Voided))
            .Where(r => r.Kind != SignatureRequestKind.IdentificationReplacement
                || !db.SignatureRequestTargets.Any(t => t.SignatureRequestId == r.Id && t.EntityType == nameof(Isolate)
                    && db.Set<Isolate>().Any(i => i.Id == t.EntityId && i.VoidedAtUtc != null)));
    }

    private static string Subject(SignatureRequestKind kind) => kind switch
    {
        SignatureRequestKind.IdentificationReplacement => "identity replacement",
        SignatureRequestKind.SampleVoid => "sample void",
        SignatureRequestKind.SampleCustomerChange => "customer change",
        SignatureRequestKind.SampleAddLaboratory => "add laboratory",
        SignatureRequestKind.MonitoringWindowChange => "monitoring window change",
        _ => "monitoring deviation closure"
    };
}
