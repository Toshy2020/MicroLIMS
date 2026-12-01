using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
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
public class ErpCorrectionPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    [PostgresFact]
    public Task Every_post_decision_change_path_requires_qa_approval() =>
        PostgresCases.RunAsync(["VoidApproved", "VoidRejected", "ReopenApproved"], async path =>
        {
            var section1 = await _scenarios.SectionAsync();
            var section2 = await _scenarios.SectionAsync();
            var reviewer = await _scenarios.ReviewerAsync(section1);
            var head = await _scenarios.HeadAsync(section1, section2);
            var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
            await SeedMappedResultAsync(section1, seed.Orders[0]);
            var targetStatus = path == "VoidRejected" ? SampleStatus.Rejected : SampleStatus.Approved;
            var decision = path == "VoidRejected" ? ApprovalDecision.Reject : ApprovalDecision.Approve;
            await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, targetStatus, targetStatus == SampleStatus.Approved ? "A" : "R");

            await using (var decideDb = fixture.CreateDbContext(Clock))
                await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, decision);

            await using (var actDb = fixture.CreateDbContext(Clock))
            {
                BusinessRuleException ex;
                if (path == "ReopenApproved")
                {
                    ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                        AddLaboratory(actDb).AddAsync(seed.Sample.Id, section2.Id, head.Id, ActionGuardScenarios.Password,
                            "Add lab without QA", "127.0.0.1", qaApproval: null));
                }
                else
                {
                    ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                        SampleCorrection(actDb).VoidAsync(seed.Sample.Id, "Void without QA", ActionGuardScenarios.Password,
                            head.Id, "127.0.0.1", qaApproval: null));
                }

                Assert.Equal(MessageCodes.ErpCorrectionApprovalRequired, ex.Code);
            }

            await using var assertDb = fixture.CreateDbContext(Clock);
            var persisted = await assertDb.Samples.AsNoTracking()
                .Include(s => s.TestOrders)
                .SingleAsync(s => s.Id == seed.Sample.Id);
            Assert.Equal(targetStatus, persisted.Status);
            Assert.Single(persisted.TestOrders);
            Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
                .Where(t => t.SampleId == seed.Sample.Id).ToListAsync());
            Assert.False(await assertDb.ElectronicSignatures.AsNoTracking()
                .AnyAsync(s => s.EntityId == seed.Sample.Id && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved));
            var messages = await MessagesAsync(assertDb, seed.Sample.Id);
            Assert.Equal(3, messages.Count);
            Assert.All(messages, m => Assert.Equal(IntegrationOutboxStatus.Pending, m.Status));
        });

    [PostgresFact]
    public async Task Void_with_qa_approval_holds_undelivered_outbox_creates_one_task_and_audits()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        var lot = await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        long deliveredId;
        long sendingId;
        long failedId;
        long pendingId;
        uint versionBeforeVoid;
        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var sample = await arrangeDb.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            versionBeforeVoid = sample.Version;

            var rows = await arrangeDb.IntegrationOutboxMessages
                .Where(m => m.SampleId == seed.Sample.Id)
                .OrderBy(m => m.Id)
                .ToListAsync();
            // UsageDecision -> Delivered (must stay immutable)
            rows[0].Status = IntegrationOutboxStatus.Delivered;
            rows[0].DeliveredAtUtc = ActionGuardScenarios.Now;
            deliveredId = rows[0].Id;
            // Results -> Sending (picked up by agent; must become Held and clear pickup)
            rows[1].Status = IntegrationOutboxStatus.Sending;
            rows[1].PickedUpByAgentCode = "AGENT-01";
            rows[1].PickedUpAtUtc = ActionGuardScenarios.Now;
            sendingId = rows[1].Id;
            // Certificate -> Failed (must become Held)
            rows[2].Status = IntegrationOutboxStatus.Failed;
            rows[2].LastError = "timeout";
            failedId = rows[2].Id;

            // Extra Pending ERP row for same sample (must become Held)
            var extraPending = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp,
                OrderingKey = lot,
                InspectionLotNumber = lot,
                SampleId = seed.Sample.Id,
                Type = "Results",
                PayloadJson = "{}",
                MessageGuid = Guid.NewGuid(),
                Status = IntegrationOutboxStatus.Pending,
                CreatedAtUtc = ActionGuardScenarios.Now,
                NextAttemptAtUtc = ActionGuardScenarios.Now
            };
            arrangeDb.IntegrationOutboxMessages.Add(extraPending);
            await arrangeDb.SaveChangesAsync();
            pendingId = extraPending.Id;
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            await SampleCorrection(actDb).VoidAsync(
                seed.Sample.Id,
                "Container damaged in retention",
                ActionGuardScenarios.Password,
                head.Id,
                "10.0.0.5",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "QA approves voiding"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var persistedSample = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
        Assert.Equal(SampleStatus.Voided, persistedSample.Status);

        var qaSig = await assertDb.ElectronicSignatures.AsNoTracking()
            .SingleAsync(s => s.EntityType == ReviewEntityTypes.Sample
                && s.EntityId == seed.Sample.Id
                && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved);
        Assert.Equal(qa.Id, qaSig.UserId);
        Assert.Contains($"v{versionBeforeVoid}", qaSig.Comment ?? "");
        Assert.Contains("Void", qaSig.Comment ?? "");

        var voidSig = await assertDb.ElectronicSignatures.AsNoTracking()
            .SingleAsync(s => s.EntityType == ReviewEntityTypes.Sample
                && s.EntityId == seed.Sample.Id
                && s.MeaningOfSignature == SignatureMeaning.SampleVoided);
        Assert.Equal(head.Id, voidSig.UserId);

        var outbox = await assertDb.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.SampleId == seed.Sample.Id)
            .ToDictionaryAsync(m => m.Id);
        Assert.Equal(IntegrationOutboxStatus.Delivered, outbox[deliveredId].Status);
        Assert.Null(outbox[deliveredId].HeldByUserId);

        foreach (var heldId in new[] { sendingId, failedId, pendingId })
        {
            Assert.Equal(IntegrationOutboxStatus.Held, outbox[heldId].Status);
            Assert.Equal(qa.Id, outbox[heldId].HeldByUserId);
            Assert.Contains("QA approves voiding", outbox[heldId].HeldReason ?? "");
            Assert.Null(outbox[heldId].PickedUpByAgentCode);
            Assert.Null(outbox[heldId].PickedUpAtUtc);
        }

        var task = await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .SingleAsync(t => t.SampleId == seed.Sample.Id);
        Assert.Equal(lot, task.InspectionLotNumber);
        Assert.Equal(qa.Id, task.CreatedByUserId);
        Assert.Equal("QA approves voiding", task.Reason);
        Assert.Null(task.ClosedAtUtc);

        var qaAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.SampleId == seed.Sample.Id && a.ActionCode == "ERP_POST_DECISION_CORRECTION_APPROVED");
        Assert.Equal(qa.Id, qaAudit.UserId);

        var voidAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.SampleId == seed.Sample.Id && a.ActionCode == SampleCorrectionService.VoidedActionCode);
        Assert.Equal(head.Id, voidAudit.UserId);
    }

    [PostgresFact]
    public async Task Reopen_with_qa_approval_holds_outbox_creates_task_and_redecision_writes_no_new_outbox_rows()
    {
        var section1 = await _scenarios.SectionAsync();
        var section2 = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section1);
        var reviewer2 = await _scenarios.ReviewerAsync(section2);
        var head = await _scenarios.HeadAsync(section1, section2);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
        await SeedMappedResultAsync(section1, seed.Orders[0]);
        await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, ApprovalDecision.Approve);

        await using (var reopenDb = fixture.CreateDbContext(Clock))
        {
            await AddLaboratory(reopenDb).AddAsync(
                seed.Sample.Id, section2.Id, head.Id, ActionGuardScenarios.Password, "Add micro lab", "10.0.0.6",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "QA approves adding lab"));
        }

        await using (var verifyReopen = fixture.CreateDbContext(Clock))
        {
            var reopened = await verifyReopen.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
            Assert.Equal(SampleStatus.InTesting, reopened.Status);
            var messages = await MessagesAsync(verifyReopen, seed.Sample.Id);
            Assert.Equal(3, messages.Count);
            Assert.All(messages, m =>
            {
                Assert.Equal(IntegrationOutboxStatus.Held, m.Status);
                Assert.Equal(qa.Id, m.HeldByUserId);
            });
            Assert.Single(await verifyReopen.ErpManualCorrectionTasks.AsNoTracking()
                .Where(t => t.SampleId == seed.Sample.Id && t.ClosedAtUtc == null).ToListAsync());
        }

        // Complete second section and re-decide -> must NOT create new outbox rows.
        var analyst2 = await _scenarios.AnalystAsync(section2);
        int order2Id;
        await using (var prepSecondDecision = fixture.CreateDbContext(Clock))
        {
            var order2 = await prepSecondDecision.TestOrders
                .SingleAsync(o => o.SampleId == seed.Sample.Id && o.SectionId == section2.Id);
            order2Id = order2.Id;
            order2.Status = ApprovalStatus.Reviewed;
            order2.CurrentStep = WorkflowStep.Reviewed;
            var signoff2 = await prepSecondDecision.SampleSectionSignoffs
                .SingleAsync(s => s.SampleId == seed.Sample.Id && s.SectionId == section2.Id);
            signoff2.Status = SectionSignoffStatus.UnderApproval;
            signoff2.ReviewedByUserId = reviewer2.Id;
            signoff2.ReviewedAt = ActionGuardScenarios.Now;
            var sample = await prepSecondDecision.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
            sample.Status = SampleStatus.UnderApproval;
            await prepSecondDecision.SaveChangesAsync();
        }
        await _scenarios.AnalysisAsync(order2Id, analyst2);

        await using (var reDecideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(reDecideDb, seed.Sample.Id, head.Id, section2.Id, ApprovalDecision.Approve);

        await using var finalAssert = fixture.CreateDbContext(Clock);
        var finalSample = await finalAssert.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.Sample.Id);
        Assert.Equal(SampleStatus.Approved, finalSample.Status);
        var finalMessages = await MessagesAsync(finalAssert, seed.Sample.Id);
        Assert.Equal(3, finalMessages.Count);
    }

    [PostgresFact]
    public async Task Second_post_decision_change_does_not_duplicate_open_manual_task()
    {
        var section1 = await _scenarios.SectionAsync();
        var section2 = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section1);
        var head = await _scenarios.HeadAsync(section1, section2);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section1, reviewer.Id);
        await SeedMappedResultAsync(section1, seed.Orders[0]);
        await LinkAndEnsureItemForSecondLabAsync(seed.Sample.Id, section2, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section1.Id, ApprovalDecision.Approve);

        // 1st post-decision change: reopen
        await using (var reopenDb = fixture.CreateDbContext(Clock))
        {
            await AddLaboratory(reopenDb).AddAsync(
                seed.Sample.Id, section2.Id, head.Id, ActionGuardScenarios.Password, "Add lab", "10.0.0.7",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "First QA approval"));
        }

        // 2nd post-decision change (while InTesting, UsageDecision outbox row already exists -> gate still fires!): void
        await using (var voidWithoutQa = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SampleCorrection(voidWithoutQa).VoidAsync(seed.Sample.Id, "Void after reopen", ActionGuardScenarios.Password,
                    head.Id, "10.0.0.7", qaApproval: null));
            Assert.Equal(MessageCodes.ErpCorrectionApprovalRequired, ex.Code);
        }

        await using (var voidWithQa = fixture.CreateDbContext(Clock))
        {
            await SampleCorrection(voidWithQa).VoidAsync(seed.Sample.Id, "Void after reopen", ActionGuardScenarios.Password,
                head.Id, "10.0.0.7",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "Second QA approval"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var openTasks = await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == seed.Sample.Id && t.ClosedAtUtc == null)
            .ToListAsync();
        Assert.Single(openTasks);
    }

    [PostgresFact]
    public async Task Qa_self_approval_original_approver_non_qa_signer_wrong_password_and_stale_version_refused()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var admin = await _scenarios.UserAsync(RoleType.SystemAdministrator, []);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        // 1. Self-approval (qaUser == actingUser)
        await using (var selfDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SampleCorrection(selfDb).VoidAsync(seed.Sample.Id, "Self void", ActionGuardScenarios.Password,
                    qa.Id, "10.0.0.8",
                    qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "Self approve")));
            Assert.Equal(MessageCodes.ErpCorrectionSelfApprovalRefused, ex.Code);
        }

        // 2. Non-QA signer (SectionHead and SystemAdministrator)
        foreach (var nonQa in new[] { head, admin })
        {
            await using var nonQaDb = fixture.CreateDbContext(Clock);
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SampleCorrection(nonQaDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password,
                    reviewer.Id, "10.0.0.8",
                    qaApproval: new PostDecisionApproval(nonQa.Username, ActionGuardScenarios.Password, "Not QA")));
            Assert.Equal(MessageCodes.ErpCorrectionApproverUnauthorized, ex.Code);
        }

        // 3. Original approver holding Erp.ApproveCorrection (role-change loophole)
        var qaOriginalApprover = await CreateQaWithErpApprovalAsync();
        await using (var origSetup = fixture.CreateDbContext(Clock))
        {
            var s = await origSetup.Samples.Include(x => x.SectionSignoffs).SingleAsync(x => x.Id == seed.Sample.Id);
            s.ApprovedByUserId = qaOriginalApprover.Id;
            await origSetup.SaveChangesAsync();
        }
        await using (var origDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                SampleCorrection(origDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password,
                    head.Id, "10.0.0.8",
                    qaApproval: new PostDecisionApproval(qaOriginalApprover.Username, ActionGuardScenarios.Password, "Was approver")));
            Assert.Equal(MessageCodes.ErpCorrectionOriginalApproverRefused, ex.Code);
        }

        // 4. Wrong QA password -> SignatureVerificationException + SignatureFailed logged, nothing mutated
        await using (var wrongPwDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                SampleCorrection(wrongPwDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password,
                    head.Id, "10.0.0.8",
                    qaApproval: new PostDecisionApproval(qa.Username, "WrongPassword!99", "Wrong password")));
        }

        await using (var checkWrongPw = fixture.CreateDbContext(Clock))
        {
            Assert.True(await checkWrongPw.AuditLogs.AsNoTracking()
                .AnyAsync(a => a.UserId == qa.Id && a.Action == "SignatureFailed"));
            Assert.Equal(SampleStatus.Approved, await checkWrongPw.Samples.AsNoTracking()
                .Where(s => s.Id == seed.Sample.Id).Select(s => s.Status).SingleAsync());
        }

        // 5. Stale If-Match version -> DbUpdateConcurrencyException
        await using (var staleDb = fixture.CreateDbContext(Clock))
        {
            staleDb.ExpectedVersion = 999999999u;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                SampleCorrection(staleDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password,
                    head.Id, "10.0.0.8",
                    qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "Stale version")));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.Equal(SampleStatus.Approved, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == seed.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == seed.Sample.Id).ToListAsync());
    }

    [PostgresFact]
    public async Task Non_sap_and_pre_decision_sap_samples_bypass_gate()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);

        // Non-SAP decided sample
        var nonSap = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, nonSap.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        await using (var voidNonSap = fixture.CreateDbContext(Clock))
            await SampleCorrection(voidNonSap).VoidAsync(nonSap.Sample.Id, "Non-SAP void", ActionGuardScenarios.Password,
                head.Id, "10.0.0.9", qaApproval: null);

        // Pre-decision SAP-linked sample (InTesting)
        var preSap = await _scenarios.SampleAsync(section, SampleStatus.InTesting, ApprovalStatus.Pending,
            WorkflowStep.Waiting, SectionSignoffStatus.InTesting);
        await LinkAsync(preSap.Sample.Id, SampleStatus.Approved, "A");

        await using (var voidPreSap = fixture.CreateDbContext(Clock))
            await SampleCorrection(voidPreSap).VoidAsync(preSap.Sample.Id, "Pre-decision SAP void", ActionGuardScenarios.Password,
                head.Id, "10.0.0.9", qaApproval: null);

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == nonSap.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Equal(SampleStatus.Voided, await assertDb.Samples.AsNoTracking()
            .Where(s => s.Id == preSap.Sample.Id).Select(s => s.Status).SingleAsync());
        Assert.Empty(await assertDb.ErpManualCorrectionTasks.AsNoTracking()
            .Where(t => t.SampleId == nonSap.Sample.Id || t.SampleId == preSap.Sample.Id).ToListAsync());
    }

    [PostgresFact]
    public async Task Held_message_release_requires_qa_signature_and_refuses_open_task_or_missing_certificate()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var admin = await _scenarios.UserAsync(RoleType.SystemAdministrator, []);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve, new FailingStorage());

        // Void with QA approval -> holds UsageDecision & Results and opens a manual correction task.
        // Certificate was already Held by ErpFinalDecisionHook with null AttachmentStorageKey.
        await using (var voidDb = fixture.CreateDbContext(Clock))
        {
            await SampleCorrection(voidDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password, head.Id, "10.0.0.10",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "Hold and manual fix"));
        }

        long usageDecisionId;
        long certificateId;
        int taskId;
        await using (var readDb = fixture.CreateDbContext(Clock))
        {
            var msgs = await MessagesAsync(readDb, seed.Sample.Id);
            usageDecisionId = msgs[0].Id;
            certificateId = msgs[2].Id;
            taskId = (await readDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == seed.Sample.Id)).Id;
        }

        // 1. Non-QA caller refused
        foreach (var nonQa in new[] { head, admin })
        {
            await using var nonQaDb = fixture.CreateDbContext(Clock);
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                ErpCorrection(nonQaDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, nonQa.Id, nonQa.Username,
                    ActionGuardScenarios.Password, "Not QA", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpCorrectionApproverUnauthorized, ex.Code);
        }

        // 2. Refused while an open manual correction task exists
        await using (var openTaskDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(openTaskDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Try release with open task", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxReleaseOpenTaskExists, ex.Code);
        }

        // Close manual correction task
        await using (var closeTaskDb = fixture.CreateDbContext(Clock))
            await ErpCorrection(closeTaskDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Corrected in SAP manually");

        // 3. Refused for Certificate with missing attachment
        await using (var certDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(certDb).ReleaseHeldOutboxMessageAsync(certificateId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Try release missing cert", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxReleaseCertificateIncomplete, ex.Code);
        }

        // 4. Wrong QA password refused
        await using (var wrongPwDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                ErpCorrection(wrongPwDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    "WrongPassword!99", "Wrong pw", "10.0.0.10"));
        }

        // 5. Valid QA release with e-signature succeeds
        await using (var releaseDb = fixture.CreateDbContext(Clock))
        {
            var dto = await ErpCorrection(releaseDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                ActionGuardScenarios.Password, "SAP verified, release message", "10.0.0.10");
            Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
            Assert.False(dto.PayloadRebuilt);
        }

        // 6. Releasing a non-Held message (now Pending) is refused
        await using (var notHeldDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(notHeldDb).ReleaseHeldOutboxMessageAsync(usageDecisionId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Release again", "10.0.0.10"));
            Assert.Equal(MessageCodes.ErpOutboxNotHeld, ex.Code);
        }

        await using (var assertDb = fixture.CreateDbContext(Clock))
        {
            var released = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == usageDecisionId);
            Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
            Assert.Null(released.HeldByUserId);
            Assert.Null(released.HeldReason);

            var sig = await assertDb.ElectronicSignatures.AsNoTracking()
                .SingleAsync(s => s.EntityType == nameof(IntegrationOutboxMessage)
                    && s.EntityId == (int)usageDecisionId
                    && s.MeaningOfSignature == SignatureMeaning.ErpHeldMessageReleased);
            Assert.Equal(qa.Id, sig.UserId);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.ActionCode == "ERP_OUTBOX_HOLD_RELEASED" && a.EntityId == usageDecisionId.ToString());
            Assert.Equal(qa.Id, audit.UserId);
        }

        // 7. Dispatcher claims & delivers the released row
        var transport = new StubErpTransport();
        await using (var dispatchDb = fixture.CreateDbContext(Clock))
        {
            var dispatcher = new IntegrationOutboxDispatcher(
                dispatchDb,
                new StubChannelRouter(transport),
                new InMemoryFileStorageService(),
                new AuditEventService(dispatchDb, new DatabaseSequenceHelper(dispatchDb), Clock),
                new ConfigurationBuilder().Build(),
                new LabClock(Clock, LabClock.Default.LabTimeZone));
            await dispatcher.DispatchBatchAsync(100);
        }

        await using var afterDispatch = fixture.CreateDbContext(Clock);
        var delivered = await afterDispatch.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == usageDecisionId);
        Assert.Equal(IntegrationOutboxStatus.Delivered, delivered.Status);
        Assert.Contains(usageDecisionId, transport.SentIds);
    }

    [PostgresFact]
    public async Task Held_message_rebuild_on_release_refuses_while_unmapped_and_succeeds_after_mapping_fixed()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await _scenarios.AnalysisAsync(seed.Orders[0].Id, analyst);
        await LinkWithoutDecisionMappingAsync(seed.Sample.Id);

        // Temporarily deactivate any Approved decision mapping so UsageDecision is held by ErpFinalDecisionHook
        List<int> deactivatedDecisionIds;
        await using (var prepDb = fixture.CreateDbContext(Clock))
        {
            var active = await prepDb.ErpDecisionMappings
                .Where(m => m.Decision == nameof(SampleStatus.Approved) && m.IsActive)
                .ToListAsync();
            deactivatedDecisionIds = active.Select(m => m.Id).ToList();
            foreach (var m in active)
                m.IsActive = false;
            await prepDb.SaveChangesAsync();
        }

        try
        {
            await using (var decideDb = fixture.CreateDbContext(Clock))
                await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

            long decisionMsgId;
            long resultsMsgId;
            await using (var readDb = fixture.CreateDbContext(Clock))
            {
                var msgs = await MessagesAsync(readDb, seed.Sample.Id);
                Assert.Equal(IntegrationOutboxStatus.Held, msgs[0].Status);
                Assert.Null(msgs[0].HeldByUserId);
                Assert.Equal(IntegrationOutboxStatus.Held, msgs[1].Status);
                Assert.Null(msgs[1].HeldByUserId);
                decisionMsgId = msgs[0].Id;
                resultsMsgId = msgs[1].Id;
            }

            // Still unmapped -> release MUST be refused with same hold code
            await using (var refuseDecisionDb = fixture.CreateDbContext(Clock))
            {
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    ErpCorrection(refuseDecisionDb).ReleaseHeldOutboxMessageAsync(decisionMsgId, qa.Id, qa.Username,
                        ActionGuardScenarios.Password, "Try before mapping", "10.0.0.11"));
                Assert.Equal(MessageCodes.ErpDecisionMappingMissing, ex.Code);
            }
            await using (var refuseResultsDb = fixture.CreateDbContext(Clock))
            {
                var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    ErpCorrection(refuseResultsDb).ReleaseHeldOutboxMessageAsync(resultsMsgId, qa.Id, qa.Username,
                        ActionGuardScenarios.Password, "Try before mapping", "10.0.0.11"));
                Assert.Equal(MessageCodes.ErpResultsNoMappedResults, ex.Code);
            }

            // Fix both mappings
            await using (var fixDb = fixture.CreateDbContext(Clock))
            {
                if (deactivatedDecisionIds.Count > 0)
                {
                    var existing = await fixDb.ErpDecisionMappings
                        .FirstAsync(m => m.Id == deactivatedDecisionIds[0]);
                    existing.IsActive = true;
                    existing.SapCode = "A-FIXED";
                }
                else
                {
                    fixDb.ErpDecisionMappings.Add(new ErpDecisionMapping
                    {
                        Decision = nameof(SampleStatus.Approved),
                        SapCode = "A-FIXED",
                        IsActive = true
                    });
                }
                fixDb.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
                {
                    TestCode = seed.Orders[0].TestCode,
                    ParameterName = "Result",
                    Characteristic = "CH-REBUILT",
                    IsActive = true
                });
                await fixDb.SaveChangesAsync();
            }

            // Release both -> rebuilds payload from recorded data through current mapping
            await using (var relDecisionDb = fixture.CreateDbContext(Clock))
            {
                var dto = await ErpCorrection(relDecisionDb).ReleaseHeldOutboxMessageAsync(decisionMsgId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Decision mapping fixed", "10.0.0.11");
                Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
                Assert.True(dto.PayloadRebuilt);
            }
            await using (var relResultsDb = fixture.CreateDbContext(Clock))
            {
                var dto = await ErpCorrection(relResultsDb).ReleaseHeldOutboxMessageAsync(resultsMsgId, qa.Id, qa.Username,
                    ActionGuardScenarios.Password, "Characteristic mapping fixed", "10.0.0.11");
                Assert.Equal(IntegrationOutboxStatus.Pending, dto.Status);
                Assert.True(dto.PayloadRebuilt);
            }

            await using var assertDb = fixture.CreateDbContext(Clock);
            var rebuiltDecision = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == decisionMsgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, rebuiltDecision.Status);
            using (var doc = JsonDocument.Parse(rebuiltDecision.PayloadJson))
                Assert.Equal("A-FIXED", doc.RootElement.GetProperty("decisionCode").GetString());

            var rebuiltResults = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == resultsMsgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, rebuiltResults.Status);
            using (var doc = JsonDocument.Parse(rebuiltResults.PayloadJson))
            {
                var item = Assert.Single(doc.RootElement.GetProperty("results").EnumerateArray());
                Assert.Equal("CH-REBUILT", item.GetProperty("characteristic").GetString());
                Assert.Equal("2.5", item.GetProperty("value").GetString());
            }
        }
        finally
        {
            if (deactivatedDecisionIds.Count > 0)
            {
                await using var restoreDb = fixture.CreateDbContext(Clock);
                foreach (var id in deactivatedDecisionIds)
                {
                    var m = await restoreDb.ErpDecisionMappings.SingleOrDefaultAsync(x => x.Id == id);
                    if (m is not null) m.IsActive = true;
                }
                await restoreDb.SaveChangesAsync();
            }
        }
    }

    [PostgresFact]
    public async Task Manual_correction_task_closed_by_qa_with_comment_and_guards_enforced()
    {
        var section = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section);
        var head = await _scenarios.HeadAsync(section);
        var qa = await CreateQaWithErpApprovalAsync();
        var seed = await _scenarios.UnderApprovalAsync(section, reviewer.Id);
        await SeedMappedResultAsync(section, seed.Orders[0]);
        await LinkAsync(seed.Sample.Id, SampleStatus.Approved, "A");

        await using (var decideDb = fixture.CreateDbContext(Clock))
            await DecideAsync(decideDb, seed.Sample.Id, head.Id, section.Id, ApprovalDecision.Approve);

        await using (var voidDb = fixture.CreateDbContext(Clock))
        {
            await SampleCorrection(voidDb).VoidAsync(seed.Sample.Id, "Void", ActionGuardScenarios.Password, head.Id, "10.0.0.12",
                qaApproval: new PostDecisionApproval(qa.Username, ActionGuardScenarios.Password, "Need manual SAP update"));
        }

        int taskId;
        uint taskVersion;
        await using (var readDb = fixture.CreateDbContext(Clock))
        {
            var task = await readDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == seed.Sample.Id);
            taskId = task.Id;
            taskVersion = task.Version;
        }

        // Non-QA refused
        await using (var nonQaDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                ErpCorrection(nonQaDb).CloseManualCorrectionTaskAsync(taskId, head.Id, "Head closing"));
            Assert.Equal(MessageCodes.ErpCorrectionApproverUnauthorized, ex.Code);
        }

        // Blank comment refused
        await using (var blankDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(blankDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "   "));
            Assert.Equal(MessageCodes.ErpManualTaskCloseCommentRequired, ex.Code);
        }

        // Stale version refused
        await using (var staleDb = fixture.CreateDbContext(Clock))
        {
            staleDb.ExpectedVersion = taskVersion + 100u;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                ErpCorrection(staleDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Stale close"));
        }

        // Valid close by QA
        await using (var closeDb = fixture.CreateDbContext(Clock))
        {
            closeDb.ExpectedVersion = taskVersion;
            var dto = await ErpCorrection(closeDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Updated UD in SAP QA32");
            Assert.Equal(qa.Id, dto.ClosedByUserId);
            Assert.Equal("Updated UD in SAP QA32", dto.ClosedComment);
            Assert.NotNull(dto.ClosedAtUtc);
        }

        // Double close refused
        await using (var doubleDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(doubleDb).CloseManualCorrectionTaskAsync(taskId, qa.Id, "Close twice"));
            Assert.Equal(MessageCodes.ErpManualTaskAlreadyClosed, ex.Code);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var closed = await assertDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.Id == taskId);
        Assert.Equal(qa.Id, closed.ClosedByUserId);
        Assert.Equal("Updated UD in SAP QA32", closed.ClosedComment);
        Assert.NotNull(closed.ClosedAtUtc);
        Assert.True(await assertDb.AuditLogs.AsNoTracking()
            .AnyAsync(a => a.ActionCode == "ERP_MANUAL_CORRECTION_TASK_CLOSED" && a.EntityId == taskId.ToString() && a.UserId == qa.Id));
    }

    // --- Helpers ---

    private async Task<User> CreateQaWithErpApprovalAsync()
    {
        var qa = await _scenarios.UserAsync(RoleType.Qa, []);
        await using var db = fixture.CreateDbContext(Clock);
        var perm = await db.Permissions.SingleAsync(p => p.Code == PermissionConstants.ErpApproveCorrection);
        if (!await db.RolePermissions.AnyAsync(rp => rp.RoleId == qa.RoleId && rp.PermissionId == perm.Id))
        {
            db.RolePermissions.Add(new RolePermission { RoleId = qa.RoleId, PermissionId = perm.Id });
            await db.SaveChangesAsync();
        }
        return qa;
    }

    private static PostDecisionCorrectionGate Gate(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock), new PermissionService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock), Clock);

    private static SampleCorrectionService SampleCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock), Clock, postDecisionGate: Gate(db));

    private static AddLaboratoryService AddLaboratory(MicroLimsDbContext db) =>
        new(db, TestServiceFactory.ReviewGate(db), Gate(db));

    private static ErpCorrectionService ErpCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock), new PermissionService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock),
            new ErpDecisionPayloadBuilder(db, TestServiceFactory.SampleSummary(db, Clock), Clock), Clock);

    private static ErpFinalDecisionHook ErpHook(MicroLimsDbContext db) =>
        new(db, TestServiceFactory.SampleSummary(db, Clock), new NotificationPublisher(db, Clock), Clock);

    private static SampleApprovalService Approval(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, TestServiceFactory.ReviewGate(db), TestServiceFactory.SampleSummary(db, Clock),
            TestServiceFactory.Archive(db, storage), TestServiceFactory.ResultProjection(db),
            new ReferenceNumberGenerator(db, Clock), new UserSectionScopeService(db),
            new SegregationOfDutiesGuard(db), new TestOrderOutcomeService(db),
            new OosGate(db, new OosOpeningRule(db)), Clock,
            finalDecisionHooks: [ErpHook(db)]);

    private static Task DecideAsync(MicroLimsDbContext db, int sampleId, int headId, int sectionId,
        ApprovalDecision decision, IFileStorageService? storage = null) =>
        Approval(db, storage).DecideAsync(sampleId, headId, ActionGuardScenarios.Password,
            decision, "Final decision", null, sectionId: sectionId);

    private async Task SeedMappedResultAsync(DocumentSection section, TestOrder order, string characteristic = "CH-1")
    {
        var analyst = await _scenarios.AnalystAsync(section);
        await _scenarios.AnalysisAsync(order.Id, analyst);
        await using var arrange = fixture.CreateDbContext(Clock);
        arrange.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
        {
            TestCode = order.TestCode, ParameterName = "Result", Characteristic = characteristic
        });
        await arrange.SaveChangesAsync();
    }

    private async Task<string> LinkAsync(int sampleId, SampleStatus decision, string code)
    {
        await using var arrange = fixture.CreateDbContext(Clock);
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
        if (!await arrange.ErpDecisionMappings.AnyAsync(m => m.Decision == decisionName && m.IsActive))
            arrange.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = decisionName, SapCode = code, IsActive = true });
        await arrange.SaveChangesAsync();
        return lot;
    }

    private async Task LinkWithoutDecisionMappingAsync(int sampleId)
    {
        await using var arrange = fixture.CreateDbContext(Clock);
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        sample.ExpectedSample = new ExpectedSample
        {
            Item = new Item { Code = lot, Name = "ERP item", IsActive = true },
            InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        await arrange.SaveChangesAsync();
    }

    private async Task LinkAndEnsureItemForSecondLabAsync(int sampleId, DocumentSection section2, SampleStatus decision, string code)
    {
        var testCode2 = await _scenarios.TestDefinitionAsync(section2, WorkflowType.Measurement);
        await using var arrange = fixture.CreateDbContext(Clock);
        var lot = Guid.NewGuid().ToString("N");
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        var item = new Item
        {
            Code = lot,
            Name = "ERP multi-lab item",
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        item.AssignedTests.Add(new SampleTest { TestCode = testCode2, DisplayName = testCode2 });
        arrange.Items.Add(item);
        await arrange.SaveChangesAsync();

        sample.ItemId = item.Id;
        sample.Grade = "USP";
        sample.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id,
            InspectionLotNumber = lot,
            Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id,
            CreatedAtUtc = ActionGuardScenarios.Now
        };
        sample.InspectionLotNumber = lot;
        arrange.Specifications.Add(new Specification { ItemId = item.Id, TestCode = testCode2, Grade = "USP" });
        var decisionName = decision.ToString();
        if (!await arrange.ErpDecisionMappings.AnyAsync(m => m.Decision == decisionName && m.IsActive))
            arrange.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = decisionName, SapCode = code, IsActive = true });
        await arrange.SaveChangesAsync();
    }

    private static Task<List<IntegrationOutboxMessage>> MessagesAsync(MicroLimsDbContext db, int sampleId) =>
        db.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == sampleId)
            .OrderBy(m => m.Id)
            .ToListAsync();

    private sealed class FailingStorage : IFileStorageService
    {
        public Task<string> SaveAsync(string fileName, byte[] content) =>
            throw new IOException("Simulated storage outage");
        public Task<byte[]> ReadAsync(string path) =>
            throw new IOException("Simulated storage outage");
    }

    private sealed class StubErpTransport : IIntegrationOutboxTransport
    {
        public List<long> SentIds { get; } = [];
        public Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default)
        {
            SentIds.Add(message.Id);
            return Task.FromResult(new DeliveryResult(Succeeded: true, HttpStatusCode: 200));
        }
    }

    private sealed class StubChannelRouter(IIntegrationOutboxTransport transport) : IIntegrationChannelRouter
    {
        public IIntegrationOutboxTransport Resolve(IntegrationOutboxChannel channel) => transport;
    }
}
