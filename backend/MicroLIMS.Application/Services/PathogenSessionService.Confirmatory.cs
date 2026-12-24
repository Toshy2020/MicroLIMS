using System.Globalization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

// The confirmatory side of the session (G45 item 11 and round 4): which locations a start covers, which medium a
// reading belongs to, and when a start closes.
public partial class PathogenSessionService
{
    // The plates that count for a location: one per valid medium index (0..required-1), the latest by time and then
    // Id when an index holds more than one (data an earlier guess of the medium could leave behind).
    internal static List<ConfirmatoryPlateObservation> LatestPlatePerIndex(IEnumerable<ConfirmatoryPlateObservation> plates, int required) =>
        plates.Where(p => p.MediumIndex >= 0 && p.MediumIndex < required)
            .GroupBy(p => p.MediumIndex)
            .Select(g => g.OrderBy(p => p.RecordedAtUtc).ThenBy(p => p.Id).Last())
            .OrderBy(p => p.MediumIndex)
            .ToList();

    // The media each covered location needs, from the starts saved in the database.
    private async Task<MediaCountLookup> LoadMediaCountsAsync(IEnumerable<int> orderIds, CancellationToken cancellationToken)
    {
        var ids = orderIds.Distinct().ToList();
        var rows = await _db.IncubationLocations.AsNoTracking()
            .Where(l => l.Incubation!.TestOrderId != null && ids.Contains(l.Incubation.TestOrderId.Value) && l.Incubation.ConfirmatoryMedia.Any())
            .Select(l => new { Order = l.Incubation!.TestOrderId!.Value, l.SampleLocationId, l.IncubationId, Count = l.Incubation.ConfirmatoryMedia.Count() })
            .ToListAsync(cancellationToken);
        return MediaCountLookup.FromRows(rows.Select(r => (r.Order, r.SampleLocationId, r.IncubationId, r.Count)));
    }

    // The plate stored at a position of an observation (the latest when old data holds more than one).
    internal static ConfirmatoryPlateObservation? StoredPlateAt(LocationPathogenObservation observation, int mediumIndex) =>
        observation.ConfirmatoryPlateObservations.Where(p => p.MediumIndex == mediumIndex)
            .OrderBy(p => p.RecordedAtUtc).ThenBy(p => p.Id).LastOrDefault();

    internal static bool HasAllMedia(IEnumerable<ConfirmatoryPlateObservation> plates, int required) =>
        LatestPlatePerIndex(plates, required).Count == required;

    // Names of locations of this sample for a refusal sentence; any other id is shown as its id only, so a location of
    // another sample is never named.
    private async Task<string> LocationNamesAsync(IEnumerable<int> locationIds, int sampleId, CancellationToken cancellationToken)
    {
        var ids = locationIds.Distinct().ToList();
        var locations = await _db.SampleLocations.AsNoTracking()
            .Include(l => l.RoomTestConfiguration!).ThenInclude(c => c.Room)
            .Include(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart)
            .Include(l => l.WaterSamplingPoint)
            .Where(l => ids.Contains(l.Id) && l.SampleId == sampleId)
            .ToDictionaryAsync(l => l.Id, cancellationToken);
        return string.Join(", ", ids.Select(id => locations.TryGetValue(id, out var l)
            ? l.RoomTestConfiguration?.Room?.Name ?? l.MachinePartConfiguration?.MachinePart?.Name ?? l.WaterSamplingPoint?.Location ?? $"Location #{id}"
            : $"Location #{id}"));
    }

    // Locks the orders of the sample the request names (by test code) before anything is loaded, so what is read
    // afterwards is what the previous holder committed.
    private async Task LockOrdersByTestCodeAsync(int sampleId, IEnumerable<string> testCodes, CancellationToken cancellationToken)
    {
        var codes = testCodes.Distinct().ToList();
        var orderIds = await _db.TestOrders.AsNoTracking()
            .Where(t => t.SampleId == sampleId && codes.Contains(t.TestCode))
            .Select(t => t.Id).ToListAsync(cancellationToken);
        await TestOrderLocks.LockOrdersAsync(_db, orderIds, cancellationToken);
    }

    // A reading is accepted when a start covers its location, or its observation already had a stored reading before
    // this request (so records made before the list existed stay correctable), or the order's step has an old start
    // without a saved list. Otherwise the whole save is refused naming every location.
    private async Task EnsureReadingsCoveredAsync(
        int sampleId, IReadOnlyList<LocationPathogenObservation> observations, Dictionary<string, TestDefinition> testDefs,
        CancellationToken cancellationToken)
    {
        var uncovered = new List<int>();
        foreach (var group in observations.Where(o => o.TestOrder != null).GroupBy(o => o.TestOrderId))
        {
            testDefs.TryGetValue(group.First().TestOrder!.TestCode, out var def);
            var stepName = ConfirmatoryStepOf(def)?.StepName;
            if (stepName is null) continue;
            var starts = await _db.Incubations.AsNoTracking()
                .Include(i => i.CoveredLocations)
                .Where(i => i.TestOrderId == group.Key && i.StepName == stepName)
                .ToListAsync(cancellationToken);
            var covered = starts.SelectMany(i => i.CoveredLocations).Select(l => l.SampleLocationId).ToHashSet();
            var hasOldStart = starts.Any(i => i.CoveredLocations.Count == 0);
            uncovered.AddRange(group
                .Where(o => !covered.Contains(o.SampleLocationId) && !hasOldStart && o.ConfirmatoryPlateObservations.Count == 0)
                .Select(o => o.SampleLocationId));
        }
        if (uncovered.Count == 0) return;
        var names = await LocationNamesAsync(uncovered, sampleId, cancellationToken);
        throw new BusinessRuleException(
            MessageCodes.PathogenConfirmatoryLocationNotCovered,
            $"No confirmatory incubation covers: {names}.",
            new Dictionary<string, string> { ["locations"] = names });
    }

