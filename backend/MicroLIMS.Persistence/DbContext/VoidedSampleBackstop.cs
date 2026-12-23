using System.Collections.Concurrent;
using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Persistence.DbContext;

// G88 backstop: before a save, find the sample of every added, changed or deleted sample-bound row and refuse when
// that sample is Voided in the database. A row can reach its sample by several keys (VoidedSampleBoundTypes); all are
// followed, each type is read once per save, and nothing is read when no bound row is present.
//
// The race with a void: the writer first takes a shared advisory lock on every sample it reaches, in one statement
// that never waits (pg_try_advisory_xact_lock_shared); only afterwards, in a later statement, does it read the
// status. The void takes the exclusive lock of its sample as the first statement of its transaction. So a writer that
// passed the check is finished before the void goes on, and a writer that comes while the void holds the lock is
// refused at once ("being voided, try again") and never waits inside the backstop, so it cannot join a deadlock. The
// locks end with the transaction. The save always runs inside a transaction when there is something to audit.
internal static class VoidedSampleBackstop
{
    private static readonly ConcurrentDictionary<(Type, string), Type?> Principals = new();

    public static async Task EnsureNoVoidedSampleAsync(
        Microsoft.EntityFrameworkCore.DbContext db, IReadOnlySet<int> scopedSampleIds, CancellationToken ct)
    {
        var sampleIds = new HashSet<int>();
        // primary keys of rows (by type) whose sample still has to be found
        var pending = new Dictionary<Type, HashSet<int>>();
        var done = new Dictionary<Type, HashSet<int>>();
        var groupCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void Add(Type type, object? raw)
        {
            if (raw is not int id || id <= 0) return;
            if (type == typeof(Sample)) { sampleIds.Add(id); return; }
            if (!VoidedSampleBoundTypes.Bound.ContainsKey(type)) return;
            if (done.TryGetValue(type, out var seen) && seen.Contains(id)) return;
            (pending.TryGetValue(type, out var set) ? set : pending[type] = []).Add(id);
        }

        foreach (var entry in db.ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted))
                continue;
            var meta = entry.Metadata;
            var type = meta.ClrType;

