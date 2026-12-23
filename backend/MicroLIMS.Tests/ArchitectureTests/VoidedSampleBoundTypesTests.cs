using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

// G88: a voided sample is read only, enforced in one place (VoidedSampleBackstop) from the map in
// VoidedSampleBoundTypes. A new entity that reaches a sample must be bound there or exempt with a reason; this test
// fails for one that is neither.
public class VoidedSampleBoundTypesTests
{
    private static IModel BuildModel()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>().UseNpgsql("Host=unused").Options);
        return db.Model;
    }

    private static bool Listed(Type type) =>
        VoidedSampleBoundTypes.Bound.ContainsKey(type) || VoidedSampleBoundTypes.Exempt.ContainsKey(type) ||
        VoidedSampleBoundTypes.ByEntityName.ContainsKey(type) || VoidedSampleBoundTypes.ByGroupCode.Contains(type);

    [Fact]
    public void Every_entity_that_reaches_a_sample_is_bound_or_exempt()
    {
        var model = BuildModel();
        var sample = model.FindEntityType(typeof(Sample))!;
        var unlisted = new List<string>();
        foreach (var entity in model.GetEntityTypes().Where(e => !e.IsOwned() && e != sample))
        {
            if (Listed(entity.ClrType)) continue;
            if (ReachesSample(entity, sample) || HasLooseSampleReference(entity))
                unlisted.Add(entity.ClrType.Name);
        }

        Assert.True(unlisted.Count == 0,
            "Bind these to their sample in VoidedSampleBoundTypes.Bound, or exempt them with a reason: " + string.Join(", ", unlisted.Order()));
    }

    // A column named SampleId / TestOrderId without a foreign key, or an (EntityType, EntityId) pair, also reaches a sample.
    private static bool HasLooseSampleReference(IEntityType entity)
    {
        var names = entity.GetProperties().Select(p => p.Name).ToHashSet();
        return names.Any(n => n.EndsWith("SampleId") || n.EndsWith("TestOrderId") || n == "OosGroupCode")
            || (names.Contains("EntityType") && names.Contains("EntityId"))
            || (names.Contains("TargetId") && (names.Contains("TargetEntity") || names.Contains("TargetType")));
    }

    private static bool ReachesSample(IEntityType start, IEntityType sample)
    {
        var seen = new HashSet<IEntityType> { start };
        var queue = new Queue<IEntityType>([start]);
        while (queue.Count > 0)
            foreach (var key in queue.Dequeue().GetForeignKeys())
            {
                if (key.PrincipalEntityType == sample) return true;
                if (seen.Add(key.PrincipalEntityType)) queue.Enqueue(key.PrincipalEntityType);
            }
        return false;
    }

    private static IForeignKey ForeignKeyOf(IEntityType entity, string property) =>
        entity.GetForeignKeys().Where(k => k.Properties.Any(p => p.Name == property)).OrderBy(k => k.Properties.Count).First();

    [Fact]
    public void Every_route_is_a_foreign_key_that_leads_to_the_sample_or_to_another_bound_type()
    {
        var model = BuildModel();
        var sample = model.FindEntityType(typeof(Sample))!;
        foreach (var (type, route) in VoidedSampleBoundTypes.Bound)
        {
            var entity = model.FindEntityType(type)!;
            if (type == typeof(Sample))
            {
                Assert.Equal(["Id"], route.Via);
                continue;
            }

            Assert.NotEmpty(route.Via);
            foreach (var via in route.Via)
            {
                Assert.True(entity.FindProperty(via) is not null, $"{type.Name}: {via} is not a property");
                Assert.True(entity.GetForeignKeys().Any(k => k.Properties.Any(p => p.Name == via)), $"{type.Name}.{via} is not a foreign key");
                var principal = ForeignKeyOf(entity, via).PrincipalEntityType;
                Assert.True(principal == sample || VoidedSampleBoundTypes.Bound.ContainsKey(principal.ClrType),
                    $"{type.Name}.{via} leads to {principal.ClrType.Name}, which is neither Sample nor bound");
            }
        }
    }

    // The fault the review found: a type bound by one key lets a row through that leaves that key empty. EVERY foreign
    // key of a bound type from which a sample can be reached is a route or is listed as ignored with a reason.
    [Fact]
    public void Every_foreign_key_of_a_bound_type_that_leads_to_a_sample_is_a_route_or_ignored_with_a_reason()
    {
        var model = BuildModel();
        var sample = model.FindEntityType(typeof(Sample))!;
        var missing = new List<string>();
        foreach (var (type, route) in VoidedSampleBoundTypes.Bound)
        {
            var entity = model.FindEntityType(type)!;
            var primaryKey = entity.FindPrimaryKey()!.Properties.Select(p => p.Name).ToHashSet();
            var inForeignKeys = new HashSet<string>();
            foreach (var key in entity.GetForeignKeys())
                foreach (var property in key.Properties)
                {
                    inForeignKeys.Add(property.Name);
                    if (primaryKey.Contains(property.Name)) continue;
                    if (key.PrincipalEntityType != sample && !ReachesSample(key.PrincipalEntityType, sample)) continue;
                    Account(type, property.Name, route, missing);
                }

            // a column that names a sample or a test without being a foreign key
            foreach (var property in entity.GetProperties().Where(p => !inForeignKeys.Contains(p.Name) && !primaryKey.Contains(p.Name)))
                if (property.Name.EndsWith("SampleId") || property.Name.EndsWith("TestOrderId") || property.Name == "OosGroupCode")
                    Account(type, property.Name, route, missing);
        }

        Assert.True(missing.Count == 0,
            "Add these to the route of the type, or to VoidedSampleBoundTypes.Ignored with a reason: " + string.Join(", ", missing.Order()));

        foreach (var ((type, property), reason) in VoidedSampleBoundTypes.Ignored)
        {
            Assert.True(VoidedSampleBoundTypes.Bound.ContainsKey(type), $"Ignored {type.Name}.{property}: the type is not bound");
            Assert.False(string.IsNullOrWhiteSpace(reason), $"Ignored {type.Name}.{property} needs a reason");
            Assert.False(VoidedSampleBoundTypes.Bound[type].Via.Contains(property), $"{type.Name}.{property} is both a route and ignored");
        }
    }

    private static void Account(Type type, string property, SampleRoute route, List<string> missing)
    {
        if (route.Via.Contains(property) || VoidedSampleBoundTypes.Ignored.ContainsKey((type, property))) return;
        missing.Add($"{type.Name}.{property}");
    }

    // An owned value is written with its owner; the owner must be bound or the save would miss a change that touches only the owned value.
    [Fact]
    public void Every_owned_type_of_a_sample_bound_owner_has_a_bound_owner()
    {
        var model = BuildModel();
        var sample = model.FindEntityType(typeof(Sample))!;
        foreach (var owned in model.GetEntityTypes().Where(e => e.IsOwned()))
        {
            var owner = owned.FindOwnership()!.PrincipalEntityType;
            if (owner != sample && !ReachesSample(owner, sample)) continue;
            Assert.True(Listed(owner.ClrType), $"{owned.ClrType.Name} is owned by {owner.ClrType.Name}, which reaches a sample but is not bound or exempt");
        }
    }

    [Fact]
    public void Bound_and_exempt_types_do_not_overlap_and_bound_types_are_audited()
    {
        foreach (var type in VoidedSampleBoundTypes.Exempt.Keys)
        {
            Assert.False(VoidedSampleBoundTypes.Bound.ContainsKey(type), $"{type.Name} is both bound and exempt");
            Assert.False(string.IsNullOrWhiteSpace(VoidedSampleBoundTypes.Exempt[type]), $"{type.Name} needs a reason");
        }

        // The save runs the backstop only when the automatic audit has something to write, so a bound type must not be
        // one the audit capture skips.
        var skipped = VoidedSampleBoundTypes.Bound.Keys
            .Concat(VoidedSampleBoundTypes.ByEntityName.Keys).Concat(VoidedSampleBoundTypes.ByGroupCode)
            .Where(t => MicroLimsDbContext.AuditCaptureExcludedTypes.Any(x => x.IsAssignableFrom(t)))
            .Select(t => t.Name).ToList();
        Assert.Empty(skipped);
    }
}
