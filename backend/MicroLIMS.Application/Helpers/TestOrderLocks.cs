using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Helpers;

// Serialises the starts of incubations on the same test order (G45). A start checks that no incubation of its step is
// open and then adds one; at READ COMMITTED two starts can both pass the check before either commits. Locking the
// TestOrder row first makes the second start wait for the first to commit and then check against what the first
// wrote, so the refusal is a business error instead of a duplicate row. The unique index on open incubations is
// only the backstop behind this.
//
// Every caller takes every lock it needs in one statement, in ascending Id order, as the first thing it does in its
// transaction (before it loads anything the check depends on). Two starts that need overlapping sets of orders then
// always meet at the lowest shared Id and cannot wait on each other in a cycle.
//
// Lock order across the whole workflow: the sample first where a path needs it (the approval decision, replacing
// a final identity), then the test order, then anything below it (a source plate, an isolate, an incubation row). Biochemical entry, session reset, isolate create, sub-culture, void and attempts all follow it;
// a path that locked a plate first and then touched the order would wait on one of them in a circle (PostgreSQL
// 40P01). IdentificationLockOrderPostgresTests holds the order, lets an isolate path wait, and then asks for the plate.
//
// Only a relational PostgreSQL provider inside a transaction can lock a row; anywhere else (the in-memory provider
// the unit tests use, or no transaction) this does nothing, as UnitOfWork does.
public static class TestOrderLocks
{
    private const string NpgsqlProvider = "Npgsql.EntityFrameworkCore.PostgreSQL";

    public static bool CanLock(IMicroLimsDbContext db) =>
        db.Database.CurrentTransaction is not null && db.Database.ProviderName == NpgsqlProvider;

    // The given orders, ascending by Id. An Id with no row is ignored; the caller's own load reports it.
    public static async Task LockOrdersAsync(IMicroLimsDbContext db, IEnumerable<int> testOrderIds, CancellationToken ct = default)
    {
        if (!CanLock(db)) return;
        var ids = testOrderIds.Distinct().Order().ToArray();
        if (ids.Length == 0) return;

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""SELECT 1 FROM "TestOrders" WHERE "Id" = ANY({ids}) ORDER BY "Id" FOR UPDATE""", ct);
        await RefreshTrackedAsync(db, o => ids.Contains(o.Id), ct);
    }

    // Every order of the sample, ascending by Id: for a start that also writes for the sample's other tests (the
    // shared enrichment), whose set of orders is not known before the lock.
    public static async Task LockSampleOrdersAsync(IMicroLimsDbContext db, int sampleId, CancellationToken ct = default)
    {
        if (!CanLock(db)) return;

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""SELECT 1 FROM "TestOrders" WHERE "SampleId" = {sampleId} ORDER BY "Id" FOR UPDATE""", ct);
        await RefreshTrackedAsync(db, o => o.SampleId == sampleId, ct);
    }

    // A test order this context already tracks still holds the values it read before the lock, so a status written
    // while it waited (a void) would not be seen. Once locked, an unchanged copy is read again from the database. A
    // copy with unsaved changes is left alone: overwriting it would lose them.
    private static async Task RefreshTrackedAsync(IMicroLimsDbContext db, Func<TestOrder, bool> locked, CancellationToken ct)
    {
        var tracked = db.ChangeTracker.Entries<TestOrder>()
            .Where(e => e.State == EntityState.Unchanged && locked(e.Entity))
            .ToList();
        foreach (var entry in tracked)
            await entry.ReloadAsync(ct);
    }
}
