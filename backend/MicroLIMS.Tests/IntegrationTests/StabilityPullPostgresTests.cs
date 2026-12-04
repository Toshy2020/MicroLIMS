using System.Data.Common;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class StabilityPullPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Pull_creates_one_sample_with_protocol_tests_batch_stage_cause()
    {
        var (world, protocol, placement, scheduled) = await ArrangeAsync();
        bool previous;
        await using (var arrange = fixture.CreateDbContext())
        {
            var cause = await arrange.CausesOfTesting.AsTracking().SingleAsync(c => c.Name == "Stability");
            previous = cause.RequiresTestSelection;
            cause.RequiresTestSelection = true;
            await arrange.SaveChangesAsync();
        }

        try
        {
            var pulled = await ExecuteAsync(world, scheduled, world.Analyst.Id);
            await using var check = fixture.CreateDbContext();
            var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == scheduled.Id);
            Assert.Equal(StabilityPullStatus.Pulled, row.Status);
            Assert.NotEqual(scheduled.Version, row.Version);
            Assert.Equal(world.Chamber.Id, row.EquipmentId);
            Assert.Equal(world.Analyst.Id, row.PulledByUserId);
            Assert.Equal(When.UtcDateTime, row.PulledAtUtc);
            Assert.Equal(2, row.UnitsTaken);
            Assert.Equal(pulled.SampleId, row.SampleId);
            var sample = await check.Samples.AsNoTracking().Include(s => s.TestOrders).Include(s => s.ProductionStageRef)
                .Include(s => s.CauseOfTesting).SingleAsync(s => s.StabilityPullId == scheduled.Id);
            Assert.Equal(row.SampleId, sample.Id);
            Assert.Equal(world.Item.Id, sample.ItemId);
            Assert.Equal(world.Analyst.Id, sample.ReceivedByUserId);
            Assert.Null(sample.OriginSampleId);
            Assert.False(sample.AwaitingTestSelection);
            Assert.Equal(world.TestCode, Assert.Single(sample.TestOrders).TestCode);
            Assert.Equal(ProductionStageRole.Stability, sample.ProductionStageRef?.Role);
            Assert.Equal("Stability", sample.CauseOfTesting?.Name);
            var batch = Assert.Single(protocol.Batches);
            Assert.Equal(batch.BatchNumber, sample.BatchNumber);
            Assert.Equal(batch.MfgDate?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), sample.MfgDate);
            Assert.Equal(batch.ExpDate?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), sample.ExpDate);
            Assert.Equal(When.UtcDateTime, sample.ReceivedAt);
            await AuditAsync(check, nameof(Sample), sample.Id, world.Analyst.Id, "Create");
            var audit = await AuditAsync(check, nameof(StabilityPull), row.Id, world.Analyst.Id, "Update");
            Assert.Contains(nameof(StabilityPull.SampleId), audit.NewValue);
            Assert.Contains(nameof(StabilityPull.Status), audit.PreviousValue);
            Assert.Equal(1, (await InventoryAsync(world, protocol)).UnitsLeft);
            Assert.NotEqual(placement.Version, (await InventoryAsync(world, protocol)).Version);
        }
        finally
        {
            await using var restore = fixture.CreateDbContext();
            var cause = await restore.CausesOfTesting.AsTracking().SingleAsync(c => c.Name == "Stability");
            cause.RequiresTestSelection = previous;
            await restore.SaveChangesAsync();
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public Task Pull_before_window_refused() => AssertWindowRefusedAsync(-1, MessageCodes.StabilityPullNotOpen);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public Task Pull_after_window_refused() => AssertWindowRefusedAsync(3, MessageCodes.StabilityPullWindowClosed);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public Task Inventory_eligibility_and_pull_agree_at_both_window_boundaries() =>
        PostgresCases.RunAsync(new[] { -1, 0, 2, 3 }, async offset =>
        {
            var (world, protocol, _, pull) = await ArrangeAsync();
            var at = When.AddDays(offset);
            var inventory = await _scenario.ActAsync(null,
                s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Analyst.Id), at);
            var row = Assert.Single(Assert.Single(inventory).Pulls);
            Assert.Equal(pull.WindowStart, row.WindowStart);
            Assert.Equal(pull.WindowEnd, row.WindowEnd);
            Assert.Equal(offset is 0 or 2, row.CanPullNow);

            if (row.CanPullNow)
                Assert.Equal(StabilityPullStatus.Pulled, (await ExecuteAsync(world, pull, world.Analyst.Id, at)).Status);
            else
            {
                var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ExecuteAsync(world, pull, world.Analyst.Id, at));
                Assert.Equal(refused.Code, row.PullBlockedReason);
            }
        });

    private async Task AssertWindowRefusedAsync(int offset, string code)
    {
        var (world, protocol, placement, pull) = await ArrangeAsync();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), world.Analyst.Id), When.AddDays(offset)));
        Assert.Equal(code, error.Code);
        Assert.Equal((offset < 0 ? pull.WindowStart : pull.WindowEnd).ToString("yyyy-MM-dd"), error.Parameters?["date"]);
        await AssertUnchangedAsync(world, protocol, placement, pull);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Pull_uses_limit_set_in_force_at_pull_creation()
    {
        var world = await _scenario.SeedAsync(stageSpecific: true);
        var protocol = await _scenario.ApprovedAsync(world, 0, 1);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var scheduled = await _scenario.PullsAsync(placement.Id);
        var first = await ExecuteAsync(world, scheduled[0], world.Analyst.Id);
        int original;
        await using (var read = fixture.CreateDbContext())
            original = await read.Specifications.AsNoTracking().Where(s => s.StabilityLimitSetId == first.LimitSetId).Select(s => s.Id).SingleAsync();

        var amendment = await _scenario.AuthorChangeAsync(world, protocol,
            new(Limits: [new(original, new UpdateSpecificationRequest(world.TestCode, Unit: "mg", ParameterName: "Value",
                LimitType: LimitType.NotMoreThan, UpperLimit: 3m))]));
        await _scenario.ActAsync(amendment.Version, s => s.Amendments.ApproveAmendmentAsync(amendment.Id, Password, world.Approver.Id));
        var later = await ExecuteAsync(world, scheduled[1], world.Analyst.Id, When.AddMonths(1));

        await using var check = fixture.CreateDbContext();
        var stored = await _scenario.PullsAsync(placement.Id);
        Assert.Equal(first.LimitSetId, stored[0].LimitSetId);
        Assert.Equal(later.LimitSetId, stored[1].LimitSetId);
        Assert.NotEqual(stored[0].LimitSetId, stored[1].LimitSetId);
        var oldSpec = await SpecificationLookup.PrimaryAsync(check, first.SampleId.GetValueOrDefault(), world.Item.Id, world.TestCode);
        var newSpec = await SpecificationLookup.PrimaryAsync(check, later.SampleId.GetValueOrDefault(), world.Item.Id, world.TestCode);
        Assert.Equal(5m, oldSpec?.UpperLimit);
        Assert.Equal(3m, newSpec?.UpperLimit);
        await AuditAsync(check, nameof(StabilityPull), first.Id, world.Analyst.Id, "Update");
        await AuditAsync(check, nameof(StabilityPull), later.Id, world.Analyst.Id, "Update");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Pull_judged_against_protocol_limits()
    {
        var (world, _, _, pull) = await ArrangeAsync(stageSpecific: true);
        var completed = await ExecuteAsync(world, pull, world.Analyst.Id);
        var sampleId = Assert.IsType<int>(completed.SampleId);
        int orderId;
        int protocolSpecId;
        int routineOrderId;
        var time = new FixedTime(When);
        await using (var arrange = fixture.CreateDbContext(time))
        {
            var master = await arrange.Specifications.SingleAsync(s => s.Id == world.StageSpecId);
            master.UpperLimit = 10m;
            master.SpecLimit = "NMT 10";
            var original = await arrange.TestOrders.SingleAsync(t => t.SampleId == sampleId);
            StartOrder(original, world.Analyst.Id);
            orderId = original.Id;
            protocolSpecId = await arrange.Specifications.AsNoTracking().Where(s => s.StabilityLimitSetId == completed.LimitSetId)
                .Select(s => s.Id).SingleAsync();
            await arrange.SaveChangesAsync();

            var sample = await arrange.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
            var routine = await new ProductWorkflowEngine(arrange, new ReferenceNumberGenerator(arrange, time, new LabClock(time, TimeZoneInfo.Utc)), time).ReceiveAsync(
                new(world.Item.Id, sample.CauseOfTestingId, "10 mg", world.Analyst.FullName, "Routine", world.Item.Code,
                    null, null, sample.ProductionStage, world.Analyst.Id));
            var routineOrder = routine.TestOrders.Single(t => t.TestCode == world.TestCode);
            StartOrder(routineOrder, world.Analyst.Id);
            await arrange.SaveChangesAsync();
            routineOrderId = routineOrder.Id;
        }
        await RecordAsync(world, orderId, protocolSpecId);
        await RecordAsync(world, routineOrderId, world.StageSpecId);

        await using var check = fixture.CreateDbContext();
        var result = await check.ParameterResults.AsNoTracking().SingleAsync(p => p.TestOrderId == orderId);
        Assert.Equal(protocolSpecId, result.SpecificationId);
        Assert.Equal("NMT 5", result.SpecLimit);
        Assert.Equal(7m, result.ReportedValue);
        Assert.Equal(ResultStatus.OutOfSpecification, result.ComparisonStatus);
        var routineResult = await check.ParameterResults.AsNoTracking().SingleAsync(p => p.TestOrderId == routineOrderId);
        Assert.Equal(world.StageSpecId, routineResult.SpecificationId);
        Assert.Equal(ResultStatus.WithinLimits, routineResult.ComparisonStatus);
        await AuditAsync(check, nameof(ParameterResult), result.Id, world.Analyst.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Expired_calibration_needs_management_signature_and_adds_sample_warning()
    {
        var (world, protocol, placement, pull) = await ArrangeAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var chamber = await arrange.Equipment.SingleAsync(e => e.Id == world.Chamber.Id);
            chamber.CalibrationDueDate = When.AddDays(-1).UtcDateTime;
            await arrange.SaveChangesAsync();
        }
        var request = new PullStabilityRequest(world.Chamber.Id, 2, "Verified chamber log and approved continued storage.", Password);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, request, world.Analyst.Id)));
        var incomplete = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, request with { Password = null }, world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityCalibrationExpired, incomplete.Code);
        var wrong = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, request with { Password = "wrong" }, world.Head.Id)));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrong.Code);
        await AssertUnchangedAsync(world, protocol, placement, pull);
        var completed = await _scenario.ActAsync(pull.Version, s => s.Pulls.PullAsync(pull.Id, request, world.Head.Id, ipAddress: "192.0.2.37"));

        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == completed.Id);
        Assert.Equal(request.Justification, saved.CalibrationJustification);
        Assert.NotEqual(pull.Version, saved.Version);
        Assert.Equal(When.UtcDateTime, saved.PulledAtUtc);
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == saved.JustificationSignatureId);
        Assert.Equal(world.Head.Id, signature.UserId);
        Assert.Equal(SignatureMeaning.StabilityPullJustified, signature.MeaningOfSignature);
        Assert.Contains($"(v{pull.Version})", signature.Comment);
        Assert.Equal("192.0.2.37", signature.IpAddress);
        var sample = await TestServiceFactory.TestingWorkspace(check, new UserSectionScopeService(check))
            .GetSampleAsync(Assert.IsType<int>(saved.SampleId), world.Head.Id);
        Assert.NotNull(sample);
        Assert.Contains(sample.Warnings, warning => warning.Contains("expired calibration", StringComparison.Ordinal));
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(StabilityPull) && a.EntityId == pull.Id.ToString() && a.Action == "Update");
        Assert.Equal(world.Head.Id, audit.UserId);
        Assert.Contains(nameof(StabilityPull.Status), audit.PreviousValue);
        Assert.Contains(nameof(StabilityPull.CalibrationJustification), audit.NewValue);
        Assert.Equal(request.Justification, audit.Reason);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Pull_refuses_withdrawal_above_available_units()
    {
        var (world, protocol, placement, pull) = await ArrangeAsync();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 4), world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityInsufficientUnits, error.Code);
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(pull.Version - 1,
            s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), world.Analyst.Id)));
        await AssertUnchangedAsync(world, protocol, placement, pull);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Link_time_zero_validates_batch_approval_and_month_then_links_with_signature()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 1);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var pulls = await _scenario.PullsAsync(placement.Id);
        var correctBatch = Assert.Single(protocol.Batches).BatchNumber;
        var testingSection = await new ActionGuardScenarios(fixture).SectionAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var testingDefinition = await arrange.TestDefinitions.SingleAsync(t => t.Code == world.ExtraCode);
            testingDefinition.SectionId = testingSection.Id;
            await arrange.SaveChangesAsync();
        }
        var wrongBatch = await ReleaseSampleAsync(world, testingSection.Id, "Other batch", SampleStatus.Approved);
        var pending = await ReleaseSampleAsync(world, testingSection.Id, correctBatch, SampleStatus.Received);
        var approved = await ReleaseSampleAsync(world, testingSection.Id, correctBatch, SampleStatus.Approved);
        foreach (var id in new[] { wrongBatch, pending })
        {
            var invalid = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pulls[0].Version,
                s => s.Pulls.LinkTimeZeroAsync(pulls[0].Id, new(id, Password), world.Head.Id)));
            Assert.Equal(MessageCodes.StabilityTimeZeroSampleInvalid, invalid.Code);
        }
        var unreadable = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(pulls[0].Version,
            s => s.Pulls.LinkTimeZeroAsync(pulls[0].Id, new(approved, Password), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityAccessDenied, unreadable.Code);
        await using (var denied = fixture.CreateDbContext())
        {
            var scheduled = await denied.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pulls[0].Id);
            Assert.Equal(pulls[0].Version, scheduled.Version);
            Assert.Equal(StabilityPullStatus.Scheduled, scheduled.Status);
            Assert.Null(scheduled.SampleId);
            Assert.Null(scheduled.TimeZeroSignatureId);
            Assert.False(await denied.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
                s.EntityType == nameof(StabilityPull) && s.EntityId == scheduled.Id));
            Assert.False(await denied.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(StabilityPull) && a.EntityId == scheduled.Id.ToString() && a.Action == "Update"));
        }
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = world.Head.Id, SectionId = testingSection.Id, DepartmentId = testingSection.DepartmentId
            });
            await arrange.SaveChangesAsync();
        }
        var nonZero = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pulls[1].Version,
            s => s.Pulls.LinkTimeZeroAsync(pulls[1].Id, new(approved, Password), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, nonZero.Code);
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(pulls[0].Version - 1,
            s => s.Pulls.LinkTimeZeroAsync(pulls[0].Id, new(approved, Password), world.Head.Id)));
        var wrongPassword = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(pulls[0].Version,
            s => s.Pulls.LinkTimeZeroAsync(pulls[0].Id, new(approved, "wrong"), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrongPassword.Code);
        Assert.All(await _scenario.PullsAsync(placement.Id), p => Assert.Equal(StabilityPullStatus.Scheduled, p.Status));
        await _scenario.ActAsync(pulls[0].Version, s => s.Pulls.LinkTimeZeroAsync(pulls[0].Id, new(approved, Password), world.Head.Id));

        await using var check = fixture.CreateDbContext();
        var linked = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pulls[0].Id);
        Assert.Equal(StabilityPullStatus.LinkedTimeZero, linked.Status);
        Assert.Equal(approved, linked.SampleId);
        Assert.Equal(world.Head.Id, linked.PulledByUserId);
        Assert.Equal(When.UtcDateTime, linked.PulledAtUtc);
        Assert.Null(linked.UnitsTaken);
        Assert.Null(linked.LimitSetId);
        Assert.NotEqual(pulls[0].Version, linked.Version);
        Assert.Equal(6, (await InventoryAsync(world, protocol)).UnitsLeft);
        Assert.Equal(3, await check.Samples.AsNoTracking().CountAsync(s => s.ItemId == world.Item.Id));
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == linked.TimeZeroSignatureId);
        Assert.Equal(SignatureMeaning.StabilityTimeZeroLinked, signature.MeaningOfSignature);
        Assert.Equal(world.Head.Id, signature.UserId);
        Assert.Contains($"(v{pulls[0].Version})", signature.Comment);
        await AuditAsync(check, nameof(StabilityPull), linked.Id, world.Head.Id, "Update");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Pull_refuses_a_protocol_test_no_longer_assigned_to_the_product()
    {
        var (world, protocol, placement, pull) = await ArrangeAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var assignment = await arrange.SampleTests.SingleAsync(t => t.ItemId == world.Item.Id && t.TestCode == world.TestCode);
            arrange.SampleTests.Remove(assignment);
            await arrange.SaveChangesAsync();
        }
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ExecuteAsync(world, pull, world.Analyst.Id));
        Assert.Equal(MessageCodes.StabilityExplicitTestsNotAssigned, refused.Code);
        await AssertUnchangedAsync(world, protocol, placement, pull);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Receipt_failure_rolls_back_sample_audit_pull_and_stock()
    {
        var (world, protocol, placement, pull) = await ArrangeAsync();
        var interceptor = new RefusePullCompletion();
        var time = new FixedTime(When);
        await using (var act = fixture.CreateDbContext(interceptor))
        {
            act.ExpectedVersion = pull.Version;
            var error = await Assert.ThrowsAnyAsync<Exception>(() =>
                new StabilityTestServices(act, time).Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), world.Analyst.Id));
            Assert.Contains("Forced pull completion failure", error.ToString());
        }
        Assert.True(interceptor.SawReceipt);
        await AssertUnchangedAsync(world, protocol, placement, pull);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public Task Oos_retest_sample_inherits_pull_and_is_judged_against_protocol_limits() =>
        PostgresCases.RunAsync(new[] { OosRetestSource.NewSample, OosRetestSource.RetainedSample }, AssertRetestLimitsAsync);

    private async Task AssertRetestLimitsAsync(OosRetestSource source)
    {
        var (world, protocol, _, pull) = await ArrangeAsync(stageSpecific: true);
        var seed = new ActionGuardScenarios(fixture);
        var signer = await seed.UserAsync(RoleType.SectionHead,
            [PermissionConstants.StabilityPull, PermissionConstants.StabilityManage], world.Section);
        await using (var arrange = fixture.CreateDbContext())
        {
            var chamber = await arrange.Equipment.SingleAsync(e => e.Id == world.Chamber.Id);
            chamber.CalibrationDueDate = When.UtcDateTime.AddDays(-1);
            await arrange.SaveChangesAsync();
        }
        var completed = await _scenario.ActAsync(pull.Version, s => s.Pulls.PullAsync(pull.Id,
            new(world.Chamber.Id, 2, "Checked the chamber exposure record", Password), signer.Id));
        var sampleId = Assert.IsType<int>(completed.SampleId);
        var reviewer = await seed.ReviewerAsync(world.Section);
        var retestAnalyst = await seed.AnalystAsync(world.Section);
        int orderId;
        int investigationId;
        uint version;
        int expectedSpec;
        await using (var arrange = fixture.CreateDbContext())
        {
            if (!await arrange.CausesOfTesting.AnyAsync(c => c.Name == "Retest"))
                arrange.CausesOfTesting.Add(new CauseOfTesting { Name = "Retest", IsActive = true });
            var order = await arrange.TestOrders.SingleAsync(o => o.SampleId == sampleId);
            orderId = order.Id;
            StartOrder(order, world.Analyst.Id);
            expectedSpec = await arrange.Specifications.AsNoTracking().Where(s => s.StabilityLimitSetId == completed.LimitSetId)
                .Select(s => s.Id).SingleAsync();
            var investigation = new OosInvestigation
            {
                Number = $"STB-{Guid.NewGuid():N}"[..20], SampleId = sampleId, SectionId = world.Section.Id,
                Kind = OosInvestigationKind.Oos, Status = OosInvestigationStatus.AwaitingRetest,
                OpenedAtUtc = When.UtcDateTime, OpenedByUserId = reviewer.Id, TemplateSnapshotJson = "{}"
            };
            arrange.OosInvestigations.Add(investigation);
            await arrange.SaveChangesAsync();
            investigationId = investigation.Id;
            var signature = await new ElectronicSignatureService(arrange).SignAsync(world.Head.Id, Password,
                SignatureMeaning.OosPhaseOneConcluded, nameof(OosInvestigation), investigationId, null, null);
            arrange.OosInvestigationResults.Add(new OosInvestigationResult
            {
                InvestigationId = investigationId, TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime
            });
            await arrange.SaveChangesAsync();
            investigation.PhaseOneSignatureId = signature.Id;
            investigation.PhaseOneSignedAtUtc = signature.SignedAt;
            investigation.PhaseOneSignedByUserId = world.Head.Id;
            await arrange.SaveChangesAsync();
            version = investigation.Version;
        }

        OosRetestPlanDto plan;
        await using (var draft = fixture.CreateDbContext())
            plan = await OosRetestPlanPostgresTests.Service(draft).DraftAsync(investigationId,
                new(source, 1, [orderId], [retestAnalyst.Id], "Use the study limits.", null, 1), version, world.Head.Id);
        await using (var sign = fixture.CreateDbContext())
            await OosRetestPlanPostgresTests.Service(sign).SignAndCreateAsync(plan.Id, Password, plan.InvestigationVersion, world.Head.Id, null);
        await using (var duplicate = fixture.CreateDbContext())
        {
            var sourceSample = await duplicate.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
            duplicate.Samples.Add(new Sample
            {
                ItemId = world.Item.Id, Category = SampleCategory.FinishedProduct, ReferenceNumber = $"D-{Guid.NewGuid():N}"[..20],
                CauseOfTestingId = sourceSample.CauseOfTestingId, ReceivedByUserId = world.Analyst.Id, StabilityPullId = pull.Id
            });
            var error = await Assert.ThrowsAsync<DbUpdateException>(() => duplicate.SaveChangesAsync());
            var postgres = Assert.IsType<PostgresException>(error.InnerException);
            Assert.Equal("23505", postgres.SqlState);
            Assert.Equal("IX_Samples_OriginalStabilityPull", postgres.ConstraintName);
        }
        await using var check = fixture.CreateDbContext();
        var retest = await check.Samples.AsNoTracking().SingleAsync(s => s.OriginSampleId == sampleId);
        Assert.Equal(pull.Id, retest.StabilityPullId);
        var workspace = TestServiceFactory.TestingWorkspace(check, new UserSectionScopeService(check));
        var retestDetails = await workspace.GetSampleAsync(retest.Id, world.Head.Id);
        Assert.NotNull(retestDetails);
        var expectedContext = Assert.IsType<StabilitySampleContext>(retestDetails.Stability);
        Assert.Equal(protocol.Protocol.Id, expectedContext.ProtocolId);
        Assert.Equal(protocol.Protocol.Number, expectedContext.ProtocolNumber);
        Assert.Equal("25-60", expectedContext.ConditionCode);
        Assert.NotEmpty(expectedContext.ConditionLabel);
        Assert.Equal(0, expectedContext.Months);
        Assert.Equal(Assert.Single(protocol.Batches).BatchNumber, expectedContext.BatchNumber);
        Assert.Equal(pull.Id, expectedContext.PullId);
        var summaries = TestServiceFactory.SampleSummary(check);
        Assert.Equal(expectedContext, (await summaries.GetSummaryAsync(sampleId))?.Stability);
        Assert.Equal(expectedContext, (await summaries.GetSummaryAsync(retest.Id))?.Stability);
        var routineId = await ReleaseSampleAsync(world, world.Section.Id, expectedContext.BatchNumber, SampleStatus.Approved);
        var routine = await workspace.GetSampleAsync(routineId, world.Head.Id);
        Assert.NotNull(routine);
        Assert.Null(routine.Stability);
        var routineSummary = await summaries.GetSummaryAsync(routineId);
        Assert.NotNull(routineSummary);
        Assert.Null(routineSummary.Stability);
        Assert.DoesNotContain(retestDetails.Warnings, warning => warning.Contains("expired calibration", StringComparison.Ordinal));
        Assert.Equal(completed.LimitSetId, await SpecificationLookup.LimitSetForSampleAsync(check, retest.Id));
        Assert.Equal(expectedSpec, (await SpecificationLookup.PrimaryAsync(check, retest.Id, world.Item.Id, world.TestCode))?.Id);
        Assert.Equal(1, await check.Samples.AsNoTracking().CountAsync(s => s.StabilityPullId == pull.Id && s.OriginSampleId == null));
        await AuditAsync(check, nameof(Sample), retest.Id, world.Head.Id, "Create");
    }

    private async Task<(World World, StabilityProtocolDetail Protocol, StabilityPlacementResponse Placement, StabilityPull Pull)> ArrangeAsync(bool stageSpecific = false)
    {
        var world = await _scenario.SeedAsync(stageSpecific);
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        return (world, protocol, placement, Assert.Single(await _scenario.PullsAsync(placement.Id)));
    }

    private Task<StabilityPullResponse> ExecuteAsync(World world, StabilityPull pull, int actor, DateTimeOffset? at = null) =>
        _scenario.ActAsync(pull.Version, s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), actor), at);

    private async Task<StabilityInventory> InventoryAsync(World world, StabilityProtocolDetail protocol) =>
        Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id)));

    private async Task AssertUnchangedAsync(World world, StabilityProtocolDetail protocol, StabilityPlacementResponse placement, StabilityPull scheduled)
    {
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == scheduled.Id);
        Assert.Equal(scheduled.Version, row.Version);
        Assert.Equal(StabilityPullStatus.Scheduled, row.Status);
        Assert.Null(row.SampleId);
        Assert.Null(row.LimitSetId);
        Assert.Null(row.UnitsTaken);
        Assert.Null(row.JustificationSignatureId);
        var inventory = await InventoryAsync(world, protocol);
        Assert.Equal(placement.Units, inventory.UnitsLeft);
        Assert.Equal(placement.Version, inventory.Version);
        Assert.False(await check.Samples.AsNoTracking().AnyAsync(s => s.ItemId == world.Item.Id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(StabilityPull)
            && a.EntityId == row.Id.ToString() && a.Action == "Update"));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Sample) && a.UserId == world.Analyst.Id));
    }

    private async Task<int> ReleaseSampleAsync(World world, int testingSectionId, string batch, SampleStatus status)
    {
        var time = new FixedTime(When.AddDays(-1));
        int sampleId;
        await using (var receive = fixture.CreateDbContext(time))
        {
            var cause = await receive.CausesOfTesting.AsNoTracking().Where(c => c.IsActive && !c.RequiresTestSelection)
                .OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();
            var stage = await receive.ProductionStages.AsNoTracking().Where(s => s.Role == ProductionStageRole.Finished)
                .Select(s => s.Name).FirstAsync();
            var receiver = new ProductWorkflowEngine(receive, new ReferenceNumberGenerator(receive, time), time);
            var sample = await receiver.ReceiveAsync(new(world.Item.Id, cause, "2 units", world.Analyst.FullName, batch,
                Guid.NewGuid().ToString("N"), null, null, stage, world.Analyst.Id, [testingSectionId]));
            sampleId = sample.Id;
        }
        if (status == SampleStatus.Approved)
        {
            await using var approve = fixture.CreateDbContext();
            var sample = await approve.Samples.AsTracking().SingleAsync(s => s.Id == sampleId);
            sample.Status = SampleStatus.Approved;
            await approve.SaveChangesAsync();
        }
        return sampleId;
    }

    private static void StartOrder(TestOrder order, int actor)
    {
        order.AssignedAnalystId = actor;
        order.CurrentStep = WorkflowStep.Running;
        order.Status = ApprovalStatus.InProgress;
    }

    private async Task RecordAsync(World world, int orderId, int specificationId)
    {
        var time = new FixedTime(When);
        await using var act = fixture.CreateDbContext(time);
        var services = new StabilityTestServices(act, time);
        await TestServiceFactory.TestWorkflow(act, services.Signatures, clock: services.Clock)
            .RecordMeasurementResultAsync(orderId, new MeasurementPayload(When.UtcDateTime, null,
                [new MeasurementParameterInput(specificationId, [7m])], Password, "Study reading"), world.Analyst.Id);
    }

    private sealed class RefusePullCompletion : DbCommandInterceptor
    {
        public bool SawReceipt { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("INSERT INTO \"Samples\"", StringComparison.Ordinal))
                SawReceipt = true;
            if (SawReceipt && command.CommandText.Contains("UPDATE \"StabilityPulls\"", StringComparison.Ordinal)
                && command.CommandText.Contains("\"SampleId\" =", StringComparison.Ordinal))
                throw new InvalidOperationException("Forced pull completion failure");
            return ValueTask.FromResult(result);
        }
    }
}
