using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Application.Services.Oos;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-004")]
public sealed class IdentificationQueuePostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Queue_is_permission_and_section_scoped_clamped_and_excludes_recorder_and_chooser()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var local = await setup.SeedAsync();
        var remote = await setup.SeedAsync();
        var reader = await setup.AddActorAsync(local, RoleType.SectionHead);
        var recorder = await setup.AddActorAsync(local, RoleType.SectionHead);
        var chooser = await setup.AddActorAsync(local, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(local);
        var otherIsolate = await setup.CreateAsync(remote);
        AttemptDto pending;
        await using (var arrange = setup.Act(recorder))
        {
            pending = await Attempts(arrange).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Recorded", null)]), recorder);
            for (var i = 0; i < 101; i++)
                await Attempts(arrange).RecordKitAsync(isolate.Id,
                    new("Kit", "Lot", "Profile", $"Unmapped {Guid.NewGuid():N}", null, null), recorder);
        }
        await using (var choose = setup.Act(chooser))
            await setup.Acceptance(choose).ChooseAsync(pending.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Recorded decision", null), chooser);
        await using (var arrange = setup.Act(remote.Actor))
            await Attempts(arrange).RecordKitAsync(otherIsolate.Id,
                new("Kit", "Lot", "Profile", $"Unmapped {Guid.NewGuid():N}", null, null), remote.Actor);

        await using var queryDb = fixture.CreateDbContext();
        var query = new IdentificationQueries(queryDb, new UserSectionScopeService(queryDb));
        var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => query.ListQueueAsync(local.Actor, 1, 25));
        Assert.Equal(MessageCodes.IdentificationQueueDenied, denied.Code);
        Assert.Single(await query.ListQueueAsync(reader, 1, 0));
        var firstPage = await query.ListQueueAsync(reader, 1, 500);
        var secondPage = await query.ListQueueAsync(reader, 2, 500);
        Assert.Equal(100, firstPage.Count);
        Assert.Equal(2, secondPage.Count);
        Assert.All(firstPage.Concat(secondPage), row => Assert.Equal(isolate.Id, row.IsolateId));
        Assert.Contains(firstPage, row => row.AttemptId == pending.Id
            && row.Status == IdentificationStatus.AwaitingConfirmation
            && row.SignatureMeaning == "I confirm this identification decision."
            && row.RejectSignatureMeaning == "I reject this identification decision.");
        // The total counts every waiting row, not the returned page.
        var paged = await query.QueuePageAsync(reader, 1, 500);
        Assert.Equal((100, 102, 100), (paged.Items.Count, paged.TotalCount, paged.PageSize));
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => query.QueuePageAsync(local.Actor, 1, 25));
        foreach (var actor in new[] { recorder, chooser })
            Assert.DoesNotContain(await query.ListQueueAsync(actor, 1, 100),
                row => row.Status == IdentificationStatus.AwaitingConfirmation);
    }

    [PostgresFact]
    public async Task Signature_manifestations_carry_the_signed_decision_and_names_are_projected()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);

        async Task<AttemptDto> ChosenAsync()
        {
            await using var act = setup.Act(scenario.Actor);
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), scenario.Actor);
            return await setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Reviewed evidence", null), scenario.Actor);
        }

        var rejected = await ChosenAsync();
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(rejected.Id, isolate.Version,
                new(false, Password, "Evidence is not sufficient", rejected.Version, null), head);
        var confirmed = await ChosenAsync();
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(confirmed.Id, isolate.Version,
                new(true, Password, "Evidence is sufficient", confirmed.Version, null), head);

        string signerName;
        await using (var arrange = fixture.CreateDbContext())
        {
            signerName = await arrange.Users.AsNoTracking().Where(u => u.Id == head).Select(u => u.FullName).SingleAsync();
            var rejectedAudit = await arrange.Set<MicroLIMS.Domain.Entities.Identification.IdentificationAttempt>().AsNoTracking()
                .SingleAsync(a => a.Id == rejected.Id);
            Assert.Equal(IdentificationStatus.Rejected, rejectedAudit.Status);
        }

        await using var read = setup.Act(scenario.Actor);
        var details = await new IdentificationQueries(read, new UserSectionScopeService(read))
            .GetAsync(isolate.Id, scenario.Actor, 1, 25);
        var rejectedSignature = Assert.Single(Assert.Single(details.Attempts, a => a.Id == rejected.Id).Signatures!);
        var confirmedSignature = Assert.Single(Assert.Single(details.Attempts, a => a.Id == confirmed.Id).Signatures!);
        Assert.Equal(IdentificationDecision.Reject, rejectedSignature.Decision);
        Assert.Equal(rejected.Version, rejectedSignature.SignedAttemptVersion);
        Assert.Equal(IdentificationDecision.Confirm, confirmedSignature.Decision);
        Assert.Equal(confirmed.Version, confirmedSignature.SignedAttemptVersion);
        Assert.Equal(signerName, rejectedSignature.PrintedName);
        // Names come from the server so the screens never show a numeric user id.
        Assert.Equal("Identification analyst", details.Isolate.PickedByName);
        Assert.All(details.Attempts, a => Assert.Equal("Identification analyst", a.ChosenByName));
        Assert.All(details.Attempts, a => Assert.Equal("Identification analyst", a.RecordedByName));
        // What the signer attested to is worded by the decision, in the detail and in the signature trail.
        Assert.Equal("I reject this identification decision.", rejectedSignature.MeaningText);
        Assert.Equal("I confirm this identification decision.", confirmedSignature.MeaningText);
        Assert.Equal("I reject this identification decision.", await TrailSentenceAsync(rejected.Id));
        Assert.Equal("I confirm this identification decision.", await TrailSentenceAsync(confirmed.Id));
    }

    [PostgresFact]
    public async Task A_replacement_reads_back_its_own_sentence_and_the_detail_names_the_new_identity()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);
        var organism = $"Mapped {Guid.NewGuid():N}";
        int organismId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var row = new MicroLIMS.Domain.Entities.Organism { ScientificName = organism };
            arrange.Organisms.Add(row);
            await arrange.SaveChangesAsync();
            organismId = row.Id;
        }

        async Task<AttemptDto> ChosenAsync(uint isolateVersion)
        {
            await using var act = setup.Act(scenario.Actor);
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), scenario.Actor);
            return await setup.Acceptance(act).ChooseAsync(attempt.Id, isolateVersion,
                new(IdentificationChoice.MorphologyOnly, "Reviewed evidence", null), scenario.Actor);
        }

        var first = await ChosenAsync(isolate.Version);
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(first.Id, isolate.Version,
                new(true, Password, "Evidence is sufficient", first.Version, null), head);
        uint isolateVersion, sampleVersion;
        string headUsername;
        await using (var arrange = fixture.CreateDbContext())
        {
            var sampleId = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == scenario.Order)
                .Select(o => o.SampleId).SingleAsync();
            var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
            sample.Status = SampleStatus.Approved;
            await arrange.SaveChangesAsync();
            sampleVersion = sample.Version;
            isolateVersion = await arrange.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
                .Where(i => i.Id == isolate.Id).Select(i => i.Version).SingleAsync();
            headUsername = await arrange.Users.AsNoTracking().Where(u => u.Id == head).Select(u => u.Username).SingleAsync();
        }
        var second = await ChosenAsync(isolateVersion);
        await using (var arrange = fixture.CreateDbContext())
        {
            var attempt = await arrange.Set<MicroLIMS.Domain.Entities.Identification.IdentificationAttempt>()
                .AsNoTracking().SingleAsync(a => a.Id == second.Id);
            Assert.Equal(IdentificationStatus.AwaitingConfirmation, attempt.Status);
        }
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(second.Id, isolateVersion, new(true, Password, null, second.Version,
                new IdentityReplacement(headUsername, Password, "Newer evidence", sampleVersion, null)), head);
        await using (var record = setup.Act(scenario.Actor))
            await Attempts(record).RecordKitAsync(isolate.Id, new("Kit", "Lot", "Profile", organism, null, null), scenario.Actor);
        await using (var map = setup.Act(head))
            await MasterData(map).MapAsync(new(IdentificationMethod.ManualKit, organism, organismId, null), head);

        await using var read = setup.Act(scenario.Actor);
        var details = await new IdentificationQueries(read, new UserSectionScopeService(read))
            .GetAsync(isolate.Id, scenario.Actor, 1, 25);
        Assert.Equal("I approve replacing the final identity of this isolate.",
            Assert.Single(Assert.Single(details.Attempts, a => a.Id == second.Id).Signatures!).MeaningText);
        Assert.Equal("I approve replacing the final identity of this isolate.", details.ReplacementContext.SignatureMeaning);
        Assert.Equal("I approve replacing the final identity of this isolate.", await TrailSentenceAsync(second.Id));
        var kit = Assert.Single(details.Attempts, a => a.Method == IdentificationMethod.ManualKit);
        Assert.Equal((organism, organism), (kit.OrganismName, kit.IdentityText));
        Assert.Equal("Gram/morphology only", Assert.Single(details.Attempts, a => a.Id == second.Id).IdentityText);
    }

    [PostgresFact]
    public async Task Replacing_a_final_identity_before_review_is_signed_once_as_a_replacement_and_needs_a_reason()
    {
        const string replaceSentence = "I approve replacing the final identity of this isolate.";
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);

        var first = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(first.Id, isolate.Version,
                new(true, Password, "Evidence is sufficient", first.Version, null), head);
        Assert.Equal("I confirm this identification decision.", await TrailSentenceAsync(first.Id));

        var version = await IsolateVersionAsync(isolate.Id);
        var second = await ChosenByTestsAsync(setup, scenario, isolate.Id, version);
        await using (var sign = setup.Act(head))
        {
            var refused = await Assert.ThrowsAsync<MicroLIMS.Shared.Exceptions.BusinessRuleException>(() =>
                setup.Acceptance(sign).ConfirmAsync(second.Id, version,
                    new(true, Password, "  ", second.Version, null), head));
            Assert.Equal(MicroLIMS.Shared.Messages.MessageCodes.IdentificationReplacementSignatureRequired, refused.Code);
        }
        Assert.Empty(await SignaturesAsync(second.Id));

        // Replacement data the server does not require is refused, so the sentence shown is the one recorded.
        await using (var sign = setup.Act(head))
            await Assert.ThrowsAnyAsync<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(() =>
                setup.Acceptance(sign).ConfirmAsync(second.Id, version, new(true, Password, null, second.Version,
                    new IdentityReplacement("anyone", Password, "Newer evidence", null, null)), head));
        Assert.Empty(await SignaturesAsync(second.Id));

        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(second.Id, version,
                new(true, Password, "Newer evidence", second.Version, null), head);

        var signature = Assert.Single(await SignaturesAsync(second.Id));
        Assert.Equal((head, MicroLIMS.Domain.Enums.SignatureMeaning.IdentificationConfirmed), (signature.UserId, signature.MeaningOfSignature));
        Assert.Equal($"[Replace final identity] (v{second.Version}) Newer evidence", signature.Comment);
        Assert.Equal(replaceSentence, await TrailSentenceAsync(second.Id));
        await using (var read = setup.Act(scenario.Actor))
        {
            var details = await new IdentificationQueries(read, new UserSectionScopeService(read))
                .GetAsync(isolate.Id, scenario.Actor, 1, 25);
            Assert.False(details.ReplacementContext.SignatureRequired);
            var shown = Assert.Single(Assert.Single(details.Attempts, a => a.Id == second.Id).Signatures!);
            Assert.Equal((replaceSentence, MicroLIMS.Application.Services.Identification.IdentificationDecision.ReplaceFinalIdentity),
                (shown.MeaningText, shown.Decision));
        }
        await using var check = fixture.CreateDbContext();
        var stored = await check.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
            .SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(second.Id, stored.FinalAttemptId);
        Assert.True(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == "Isolate" && a.EntityId == isolate.Id.ToString()
            && a.UserId == head && a.Action == "Update" && a.NewValue!.Contains($"\"FinalAttemptId\":{second.Id}")));
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(sig => sig.MeaningOfSignature
            == MicroLIMS.Domain.Enums.SignatureMeaning.ErpCorrectionApproved && sig.EntityId == second.Id));
    }

    [PostgresFact]
    public async Task A_final_identity_set_while_the_window_is_open_refuses_the_older_confirmation()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);
        var waiting = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        var other = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        // The window was opened on this isolate version, with no final identity.
        await using (var sign = setup.Act(head))
            await setup.Acceptance(sign).ConfirmAsync(other.Id, isolate.Version,
                new(true, Password, "First", other.Version, null), head);

        await using (var sign = setup.Act(head))
            await Assert.ThrowsAnyAsync<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(() =>
                setup.Acceptance(sign).ConfirmAsync(waiting.Id, isolate.Version,
                    new(true, Password, "Signed the confirm sentence", waiting.Version, null), head));
        Assert.Empty(await SignaturesAsync(waiting.Id));
    }

    [PostgresFact]
    public async Task A_proposed_new_identity_waits_in_the_queue_and_the_old_one_stays_until_a_Section_Head_signs()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var proposer = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);
        var name = $"Mapped {Guid.NewGuid():N}";
        await using (var config = setup.Act(head))
        {
            await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, name, null, "Recorded genus"), head);
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 75), head);
        }
        async Task<AttemptDto> KitAsync()
        {
            await using var act = setup.Act(scenario.Actor);
            return await Attempts(act).RecordKitAsync(isolate.Id, new("Kit", "Lot", "Profile", name, 90, null), scenario.Actor);
        }
        var first = await KitAsync();
        var second = await KitAsync();

        // Without a final identity a proposed attempt is accepted directly, not chosen.
        await using (var act = setup.Act(scenario.Actor))
            Assert.Equal(MicroLIMS.Shared.Messages.MessageCodes.IdentificationDecisionInvalid,
                (await Assert.ThrowsAsync<MicroLIMS.Shared.Exceptions.BusinessRuleException>(() => setup.Acceptance(act)
                    .ChooseAsync(second.Id, isolate.Version, new(IdentificationChoice.Accept, "Too early", null), scenario.Actor))).Code);
        await using (var act = setup.Act(scenario.Actor))
            await setup.Acceptance(act).AcceptAsync(first.Id, isolate.Version, scenario.Actor);
        Assert.Empty(await SignaturesAsync(first.Id));
        var version = await IsolateVersionAsync(isolate.Id);

        await using (var act = setup.Act(scenario.Actor))
            Assert.Equal(MicroLIMS.Shared.Messages.MessageCodes.IdentificationReplacementNeedsSectionHead,
                (await Assert.ThrowsAsync<MicroLIMS.Shared.Exceptions.BusinessRuleException>(() =>
                    setup.Acceptance(act).AcceptAsync(second.Id, version, scenario.Actor))).Code);
        await using (var act = setup.Act(proposer))
            await Assert.ThrowsAsync<MicroLIMS.Shared.Exceptions.BusinessRuleException>(() => setup.Acceptance(act)
                .ChooseAsync(second.Id, version, new(IdentificationChoice.Accept, "  ", null), proposer));
        await using (var act = setup.Act(proposer))
            await Assert.ThrowsAnyAsync<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(() => setup.Acceptance(act)
                .ChooseAsync(second.Id, isolate.Version, new(IdentificationChoice.Accept, "Stale", null), proposer));
        AttemptDto chosen;
        await using (var act = setup.Act(proposer))
            chosen = await setup.Acceptance(act).ChooseAsync(second.Id, version,
                new(IdentificationChoice.Accept, "Newer kit result", null), proposer);

        Assert.Equal(IdentificationStatus.AwaitingConfirmation, chosen.Status);
        await using (var check = fixture.CreateDbContext())
        {
            var stored = await check.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
                .SingleAsync(i => i.Id == isolate.Id);
            Assert.Equal((first.Id, version), (stored.FinalAttemptId!.Value, stored.Version));
        }
        await using (var read = setup.Act(head))
        {
            var queue = await new IdentificationQueries(read, new UserSectionScopeService(read)).ListQueueAsync(head, 1, 100);
            Assert.Contains(queue, item => item.AttemptId == second.Id);
        }
        await using (var act = setup.Act(proposer))
            Assert.Equal(MicroLIMS.Shared.Messages.MessageCodes.IdentificationSelfConfirmation,
                (await Assert.ThrowsAsync<MicroLIMS.Shared.Exceptions.CodedAccessDeniedException>(() => setup.Acceptance(act)
                    .ConfirmAsync(second.Id, version, new(true, Password, "Mine", chosen.Version, null), proposer))).Code);
        Assert.Empty(await SignaturesAsync(second.Id));

        await using (var act = setup.Act(head))
            await setup.Acceptance(act).ConfirmAsync(second.Id, version,
                new(false, Password, "Keep the earlier identity", chosen.Version, null), head);
        await using var after = fixture.CreateDbContext();
        Assert.Equal(first.Id, await after.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
            .Where(i => i.Id == isolate.Id).Select(i => i.FinalAttemptId).SingleAsync());
        Assert.StartsWith("[Reject]", Assert.Single(await SignaturesAsync(second.Id)).Comment);
    }

    [PostgresFact]
    public async Task My_work_queue_rows_name_the_isolate_and_open_the_identification_queues()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var isolate = await setup.CreateAsync(scenario);
        await using (var act = setup.Act(scenario.Actor))
            await Attempts(act).RecordKitAsync(isolate.Id,
                new("Kit", "Lot", "Profile", $"Unknown {Guid.NewGuid():N}", 90, null), scenario.Actor);
        await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);

        await using var check = fixture.CreateDbContext();
        var context = new MicroLIMS.Application.Services.MyWork.MyWorkContext(head,
            new HashSet<string> { MicroLIMS.Shared.Constants.PermissionConstants.IdentificationConfigure,
                MicroLIMS.Shared.Constants.PermissionConstants.IdentificationConfirm },
            null, [scenario.Section], null, IdentificationPostgresSetup.Now.UtcDateTime,
            IdentificationPostgresSetup.Now.UtcDateTime.AddHours(1), 1, 1);
        var source = new MicroLIMS.Application.Services.MyWork.Sources.IdentificationSource(check, new IdentificationRequirementService(check));
        var items = (await source.GetAsync(context, 50, default)).Items;

        Assert.Equal(["Confirmation needed", "Unmapped name"], items.Select(i => i.Title).Order().ToArray());
        Assert.All(items, item =>
        {
            Assert.Equal("identification-queue", item.Target.Type);
            Assert.Equal(isolate.Number, item.Identifier);
        });
        Assert.Equal(2, items.Select(i => i.Key).Distinct().Count());
    }

    [PostgresFact]
    public async Task A_waiting_replacement_is_shown_to_review_and_approval_and_the_queue_until_it_is_signed_or_rejected()
    {
        var (setup, scenario, head, isolate) = await WaitingSetupAsync();
        var first = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);

        // A first identity replaces nothing.
        Assert.Empty(await PendingAsync(scenario, [scenario.Section]));
        Assert.False(Assert.Single(await QueueAsync(head)).ReplacesFinalIdentity);
        await ConfirmAsync(setup, head, first, isolate.Version, true);

        var version = await IsolateVersionAsync(isolate.Id);
        var rejected = await ChosenByTestsAsync(setup, scenario, isolate.Id, version);
        var shown = Assert.Single(await PendingAsync(scenario, [scenario.Section]));
        Assert.Equal((scenario.Section, isolate.Number), (shown.SectionId, shown.IsolateNumber));
        Assert.Equal(shown, Assert.Single(await PendingAsync(scenario, null)));
        Assert.Empty(await PendingAsync(scenario, [scenario.Section + 100000]));
        Assert.True(Assert.Single(await QueueAsync(head)).ReplacesFinalIdentity);
        await ConfirmAsync(setup, head, rejected, version, false);
        Assert.Empty(await PendingAsync(scenario, [scenario.Section]));

        var accepted = await ChosenByTestsAsync(setup, scenario, isolate.Id, version);
        Assert.Single(await PendingAsync(scenario, [scenario.Section]));
        await ConfirmAsync(setup, head, accepted, version, true);
        Assert.Empty(await PendingAsync(scenario, [scenario.Section]));
    }

    [PostgresFact]
    public async Task A_voided_sample_has_no_queue_rows_and_no_queue_work()
    {
        var (setup, scenario, head, isolate) = await WaitingSetupAsync();
        await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        await using (var act = setup.Act(scenario.Actor))
            await Attempts(act).RecordKitAsync(isolate.Id,
                new("Kit", "Lot", "Profile", $"Unknown {Guid.NewGuid():N}", 90, null), scenario.Actor);
        Assert.NotEmpty(await QueueAsync(head));
        Assert.Equal(2, (await QueueWorkAsync(scenario, head)).Count);

        await VoidSampleAsync(scenario);

        Assert.Empty(await QueueAsync(head));
        Assert.Empty(await QueueWorkAsync(scenario, head));
        await using var db = fixture.CreateDbContext();
        Assert.Equal(0, (await new IdentificationQueries(db, new UserSectionScopeService(db)).QueuePageAsync(head, 1, 25)).TotalCount);
    }

    [PostgresFact]
    public async Task Proposing_and_confirming_on_a_voided_sample_are_refused_and_keep_no_signature()
    {
        var (setup, scenario, head, isolate) = await WaitingSetupAsync();
        var waiting = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        AttemptDto pending;
        await using (var act = setup.Act(scenario.Actor))
            pending = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), scenario.Actor);
        await VoidSampleAsync(scenario);

        await using (var act = setup.Act(scenario.Actor))
            Assert.Equal(MessageCodes.SampleClosedForChanges,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => setup.Acceptance(act).ChooseAsync(pending.Id,
                    isolate.Version, new(IdentificationChoice.MorphologyOnly, "Too late", null), scenario.Actor))).Code);
        await using (var act = setup.Act(head))
            Assert.Equal(MessageCodes.SampleClosedForChanges,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => setup.Acceptance(act).ConfirmAsync(waiting.Id,
                    isolate.Version, new(true, Password, "Too late", waiting.Version, null), head))).Code);
        Assert.Empty(await SignaturesAsync(waiting.Id));
        await using var check = fixture.CreateDbContext();
        Assert.Null(await check.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
            .Where(i => i.Id == isolate.Id).Select(i => i.FinalAttemptId).SingleAsync());
    }

    [PostgresFact]
    public async Task Of_two_waiting_replacements_the_second_is_refused_until_it_is_signed_on_the_new_state()
    {
        var (setup, scenario, head, isolate) = await WaitingSetupAsync();
        var first = await ChosenByTestsAsync(setup, scenario, isolate.Id, isolate.Version);
        await ConfirmAsync(setup, head, first, isolate.Version, true);
        var version = await IsolateVersionAsync(isolate.Id);
        var one = await ChosenByTestsAsync(setup, scenario, isolate.Id, version);
        var two = await ChosenByTestsAsync(setup, scenario, isolate.Id, version);

        await ConfirmAsync(setup, head, one, version, true);
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => ConfirmAsync(setup, head, two, version, true));
        Assert.Empty(await SignaturesAsync(two.Id));
        await ConfirmAsync(setup, head, two, await IsolateVersionAsync(isolate.Id), true);

        Assert.StartsWith("[Replace final identity]", Assert.Single(await SignaturesAsync(two.Id)).Comment);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(two.Id, await check.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
            .Where(i => i.Id == isolate.Id).Select(i => i.FinalAttemptId).SingleAsync());
    }

    private async Task<(IdentificationPostgresSetup Setup, IdentificationPostgresSetup.Scenario Scenario, int Head, IsolateDto Isolate)> WaitingSetupAsync()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync();
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        return (setup, scenario, head, await setup.CreateAsync(scenario));
    }

    private static async Task ConfirmAsync(IdentificationPostgresSetup setup, int head, AttemptDto attempt, uint version, bool approve)
    {
        await using var act = setup.Act(head);
        await setup.Acceptance(act).ConfirmAsync(attempt.Id, version,
            new(approve, Password, "Reviewed evidence", attempt.Version, null), head);
    }

    private async Task VoidSampleAsync(IdentificationPostgresSetup.Scenario scenario)
    {
        await using var db = fixture.CreateDbContext();
        var sampleId = await db.TestOrders.AsNoTracking().Where(o => o.Id == scenario.Order).Select(o => o.SampleId).SingleAsync();
        (await db.Samples.SingleAsync(s => s.Id == sampleId)).Status = SampleStatus.Voided;
        await db.SaveChangesAsync();
    }

    private async Task<IReadOnlyList<MicroLIMS.Application.DTOs.PendingReplacementDto>> PendingAsync(
        IdentificationPostgresSetup.Scenario scenario, int[]? sectionIds)
    {
        await using var db = fixture.CreateDbContext();
        var sampleId = await db.TestOrders.AsNoTracking().Where(o => o.Id == scenario.Order).Select(o => o.SampleId).SingleAsync();
        var summaries = new SampleSummaryService(db, new PdfGenerator(), new WordGenerator(),
            new ReviewGateService(db, new ElectronicSignatureService(db)), new OosGate(db, new OosOpeningRule(db)));
        var summary = await summaries.GetSummaryAsync(sampleId, sectionIds);
        Assert.NotNull(summary);
        return summary.PendingReplacements ?? [];
    }

    private async Task<IReadOnlyList<IdentificationQueueItem>> QueueAsync(int head)
    {
        await using var db = fixture.CreateDbContext();
        return await new IdentificationQueries(db, new UserSectionScopeService(db)).ListQueueAsync(head, 1, 100);
    }

    private async Task<IReadOnlyList<MicroLIMS.Application.DTOs.MyWorkItem>> QueueWorkAsync(
        IdentificationPostgresSetup.Scenario scenario, int head)
    {
        await using var db = fixture.CreateDbContext();
        var context = new MicroLIMS.Application.Services.MyWork.MyWorkContext(head,
            new HashSet<string> { MicroLIMS.Shared.Constants.PermissionConstants.IdentificationConfigure,
                MicroLIMS.Shared.Constants.PermissionConstants.IdentificationConfirm },
            null, [scenario.Section], null, IdentificationPostgresSetup.Now.UtcDateTime,
            IdentificationPostgresSetup.Now.UtcDateTime.AddHours(1), 1, 1);
        return (await new MicroLIMS.Application.Services.MyWork.Sources.IdentificationSource(db,
            new IdentificationRequirementService(db)).GetAsync(context, 50, default)).Items;
    }

    private async Task<AttemptDto> ChosenByTestsAsync(IdentificationPostgresSetup setup, IdentificationPostgresSetup.Scenario scenario,
        int isolateId, uint isolateVersion)
    {
        await using var act = setup.Act(scenario.Actor);
        var attempt = await Attempts(act).RecordSimpleTestsAsync(isolateId,
            new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), scenario.Actor);
        return await setup.Acceptance(act).ChooseAsync(attempt.Id, isolateVersion,
            new(IdentificationChoice.MorphologyOnly, "Reviewed evidence", null), scenario.Actor);
    }

    private async Task<uint> IsolateVersionAsync(int isolateId)
    {
        await using var db = fixture.CreateDbContext();
        return await db.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
            .Where(i => i.Id == isolateId).Select(i => i.Version).SingleAsync();
    }

    private async Task<List<MicroLIMS.Domain.Entities.ElectronicSignature>> SignaturesAsync(int attemptId)
    {
        await using var db = fixture.CreateDbContext();
        return await db.ElectronicSignatures.AsNoTracking().Where(s => s.EntityId == attemptId
            && s.EntityType == nameof(MicroLIMS.Domain.Entities.Identification.IdentificationAttempt)).ToListAsync();
    }

    private async Task<string> TrailSentenceAsync(int attemptId)
    {
        await using var db = fixture.CreateDbContext();
        var trail = await new ElectronicSignatureService(db).GetTrailAsync(
            nameof(MicroLIMS.Domain.Entities.Identification.IdentificationAttempt), attemptId);
        return Assert.Single(trail).MeaningText;
    }
}
