using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RCV-016")]
public sealed class SignatureRequestVoidAndCustomerPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    private static SampleCorrectionService VoidService(MicroLimsDbContext db) =>
        new(db,
            new ElectronicSignatureService(db, Clock),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock),
            Clock,
            signatureRequests: TestServiceFactory.SignatureRequests(db, Clock));

    private static SampleCustomerService CustomerService(MicroLimsDbContext db) =>
        new(db,
            new UserSectionScopeService(db),
            TestServiceFactory.SignatureRequests(db, Clock));

    private static SignatureRequestService Requests(MicroLimsDbContext db) =>
        TestServiceFactory.SignatureRequests(db, Clock);

    private async Task<(DocumentSection Section, User Head, User Qa, User OriginalApprover, Sample Sample, string Lot)>
        SeedDecidedSapSampleAsync()
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var originalApprover = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], section);
        var seed = await _scenarios.InTestingAsync(section);
        var lot = TestData.Unique("LOT");

        await using var db = fixture.CreateDbContext(Clock);
        var item = new Item
        {
            Code = TestData.Unique("ITM"),
            Name = TestData.Unique("ERP request"),
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        db.Items.Add(item);
        await db.SaveChangesAsync();

        var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
        sample.ItemId = item.Id;
        sample.Status = SampleStatus.Approved;
        sample.ApprovedByUserId = originalApprover.Id;
        sample.InspectionLotNumber = lot;
        sample.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id,
            InspectionLotNumber = lot,
            Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id,
            CreatedAtUtc = ActionGuardScenarios.Now
        };
        await db.SaveChangesAsync();
        return (section, head, qa, originalApprover, sample, lot);
    }

    private async Task<IntegrationOutboxMessage> SeedOutboxAsync(int sampleId, string lot, IntegrationOutboxStatus status)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var msg = new IntegrationOutboxMessage
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = lot,
            InspectionLotNumber = lot,
            SampleId = sampleId,
            Type = "UsageDecision",
            PayloadJson = """{"decision":"A"}""",
            MessageGuid = Guid.NewGuid(),
            Status = status,
            Attempts = status == IntegrationOutboxStatus.Sending ? 1 : 0,
            NextAttemptAtUtc = ActionGuardScenarios.Now.AddMinutes(-1),
            CreatedAtUtc = ActionGuardScenarios.Now.AddMinutes(-5)
        };
        db.IntegrationOutboxMessages.Add(msg);
        await db.SaveChangesAsync();
        return msg;
    }

    private async Task<Customer> SeedCustomerAsync()
    {
        await using var db = fixture.CreateDbContext(Clock);
        var c = new Customer
        {
            Code = TestData.Unique("CUST"),
            Name = TestData.Unique("Customer"),
            IsActive = true
        };
        db.Customers.Add(c);
        await db.SaveChangesAsync();
        return c;
    }

    [PostgresFact]
    public async Task Real_void_own_screen_flow_marks_siblings_outdated_creates_task_voids_sample_and_attributes_truthfully()
    {
        // Proves F2, F5, F6, AC 2-8, AC 13 with the REAL void & customer change services!
        var (_, head, qa, originalApprover, sample, lot) = await SeedDecidedSapSampleAsync();
        var pendingMsg = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var customer = await SeedCustomerAsync();

        // 1. Submit a sibling customer change request FIRST (holds pendingMsg).
        SampleCustomerOutcome custOutcome;
        await using (var db = fixture.CreateDbContext(Clock))
            custOutcome = await CustomerService(db).ChangeAsync(sample.Id, new(customer.Id, "Sibling change"), head.Id, "10.0.0.1");
        Assert.True(custOutcome.Waiting);

        // 2. Submit the real Void request (leaves sample Approved, holds void sig on SignatureRequest).
        SampleVoidOutcome voidOutcome;
        await using (var db = fixture.CreateDbContext(Clock))
            voidOutcome = await VoidService(db).VoidAsync(sample.Id, "Broken bottle", ActionGuardScenarios.Password, head.Id, "10.0.0.2");
        Assert.True(voidOutcome.Waiting);
        var voidReq = voidOutcome.Request!;

        // Sample stays Approved while waiting; first signature does NOT appear on SampleSummary or Traceability.
        await using (var check = fixture.CreateDbContext(Clock))
        {
            var s = await check.Samples.AsNoTracking().SingleAsync(x => x.Id == sample.Id);
            Assert.Equal(SampleStatus.Approved, s.Status);
            var summary = await TestServiceFactory.SampleSummary(check, Clock).GetSummaryAsync(sample.Id);
            Assert.DoesNotContain(summary!.Signatures, x => x.Meaning == nameof(SignatureMeaning.SampleVoidRequested));
        }

        // Original approver is refused as QA signer.
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                Requests(db).SignAsync(new SignRequestCommand(
                    voidReq.Id, voidReq.Version, originalApprover.Id, ActionGuardScenarios.Password, "Was approver")));
            Assert.Equal(MessageCodes.SignatureRequestOriginalApproverRefused, ex.Code);
        }

        // A configuration hold (nobody's) that appears while the void waits is taken over by the void, as today.
        var configurationHeld = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Held);

        // 3. QA signs the REAL void on their own screen.
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var signed = await Requests(db).SignAsync(new SignRequestCommand(
                voidReq.Id, voidReq.Version, qa.Id, ActionGuardScenarios.Password, "QA verified void", "10.0.0.3"));
            Assert.Equal(SignatureRequestStatus.Signed, signed.Status);
        }

        // 4. Verify persisted state: sibling Outdated, sample Voided, manual task created for QA, holds transferred,
        // BOTH signatures visible on SampleSummary + Traceability, truthful actor attribution on audit entries!
        await using var assert = fixture.CreateDbContext(Clock);
        var sibling = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == custOutcome.Request!.Id);
        Assert.Equal(SignatureRequestStatus.Outdated, sibling.Status);
        Assert.Equal("Sample was voided.", sibling.DecisionReason);

        var persistedSample = await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.Voided, persistedSample.Status);
        Assert.Contains("Broken bottle", persistedSample.CertificateRemarks);

        var msg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pendingMsg.Id);
        Assert.Equal(IntegrationOutboxStatus.Held, msg.Status);
        Assert.Equal(qa.Id, msg.HeldByUserId);

        Assert.Equal(qa.Id, (await assert.IntegrationOutboxMessages.AsNoTracking()
            .SingleAsync(m => m.Id == configurationHeld.Id)).HeldByUserId);

        var task = await assert.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == sample.Id);
        Assert.Equal(qa.Id, task.CreatedByUserId);
        Assert.Null(task.ClosedAtUtc);

        var voidAudit = await assert.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.SampleId == sample.Id && a.ActionCode == SampleCorrectionService.VoidedActionCode);
        Assert.Equal(head.Id, voidAudit.UserId); // Requester truthfully attributed!

        var qaAudit = await assert.AuditLogs.AsNoTracking()
            .Include(a => a.Changes)
            .SingleAsync(a => a.SampleId == sample.Id && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode);
        Assert.Equal(qa.Id, qaAudit.UserId);
        Assert.Contains(qaAudit.Changes, c => c.FieldName == "ActingUserId" && c.NewValue == head.Id.ToString());
        Assert.Contains(qaAudit.Changes, c => c.FieldName == "SignatureRequestId" && c.NewValue == voidReq.Id.ToString());

        var postSummary = await TestServiceFactory.SampleSummary(assert, Clock).GetSummaryAsync(sample.Id);
        Assert.Contains(postSummary!.Signatures, x => x.Meaning == nameof(SignatureMeaning.SampleVoidRequested) && x.Username == head.Username);
        Assert.Contains(postSummary!.Signatures, x => x.Meaning == nameof(SignatureMeaning.ErpCorrectionApproved) && x.Username == qa.Username);
    }

    [PostgresFact]
    public async Task Two_qa_signers_signing_same_void_request_simultaneously_allows_exactly_one()
    {
        var (section, head, qa1, _, sample, _) = await SeedDecidedSapSampleAsync();
        var qa2 = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], section);

        SampleVoidOutcome voidOutcome;
        await using (var db = fixture.CreateDbContext(Clock))
            voidOutcome = await VoidService(db).VoidAsync(sample.Id, "Race void", ActionGuardScenarios.Password, head.Id, null);
        var req = voidOutcome.Request!;

        var t1 = TrySignAsync(qa1.Id);
        var t2 = TrySignAsync(qa2.Id);
        var results = await Task.WhenAll(t1, t2);
        Assert.Single(results, r => r);
        Assert.Single(results, r => !r);

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Single(await assert.ErpManualCorrectionTasks.AsNoTracking().Where(t => t.SampleId == sample.Id).ToListAsync());
        Assert.Single(await assert.AuditLogs.AsNoTracking()
            .Where(a => a.SampleId == sample.Id && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode).ToListAsync());

        async Task<bool> TrySignAsync(int signerId)
        {
            await using var db = fixture.CreateDbContext(Clock);
            try
            {
                await Requests(db).SignAsync(new SignRequestCommand(req.Id, req.Version, signerId, ActionGuardScenarios.Password, "QA sign"));
                return true;
            }
            catch (Exception ex) when (ex is DbUpdateConcurrencyException
                || (ex is BusinessRuleException bre && bre.Code == MessageCodes.SignatureRequestNotWaiting))
            {
                return false;
            }
        }
    }

    [PostgresFact]
    public async Task Real_customer_change_stale_sample_commits_outdated_and_requester_demotion_refuses_sign()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var pendingMsg = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var customer = await SeedCustomerAsync();

        // 1. Demoted requester refused at sign.
        SampleCustomerOutcome req1;
        await using (var db = fixture.CreateDbContext(Clock))
            req1 = await CustomerService(db).ChangeAsync(sample.Id, new(customer.Id, "Demotion check"), head.Id, null);

        var reviewerRole = await _scenarios.UserAsync(RoleType.Reviewer, [PermissionConstants.SamplesCorrect]);
        var originalRoleId = head.RoleId;
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var u = await db.Users.SingleAsync(x => x.Id == head.Id);
            u.RoleId = reviewerRole.RoleId;
            await db.SaveChangesAsync();
        }
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                Requests(db).SignAsync(new SignRequestCommand(req1.Request!.Id, req1.Request.Version, qa.Id, ActionGuardScenarios.Password, "Try sign")));
            Assert.Equal(MessageCodes.SignatureRequestRequesterIneligible, ex.Code);
        }

        // Restore role, mutate sample so version becomes stale -> Sign commits Outdated + restores pendingMsg!
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var u = await db.Users.SingleAsync(x => x.Id == head.Id);
            u.RoleId = originalRoleId;
            var s = await db.Samples.SingleAsync(x => x.Id == sample.Id);
            s.CertificateRemarks = "Concurrent edit";
            await db.SaveChangesAsync();
        }

        await using (var db = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                Requests(db).SignAsync(new SignRequestCommand(req1.Request!.Id, req1.Request.Version, qa.Id, ActionGuardScenarios.Password, "Now stale")));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var outdated = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == req1.Request!.Id);
        Assert.Equal(SignatureRequestStatus.Outdated, outdated.Status);
        var restoredMsg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pendingMsg.Id);
        Assert.Equal(IntegrationOutboxStatus.Pending, restoredMsg.Status);
        Assert.Null(restoredMsg.HeldByUserId);
    }

    [PostgresFact]
    public async Task Controller_refuses_missing_IfMatch_header_on_sign_refuse_and_withdraw()
    {
        await using var db = fixture.CreateDbContext(Clock);
        var controller = new SignatureRequestsController(Requests(db))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "1")], "Test"))
                }
            }
        };

        var sEx = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.Sign(1, new("pw", "reason")));
        Assert.Equal(MessageCodes.SignatureRequestVersionRequired, sEx.Code);
        var rEx = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.Refuse(1, new("reason")));
        Assert.Equal(MessageCodes.SignatureRequestVersionRequired, rEx.Code);
        var wEx = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.Withdraw(1, new("reason")));
        Assert.Equal(MessageCodes.SignatureRequestVersionRequired, wEx.Code);
    }

    private async Task<SignatureRequestDto> SubmitVoidAsync(int sampleId, User head, string reason = "Received in error")
    {
        await using var db = fixture.CreateDbContext(Clock);
        var outcome = await VoidService(db).VoidAsync(sampleId, reason, ActionGuardScenarios.Password, head.Id, null);
        Assert.True(outcome.Waiting);
        return outcome.Request!;
    }

    private async Task<SignatureRequestDto> SubmitCustomerAsync(int sampleId, int customerId, User head, string reason = "Wrong customer")
    {
        await using var db = fixture.CreateDbContext(Clock);
        var outcome = await CustomerService(db).ChangeAsync(sampleId, new(customerId, reason), head.Id, null);
        Assert.True(outcome.Waiting);
        return outcome.Request!;
    }

    private async Task<SignatureRequestDto> SignAsync(SignatureRequestDto request, User qa)
    {
        await using var db = fixture.CreateDbContext(Clock);
        return await Requests(db).SignAsync(new SignRequestCommand(
            request.Id, request.Version, qa.Id, ActionGuardScenarios.Password, "QA verified"));
    }

    // The database is shared: leave nothing another test's dispatcher could pick up.
    private async Task RetireOutboxAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext(Clock);
        await db.IntegrationOutboxMessages.Where(m => m.SampleId == sampleId)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, IntegrationOutboxStatus.Delivered));
    }

    private async Task<IntegrationOutboxMessage> ReadMessageAsync(long id)
    {
        await using var db = fixture.CreateDbContext(Clock);
        return await db.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == id);
    }

    [PostgresFact]
    public async Task Customer_change_waits_then_applies_as_the_requester_and_an_earlier_qa_signer_stays_eligible()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var message = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var customer = await SeedCustomerAsync();

        var request = await SubmitCustomerAsync(sample.Id, customer.Id, head);
        await using (var waiting = fixture.CreateDbContext(Clock))
        {
            Assert.Null((await waiting.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id)).CustomerId);
            var row = await waiting.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
            Assert.Equal(SignatureRequestStatus.Waiting, row.Status);
            Assert.Null(row.FirstSignatureId);
        }

        var signed = await SignAsync(request, qa);

        await using (var assert = fixture.CreateDbContext(Clock))
        {
            Assert.Equal(customer.Id, (await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id)).CustomerId);
            var change = await assert.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.SampleId == sample.Id && a.EntityName == nameof(Sample) && a.Action == "Update" && a.Reason == "Wrong customer");
            Assert.Equal(head.Id, change.UserId);
            Assert.Contains(customer.Id.ToString(), change.NewValue);
            var signature = await assert.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == signed.SecondSignatureId);
            Assert.Equal(qa.Id, signature.UserId);
            Assert.Equal(SignatureMeaning.ErpCorrectionApproved, signature.MeaningOfSignature);
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.SignedActionCode && a.EntityId == request.Id.ToString() && a.UserId == qa.Id));
        }

        // A QA person who signed an earlier request is not an original approver: eligible again, as today.
        var voidRequest = await SubmitVoidAsync(sample.Id, head);
        Assert.Equal(SignatureRequestStatus.Signed, (await SignAsync(voidRequest, qa)).Status);
        Assert.Equal(IntegrationOutboxStatus.Held, (await ReadMessageAsync(message.Id)).Status);
    }

    [PostgresFact]
    public async Task Wrong_password_writes_nothing_at_submit_and_at_sign()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var message = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);

        await using (var db = fixture.CreateDbContext(Clock))
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                VoidService(db).VoidAsync(sample.Id, "Typo", "wrong-password", head.Id, null));
        await using (var assert = fixture.CreateDbContext(Clock))
            Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == sample.Id));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await ReadMessageAsync(message.Id)).Status);

        var request = await SubmitVoidAsync(sample.Id, head);
        await using (var db = fixture.CreateDbContext(Clock))
            await Assert.ThrowsAsync<SignatureVerificationException>(() => Requests(db).SignAsync(
                new SignRequestCommand(request.Id, request.Version, qa.Id, "wrong-password", "QA verified")));

        await using (var assert = fixture.CreateDbContext(Clock))
        {
            Assert.Equal(SampleStatus.Approved, (await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id)).Status);
            var row = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id);
            Assert.Equal(SignatureRequestStatus.Waiting, row.Status);
            Assert.Null(row.SecondSignatureId);
            Assert.False(await assert.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.SampleId == sample.Id));
        }
        Assert.Equal(head.Id, (await ReadMessageAsync(message.Id)).HeldByUserId);
        await RetireOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Refused_void_and_withdrawn_customer_change_leave_the_record_and_show_no_signature()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var message = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var customer = await SeedCustomerAsync();

        var voidRequest = await SubmitVoidAsync(sample.Id, head);
        await using (var db = fixture.CreateDbContext(Clock))
            await Requests(db).RefuseAsync(new RefuseOrWithdrawCommand(voidRequest.Id, voidRequest.Version, qa.Id, "Keep it"));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await ReadMessageAsync(message.Id)).Status);

        var customerRequest = await SubmitCustomerAsync(sample.Id, customer.Id, head);
        await using (var db = fixture.CreateDbContext(Clock))
            await Requests(db).WithdrawAsync(new RefuseOrWithdrawCommand(customerRequest.Id, customerRequest.Version, head.Id, "My mistake"));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await ReadMessageAsync(message.Id)).Status);

        await using (var assert = fixture.CreateDbContext(Clock))
        {
            var row = await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id);
            Assert.Equal(SampleStatus.Approved, row.Status);
            Assert.Null(row.CustomerId);
            var summary = await TestServiceFactory.SampleSummary(assert, Clock).GetSummaryAsync(sample.Id);
            Assert.Empty(summary!.Signatures);
            Assert.Empty(await new ElectronicSignatureService(assert, Clock).GetTrailAsync(ReviewEntityTypes.Sample, sample.Id));
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.RefusedActionCode && a.EntityId == voidRequest.Id.ToString() && a.UserId == qa.Id));
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.WithdrawnActionCode && a.EntityId == customerRequest.Id.ToString() && a.UserId == head.Id));
        }
        await RetireOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Real_void_refuses_a_deactivated_requester_and_is_stored_outdated_when_the_sample_changed()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var message = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var request = await SubmitVoidAsync(sample.Id, head);

        await SetActiveAsync(head.Id, false);
        var refused = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, qa));
        Assert.Equal(MessageCodes.SignatureRequestRequesterIneligible, refused.Code);
        await SetActiveAsync(head.Id, true);

        await using (var db = fixture.CreateDbContext(Clock))
        {
            (await db.Samples.SingleAsync(s => s.Id == sample.Id)).CertificateRemarks = "Changed meanwhile";
            await db.SaveChangesAsync();
        }
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => SignAsync(request, qa));

        await using (var assert = fixture.CreateDbContext(Clock))
        {
            Assert.Equal(SignatureRequestStatus.Outdated,
                (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id)).Status);
            Assert.Equal(SampleStatus.Approved, (await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id)).Status);
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.OutdatedActionCode && a.EntityId == request.Id.ToString()));
        }
        Assert.Equal(IntegrationOutboxStatus.Pending, (await ReadMessageAsync(message.Id)).Status);
        await RetireOutboxAsync(sample.Id);

        async Task SetActiveAsync(int userId, bool active)
        {
            await using var db = fixture.CreateDbContext(Clock);
            (await db.Users.SingleAsync(u => u.Id == userId)).IsActive = active;
            await db.SaveChangesAsync();
        }
    }

    [PostgresFact]
    public async Task Customer_change_refuses_an_original_approver_as_the_second_signer()
    {
        var (_, head, _, originalApprover, sample, _) = await SeedDecidedSapSampleAsync();
        var customer = await SeedCustomerAsync();
        var request = await SubmitCustomerAsync(sample.Id, customer.Id, head);

        var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => SignAsync(request, originalApprover));
        Assert.Equal(MessageCodes.SignatureRequestOriginalApproverRefused, ex.Code);

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Null((await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id)).CustomerId);
        Assert.Equal(SignatureRequestStatus.Waiting,
            (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == request.Id)).Status);
    }

    [PostgresFact]
    public async Task A_stale_screen_cannot_submit_a_void_or_customer_request()
    {
        var (_, head, _, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var message = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var customer = await SeedCustomerAsync();

        await using (var db = fixture.CreateDbContext(Clock))
        {
            db.ExpectedVersion = 999999999u;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                VoidService(db).VoidAsync(sample.Id, "Old screen", ActionGuardScenarios.Password, head.Id, null));
        }
        await using (var db = fixture.CreateDbContext(Clock))
        {
            db.ExpectedVersion = 999999999u;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                CustomerService(db).ChangeAsync(sample.Id, new(customer.Id, "Old screen"), head.Id, null));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == sample.Id));
        Assert.Equal(IntegrationOutboxStatus.Pending, (await ReadMessageAsync(message.Id)).Status);
        await RetireOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task A_signed_change_keeps_messages_held_by_another_waiting_request_after_that_request_ends()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Pending);
        var sending = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Sending);
        var customer = await SeedCustomerAsync();

        var voidRequest = await SubmitVoidAsync(sample.Id, head);           // holds both messages
        var customerRequest = await SubmitCustomerAsync(sample.Id, customer.Id, head);
        await SignAsync(customerRequest, qa);

        await using (var db = fixture.CreateDbContext(Clock))
            await Requests(db).WithdrawAsync(new RefuseOrWithdrawCommand(voidRequest.Id, voidRequest.Version, head.Id, "Not needed"));

        foreach (var id in new[] { pending.Id, sending.Id })
        {
            var message = await ReadMessageAsync(id);
            Assert.Equal(IntegrationOutboxStatus.Held, message.Status);
            Assert.Equal(qa.Id, message.HeldByUserId);
        }
        await using var assert = fixture.CreateDbContext(Clock);
        var task = await assert.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == sample.Id);
        Assert.Contains($"{sending.Id} (UsageDecision) may already have been delivered", task.Reason);
        await RetireOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Void_keeps_the_delivery_warning_of_a_message_that_was_sending_when_an_earlier_request_held_it()
    {
        var (_, head, qa, _, sample, lot) = await SeedDecidedSapSampleAsync();
        var sending = await SeedOutboxAsync(sample.Id, lot, IntegrationOutboxStatus.Sending);
        var customer = await SeedCustomerAsync();
        await SubmitCustomerAsync(sample.Id, customer.Id, head);

        await SignAsync(await SubmitVoidAsync(sample.Id, head), qa);

        await using var assert = fixture.CreateDbContext(Clock);
        var task = await assert.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == sample.Id);
        Assert.Contains($"{sending.Id} (UsageDecision) may already have been delivered", task.Reason);
        Assert.Equal(IntegrationOutboxStatus.Held, (await ReadMessageAsync(sending.Id)).Status);
        await RetireOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Sample_signature_trail_shows_both_signatures_only_after_signing()
    {
        var (_, head, qa, _, sample, _) = await SeedDecidedSapSampleAsync();
        var request = await SubmitVoidAsync(sample.Id, head);

        await using (var db = fixture.CreateDbContext(Clock))
            Assert.Empty(await new ElectronicSignatureService(db, Clock).GetTrailAsync(ReviewEntityTypes.Sample, sample.Id));

        await SignAsync(request, qa);

        await using var assert = fixture.CreateDbContext(Clock);
        var trail = await new ElectronicSignatureService(assert, Clock).GetTrailAsync(ReviewEntityTypes.Sample, sample.Id);
        Assert.Equal(
            new[] { nameof(SignatureMeaning.ErpCorrectionApproved), nameof(SignatureMeaning.SampleVoidRequested) },
            trail.Select(s => s.Meaning).OrderBy(m => m, StringComparer.Ordinal));
    }

    [PostgresFact]
    public async Task Requests_are_visible_only_to_the_requester_an_eligible_signer_or_a_reader_of_the_record()
    {
        var (section, head, qa, originalApprover, sample, _) = await SeedDecidedSapSampleAsync();
        var reader = await _scenarios.AnalystAsync(section);
        var stranger = await _scenarios.AnalystAsync(await _scenarios.SectionAsync());
        var request = await SubmitVoidAsync(sample.Id, head);

        await using var db = fixture.CreateDbContext(Clock);
        var service = Requests(db);
        async Task<bool> Listed(User user) =>
            (await service.ListAsync(user.Id, SignatureRequestStatus.Waiting, 1, 100)).Items.Any(r => r.Id == request.Id);

        Assert.True(await Listed(head));
        Assert.True(await Listed(qa));
        Assert.False(await Listed(originalApprover));
        Assert.False(await Listed(reader));
        Assert.False(await Listed(stranger));

        // The record's own screen tells whoever may read the record that a change is waiting.
        foreach (var user in new[] { head, qa, reader })
        {
            Assert.Contains(await service.ForRecordAsync(ReviewEntityTypes.Sample, sample.Id, user.Id), r => r.Id == request.Id);
            Assert.Equal(request.Id, (await service.GetByIdAsync(request.Id, user.Id)).Id);
        }
        Assert.Empty(await service.ForRecordAsync(ReviewEntityTypes.Sample, sample.Id, stranger.Id));
        var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.GetByIdAsync(request.Id, stranger.Id));
        Assert.Equal(MessageCodes.SignatureRequestUnauthorized, denied.Code);

        Assert.Equal(100, (await service.ListAsync(head.Id, null, 1, 5000)).PageSize);
    }

    [PostgresFact]
    public async Task C4_Signature_trail_of_a_request_follows_the_request_read_rule()
    {
        var (section, head, qa, originalApprover, sample, _) = await SeedDecidedSapSampleAsync();
        var outsider = await _scenarios.UserAsync(RoleType.SystemAdministrator, [PermissionConstants.SignaturesManage],
            await _scenarios.SectionAsync());
        SampleVoidOutcome outcome;
        await using (var db = fixture.CreateDbContext(Clock))
            outcome = await VoidService(db).VoidAsync(sample.Id, "Broken bottle", ActionGuardScenarios.Password, head.Id, "10.0.0.2");

        SignaturesController Controller(MicroLimsDbContext db, User user) =>
            new(new ElectronicSignatureService(db, Clock), Requests(db))
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity(
                            [new Claim(ClaimTypes.NameIdentifier, user.Id.ToString())], "test"))
                    }
                }
            };

        await using var read = fixture.CreateDbContext(Clock);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
            Controller(read, outsider).GetTrail(nameof(SignatureRequest), outcome.Request!.Id));
        var ok = Assert.IsType<OkObjectResult>(
            await Controller(read, head).GetTrail(nameof(SignatureRequest), outcome.Request!.Id));
        Assert.NotNull(ok.Value);
    }

    // The register sends the version it was given back as If-Match. A row without the real
    // version made every signature from the register fail as "changed by someone else".
    [PostgresFact]
    public async Task The_register_row_carries_the_version_a_void_request_accepts()
    {
        var (_, head, _, _, sample, _) = await SeedDecidedSapSampleAsync();

        uint listed, single;
        await using (var read = fixture.CreateDbContext(Clock))
        {
            var workspace = new TestingWorkspaceService(read, new UserSectionScopeService(read), Clock);
            var page = await workspace.GetActiveSamplesAsync(
                new TestingWorkspaceFilterDto { Search = sample.ReferenceNumber, Page = 1, PageSize = 25 }, head.Id);
            listed = Assert.Single(page.Items, r => r.SampleId == sample.Id).Version;
            single = (await workspace.GetSampleAsync(sample.Id, head.Id))!.Version;
        }

        await using (var act = fixture.CreateDbContext(Clock))
        {
            act.ExpectedVersion = listed;
            var outcome = await VoidService(act).VoidAsync(
                sample.Id, "Wrong batch", ActionGuardScenarios.Password, head.Id, null);
            Assert.True(outcome.Waiting);
        }

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Equal(await assert.Samples.AsNoTracking().Where(s => s.Id == sample.Id).Select(s => s.Version).SingleAsync(), single);
        Assert.Equal(SignatureRequestStatus.Waiting,
            (await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.SampleId == sample.Id)).Status);
    }
}