            if (meta.IsOwned())
            {
                // An owned value (the weight provenance of a replicate) is a write to its owner.
                var ownership = meta.FindOwnership()!;
                var ownerType = ownership.PrincipalEntityType.ClrType;
                var property = ownership.Properties[0].Name;
                Add(ownerType, entry.Property(property).CurrentValue);
                if (entry.State == EntityState.Modified) Add(ownerType, entry.Property(property).OriginalValue);
            }
            else if (VoidedSampleBoundTypes.Bound.TryGetValue(type, out var route))
            {
                if (route.Allowed is { } allowed && allowed.Contains(entry.State)) continue;
                if (type == typeof(Sample))
                {
                    Add(typeof(Sample), entry.Property(nameof(Sample.Id)).CurrentValue);
                    continue;
                }

                foreach (var via in route.Via)
                {
                    if (PrincipalOf(db, type, via) is not { } principal) continue;
                    if (entry.State != EntityState.Deleted) Add(principal, entry.Property(via).CurrentValue);
                    if (entry.State != EntityState.Added) Add(principal, entry.Property(via).OriginalValue);
                }
            }
            else if (VoidedSampleBoundTypes.ByEntityName.TryGetValue(type, out var read) && entry.State == EntityState.Added)
            {
                var (name, id) = read(entry.Entity);
                var boundType = VoidedSampleBoundTypes.Bound.Keys.FirstOrDefault(t => t.Name == name);
                if (boundType is not null) Add(boundType, id);
            }
            else if (VoidedSampleBoundTypes.ByGroupCode.Contains(type))
            {
                var code = (string?)entry.Property(nameof(OosInvestigationDocument.OosGroupCode)).CurrentValue;
                if (!string.IsNullOrEmpty(code)) groupCodes.Add(code);
            }
        }

        // Follow the keys: each type is read once per round, one query per key that leads on.
        while (pending.Count > 0)
        {
            var (type, keys) = pending.First();
            pending.Remove(type);
            var seen = done.TryGetValue(type, out var s) ? s : done[type] = [];
            keys.ExceptWith(seen);
            if (keys.Count == 0) continue;
            seen.UnionWith(keys);
            foreach (var via in VoidedSampleBoundTypes.Bound[type].Via)
            {
                if (PrincipalOf(db, type, via) is not { } principal) continue;
                foreach (var value in await FetchAsync(db, type, via, keys, ct))
                    Add(principal, value);
            }
        }

        sampleIds.ExceptWith(scopedSampleIds);
        if (sampleIds.Count > 0)
        {
            await LockSharedAsync(db, sampleIds, ct);
            // A later statement than the locks: a void that committed before the lock was granted is seen here.
            var voided = await db.Set<Sample>().IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(x => sampleIds.Contains(x.Id) && x.Status == SampleStatus.Voided, ct);
            if (voided) throw Refused();
        }

        if (groupCodes.Count > 0)
        {
            await LockGroupSamplesAsync(db, groupCodes, scopedSampleIds, ct);
            if (await GroupIsVoidedAsync(db, groupCodes, scopedSampleIds, ct)) throw Refused();
        }
    }

    private static BusinessRuleException Refused() =>
        new(MessageCodes.SampleClosedForChanges, "This sample is closed and cannot be changed.");

    private static bool CanLock(Microsoft.EntityFrameworkCore.DbContext db) =>
        db.Database.IsNpgsql() && db.Database.CurrentTransaction is not null;

    // Shared advisory locks for all samples in one statement, taken without waiting. A failed try means a void holds
    // the exclusive lock of one of them.
    private static async Task LockSharedAsync(Microsoft.EntityFrameworkCore.DbContext db, IEnumerable<int> ids, CancellationToken ct)
    {
        if (!CanLock(db)) return;
        var ordered = ids.Order().ToArray();
        var refusedCount = await db.Database.SqlQuery<int>(
            $"SELECT count(*)::int AS \"Value\" FROM unnest({ordered}) AS u(x) WHERE NOT pg_try_advisory_xact_lock_shared({AdvisoryLockKeys.SampleVoidClass}, u.x)")
            .SingleAsync(ct);
        if (refusedCount > 0)
            throw new CodedConflictException(MessageCodes.SampleBeingVoided, "This sample is being voided. Reload it and try again.");
    }

    // The samples a controlled document's group code names: the investigation's own sample for an investigation
    // number, the retest samples for a legacy group code.
    private static async Task<(HashSet<int> Investigation, HashSet<int> Legacy)> GroupSamplesAsync(
        Microsoft.EntityFrameworkCore.DbContext db, string code, CancellationToken ct)
    {
        var fromInvestigations = await db.Set<OosInvestigation>().AsNoTracking()
            .Where(i => i.Number == code).Select(i => i.SampleId).ToListAsync(ct);
        var legacy = fromInvestigations.Count > 0
            ? []
            : (await db.Set<Sample>().IgnoreQueryFilters().AsNoTracking().Where(x => x.OosGroupCode == code).Select(x => x.Id).ToListAsync(ct)).ToHashSet();
        return (fromInvestigations.ToHashSet(), legacy);
    }

    private static async Task LockGroupSamplesAsync(
        Microsoft.EntityFrameworkCore.DbContext db, HashSet<string> codes, IReadOnlySet<int> scopedSampleIds, CancellationToken ct)
    {
        var ids = new HashSet<int>();
        foreach (var code in codes)
        {
            var (investigation, legacy) = await GroupSamplesAsync(db, code, ct);
            ids.UnionWith(investigation);
            ids.UnionWith(legacy);
        }
        ids.ExceptWith(scopedSampleIds);
        if (ids.Count > 0) await LockSharedAsync(db, ids, ct);
    }

    // The foreign key `property` of `type` leads to a sample or to another bound type (the one-property key is
    // preferred when the property is also part of a composite key).
    // Null when the model has no such key: a few keys exist only in the PostgreSQL model (the in-memory test model lacks them).
    private static Type? PrincipalOf(Microsoft.EntityFrameworkCore.DbContext db, Type type, string property) =>
        Principals.GetOrAdd((type, property), key =>
            db.Model.FindEntityType(key.Item1)!.GetForeignKeys()
                .Where(k => k.Properties.Any(p => p.Name == key.Item2))
                .OrderBy(k => k.Properties.Count)
                .FirstOrDefault()?.PrincipalEntityType.ClrType);

    private static readonly MethodInfo FetchMethod =
        typeof(VoidedSampleBackstop).GetMethod(nameof(FetchTypedAsync), BindingFlags.NonPublic | BindingFlags.Static)!;

    private static Task<HashSet<int>> FetchAsync(
        Microsoft.EntityFrameworkCore.DbContext db, Type type, string property, IEnumerable<int> keys, CancellationToken ct) =>
        (Task<HashSet<int>>)FetchMethod.MakeGenericMethod(type).Invoke(null, [db, property, keys.ToList(), ct])!;

    // The values of `property` on the rows with the given primary keys.
    private static async Task<HashSet<int>> FetchTypedAsync<T>(
        Microsoft.EntityFrameworkCore.DbContext db, string property, List<int> keys, CancellationToken ct) where T : class
    {
        var key = db.Model.FindEntityType(typeof(T))!.FindPrimaryKey()!.Properties.Single().Name;
        var found = await db.Set<T>().IgnoreQueryFilters().AsNoTracking()
            .Where(e => keys.Contains(EF.Property<int>(e, key)))
            .Select(e => EF.Property<int?>(e, property))
            .ToListAsync(ct);
        return found.Where(v => v is > 0).Select(v => v!.Value).ToHashSet();
    }

    // A document of an investigation is read only once that investigation's own sample is voided, however many live
    // retests share its number. A legacy group code (no investigation row) names only retest samples; there the
    // chain is read only when every one of them is voided, because a chain with a live sample still needs its document.
    // One voided group refuses the whole save. A group that contains the sample being voided is left to the void.
    private static async Task<bool> GroupIsVoidedAsync(
        Microsoft.EntityFrameworkCore.DbContext db, HashSet<string> codes, IReadOnlySet<int> scopedSampleIds, CancellationToken ct)
    {
        foreach (var code in codes)
        {
            var (investigation, legacy) = await GroupSamplesAsync(db, code, ct);
            var decisive = investigation.Count > 0 ? investigation : legacy;
            if (decisive.Count == 0 || decisive.Any(scopedSampleIds.Contains)) continue;

            var statuses = await db.Set<Sample>().IgnoreQueryFilters().AsNoTracking()
                .Where(x => decisive.Contains(x.Id)).Select(x => x.Status).ToListAsync(ct);
            if (statuses.Count == 0) continue;
            var voided = investigation.Count > 0
                ? statuses.Any(st => st == SampleStatus.Voided)
                : statuses.All(st => st == SampleStatus.Voided);
            if (voided) return true;
        }
        return false;
    }
}
