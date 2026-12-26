using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using Npgsql;
using System.Text.Json;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.SignatureRequests;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-004")]
public sealed class IdentificationAcceptancePostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Unmapped_release_uses_frozen_threshold_and_edits_leave_history_intact()
    {
        var s = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var isolate = await _setup.CreateAsync(s);
        var name = $"Generated {Guid.NewGuid():N}";
        await using (var config = _setup.Act(head))
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 80), head);

        var held = await RecordKitAsync(s, isolate, $"  {name}  ", 85);
        Assert.Equal(IdentificationStatus.HeldUnmapped, held.Status);
        MappingDto mapping;
        await using (var config = _setup.Act(head))
        {
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 95), head);
            mapping = await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name.ToUpperInvariant(), null, "Recorded genus"), head);
        }

        await using (var act = _setup.Act(s.Actor))
            await _setup.Acceptance(act).AcceptAsync(held.Id, isolate.Version, s.Actor);

        await using (var config = _setup.Act(head))
            await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name, null, "Changed genus"), head);

        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == held.Id);
        Assert.Equal(80, stored.AppliedMinConfidence);
        Assert.Equal("Recorded genus", stored.GenusOnly);
        Assert.Equal(IdentificationStatus.Accepted, stored.Status);
        Assert.Equal(held.Id, await check.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
            .Select(i => i.FinalAttemptId).SingleAsync());
        await AuditAsync(check, nameof(OrganismNameMapping), mapping.Id, head, "Create");
        await AuditAsync(check, nameof(Isolate), isolate.Id, s.Actor, "Update");
        Assert.Equal(3, await check.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == nameof(IdentificationAttempt)
            && a.EntityId == held.Id.ToString() && a.Action == "Update"));
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "AppliedMinConfidence" = {99m} WHERE "Id" = {held.Id}""",
            "IdentificationAttempts");
    }

    [PostgresFact]
    public async Task Below_threshold_and_no_threshold_require_signed_independent_confirmation()
    {
        await PostgresCases.RunAsync(new decimal?[] { null, 90 }, async threshold =>
        {
            var s = await _setup.SeedAsync();
            var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
            var isolate = await _setup.CreateAsync(s);
            var name = $"Generated {Guid.NewGuid():N}";
            await using (var config = _setup.Act(head))
            {
                await MasterData(config).MapAsync(new(IdentificationMethod.Vitek2, name, null, "Recorded genus"), head);
                if (threshold is decimal minimum)
                    await MasterData(config).SetThresholdAsync(new(IdentificationMethod.Vitek2, name, minimum), head);
            }

            AttemptDto recorded;
            await using (var act = _setup.Act(s.Actor))
            {
                recorded = await Attempts(act).RecordVitekManualAsync(isolate.Id, new(name, null, name, 80, null, "Typed report"), s.Actor);
                var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    _setup.Acceptance(act).AcceptAsync(recorded.Id, isolate.Version, s.Actor));
                Assert.Equal(MessageCodes.IdentificationDecisionInvalid, refusal.Code);
            }
            Assert.Equal(threshold, recorded.AppliedMinConfidence);
            Assert.Equal(IdentificationStatus.AwaitingConfirmation, recorded.Status);

            AttemptDto choice;
            await using (var act = _setup.Act(s.Actor))
                choice = await _setup.Acceptance(act).ChooseAsync(recorded.Id, isolate.Version,
                    new(IdentificationChoice.Accept, "Reviewed report", null), s.Actor);
            await using (var act = _setup.Act(head))
                await _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version,
                    new(true, Password, "Reviewed evidence", choice.Version, null), head);

            await AssertConfirmedAsync(isolate, choice, head);
        });
    }

    [PostgresFact]
    public async Task Simple_tests_require_choice_and_head_and_refuse_stale_wrong_password_and_self_confirmation()
    {
        var s = await _setup.SeedAsync();
        var recorder = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var chooser = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var outsider = await _setup.AddActorAsync(s, RoleType.SectionHead, member: false);
        var isolate = await _setup.CreateAsync(s);
        AttemptDto recorded;
        await using (var act = _setup.Act(recorder))
            recorded = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), recorder);
        await using (var act = _setup.Act(chooser))
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _setup.Acceptance(act).ChooseAsync(
                recorded.Id, isolate.Version, new(IdentificationChoice.Accept, "No mapped identity", null), chooser));
            Assert.Equal(MessageCodes.IdentificationDecisionInvalid, error.Code);
        }

        AttemptDto choice;
        await using (var act = _setup.Act(chooser))
            choice = await _setup.Acceptance(act).ChooseAsync(recorded.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Morphology recorded", null), chooser);
        var request = new ConfirmIdentificationRequest(true, Password, "Independent check", choice.Version, null);
        foreach (var (actor, code) in new[]
        {
            (recorder, MessageCodes.IdentificationSelfConfirmation), (chooser, MessageCodes.IdentificationSelfConfirmation),
            (outsider, MessageCodes.IdentificationSectionAccessDenied), (s.Actor, MessageCodes.IdentificationConfirmDenied)
        })
        {
            await using var act = _setup.Act(actor);
            var error = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version, request, actor));
            Assert.Equal(code, error.Code);
            await AssertConfirmationRefusedAsync(isolate, choice, chooser, head, failedPasswords: 0);
        }

        await using (var act = _setup.Act(head))
        {
            await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _setup.Acceptance(act)
                .ConfirmAsync(choice.Id, isolate.Version, request with { AttemptVersion = recorded.Version }, head));
            await AssertConfirmationRefusedAsync(isolate, choice, chooser, head, failedPasswords: 0);
            var failure = await Assert.ThrowsAsync<BusinessRuleException>(() => _setup.Acceptance(act)
                .ConfirmAsync(choice.Id, isolate.Version, request with { Password = "Wrong password" }, head));
            Assert.Equal(MessageCodes.IdentificationPasswordInvalid, failure.Code);
        }

        await AssertConfirmationRefusedAsync(isolate, choice, chooser, head, failedPasswords: 1);
        await using (var act = _setup.Act(head))
            await _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version, request, head);
        await AssertConfirmedAsync(isolate, choice, head);
    }

    private async Task AssertConfirmationRefusedAsync(IsolateDto isolate, AttemptDto choice, int chooser, int head, int failedPasswords)
    {
        await using var check = fixture.CreateDbContext();
        var pending = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == choice.Id);
        Assert.Equal(IdentificationStatus.AwaitingConfirmation, pending.Status);
        Assert.Equal(choice.Version, pending.Version);
        Assert.Null(pending.ConfirmedByUserId);
        Assert.Null(await check.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
            .Select(i => i.FinalAttemptId).SingleAsync());
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(sig =>
            sig.EntityType == nameof(IdentificationAttempt) && sig.EntityId == choice.Id));
        await AuditAsync(check, nameof(IdentificationAttempt), choice.Id, chooser, "Update");
        var key = $"{nameof(IdentificationAttempt)}:{choice.Id}";
        Assert.Equal(failedPasswords, await check.AuditLogs.AsNoTracking().CountAsync(a =>
            a.EntityName == "ElectronicSignature" && a.EntityId == key && a.Action == "SignatureFailed" && a.UserId == head));
        var isolateKey = isolate.Id.ToString();
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(Isolate) && a.EntityId == isolateKey && a.Action == "Update"));
    }

    [PostgresFact]
    public async Task Database_requires_complete_choice_and_confirmation_rechecks_attribution()
    {
        var s = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var isolate = await _setup.CreateAsync(s);
        AttemptDto recorded;
        await using (var act = _setup.Act(s.Actor))
            recorded = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);

        const string table = "IdentificationAttempts";
        const string constraint = "CK_IdentificationAttempts_ChoiceAttribution";
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "Status" = 2, "AnalystChoice" = 5, "ChoiceReason" = 'Observed' WHERE "Id" = {recorded.Id}""",
            table, PostgresErrorCodes.CheckViolation, constraint);
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "Status" = 2, "AnalystChoice" = 5, "ChosenByUserId" = {s.Actor}, "ChoiceReason" = chr(9) WHERE "Id" = {recorded.Id}""",
            table, PostgresErrorCodes.CheckViolation, constraint);
        await _setup.AssertSqlRefusedAsync(
            $"""UPDATE "IdentificationAttempts" SET "Status" = 2, "AnalystChoice" = 3, "ChosenByUserId" = {s.Actor}, "ChoiceReason" = 'Observed', "ChosenGenus" = ' ' WHERE "Id" = {recorded.Id}""",
            table, PostgresErrorCodes.CheckViolation, constraint);
        await using (var act = _setup.Act(head))
        {
            await using var tx = await act.Database.BeginTransactionAsync();
            await act.Database.ExecuteSqlRawAsync(
                """ALTER TABLE "IdentificationAttempts" DROP CONSTRAINT "CK_IdentificationAttempts_ChoiceAttribution" """);
            await act.Database.ExecuteSqlAsync(
                $"""UPDATE "IdentificationAttempts" SET "Status" = 2, "AnalystChoice" = 5, "ChoiceReason" = 'Observed' WHERE "Id" = {recorded.Id}""");
            var version = await act.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.Id == recorded.Id)
                .Select(a => a.Version).SingleAsync();
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => _setup.Acceptance(act)
                .ConfirmAsync(recorded.Id, isolate.Version, new(true, Password, null, version, null), head));
            Assert.Equal(MessageCodes.IdentificationDecisionInvalid, refusal.Code);
            Assert.False(await act.ElectronicSignatures.AsNoTracking()
                .AnyAsync(sig => sig.EntityType == nameof(IdentificationAttempt) && sig.EntityId == recorded.Id));
            await tx.RollbackAsync();
        }

        await using var check = fixture.CreateDbContext();
        var pending = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == recorded.Id);
        Assert.Equal(IdentificationStatus.Pending, pending.Status);
        Assert.Null(pending.AnalystChoice);
        Assert.Null(pending.ChosenByUserId);
        Assert.Null(pending.ChoiceReason);
    }

    [PostgresFact]
    public async Task Replacement_read_changes_after_sample_decision_without_section_signoff()
    {
        var s = await _setup.SeedAsync();
        var isolate = await _setup.CreateAsync(s);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        AttemptDto choice;
        await using (var act = _setup.Act(s.Actor))
        {
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), s.Actor);
            choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Reviewed evidence", null), s.Actor);
        }
        await using (var sign = _setup.Act(head))
            await _setup.Acceptance(sign).ConfirmAsync(choice.Id, isolate.Version,
                new(true, Password, null, choice.Version, null), head);
        await AssertConfirmedAsync(isolate, choice, head);

        IsolateDetails before;
        await using (var read = _setup.Act(s.Actor))
            before = await new IdentificationQueries(read, new UserSectionScopeService(read)).GetAsync(isolate.Id, s.Actor, 1, 25);
        Assert.False(before.ReplacementContext.SignatureRequired);
        Assert.False(before.ReplacementContext.QaApprovalRequired);
        var disclosed = Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<IdentificationManifestation>>(
            Assert.Single(before.Attempts).Signatures));
        await using (var check = fixture.CreateDbContext())
        {
            var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(sig =>
                sig.EntityType == nameof(IdentificationAttempt) && sig.EntityId == choice.Id);
            Assert.Equal(new IdentificationManifestation(signature.UserFullNameSnapshot, signature.SignedAt,
                signature.MeaningOfSignature, choice.Version, IdentificationDecision.Confirm), disclosed);
        }

        int sampleId;
        await using (var arrange = fixture.CreateDbContext())
        {
            sampleId = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == s.Order).Select(o => o.SampleId).SingleAsync();
            var sample = await arrange.Samples.SingleAsync(row => row.Id == sampleId);
            sample.Status = SampleStatus.Rejected;
            await arrange.SaveChangesAsync();
        }

        await using (var read = _setup.Act(s.Actor))
        {
            var after = await new IdentificationQueries(read, new UserSectionScopeService(read)).GetAsync(isolate.Id, s.Actor, 1, 25);
            Assert.True(after.ReplacementContext.SignatureRequired);
            Assert.False(after.ReplacementContext.QaApprovalRequired);
        }
        await using var persisted = fixture.CreateDbContext();
        Assert.False(await persisted.SampleSectionSignoffs.AsNoTracking().AnyAsync(s => s.SampleId == sampleId));
    }

    [PostgresFact]
    public async Task Identity_change_after_approval_refused()
    {
        var cases = from decided in new[] { false, true }
                    from sap in new[] { false, true }
                    from confirm in new[] { false, true }
                    select (Decided: decided, Sap: sap, Proposed: !confirm);
        await PostgresCases.RunAsync(cases, async scenario =>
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
            var first = await RecordKitAsync(s, isolate, name, 90);
            var second = await RecordKitAsync(s, isolate, name, scenario.Proposed ? 90 : 70);
            if (!scenario.Proposed)
            {
                await using var act = _setup.Act(s.Actor);
                second = await _setup.Acceptance(act).ChooseAsync(second.Id, isolate.Version,
                    new(IdentificationChoice.Accept, "Verified reported mapping", null), s.Actor);
            }

            int sampleId;
            DocumentSection section;
            await using (var arrange = _setup.Act(s.Actor))
            {
                section = await arrange.DocumentSections.AsNoTracking().SingleAsync(row => row.Id == s.Section);
                sampleId = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == s.Order)
                    .Select(o => o.SampleId).SingleAsync();
                var sample = await arrange.Samples.SingleAsync(row => row.Id == sampleId);
                if (scenario.Sap)
                {
                    var lot = Guid.NewGuid().ToString("N");
                    sample.ExpectedSample = new ExpectedSample
                    {
                        ItemId = sample.ItemId ?? throw new InvalidOperationException(),
                        InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received, SampleId = sampleId,
                        CreatedAtUtc = Now.UtcDateTime
                    };
                    sample.InspectionLotNumber = lot;
                }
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
            if (scenario.Decided)
            {
                var approver = await review.HeadAsync(section);
                await review.ApproveAsync(new(approver.Id, sampleId, section.Id));
            }

            await using (var act = _setup.Act(s.Actor))
                await _setup.Acceptance(act).AcceptAsync(first.Id, isolate.Version, s.Actor);
            if (scenario.Proposed)
            {
                // With a final identity the analyst cannot accept; the choice goes to a Section Head.
                await using (var act = _setup.Act(s.Actor))
                {
                    var isolateNow = await act.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
                        .Select(i => i.Version).SingleAsync();
                    Assert.Equal(MessageCodes.IdentificationReplacementNeedsSectionHead,
                        (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                            _setup.Acceptance(act).AcceptAsync(second.Id, isolateNow, s.Actor))).Code);
                }
                await using (var act = _setup.Act(s.Actor))
                {
                    var isolateNow = await act.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
                        .Select(i => i.Version).SingleAsync();
                    second = await _setup.Acceptance(act).ChooseAsync(second.Id, isolateNow,
                        new(IdentificationChoice.Accept, "Verified reported mapping", null), s.Actor);
                }
                Assert.Equal(IdentificationStatus.AwaitingConfirmation, second.Status);
            }
            uint version;
            uint sampleVersion;
            await using (var check = fixture.CreateDbContext())
            {
                version = await check.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id).Select(i => i.Version).SingleAsync();
                var sample = await check.Samples.AsNoTracking().SingleAsync(row => row.Id == sampleId);
                sampleVersion = sample.Version;
                Assert.Equal(scenario.Decided ? SampleStatus.Approved : SampleStatus.UnderApproval, sample.Status);
                Assert.True(await check.SampleSectionSignoffs.AsNoTracking().AnyAsync(row =>
                    row.SampleId == sampleId && row.SectionId == s.Section && row.ReviewSignatureId != null));
            }

            await using (var read = _setup.Act(s.Actor))
            {
                var details = await new IdentificationQueries(read, new UserSectionScopeService(read))
                    .GetAsync(isolate.Id, s.Actor, 1, 25);
                Assert.True(details.ReplacementContext.SignatureRequired);
                Assert.Equal(scenario.Sap, details.ReplacementContext.QaApprovalRequired);
                Assert.Equal(sampleVersion, details.ReplacementContext.SampleVersion);
                Assert.All(details.Attempts, attempt => Assert.Null(attempt.Signatures));
            }

            var actor = head;
            async Task ReplaceAsync(IdentityReplacement? replacement)
            {
                await using var act = _setup.Act(actor);
                await _setup.Acceptance(act).ConfirmAsync(second.Id, version,
                    new(true, Password, "Independent review", second.Version, replacement), actor);
            }

            async Task AssertRefusedAsync(string code, IdentityReplacement? authorization, bool wrongPassword = false)
            {
                Assert.Equal(code, (await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(authorization))).Code);
                await using var check = fixture.CreateDbContext();
                var state = await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
                Assert.Equal(first.Id, state.FinalAttemptId);
                Assert.Equal(version, state.Version);
                var attempt = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == second.Id);
                Assert.Equal(second.Status, attempt.Status);
                Assert.Equal(second.Version, attempt.Version);
                Assert.Null(attempt.ConfirmedByUserId);
                Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(sig =>
                    (sig.EntityId == second.Id && sig.EntityType == nameof(IdentificationAttempt))
                    || (sig.EntityId == sampleId && sig.EntityType == nameof(Sample)
                        && sig.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved)));
                Assert.False(await check.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(task => task.SampleId == sampleId));
                Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.SampleId == sampleId
                    && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode));
                var key = FormattableString.Invariant($"{nameof(IdentificationAttempt)}:{second.Id}");
                Assert.Equal(wrongPassword ? 1 : 0, await check.AuditLogs.AsNoTracking().CountAsync(a =>
                    a.EntityName == "ElectronicSignature" && a.Action == "SignatureFailed" && a.EntityId == key && a.UserId == head));
                var isolateKey = isolate.Id.ToString();
                Assert.Single(await check.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(Isolate)
                    && a.EntityId == isolateKey && a.Action == "Update").ToListAsync());
            }

            await AssertRefusedAsync(MessageCodes.IdentificationReplacementSignatureRequired, null);
            string headUsername;
            await using (var names = fixture.CreateDbContext())
                headUsername = await names.Users.AsNoTracking().Where(u => u.Id == head).Select(u => u.Username).SingleAsync();
            var authorization = new IdentityReplacement(headUsername, Password, "Replace with newer result", sampleVersion);
            int? qaId = scenario.Sap ? await _setup.AddActorAsync(s, RoleType.Qa) : null;
            // Exactly one Section Head signs: the one confirming. A blank username, or any other one (known or
            // not, so it cannot probe accounts), is refused before anything is signed.
            await AssertRefusedAsync(MessageCodes.IdentificationReplacementSignatureRequired,
                authorization with { SectionHeadUsername = "  " });
            var otherHead = await _setup.AddActorAsync(s, RoleType.SectionHead);
            string otherUsername;
            await using (var names = fixture.CreateDbContext())
                otherUsername = await names.Users.AsNoTracking().Where(u => u.Id == otherHead).Select(u => u.Username).SingleAsync();
            await AssertRefusedAsync(MessageCodes.IdentificationReplacementSignerMismatch,
                authorization with { SectionHeadUsername = otherUsername });
            await AssertRefusedAsync(MessageCodes.IdentificationReplacementSignerMismatch,
                authorization with { SectionHeadUsername = $"no.such.user.{Guid.NewGuid():N}" });
            await AssertRefusedAsync(MessageCodes.IdentificationPasswordInvalid,
                authorization with { Password = "Wrong replacement password" }, wrongPassword: true);
            await ReplaceAsync(authorization);
            if (scenario.Sap)
            {
                // The SAP-linked record waits: nothing changes until QA signs on their own screen.
                SignatureRequest request;
                await using (var check = fixture.CreateDbContext())
                {
                    request = await check.SignatureRequests.AsNoTracking()
                        .SingleAsync(r => r.SampleId == sampleId && r.Status == SignatureRequestStatus.Waiting);
                    Assert.Equal(first.Id, (await check.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id)).FinalAttemptId);
                }
                await using var sign = fixture.CreateDbContext(new FixedTimeProvider(Now));
                await TestServiceFactory.SignatureRequests(sign, new FixedTimeProvider(Now)).SignAsync(
                    new SignRequestCommand(request.Id, request.Version, qaId!.Value, Password, "QA replacement approval"));
            }

            await using var final = fixture.CreateDbContext();
            var persisted = await final.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
            Assert.Equal(second.Id, persisted.FinalAttemptId);
            Assert.NotEqual(version, persisted.Version);
            var accepted = await final.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.IsolateId == isolate.Id
                && a.Status == IdentificationStatus.Accepted).ToListAsync();
            Assert.Equal(2, accepted.Count);
            var replaced = Assert.Single(accepted, a => a.Id == second.Id);
            Assert.Equal(head, replaced.ConfirmedByUserId);
            var signature = await final.SignaturesOfAttempt(second.Id).AsNoTracking().SingleAsync(sig => sig.UserId == head);
            Assert.Equal(head, signature.UserId);
            Assert.Equal(scenario.Sap ? SignatureMeaning.IdentificationReplacementRequested : SignatureMeaning.IdentificationConfirmed,
                signature.MeaningOfSignature);
            Assert.Contains($"(v{second.Version})", signature.Comment);

            await using (var read = _setup.Act(s.Actor))
            {
                var queries = new IdentificationQueries(read, new UserSectionScopeService(read));
                var details = await queries.GetAsync(isolate.Id, s.Actor, 1, 25);
                var item = Assert.Single(details.Attempts, attempt => attempt.Id == second.Id);
                var manifestation = Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<IdentificationManifestation>>(item.Signatures));
                Assert.Equal(signature.UserFullNameSnapshot, manifestation.PrintedName);
                Assert.Equal(signature.SignedAt, manifestation.SignedAtUtc);
                Assert.Equal(signature.MeaningOfSignature, manifestation.Meaning);
                Assert.Equal(second.Version, manifestation.SignedAttemptVersion);
                Assert.Equal(IdentificationDecision.ReplaceFinalIdentity, manifestation.Decision);
                Assert.Equal(manifestation, Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<IdentificationManifestation>>(
                    Assert.Single(await queries.ListForLocationAsync(s.Room, s.Actor, 1, 25)).FinalIdentitySignatures)));
                Assert.Null(Assert.Single(details.Attempts, attempt => attempt.Id == first.Id).Signatures);
            }
            await using (var read = _setup.Act(s.OutsideActor))
                await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                    new IdentificationQueries(read, new UserSectionScopeService(read)).GetAsync(isolate.Id, s.OutsideActor, 1, 25));

            var recordKey = isolate.Id.ToString();
            var audits = await final.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(Isolate)
                && a.EntityId == recordKey && a.Action == "Update").OrderBy(a => a.Id).ToListAsync();
            Assert.Equal(2, audits.Count);
            var change = audits[1];
            Assert.Equal(actor, change.UserId);
            using var previous = JsonDocument.Parse(change.PreviousValue!);
            using var current = JsonDocument.Parse(change.NewValue!);
            Assert.Equal(first.Id, previous.RootElement.GetProperty(nameof(Isolate.FinalAttemptId)).GetInt32());
            Assert.Equal(second.Id, current.RootElement.GetProperty(nameof(Isolate.FinalAttemptId)).GetInt32());

            var qaSignatures = await final.SignaturesOfSample(sampleId).AsNoTracking()
                .Where(sig => sig.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved).ToListAsync();
            var qaAudits = await final.AuditLogs.AsNoTracking().Include(a => a.Changes).Where(a => a.SampleId == sampleId
                && a.ActionCode == PostDecisionCorrectionGate.ApprovedActionCode).ToListAsync();
            var qaTasks = await final.ErpManualCorrectionTasks.AsNoTracking().Where(t => t.SampleId == sampleId).ToListAsync();
            if (qaId.HasValue)
            {
                var qaSignature = Assert.Single(qaSignatures);
                Assert.Equal(qaId, qaSignature.UserId);
                Assert.Contains($"v{sampleVersion})", qaSignature.Comment);
                var qaAudit = Assert.Single(qaAudits);
                Assert.Equal(qaId, qaAudit.UserId);
                Assert.Equal(nameof(PostDecisionChangeKind.IdentificationChange),
                    Assert.Single(qaAudit.Changes, c => c.FieldName == "ChangeKind").NewValue);
                Assert.Single(qaTasks);
            }
            else
            {
                Assert.Empty(qaSignatures);
                Assert.Empty(qaAudits);
                Assert.Empty(qaTasks);
            }
        });
    }

    [PostgresFact]
    public async Task Configuration_crud_is_permissioned_and_audited()
    {
        var s = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead, member: false);
        var name = $"Generated {Guid.NewGuid():N}";
        var mappingRequest = new MappingRequest(IdentificationMethod.Vitek2, name, null, "Recorded genus");
        var thresholdRequest = new ThresholdRequest(IdentificationMethod.Vitek2, name, 80);
        await using (var act = _setup.Act(s.Actor))
        {
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => MasterData(act).MapAsync(mappingRequest, s.Actor));
            Assert.Equal(MessageCodes.IdentificationConfigureDenied, denied.Code);
        }
        MappingDto mapping;
        ThresholdDto threshold;
        await using (var act = _setup.Act(head))
        {
            var invalid = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                MasterData(act).SetThresholdAsync(thresholdRequest with { MinConfidence = 101 }, head));
            Assert.Equal(MessageCodes.IdentificationConfigurationInvalid, invalid.Code);
            mapping = await MasterData(act).MapAsync(mappingRequest, head);
            threshold = await MasterData(act).SetThresholdAsync(thresholdRequest, head);
            await MasterData(act).MapAsync(mappingRequest with { GenusOnly = "Revised genus" }, head);
            await MasterData(act).SetThresholdAsync(thresholdRequest with { MinConfidence = 85 }, head);
        }
        await using (var check = fixture.CreateDbContext())
        {
            Assert.Equal("Revised genus", await check.Set<OrganismNameMapping>().AsNoTracking()
                .Where(m => m.Id == mapping.Id).Select(m => m.GenusOnly).SingleAsync());
            Assert.Equal(85m, await check.Set<IdentificationThreshold>().AsNoTracking()
                .Where(t => t.Id == threshold.Id).Select(t => t.MinConfidence).SingleAsync());
            await AuditAsync(check, nameof(OrganismNameMapping), mapping.Id, head, "Create");
            await AuditAsync(check, nameof(OrganismNameMapping), mapping.Id, head, "Update");
            await AuditAsync(check, nameof(IdentificationThreshold), threshold.Id, head, "Create");
            await AuditAsync(check, nameof(IdentificationThreshold), threshold.Id, head, "Update");
        }
        await using (var act = _setup.Act(s.Actor))
        {
            var service = MasterData(act);
            foreach (var denied in new Func<Task>[]
            {
                () => service.ListMappingsAsync(s.Actor, 1, 10),
                () => service.ListThresholdsAsync(s.Actor, 1, 10),
                () => service.SetThresholdAsync(thresholdRequest, s.Actor),
                () => service.DeleteMappingAsync(mapping.Id, s.Actor),
                () => service.DeleteThresholdAsync(threshold.Id, s.Actor)
            })
                Assert.Equal(MessageCodes.IdentificationConfigureDenied,
                    (await Assert.ThrowsAsync<CodedAccessDeniedException>(denied)).Code);
        }
        await using (var act = _setup.Act(head))
        {
            await MasterData(act).DeleteMappingAsync(mapping.Id, head);
            await MasterData(act).DeleteThresholdAsync(threshold.Id, head);
            var missing = await Assert.ThrowsAsync<NotFoundException>(() => MasterData(act).DeleteThresholdAsync(threshold.Id, head));
            Assert.Equal(MessageCodes.IdentificationConfigurationNotFound, missing.Code);
        }
        await using var after = fixture.CreateDbContext();
        Assert.False(await after.Set<OrganismNameMapping>().AsNoTracking().AnyAsync(m => m.Id == mapping.Id));
        Assert.False(await after.Set<IdentificationThreshold>().AsNoTracking().AnyAsync(t => t.Id == threshold.Id));
        var mappingKey = mapping.Id.ToString();
        var thresholdKey = threshold.Id.ToString();
        var deletions = await after.AuditLogs.AsNoTracking().Where(a => a.UserId == head && a.Action == "Delete"
            && ((a.EntityName == nameof(IdentificationThreshold) && a.EntityId == thresholdKey)
                || (a.EntityName == nameof(OrganismNameMapping) && a.EntityId == mappingKey))).ToListAsync();
        Assert.Equal(2, deletions.Count);
        Assert.All(deletions, a =>
        {
            Assert.NotNull(a.PreviousValue);
            Assert.Null(a.NewValue);
        });
    }

    private async Task<AttemptDto> RecordKitAsync(Scenario s, IsolateDto isolate, string name, decimal confidence)
    {
        await using var act = _setup.Act(s.Actor);
        return await Attempts(act).RecordKitAsync(isolate.Id, new("Kit", "Lot", "Profile", name, confidence, null), s.Actor);
    }

    private async Task AssertConfirmedAsync(IsolateDto isolate, AttemptDto choice, int head)
    {
        await using var check = fixture.CreateDbContext();
        var persisted = await check.Set<IdentificationAttempt>().AsNoTracking().SingleAsync(a => a.Id == choice.Id);
        Assert.Equal(IdentificationStatus.Accepted, persisted.Status);
        Assert.Equal(head, persisted.ConfirmedByUserId);
        Assert.Equal(Now.UtcDateTime, persisted.ConfirmedAtUtc);
        Assert.Equal(choice.Id, await check.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id)
            .Select(i => i.FinalAttemptId).SingleAsync());
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(sig => sig.EntityId == choice.Id
            && sig.EntityType == nameof(IdentificationAttempt));
        Assert.Equal(head, signature.UserId);
        Assert.Equal(SignatureMeaning.IdentificationConfirmed, signature.MeaningOfSignature);
        Assert.Contains($"v{choice.Version}", signature.Comment);
        await AuditAsync(check, nameof(Isolate), isolate.Id, head, "Update");
    }
}
