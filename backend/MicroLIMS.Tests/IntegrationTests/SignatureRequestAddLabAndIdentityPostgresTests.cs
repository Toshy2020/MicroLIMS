using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.MyWork;
using MicroLIMS.Application.Services.MyWork.Sources;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

// Adding a laboratory and replacing a final identity on a decided SAP-linked sample: the requester asks on their own
// screen and nothing happens to the record until QA signs on theirs.
[Collection("PostgresDatabaseCollection")]
public sealed class SignatureRequestAddLabAndIdentityPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private readonly ActionGuardScenarios _scenarios = new(fixture);
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    private static SignatureRequestService Requests(MicroLimsDbContext db, TimeProvider? time = null) =>
        TestServiceFactory.SignatureRequests(db, time ?? Clock);

    // ---- Add laboratory ----

    private sealed record LabSeed(DocumentSection First, DocumentSection Second, User Head, User Qa, User Approver,
        int SampleId, string TestCode, long MessageId);

    private async Task<LabSeed> SeedDecidedSapSampleForSecondLabAsync()
    {
        var first = await _scenarios.SectionAsync();
        var second = await _scenarios.SectionAsync();
        var head = await _scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SamplesReceive, PermissionConstants.SamplesCorrect], first, second);
        var approver = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], first);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], first);
        var seed = await _scenarios.InTestingAsync(first);
        var testCode = await _scenarios.TestDefinitionAsync(second, WorkflowType.Measurement);
        var lot = TestData.Unique("LOT");

        await using var db = fixture.CreateDbContext(Clock);
        var item = new Item
        {
            Code = TestData.Unique("ITM"), Name = TestData.Unique("Two lab item"),
            Category = SampleCategory.FinishedProduct, IsActive = true
        };
        item.AssignedTests.Add(new SampleTest { TestCode = testCode, DisplayName = testCode });
        db.Items.Add(item);
        await db.SaveChangesAsync();
        var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
        sample.ItemId = item.Id;
        sample.Grade = "USP";
        sample.Status = SampleStatus.Approved;
        sample.ApprovalDecision = ApprovalDecision.Approve;
        sample.ApprovedByUserId = approver.Id;
        sample.ApprovedAt = ActionGuardScenarios.Now;
        sample.InspectionLotNumber = lot;
        sample.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id, InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
        };
        var message = new IntegrationOutboxMessage
        {
            Channel = IntegrationOutboxChannel.Erp, OrderingKey = lot, InspectionLotNumber = lot, SampleId = sample.Id,
            Type = "UsageDecision", PayloadJson = """{"decision":"A"}""", MessageGuid = Guid.NewGuid(),
            Status = IntegrationOutboxStatus.Pending, CreatedAtUtc = ActionGuardScenarios.Now,
            NextAttemptAtUtc = ActionGuardScenarios.Now.AddDays(3650)
        };
        db.IntegrationOutboxMessages.Add(message);
        await db.SaveChangesAsync();
        return new(first, second, head, qa, approver, sample.Id, testCode, message.Id);
    }

    private async Task AddLabAsync(LabSeed seed, string password = ActionGuardScenarios.Password)
    {
        await using var db = fixture.CreateDbContext(Clock);
        await TestServiceFactory.AddLaboratory(db, Clock).AddAsync(
            seed.SampleId, seed.Second.Id, seed.Head.Id, password, "Add the second lab", "10.0.0.6");
    }

    private async Task<SignatureRequest> WaitingRequestAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext(Clock);
        return await db.SignatureRequests.AsNoTracking()
            .SingleAsync(r => r.SampleId == sampleId && r.Status == SignatureRequestStatus.Waiting);
    }

    private async Task SignAsync(SignatureRequest request, int signer, string password = ActionGuardScenarios.Password,
        TimeProvider? time = null)
    {
        await using var db = fixture.CreateDbContext(time ?? Clock);
        var version = await db.SignatureRequests.AsNoTracking().Where(r => r.Id == request.Id)
            .Select(r => r.Version).SingleAsync();
        db.ExpectedVersion = version;
        await Requests(db, time).SignAsync(new SignRequestCommand(request.Id, version, signer, password, "QA agrees"));
    }

    private async Task AssertLabNotAddedAsync(LabSeed seed)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var sample = await db.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.SampleId);
        Assert.Equal(SampleStatus.Approved, sample.Status);
        Assert.False(await db.TestOrders.AsNoTracking().AnyAsync(t => t.SampleId == seed.SampleId && t.SectionId == seed.Second.Id));
        Assert.False(await db.SampleSectionSignoffs.AsNoTracking().AnyAsync(s => s.SampleId == seed.SampleId));
        Assert.False(await db.ReviewWorkflowEvents.AsNoTracking().AnyAsync(e => e.EntityType == ReviewEntityTypes.Sample
            && e.EntityId == seed.SampleId && e.EventType == ReviewWorkflowEventType.LaboratoryAdded));
        Assert.False(await db.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == ReviewEntityTypes.Sample
            && s.EntityId == seed.SampleId));
        Assert.False(await db.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.SampleId == seed.SampleId));
    }

    private async Task<IntegrationOutboxMessage> MessageAsync(long id)
    {
        await using var db = fixture.CreateDbContext(Clock);
        return await db.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == id);
    }

    [PostgresFact]
    public async Task Add_laboratory_does_nothing_until_QA_signs_and_then_applies_it_with_both_signatures()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();

        await AddLabAsync(seed);

        await AssertLabNotAddedAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);
        Assert.Equal(SignatureRequestKind.SampleAddLaboratory, request.Kind);
        Assert.Equal(seed.Second.Id, request.SectionId);
        Assert.Contains(seed.TestCode, request.ProposedPayloadJson);
        Assert.Equal(seed.Head.Id, (await MessageAsync(seed.MessageId)).HeldByUserId);
        await using (var check = fixture.CreateDbContext(Clock))
        {
            var first = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == request.FirstSignatureId);
            Assert.Equal(SignatureMeaning.LaboratoryAddedRequested, first.MeaningOfSignature);
            Assert.Equal((nameof(SignatureRequest), request.Id, seed.Head.Id), (first.EntityType, first.EntityId, first.UserId));
        }

        await SignAsync(request, seed.Qa.Id);

        await using var assert = fixture.CreateDbContext(Clock);
        var sample = await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.SampleId);
        Assert.Equal(SampleStatus.InTesting, sample.Status);
        Assert.Null(sample.ApprovalDecision);
        Assert.Null(sample.ApprovedByUserId);
        Assert.Equal(seed.TestCode, (await assert.TestOrders.AsNoTracking()
            .SingleAsync(t => t.SampleId == seed.SampleId && t.SectionId == seed.Second.Id)).TestCode);
        var added = await assert.ReviewWorkflowEvents.AsNoTracking().SingleAsync(e => e.EntityType == ReviewEntityTypes.Sample
            && e.EntityId == seed.SampleId && e.EventType == ReviewWorkflowEventType.LaboratoryAdded);
        Assert.Equal((seed.Head.Id, "Add the second lab", seed.Second.Id), (added.PerformedByUserId, added.Comment, added.SectionId));
        var trail = await new ElectronicSignatureService(assert, Clock).GetTrailAsync(ReviewEntityTypes.Sample, seed.SampleId);
        Assert.Equal(
            new[] { nameof(SignatureMeaning.ErpCorrectionApproved), nameof(SignatureMeaning.LaboratoryAddedRequested) },
            trail.Select(s => s.Meaning).OrderBy(m => m, StringComparer.Ordinal));
        Assert.Equal(seed.Qa.Id, (await MessageAsync(seed.MessageId)).HeldByUserId);
        Assert.Equal(seed.Qa.Id, (await assert.ErpManualCorrectionTasks.AsNoTracking()
            .SingleAsync(t => t.SampleId == seed.SampleId)).CreatedByUserId);
        var orderAudits = await assert.AuditLogs.AsNoTracking()
            .Where(a => a.SampleId == seed.SampleId && a.EntityName == nameof(TestOrder) && a.Action == "Create"
                && a.TestOrderId != null).OrderByDescending(a => a.Id).FirstAsync();
        Assert.Equal(seed.Head.Id, orderAudits.UserId);
        Assert.Equal(SignatureRequestStatus.Signed,
            (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id)).Status);
    }

    [PostgresFact]
    public async Task Add_laboratory_with_a_wrong_password_writes_nothing()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();

        await Assert.ThrowsAsync<SignatureVerificationException>(() => AddLabAsync(seed, "Wrong password"));

        await AssertLabNotAddedAsync(seed);
        await using var assert = fixture.CreateDbContext(Clock);
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == seed.SampleId));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await MessageAsync(seed.MessageId)).Status);
    }

    [PostgresFact]
    public async Task Signing_add_laboratory_checks_again_and_refusals_and_withdrawals_leave_the_record_unchanged()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        await AddLabAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);

        // Never the requester, never an original approver, and only with the signer's own password.
        var self = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, seed.Head.Id));
        Assert.Equal(MessageCodes.SignatureRequestSelfDecisionRefused, self.Code);
        var approver = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, seed.Approver.Id));
        Assert.Equal(MessageCodes.SignatureRequestOriginalApproverRefused, approver.Code);
        await Assert.ThrowsAsync<SignatureVerificationException>(() => SignAsync(request, seed.Qa.Id, "Wrong password"));
        await AssertLabNotAddedAsync(seed);

        // The laboratory got a test meanwhile, without the sample itself changing.
        int order;
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var row = new TestOrder { SampleId = seed.SampleId, SectionId = seed.Second.Id, TestCode = seed.TestCode };
            db.TestOrders.Add(row);
            await db.SaveChangesAsync();
            order = row.Id;
        }
        var already = await Assert.ThrowsAsync<BusinessRuleException>(() => SignAsync(request, seed.Qa.Id));
        Assert.Equal(MessageCodes.SampleAddLabAlreadyTesting, already.Code);
        Assert.Equal(SignatureRequestStatus.Waiting, (await WaitingRequestAsync(seed.SampleId)).Status);
        await using (var db = fixture.CreateDbContext(Clock))
            await db.TestOrders.Where(t => t.Id == order).ExecuteDeleteAsync();

        // Requester deactivated.
        await SetActiveAsync(seed.Head.Id, false);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, seed.Qa.Id));
        await SetActiveAsync(seed.Head.Id, true);
        await AssertLabNotAddedAsync(seed);

        await using (var db = fixture.CreateDbContext(Clock))
        {
            var refused = await Requests(db).RefuseAsync(new RefuseOrWithdrawCommand(request.Id, request.Version, seed.Qa.Id, "Not now"));
            Assert.Equal(SignatureRequestStatus.Refused, refused.Status);
        }
        await AssertLabNotAddedAsync(seed);
        Assert.Equal(IntegrationOutboxStatus.Pending, (await MessageAsync(seed.MessageId)).Status);

        await AddLabAsync(seed);
        var second = await WaitingRequestAsync(seed.SampleId);
        await using (var db = fixture.CreateDbContext(Clock))
            await Requests(db).WithdrawAsync(new RefuseOrWithdrawCommand(second.Id, second.Version, seed.Head.Id, "Not needed"));
        await AssertLabNotAddedAsync(seed);
        Assert.Equal(IntegrationOutboxStatus.Pending, (await MessageAsync(seed.MessageId)).Status);

        // A record changed since submission is stored Outdated.
        await AddLabAsync(seed);
        var stale = await WaitingRequestAsync(seed.SampleId);
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var sample = await db.Samples.SingleAsync(s => s.Id == seed.SampleId);
            sample.CertificateRemarks = "Edited meanwhile";
            await db.SaveChangesAsync();
        }
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(stale, seed.Qa.Id));
        await AssertLabNotAddedAsync(seed);
        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Equal(SignatureRequestStatus.Outdated,
            (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == stale.Id)).Status);
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == SignatureRequestService.OutdatedActionCode
            && a.EntityId == stale.Id.ToString()));
    }

    [PostgresFact]
    public async Task Two_QA_users_signing_the_same_request_at_once_add_the_laboratory_once()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        var otherQa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], seed.First);
        await AddLabAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);

        async Task<Exception?> Try(int signer)
        {
            try
            {
                await Task.Yield();
                await SignAsync(request, signer);
                return null;
            }
            catch (Exception ex) when (ex is BusinessRuleException or DbUpdateConcurrencyException)
            {
                return ex;
            }
        }

        var results = await Task.WhenAll(Try(seed.Qa.Id), Try(otherQa.Id));

        Assert.Single(results, r => r is null);
        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Single(await assert.TestOrders.AsNoTracking()
            .Where(t => t.SampleId == seed.SampleId && t.SectionId == seed.Second.Id).ToListAsync());
        Assert.Single(await assert.ErpManualCorrectionTasks.AsNoTracking().Where(t => t.SampleId == seed.SampleId).ToListAsync());
    }

    [PostgresFact]
    public async Task A_signed_correction_keeps_the_messages_held_by_another_waiting_request_held()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        await AddLabAsync(seed);
        var addLab = await WaitingRequestAsync(seed.SampleId);

        var customer = new Customer { Code = TestData.Unique("CUS"), Name = TestData.Unique("Customer"), IsActive = true };
        SignatureRequest change;
        await using (var db = fixture.CreateDbContext(Clock))
        {
            db.Customers.Add(customer);
            await db.SaveChangesAsync();
        }
        await using (var db = fixture.CreateDbContext(Clock))
            await new SampleCustomerService(db, new UserSectionScopeService(db), Requests(db))
                .ChangeAsync(seed.SampleId, new(customer.Id, "Correction"), seed.Head.Id, null);
        await using (var db = fixture.CreateDbContext(Clock))
            change = await db.SignatureRequests.AsNoTracking().SingleAsync(r => r.SampleId == seed.SampleId
                && r.Kind == SignatureRequestKind.SampleCustomerChange);
        await SignAsync(change, seed.Qa.Id);

        // Ending the other request must not release what the signed correction holds.
        await using (var db = fixture.CreateDbContext(Clock))
            await Requests(db).WithdrawAsync(new RefuseOrWithdrawCommand(addLab.Id, addLab.Version, seed.Head.Id, "Not needed"));

        var message = await MessageAsync(seed.MessageId);
        Assert.Equal((IntegrationOutboxStatus.Held, (int?)seed.Qa.Id), (message.Status, message.HeldByUserId));
    }

    [PostgresFact]
    public async Task Signing_add_laboratory_with_no_tests_left_for_the_item_stores_Outdated_and_restores_the_message()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        await AddLabAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);
        Assert.Equal(seed.Head.Id, (await MessageAsync(seed.MessageId)).HeldByUserId);
        await using (var db = fixture.CreateDbContext(Clock))
            await db.SampleTests.Where(t => t.TestCode == seed.TestCode).ExecuteDeleteAsync();

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(request, seed.Qa.Id));

        await AssertLabNotAddedAsync(seed);
        var message = await MessageAsync(seed.MessageId);
        Assert.Equal((IntegrationOutboxStatus.Pending, (int?)null), (message.Status, message.HeldByUserId));
        await using var assert = fixture.CreateDbContext(Clock);
        var persisted = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
        Assert.Equal((SignatureRequestStatus.Outdated, (int?)seed.Qa.Id, (int?)null),
            (persisted.Status, persisted.DecidedByUserId, persisted.SecondSignatureId));
        Assert.False(await assert.SignatureRequestTargets.AsNoTracking().AnyAsync(t => t.SignatureRequestId == request.Id && t.IsWaiting));
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == SignatureRequestService.OutdatedActionCode
            && a.EntityId == request.Id.ToString() && a.UserId == seed.Qa.Id));
    }

    private async Task SetActiveAsync(int userId, bool active)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var user = await db.Users.SingleAsync(u => u.Id == userId);
        user.IsActive = active;
        await db.SaveChangesAsync();
    }

    // ---- Replace a final identity ----

    private static readonly FixedTimeProvider IdentityClock = new(IdentificationPostgresSetup.Now);

    private sealed record IdentitySeed(Scenario Scenario, int Head, string HeadUsername, int Qa, IsolateDto Isolate,
        AttemptDto First, AttemptDto Second, int SampleId, uint IsolateVersion, uint SampleVersion, string KitName,
        long MessageId);

    // A SAP-linked sample whose isolate has a final identity and a second proposal awaiting the Section Head.
    private async Task<IdentitySeed> SeedReplacementAsync(bool decided)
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

        int sampleId;
        long messageId;
        DocumentSection section;
        await using (var arrange = _setup.Act(s.Actor))
        {
            section = await arrange.DocumentSections.AsNoTracking().SingleAsync(row => row.Id == s.Section);
            sampleId = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == s.Order).Select(o => o.SampleId).SingleAsync();
            var sample = await arrange.Samples.SingleAsync(row => row.Id == sampleId);
            var lot = Guid.NewGuid().ToString("N");
            sample.ExpectedSample = new ExpectedSample
            {
                ItemId = sample.ItemId ?? throw new InvalidOperationException(),
                InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received, SampleId = sampleId,
                CreatedAtUtc = IdentificationPostgresSetup.Now.UtcDateTime
            };
            sample.InspectionLotNumber = lot;
            sample.Status = SampleStatus.InTesting;
            sample.RetentionQuantity = 10m;
            sample.RetentionQuantityUnit = "g";
            foreach (var order in await arrange.TestOrders.Where(row => row.SampleId == sampleId).ToListAsync())
            {
                order.Status = ApprovalStatus.ResultEntered;
                order.CurrentStep = WorkflowStep.Ready;
                order.AssignedAnalystId = s.Actor;
            }
            await arrange.SaveChangesAsync();
        }
        var review = new ActionGuardScenarios(fixture);
        var reviewer = await review.ReviewerAsync(section);
        await using (var act = _setup.Act(s.Actor))
        {
            await TestServiceFactory.SampleReview(act).AutoSubmitForReviewIfReadyAsync(sampleId, s.Actor);
            await act.SaveChangesAsync();
        }
        await review.CompleteReviewTickedAsync(new(reviewer.Id, sampleId, section.Id));
        if (decided)
        {
            var approver = await review.HeadAsync(section);
            await review.ApproveAsync(new(approver.Id, sampleId, section.Id));
        }

        await using (var act = _setup.Act(s.Actor))
            await _setup.Acceptance(act).AcceptAsync(first.Id, isolate.Version, s.Actor);
        await using (var act = _setup.Act(s.Actor))
        {
            var version = await IsolateVersionAsync(isolate.Id);
            second = await _setup.Acceptance(act).ChooseAsync(second.Id, version,
                new(IdentificationChoice.Accept, "Verified reported mapping", null), s.Actor);
        }
        var qa = await _setup.AddActorAsync(s, RoleType.Qa);

        await using (var db = fixture.CreateDbContext(IdentityClock))
        {
            var lot = await db.Samples.AsNoTracking().Where(x => x.Id == sampleId).Select(x => x.InspectionLotNumber!).SingleAsync();
            var message = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp, OrderingKey = lot, InspectionLotNumber = lot, SampleId = sampleId,
                Type = "Results", PayloadJson = """{"ok":true}""", MessageGuid = Guid.NewGuid(),
                Status = IntegrationOutboxStatus.Pending, CreatedAtUtc = IdentificationPostgresSetup.Now.UtcDateTime,
                NextAttemptAtUtc = IdentificationPostgresSetup.Now.UtcDateTime.AddDays(3650)
            };
            db.IntegrationOutboxMessages.Add(message);
            await db.SaveChangesAsync();
            messageId = message.Id;
        }

        await using var read = fixture.CreateDbContext();
        var headUsername = await read.Users.AsNoTracking().Where(u => u.Id == head).Select(u => u.Username).SingleAsync();
        var sampleVersion = (await read.Samples.AsNoTracking().SingleAsync(x => x.Id == sampleId)).Version;
        return new(s, head, headUsername, qa, isolate, first, second, sampleId,
            await IsolateVersionAsync(isolate.Id), sampleVersion, name, messageId);
    }

    private async Task<AttemptDto> RecordKitAsync(Scenario s, int isolateId, string name)
    {
        await using var act = _setup.Act(s.Actor);
        return await Attempts(act).RecordKitAsync(isolateId, new("Kit", "Lot", "Profile", name, 90, null), s.Actor);
    }

    private async Task<uint> IsolateVersionAsync(int isolateId)
    {
        await using var db = fixture.CreateDbContext();
        return (await db.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolateId)).Version;
    }

    private async Task ConfirmAsync(IdentitySeed seed, AttemptDto attempt, bool approve = true, string password = Password)
    {
        await using var db = _setup.Act(seed.Head);
        var version = await IsolateVersionAsync(seed.Isolate.Id);
        var replacement = approve
            ? new IdentityReplacement(seed.HeadUsername, password, "Replace with newer result", seed.SampleVersion)
            : null;
        await _setup.Acceptance(db).ConfirmAsync(attempt.Id, version,
            new(approve, password, approve ? "Independent review" : "Not this one", attempt.Version, replacement), seed.Head);
    }

    private async Task<bool> QueuedAsync(IdentitySeed seed, int attemptId)
    {
        await using var db = _setup.Act(seed.Head);
        var rows = await new IdentificationQueries(db, new UserSectionScopeService(db)).QueuePageAsync(seed.Head, 1, 100);
        return rows.Items.Any(r => r.AttemptId == attemptId);
    }

    private async Task AssertIdentityUnchangedAsync(IdentitySeed seed)
    {
        await using var db = fixture.CreateDbContext();
        var isolate = await db.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == seed.Isolate.Id);
        Assert.Equal(seed.First.Id, isolate.FinalAttemptId);
        var attempt = await db.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == seed.Second.Id);
        Assert.Equal(IdentificationStatus.AwaitingConfirmation, attempt.Status);
        Assert.Null(attempt.ConfirmedByUserId);
        Assert.Null(attempt.ConfirmedAtUtc);
        Assert.False(await db.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
            s.EntityType == nameof(IdentificationAttempt) && s.EntityId == seed.Second.Id));
        Assert.False(await db.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.SampleId == seed.SampleId));
    }

    private async Task<IsolateDetails> DetailsAsync(IdentitySeed seed)
    {
        await using var db = _setup.Act(seed.Head);
        return await new IdentificationQueries(db, new UserSectionScopeService(db)).GetAsync(seed.Isolate.Id, seed.Head, 1, 25);
    }

    private async Task<bool> WarningWaitsForQaAsync(IdentitySeed seed)
    {
        await using var db = fixture.CreateDbContext(IdentityClock);
        var summary = await TestServiceFactory.SampleSummary(db, IdentityClock).GetSummaryAsync(seed.SampleId);
        return Assert.Single(summary!.PendingReplacements!).WaitingForQa;
    }

    [PostgresFact]
    public async Task Identity_replacement_waits_for_QA_and_then_records_truthful_confirmation_and_signatures()
    {
        // The section is signed for review, the sample itself not decided: QA is still needed.
        var seed = await SeedReplacementAsync(decided: false);
        Assert.True(await QueuedAsync(seed, seed.Second.Id));
        Assert.False(await WarningWaitsForQaAsync(seed));

        await ConfirmAsync(seed, seed.Second);

        await AssertIdentityUnchangedAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);
        Assert.Equal((SignatureRequestKind.IdentificationReplacement, nameof(IdentificationAttempt), seed.Second.Id),
            (request.Kind, request.EntityType, request.EntityId));
        Assert.False(await QueuedAsync(seed, seed.Second.Id));
        Assert.True(await WarningWaitsForQaAsync(seed));
        Assert.Equal(seed.Head, (await MessageAsync(seed.MessageId)).HeldByUserId);
        await using (var check = fixture.CreateDbContext())
        {
            var first = await check.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == request.FirstSignatureId);
            Assert.Equal(SignatureMeaning.IdentificationReplacementRequested, first.MeaningOfSignature);
            Assert.Equal((nameof(SignatureRequest), request.Id, seed.Head), (first.EntityType, first.EntityId, first.UserId));
            var target = await check.SignatureRequestTargets.AsNoTracking().SingleAsync(t => t.SignatureRequestId == request.Id);
            Assert.Equal((nameof(Isolate), seed.Isolate.Id), (target.EntityType, target.EntityId));
        }

        // Neither a reject of the waiting attempt nor another final identity for the isolate.
        foreach (var approve in new[] { false, true })
        {
            var waiting = await Assert.ThrowsAsync<BusinessRuleException>(() => ConfirmAsync(seed, seed.Second, approve));
            Assert.Equal(MessageCodes.IdentificationReplacementAwaitingQa, waiting.Code);
        }
        var third = await RecordKitAsync(seed.Scenario, seed.Isolate.Id, seed.KitName);
        await using (var db = _setup.Act(seed.Scenario.Actor))
            third = await _setup.Acceptance(db).ChooseAsync(third.Id, await IsolateVersionAsync(seed.Isolate.Id),
                new(IdentificationChoice.Accept, "Yet another result", null), seed.Scenario.Actor);
        var another = await Assert.ThrowsAsync<BusinessRuleException>(() => ConfirmAsync(seed, third));
        Assert.Equal(MessageCodes.IdentificationReplacementAwaitingQa, another.Code);

        // The sample changing on its own does not outdate an identity request.
        await using (var db = fixture.CreateDbContext(IdentityClock))
        {
            var sample = await db.Samples.SingleAsync(s => s.Id == seed.SampleId);
            sample.CertificateRemarks = "Edited meanwhile";
            await db.SaveChangesAsync();
        }

        var later = new FixedTimeProvider(IdentificationPostgresSetup.Now.AddHours(2));
        await SignAsync(request, seed.Qa, Password, later);

        await using (var assert = fixture.CreateDbContext())
        {
            var isolate = await assert.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == seed.Isolate.Id);
            Assert.Equal(seed.Second.Id, isolate.FinalAttemptId);
            var attempt = await assert.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == seed.Second.Id);
            Assert.Equal(IdentificationStatus.Accepted, attempt.Status);
            Assert.Equal(seed.Head, attempt.ConfirmedByUserId);
            Assert.Equal(later.GetUtcNow().UtcDateTime, attempt.ConfirmedAtUtc);
            var key = seed.Isolate.Id.ToString();
            var audit = await assert.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(Isolate)
                && a.EntityId == key && a.Action == "Update").OrderByDescending(a => a.Id).FirstAsync();
            Assert.Equal(seed.Head, audit.UserId);
            var approved = await assert.AuditLogs.AsNoTracking().SingleAsync(a => a.SampleId == seed.SampleId
                && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode);
            Assert.Equal(seed.Qa, approved.UserId);
        }
        var details = await DetailsAsync(seed);
        var manifestation = Assert.Single(Assert.Single(details.Attempts, a => a.Id == seed.Second.Id).Signatures!);
        Assert.Equal((SignatureMeaning.IdentificationReplacementRequested, seed.Second.Version),
            (manifestation.Meaning, manifestation.SignedAttemptVersion));
        Assert.Equal("I request replacing the final identity of this isolate. It takes effect only after QA signs.",
            manifestation.MeaningText);
        Assert.Equal(manifestation, Assert.Single(details.Isolate.FinalIdentitySignatures!));
        var qaApproval = Assert.Single(details.SampleQaApprovals);
        Assert.Equal((SignatureMeaning.ErpCorrectionApproved, "QA agrees"), (qaApproval.Meaning, qaApproval.Reason));
        await using var trailDb = fixture.CreateDbContext();
        Assert.Contains(await new ElectronicSignatureService(trailDb).GetTrailAsync(nameof(IdentificationAttempt), seed.Second.Id),
            s => s.Meaning == nameof(SignatureMeaning.IdentificationReplacementRequested));
    }

    [PostgresFact]
    public async Task Sample_signature_trail_leaves_out_an_identity_replacement_of_a_laboratory_the_reader_cannot_read()
    {
        var seed = await SeedReplacementAsync(decided: true);
        await ConfirmAsync(seed, seed.Second);
        var request = await WaitingRequestAsync(seed.SampleId);
        await SignAsync(request, seed.Qa, Password, new FixedTimeProvider(IdentificationPostgresSetup.Now.AddHours(2)));

        var otherLab = await _scenarios.SectionAsync();
        var otherHead = await _scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SignaturesManage, PermissionConstants.IdentificationConfirm], otherLab);
        DocumentSection lab;
        await using (var read = fixture.CreateDbContext())
            lab = await read.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == seed.Scenario.Section);
        var reader = await _scenarios.UserAsync(RoleType.Analyst, [PermissionConstants.SignaturesManage], lab);
        var replacement = new[] { nameof(SignatureMeaning.ErpCorrectionApproved), nameof(SignatureMeaning.IdentificationReplacementRequested) };

        var hidden = await TrailAsAsync(otherHead.Id, ReviewEntityTypes.Sample, seed.SampleId);
        Assert.DoesNotContain(hidden, s => replacement.Contains(s.Meaning));
        // The record's other signatures stay.
        Assert.NotEmpty(hidden);

        foreach (var allowed in new[] { reader.Id, seed.Head, seed.Qa })
        {
            var trail = await TrailAsAsync(allowed, ReviewEntityTypes.Sample, seed.SampleId);
            Assert.Equal(replacement, trail.Where(s => replacement.Contains(s.Meaning))
                .Select(s => s.Meaning).OrderBy(m => m, StringComparer.Ordinal));
            Assert.Equal(hidden.Count + 2, trail.Count);
        }
    }

    private async Task<List<SignatureDto>> TrailAsAsync(int userId, string entityType, int entityId)
    {
        await using var db = fixture.CreateDbContext();
        var controller = new MicroLIMS.API.Controllers.SignaturesController(
            TestServiceFactory.SignatureRequests(db, TimeProvider.System))
        {
            ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext
            {
                HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext
                {
                    User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(
                        [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier,
                            userId.ToString(System.Globalization.CultureInfo.InvariantCulture))], "test"))
                }
            }
        };
        var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.GetTrail(entityType, entityId));
        var response = Assert.IsType<MicroLIMS.Shared.Responses.ApiResponse<object>>(ok.Value);
        return Assert.IsType<List<SignatureDto>>(response.Data);
    }

    [PostgresFact]
    public async Task Identity_replacement_refused_withdrawn_or_stale_keeps_the_old_identity_and_returns_to_the_queue()
    {
        var seed = await SeedReplacementAsync(decided: true);

        var wrong = await Assert.ThrowsAsync<BusinessRuleException>(() => ConfirmAsync(seed, seed.Second, password: "Wrong password"));
        Assert.Equal(MessageCodes.IdentificationPasswordInvalid, wrong.Code);
        await using (var check = fixture.CreateDbContext())
            Assert.False(await check.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == seed.SampleId));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await MessageAsync(seed.MessageId)).Status);

        await ConfirmAsync(seed, seed.Second);
        var request = await WaitingRequestAsync(seed.SampleId);
        await using (var db = fixture.CreateDbContext(IdentityClock))
            await Requests(db, IdentityClock).RefuseAsync(new RefuseOrWithdrawCommand(request.Id, request.Version, seed.Qa, "Not convinced"));
        await AssertIdentityUnchangedAsync(seed);
        Assert.True(await QueuedAsync(seed, seed.Second.Id));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await MessageAsync(seed.MessageId)).Status);
        var details = await DetailsAsync(seed);
        Assert.Null(Assert.Single(details.Attempts, a => a.Id == seed.Second.Id).Signatures);
        Assert.Empty(details.SampleQaApprovals);

        await ConfirmAsync(seed, seed.Second);
        var second = await WaitingRequestAsync(seed.SampleId);
        await using (var db = fixture.CreateDbContext(IdentityClock))
            await Requests(db, IdentityClock).WithdrawAsync(new RefuseOrWithdrawCommand(second.Id, second.Version, seed.Head, "Recheck first"));
        await AssertIdentityUnchangedAsync(seed);
        Assert.True(await QueuedAsync(seed, seed.Second.Id));

        // The isolate changed after the request: stored Outdated.
        await ConfirmAsync(seed, seed.Second);
        var stale = await WaitingRequestAsync(seed.SampleId);
        await using (var db = fixture.CreateDbContext())
            await db.Database.ExecuteSqlAsync($"""UPDATE "Isolates" SET "Number" = "Number" WHERE "Id" = {seed.Isolate.Id}""");
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(stale, seed.Qa, Password, IdentityClock));
        await AssertIdentityUnchangedAsync(seed);
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(SignatureRequestStatus.Outdated,
            (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == stale.Id)).Status);
    }

    [PostgresFact]
    public async Task A_waiting_add_laboratory_is_described_by_the_server_and_shown_on_the_sample()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        await AddLabAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);

        async Task<SignatureRequestDto> ReadAsync(int user)
        {
            await using var db = fixture.CreateDbContext(Clock);
            return await Requests(db).GetByIdAsync(request.Id, user);
        }
        var mine = await ReadAsync(seed.Head.Id);
        var theirs = await ReadAsync(seed.Qa.Id);
        var approvers = await ReadAsync(seed.Approver.Id);

        Assert.Equal((false, false, true), (mine.CanSign, mine.CanRefuse, mine.CanWithdraw));
        Assert.Equal((true, true, false), (theirs.CanSign, theirs.CanRefuse, theirs.CanWithdraw));
        // The original approver reads it through the sample, and can neither sign nor refuse it.
        Assert.Equal((false, false, false), (approvers.CanSign, approvers.CanRefuse, approvers.CanWithdraw));
        Assert.Equal((seed.Head.FullName, (string?)null, "Qa"), (mine.RequestedByName, mine.DecidedByName, mine.RequiredSigner));
        Assert.Equal((nameof(SignatureMeaning.ErpCorrectionApproved), "I approve this change to the ERP-linked sample after its final decision."),
            (mine.SecondSignatureMeaning, mine.SecondSignatureMeaningText));
        var first = mine.FirstSignature!;
        Assert.Equal((seed.Head.FullName, nameof(SignatureMeaning.LaboratoryAddedRequested),
                "I request adding a laboratory to this sample. It takes effect only after QA signs.", Clock.GetUtcNow().UtcDateTime),
            (first.PrintedName, first.Meaning, first.MeaningText, first.SignedAtUtc));
        Assert.False(string.IsNullOrEmpty(first.RoleName));
        Assert.Null(mine.SecondSignature);
        Assert.Equal(["laboratory", "tests"], mine.Changes.Select(c => c.Field));
        Assert.Equal(seed.Second.Name, mine.Changes[0].NewValue);
        Assert.Equal([seed.TestCode], mine.Changes[1].Items!);

        async Task<(IReadOnlyList<PendingSignatureRequest> Summary, IReadOnlyList<PendingSignatureRequest> Row)> NoticesAsync()
        {
            await using var db = fixture.CreateDbContext(Clock);
            var summary = await TestServiceFactory.SampleSummary(db, Clock).GetSummaryAsync(seed.SampleId);
            var row = await new TestingWorkspaceService(db, new UserSectionScopeService(db)).GetSampleAsync(seed.SampleId, seed.Head.Id);
            return (summary!.WaitingRequests ?? [], row!.WaitingRequests);
        }
        var waiting = await NoticesAsync();
        var notice = Assert.Single(waiting.Summary);
        Assert.Equal((request.Id, SignatureRequestKind.SampleAddLaboratory, seed.Head.FullName, request.RequestedAtUtc),
            (notice.RequestId, notice.Kind, notice.RequestedBy, notice.RequestedAtUtc));
        Assert.Equal(notice, Assert.Single(waiting.Row));

        await SignAsync(request, seed.Qa.Id);

        var signed = await ReadAsync(seed.Head.Id);
        Assert.Equal((false, false, false), (signed.CanSign, signed.CanRefuse, signed.CanWithdraw));
        Assert.Equal(seed.Qa.FullName, signed.DecidedByName);
        Assert.Equal((seed.Qa.FullName, nameof(SignatureMeaning.ErpCorrectionApproved)),
            (signed.SecondSignature!.PrintedName, signed.SecondSignature.Meaning));
        var after = await NoticesAsync();
        Assert.Empty(after.Summary);
        Assert.Empty(after.Row);
    }

    [PostgresFact]
    public async Task My_work_has_no_row_for_the_original_approver_and_none_for_a_voided_sample()
    {
        var seed = await SeedDecidedSapSampleForSecondLabAsync();
        await AddLabAsync(seed);
        var request = await WaitingRequestAsync(seed.SampleId);

        async Task<bool> HasRowAsync(User user)
        {
            await using var db = fixture.CreateDbContext(Clock);
            var source = new SignatureRequestsSource(db);
            var context = new MyWorkContext(user.Id, new HashSet<string> { PermissionConstants.ErpApproveCorrection }, null, [],
                null, Clock.GetUtcNow().UtcDateTime, Clock.GetUtcNow().UtcDateTime, 7, 0);
            var result = await source.GetAsync(context, 50, default);
            var counted = (await source.CountAsync(context, default)).Values.Sum();
            Assert.Equal(result.TotalsByGroup.Values.Sum(), counted);
            Assert.Equal(result.Items.Count, counted);
            return result.Items.Any(i => i.Target.SignatureRequestId == request.Id);
        }

        Assert.True(await HasRowAsync(seed.Qa));
        Assert.True(await HasRowAsync(seed.Head));
        Assert.False(await HasRowAsync(seed.Approver));

        await using (var db = fixture.CreateDbContext(Clock))
        {
            db.CurrentUserId = seed.Head.Id;
            (await db.Samples.SingleAsync(s => s.Id == seed.SampleId)).Status = SampleStatus.Voided;
            await db.SaveChangesAsync();
        }
        Assert.False(await HasRowAsync(seed.Qa));
        Assert.False(await HasRowAsync(seed.Head));
    }

    [PostgresFact]
    public async Task A_waiting_replacement_is_shown_on_the_isolate()
    {
        var seed = await SeedReplacementAsync(decided: false);
        await ConfirmAsync(seed, seed.Second);
        var request = await WaitingRequestAsync(seed.SampleId);

        var notice = Assert.Single((await DetailsAsync(seed)).WaitingRequests);

        Assert.Equal((request.Id, SignatureRequestKind.IdentificationReplacement, nameof(IdentificationAttempt), seed.Second.Id),
            (notice.RequestId, notice.Kind, notice.EntityType, notice.EntityId));
        await using var db = fixture.CreateDbContext(IdentityClock);
        var changes = (await Requests(db, IdentityClock).GetByIdAsync(request.Id, seed.Head)).Changes;
        Assert.Equal(["isolate", "section", "identity", "comment"], changes.Select(c => c.Field));
        Assert.Equal(seed.Isolate.Number, changes[0].NewValue);
        Assert.NotNull(changes[2].OldValue);
        Assert.NotNull(changes[2].NewValue);
    }

    [PostgresFact]
    public async Task Voiding_the_isolate_ends_its_waiting_replacement_and_releases_the_messages()
    {
        var seed = await SeedReplacementAsync(decided: false);
        await ConfirmAsync(seed, seed.Second);
        var request = await WaitingRequestAsync(seed.SampleId);
        Assert.Equal(IntegrationOutboxStatus.Held, (await MessageAsync(seed.MessageId)).Status);

        await using (var db = _setup.Act(seed.Scenario.Actor))
            await IdentificationPostgresSetup.Isolates(db).VoidAsync(seed.Isolate.Id, "Contaminated plate",
                await IsolateVersionAsync(seed.Isolate.Id), seed.Scenario.Actor);

        await using var assert = fixture.CreateDbContext();
        var ended = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
        Assert.Equal((SignatureRequestStatus.Outdated, (int?)seed.Scenario.Actor, "The isolate was voided."),
            (ended.Status, ended.DecidedByUserId, ended.DecisionReason));
        Assert.False(await assert.SignatureRequestTargets.AsNoTracking().AnyAsync(t => t.SignatureRequestId == request.Id && t.IsWaiting));
        var message = await MessageAsync(seed.MessageId);
        Assert.Equal((IntegrationOutboxStatus.Pending, (int?)null), (message.Status, message.HeldByUserId));
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == SignatureRequestService.OutdatedActionCode
            && a.EntityId == request.Id.ToString() && a.UserId == seed.Scenario.Actor));
    }

    [PostgresFact]
    public async Task Identity_replacement_signing_rechecks_the_requester()
    {
        var seed = await SeedReplacementAsync(decided: true);
        await ConfirmAsync(seed, seed.Second);
        var request = await WaitingRequestAsync(seed.SampleId);

        await using (var db = fixture.CreateDbContext(IdentityClock))
            await db.UserOrgMemberships.Where(m => m.UserId == seed.Head).ExecuteDeleteAsync();

        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, seed.Qa, Password, IdentityClock));
        await AssertIdentityUnchangedAsync(seed);
        Assert.Equal(SignatureRequestStatus.Waiting, (await WaitingRequestAsync(seed.SampleId)).Status);
    }
}
