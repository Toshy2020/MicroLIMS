using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 round 6, 5a: biochemical entry locks the test order and then the source plate. An isolate path that locked the
// plate first and then touched the order would wait on the other in a circle (PostgreSQL 40P01). Every path must take
// the order lock first. Each test plays the biochemical entry by hand on its own connection: it holds the order, an
// isolate path starts and waits, and then the "entry" asks for the plate. In the wrong order that is a deadlock.
[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-002")]
public sealed class IdentificationLockOrderPostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    private Task RunOverlapAsync(Scenario s, Func<MicroLimsDbContext, Task> isolatePath) =>
        RunOverlapAsync(s, isolatePath,
            "SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR UPDATE", s.Order,
            "SELECT \"Id\" FROM \"WorkflowStepResults\" WHERE \"Id\" = @id FOR NO KEY UPDATE", s.Plating);

    private async Task RunOverlapAsync(Scenario s, Func<MicroLimsDbContext, Task> isolatePath,
        string firstLock, int firstId, string secondLock, int secondId)
    {
        await using var holder = new NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var lockOrder = new NpgsqlCommand(firstLock, holder, tx))
        {
            lockOrder.Parameters.AddWithValue("id", firstId);
            await lockOrder.ExecuteScalarAsync();
        }

        await using var act = _setup.Act(s.Actor);
        await act.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)act.Database.GetDbConnection()).ProcessID;
        var path = Task.Run(() => isolatePath(act));

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (true)
        {
            await using var probe = fixture.CreateDbContext();
            var waiting = await probe.Database.SqlQuery<long>(
                $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync();
            if (waiting > 0) break;
            Assert.False(path.IsCompleted, "The isolate path finished without waiting for the first lock.");
            Assert.True(DateTime.UtcNow < deadline, "The isolate path never waited on a lock.");
            await Task.Delay(20);
        }

        // The holder (biochemical entry, or an approval) now asks for its second row. It must get it at once: the waiting path holds nothing the
        // entry needs. Out of order, this is where PostgreSQL reports a deadlock.
        await using (var lockPlate = new NpgsqlCommand(secondLock, holder, tx))
        {
            lockPlate.Parameters.AddWithValue("id", secondId);
            await lockPlate.ExecuteScalarAsync();
        }
        await tx.CommitAsync();
        await path.WaitAsync(TimeSpan.FromSeconds(60));
    }

    [PostgresFact]
    public async Task Creating_an_isolate_from_a_plate_waits_for_the_order_before_it_takes_the_plate()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await RunOverlapAsync(s, db => Isolates(db).CreateAsync(new(s.Plating, null, "Medium", "P1", "Colony"), s.Actor));

        await using var assert = fixture.CreateDbContext();
        var stored = await assert.Set<Isolate>().AsNoTracking().SingleAsync(i => i.TestOrderId == s.Order);
        Assert.Equal(s.Plating, stored.WorkflowStepResultId);
        Assert.Equal(s.Actor, stored.PickedByUserId);
    }

    [PostgresFact]
    public async Task Voiding_an_isolate_waits_for_the_order_before_it_takes_the_plate()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var isolate = await _setup.CreateAsync(s, plating: true);
        await RunOverlapAsync(s, db => Isolates(db).VoidAsync(isolate.Id, "Picked from the wrong colony", isolate.Version, s.Actor));

        await using var assert = fixture.CreateDbContext();
        var stored = await assert.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.NotNull(stored.VoidedAtUtc);
        Assert.Equal(s.Actor, stored.VoidedByUserId);
    }

    [PostgresFact]
    public async Task Taking_a_sub_culture_waits_for_the_order_before_it_takes_the_plate()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var parent = await _setup.CreateAsync(s, plating: true);
        await RunOverlapAsync(s, db => Isolates(db).SubCultureAsync(parent.Id, new("Medium 2", "P2", "Sub colony"), s.Actor));

        await using var assert = fixture.CreateDbContext();
        var child = await assert.Set<Isolate>().AsNoTracking().SingleAsync(i => i.ParentIsolateId == parent.Id);
        Assert.Equal(s.Plating, child.WorkflowStepResultId);
    }

    // The approval decision locks the sample and then writes its orders. Replacing a final identity needs the same
    // sample lock, so it must take it before the order, never after.
    [PostgresFact]
    public async Task Replacing_a_final_identity_waits_for_the_sample_before_it_takes_the_order()
    {
        var s = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var isolate = await _setup.CreateAsync(s);
        var name = $"Generated {Guid.NewGuid():N}";
        await using (var config = _setup.Act(head))
        {
            await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name, null, "Recorded genus"), head);
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 75), head);
        }
        var first = await RecordKitAsync(s, isolate.Id, name);
        var second = await RecordKitAsync(s, isolate.Id, name);
        await using (var act = _setup.Act(s.Actor))
            await _setup.Acceptance(act).AcceptAsync(first.Id, isolate.Version, s.Actor);

        int sampleId;
        uint version;
        await using (var read = fixture.CreateDbContext())
        {
            sampleId = await read.TestOrders.AsNoTracking().Where(o => o.Id == s.Order).Select(o => o.SampleId).SingleAsync();
            version = await read.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id).Select(i => i.Version).SingleAsync();
        }

        AttemptDto chosen;
        await using (var act = _setup.Act(s.Actor))
            chosen = await _setup.Acceptance(act).ChooseAsync(second.Id, version,
                new(IdentificationChoice.Accept, "Proposed as the new identity", null), s.Actor);

        await RunOverlapAsync(s, db => _setup.Acceptance(db).ConfirmAsync(chosen.Id, version,
                new(true, IdentificationPostgresSetup.Password, "Newer evidence", chosen.Version, null), head),
            "SELECT 1 FROM \"Samples\" WHERE \"Id\" = @id FOR UPDATE", sampleId,
            "SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR NO KEY UPDATE", s.Order);

        await using var assert = fixture.CreateDbContext();
        Assert.Equal(second.Id, await assert.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
            .Select(i => i.FinalAttemptId).SingleAsync());
    }

    // The last biochemical entry, session completion and reset hold the order and then write the sample. A first
    // identity replaces nothing, so it must not hold the sample while it waits for the order.
    [PostgresFact]
    public async Task Accepting_a_first_identity_does_not_take_the_sample_while_it_waits_for_the_order()
    {
        var s = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var isolate = await _setup.CreateAsync(s);
        var name = $"Generated {Guid.NewGuid():N}";
        await using (var config = _setup.Act(head))
        {
            await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name, null, "Recorded genus"), head);
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 75), head);
        }
        var first = await RecordKitAsync(s, isolate.Id, name);
        int sampleId;
        await using (var read = fixture.CreateDbContext())
            sampleId = await read.TestOrders.AsNoTracking().Where(o => o.Id == s.Order).Select(o => o.SampleId).SingleAsync();

        await RunOverlapAsync(s, db => _setup.Acceptance(db).AcceptAsync(first.Id, isolate.Version, s.Actor),
            "SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR UPDATE", s.Order,
            "SELECT 1 FROM \"Samples\" WHERE \"Id\" = @id FOR NO KEY UPDATE", sampleId);

        await using var assert = fixture.CreateDbContext();
        Assert.Equal(first.Id, await assert.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
            .Select(i => i.FinalAttemptId).SingleAsync());
    }

    private async Task<AttemptDto> RecordKitAsync(Scenario s, int isolateId, string name)
    {
        await using var act = _setup.Act(s.Actor);
        return await Attempts(act).RecordKitAsync(isolateId, new("Kit", "Lot", "Profile", name, 90, null), s.Actor);
    }
}
