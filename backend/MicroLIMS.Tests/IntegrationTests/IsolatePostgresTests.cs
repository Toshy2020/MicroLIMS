using System.Text.Json;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-002")]
public sealed class IsolatePostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Plating_room_water_and_machine_sources_keep_provenance_and_audit()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var sources = new (int? Step, int? Location)[] { (s.Plating, null), (null, s.Room), (null, s.Water), (null, s.Machine) };
        foreach (var (step, location) in sources)
        {
            IsolateDto created;
            await using (var act = _setup.Act(s.Actor))
                created = await Isolates(act).CreateAsync(new(step, location, "Medium label", "P2", "Description"), s.Actor);

            await using var check = fixture.CreateDbContext();
            var stored = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == created.Id);
            Assert.Equal((s.Order, step, location), (stored.TestOrderId, stored.WorkflowStepResultId, stored.SampleLocationId));
            Assert.Equal(("Medium label", "P2", "Description"), (stored.Medium, stored.PlateRef, stored.ColonyDescription));
            Assert.Equal((s.Actor, Now.UtcDateTime), (stored.PickedByUserId, stored.PickedAtUtc));
            Assert.Equal(created.Version, stored.Version);
            Assert.Null(stored.VoidedAtUtc);
            var audit = await AuditAsync(check, nameof(Isolate), stored.Id, s.Actor, "Create");
            using var values = JsonDocument.Parse(audit.NewValue!);
            Assert.Equal(stored.Number, values.RootElement.GetProperty("Number").GetString());
            Assert.Equal(s.Order, values.RootElement.GetProperty("TestOrderId").GetInt32());
            var order = await check.TestOrders.AsNoTracking().SingleAsync(o => o.Id == s.Order);
            Assert.Equal(Now.UtcDateTime, order.SopCapturedAtUtc);
        }
    }

    [PostgresFact]
    public async Task Confirmatory_source_is_refused_until_the_same_plate_is_read()
    {
        var s = await _setup.SeedAsync(confirmatory: true);
        const string plateName = "Plate A";
        await using (var check = fixture.CreateDbContext())
        {
            var setup = await check.WorkflowStepResults.AsNoTracking().Include(r => r.ConfirmatoryObservations)
                .Include(r => r.Selections).SingleAsync(r => r.Id == s.Plating);
            Assert.Null(setup.ConfirmatoryResult);
            Assert.Empty(setup.ConfirmatoryObservations);
            Assert.Equal(s.ConfirmatoryMaterial, Assert.Single(setup.Selections).MaterialId);
            await AuditAsync(check, nameof(WorkflowStepResult), setup.Id, s.Actor, "Create");
        }
        await AssertSourceRefusedAsync(s, s.Plating);

        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitConfirmatoryObservationsAsync(s.Order, plateName,
                [new(s.ConfirmatoryMaterial, GrowthObservation.GrowthConforming)], s.Actor);
        var isolate = await _setup.CreateAsync(s, plating: true);

        await using var read = fixture.CreateDbContext();
        var result = await read.WorkflowStepResults.AsNoTracking().Include(r => r.ConfirmatoryObservations)
            .SingleAsync(r => r.TestOrderId == s.Order);
        Assert.Equal(s.Plating, result.Id);
        Assert.Equal(ConfirmatoryResult.AllConforming, result.ConfirmatoryResult);
        var observation = Assert.Single(result.ConfirmatoryObservations);
        Assert.Equal((s.ConfirmatoryMaterial, GrowthObservation.GrowthConforming, s.Actor, Now.UtcDateTime),
            (observation.MaterialId, observation.Observation, observation.RecordedByUserId, observation.RecordedAtUtc));
        await AuditAsync(read, nameof(WorkflowStepResult), result.Id, s.Actor, "Update");
        await AuditAsync(read, nameof(ConfirmatoryPlateObservation), observation.Id, s.Actor, "Create");
        var stored = await read.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(s.Plating, stored.WorkflowStepResultId);
        await AuditAsync(read, nameof(Isolate), stored.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Duplicate_plate_names_resolve_to_the_recorded_step_number()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await using (var arrange = _setup.Act(s.Actor))
        {
            var plate = await arrange.TestWorkflowSteps.SingleAsync(step => step.Id == s.PlateStep);
            var laterPlate = await arrange.TestWorkflowSteps.SingleAsync(step =>
                step.TestDefinitionId == plate.TestDefinitionId && step.StepOrder == 6);
            laterPlate.StepName = plate.StepName;
            laterPlate.StepType = plate.StepType;
            await arrange.SaveChangesAsync();
        }

        var isolate = await _setup.CreateAsync(s, plating: true);
        await using var read = fixture.CreateDbContext();
        var stored = await read.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(s.Plating, stored.WorkflowStepResultId);
        await AuditAsync(read, nameof(Isolate), stored.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Renamed_or_retyped_plate_configuration_refuses_the_historical_source()
    {
        await PostgresCases.RunAsync(new[] { true, false }, async rename =>
        {
            var s = await _setup.SeedAsync(submitPlating: true);
            await using (var arrange = _setup.Act(s.Actor))
            {
                var plate = await arrange.TestWorkflowSteps.SingleAsync(step => step.Id == s.PlateStep);
                if (rename)
                {
                    var laterPlate = await arrange.TestWorkflowSteps.SingleAsync(step =>
                        step.TestDefinitionId == plate.TestDefinitionId && step.StepOrder == 4);
                    laterPlate.StepName = plate.StepName;
                    laterPlate.StepType = plate.StepType;
                    plate.StepName = "Renamed plate";
                }
                else
                {
                    plate.StepType = StepType.ConfirmatoryPlating;
                }
                await arrange.SaveChangesAsync();
            }

            await AssertSourceRefusedAsync(s, s.Plating);
        });
    }

    [PostgresFact]
    public async Task Submitted_biochemical_result_is_refused_as_an_isolate_source()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await _setup.CreateAsync(s, plating: true);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "Observed", null, false, s.Actor);

        await using var check = fixture.CreateDbContext();
        var result = await check.WorkflowStepResults.AsNoTracking()
            .SingleAsync(r => r.TestOrderId == s.Order && r.StepType == StepType.BiochemicalTest);
        Assert.Equal("Observed", result.BiochemicalResultText);
        await AuditAsync(check, nameof(WorkflowStepResult), result.Id, s.Actor, "Create");
        await AssertSourceRefusedAsync(s, result.Id);
    }

    [PostgresFact]
    public async Task Defensive_malformed_plate_row_without_its_selective_reading_is_refused()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await using (var arrange = _setup.Act(s.Actor))
        {
            var row = await arrange.WorkflowStepResults.SingleAsync(r => r.Id == s.Plating);
            row.SelectivePlatingObservation = null;
            await arrange.SaveChangesAsync();
        }
        await AssertSourceRefusedAsync(s, s.Plating);
    }

    [PostgresFact]
    public async Task Defensive_plate_named_row_with_a_non_plating_recorded_type_is_refused()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await using (var arrange = _setup.Act(s.Actor))
        {
            var row = await arrange.WorkflowStepResults.SingleAsync(r => r.Id == s.Plating);
            row.StepType = StepType.BiochemicalTest;
            await arrange.SaveChangesAsync();
        }
        await AssertSourceRefusedAsync(s, s.Plating);
    }

    [PostgresFact]
    public async Task Read_plate_without_a_biochemical_step_in_its_segment_is_refused()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        await using (var arrange = _setup.Act(s.Actor))
        {
            var plate = await arrange.TestWorkflowSteps.AsNoTracking().SingleAsync(step => step.Id == s.PlateStep);
            var segment = await arrange.TestWorkflowSteps
                .Where(step => step.TestDefinitionId == plate.TestDefinitionId && (step.StepOrder == 2 || step.StepOrder == 3))
                .ToListAsync();
            arrange.TestWorkflowSteps.RemoveRange(segment);
            await arrange.SaveChangesAsync();
        }
        await AssertSourceRefusedAsync(s, s.Plating);
    }

    private async Task AssertSourceRefusedAsync(Scenario s, int source)
    {
        var before = await _setup.CountWritesAsync(s);
        await using (var act = _setup.Act(s.Actor))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Isolates(act).CreateAsync(new(source, null, null, null, "Colony"), s.Actor));
            Assert.Equal(MessageCodes.IdentificationIneligibleSource, refused.Code);
        }
        Assert.Equal(before, await _setup.CountWritesAsync(s));
    }

    [PostgresFact]
    public async Task Missing_result_wrong_section_missing_permission_and_competency_are_refused()
    {
        var s = await _setup.SeedAsync();
        var gated = await _setup.SeedAsync(gate: true);
        var before = await _setup.CountWritesAsync(s);
        await using (var act = _setup.Act(s.Actor))
        {
            var service = Isolates(act);
            var unread = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.CreateAsync(new(null, s.Unentered, null, null, "Colony"), s.Actor));
            Assert.Equal(MessageCodes.IdentificationIneligibleSource, unread.Code);

            var scope = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.CreateAsync(new(null, s.Room, null, null, "Colony"), s.OutsideActor));
            Assert.Equal(MessageCodes.IdentificationSectionAccessDenied, scope.Code);
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.CreateAsync(new(null, s.Room, null, null, "Colony"), fixture.SeededUserId));
            Assert.Equal(MessageCodes.IdentificationAccessDenied, denied.Code);
        }
        await using (var act = _setup.Act(gated.Actor))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Isolates(act).CreateAsync(new(null, gated.Room, null, null, "Colony"), gated.Actor));
            Assert.Equal(MessageCodes.CompetencyNotQualified, refused.Code);
        }

        Assert.Equal(before, await _setup.CountWritesAsync(s));
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.Set<Isolate>().AsNoTracking().AnyAsync(i => i.TestOrderId == s.Order || i.TestOrderId == gated.Order));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Isolate)
            && (a.UserId == s.Actor || a.UserId == gated.Actor)));
    }

    [PostgresFact]
    public Task Subculture_refuses_missing_permission() =>
        AssertWriteDeniedAsync((service, isolate, actor) => service.SubCultureAsync(isolate.Id, new(null, null, "Colony"), actor),
            s => fixture.SeededUserId, MessageCodes.IdentificationAccessDenied);

    [PostgresFact]
    public Task Subculture_refuses_outside_section() =>
        AssertWriteDeniedAsync((service, isolate, actor) => service.SubCultureAsync(isolate.Id, new(null, null, "Colony"), actor),
            s => s.OutsideActor, MessageCodes.IdentificationSectionAccessDenied);

    [PostgresFact]
    public Task Subculture_refuses_missing_competency() =>
        AssertWriteDeniedAsync((service, isolate, actor) => service.SubCultureAsync(isolate.Id, new(null, null, "Colony"), actor),
            s => s.Actor, MessageCodes.CompetencyNotQualified, gate: true);

    [PostgresFact]
    public Task Void_refuses_missing_permission() =>
        AssertWriteDeniedAsync((service, isolate, actor) => service.VoidAsync(isolate.Id, "Void reason", isolate.Version, actor),
            s => fixture.SeededUserId, MessageCodes.IdentificationAccessDenied);

    [PostgresFact]
    public Task Void_refuses_outside_section() =>
        AssertWriteDeniedAsync((service, isolate, actor) => service.VoidAsync(isolate.Id, "Void reason", isolate.Version, actor),
            s => s.OutsideActor, MessageCodes.IdentificationSectionAccessDenied);

    private async Task AssertWriteDeniedAsync(Func<IsolateService, Isolate, int, Task> write,
        Func<Scenario, int> actor, string code, bool gate = false)
    {
        var s = await _setup.SeedAsync();
        var id = (await _setup.CreateAsync(s)).Id;
        if (gate)
            await _setup.EnableGateAsync(s);
        Isolate parent;
        await using (var read = fixture.CreateDbContext())
            parent = await read.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == id);

        var before = await _setup.CountWritesAsync(s);
        var user = actor(s);
        await using (var act = _setup.Act(user))
        {
            Task Action() => write(Isolates(act), parent, user);
            string? actual;
            if (gate)
                actual = (await Assert.ThrowsAsync<BusinessRuleException>(Action)).Code;
            else
                actual = (await Assert.ThrowsAsync<CodedAccessDeniedException>(Action)).Code;
            Assert.Equal(code, actual);
        }
        Assert.Equal(before, await _setup.CountWritesAsync(s));
    }

    [PostgresFact]
    public async Task All_isolate_reads_refuse_an_outside_section_actor()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        await using var act = _setup.Act(s.OutsideActor);
        var query = new IdentificationQueries(act, new UserSectionScopeService(act));
        foreach (var read in new Func<Task>[]
        {
            () => query.ListForOrderAsync(s.Order, s.OutsideActor, 1, 10),
            () => query.ListForLocationAsync(s.Room, s.OutsideActor, 1, 10),
            () => query.GetAsync(isolate.Id, s.OutsideActor, 1, 10)
        })
        {
            var refused = await Assert.ThrowsAsync<CodedAccessDeniedException>(read);
            Assert.Equal(MessageCodes.IdentificationSectionAccessDenied, refused.Code);
        }
    }

    [PostgresFact]
    public async Task First_isolate_captures_the_effective_SOP_revision()
    {
        var s = await _setup.SeedAsync();
        var revision = await _setup.AddEffectiveSopAsync(s);
        await _setup.AssertUncapturedAsync(s.Order);

        var isolate = await _setup.CreateAsync(s);

        await _setup.AssertCapturedAsync(s, revision);
        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(s.Room, stored.SampleLocationId);
        await AuditAsync(check, nameof(Isolate), stored.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Exactly_one_source_and_derived_test_order_are_enforced_in_database()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        FormattableString Insert(int order, int? step, int? location) => $"""
            INSERT INTO "Isolates" ("Number", "TestOrderId", "WorkflowStepResultId", "SampleLocationId",
                "ColonyDescription", "PickedByUserId", "PickedAtUtc")
            VALUES ({Guid.NewGuid().ToString()}, {order}, {step}, {location}, {"Colony"}, {s.Actor}, {Now.UtcDateTime})
            """;
        await _setup.AssertSqlRefusedAsync(Insert(s.Order, null, null), "Isolates", PostgresErrorCodes.CheckViolation, "CK_Isolates_ExactlyOneSource");
        await _setup.AssertSqlRefusedAsync(Insert(s.Order, s.Plating, s.Room), "Isolates", PostgresErrorCodes.CheckViolation, "CK_Isolates_ExactlyOneSource");
        await _setup.AssertSqlRefusedAsync(Insert(s.OtherOrder, null, s.Room), "Isolates", PostgresErrorCodes.ForeignKeyViolation);
        await _setup.AssertSqlRefusedAsync(Insert(s.OtherOrder, s.Plating, null), "Isolates", PostgresErrorCodes.ForeignKeyViolation);
    }

    [PostgresFact]
    public async Task Isolate_number_unique_under_concurrency()
    {
        var s = await _setup.SeedAsync();
        var creates = await Task.WhenAll(_setup.CreateAsync(s), _setup.CreateAsync(s));
        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<Isolate>().AsNoTracking().Where(i => i.TestOrderId == s.Order).ToListAsync();
        Assert.Equal(2, stored.Count);
        Assert.All(creates, isolate => Assert.True(isolate.Id > 0));
        Assert.Equal(creates.Select(i => i.Id).Order(), stored.Select(i => i.Id).Order());
        Assert.Equal(2, stored.Select(i => i.Number).Distinct().Count());
        Assert.All(stored, i => Assert.Matches("^ISO-2034-[0-9]{5}$", i.Number));
        foreach (var isolate in creates)
            await AuditAsync(check, nameof(Isolate), isolate.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Subculture_and_void_preserve_history_and_reject_stale_or_repeat_mutations()
    {
        var s = await _setup.SeedAsync();
        var parent = await _setup.CreateAsync(s);
        IsolateDto child;
        await using (var act = _setup.Act(s.Actor))
        {
            var service = Isolates(act);
            child = await service.SubCultureAsync(parent.Id, new("Second medium", "P3", "Second colony"), s.Actor);
            var stale = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
                service.VoidAsync(parent.Id, "Incorrect pick", parent.Version + 1, s.Actor));
            Assert.Equal(MessageCodes.IdentificationVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(stale).Code);
            var noReason = await Assert.ThrowsAsync<BusinessRuleException>(() => service.VoidAsync(parent.Id, " ", parent.Version, s.Actor));
            Assert.Equal(MessageCodes.IdentificationVoidReasonRequired, noReason.Code);
        }

        IsolateDto voided;
        await using (var act = _setup.Act(s.Actor))
            voided = await Isolates(act).VoidAsync(parent.Id, "Incorrect pick", parent.Version, s.Actor);

        await using (var act = _setup.Act(s.Actor))
        {
            var service = Isolates(act);
            var twice = await Assert.ThrowsAsync<BusinessRuleException>(() => service.VoidAsync(parent.Id, "Again", voided.Version, s.Actor));
            Assert.Equal(MessageCodes.IdentificationIsolateVoided, twice.Code);
            await Assert.ThrowsAsync<BusinessRuleException>(() => service.SubCultureAsync(parent.Id, new(null, null, "Another colony"), s.Actor));
            await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Attempts(act).RecordKitAsync(parent.Id, new("kit", "lot", "profile", "reported", null, null), s.Actor));
        }

        await using var check = fixture.CreateDbContext();
        var storedParent = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == parent.Id);
        var storedChild = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == child.Id);
        Assert.Equal((parent.Id, parent.TestOrderId, parent.SampleLocationId), (storedChild.ParentIsolateId, storedChild.TestOrderId, storedChild.SampleLocationId));
        Assert.Equal(("Second medium", "P3", "Second colony"), (storedChild.Medium, storedChild.PlateRef, storedChild.ColonyDescription));
        Assert.Equal((s.Actor, Now.UtcDateTime), (storedChild.PickedByUserId, storedChild.PickedAtUtc));
        Assert.NotEqual(parent.Number, storedChild.Number);
        Assert.Equal((s.Actor, Now.UtcDateTime, "Incorrect pick"), (storedParent.VoidedByUserId, storedParent.VoidedAtUtc, storedParent.VoidReason));
        Assert.NotEqual(parent.Version, storedParent.Version);
        Assert.Equal(2, await check.Set<Isolate>().AsNoTracking().CountAsync(i => i.TestOrderId == s.Order));
        Assert.False(await check.Set<IdentificationAttempt>().AsNoTracking().AnyAsync(a => a.IsolateId == parent.Id));
        var audit = await AuditAsync(check, nameof(Isolate), parent.Id, s.Actor, "Update");
        Assert.Equal("Incorrect pick", audit.Reason);
        using var before = JsonDocument.Parse(audit.PreviousValue!);
        using var after = JsonDocument.Parse(audit.NewValue!);
        Assert.Equal(JsonValueKind.Null, before.RootElement.GetProperty("VoidedAtUtc").ValueKind);
        Assert.Equal("Incorrect pick", after.RootElement.GetProperty("VoidReason").GetString());
        Assert.Contains(storedChild.Number, (await AuditAsync(check, nameof(Isolate), child.Id, s.Actor, "Create")).NewValue);
    }
}