    // For each observation the material a reading at an index must name when a start that covers its location saved
    // its media (null: nothing is fixed by a start, the stored plate or the request decides).
    private async Task<Dictionary<int, Dictionary<int, int>>> StartMediaByObservationAsync(
        IReadOnlyList<LocationPathogenObservation> observations, CancellationToken cancellationToken)
    {
        var orderIds = observations.Select(o => o.TestOrderId).Distinct().ToList();
        var starts = await _db.Incubations.AsNoTracking()
            .Include(i => i.CoveredLocations).Include(i => i.ConfirmatoryMedia)
            .Where(i => i.TestOrderId != null && orderIds.Contains(i.TestOrderId.Value) && i.ConfirmatoryMedia.Any())
            .ToListAsync(cancellationToken);
        var result = new Dictionary<int, Dictionary<int, int>>();
        foreach (var o in observations)
        {
            var start = starts.FirstOrDefault(i => i.TestOrderId == o.TestOrderId && i.CoveredLocations.Any(l => l.SampleLocationId == o.SampleLocationId));
            if (start is not null) result[o.Id] = start.ConfirmatoryMedia.ToDictionary(m => m.MediumIndex, m => m.MaterialId);
        }
        return result;
    }

    // Closes every open session confirmatory start (one that saved its locations) of the orders when each location it
    // covers is read: a location holds the start open while its primary observation is not "no growth" and not every
    // required medium index has a reading. A start without a saved list is never closed here. Runs inside the
    // caller's save, so the close and the readings that caused it commit together; correcting a reading later
    // neither reopens it nor moves the time.
    private async Task CloseReadConfirmatoryStartsAsync(
        IReadOnlyCollection<int> orderIds, int userId, CancellationToken cancellationToken)
    {
        if (orderIds.Count == 0) return;
        var orders = await _db.TestOrders.AsNoTracking().Where(o => orderIds.Contains(o.Id))
            .Select(o => new { o.Id, o.TestCode }).ToListAsync(cancellationToken);
        var codes = orders.Select(o => o.TestCode).Distinct().ToList();
        var defs = await _db.TestDefinitions.AsNoTracking().Include(d => d.Steps)
            .Where(d => codes.Contains(d.Code)).ToDictionaryAsync(d => d.Code, cancellationToken);
        var open = await _db.Incubations.Include(i => i.CoveredLocations).Include(i => i.ConfirmatoryMedia)
            .Where(i => i.TestOrderId != null && orderIds.Contains(i.TestOrderId.Value) && i.CompletedAt == null && i.CoveredLocations.Any())
            .ToListAsync(cancellationToken);
        if (open.Count == 0) return;

        var locationIds = open.SelectMany(i => i.CoveredLocations).Select(l => l.SampleLocationId).Distinct().ToList();
        var observations = (await _db.LocationPathogenObservations
                .Include(o => o.ConfirmatoryPlateObservations)
                .Where(o => orderIds.Contains(o.TestOrderId) && locationIds.Contains(o.SampleLocationId))
                .ToListAsync(cancellationToken))
            .GroupBy(o => (o.TestOrderId, o.SampleLocationId))
            .ToDictionary(g => g.Key, g => g.OrderBy(o => o.Id).First());

        var closedNow = new HashSet<int>();
        foreach (var incubation in open)
        {
            var order = orders.Single(o => o.Id == incubation.TestOrderId);
            defs.TryGetValue(order.TestCode, out var def);
            var step = ConfirmatoryStepOf(def);
            if (step is null || step.StepName != incubation.StepName) continue;
            // The media saved with the start decide what "read" means for it, not today's configured count; a start made
            // before they were saved falls back to the configured count.
            var required = incubation.ConfirmatoryMedia.Count > 0 ? incubation.ConfirmatoryMedia.Count : RequiredConfirmatoryMediaCount(def);

            var holdsOpen = incubation.CoveredLocations.Any(l =>
            {
                if (!observations.TryGetValue((order.Id, l.SampleLocationId), out var obs)) return true;
                if (obs.GrowthObservation == GrowthObservation.NoGrowth) return false;
                return !HasAllMedia(obs.ConfirmatoryPlateObservations, required);
            });
            if (holdsOpen) continue;

            incubation.CompletedAt = _time.GetUtcNow().UtcDateTime;
            incubation.CompletedByUserId = userId;
            closedNow.Add(incubation.Id);
        }

        // An order whose last open incubation just closed leaves "Incubating": the start put it there and nothing else
        // would take it back, so the session could never be completed. An order in any other step is left alone.
        foreach (var orderId in open.Where(i => closedNow.Contains(i.Id)).Select(i => i.TestOrderId!.Value).Distinct())
        {
            var stillOpen = await _db.Incubations.AsNoTracking()
                .AnyAsync(i => i.TestOrderId == orderId && i.CompletedAt == null && !closedNow.Contains(i.Id), cancellationToken);
            if (stillOpen) continue;
            var order = await _db.TestOrders.SingleAsync(o => o.Id == orderId, cancellationToken);
            if (order.CurrentStep != WorkflowStep.Incubating) continue;
            order.CurrentStep = WorkflowStep.Running;
            _db.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = orderId,
                FromStep = WorkflowStep.Incubating,
                ToStep = WorkflowStep.Running,
                Note = "Confirmatory incubation closed: all its locations are read.",
                PerformedByUserId = userId,
                Timestamp = _time.GetUtcNow().UtcDateTime
            });
        }
    }
}
