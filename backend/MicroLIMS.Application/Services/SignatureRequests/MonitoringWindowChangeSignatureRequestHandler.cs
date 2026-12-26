using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Case 5: a new target date or window end of a planned occurrence. Nothing moves before the second signature.
// Repeats MonitoringOccurrenceService.ChangeWindowAsync's own checks and applies its change.
public sealed class MonitoringWindowChangeSignatureRequestHandler(
    IMicroLimsDbContext db,
    PermissionService permissions,
    ILabClock clock) : ISignatureRequestHandler
{
    public SignatureRequestKind Kind => SignatureRequestKind.MonitoringWindowChange;
    public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.MonitoringOccurrenceWindowChanged;

    public async Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct) =>
        await permissions.UserHasPermissionAsync(request.RequestedByUserId, PermissionConstants.MonitoringPlanManage, ct)
            ? null
            : "The requester no longer holds permission to change the monitoring plan; submit a new request.";

    public async Task LockTargetsAsync(SignatureRequest request, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlAsync(
                $"""SELECT "Id" FROM "MonitoringOccurrences" WHERE "Id" = {request.EntityId} FOR UPDATE""", ct);
    }

    public async Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct)
    {
        var version = await db.MonitoringOccurrences.AsNoTracking()
            .Where(o => o.Id == request.EntityId).Select(o => (uint?)o.Version).SingleOrDefaultAsync(ct);
        return version == request.ExpectedVersion
            ? null
            : "The occurrence changed after this request was submitted.";
    }

    public async Task ApplyAsync(
        SignatureRequest request,
        int signerUserId,
        ElectronicSignature secondSignature,
        string reason,
        string? ipAddress,
        CancellationToken ct)
    {
        var asked = JsonSerializer.Deserialize<MonitoringWindowChangePayload>(request.ProposedPayloadJson)!;
        var occurrence = await db.MonitoringOccurrences.Include(o => o.CreatedByRevision)
            .SingleAsync(o => o.Id == request.EntityId, ct);
        MonitoringOccurrenceService.EnsureChangeable(occurrence);
        var newTarget = await MonitoringOccurrenceService.CheckWindowChangeAsync(
            db, occurrence, asked.NewTargetDate, asked.NewWindowEnd, ct);

        var first = await db.ElectronicSignatures.SingleAsync(s => s.Id == request.FirstSignatureId, ct);
        var now = clock.UtcNow.UtcDateTime;
        MonitoringOccurrenceEvent Event(OccurrenceEventType type, string? oldValue, string? newValue) => new()
        {
            MonitoringOccurrenceId = occurrence.Id,
            EventType = type,
            OldValue = oldValue,
            NewValue = newValue,
            Reason = request.Reason,
            PerformedByUserId = request.RequestedByUserId,
            PerformedAt = now,
            ElectronicSignature = first,
            SecondElectronicSignature = secondSignature
        };

        if (newTarget != occurrence.TargetDate)
        {
            db.MonitoringOccurrenceEvents.Add(Event(OccurrenceEventType.TargetDateChanged,
                occurrence.TargetDate?.ToString("yyyy-MM-dd"), newTarget?.ToString("yyyy-MM-dd")));
            occurrence.TargetDate = newTarget;
        }
        if (asked.NewWindowEnd != occurrence.WindowEnd)
        {
            db.MonitoringOccurrenceEvents.Add(Event(OccurrenceEventType.WindowExtended,
                occurrence.WindowEnd.ToString("yyyy-MM-dd"), asked.NewWindowEnd.ToString("yyyy-MM-dd")));
            occurrence.WindowEnd = asked.NewWindowEnd;
        }
        await db.SaveChangesAsync(ct);
    }
}
