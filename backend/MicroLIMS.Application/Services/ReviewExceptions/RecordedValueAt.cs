using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services.ReviewExceptions;

internal enum RecordedValueState
{
    // The value that was in force at the time; Value is null when the property was null then.
    InForce = 1,
    // The entity has no audit rows: it was never changed through the system, so the caller uses its current value.
    NeverChanged,
    // The history exists but cannot be read (unreadable JSON, or no row holds the property). Never guessed.
    Unreadable
}

internal readonly record struct RecordedValue(RecordedValueState State, DateTime? Value);

// The value of a date property of an audited entity as it stood at a past time, read from the automatic-capture
// AuditLogs (every capture row holds the whole entity, as JSON, before and after the change). Used so that a
// later renewal of an expiry or calibration due date can never hide what was true at the time of use.
//
//   1. NewValue of the latest row with Timestamp <= atUtc that holds the property; otherwise
//   2. PreviousValue of the earliest row after atUtc that holds the property; otherwise
//   3. when no audit row exists for the entity, it was never changed: the caller uses the current value.
// Gap-fill (the entity was created after atUtc and never changed since, so the only row is the creation):
//   4. NewValue of the earliest row that holds the property, which is the value it has always had.
internal sealed class RecordedValueHistory
{
    private sealed record Row(int Id, DateTime Timestamp, bool PreviousReadable, bool PreviousHolds, DateTime? PreviousValue,
        bool NewReadable, bool NewHolds, DateTime? NewValue);

    private readonly Dictionary<int, List<Row>> _rows;

    private RecordedValueHistory(Dictionary<int, List<Row>> rows) => _rows = rows;

    // One query for every entity id given.
    public static async Task<RecordedValueHistory> LoadAsync(
        IMicroLimsDbContext db, string entityName, IEnumerable<int> entityIds, string propertyName, CancellationToken ct)
    {
        var ids = entityIds.Distinct().ToList();
        var keys = ids.Select(i => i.ToString(CultureInfo.InvariantCulture)).ToList();
        var rows = new Dictionary<int, List<Row>>();
        if (ids.Count == 0) return new RecordedValueHistory(rows);

        var raw = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == entityName && keys.Contains(a.EntityId))
            .OrderBy(a => a.Timestamp).ThenBy(a => a.Id)
            .Select(a => new { a.Id, a.EntityId, a.Timestamp, a.PreviousValue, a.NewValue })
            .ToListAsync(ct);
        foreach (var a in raw)
        {
            if (!int.TryParse(a.EntityId, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id)) continue;
            var (prevReadable, prevHolds, prevValue) = Read(a.PreviousValue, propertyName);
            var (newReadable, newHolds, newValue) = Read(a.NewValue, propertyName);
            if (!rows.TryGetValue(id, out var list)) rows[id] = list = new List<Row>();
            list.Add(new Row(a.Id, a.Timestamp, prevReadable, prevHolds, prevValue, newReadable, newHolds, newValue));
        }
        return new RecordedValueHistory(rows);
    }

    public RecordedValue At(int entityId, DateTime atUtc)
    {
        if (!_rows.TryGetValue(entityId, out var rows) || rows.Count == 0)
            return new RecordedValue(RecordedValueState.NeverChanged, null);

        // 1. The latest row at or before the time that holds the property (its NewValue).
        for (var i = rows.Count - 1; i >= 0; i--)
        {
            var row = rows[i];
            if (row.Timestamp > atUtc) continue;
            if (!row.NewReadable) return Unreadable;
            if (row.NewHolds) return new RecordedValue(RecordedValueState.InForce, row.NewValue);
        }

        // 2. The earliest row after the time that holds the property (its PreviousValue).
        foreach (var row in rows)
        {
            if (row.Timestamp <= atUtc) continue;
            if (!row.PreviousReadable) return Unreadable;
            if (row.PreviousHolds) return new RecordedValue(RecordedValueState.InForce, row.PreviousValue);
        }

        // 4. Created after the time and never changed since: the creation value is the value it has always had.
        foreach (var row in rows)
        {
            if (!row.NewReadable) return Unreadable;
            if (row.NewHolds) return new RecordedValue(RecordedValueState.InForce, row.NewValue);
        }
        return Unreadable;
    }

    private static RecordedValue Unreadable => new(RecordedValueState.Unreadable, null);

    // (readable, holds the property, the date or null). A missing JSON text (an insert has no previous value, a
    // delete has no new value) is readable and holds nothing; text that is not an object with a date or null
    // under the property name is unreadable.
    private static (bool Readable, bool Holds, DateTime? Value) Read(string? json, string propertyName)
    {
        if (string.IsNullOrWhiteSpace(json)) return (true, false, null);
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return (false, false, null);
            if (!doc.RootElement.TryGetProperty(propertyName, out var element)) return (true, false, null);
            switch (element.ValueKind)
            {
                case JsonValueKind.Null:
                    return (true, true, null);
                case JsonValueKind.String when DateTime.TryParse(element.GetString(), CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out var parsed):
                    var utc = parsed.Kind == DateTimeKind.Local ? parsed.ToUniversalTime() : DateTime.SpecifyKind(parsed, DateTimeKind.Utc);
                    return (true, true, utc);
                default:
                    return (false, false, null);
            }
        }
        catch (JsonException)
        {
            return (false, false, null);
        }
    }
}

internal static class RecordedValueAt
{
    // The value in force at atUtc for one entity. Prefer RecordedValueHistory.LoadAsync when judging many.
    public static async Task<RecordedValue> GetAsync(
        IMicroLimsDbContext db, string entityName, int entityId, string propertyName, DateTime atUtc, CancellationToken ct)
    {
        var history = await RecordedValueHistory.LoadAsync(db, entityName, [entityId], propertyName, ct);
        return history.At(entityId, atUtc);
    }
}
