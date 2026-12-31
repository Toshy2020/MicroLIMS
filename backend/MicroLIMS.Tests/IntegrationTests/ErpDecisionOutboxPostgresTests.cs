using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Validators;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ErpDecisionOutboxPostgresTests(PostgresTestFixture fixture)
{
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public Task Approved_decision_writes_three_messages() => AssertDecisionAsync(ApprovalDecision.Approve, SampleStatus.Approved, "A");

    [PostgresFact]
    public Task Rejected_decision_writes_three_messages() => AssertDecisionAsync(ApprovalDecision.Reject, SampleStatus.Rejected, "R");

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Results_exclude_superseded_invalidated_and_unmapped_parameters()
    {
        var section = await _scenarios.SectionAsync();
        var otherSection = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id, orders: 4);
        var mapped = seed.Orders[0];
        var unmapped = seed.Orders[1];
        var superseded = seed.Orders[2];
        var invalidated = seed.Orders[3];
        foreach (var order in seed.Orders)
            await _scenarios.AnalysisAsync(order.Id, analyst);
        await using (var arrange = fixture.CreateDbContext())
        {
            var parameter = await arrange.ParameterResults.SingleAsync(r => r.TestOrderId == mapped.Id);
            parameter.SpecLimit = "<= 3.0";
            await arrange.SaveChangesAsync();
        }
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.ErpCharacteristicMappings.AddRange(
                new ErpCharacteristicMapping { TestCode = mapped.TestCode, Characteristic = "default" },
                new ErpCharacteristicMapping { TestCode = mapped.TestCode, ParameterName = "Result", Characteristic = "mapped" },
                new ErpCharacteristicMapping { TestCode = superseded.TestCode, ParameterName = "Result", Characteristic = "superseded" },
                new ErpCharacteristicMapping { TestCode = invalidated.TestCode, ParameterName = "Result", Characteristic = "invalidated" });
            (await arrange.TestOrders.SingleAsync(o => o.Id == superseded.Id)).IsSuperseded = true;
            // A completed investigation in another section does not block this section's decision.
            var investigation = new OosInvestigation
            {
                SampleId = seed.Sample.Id, SectionId = otherSection.Id, Kind = OosInvestigationKind.Oos,
                Number = $"I{Guid.NewGuid():N}"[..20], Status = OosInvestigationStatus.Concluded,
                Conclusion = OosConclusion.Invalidated, OpenedAtUtc = ActionGuardScenarios.Now,
                OpenedByUserId = reviewer.Id, TemplateSnapshotJson = "{}"
            };
            arrange.OosInvestigations.Add(investigation);
            await arrange.SaveChangesAsync();
            arrange.OosInvestigationResults.Add(new OosInvestigationResult
            {
                InvestigationId = investigation.Id, TestOrderId = invalidated.Id, IsInvalidated = true
            });
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, seed.Sample.Id, head.Id, section.Id);

        await using var verify = fixture.CreateDbContext();
        var messages = await MessagesAsync(verify, seed.Sample.Id);
        using var payload = JsonDocument.Parse(messages[1].PayloadJson);
        var result = Assert.Single(payload.RootElement.GetProperty("results").EnumerateArray());
        Assert.Equal("mapped", result.GetProperty("characteristic").GetString());
        Assert.Equal("2.5", result.GetProperty("value").GetString());
        Assert.Equal("%", result.GetProperty("unit").GetString());
        Assert.Equal("<= 3.0", result.GetProperty("specLimit").GetString());
        Assert.Equal(nameof(ResultStatus.WithinLimits), result.GetProperty("conformance").GetString());
        await using var monitor = fixture.CreateDbContext();
        Assert.Equal(new UnmappedErpResult(unmapped.Id, unmapped.TestCode, "Result"),
            Assert.Single(await ErpHook(monitor).GetUnmappedResultsAsync(seed.Sample.Id)));
    }

    [PostgresFact]
    public async Task Closing_after_another_section_rejected_fires_hook()
    {
        var section = await _scenarios.SectionAsync();
        var other = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section, other);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await _scenarios.AddSectionAsync(seed, other, ApprovalStatus.Pending, WorkflowStep.Waiting,
            SectionSignoffStatus.InTesting);
        await LinkAsync(seed.Sample.Id, SampleStatus.Rejected, "R");

        await using (var reject = fixture.CreateDbContext())
            await DecideAsync(reject, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Reject);
        await using (var verifyBeforeClosure = fixture.CreateDbContext())
            Assert.Empty(await MessagesAsync(verifyBeforeClosure, seed.Sample.Id));
        await using (var close = fixture.CreateDbContext())
            await new SectionClosureService(close, TestServiceFactory.ReviewGate(close), new UserSectionScopeService(close), Approval(close))
                .CloseTestingAsync(seed.Sample.Id, other.Id, head.Id, ActionGuardScenarios.Password, "Other lab rejected", null);

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, seed.Sample.Id, head.Id, SampleStatus.Rejected);
        Assert.Equal(3, (await MessagesAsync(verify, seed.Sample.Id)).Count);
    }

    [PostgresFact]
    public async Task Resolving_a_retest_fires_hook_for_erp_origin_only()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var origin = await _scenarios.SampleAsync(section, SampleStatus.RetestRequested, ApprovalStatus.Reviewed,
            WorkflowStep.Reviewed, SectionSignoffStatus.RetestRequested, reviewer.Id);
        var retest = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await LinkAsync(origin.Sample.Id, SampleStatus.Approved, "A");

        await using (var arrange = fixture.CreateDbContext())
        {
            (await arrange.Samples.SingleAsync(s => s.Id == retest.Sample.Id)).OriginSampleId = origin.Sample.Id;
            (await arrange.SampleSectionSignoffs.SingleAsync(s => s.SampleId == origin.Sample.Id)).ApprovalDecision =
                ApprovalDecision.RetestRetainedSample;
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, retest.Sample.Id, head.Id, section.Id);

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, origin.Sample.Id, head.Id, SampleStatus.Approved);
        await AssertPersistedDecisionAsync(verify, retest.Sample.Id, head.Id, SampleStatus.Approved);
        Assert.Equal(3, (await MessagesAsync(verify, origin.Sample.Id)).Count);
        Assert.Empty(await MessagesAsync(verify, retest.Sample.Id));
    }

    [PostgresFact]
    public async Task Rolled_back_decision_leaves_no_outbox_rows()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");
        await using (var act = fixture.CreateDbContext())
        {
            var fail = new FailingHook(act);
            await Assert.ThrowsAsync<DecisionFailure>(() => Approval(act, null, fail).DecideAsync(seed.Sample.Id,
                head.Id, ActionGuardScenarios.Password, ApprovalDecision.Approve, "Rollback", null, sectionId: section.Id));
            Assert.Equal(3, fail.SavedMessages);
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Empty(await MessagesAsync(verify, seed.Sample.Id));
        Assert.Equal(SampleStatus.UnderApproval, await verify.Samples.AsNoTracking()
            .Where(s => s.Id == seed.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Sample)
            && a.EntityId == seed.Sample.Id.ToString() && a.UserId == head.Id && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Missing_certificate_holds_only_certificate_and_alerts_qa_and_administrator()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, []);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, seed.Sample.Id, head.Id, section.Id, storage: new FailingStorage());

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, seed.Sample.Id, head.Id, SampleStatus.Approved);
        var messages = await MessagesAsync(verify, seed.Sample.Id);
        Assert.Equal(new[] { IntegrationOutboxStatus.Pending, IntegrationOutboxStatus.Pending, IntegrationOutboxStatus.Held },
            messages.Select(m => m.Status));
        Assert.NotEmpty(messages[2].HeldReason ?? "");
        Assert.Null(messages[2].AttachmentStorageKey);
        var users = await verify.NotificationLogs.AsNoTracking().Where(n => n.SampleId == seed.Sample.Id &&
            n.Type == "ErpDecisionMessageHeld").Select(n => n.UserId).ToListAsync();
        Assert.Contains(qa.Id, users);
        Assert.Contains(fixture.SeededUserId, users);
    }

    [PostgresFact]
    public async Task Finished_product_expected_receipt_requires_stage_and_grade_and_persists_supplied_values()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);

        int customerId;
        await using (var arrange = fixture.CreateDbContext(Clock))
        {
            var customer = new Customer { Code = $"C-{Guid.NewGuid():N}".ToUpperInvariant(), Name = "Expected receipt customer" };
            arrange.Customers.Add(customer);
            await arrange.SaveChangesAsync();
            customerId = customer.Id;
        }

        var baseRequest = new ReceiveFromExpectedRequest("10 g", "", seed.CauseId, CustomerId: customerId);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, baseRequest, MessageCodes.ReceivingValidationFailed);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, baseRequest with { SampleQuantity = " " },
            MessageCodes.ErpExpectedSampleQuantityRequired);
        baseRequest = baseRequest with { SampledBy = "Laboratory sampler" };
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, baseRequest, MessageCodes.ReceivingProductionStageRequired);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, ReceiptWithDetails(null), MessageCodes.ReceivingGradeRequired);

        int sampleId;
        await using (var act = fixture.CreateDbContext(Clock))
            sampleId = (await Receiving(act).ReceiveAsync(seed.Id, ReceiptWithDetails("USP"), analyst.Id)).Id;

        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, baseRequest, MessageCodes.ErpExpectedSampleAlreadyReceived);

        await using var verify = fixture.CreateDbContext();
        var received = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == seed.Id);
        var sample = await verify.Samples.AsNoTracking().Include(s => s.TestOrders).SingleAsync(s => s.Id == sampleId);
        Assert.Equal(ExpectedSampleStatus.Received, received.Status);
        Assert.Equal(sample.Id, received.SampleId);
        Assert.Equal(Clock.GetUtcNow().UtcDateTime, received.ReceivedAtUtc);
        Assert.NotEqual(seed.Version, received.Version);
        Assert.Equal(SampleStatus.Received, sample.Status);
        Assert.Equal(received.Id, sample.ExpectedSampleId);
        Assert.Equal(received.InspectionLotNumber, sample.InspectionLotNumber);
        Assert.Equal(received.ItemId, sample.ItemId);
        Assert.Equal(customerId, received.CustomerId);
        Assert.Equal(customerId, sample.CustomerId);
        Assert.Equal(received.BatchNumber, sample.BatchNumber);
        Assert.Equal(received.ControlNumber, sample.ControlNumber);
        Assert.Equal(received.MfgDate, sample.MfgDate);
        Assert.Equal(received.ExpDate, sample.ExpDate);
        Assert.Equal(analyst.Id, sample.ReceivedByUserId);
        Assert.Equal(seed.CauseId, sample.CauseOfTestingId);
        Assert.Equal(seed.Stage, sample.ProductionStage);
        Assert.Equal("USP", sample.Grade);
        Assert.Equal("10 g", sample.SampleQuantity);
        Assert.Equal("Laboratory sampler", sample.SampledBy);
        Assert.Equal(section.Id, Assert.Single(sample.TestOrders).SectionId);
        Assert.Equal(sampleId, await verify.Samples.AsNoTracking().Where(s => s.ExpectedSampleId == seed.Id)
            .Select(s => s.Id).SingleAsync());

        await AssertAuditChangeAsync(verify, nameof(ExpectedSample), seed.Id, analyst.Id, nameof(ExpectedSample.Status),
            (int)ExpectedSampleStatus.Expected, (int)ExpectedSampleStatus.Received);
        await AssertAuditChangeAsync(verify, nameof(ExpectedSample), seed.Id, analyst.Id, nameof(ExpectedSample.SampleId), null, sampleId);
        await AssertAuditChangeAsync(verify, nameof(Sample), sampleId, analyst.Id, nameof(Sample.ExpectedSampleId), null, seed.Id);
        await AssertAuditChangeAsync(verify, nameof(ExpectedSample), seed.Id, analyst.Id, nameof(ExpectedSample.CustomerId), null, customerId);
        var createAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(Sample) &&
            a.SampleId == sampleId && a.UserId == analyst.Id && a.Action == "Create");
        using var created = JsonDocument.Parse(Assert.IsType<string>(createAudit.NewValue));
        Assert.Equal(customerId, created.RootElement.GetProperty(nameof(Sample.CustomerId)).GetInt32());

        ReceiveFromExpectedRequest ReceiptWithDetails(string? grade) =>
            baseRequest with { ProductionStage = seed.Stage, Grade = grade };
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RCV-018")]
    public async Task Expected_receipt_without_quantity_or_with_expiry_not_after_manufacturing_leaves_the_lot_waiting()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);
        var request = new ReceiveFromExpectedRequest("10 g", "Laboratory sampler", seed.CauseId,
            ProductionStage: seed.Stage, Grade: "USP");

        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, request with { SampleQuantity = "" },
            MessageCodes.ErpExpectedSampleQuantityRequired);
        await _scenarios.UpdateAsync<ExpectedSample>(seed.Id, e => e.ExpDate = e.MfgDate);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, request, MessageCodes.ReceivingExpiryNotAfterManufacturing);

        await using var verify = fixture.CreateDbContext();
        var lot = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == seed.Id);
        Assert.Equal(ExpectedSampleStatus.Expected, lot.Status);
        Assert.Null(lot.SampleId);
        Assert.False(await verify.Samples.AsNoTracking().AnyAsync(s => s.ExpectedSampleId == seed.Id));
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(ExpectedSample) && a.EntityId == seed.Id.ToString() && a.UserId == analyst.Id));
    }

    [PostgresFact]
    public async Task Expected_samples_total_counts_only_waiting_lots_in_the_readers_scope()
    {
        var own = await _scenarios.SectionAsync();
        var other = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(own);
        var outsider = await _scenarios.AnalystAsync(await _scenarios.SectionAsync());
        var first = await SeedExpectedAsync(own);
        var second = await SeedExpectedAsync(own);
        var third = await SeedExpectedAsync(own);
        await SeedExpectedAsync(other);
        var cancelled = await SeedExpectedAsync(own);
        await _scenarios.UpdateAsync<ExpectedSample>(cancelled.Id, e => e.Status = ExpectedSampleStatus.Cancelled);

        await using var read = fixture.CreateDbContext();
        var page1 = await Receiving(read).ListAsync(analyst.Id, pageSize: 2);
        var page2 = await Receiving(read).ListAsync(analyst.Id, page: 2, pageSize: 2);
        Assert.Equal([first.Id, second.Id], page1.Items.Select(e => e.Id));
        Assert.Equal(third.Id, Assert.Single(page2.Items).Id);
        Assert.Equal(3, page1.TotalCount);
        Assert.Equal(3, page2.TotalCount);
        Assert.Equal(2, page1.TotalPages);
        Assert.Equal(100, (await Receiving(read).ListAsync(analyst.Id, pageSize: 1000)).PageSize);

        var empty = await Receiving(read).ListAsync(outsider.Id);
        Assert.Empty(empty.Items);
        Assert.Equal(0, empty.TotalCount);
    }

    [PostgresFact]
    public async Task Expected_receipts_are_scoped_and_cancelled_lots_are_refused()
    {
        var own = await _scenarios.SectionAsync();
        var other = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(own);
        var viewer = await _scenarios.OutsiderAsync(RoleType.Analyst, []);
        var visible = await SeedExpectedAsync(own);
        var hidden = await SeedExpectedAsync(other);
        var cancelled = await SeedExpectedAsync(own);
        await _scenarios.UpdateAsync<ExpectedSample>(cancelled.Id, e => e.Status = ExpectedSampleStatus.Cancelled);

        await using (var read = fixture.CreateDbContext())
        {
            var lots = await Receiving(read).ListAsync(analyst.Id, pageSize: 0);
            Assert.Equal(visible.Id, Assert.Single(lots.Items).Id);
            Assert.Equal(1, lots.TotalCount);
            var all = (await Receiving(read).ListAsync(viewer.Id, pageSize: 100)).Items;
            Assert.Contains(all, e => e.Id == visible.Id);
            Assert.Contains(all, e => e.Id == hidden.Id);
            Assert.DoesNotContain(all, e => e.Id == cancelled.Id);
        }

        var request = new ReceiveFromExpectedRequest("10 g", "Laboratory sampler", hidden.CauseId);
        await AssertReceiptRefusalAsync(hidden.Id, analyst.Id, request, MessageCodes.ErpExpectedSampleOutsideScope);
        await AssertReceiptRefusalAsync(visible.Id, viewer.Id, request, MessageCodes.ErpExpectedSampleOutsideScope);
        await AssertReceiptRefusalAsync(visible.Id, analyst.Id, request with { TargetSectionIds = [other.Id] },
            MessageCodes.ErpExpectedSampleOutsideScope);
        await AssertReceiptRefusalAsync(cancelled.Id, analyst.Id, request, MessageCodes.ErpExpectedSampleCancelled);

        await using var verify = fixture.CreateDbContext();
        foreach (var id in new[] { visible.Id, hidden.Id, cancelled.Id })
        {
            var row = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == id);
            Assert.Null(row.SampleId);
            Assert.Equal(id == cancelled.Id ? ExpectedSampleStatus.Cancelled : ExpectedSampleStatus.Expected, row.Status);
            Assert.False(await verify.Samples.AsNoTracking().AnyAsync(s => s.ExpectedSampleId == id));
            Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(ExpectedSample) && a.EntityId == id.ToString() && a.UserId == analyst.Id));
        }
    }

    [PostgresFact]
    public async Task Concurrent_receipts_create_only_one_sample()
    {
        var section = await _scenarios.SectionAsync();
        var first = await _scenarios.AnalystAsync(section);
        var second = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);
        var request = new ReceiveFromExpectedRequest("10 g", "Laboratory sampler", seed.CauseId,
            ProductionStage: seed.Stage, Grade: "USP");

        var barrier = new ConcurrentClaimBarrier();
        var attempts = await Task.WhenAll(ReceiveAsync(first.Id), ReceiveAsync(second.Id));
        var success = Assert.Single(attempts, a => a.SampleId != null);
        var refused = Assert.Single(attempts, a => a.SampleId == null);
        Assert.Equal(MessageCodes.ErpExpectedSampleAlreadyReceived, refused.ErrorCode);

        await using var verify = fixture.CreateDbContext();
        var lot = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == seed.Id);
        var sample = await verify.Samples.AsNoTracking().SingleAsync(s => s.ExpectedSampleId == seed.Id);
        Assert.Equal(ExpectedSampleStatus.Received, lot.Status);
        Assert.Equal(success.SampleId, lot.SampleId);
        Assert.Equal(success.SampleId, sample.Id);
        Assert.Equal(success.UserId, sample.ReceivedByUserId);
        await AssertAuditChangeAsync(verify, nameof(ExpectedSample), seed.Id, success.UserId, nameof(ExpectedSample.Status),
            (int)ExpectedSampleStatus.Expected, (int)ExpectedSampleStatus.Received);
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(ExpectedSample) && a.EntityId == seed.Id.ToString() && a.UserId == refused.UserId));

        async Task<(int UserId, int? SampleId, string? ErrorCode)> ReceiveAsync(int userId)
        {
            await using var act = fixture.CreateDbContext(barrier);
            try
            {
                var received = await Receiving(act).ReceiveAsync(seed.Id, request, userId);
                return (userId, received.Id, null);
            }
            catch (BusinessRuleException failure)
            {
                return (userId, null, failure.Code);
            }
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Inactive_decision_mapping_holds_usage_decision_and_alerts()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");
        int mappingId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var mapping = await arrange.ErpDecisionMappings.SingleAsync(m => m.Decision == "Approved");
            mappingId = mapping.Id;
            mapping.IsActive = false;
            await arrange.SaveChangesAsync();
        }

        try
        {
            await using (var act = fixture.CreateDbContext())
                await DecideAsync(act, seed.Sample.Id, head.Id, section.Id);

            await using var verify = fixture.CreateDbContext();
            await AssertPersistedDecisionAsync(verify, seed.Sample.Id, head.Id, SampleStatus.Approved);
            var messages = await MessagesAsync(verify, seed.Sample.Id);
            Assert.Equal(new[] { IntegrationOutboxStatus.Held, IntegrationOutboxStatus.Pending, IntegrationOutboxStatus.Pending },
                messages.Select(m => m.Status));
            Assert.Contains("mapping", messages[0].HeldReason ?? "");
            Assert.True(await verify.NotificationLogs.AsNoTracking().AnyAsync(n => n.SampleId == seed.Sample.Id &&
                n.Type == "ErpDecisionMessageHeld" && n.UserId == fixture.SeededUserId));
        }
        finally
        {
            await _scenarios.UpdateAsync<ErpDecisionMapping>(mappingId, m => m.IsActive = true);
        }
    }

    [PostgresFact]
    public async Task Expected_lot_without_control_number_accepts_supplied_control_number_and_refuses_blank_or_conflict()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var withoutControl = await SeedExpectedAsync(section, includeControlNumber: false);
        var withControl = await SeedExpectedAsync(section, includeControlNumber: true);

        var missingControlRequest = new ReceiveFromExpectedRequest(
            "10 g", "Laboratory sampler", withoutControl.CauseId,
            ProductionStage: withoutControl.Stage, Grade: "USP");
        await AssertReceiptRefusalAsync(withoutControl.Id, analyst.Id, missingControlRequest, MessageCodes.ReceivingValidationFailed);

        await using (var verifyRefused = fixture.CreateDbContext())
        {
            var lot = await verifyRefused.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == withoutControl.Id);
            Assert.Equal(ExpectedSampleStatus.Expected, lot.Status);
            Assert.Null(lot.SampleId);
            Assert.False(await verifyRefused.Samples.AsNoTracking().AnyAsync(s => s.ExpectedSampleId == withoutControl.Id));
            Assert.False(await verifyRefused.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(ExpectedSample) && a.EntityId == withoutControl.Id.ToString() && a.UserId == analyst.Id));
        }

        int sampleId;
        await using (var act = fixture.CreateDbContext(Clock))
            sampleId = (await Receiving(act).ReceiveAsync(withoutControl.Id, missingControlRequest with { ControlNumber = "C-MANUAL-01" }, analyst.Id)).Id;

        await using (var verifyReceived = fixture.CreateDbContext())
        {
            var lot = await verifyReceived.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == withoutControl.Id);
            var sample = await verifyReceived.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
            Assert.Equal(ExpectedSampleStatus.Received, lot.Status);
            Assert.Equal(sampleId, lot.SampleId);
            Assert.Equal("C-MANUAL-01", sample.ControlNumber);
            Assert.Equal(withoutControl.Id, sample.ExpectedSampleId);
            Assert.Equal(lot.InspectionLotNumber, sample.InspectionLotNumber);
            await AssertAuditChangeAsync(verifyReceived, nameof(ExpectedSample), withoutControl.Id, analyst.Id,
                nameof(ExpectedSample.Status), (int)ExpectedSampleStatus.Expected, (int)ExpectedSampleStatus.Received);
            await AssertAuditChangeAsync(verifyReceived, nameof(ExpectedSample), withoutControl.Id, analyst.Id,
                nameof(ExpectedSample.SampleId), null, sampleId);
            await AssertAuditChangeAsync(verifyReceived, nameof(Sample), sampleId, analyst.Id,
                nameof(Sample.ExpectedSampleId), null, withoutControl.Id);
            Assert.True(await verifyReceived.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(Sample) && a.EntityId == sampleId.ToString() && a.UserId == analyst.Id && a.Action == "Create"));
        }

        var conflictRequest = new ReceiveFromExpectedRequest(
            "10 g", "Laboratory sampler", withControl.CauseId,
            ProductionStage: withControl.Stage, Grade: "USP", ControlNumber: "C-CONFLICT-99");
        await AssertReceiptRefusalAsync(withControl.Id, analyst.Id, conflictRequest, MessageCodes.ErpExpectedSampleControlNumberConflict);

        await using (var verifyConflict = fixture.CreateDbContext())
        {
            var lot = await verifyConflict.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == withControl.Id);
            Assert.Equal(ExpectedSampleStatus.Expected, lot.Status);
            Assert.Null(lot.SampleId);
            Assert.False(await verifyConflict.Samples.AsNoTracking().AnyAsync(s => s.ExpectedSampleId == withControl.Id));
            Assert.False(await verifyConflict.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(ExpectedSample) && a.EntityId == withControl.Id.ToString() && a.UserId == analyst.Id));
        }
    }

    [PostgresFact]
    public async Task Finalising_same_erp_sample_twice_writes_only_three_outbox_rows()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var act1 = fixture.CreateDbContext())
            await DecideAsync(act1, seed.Sample.Id, head.Id, section.Id);

        List<Guid> initialGuids;
        await using (var check1 = fixture.CreateDbContext())
        {
            var initial = await MessagesAsync(check1, seed.Sample.Id);
            Assert.Equal(3, initial.Count);
            initialGuids = initial.Select(m => m.MessageGuid).ToList();
        }

        var logger = new CapturingLogger<ErpFinalDecisionHook>();
        await using (var act2 = fixture.CreateDbContext())
        {
            var sample = await act2.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            var archive = await act2.ArchivedRecords.AsNoTracking().SingleOrDefaultAsync(a =>
                a.EntityId == seed.Sample.Id && a.EntityType == "Sample");
            await ErpHook(act2, logger).OnFinalDecisionAsync(sample, archive, default);
            await act2.SaveChangesAsync();
        }

        await using var verify = fixture.CreateDbContext();
        var after = await MessagesAsync(verify, seed.Sample.Id);
        Assert.Equal(3, after.Count);
        Assert.Equal(initialGuids, after.Select(m => m.MessageGuid).ToList());
        Assert.Contains(logger.Warnings, w => w.Contains(seed.Sample.Id.ToString()));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task No_mapped_results_holds_results_message_and_alerts()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, []);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await _scenarios.AnalysisAsync(seed.Orders[0].Id, analyst);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, seed.Sample.Id, head.Id, section.Id);

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, seed.Sample.Id, head.Id, SampleStatus.Approved);
        var messages = await MessagesAsync(verify, seed.Sample.Id);
        Assert.Equal(new[] { IntegrationOutboxStatus.Pending, IntegrationOutboxStatus.Held, IntegrationOutboxStatus.Pending },
            messages.Select(m => m.Status));
        Assert.Contains(MessageCodes.ErpResultsNoMappedResults, messages[1].HeldReason ?? "");
        var alerts = await verify.NotificationLogs.AsNoTracking()
            .Where(n => n.SampleId == seed.Sample.Id && n.Type == "ErpDecisionMessageHeld")
            .ToListAsync();
        Assert.Contains(alerts, a => a.UserId == qa.Id && a.Message.Contains(MessageCodes.ErpResultsNoMappedResults));
        Assert.Contains(alerts, a => a.UserId == fixture.SeededUserId && a.Message.Contains(MessageCodes.ErpResultsNoMappedResults));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Duplicate_characteristic_holds_results_message_and_alerts()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, []);
        var sharedCode = await _scenarios.TestDefinitionAsync(section, WorkflowType.Titration);
        var origin = await _scenarios.UnderApprovalAsync(section, reviewer.Id, testCode: sharedCode);
        var child1 = await _scenarios.UnderApprovalAsync(section, reviewer.Id, testCode: sharedCode);
        var child2 = await _scenarios.UnderApprovalAsync(section, reviewer.Id, testCode: sharedCode);
        await _scenarios.AnalysisAsync(child1.Orders[0].Id, analyst);
        await _scenarios.AnalysisAsync(child2.Orders[0].Id, analyst);
        await LinkAsync(origin.Sample.Id, SampleStatus.Approved, "A");

        const string dupCharacteristic = "CH-DUP-01";
        await using (var arrange = fixture.CreateDbContext())
        {
            var originSample = await arrange.Samples.SingleAsync(s => s.Id == origin.Sample.Id);
            originSample.OosGroupCode = $"OOS-{Guid.NewGuid():N}"[..16];
            (await arrange.TestOrders.SingleAsync(o => o.Id == origin.Orders[0].Id)).IsSuperseded = true;
            (await arrange.Samples.SingleAsync(s => s.Id == child1.Sample.Id)).OriginSampleId = origin.Sample.Id;
            (await arrange.Samples.SingleAsync(s => s.Id == child2.Sample.Id)).OriginSampleId = origin.Sample.Id;
            arrange.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
            {
                TestCode = sharedCode, ParameterName = "Result", Characteristic = dupCharacteristic
            });
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, origin.Sample.Id, head.Id, section.Id);

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, origin.Sample.Id, head.Id, SampleStatus.Approved);
        var messages = await MessagesAsync(verify, origin.Sample.Id);
        Assert.Equal(new[] { IntegrationOutboxStatus.Pending, IntegrationOutboxStatus.Held, IntegrationOutboxStatus.Pending },
            messages.Select(m => m.Status));
        Assert.Contains(MessageCodes.ErpResultsDuplicateCharacteristic, messages[1].HeldReason ?? "");
        Assert.Contains(dupCharacteristic, messages[1].HeldReason ?? "");
        var alerts = await verify.NotificationLogs.AsNoTracking()
            .Where(n => n.SampleId == origin.Sample.Id && n.Type == "ErpDecisionMessageHeld")
            .ToListAsync();
        Assert.Contains(alerts, a => a.UserId == qa.Id && a.Message.Contains(dupCharacteristic));
        Assert.Contains(alerts, a => a.UserId == fixture.SeededUserId && a.Message.Contains(dupCharacteristic));
    }

    [PostgresFact]
    public async Task Held_message_without_active_qa_or_admin_recipient_logs_warning()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var reviewer = await _scenarios.ReviewerAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        var (lot, _) = await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        List<int> deactivatedUserIds;
        await using (var arrange = fixture.CreateDbContext())
        {
            var recipients = await arrange.Users
                .Where(u => u.IsActive && u.Role != null && u.Role.IsActive
                    && (u.Role.Type == RoleType.Qa || u.Role.Type == RoleType.SystemAdministrator))
                .ToListAsync();
            deactivatedUserIds = recipients.Select(u => u.Id).ToList();
            foreach (var user in recipients)
                user.IsActive = false;
            await arrange.SaveChangesAsync();
        }

        var logger = new CapturingLogger<ErpFinalDecisionHook>();
        try
        {
            await using (var act = fixture.CreateDbContext())
                await DecideAsync(act, seed.Sample.Id, head.Id, section.Id, logger: logger);
        }
        finally
        {
            if (deactivatedUserIds.Count > 0)
            {
                await using var restore = fixture.CreateDbContext();
                var users = await restore.Users.Where(u => deactivatedUserIds.Contains(u.Id)).ToListAsync();
                foreach (var user in users)
                    user.IsActive = true;
                await restore.SaveChangesAsync();
            }
        }

        await using var verify = fixture.CreateDbContext();
        var messages = await MessagesAsync(verify, seed.Sample.Id);
        Assert.Equal(IntegrationOutboxStatus.Held, messages[1].Status);
        Assert.False(await verify.NotificationLogs.AsNoTracking().AnyAsync(n =>
            n.SampleId == seed.Sample.Id && n.Type == "ErpDecisionMessageHeld"));
        Assert.Contains(logger.Warnings, w => w.Contains(seed.Sample.Id.ToString()) && w.Contains(lot));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Corrected_dates_go_to_the_sample_with_the_reason_and_the_expected_record_keeps_sap_values()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);
        var mfg = new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc);
        // SAP sent an expiry equal to the manufacturing date.
        await _scenarios.UpdateAsync<ExpectedSample>(seed.Id, e => { e.MfgDate = mfg; e.ExpDate = mfg; });
        var request = new ReceiveFromExpectedRequest("10 g", "Laboratory sampler", seed.CauseId,
            ProductionStage: seed.Stage, Grade: "USP");
        var corrected = mfg.AddYears(2);

        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, request, MessageCodes.ReceivingExpiryNotAfterManufacturing);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, request with { ExpDate = corrected },
            MessageCodes.ErpExpectedSampleDateReasonRequired);
        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, request with { ExpDate = corrected, DateCorrectionReason = "  " },
            MessageCodes.ErpExpectedSampleDateReasonRequired);

        int sampleId;
        await using (var act = fixture.CreateDbContext(Clock))
            sampleId = (await Receiving(act).ReceiveAsync(seed.Id,
                request with { MfgDate = mfg, ExpDate = corrected, DateCorrectionReason = " Label on the drum " }, analyst.Id)).Id;

        await using var verify = fixture.CreateDbContext();
        var sample = await verify.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal((mfg, corrected), (sample.MfgDate!.Value, sample.ExpDate!.Value));
        var lot = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == seed.Id);
        Assert.Equal((mfg, mfg), (lot.MfgDate!.Value, lot.ExpDate!.Value));
        var audit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes).SingleAsync(a =>
            a.ActionCode == ExpectedSampleService.DatesCorrectedActionCode && a.EntityId == sampleId.ToString());
        Assert.Equal(analyst.Id, audit.UserId);
        Assert.Equal("Label on the drum", audit.Reason);
        // Only the date that differs is recorded, old and new.
        var change = Assert.Single(audit.Changes);
        Assert.Equal(("Exp Date", "2026-03-01", "2028-03-01"), (change.FieldName, change.PreviousValue, change.NewValue));
    }

    [PostgresFact]
    public async Task Dates_equal_to_sap_need_no_reason_and_leave_no_correction_entry()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);

        int sampleId;
        await using (var act = fixture.CreateDbContext(Clock))
            sampleId = (await Receiving(act).ReceiveAsync(seed.Id, new ReceiveFromExpectedRequest("10 g", "Laboratory sampler",
                seed.CauseId, ProductionStage: seed.Stage, Grade: "USP",
                MfgDate: ActionGuardScenarios.Now.AddDays(-5).Date), analyst.Id)).Id;

        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == ExpectedSampleService.DatesCorrectedActionCode && a.EntityId == sampleId.ToString()));
    }

    [PostgresFact]
    public async Task Expected_receipt_refuses_a_switched_off_cause_and_leaves_the_lot_waiting()
    {
        var section = await _scenarios.SectionAsync();
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await SeedExpectedAsync(section);
        await _scenarios.UpdateAsync<CauseOfTesting>(seed.CauseId, c => c.IsActive = false);

        await AssertReceiptRefusalAsync(seed.Id, analyst.Id, new ReceiveFromExpectedRequest("10 g", "Laboratory sampler",
            seed.CauseId, ProductionStage: seed.Stage, Grade: "USP"), MessageCodes.MonitoringReceiptCauseInactive);

        await using var verify = fixture.CreateDbContext();
        var lot = await verify.ExpectedSamples.AsNoTracking().SingleAsync(e => e.Id == seed.Id);
        Assert.Equal(ExpectedSampleStatus.Expected, lot.Status);
        Assert.Null(lot.SampleId);
    }

    private async Task AssertReceiptRefusalAsync(int expectedId, int userId, ReceiveFromExpectedRequest request, string code)
    {
        await using var act = fixture.CreateDbContext(Clock);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => Receiving(act).ReceiveAsync(expectedId, request, userId));
        Assert.Equal(code, error.Code);
    }

    private static async Task AssertAuditChangeAsync(MicroLimsDbContext verify, string entity, int id, int userId,
        string property, int? before, int after)
    {
        var audits = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == entity &&
            a.EntityId == id.ToString() && a.UserId == userId && a.Action == "Update").ToListAsync();
        Assert.Contains(audits, audit =>
        {
            using var oldValues = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
            using var newValues = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
            return oldValues.RootElement.TryGetProperty(property, out var previous)
                && (before is null ? previous.ValueKind == JsonValueKind.Null : previous.GetInt32() == before)
                && newValues.RootElement.TryGetProperty(property, out var current)
                && current.ValueKind == JsonValueKind.Number && current.GetInt32() == after;
        });
    }

    private async Task<(int Id, int CauseId, string Stage, uint Version)> SeedExpectedAsync(
        DocumentSection section, bool includeControlNumber = true)
    {
        var code = await _scenarios.TestDefinitionAsync(section, WorkflowType.Titration);
        var tag = Guid.NewGuid().ToString("N")[..12];
        await using var arrange = fixture.CreateDbContext();
        var item = new Item { Code = tag, Name = "Expected product", Category = SampleCategory.FinishedProduct, IsActive = true };
        item.AssignedTests.Add(new SampleTest { TestCode = code, DisplayName = code });
        var cause = new CauseOfTesting { Name = $"ERP routine {tag}", IsActive = true };
        var stage = new ProductionStage { Name = $"Stage {tag}" };
        var expected = new ExpectedSample
        {
            Item = item, InspectionLotNumber = tag, BatchNumber = $"B-{tag}",
            ControlNumber = includeControlNumber ? $"C-{tag}" : null,
            SectionIdsJson = JsonSerializer.Serialize(new[] { section.Id }), Status = ExpectedSampleStatus.Expected,
            CreatedAtUtc = ActionGuardScenarios.Now, MfgDate = ActionGuardScenarios.Now.AddDays(-5),
            ExpDate = ActionGuardScenarios.Now.AddYears(1)
        };
        arrange.ExpectedSamples.Add(expected);
        arrange.CausesOfTesting.Add(cause);
        arrange.ProductionStages.Add(stage);
        await arrange.SaveChangesAsync();
        arrange.Specifications.Add(new Specification { ItemId = item.Id, TestCode = code, Grade = "USP" });
        await arrange.SaveChangesAsync();
        return (expected.Id, cause.Id, stage.Name, expected.Version);
    }

    private async Task SeedMappedResultAsync(DocumentSection section, TestOrder order, string characteristic = "CH-1")
    {
        var analyst = await _scenarios.AnalystAsync(section);
        await _scenarios.AnalysisAsync(order.Id, analyst);
        await using var arrange = fixture.CreateDbContext();
        arrange.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
        {
            TestCode = order.TestCode, ParameterName = "Result", Characteristic = characteristic
        });
        await arrange.SaveChangesAsync();
    }

    private static ExpectedSampleService Receiving(MicroLimsDbContext db) =>
        new(db, new ReceivingService(new ProductWorkflowEngine(db, new ReferenceNumberGenerator(db, Clock), Clock),
            new ReceiveSampleValidator(), db), new UserSectionScopeService(db), Clock,
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    private async Task AssertDecisionAsync(ApprovalDecision decision, SampleStatus status, string code)
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        var (lot, expectedCode) = await LinkAsync(seed.Sample.Id, status, code);
        var storage = new InMemoryFileStorageService();

        await using (var act = fixture.CreateDbContext())
            await DecideAsync(act, seed.Sample.Id, head.Id, section.Id, decision, storage);

        await using var verify = fixture.CreateDbContext();
        await AssertPersistedDecisionAsync(verify, seed.Sample.Id, head.Id, status);
        var messages = await MessagesAsync(verify, seed.Sample.Id);
        Assert.Equal(new[] { "UsageDecision", "Results", "Certificate" }, messages.Select(m => m.Type));
        Assert.All(messages, m =>
        {
            Assert.Equal(lot, m.OrderingKey);
            Assert.Equal(lot, m.InspectionLotNumber);
            Assert.Equal(IntegrationOutboxChannel.Erp, m.Channel);
            Assert.Equal(IntegrationOutboxStatus.Pending, m.Status);
            Assert.Equal(Clock.GetUtcNow().UtcDateTime, m.NextAttemptAtUtc);
        });
        Assert.Equal(3, messages.Select(m => m.MessageGuid).Distinct().Count());
        using var payload = JsonDocument.Parse(messages[0].PayloadJson);
        Assert.Equal(expectedCode, payload.RootElement.GetProperty("decisionCode").GetString());
        Assert.Equal(head.FullName, payload.RootElement.GetProperty("decidedBy").GetString());
        var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s =>
            s.EntityId == seed.Sample.Id && s.EntityType == "Sample");
        var decidedAt = payload.RootElement.GetProperty("decidedAtUtc").GetDateTimeOffset();
        Assert.Equal(TimeSpan.Zero, decidedAt.Offset);
        Assert.Equal(signature.SignedAt, decidedAt.UtcDateTime);
        Assert.Equal(seed.Sample.ReferenceNumber, payload.RootElement.GetProperty("sampleNumber").GetString());
        var archive = await verify.ArchivedRecords.AsNoTracking().SingleAsync(a =>
            a.EntityId == seed.Sample.Id && a.EntityType == "Sample");
        Assert.Equal(archive.StoragePath, messages[2].AttachmentStorageKey);
        Assert.Equal(archive.ContentSha256, messages[2].AttachmentSha256);
        Assert.Equal(archive.ContentSha256, Convert.ToHexString(SHA256.HashData(storage.Files[archive.StoragePath])));
    }

    private async Task<(string Lot, string Code)> LinkAsync(int sampleId, SampleStatus decision, string code)
    {
        await using var arrange = fixture.CreateDbContext();
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        sample.ExpectedSample = new ExpectedSample
        {
            Item = new Item { Code = lot, Name = "ERP item", IsActive = true },
            InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        var decisionName = decision.ToString();
        var existingCode = await arrange.ErpDecisionMappings.AsNoTracking()
            .Where(m => m.Decision == decisionName).Select(m => m.SapCode).SingleOrDefaultAsync();
        if (existingCode is null)
            arrange.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = decisionName, SapCode = code });
        await arrange.SaveChangesAsync();
        return (lot, existingCode ?? code);
    }

    private static async Task AssertPersistedDecisionAsync(MicroLimsDbContext verify, int sampleId, int headId, SampleStatus status)
    {
        Assert.Equal(status, await verify.Samples.AsNoTracking().Where(s => s.Id == sampleId)
            .Select(s => s.Status).SingleAsync());
        var updates = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(Sample)
            && a.EntityId == sampleId.ToString() && a.Action == "Update" && a.UserId == headId).ToListAsync();
        Assert.Contains(updates, update =>
        {
            using var before = JsonDocument.Parse(Assert.IsType<string>(update.PreviousValue));
            using var after = JsonDocument.Parse(Assert.IsType<string>(update.NewValue));
            return before.RootElement.TryGetProperty(nameof(Sample.Status), out var previous)
                && previous.GetInt32() != (int)status
                && after.RootElement.GetProperty(nameof(Sample.Status)).GetInt32() == (int)status;
        });
    }

    private static Task<List<IntegrationOutboxMessage>> MessagesAsync(MicroLimsDbContext db, int sampleId) =>
        db.IntegrationOutboxMessages.AsNoTracking().Where(m => m.SampleId == sampleId).OrderBy(m => m.Id).ToListAsync();

    private static readonly TimeProvider Clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 29, 12, 0, 0, TimeSpan.Zero));

    private static ErpFinalDecisionHook ErpHook(MicroLimsDbContext db, ILogger<ErpFinalDecisionHook>? logger = null) =>
        new(db, TestServiceFactory.SampleSummary(db, Clock), new NotificationPublisher(db, Clock), Clock, logger);

    private static SampleApprovalService Approval(MicroLimsDbContext db, IFileStorageService? storage = null,
        IFinalDecisionHook? laterHook = null, ILogger<ErpFinalDecisionHook>? logger = null) =>
        new(db, TestServiceFactory.ReviewGate(db), TestServiceFactory.SampleSummary(db, Clock),
            TestServiceFactory.Archive(db, storage), TestServiceFactory.ResultProjection(db), new ReferenceNumberGenerator(db),
            new UserSectionScopeService(db), new SegregationOfDutiesGuard(db), new TestOrderOutcomeService(db),
            new OosGate(db, new OosOpeningRule(db)), Clock,
            finalDecisionHooks: laterHook is null ? [ErpHook(db, logger)] : [ErpHook(db, logger), laterHook]);

    private static Task DecideAsync(MicroLimsDbContext db, int sampleId, int headId, int sectionId,
        ApprovalDecision decision = ApprovalDecision.Approve, IFileStorageService? storage = null,
        ILogger<ErpFinalDecisionHook>? logger = null) =>
        Approval(db, storage, logger: logger).DecideAsync(sampleId, headId, ActionGuardScenarios.Password,
            decision, "ERP decision", null, sectionId: sectionId);

    private sealed class ConcurrentClaimBarrier : SaveChangesInterceptor
    {
        private readonly TaskCompletionSource _bothReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _claims;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (eventData.Context?.ChangeTracker.Entries<ExpectedSample>()
                .Any(e => e.State == EntityState.Modified && e.Property(lot => lot.Status).IsModified) == true)
            {
                if (Interlocked.Increment(ref _claims) == 2)
                    _bothReady.SetResult();
                await _bothReady.Task.WaitAsync(TimeSpan.FromSeconds(30), cancellationToken);
            }

            return result;
        }
    }

    private sealed class DecisionFailure : Exception;

    private sealed class FailingHook(MicroLimsDbContext db) : IFinalDecisionHook
    {
        public int SavedMessages { get; private set; }

        public async Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct)
        {
            await db.SaveChangesAsync(ct);
            SavedMessages = await db.IntegrationOutboxMessages.CountAsync(m => m.SampleId == sample.Id, ct);
            throw new DecisionFailure();
        }
    }

    private sealed class FailingStorage : IFileStorageService
    {
        public Task<string> SaveAsync(string fileName, byte[] content) => throw new IOException("Storage unavailable");
        public Task<byte[]> ReadAsync(string path) => throw new IOException("Storage unavailable");
    }

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<string> Warnings { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Warning)
                Warnings.Add(formatter(state, exception));
        }
    }
}
