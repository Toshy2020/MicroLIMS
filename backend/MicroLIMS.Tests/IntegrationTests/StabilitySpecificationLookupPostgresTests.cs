using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Search;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Application.Services.MasterDataWorkbook.Sheets;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class StabilitySpecificationLookupPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Receipt = new(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc);

    [PostgresFact]
    public async Task Routine_receipt_and_sample_selection_keep_grade_eligibility()
    {
        var (itemId, testCode, routineId) = await ArrangeRoutineItemAsync();
        int sampleId;
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = fixture.SeededUserId; // the API sets the acting user; audit rows carry it
            var causeId = await act.CausesOfTesting.AsNoTracking().Where(c => c.Name == "Periodic retest")
                .Select(c => c.Id).SingleAsync();
            var sample = await new ProductWorkflowEngine(act, new ReferenceNumberGenerator(act)).ReceiveAsync(
                new ItemBasedReceiveRequest(itemId, causeId, "10 g", "Analyst", "LOT", "CTRL",
                    Receipt, Receipt.AddYears(1), null, fixture.SeededUserId, [fixture.SeededSectionId], "bp"));
            sampleId = sample.Id;
        }

        await using (var read = fixture.CreateDbContext())
        {
            var service = new SampleTestSelectionService(read, null!, null!, null!);
            Assert.Equal(testCode, Assert.Single(await service.GetEligibleAsync(sampleId)).TestCode);
            Assert.Equal(routineId, (await SpecificationLookup.PrimaryAsync(read, sampleId, itemId, testCode))?.Id);
        }

        await using var check = fixture.CreateDbContext();
        var saved = await check.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal("BP", saved.Grade);
        Assert.True(saved.AwaitingTestSelection);
        Assert.False(await check.TestOrders.AsNoTracking().AnyAsync(t => t.SampleId == sampleId));
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(Sample) && a.EntityId == sampleId.ToString() && a.Action == "Create");
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Null(audit.PreviousValue);
        Assert.Contains("BP", audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    public async Task Stability_sample_resolves_protocol_rows()
    {
        var world = await ArrangePullAsync();
        await using var read = fixture.CreateDbContext();
        Assert.Equal(world.LimitSetId, await SpecificationLookup.LimitSetForSampleAsync(read, world.StabilitySampleId));
        Assert.Equal(world.ProtocolSpecId, (await SpecificationLookup.PrimaryAsync(
            read, world.StabilitySampleId, world.ItemId, world.TestCode))?.Id);
        var summary = await TestServiceFactory.SampleSummary(read).GetSummaryAsync(world.StabilitySampleId);
        Assert.Contains("NMT 5", Assert.Single(Assert.IsType<SampleSummaryDto>(summary).TestOrders).SpecificationText);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    [Trait("Requirement", "FS-MDM-004")]
    public async Task Routine_sample_never_sees_protocol_rows()
    {
        var world = await ArrangePullAsync();
        await using var read = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(read);
        var items = new ItemService(read);
        var specs = new SpecificationService(read);
        var master = new SpecificationMasterDataService(read, scope, specs);

        Assert.Equal(world.RoutineSpecId, Assert.Single(await SpecificationLookup.ForSampleAsync(
            read, world.RoutineSampleId, world.ItemId, world.TestCode)).Id);
        var summary = await TestServiceFactory.SampleSummary(read).GetSummaryAsync(world.RoutineSampleId);
        Assert.Contains("NMT 10", Assert.Single(Assert.IsType<SampleSummaryDto>(summary).TestOrders).SpecificationText);

        var item = Assert.Single(await items.GetAllAsync(), i => i.Id == world.ItemId);
        Assert.Equal(world.RoutineSpecId, Assert.Single(item.Specifications).Id);
        Assert.Equal(new[] { "BP" }, await items.GetGradesAsync(world.ItemId));

        var masterRows = Assert.IsType<List<SpecificationRowDto>>(await master.GetSpecificationsAsync(fixture.SeededUserId, world.ItemId));
        Assert.Equal(world.RoutineSpecId, Assert.Single(masterRows).Id);
        var orderRows = Assert.IsType<List<SpecificationRowDto>>(await master.GetSpecificationsForTestOrderAsync(fixture.SeededUserId, world.RoutineOrderId));
        Assert.Equal(world.RoutineSpecId, Assert.Single(orderRows).Id);

        var exported = await new SpecificationsSheet(master).ExportAsync(read, sectionScope: null);
        Assert.Equal("NMT 10", Assert.Single(exported, row => row["TestCode"] == world.TestCode)["SpecLimit"]);
        var stages = await new SpecificationStagesSheet().ExportAsync(read, sectionScope: null);
        Assert.Equal("Routine stage", Assert.Single(stages, row => row["TestCode"] == world.TestCode)["StageLabel"]);

        var preview = await new MasterDataCopyService(read, scope, specs, master, items)
            .PreviewAsync(new CopySpecificationsRequest(world.ItemId, world.TargetItemId, []), fixture.SeededUserId);
        Assert.Equal(world.RoutineSpecId, Assert.Single(preview).SourceSpecificationId);

        var usage = await new MasterDataUsageService(read, scope)
            .GetAsync(MasterRecordType.Item, world.ItemId, fixture.SeededUserId);
        Assert.Equal(5, Assert.Single(usage.Lines, line => line.Key == "specifications").Count);

        var search = await new GlobalSearchService(read, scope)
            .SearchAsync(new GlobalSearchRequest(world.TestCode, "specifications"), fixture.SeededUserId);
        Assert.Equal(world.RoutineSpecId, Assert.Single(Assert.Single(search.Categories).Items).Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    public async Task Grade_and_stage_rules_apply_within_limit_set()
    {
        var world = await ArrangePullAsync();
        await using var read = fixture.CreateDbContext();
        Assert.Equal("BP", await SpecificationLookup.ApplicableGradeAsync(read, world.StabilitySampleId, world.ItemId, world.TestCode));
        Assert.Equal(ProductionStageRole.Stability, await SpecificationLookup.ApplicableStageAsync(
            read, world.StabilitySampleId, world.ItemId, world.TestCode));
        var chosen = Assert.Single(await SpecificationLookup.ForSampleAsync(read, world.StabilitySampleId, world.ItemId, world.TestCode));
        Assert.Equal(world.ProtocolSpecId, chosen.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    public async Task Recorded_result_snapshot_points_at_protocol_row()
    {
        var world = await ArrangePullAsync();
        MeasurementPayload Payload(int specificationId) =>
            new(Receipt, null, [new MeasurementParameterInput(specificationId, [7m])], Password, "Stability reading");

        await using (var routine = fixture.CreateDbContext())
            await TestServiceFactory.TestWorkflow(routine)
                .RecordMeasurementResultAsync(world.RoutineOrderId, Payload(world.RoutineSpecId), world.Actor);

        await using (var wrong = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.TestWorkflow(wrong)
                .RecordMeasurementResultAsync(world.StabilityOrderId, Payload(world.RoutineSpecId), world.Actor));
            Assert.Equal(MessageCodes.TestEverySpecMustBeSuppliedOnce, error.Code);
        }

        await using (var act = fixture.CreateDbContext())
            await TestServiceFactory.TestWorkflow(act)
                .RecordMeasurementResultAsync(world.StabilityOrderId, Payload(world.ProtocolSpecId), world.Actor);

        await using var check = fixture.CreateDbContext();
        var result = await check.ParameterResults.AsNoTracking().SingleAsync(p => p.TestOrderId == world.StabilityOrderId);
        Assert.Equal(world.ProtocolSpecId, result.SpecificationId);
        Assert.Equal("NMT 5", result.SpecLimit);
        Assert.Equal(7m, result.ReportedValue);
        Assert.Equal(ResultStatus.OutOfSpecification, result.ComparisonStatus);
        var routineResult = await check.ParameterResults.AsNoTracking().SingleAsync(p => p.TestOrderId == world.RoutineOrderId);
        Assert.Equal(world.RoutineSpecId, routineResult.SpecificationId);
        Assert.Equal("NMT 10", routineResult.SpecLimit);
        Assert.Equal(ResultStatus.WithinLimits, routineResult.ComparisonStatus);
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(ParameterResult) && a.EntityId == result.Id.ToString() && a.Action == "Create");
        Assert.Equal(world.Actor, audit.UserId);
        Assert.Null(audit.PreviousValue);
        Assert.Contains("NMT 5", audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    public async Task Routine_receipt_correction_and_item_configuration_reject_protocol_only_grade()
    {
        var world = await ArrangePullAsync();

        await using (var act = fixture.CreateDbContext())
        {
            var causeId = await act.CausesOfTesting.AsNoTracking().Where(c => c.Name == "Periodic retest").Select(c => c.Id).SingleAsync();
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                new ProductWorkflowEngine(act, new ReferenceNumberGenerator(act)).ReceiveAsync(
                    new ItemBasedReceiveRequest(world.ItemId, causeId, "10 g", "Sampler", "NEW-BATCH", "CTRL",
                        Receipt, Receipt.AddYears(1), null, fixture.SeededUserId, [fixture.SeededSectionId], "USP")));
            Assert.Equal(MessageCodes.ReceivingGradeHasNoSpecification, error.Code);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var causeId = await act.Samples.AsNoTracking().Where(s => s.Id == world.RoutineSampleId)
                .Select(s => s.CauseOfTestingId).SingleAsync();
            var request = new SampleCorrectionRequest("ROUTINE-CTRL", "Sampler", causeId, "BATCH", Grade: "USP");
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleCorrection(act)
                .CorrectAsync(world.RoutineSampleId, request, "Correct the sample grade", Password, world.Actor, null));
            Assert.Equal(MessageCodes.ReceivingGradeHasNoSpecification, error.Code);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var service = new SupplierStatedAttributeService(act, null!);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.CreateAsync(world.Actor,
                new SupplierStatedAttributeRequest(world.ItemId, "USP", "Label attribute", "Recorded value")));
            Assert.Equal(MessageCodes.ReceivingGradeHasNoSpecification, error.Code);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var service = new NotApplicableTestService(act, null!, null!);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.CreateAsync(world.Actor,
                new CreateNotApplicableTestRequest(world.ItemId, "USP", world.TestCode,
                    "Grade is outside the method", "Low", "Hold", "Review", null)));
            Assert.Equal(MessageCodes.SpecificationNotApplicableGradeInvalid, error.Code);
        }

        await using var check = fixture.CreateDbContext();
        Assert.Equal("BP", await check.Samples.AsNoTracking().Where(s => s.Id == world.RoutineSampleId).Select(s => s.Grade).SingleAsync());
        Assert.False(await check.Samples.AsNoTracking().AnyAsync(s => s.ItemId == world.ItemId && s.BatchNumber == "NEW-BATCH"));
        Assert.False(await check.SupplierStatedAttributes.AsNoTracking().AnyAsync(a => a.ItemId == world.ItemId));
        Assert.False(await check.NotApplicableTests.AsNoTracking().AnyAsync(n => n.ItemId == world.ItemId));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(Sample) && a.EntityId == world.RoutineSampleId.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-004")]
    public async Task Routine_lab_and_test_selection_ignore_protocol_only_test_eligibility()
    {
        var world = await ArrangePullAsync();
        int sectionId;
        int awaitingId;
        var testCode = world.TestCode + "-OTHER";
        await using (var arrange = fixture.CreateDbContext())
        {
            sectionId = await arrange.DocumentSections.AsNoTracking().Where(s => s.Id != fixture.SeededSectionId)
                .OrderBy(s => s.Id).Select(s => s.Id).FirstAsync();
            arrange.AddRange(
                new TestDefinition { Code = testCode, DisplayName = testCode, SectionId = sectionId, IsActive = true },
                new SampleTest { ItemId = world.ItemId, TestCode = testCode, DisplayName = testCode },
                new Specification
                {
                    ItemId = world.ItemId, TestCode = testCode, ParameterName = "Value", Grade = "USP",
                    LimitType = LimitType.NotMoreThan, UpperLimit = 10m
                },
                new Specification
                {
                    ItemId = world.ItemId, TestCode = testCode, ParameterName = "Value", Grade = "BP",
                    LimitType = LimitType.NotMoreThan, UpperLimit = 5m, StabilityLimitSetId = world.LimitSetId
                });
            var causeId = await arrange.CausesOfTesting.AsNoTracking().Where(c => c.Name == "Periodic retest").Select(c => c.Id).SingleAsync();
            var waiting = new Sample
            {
                ReferenceNumber = "W-" + world.TestCode[4..], Category = SampleCategory.RawMaterial, ItemId = world.ItemId,
                Grade = "BP", ReceivedAt = Receipt, ReceivedByUserId = fixture.SeededUserId, CauseOfTestingId = causeId,
                Status = SampleStatus.Received, AwaitingTestSelection = true, PendingTargetSectionIds = sectionId.ToString()
            };
            arrange.Samples.Add(waiting);
            await arrange.SaveChangesAsync();
            awaitingId = waiting.Id;
        }

        await using (var act = fixture.CreateDbContext())
        {
            var service = new AddLaboratoryService(act, TestServiceFactory.ReviewGate(act), TestServiceFactory.SignatureRequests(act));
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.AddAsync(world.RoutineSampleId, sectionId, world.Actor, Password, "Add a laboratory", null));
            Assert.Equal(MessageCodes.ReceivingItemHasNoTestsForSection, error.Code);
        }

        await using (var read = fixture.CreateDbContext())
            Assert.Empty(await new SampleTestSelectionService(read, null!, null!, null!).GetEligibleAsync(awaitingId));

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.TestOrders.AsNoTracking().AnyAsync(t =>
            (t.SampleId == world.RoutineSampleId || t.SampleId == awaitingId) && t.SectionId == sectionId));
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
            s.EntityId == world.RoutineSampleId && s.MeaningOfSignature == SignatureMeaning.LaboratoryAdded));
    }

    [PostgresFact]
    public async Task Moisture_configuration_preserves_protocol_only_result_basis()
    {
        var world = await ArrangePullAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Specifications.Add(new Specification
            {
                ItemId = world.ItemId, TestCode = world.TestCode, ParameterName = "Protocol-only dried basis",
                StabilityLimitSetId = world.LimitSetId, ResultBasis = ResultBasis.PercentDriedBasis,
                LimitType = LimitType.NotMoreThan, UpperLimit = 5m
            });
            arrange.NotApplicableTests.Add(new NotApplicableTest
            {
                ItemId = world.ItemId, TestCode = world.TestCode, Grade = "BP", Status = NotApplicableStatus.Draft,
                Justification = "Test not applicable", Criticality = "Low", ImmediateAction = "Review",
                LongTermAction = "Review next revision", CreatedByUserId = world.Actor, CreatedAt = Receipt
            });
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            NotApplicableTestService.EnsureRoleChangeKeepsMoistureAsync(
                act, world.TestCode, "Routine moisture test", MoistureRole.LossOnDrying));
        Assert.Equal(MessageCodes.SpecificationNotApplicableMoistureDeclared, error.Code);
    }

    private const string Password = "StabilityTestPassword123!";

    private sealed record PullWorld(int ItemId, string TestCode, int RoutineSpecId, int ProtocolSpecId,
        int LimitSetId, int StabilitySampleId, int StabilityOrderId, int RoutineSampleId, int RoutineOrderId,
        int TargetItemId, int Actor);

    private async Task<PullWorld> ArrangePullAsync()
    {
        var (itemId, testCode, routineId) = await ArrangeRoutineItemAsync();
        await using var arrange = fixture.CreateDbContext();
        var graph = await StabilitySchemaPostgresTests.SeedProtocolAsync(arrange, itemId, fixture.SeededSectionId, testCode);
        var chamber = new Equipment
        {
            Name = "Chamber " + testCode, Code = "EQ-" + testCode,
            Type = EquipmentType.StabilityChamber, SectionId = fixture.SeededSectionId
        };
        var target = new Item { Code = "T-" + testCode, Name = "Copy target", Category = SampleCategory.RawMaterial };
        var analystRoleId = await arrange.Roles.AsNoTracking().Where(r => r.Type == RoleType.Analyst).Select(r => r.Id).FirstAsync();
        var actor = new User
        {
            Username = "analyst_" + testCode, FullName = "Stability analyst", PasswordHash = TestPasswords.Hash(Password),
            RoleId = analystRoleId, IsActive = true
        };
        var test = await arrange.TestDefinitions.SingleAsync(t => t.Code == testCode);
        test.WorkflowType = WorkflowType.Measurement;
        test.EquationType = EquationType.Measurement;
        test.ReplicateCount = 1;
        test.EvaluationBasis = MeasurementEvaluationBasis.Mean;
        arrange.AddRange(chamber, target, actor);
        await arrange.SaveChangesAsync();
        arrange.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = actor.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = fixture.SeededSectionId
        });
        var placement = new StabilityPlacement
        {
            ProtocolId = graph.Protocol.Id, BatchId = graph.Batch.Id, StudyConditionId = graph.Condition.Id,
            EquipmentId = chamber.Id, Units = 4, PlacementDate = DateOnly.FromDateTime(Receipt.AddMonths(-1))
        };
        arrange.StabilityPlacements.Add(placement);
        await arrange.SaveChangesAsync();

        var day = DateOnly.FromDateTime(Receipt);
        var pull = new StabilityPull
        {
            PlacementId = placement.Id, TimePointId = graph.Point.Id, LimitSetId = graph.LimitSet.Id,
            TargetDate = day, WindowStart = day, WindowEnd = day, Status = StabilityPullStatus.Pulled
        };
        var protocolSpec = ProtocolSpec("BP", ProductionStageRole.Stability, 5m);
        protocolSpec.Stages.Add(Stage("Protocol stage"));
        arrange.AddRange(pull, protocolSpec, ProtocolSpec("BP", null, 6m),
            ProtocolSpec(null, ProductionStageRole.Stability, 8m), ProtocolSpec("USP", ProductionStageRole.Stability, 9m));
        arrange.SpecificationStages.Add(new SpecificationStage
        {
            SpecificationId = routineId, StageNumber = 1, StageLabel = "Routine stage", AcceptanceCriteriaText = "Routine criteria"
        });
        await arrange.SaveChangesAsync();

        var causeId = await arrange.CausesOfTesting.AsNoTracking().Where(c => c.Name == "Stability").Select(c => c.Id).SingleAsync();
        var stageId = await arrange.ProductionStages.AsNoTracking().Where(s => s.Role == ProductionStageRole.Stability).Select(s => s.Id).FirstAsync();
        var routine = SampleFor("ROUTINE", null);
        var stability = SampleFor("PULL", pull.Id);
        arrange.AddRange(routine, stability);
        await arrange.SaveChangesAsync();
        var routineOrder = OrderFor(routine.Id);
        var stabilityOrder = OrderFor(stability.Id);
        arrange.AddRange(routineOrder, stabilityOrder);
        await arrange.SaveChangesAsync();
        return new PullWorld(itemId, testCode, routineId, protocolSpec.Id, graph.LimitSet.Id,
            stability.Id, stabilityOrder.Id, routine.Id, routineOrder.Id, target.Id, actor.Id);

        Specification ProtocolSpec(string? grade, ProductionStageRole? stage, decimal limit) => new()
        {
            ItemId = itemId, TestCode = testCode, Grade = grade, ProductionStageRole = stage,
            ParameterName = "Value", LimitType = LimitType.NotMoreThan, UpperLimit = limit,
            SpecLimit = $"NMT {limit}", StabilityLimitSetId = graph.LimitSet.Id
        };

        static SpecificationStage Stage(string label) =>
            new() { StageNumber = 1, StageLabel = label, AcceptanceCriteriaText = "Protocol criteria" };

        Sample SampleFor(string prefix, int? pullId) => new()
        {
            ReferenceNumber = prefix[0] + "-" + testCode, ControlNumber = prefix + "-CTRL", SampledBy = "Sampler",
            BatchNumber = "BATCH", Category = SampleCategory.RawMaterial, ItemId = itemId,
            Grade = "BP", CauseOfTestingId = causeId, ProductionStageId = stageId, StabilityPullId = pullId,
            ReceivedAt = Receipt, ReceivedByUserId = fixture.SeededUserId, Status = SampleStatus.InTesting,
            LabSectionId = fixture.SeededSectionId
        };

        TestOrder OrderFor(int sampleId) => new()
        {
            SampleId = sampleId, TestCode = testCode, SectionId = fixture.SeededSectionId,
            AssignedAnalystId = actor.Id, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress
        };
    }

    private async Task<(int ItemId, string TestCode, int RoutineId)> ArrangeRoutineItemAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..12];
        var testCode = "STB-" + suffix;
        await using var arrange = fixture.CreateDbContext();
        var item = new Item
        {
            Name = "Stability reader " + suffix, Code = "RM-" + suffix,
            Category = SampleCategory.RawMaterial, IsActive = true,
            AssignedTests = [new SampleTest { TestCode = testCode, DisplayName = testCode }]
        };
        arrange.Items.Add(item);
        arrange.TestDefinitions.Add(new TestDefinition
        {
            Code = testCode, DisplayName = testCode, SectionId = fixture.SeededSectionId, IsActive = true
        });
        await arrange.SaveChangesAsync();
        var spec = new Specification
        {
            ItemId = item.Id, TestCode = testCode, ParameterName = "Value", Grade = "BP",
            LimitType = LimitType.NotMoreThan, UpperLimit = 10m, SpecLimit = "NMT 10"
        };
        arrange.Specifications.Add(spec);
        await arrange.SaveChangesAsync();
        return (item.Id, testCode, spec.Id);
    }
}
