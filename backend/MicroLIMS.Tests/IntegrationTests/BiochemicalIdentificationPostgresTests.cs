using MicroLIMS.Application.Services.Identification;
using MicroLIMS.API.Controllers;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using System.Text.Json;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Domain.Entities.Identification;
using Npgsql;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-005")]
public sealed class BiochemicalIdentificationPostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Current_biochemical_read_resolves_each_source_segment_and_refuses_outside_section()
    {
        var s = await _setup.SeedAsync(submitPlating: true, separateLocationOrder: true);
        int laterPlateId;
        int firstIncubationId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var first = await arrange.WorkflowStepResults.AsNoTracking().Where(p => p.Id == s.Plating)
                .Select(p => new { p.IncubationId, p.Incubation!.MediaId, p.Incubation.IncubatorEquipmentId })
                .SingleAsync();
            firstIncubationId = first.IncubationId;
            var laterPlate = new WorkflowStepResult
            {
                TestOrderId = s.Order, StepName = "Plate B", StepType = StepType.ConfirmatoryPlating,
                SubmittedByUserId = s.Actor, SubmittedAtUtc = Now.UtcDateTime,
                Incubation = new Incubation
                {
                    TestOrderId = s.Order, StepName = "Plate B", StepNumber = 4, MediaId = first.MediaId,
                    IncubatorEquipmentId = first.IncubatorEquipmentId, StartedAt = Now.UtcDateTime.AddDays(-1),
                    CompletedAt = Now.UtcDateTime
                }
            };
            arrange.WorkflowStepResults.Add(laterPlate);
            await arrange.SaveChangesAsync();
            laterPlateId = laterPlate.Id;
        }

        TestWorkflowController Controller(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db, int actor)
        {
            var engine = Workflow(db);
            var eligibility = TestServiceFactory.IncubatorEligibility(db);
            return new TestWorkflowController(engine, new TestWorkflowQueryService(db, eligibility,
                TestServiceFactory.AppearanceSnapshot(db)), new UserSectionScopeService(db),
                new GroupedTestActionService(db, engine, eligibility), new CurrentStepViewService(db, engine))
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity(
                            [new Claim(ClaimTypes.NameIdentifier, actor.ToString())], "TestAuth"))
                    }
                }
            };
        }

        await using (var read = _setup.Act(s.Actor))
        {
            var ok = Assert.IsType<OkObjectResult>(await Controller(read, s.Actor).GetCurrentStep(s.Order));
            var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
            var data = JsonSerializer.SerializeToElement(envelope.Data);
            Assert.Equal(s.Plating, data.GetProperty("biochemicalSourcePlateResultId").GetInt32());

            var details = await Workflow(read).GetCurrentStepDetailsAsync(s.Order);
            var view = new CurrentStepViewService(read, Workflow(read));
            var laterStep = Assert.Single(details.Definition.Steps, step => step.StepOrder == 5);
            Assert.Null(await view.ResolveBiochemicalSourcePlateAsync(s.Order, details.Definition, laterStep));
        }
        await using (var read = _setup.Act(s.OutsideActor))
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                Controller(read, s.OutsideActor).GetCurrentStep(s.Order));

        var firstIsolate = await _setup.CreateAsync(s, plating: true);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        async Task ConfirmIdentityAsync(IsolateDto isolate, PhenotypicTestType type)
        {
            AttemptDto choice;
            await using (var act = _setup.Act(s.Actor))
            {
                var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id, new(null, [new(type, "Observed", null)]), s.Actor);
                choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                    new(IdentificationChoice.MorphologyOnly, "Reviewed result", null), s.Actor);
            }
            await using var sign = _setup.Act(head);
            await _setup.Acceptance(sign).ConfirmAsync(choice.Id, isolate.Version,
                new(true, Password, null, choice.Version, null), head);
        }

        await ConfirmIdentityAsync(firstIsolate, PhenotypicTestType.Gram);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "Recorded observation", null, false, s.Actor);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 3", "Recorded identity", null, false, s.Actor);

        await using (var read = _setup.Act(s.Actor))
        {
            var ok = Assert.IsType<OkObjectResult>(await Controller(read, s.Actor).GetCurrentStep(s.Order));
            var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
            Assert.Equal(JsonValueKind.Null, JsonSerializer.SerializeToElement(envelope.Data)
                .GetProperty("biochemicalSourcePlateResultId").ValueKind);
        }
        await using (var arrange = fixture.CreateDbContext())
        {
            var plate = await arrange.WorkflowStepResults.Include(p => p.Incubation).ThenInclude(i => i!.Media)
                .SingleAsync(p => p.Id == laterPlateId);
            plate.ConfirmatoryResult = ConfirmatoryResult.Inconclusive;
            plate.ConfirmatoryObservations.Add(new ConfirmatoryPlateObservation
            {
                MaterialId = plate.Incubation?.Media?.MaterialId ?? throw new InvalidOperationException(),
                Observation = GrowthObservation.GrowthConforming, RecordedByUserId = s.Actor, RecordedAtUtc = Now.UtcDateTime
            });
            await arrange.SaveChangesAsync();
        }
        IsolateDto secondIsolate;
        await using (var act = _setup.Act(s.Actor))
            secondIsolate = await Isolates(act).CreateAsync(new(laterPlateId, null, null, null, "Second colony"), s.Actor);
        await using (var read = _setup.Act(s.Actor))
        {
            var ok = Assert.IsType<OkObjectResult>(await Controller(read, s.Actor).GetCurrentStep(s.Order));
            var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
            Assert.Equal(laterPlateId, JsonSerializer.SerializeToElement(envelope.Data)
                .GetProperty("biochemicalSourcePlateResultId").GetInt32());
            var queries = new IdentificationQueries(read, new UserSectionScopeService(read));
            var listed = Assert.Single(await queries.ListForOrderAsync(s.Order, s.Actor, 1, 25,
                workflowStepResultId: laterPlateId));
            Assert.Equal(secondIsolate.Id, listed.Id);
            Assert.Equal(laterPlateId, listed.WorkflowStepResultId);
        }
        await ConfirmIdentityAsync(secondIsolate, PhenotypicTestType.Catalase);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 5", "Recorded second identity", null, false, s.Actor);

        await using var check = fixture.CreateDbContext();
        var firstResult = await check.WorkflowStepResults.AsNoTracking()
            .SingleAsync(r => r.TestOrderId == s.Order && r.StepName == "Biochemical 2");
        Assert.Equal(firstIncubationId, firstResult.IncubationId);
        var secondResult = await check.WorkflowStepResults.AsNoTracking()
            .SingleAsync(r => r.TestOrderId == s.Order && r.StepName == "Biochemical 5");
        Assert.Equal(await check.WorkflowStepResults.AsNoTracking().Where(r => r.Id == laterPlateId)
            .Select(r => r.IncubationId).SingleAsync(), secondResult.IncubationId);
        await AuditAsync(check, nameof(WorkflowStepResult), firstResult.Id, s.Actor, "Create");
        await AuditAsync(check, nameof(WorkflowStepResult), secondResult.Id, s.Actor, "Create");
    }

    [PostgresFact]
    public async Task Earlier_step_needs_isolate_and_last_step_needs_final_identity()
    {
        var s = await _setup.SeedAsync(submitPlating: true, separateLocationOrder: true);
        await RefusedAsync(s, "Biochemical 2", false, MessageCodes.IdentificationBiochemicalIsolateRequired);
        var isolate = await _setup.CreateAsync(s, plating: true);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "Recorded observation", null, false, s.Actor);

        await RefusedAsync(s, "Biochemical 3", false, MessageCodes.IdentificationBiochemicalFinalRequired);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var genus = $"Generated genus {Guid.NewGuid():N}";
        AttemptDto choice;
        await using (var act = _setup.Act(s.Actor))
        {
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
            choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.GenusOnly, "Recorded genus", genus), s.Actor);
        }
        await using (var act = _setup.Act(head))
            await _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version,
                new(true, Password, null, choice.Version, null), head);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 3", "  ", null, false, s.Actor);

        await using var check = fixture.CreateDbContext();
        var rows = await check.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == s.Order
                && r.StepType == StepType.BiochemicalTest).OrderBy(r => r.StepName).ToListAsync();
        Assert.Equal(new[] { "Recorded observation", genus }, rows.Select(r => r.BiochemicalResultText));
        foreach (var result in rows)
        {
            Assert.False(result.BiochemicalOrganismDetected);
            Assert.Equal(s.Actor, result.SubmittedByUserId);
            await AuditAsync(check, nameof(WorkflowStepResult), result.Id, s.Actor, "Create");
        }
    }

    [PostgresFact]
    public async Task SubmitBiochemical_WithBlankText_AndNoIdentitySummary_RefusesWithoutAudit()
    {
        var s = await _setup.SeedAsync(submitPlating: true, separateLocationOrder: true);
        await _setup.CreateAsync(s, plating: true);
        await using (var act = _setup.Act(s.Actor))
        {
            var error = await Assert.ThrowsAsync<WorkflowStepException>(() =>
                Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "  ", null, false, s.Actor));
            Assert.Equal(WorkflowErrorCodes.BiochemicalResultRequired, error.ErrorCode);
        }

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.WorkflowStepResults.AsNoTracking()
            .AnyAsync(r => r.TestOrderId == s.Order && r.StepName == "Biochemical 2"));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.UserId == s.Actor
            && a.EntityName == nameof(WorkflowStepResult) && a.Action == "Create"
            && a.NewValue != null && a.NewValue.Contains("Biochemical 2")));
    }

    [PostgresFact]
    public async Task Biochemical_submission_and_isolate_mutation_serialize_in_both_commit_orders()
    {
        var cases = from mutationFirst in new[] { false, true }
                    from replace in new[] { false, true }
                    select (MutationFirst: mutationFirst, Replace: replace);
        await PostgresCases.RunAsync(cases, async scenario =>
        {
            var s = await _setup.SeedAsync(legacy: true, submitPlating: true, separateLocationOrder: true);
            var isolate = await _setup.CreateAsync(s, plating: true);
            var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
            AttemptDto choice;
            await using (var act = _setup.Act(s.Actor))
            {
                var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                    new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
                choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                    new(IdentificationChoice.MorphologyOnly, "Recorded morphology", null), s.Actor);
            }
            await using (var act = _setup.Act(head))
                await _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version,
                    new(true, Password, null, choice.Version, null), head);

            AttemptDto? replacement = null;
            if (scenario.Replace)
            {
                await using var act = _setup.Act(s.Actor);
                var currentVersion = await act.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
                    .Select(i => i.Version).SingleAsync();
                var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                    new(null, [new(PhenotypicTestType.Gram, "Observed again", null)]), s.Actor);
                replacement = await _setup.Acceptance(act).ChooseAsync(attempt.Id, currentVersion,
                    new(IdentificationChoice.NotIdentified, "Identity could not be established", null), s.Actor);
            }

            await using var probe = fixture.CreateDbContext();
            var version = await probe.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
                .Select(i => i.Version).SingleAsync();
            await using var submit = _setup.Act(s.Actor);
            var mutator = scenario.Replace ? head : s.Actor;
            await using var mutation = _setup.Act(mutator);
            var first = scenario.MutationFirst ? mutation : submit;
            var second = scenario.MutationFirst ? submit : mutation;
            await second.Database.OpenConnectionAsync();
            var waitingPid = ((NpgsqlConnection)second.Database.GetDbConnection()).ProcessID;
            await using var transaction = await first.Database.BeginTransactionAsync();
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            Task Submit(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db) => Workflow(db)
                .SubmitBiochemicalAsync(s.Order, "Biochemical 2", null, null, false, s.Actor, deadline.Token);
            Task Change(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db) => replacement is null
                ? Isolates(db).VoidAsync(isolate.Id, "Invalid plate isolate", version, mutator, deadline.Token)
                : _setup.Acceptance(db).ConfirmAsync(replacement.Id, version,
                    new(true, Password, "Replacing the earlier identity", replacement.Version, null), mutator, deadline.Token);

            await (scenario.MutationFirst ? Change(first) : Submit(first));
            var waiting = scenario.MutationFirst ? Submit(second) : Change(second);
            bool blocked;
            try
            {
                do
                {
                    blocked = await probe.Database.SqlQuery<bool>(
                        $"""SELECT cardinality(pg_blocking_pids({waitingPid})) > 0 AS "Value" """)
                        .SingleAsync(deadline.Token);
                    if (!blocked && !waiting.IsCompleted)
                        await Task.Delay(20, deadline.Token);
                } while (!blocked && !waiting.IsCompleted);
            }
            finally
            {
                await transaction.CommitAsync();
            }

            var shouldRefuse = scenario.MutationFirst && !scenario.Replace;
            if (shouldRefuse)
            {
                var error = await Assert.ThrowsAsync<BusinessRuleException>(() => waiting);
                Assert.Equal(MessageCodes.IdentificationBiochemicalFinalRequired, error.Code);
            }
            else
            {
                await waiting;
            }

            Assert.True(blocked);
            await using var check = fixture.CreateDbContext();
            var final = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
            Assert.Equal(scenario.Replace ? null : (int?)mutator, final.VoidedByUserId);
            Assert.Equal(replacement?.Id ?? choice.Id, final.FinalAttemptId);
            var submitted = await check.WorkflowStepResults.AsNoTracking()
                .SingleOrDefaultAsync(r => r.TestOrderId == s.Order && r.StepName == "Biochemical 2");
            if (shouldRefuse)
            {
                Assert.Null(submitted);
            }
            else
            {
                Assert.NotNull(submitted);
                Assert.Equal(scenario.MutationFirst ? "Not identified" : "Gram/morphology only", submitted.BiochemicalResultText);
                await AuditAsync(check, nameof(WorkflowStepResult), submitted.Id, s.Actor, "Create");
            }
        });
    }

    [PostgresFact]
    public async Task Source_plate_target_refuses_not_detected_and_other_identity_requires_audited_reason()
    {
        await PostgresCases.RunAsync(new[] { false, true }, async match =>
        {
            var s = await _setup.SeedAsync(legacy: true, submitPlating: true, separateLocationOrder: true);
            var isolate = await _setup.CreateAsync(s, plating: true);
            var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
            var name = $"Generated {Guid.NewGuid():N}";
            int mappedId;
            await using (var arrange = fixture.CreateDbContext())
            {
                var source = await arrange.TestWorkflowSteps.AsNoTracking().SingleAsync(step => step.Id == s.PlateStep);
                var other = new Organism { ScientificName = name };
                arrange.Organisms.Add(other);
                await arrange.SaveChangesAsync();
                mappedId = match ? source.TargetOrganismId.GetValueOrDefault() : other.Id;
            }
            await using (var config = _setup.Act(head))
            {
                await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name, mappedId, null), head);
                await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 90), head);
            }
            await using (var act = _setup.Act(s.Actor))
            {
                var attempt = await Attempts(act).RecordKitAsync(isolate.Id, new("Kit", "Lot", "Profile", name, 99, null), s.Actor);
                await _setup.Acceptance(act).AcceptAsync(attempt.Id, isolate.Version, s.Actor);
            }

            await RefusedAsync(s, "Biochemical 2", !match, match
                ? MessageCodes.IdentificationBiochemicalTargetDetected : MessageCodes.IdentificationBiochemicalDetectionReasonRequired);
            var reason = match ? null : "Documented independent evidence";
            await using (var act = _setup.Act(s.Actor))
                await Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "Analyst text", null, true, s.Actor,
                    detectionReason: reason);

            await using var check = fixture.CreateDbContext();
            var persisted = await check.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order
                && r.StepType == StepType.BiochemicalTest);
            Assert.Equal("Analyst text", persisted.BiochemicalResultText);
            Assert.True(persisted.BiochemicalOrganismDetected);
            Assert.Equal(reason, persisted.DetectionReason);
            var audit = await AuditAsync(check, nameof(WorkflowStepResult), persisted.Id, s.Actor, "Create");
            if (reason != null)
            {
                Assert.Equal(reason, audit.Reason);
                Assert.Contains(reason, audit.NewValue);
            }
        });
    }

    [PostgresFact]
    public async Task Session_supporting_comment_does_not_submit_a_biochemical_step()
    {
        var s = await _setup.SeedAsync();
        int observationId;
        int materialId;
        int sampleId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var location = await arrange.SampleLocations.Include(l => l.TestOrder).SingleAsync(l => l.Id == s.Room);
            sampleId = location.SampleId;
            var observation = new LocationPathogenObservation
            {
                SampleLocation = location, TestOrder = location.TestOrder,
                GrowthObservation = GrowthObservation.GrowthConforming, ObservedByUserId = s.Actor
            };
            var material = new Material
            {
                SectionId = s.Section, MaterialName = "Fixture plate", BatchNumber = Guid.NewGuid().ToString("N")
            };
            arrange.ConfirmatoryPlateObservations.Add(
                PathogenConfirmatoryReadingScopePostgresTests.ExistingPlate(observation, material, s.Actor));
            await arrange.SaveChangesAsync();
            observationId = observation.Id;
            materialId = material.Id;
        }

        const string supporting = "Recorded supporting observation";
        await using (var act = _setup.Act(s.Actor))
            await TestServiceFactory.PathogenSession(act).SaveBatchConfirmatoryPlateReadingsAsync(sampleId,
                new([new(observationId, 0, materialId, GrowthObservation.NoGrowth)], supporting), s.Actor);

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.WorkflowStepResults.AsNoTracking().AnyAsync(r => r.TestOrderId == s.Order
            && r.StepType == StepType.BiochemicalTest));
        var history = await check.WorkflowHistories.AsNoTracking().SingleAsync(h => h.TestOrderId == s.Order);
        Assert.Contains(supporting, history.Note);
        Assert.Equal(s.Actor, history.PerformedByUserId);
        var plate = await check.ConfirmatoryPlateObservations.AsNoTracking().SingleAsync(p => p.LocationPathogenObservationId == observationId);
        Assert.Equal(GrowthObservation.NoGrowth, plate.Observation);
        await AuditAsync(check, nameof(ConfirmatoryPlateObservation), plate.Id, s.Actor, "Update");
    }

    private async Task RefusedAsync(Scenario s, string step, bool detected, string code)
    {
        await using (var act = _setup.Act(s.Actor))
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Workflow(act).SubmitBiochemicalAsync(s.Order, step, null, null, detected, s.Actor));
            Assert.Equal(code, error.Code);
        }
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.WorkflowStepResults.AsNoTracking().AnyAsync(r => r.TestOrderId == s.Order && r.StepName == step));
    }
}
