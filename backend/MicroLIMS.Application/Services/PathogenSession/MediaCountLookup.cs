namespace MicroLIMS.Application.Services;

// How many confirmatory media a location needs: the number saved with the start that covers it (a record in progress
// keeps the rule it was started under, Rule 3.1 - editing the Test Master must not change it), else, for a start made
// before its media were saved or a location on no start, the configured count. A NEW start uses the configured count.
public sealed class MediaCountLookup
{
    private readonly Dictionary<(int OrderId, int LocationId), (int IncubationId, int Count)> _byLocation = new();

    private void Add(int orderId, int locationId, int incubationId, int count)
    {
        if (count <= 0) return;
        if (!_byLocation.TryGetValue((orderId, locationId), out var existing) || existing.IncubationId < incubationId)
            _byLocation[(orderId, locationId)] = (incubationId, count);
    }

    public int For(int orderId, int locationId, int configured) =>
        _byLocation.TryGetValue((orderId, locationId), out var saved) ? saved.Count : configured;

    public static MediaCountLookup FromRows(IEnumerable<(int OrderId, int LocationId, int IncubationId, int Count)> rows)
    {
        var lookup = new MediaCountLookup();
        foreach (var row in rows) lookup.Add(row.OrderId, row.LocationId, row.IncubationId, row.Count);
        return lookup;
    }

    // From the starts as the session view shows them.
    public static MediaCountLookup FromAssignedTests(IEnumerable<SessionAssignedTestDto> tests)
    {
        var lookup = new MediaCountLookup();
        foreach (var test in tests)
            foreach (var start in test.ConfirmatoryStarts ?? new List<ConfirmatoryStartDto>())
                foreach (var locationId in start.LocationIds)
                    lookup.Add(test.TestOrderId, locationId, start.IncubationId, start.Media?.Count ?? 0);
        return lookup;
    }
}
