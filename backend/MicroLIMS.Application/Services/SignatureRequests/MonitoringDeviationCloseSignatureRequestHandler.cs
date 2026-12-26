using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Case 6: closing deviations of the monitoring plan, all of the chosen ones or none.
// Repeats MonitoringDeviationService.CloseAsync's own checks and applies its change.
public sealed class MonitoringDeviationCloseSignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions,
    OccurrenceStatusService status,
    ILabClock clock) : ISignatureRequestHandler
{
    public SignatureRequestKind Kind => SignatureRequestKind.MonitoringDeviationClose;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.MonitoringDeviationClosed;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct) =>
        await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.MonitoringPlanApprove, ct)
            ? null
            : "The requester no longer holds permission to close monitoring deviations; submit a new request.";

    public async Task LockTargetsAsync(SignatureRequest request, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
            return;
        var ids = await DeviationIdsAsync(request.Id, ct);
        await db.Database.ExecuteSqlAsync(
            $"""SELECT "Id" FROM "MonitoringDeviations" WHERE "Id" = ANY({ids}) ORDER BY "Id" FOR UPDATE""", ct);
        await db.Database.ExecuteSqlAsync($"""
            SELECT "Id" FROM "MonitoringOccurrences"
            WHERE "Id" IN (SELECT "MonitoringOccurrenceId" FROM "MonitoringDeviations" WHERE "Id" = ANY({ids}))
            ORDER BY "Id" FOR UPDATE
            """, ct);
    }

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        var targets = await db.SignatureRequestTargets.AsNoTracking()
            .Where(t => t.SignatureRequestId == request.Id)
            .ToDictionaryAsync(t => t.EntityId, t => t.ExpectedVersion, ct);
        var ids = targets.Keys.ToArray();
        var rows = await db.MonitoringDeviations.AsNoTracking()
            .Where(d => ids.Contains(d.Id)).Select(d => new { d.Id, d.Number, d.Version }).ToListAsync(ct);
        if (rows.Count != ids.Length)
            return "A deviation of this request no longer exists.";
        var changed = rows.OrderBy(d => d.Id).FirstOrDefault(d => d.Version != targets[d.Id]);
        return changed is null ? null : $"{changed.Number} changed after this request was submitted.";
    }

    public async Task<IReadOnlyList<EndedTargets>> EndedByApplyingAsync(SignatureRequest request, CancellationToken ct)
    {
        if (MonitoringSignatureRequests.ClosureOf(request) != DeviationClosure.NotApplicableBeforeGoLive)
            return [];
        var ids = await DeviationIdsAsync(request.Id, ct);
        var occurrences = await db.MonitoringDeviations.AsNoTracking()
            .Where(d => ids.Contains(d.Id)).Select(d => d.MonitoringOccurrenceId).ToListAsync(ct);
        return [new(nameof(MonitoringOccurrence), occurrences, "The occurrence was skipped.")];
    }

    public async Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct)
    {
        var closure = MonitoringSignatureRequests.ClosureOf(request);
        var ids = await DeviationIdsAsync(request.Id, ct);
        var rows = await db.MonitoringDeviations
            .Include(d => d.MonitoringOccurrence).ThenInclude(o => o!.Items)
            .Where(d => ids.Contains(d.Id)).OrderBy(d => d.Id).ToListAsync(ct);
        await MonitoringDeviationService.CheckClosureAsync(status, rows, closure);

        var first = await db.ElectronicSignatures.SingleAsync(s => s.Id == request.FirstSignatureId, ct);
        var now = clock.UtcNow.UtcDateTime;
        foreach (var d in rows)
        {
            d.Status = DeviationStatus.Closed;
            d.Closure = closure;
            d.ClosureReason = request.Reason;
            d.ClosedAt = now;
            d.ClosedByUserId = request.RequestedByUserId;
            d.ClosureSignature = first;
            d.ClosureSecondSignature = secondSignature;

            if (closure != DeviationClosure.NotApplicableBeforeGoLive) continue;
            var o = d.MonitoringOccurrence!;
            o.ExceptionState = OccurrenceExceptionState.Skipped;
            db.MonitoringOccurrenceEvents.Add(new MonitoringOccurrenceEvent
            {
                MonitoringOccurrenceId = o.Id,
                EventType = OccurrenceEventType.Skipped,
                OldValue = $"window {o.WindowStart:yyyy-MM-dd} to {o.WindowEnd:yyyy-MM-dd}",
                NewValue = $"Skipped: closed as not applicable ({d.Number})",
                Reason = request.Reason,
                PerformedByUserId = request.RequestedByUserId,
                PerformedAt = now,
                ElectronicSignature = first,
                SecondElectronicSignature = secondSignature
            });
        }
        await db.SaveChangesAsync(ct);
    }

    private Task<int[]> DeviationIdsAsync(int requestId, CancellationToken ct) =>
        db.SignatureRequestTargets.AsNoTracking()
            .Where(t => t.SignatureRequestId == requestId).Select(t => t.EntityId).OrderBy(id => id).ToArrayAsync(ct);
}
