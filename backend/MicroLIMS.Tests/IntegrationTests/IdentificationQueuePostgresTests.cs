using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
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
            && row.SignatureMeaning == "I confirm this identification decision.");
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
    }
}
