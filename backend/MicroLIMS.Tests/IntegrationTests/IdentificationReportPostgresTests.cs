using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-006")]
public sealed class IdentificationReportPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Sample_projection_reports_location_isolates_of_every_type_and_keeps_pathogen_organisms_separate()
    {
        var setup = new IdentificationPostgresSetup(fixture);
        var scenario = await setup.SeedAsync(submitPlating: true);
        var head = await setup.AddActorAsync(scenario, RoleType.SectionHead);
        var token = Guid.NewGuid().ToString("N");
        var genera = new Dictionary<string, string>
        {
            ["pathogen"] = $"Pathogen genus {token}", ["voidedPathogen"] = $"Voided pathogen genus {token}",
            ["room"] = $"Room genus {token}", ["water"] = $"Water genus {token}", ["machine"] = $"Machine genus {token}"
        };
        var names = genera.ToDictionary(pair => pair.Key, pair => $"Reported {pair.Key} {token}");

        await using (var config = setup.Act(head))
        {
            await MasterData(config).SetThresholdAsync(new(IdentificationMethod.ManualKit, null, 80), head);
            foreach (var (key, genus) in genera)
                await MasterData(config).MapAsync(new(IdentificationMethod.ManualKit, names[key], null, genus), head);
        }

        async Task<IsolateDto> PickAsync(int? plate, int? location)
        {
            await using var db = setup.Act(scenario.Actor);
            return await Isolates(db).CreateAsync(new(plate, location, "Recorded medium", "Plate 1", "Colony description"), scenario.Actor);
        }

        async Task AcceptMappedAsync(IsolateDto isolate, string key)
        {
            await using var recording = setup.Act(scenario.Actor);
            var attempt = await Attempts(recording).RecordKitAsync(isolate.Id,
                new("Recorded kit", "Recorded lot", "Recorded profile", names[key], 90, null), scenario.Actor);
            await using var acceptance = setup.Act(scenario.Actor);
            await setup.Acceptance(acceptance).AcceptAsync(attempt.Id, isolate.Version, scenario.Actor, null);
        }

        async Task ConfirmChoiceAsync(IsolateDto isolate, IdentificationChoice choice)
        {
            AttemptDto chosen;
            await using (var act = setup.Act(scenario.Actor))
            {
                var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                    new(null, [new(PhenotypicTestType.Gram, "Observed", "Recorded morphology")]), scenario.Actor);
                chosen = await setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                    new(choice, "Reviewed evidence", null), scenario.Actor);
            }

            await using var sign = setup.Act(head);
            await setup.Acceptance(sign).ConfirmAsync(chosen.Id, isolate.Version,
                new(true, Password, null, chosen.Version, null), head);
        }

        var pathogen = await PickAsync(scenario.Plating, null);
        await AcceptMappedAsync(pathogen, "pathogen");
        // A voided pathogen isolate that had been identified must not appear among the identified organisms.
        var voidedPathogen = await PickAsync(scenario.Plating, null);
        await AcceptMappedAsync(voidedPathogen, "voidedPathogen");
        uint voidedVersion;
        await using (var read = fixture.CreateDbContext())
            voidedVersion = await read.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking()
                .Where(i => i.Id == voidedPathogen.Id).Select(i => i.Version).SingleAsync();
        await using (var voiding = setup.Act(scenario.Actor))
            await Isolates(voiding).VoidAsync(voidedPathogen.Id, "Picked from the wrong plate", voidedVersion, scenario.Actor);

        var room = await PickAsync(null, scenario.Room);
        await AcceptMappedAsync(room, "room");
        var water = await PickAsync(null, scenario.Water);
        await AcceptMappedAsync(water, "water");
        var machine = await PickAsync(null, scenario.Machine);
        await AcceptMappedAsync(machine, "machine");
        var morphology = await PickAsync(null, scenario.Room);
        await ConfirmChoiceAsync(morphology, IdentificationChoice.MorphologyOnly);
        var notIdentified = await PickAsync(null, scenario.Water);
        await ConfirmChoiceAsync(notIdentified, IdentificationChoice.NotIdentified);
        var voidedRoom = await PickAsync(null, scenario.Room);
        await using (var voiding = setup.Act(scenario.Actor))
            await Isolates(voiding).VoidAsync(voidedRoom.Id, "Duplicate colony", voidedRoom.Version, scenario.Actor);
        var unidentified = await PickAsync(null, scenario.Machine);

        await using var db = fixture.CreateDbContext();
        var sampleId = await db.TestOrders.AsNoTracking()
            .Where(o => o.Id == scenario.Order).Select(o => o.SampleId).SingleAsync();
        var signatures = new ElectronicSignatureService(db, TimeProvider.System);
        var service = new SampleSummaryService(db, new PdfGenerator(), new WordGenerator(),
            new ReviewGateService(db, signatures), new OosGate(db, new OosOpeningRule(db)));
        var summary = await service.GetSummaryAsync(sampleId);

        Assert.NotNull(summary);
        var order = Assert.Single(summary.TestOrders, row => row.TestOrderId == scenario.Order);

        // The pathogen order lists only its own non-voided isolates: no location genus, no voided isolate.
        Assert.Equal(genera["pathogen"], Assert.Single(order.IdentifiedOrganisms ?? []));

        // Every location type reports its recorded isolates and identities, voided ones shown as voided.
        var reported = order.Locations.SelectMany(location => location.Isolates ?? []).ToDictionary(isolate => isolate.Number);
        Assert.Equal(genera["room"], reported[room.Number].FinalIdentity);
        Assert.Equal(genera["water"], reported[water.Number].FinalIdentity);
        Assert.Equal(genera["machine"], reported[machine.Number].FinalIdentity);
        Assert.Equal("Gram/morphology only", reported[morphology.Number].FinalIdentity);
        Assert.Equal("Not identified", reported[notIdentified.Number].FinalIdentity);
        Assert.Null(reported[unidentified.Number].FinalIdentity);
        Assert.Null(reported[voidedRoom.Number].FinalIdentity);
        Assert.Equal("Duplicate colony", reported[voidedRoom.Number].VoidReason);
        Assert.DoesNotContain(pathogen.Number, reported.Keys);
        Assert.DoesNotContain(voidedPathogen.Number, reported.Keys);
    }
}
