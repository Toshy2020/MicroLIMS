using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Monitoring;

internal static class MonitoringSignatureRequests
{
    // Occurrences skipped or retired: their window change can never be signed, nor can a request to close their
    // missed-work deviation as not applicable. Another closure of that deviation is still possible.
    internal static async Task EndForDroppedAsync(IMicroLimsDbContext db, SignatureRequestService requests,
        int[] occurrenceIds, int actorUserId, string reason, CancellationToken ct = default)
    {
        if (occurrenceIds.Length == 0)
            return;
        await requests.MarkOutdatedForTargetsAsync(nameof(MonitoringOccurrence), occurrenceIds, actorUserId, reason, ct: ct);
        var deviationIds = await db.MonitoringDeviations.AsNoTracking()
            .Where(d => occurrenceIds.Contains(d.MonitoringOccurrenceId) && d.Status == DeviationStatus.Open)
            .Select(d => d.Id).ToArrayAsync(ct);
        await requests.MarkOutdatedForTargetsAsync(nameof(MonitoringDeviation), deviationIds, actorUserId, reason,
            only: r => ClosureOf(r) == DeviationClosure.NotApplicableBeforeGoLive, ct: ct);
    }

    internal static DeviationClosure ClosureOf(SignatureRequest request) =>
        JsonSerializer.Deserialize<MonitoringDeviationClosurePayload>(request.ProposedPayloadJson)!.Closure;
}
