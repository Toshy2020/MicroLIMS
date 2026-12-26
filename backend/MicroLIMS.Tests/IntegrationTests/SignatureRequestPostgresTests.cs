using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.SignatureRequests;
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
[Trait("Requirement", "FS-SIG-006")]
[Trait("Requirement", "FS-SIG-007")]
public sealed class SignatureRequestPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    private sealed class TestHandler(
        SignatureRequestKind kind,
        MicroLimsDbContext db,
        Func<SignatureRequest, CancellationToken, Task<string?>>? checkRequester = null,
        Func<SignatureRequest, int, CancellationToken, Task<string?>>? checkSigner = null,
        Func<SignatureRequest, CancellationToken, Task<string?>>? checkCurrent = null,
        Func<SignatureRequest, int, ElectronicSignature, string, CancellationToken, Task>? apply = null,
        Func<SignatureRequest, CancellationToken, Task<long?>>? sampleVersionForSign = null) : ISignatureRequestHandler
    {
        public SignatureRequestKind Kind => kind;
        public SignatureMeaning SecondSignatureMeaning => SignatureMeaning.ErpCorrectionApproved;

        public Task<string?> CheckRequesterStillEligibleAsync(SignatureRequest request, CancellationToken ct) =>
            checkRequester is null ? Task.FromResult<string?>(null) : checkRequester(request, ct);

        public async Task<IReadOnlyDictionary<int, string>> SignerRefusalsAsync(
            IReadOnlyCollection<SignatureRequest> requests, int signerUserId, CancellationToken ct)
        {
            var refusals = new Dictionary<int, string>();
            foreach (var request in requests)
                if (checkSigner is not null && await checkSigner(request, signerUserId, ct) is { } refusal)
                    refusals[request.Id] = refusal;
            return refusals;
        }

        public Task LockTargetsAsync(SignatureRequest request, CancellationToken ct) =>
            request.SampleId is int sampleId ? OosGate.LockSampleDecisionAsync(db, sampleId, ct) : Task.CompletedTask;

        public Task<string?> CheckCurrentAsync(SignatureRequest request, CancellationToken ct) =>
            checkCurrent is null ? Task.FromResult<string?>(null) : checkCurrent(request, ct);

        public Task<long?> GetSampleVersionForSecondSignatureAsync(SignatureRequest request, CancellationToken ct) =>
            sampleVersionForSign is null
                ? Task.FromResult<long?>(request.SampleId.HasValue ? request.ExpectedVersion : null)
                : sampleVersionForSign(request, ct);

        public Task ApplyAsync(SignatureRequest request, int signerUserId, ElectronicSignature secondSignature,
            string reason, string? ipAddress, CancellationToken ct) =>
            apply is null ? Task.CompletedTask : apply(request, signerUserId, secondSignature, reason, ct);
    }

    private sealed class NoopStorage : IFileStorageService
    {
        public Task<string> SaveAsync(string fileName, byte[] content) => Task.FromResult(fileName);
        public Task<byte[]> ReadAsync(string path) => Task.FromResult(Array.Empty<byte>());
    }

    private sealed class StubTransport(Func<IntegrationOutboxMessage, Task<DeliveryResult>>? send = null)
        : IIntegrationOutboxTransport
    {
        public List<long> SentIds { get; } = [];
        public Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default)
        {
            SentIds.Add(message.Id);
            return send is null
                ? Task.FromResult(new DeliveryResult(Succeeded: true, HttpStatusCode: 200))
                : send(message);
        }
    }

    private sealed class StubRouter(IIntegrationOutboxTransport transport) : IIntegrationChannelRouter
    {
        public IIntegrationOutboxTransport Resolve(IntegrationOutboxChannel channel) => transport;
    }

    private static SignatureRequestService BuildService(
        MicroLimsDbContext db,
        params ISignatureRequestHandler[] handlers)
    {
        var sigs = new ElectronicSignatureService(db, Clock);
        var perms = new PermissionService(db);
        var audit = new AuditEventService(db, new DatabaseSequenceHelper(db), Clock);
        var holds = new SignatureRequestOutboxHoldService(db);
        return new SignatureRequestService(db, sigs, perms, new UserSectionScopeService(db), audit, holds, handlers, Clock);
    }

    private static IConfiguration FileConfig(string transport = "Rest") =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = transport,
            ["Erp:Outbound:SendLeaseMinutes"] = "5",
            ["Erp:Outbound:AgentPickupTimeoutMinutes"] = "15",
            ["Erp:MaxAttempts"] = "24"
        }).Build();

    private async Task<(DocumentSection Section, User Requester, User Qa, Sample Sample, string Lot)> SeedDecidedErpSampleAsync()
    {
        var section = await _scenarios.SectionAsync();
        var requester = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.SamplesCorrect], section);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], section);
        var sample = (await _scenarios.InTestingAsync(section)).Sample;
        var lot = TestData.Unique("LOT");

        await using var db = fixture.CreateDbContext(Clock);
        var row = await db.Samples.SingleAsync(s => s.Id == sample.Id);
        var item = new Item
        {
            Code = TestData.Unique("ITM"),
            Name = TestData.Unique("ERP item"),
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        db.Items.Add(item);
        await db.SaveChangesAsync();
        row.ItemId = item.Id;
        row.Status = SampleStatus.Approved;
        row.InspectionLotNumber = lot;
        row.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id,
            InspectionLotNumber = lot,
            Status = ExpectedSampleStatus.Received,
            SampleId = row.Id,
            CreatedAtUtc = ActionGuardScenarios.Now
        };
        await db.SaveChangesAsync();
        return (section, requester, qa, row, lot);
    }

    private async Task<IntegrationOutboxMessage> SeedOutboxAsync(
        int sampleId, string lot, string type, IntegrationOutboxStatus status,
        int? heldByUserId = null, string? heldReason = null, string? agentCode = null, DateTime? pickedAt = null)
    {
        await using var db = fixture.CreateDbContext(Clock);
        var msg = new IntegrationOutboxMessage
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = lot,
            InspectionLotNumber = lot,
            SampleId = sampleId,
            Type = type,
            PayloadJson = """{"ok":true}""",
            MessageGuid = Guid.NewGuid(),
            Status = status,
            Attempts = status == IntegrationOutboxStatus.Sending ? 1 : 0,
            NextAttemptAtUtc = status == IntegrationOutboxStatus.Sending
                ? ActionGuardScenarios.Now.AddMinutes(10)
                : ActionGuardScenarios.Now.AddMinutes(-1),
            CreatedAtUtc = ActionGuardScenarios.Now.AddMinutes(-5),
            HeldByUserId = heldByUserId,
            HeldReason = heldReason,
            PickedUpByAgentCode = agentCode,
            PickedUpAtUtc = pickedAt
        };
        db.IntegrationOutboxMessages.Add(msg);
        await db.SaveChangesAsync();
        return msg;
    }

    [PostgresFact]
    public async Task Submit_stores_request_and_first_signature_leaves_record_unchanged_and_audits()
    {
        var (_, requester, _, sample, _) = await SeedDecidedErpSampleAsync();

        SignatureRequestDto created;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var svc = BuildService(act);
            created = await svc.SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleVoid,
                EntityType: nameof(Sample),
                EntityId: sample.Id,
                SampleId: sample.Id,
                SectionId: null,
                ExpectedVersion: sample.Version,
                ProposedPayloadJson: """{"action":"Void"}""",
                SubjectSummary: sample.ReferenceNumber,
                Reason: "Entered in error",
                RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: requester.Id,
                Targets: [new(nameof(Sample), sample.Id, sample.Version)],
                FirstSignatureMeaning: SignatureMeaning.SampleVoided,
                RequesterPassword: ActionGuardScenarios.Password,
                ApplyErpHold: true));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var req = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == created.Id);
        Assert.Equal(SignatureRequestStatus.Waiting, req.Status);
        Assert.NotNull(req.FirstSignatureId);
        Assert.Equal(ActionGuardScenarios.Now, req.RequestedAtUtc);

        var sig = await assert.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == req.FirstSignatureId);
        Assert.Equal(requester.Id, sig.UserId);
        Assert.Equal(nameof(SignatureRequest), sig.EntityType);
        Assert.Equal(req.Id, sig.EntityId);
        Assert.Equal(SignatureMeaning.SampleVoided, sig.MeaningOfSignature);

        var persistedSample = await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.Approved, persistedSample.Status);
        Assert.Equal(sample.Version, persistedSample.Version);

        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == SignatureRequestService.SubmittedActionCode
            && a.EntityId == req.Id.ToString()
            && a.UserId == requester.Id));

        // Duplicate waiting request for same record & kind is refused.
        await using var act2 = fixture.CreateDbContext(Clock);
        await Assert.ThrowsAsync<BusinessRuleException>(() => BuildService(act2).SubmitAsync(new SubmitSignatureRequestCommand(
            Kind: SignatureRequestKind.SampleVoid,
            EntityType: nameof(Sample),
            EntityId: sample.Id,
            SampleId: sample.Id,
            SectionId: null,
            ExpectedVersion: sample.Version,
            ProposedPayloadJson: """{"action":"Void"}""",
            SubjectSummary: sample.ReferenceNumber,
            Reason: "Duplicate",
            RequiredPermission: PermissionConstants.ErpApproveCorrection,
            RequesterUserId: requester.Id,
            Targets: [new(nameof(Sample), sample.Id, sample.Version)])));
    }

    [PostgresFact]
    public async Task Submit_with_wrong_password_writes_no_request_and_holds_no_message()
    {
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        await using (var act = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() => BuildService(act).SubmitAsync(
                new SubmitSignatureRequestCommand(
                    SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                    "{}", sample.ReferenceNumber, "Wrong password check", PermissionConstants.ErpApproveCorrection,
                    requester.Id, [new(nameof(Sample), sample.Id, sample.Version)],
                    SignatureMeaning.SampleVoided, "wrong-password", ApplyErpHold: true)));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.False(await assert.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == sample.Id));
        var msg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
        Assert.Equal(IntegrationOutboxStatus.Pending, msg.Status);
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Sign_applies_change_records_both_sigs_transfers_hold_and_audits_while_bad_inputs_change_nothing()
    {
        var (_, requester, qa, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                """{"newCustomerId":12}""", sample.ReferenceNumber, "Customer correction",
                PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }

        // Blank reason refused (Decision H).
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            await Assert.ThrowsAsync<BusinessRuleException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "  ")));
        }

        // Requester self-approval refused even if requester holds Erp.ApproveCorrection.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, requester.Id, ActionGuardScenarios.Password, "Self")));
        }

        // Wrong QA password changes nothing.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            await Assert.ThrowsAsync<SignatureVerificationException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, "bad-pass", "Approving")));
        }

        // Failing handler check rolls back signature too.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act,
                apply: (_, _, _, _, _) => throw new BusinessRuleException(MessageCodes.SignatureRequestReasonRequired, "Boom"));
            await Assert.ThrowsAsync<BusinessRuleException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Approving")));
        }

        // Happy path: handler applies, request becomes Signed, hold transfers to QA, manual task created, audit written.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var applied = false;
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act,
                apply: async (r, _, _, _, ct) =>
                {
                    var s = await act.Samples.SingleAsync(x => x.Id == r.SampleId, ct);
                    s.CertificateRemarks = "Applied by handler";
                    applied = true;
                });
            var signed = await BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Approved by QA"));
            Assert.True(applied);
            Assert.Equal(SignatureRequestStatus.Signed, signed.Status);
            Assert.NotNull(signed.SecondSignatureId);
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var persistedReq = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == submitted.Id);
        Assert.Equal(SignatureRequestStatus.Signed, persistedReq.Status);
        Assert.Equal(qa.Id, persistedReq.DecidedByUserId);
        Assert.Equal("Approved by QA", persistedReq.DecisionReason);
        var persistedTarget = await assert.SignatureRequestTargets.AsNoTracking()
            .SingleAsync(t => t.SignatureRequestId == submitted.Id);
        Assert.False(persistedTarget.IsWaiting);
        var persistedMsg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
        Assert.Equal(IntegrationOutboxStatus.Held, persistedMsg.Status);
        Assert.Equal(qa.Id, persistedMsg.HeldByUserId);
        Assert.True(await assert.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.SampleId == sample.Id && t.ClosedAtUtc == null));
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == SignatureRequestService.SignedActionCode
            && a.EntityId == submitted.Id.ToString()
            && a.UserId == qa.Id));
        var persistedSample = await assert.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id);
        Assert.Equal("Applied by handler", persistedSample.CertificateRemarks);
    }

    [PostgresFact]
    public async Task Sign_refuses_when_requester_deactivated_or_lost_permission()
    {
        var (section, requester, qa, sample, _) = await SeedDecidedErpSampleAsync();
        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, section.Id, sample.Version,
                "{}", sample.ReferenceNumber, "Need QA", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)]));
        }

        // Simulate requester losing eligibility via handler check.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act,
                checkRequester: (_, _) => Task.FromResult<string?>("Requester lost section access."));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Trying")));
        }

        // Deactivate requester directly; SignAsync itself refuses even without custom handler check.
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var u = await db.Users.SingleAsync(x => x.Id == requester.Id);
            u.IsActive = false;
            await db.SaveChangesAsync();
        }
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Trying")));
        }
    }

    [PostgresFact]
    public async Task Sign_commits_outdated_and_restores_non_sending_holds_before_throwing_conflict()
    {
        var (_, requester, qa, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Void request", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }

        // Decision C: CheckCurrentAsync reports stale; service MUST commit Outdated + restore pending BEFORE throwing.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleVoid, act,
                checkCurrent: (_, _) => Task.FromResult<string?>("Record changed after submission."));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Approving")));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var req = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == submitted.Id);
        Assert.Equal(SignatureRequestStatus.Outdated, req.Status);
        Assert.Contains("changed", req.DecisionReason);
        var target = await assert.SignatureRequestTargets.AsNoTracking().SingleAsync(t => t.SignatureRequestId == submitted.Id);
        Assert.False(target.IsWaiting);
        var msg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
        Assert.Equal(IntegrationOutboxStatus.Pending, msg.Status);
        Assert.Null(msg.HeldByUserId);
        var hold = await assert.SignatureRequestOutboxHolds.AsNoTracking()
            .SingleAsync(h => h.SignatureRequestId == submitted.Id && h.OutboxMessageId == pending.Id);
        Assert.NotNull(hold.RestoredAtUtc);
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == SignatureRequestService.OutdatedActionCode
            && a.EntityId == submitted.Id.ToString()));
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Refuse_and_withdraw_restore_only_own_non_sending_holds_leave_sending_held_and_existing_release_can_release_it()
    {
        var (_, requester, qa, sample, lot) = await SeedDecidedErpSampleAsync();
        var foreignUser = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection]);
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);
        var sending = await SeedOutboxAsync(sample.Id, lot, "Results", IntegrationOutboxStatus.Sending, agentCode: "AG1", pickedAt: ActionGuardScenarios.Now.AddMinutes(-1));
        var foreignHeld = await SeedOutboxAsync(sample.Id, lot, "Certificate", IntegrationOutboxStatus.Held, heldByUserId: foreignUser.Id, heldReason: "Foreign manual hold");

        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Change customer", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
            Assert.NotNull(submitted.DeliveryWarning);
            Assert.Contains(sending.Id.ToString(), submitted.DeliveryWarning);
        }

        // Refuse requires a reason (Decision H).
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            await Assert.ThrowsAsync<BusinessRuleException>(() => BuildService(act, handler).RefuseAsync(
                new RefuseOrWithdrawCommand(submitted.Id, submitted.Version, qa.Id, "")));
        }

        // Withdraw by non-requester is refused.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => BuildService(act).WithdrawAsync(
                new RefuseOrWithdrawCommand(submitted.Id, submitted.Version, qa.Id, "Not mine")));
        }

        // Refuse succeeds.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            var refused = await BuildService(act, handler).RefuseAsync(
                new RefuseOrWithdrawCommand(submitted.Id, submitted.Version, qa.Id, "Wrong customer code"));
            Assert.Equal(SignatureRequestStatus.Refused, refused.Status);
        }

        // Verify: Pending restored, Sending kept Held with warning (Decision A), foreign hold untouched, audit logged.
        await using (var assert = fixture.CreateDbContext(Clock))
        {
            var p = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
            Assert.Equal(IntegrationOutboxStatus.Pending, p.Status);
            Assert.Null(p.HeldByUserId);

            var s = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == sending.Id);
            Assert.Equal(IntegrationOutboxStatus.Held, s.Status);
            Assert.NotNull(s.HeldByUserId);
            Assert.Contains("may already have been delivered", s.HeldReason);

            var f = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == foreignHeld.Id);
            Assert.Equal(IntegrationOutboxStatus.Held, f.Status);
            Assert.Equal(foreignUser.Id, f.HeldByUserId);
            Assert.Equal("Foreign manual hold", f.HeldReason);

            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.RefusedActionCode
                && a.EntityId == submitted.Id.ToString()
                && a.UserId == qa.Id));
        }

        // Decision A proof: existing ErpCorrectionService.ReleaseHeldOutboxMessageAsync CAN release the Sending-at-hold row (no dead end).
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var corrections = new ErpCorrectionService(
                act,
                new ElectronicSignatureService(act, Clock),
                new PermissionService(act),
                new AuditEventService(act, new DatabaseSequenceHelper(act), Clock),
                new ErpDecisionPayloadBuilder(act, null!, Clock),
                Clock);
            var released = await corrections.ReleaseHeldOutboxMessageAsync(
                sending.Id, qa.Id, qa.Username, ActionGuardScenarios.Password, "Verified in SAP not received");
            Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
            Assert.False(released.PayloadRebuilt);
        }

        // Also test Withdraw + audit entry on a fresh request.
        SignatureRequestDto toWithdraw;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            toWithdraw = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleAddLaboratory, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Need lab", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }
        await using (var act = fixture.CreateDbContext(Clock))
        {
            var withdrawn = await BuildService(act).WithdrawAsync(
                new RefuseOrWithdrawCommand(toWithdraw.Id, toWithdraw.Version, requester.Id, "Withdrawing request"));
            Assert.Equal(SignatureRequestStatus.Withdrawn, withdrawn.Status);
        }
        await using (var assert = fixture.CreateDbContext(Clock))
        {
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.ActionCode == SignatureRequestService.WithdrawnActionCode
                && a.EntityId == toWithdraw.Id.ToString()
                && a.UserId == requester.Id));
        }
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Pickup_blocks_messages_created_while_waiting_in_both_dispatcher_and_agent_paths()
    {
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();

        await using (var act = fixture.CreateDbContext(Clock))
        {
            await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Hold new msgs", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }

        // Message created AFTER request submitted (still Pending, no hold row).
        var newPending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);
        // Its own ordering key, so that nothing but the waiting request keeps the agent from it.
        var newSending = await SeedOutboxAsync(sample.Id, $"{lot}-S", "Results", IntegrationOutboxStatus.Sending);
        // Another sample's message, newer than the blocked one: it makes the dispatcher run its claim statement.
        var (_, _, _, otherSample, otherLot) = await SeedDecidedErpSampleAsync();
        var unrelated = await SeedOutboxAsync(otherSample.Id, otherLot, "UsageDecision", IntegrationOutboxStatus.Pending);

        await using (var dispDb = fixture.CreateDbContext(Clock))
        {
            var transport = new StubTransport();
            var dispatcher = new IntegrationOutboxDispatcher(
                dispDb, new StubRouter(transport), new NoopStorage(), new AuditEventService(dispDb, new DatabaseSequenceHelper(dispDb), Clock), FileConfig("Rest"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            // Shared test DB may contain rows from other classes: drain up to 50 and assert ours is NEVER claimed.
            for (var i = 0; i < 50; i++)
            {
                if (!await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Erp))
                    break;
            }
            Assert.Contains(unrelated.Id, transport.SentIds);
            Assert.DoesNotContain(newPending.Id, transport.SentIds);
            Assert.DoesNotContain(newSending.Id, transport.SentIds);
        }

        await using (var agentDb = fixture.CreateDbContext(Clock))
        {
            var transport = new StubTransport();
            var dispatcher = new IntegrationOutboxDispatcher(
                agentDb, new StubRouter(transport), new NoopStorage(), new AuditEventService(agentDb, new DatabaseSequenceHelper(agentDb), Clock), FileConfig("AgentFile"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            var agent = new ErpOutboundAgentService(
                agentDb, dispatcher, new NoopStorage(), new AuditEventService(agentDb, new DatabaseSequenceHelper(agentDb), Clock), FileConfig("AgentFile"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            var picked = await agent.GetNextAsync("AGENT-1");
            Assert.True(picked is null || (picked.Id != newPending.Id && picked.Id != newSending.Id));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Equal(IntegrationOutboxStatus.Pending, (await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == newPending.Id)).Status);
        Assert.Null((await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == newSending.Id)).PickedUpByAgentCode);
        await RetireTestOutboxAsync(sample.Id);
        await RetireTestOutboxAsync(otherSample.Id);
    }

    [PostgresFact]
    public async Task Concurrent_submit_and_dispatcher_claim_never_lose_hold_or_warning()
    {
        // Decision J: two separate connections race SubmitAsync vs DispatchOnceAsync.
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();
        var msg = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        // Drain any unrelated prior Pending ERP rows so DispatchOnceAsync targets our row directly.
        await using (var preDb = fixture.CreateDbContext(Clock))
        {
            var otherIds = await preDb.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Channel == IntegrationOutboxChannel.Erp && m.Id < msg.Id && m.Status == IntegrationOutboxStatus.Pending)
                .Select(m => m.Id)
                .ToListAsync();
            if (otherIds.Count > 0)
            {
                await preDb.IntegrationOutboxMessages
                    .Where(m => otherIds.Contains(m.Id))
                    .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, IntegrationOutboxStatus.Delivered));
            }
        }

        var claimEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowClaimCommit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var transportEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowTransportFinish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var claimTask = Task.Run(async () =>
        {
            await using var claimDb = fixture.CreateDbContext(Clock);
            var transport = new StubTransport(async _ =>
            {
                transportEntered.TrySetResult();
                await allowTransportFinish.Task.WaitAsync(TimeSpan.FromSeconds(10));
                return new DeliveryResult(Succeeded: true, HttpStatusCode: 200);
            });
            var dispatcher = new IntegrationOutboxDispatcher(
                claimDb, new StubRouter(transport), new NoopStorage(), new AuditEventService(claimDb, new DatabaseSequenceHelper(claimDb), Clock), FileConfig("Rest"), new LabClock(Clock, LabClock.Default.LabTimeZone))
            {
                OnBeforeClaimCommitAsync = async ct =>
                {
                    claimEntered.SetResult();
                    await allowClaimCommit.Task.WaitAsync(ct);
                }
            };
            await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Erp);
        });

        await claimEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));

        var submitTask = Task.Run(async () =>
        {
            await using var submitDb = fixture.CreateDbContext(Clock);
            return await BuildService(submitDb).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Concurrent submit", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        });

        // Submit must wait while Claim holds the shared outbox lock.
        await Task.Delay(250);
        Assert.False(submitTask.IsCompleted);

        // Let Claim commit Sending, hold transport in flight so Submit observes Sending.
        allowClaimCommit.SetResult();
        await transportEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));

        var submitted = await submitTask.WaitAsync(TimeSpan.FromSeconds(10));
        allowTransportFinish.SetResult();
        await claimTask.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.NotNull(submitted.DeliveryWarning);
        Assert.Contains(msg.Id.ToString(), submitted.DeliveryWarning);

        await using var assert = fixture.CreateDbContext(Clock);
        var persistedMsg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msg.Id);
        // Guarded CompleteDeliveryAsync must not overwrite Held with Delivered.
        Assert.Equal(IntegrationOutboxStatus.Held, persistedMsg.Status);
        var hold = await assert.SignatureRequestOutboxHolds.AsNoTracking()
            .SingleAsync(h => h.SignatureRequestId == submitted.Id && h.OutboxMessageId == msg.Id);
        Assert.True(hold.WasSendingAtHold);
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task Concurrent_claim_skips_sample_while_submit_holds_exclusive_outbox_lock()
    {
        // Reverse direction of Decision J: Submit holds the exclusive advisory lock; Claim must not claim msg.
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();
        var msg = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        await using var submitDb = fixture.CreateDbContext(Clock);
        await using var tx = await submitDb.Database.BeginTransactionAsync();
        await new SignatureRequestOutboxHoldService(submitDb).AcquireSampleOutboxLockAsync(sample.Id);

        await using (var claimDb = fixture.CreateDbContext(Clock))
        {
            var transport = new StubTransport();
            var dispatcher = new IntegrationOutboxDispatcher(
                claimDb, new StubRouter(transport), new NoopStorage(), new AuditEventService(claimDb, new DatabaseSequenceHelper(claimDb), Clock), FileConfig("Rest"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            for (var i = 0; i < 20; i++)
            {
                if (!await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Erp))
                    break;
            }
            Assert.DoesNotContain(msg.Id, transport.SentIds);
        }

        await tx.RollbackAsync();

        await using var assert = fixture.CreateDbContext(Clock);
        var persistedMsg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msg.Id);
        Assert.Equal(IntegrationOutboxStatus.Pending, persistedMsg.Status);
        await RetireTestOutboxAsync(sample.Id);
    }

    private async Task RetireTestOutboxAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext(Clock);
        await db.IntegrationOutboxMessages
            .Where(m => m.SampleId == sampleId)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, IntegrationOutboxStatus.Delivered));
    }

    [PostgresFact]
    public async Task Void_helper_marks_sibling_waiting_requests_outdated_and_restores_their_holds()
    {
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        SignatureRequestDto custReq;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            custReq = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Cust change", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }

        await using (var act = fixture.CreateDbContext(Clock))
        {
            await UnitOfWork.RunAsync(act, async () =>
            {
                await act.LockSampleForVoidAsync(sample.Id);
                await OosGate.LockSampleDecisionAsync(act, sample.Id, CancellationToken.None);
                var count = await BuildService(act).MarkSiblingRequestsOutdatedForVoidAsync(
                    sample.Id, requester.Id, "Sample was voided.");
                Assert.Equal(1, count);
            });
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var req = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == custReq.Id);
        Assert.Equal(SignatureRequestStatus.Outdated, req.Status);
        Assert.Equal("Sample was voided.", req.DecisionReason);
        var msg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
        Assert.Equal(IntegrationOutboxStatus.Pending, msg.Status);
        Assert.Null(msg.HeldByUserId);
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task F1_Pickup_block_applies_only_to_erp_and_allows_webhooks_to_flow()
    {
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();

        await using (var act = fixture.CreateDbContext(Clock))
        {
            await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Hold SAP only", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
        }

        var erpPending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        long webhookId;
        await using (var arrange = fixture.CreateDbContext(Clock))
        {
            var client = new IntegrationClient
            {
                Code = TestData.Unique("WHC"),
                Name = TestData.Unique("Webhook Client"),
                Kind = IntegrationClientKind.ServiceAccount,
                IsActive = true
            };
            arrange.IntegrationClients.Add(client);
            await arrange.SaveChangesAsync();

            var sub = new MicroLIMS.Domain.Entities.PublicApi.WebhookSubscription
            {
                AccountId = client.Id,
                Url = "https://example.invalid/hook",
                Events = ["sample.approved"],
                SecretProtected = "test-secret",
                IsActive = true
            };
            arrange.Set<MicroLIMS.Domain.Entities.PublicApi.WebhookSubscription>().Add(sub);
            await arrange.SaveChangesAsync();

            var webhook = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Webhook,
                WebhookSubscriptionId = sub.Id,
                OrderingKey = $"wh:{sub.Id}:{sample.Id}",
                SampleId = sample.Id,
                Type = "sample.approved",
                PayloadJson = """{"sampleId":1}""",
                MessageGuid = Guid.NewGuid(),
                Status = IntegrationOutboxStatus.Pending,
                NextAttemptAtUtc = ActionGuardScenarios.Now.AddMinutes(-1),
                CreatedAtUtc = ActionGuardScenarios.Now.AddMinutes(-1)
            };
            arrange.IntegrationOutboxMessages.Add(webhook);
            await arrange.SaveChangesAsync();
            webhookId = webhook.Id;
        }

        var transport = new StubTransport();
        await using (var dispDb = fixture.CreateDbContext(Clock))
        {
            var dispatcher = new IntegrationOutboxDispatcher(
                dispDb, new StubRouter(transport), new NoopStorage(),
                new AuditEventService(dispDb, new DatabaseSequenceHelper(dispDb), Clock),
                FileConfig("Rest"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            for (var i = 0; i < 30; i++)
            {
                if (!await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Webhook))
                    break;
            }
            for (var i = 0; i < 30; i++)
            {
                if (!await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Erp))
                    break;
            }
        }

        Assert.Contains(webhookId, transport.SentIds);
        Assert.DoesNotContain(erpPending.Id, transport.SentIds);
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task F3_Missing_version_zero_is_refused_on_sign_refuse_and_withdraw()
    {
        var (_, requester, qa, sample, _) = await SeedDecidedErpSampleAsync();
        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Need version", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)]));
        }

        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleCustomerChange, act);
            var svc = BuildService(act, handler);

            var signEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SignAsync(new SignRequestCommand(submitted.Id, 0, qa.Id, ActionGuardScenarios.Password, "No ver")));
            Assert.Equal(MessageCodes.SignatureRequestVersionRequired, signEx.Code);

            var refuseEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.RefuseAsync(new RefuseOrWithdrawCommand(submitted.Id, 0, qa.Id, "No ver")));
            Assert.Equal(MessageCodes.SignatureRequestVersionRequired, refuseEx.Code);

            var withdrawEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.WithdrawAsync(new RefuseOrWithdrawCommand(submitted.Id, 0, requester.Id, "No ver")));
            Assert.Equal(MessageCodes.SignatureRequestVersionRequired, withdrawEx.Code);
        }
    }

    [PostgresFact]
    public async Task F5_F6_Signing_writes_erp_approved_audit_and_exposes_both_sigs_on_sample_only_after_signing()
    {
        var (_, requester, qa, sample, _) = await SeedDecidedErpSampleAsync();
        SignatureRequestDto submitted;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            submitted = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Void me", PermissionConstants.ErpApproveCorrection, requester.Id,
                [new(nameof(Sample), sample.Id, sample.Version)],
                FirstSignatureMeaning: SignatureMeaning.SampleVoidRequested,
                RequesterPassword: ActionGuardScenarios.Password,
                ApplyErpHold: true));
        }

        // While Waiting: signature must NOT appear in AuditTraceabilityService for the Sample.
        await using (var check = fixture.CreateDbContext(Clock))
        {
            var trace = await new AuditTraceabilityService(check, Clock).GetTraceabilityForEntityAsync("Sample", sample.Id.ToString());
            Assert.NotNull(trace);
            Assert.DoesNotContain(trace!.Nodes, n => n.NodeType == "ElectronicSignature" && n.EntityId == submitted.FirstSignatureId);
        }

        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleVoid, act);
            await BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "QA approved"));
        }

        await using (var assert = fixture.CreateDbContext(Clock))
        {
            // F5: existing ERP_POST_DECISION_CORRECTION_APPROVED audit event written with requester as ActingUserId + request id.
            var erpAudit = await assert.AuditLogs.AsNoTracking()
                .Include(a => a.Changes)
                .SingleOrDefaultAsync(a => a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode
                    && a.SampleId == sample.Id && a.UserId == qa.Id);
            Assert.NotNull(erpAudit);
            Assert.Contains(erpAudit!.Changes, c => c.FieldName == "ActingUserId" && c.NewValue == requester.Id.ToString());
            Assert.Contains(erpAudit.Changes, c => c.FieldName == "SignatureRequestId" && c.NewValue == submitted.Id.ToString());

            // F6: after Signed, BOTH signatures appear in AuditTraceabilityService.
            var signedReq = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == submitted.Id);
            var trace = await new AuditTraceabilityService(assert, Clock).GetTraceabilityForEntityAsync("Sample", sample.Id.ToString());
            Assert.NotNull(trace);
            Assert.Contains(trace!.Nodes, n => n.NodeType == "ElectronicSignature" && n.EntityId == signedReq.FirstSignatureId);
            Assert.Contains(trace.Nodes, n => n.NodeType == "ElectronicSignature" && n.EntityId == signedReq.SecondSignatureId);
        }
    }

    [PostgresFact]
    public async Task F7_Second_waiting_request_keeps_erp_messages_blocked_after_first_ends()
    {
        var (_, requester, _, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);

        SignatureRequestDto first;
        SignatureRequestDto second;
        await using (var act = fixture.CreateDbContext(Clock))
        {
            first = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "First req", PermissionConstants.ErpApproveCorrection, requester.Id,
                [], ApplyErpHold: true));
        }
        await using (var act = fixture.CreateDbContext(Clock))
        {
            second = await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
                SignatureRequestKind.SampleCustomerChange, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
                "{}", sample.ReferenceNumber, "Second req", PermissionConstants.ErpApproveCorrection, requester.Id,
                [], ApplyErpHold: true));
        }

        // Withdraw first; second is STILL Waiting.
        await using (var act = fixture.CreateDbContext(Clock))
        {
            await BuildService(act).WithdrawAsync(
                new RefuseOrWithdrawCommand(first.Id, first.Version, requester.Id, "Cancel first"));
        }

        // Even though first restored its hold row, NOT EXISTS blocks pickup while second waits!
        var transport = new StubTransport();
        await using (var dispDb = fixture.CreateDbContext(Clock))
        {
            var dispatcher = new IntegrationOutboxDispatcher(
                dispDb, new StubRouter(transport), new NoopStorage(),
                new AuditEventService(dispDb, new DatabaseSequenceHelper(dispDb), Clock),
                FileConfig("Rest"), new LabClock(Clock, LabClock.Default.LabTimeZone));
            for (var i = 0; i < 30; i++)
            {
                if (!await dispatcher.DispatchOnceAsync(CancellationToken.None, IntegrationOutboxChannel.Erp))
                    break;
            }
        }
        Assert.DoesNotContain(pending.Id, transport.SentIds);
        Assert.Equal(SignatureRequestStatus.Waiting, second.Status);
        await RetireTestOutboxAsync(sample.Id);
    }

    private async Task<SignatureRequestDto> SubmitVoidAsync(Sample sample, User requester)
    {
        await using var act = fixture.CreateDbContext(Clock);
        return await BuildService(act).SubmitAsync(new SubmitSignatureRequestCommand(
            SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
            "{}", sample.ReferenceNumber, "Void request", PermissionConstants.ErpApproveCorrection, requester.Id,
            [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));
    }

    [PostgresFact]
    public async Task C1_Stale_request_with_wrong_password_stays_waiting_and_messages_stay_held()
    {
        var (_, requester, qa, sample, lot) = await SeedDecidedErpSampleAsync();
        var pending = await SeedOutboxAsync(sample.Id, lot, "UsageDecision", IntegrationOutboxStatus.Pending);
        var submitted = await SubmitVoidAsync(sample, requester);

        await using (var act = fixture.CreateDbContext(Clock))
        {
            var handler = new TestHandler(SignatureRequestKind.SampleVoid, act,
                checkCurrent: (_, _) => Task.FromResult<string?>("Record changed after submission."));
            await Assert.ThrowsAsync<SignatureVerificationException>(() => BuildService(act, handler).SignAsync(
                new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, "Wrong password", "Approving")));
        }

        await using var assert = fixture.CreateDbContext(Clock);
        var req = await assert.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == submitted.Id);
        Assert.Equal(SignatureRequestStatus.Waiting, req.Status);
        Assert.Null(req.DecidedByUserId);
        var msg = await assert.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == pending.Id);
        Assert.Equal(IntegrationOutboxStatus.Held, msg.Status);
        Assert.Equal(requester.Id, msg.HeldByUserId);
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.Action == "SignatureFailed" && a.UserId == qa.Id && a.EntityId == $"SignatureRequest:{submitted.Id}"));
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task C2_Erp_message_cannot_be_created_while_a_request_is_being_submitted()
    {
        var (_, requester, _, sample, _) = await SeedDecidedErpSampleAsync();

        await using var submitting = fixture.CreateDbContext(Clock);
        await using var submitTransaction = await submitting.Database.BeginTransactionAsync();
        await BuildService(submitting).SubmitAsync(new SubmitSignatureRequestCommand(
            SignatureRequestKind.SampleVoid, nameof(Sample), sample.Id, sample.Id, null, sample.Version,
            "{}", sample.ReferenceNumber, "Void request", PermissionConstants.ErpApproveCorrection, requester.Id,
            [new(nameof(Sample), sample.Id, sample.Version)], ApplyErpHold: true));

        // The second connection creates the messages without touching the sample row.
        var creating = Task.Run(async () =>
        {
            await using var db = fixture.CreateDbContext(Clock);
            await using var transaction = await db.Database.BeginTransactionAsync();
            var row = await db.Samples.AsNoTracking().SingleAsync(s => s.Id == sample.Id);
            await new ErpFinalDecisionHook(db, TestServiceFactory.SampleSummary(db, Clock),
                new MicroLIMS.Application.Services.Notifications.NotificationPublisher(db, Clock, null,
                    new LabClock(Clock, TimeZoneInfo.Utc)), Clock).OnFinalDecisionAsync(row, null, default);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
        });

        var first = await Task.WhenAny(creating, Task.Delay(TimeSpan.FromSeconds(3)));
        Assert.NotSame(creating, first);
        await submitTransaction.CommitAsync();
        await creating.WaitAsync(TimeSpan.FromSeconds(30));

        await using var assert = fixture.CreateDbContext(Clock);
        Assert.Equal(3, await assert.IntegrationOutboxMessages.AsNoTracking().CountAsync(m => m.SampleId == sample.Id));
        await RetireTestOutboxAsync(sample.Id);
    }

    [PostgresFact]
    public async Task C3_Sign_does_not_apply_the_request_version_to_the_records_the_change_touches()
    {
        var (_, requester, qa, sample, _) = await SeedDecidedErpSampleAsync();
        var submitted = await SubmitVoidAsync(sample, requester);

        await using var act = fixture.CreateDbContext(Clock);
        // As the middleware leaves it: the If-Match of the request being signed.
        act.ExpectedVersion = submitted.Version;
        var handler = new TestHandler(SignatureRequestKind.SampleVoid, act,
            apply: async (_, _, _, _, ct) =>
                RecordVersion.EnsureCurrent(act, await act.Samples.SingleAsync(s => s.Id == sample.Id, ct)));
        var signed = await BuildService(act, handler).SignAsync(
            new SignRequestCommand(submitted.Id, submitted.Version, qa.Id, ActionGuardScenarios.Password, "Approving"));

        Assert.Equal(SignatureRequestStatus.Signed, signed.Status);
        Assert.Equal(submitted.Version, act.ExpectedVersion);
        await RetireTestOutboxAsync(sample.Id);
    }
}
