using System.Text.Json;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.MyWork;
using MicroLIMS.Application.Services.MyWork.Sources;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-005")]
public sealed class IdentificationRequirementPostgresTests(PostgresTestFixture fixture)
{
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Alert_only_reading_needs_no_identification()
    {
        var s = await _setup.SeedAsync();
        await using var check = fixture.CreateDbContext();
        Assert.Empty(await new IdentificationRequirementService(check).ListOpenAsync([s.Section], 1, 100));
    }

    [PostgresFact]
    public async Task Oos_and_oot_plate_need_one_identification()
    {
        // This lane exercises OOS and action limits. F1 supplies persisted trend flags.
        var s = await _setup.SeedAsync();
        await SetStatusAsync(s.Room, ResultStatus.OutOfSpecification);
        await SetStatusAsync(s.Water, ResultStatus.ActionLimitExceeded);
        await SetStatusAsync(s.Machine, ResultStatus.OutOfSpecification);
        await using var check = fixture.CreateDbContext();
        var open = await new IdentificationRequirementService(check).ListOpenAsync([s.Section], 1, 100);
        Assert.Equal(new[] { s.Room, s.Water }, open.Select(r => r.SourceRef).Order());
        Assert.All(open, row =>
        {
            Assert.Equal(s.Order, row.TestOrderId);
            Assert.Equal(1, row.RequiredCount);
            Assert.Equal(0, row.IdentifiedCount);
        });
    }

    [PostgresFact]
    public async Task Corrected_reading_keeps_isolate_history()
    {
        var s = await _setup.SeedAsync();
        DocumentSection section;
        await using (var arrange = fixture.CreateDbContext())
        {
            section = await arrange.DocumentSections.AsNoTracking().SingleAsync(row => row.Id == s.Section);
            var order = await arrange.TestOrders.SingleAsync(row => row.Id == s.Order);
            var definition = await arrange.TestDefinitions.SingleAsync(row => row.Code == order.TestCode);
            definition.WorkflowType = WorkflowType.CountTest;
            var locations = await arrange.SampleLocations.Where(row => row.TestOrderId == s.Order).ToListAsync();
            var water = locations.Single(row => row.Id == s.Water);
            var point = new WaterSamplingPoint { Code = $"Point-{s.Water}", Location = "Fixture sampling point" };
            water.SamplingConfiguration = new SamplingConfiguration
            {
                TestCode = order.TestCode, WaterSamplingPoint = point, LimitType = LimitType.NotMoreThan, UpperLimit = 10
            };
            water.WaterSamplingPoint = point;
            await arrange.SaveChangesAsync();
            // TestOrderId is part of the isolate source key, so EF cannot move a tracked location;
            // move the fixture's other readings to the second order directly (no isolates exist yet).
            await arrange.Database.ExecuteSqlAsync(
                $"""UPDATE "SampleLocations" SET "TestOrderId" = {s.OtherOrder} WHERE "TestOrderId" = {s.Order} AND "Id" <> {s.Water}""");
        }

        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).RecordLocationResultsAsync(s.Order, [new(s.Water, 20, null)], s.Actor);
        IsolateDto isolate;
        await using (var act = _setup.Act(s.Actor))
            isolate = await Isolates(act).CreateAsync(new(null, s.Water, "Medium", "Plate", "Observed colony"), s.Actor);
        AttemptDto attempt;
        await using (var act = _setup.Act(s.Actor))
            attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
        await using (var check = fixture.CreateDbContext())
            Assert.Equal(s.Water, Assert.Single(await new IdentificationRequirementService(check)
                .ListOpenAsync([s.Section], 1, 100)).SourceRef);

        var reviewer = await new ActionGuardScenarios(fixture).ReviewerAsync(section);
        await using (var act = _setup.Act(reviewer.Id))
            await TestServiceFactory.SampleReview(act).ReturnToAnalystAsync(s.Order, reviewer.Id, "Correct the recorded reading");
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).RecordLocationResultsAsync(s.Order, [new(s.Water, 5, null)], s.Actor);

        await using var after = fixture.CreateDbContext();
        Assert.Empty(await new IdentificationRequirementService(after).ListOpenAsync([s.Section], 1, 100));
        Assert.Equal(ResultStatus.WithinLimits, await after.SampleLocations.AsNoTracking()
            .Where(l => l.Id == s.Water).Select(l => l.Status).SingleAsync());
        var retained = await after.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(s.Water, retained.SampleLocationId);
        Assert.Null(retained.VoidedAtUtc);
        Assert.Equal(attempt.Id, await after.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.IsolateId == isolate.Id)
            .Select(a => a.Id).SingleAsync());
        var key = s.Water.ToString();
        var correction = await after.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(SampleLocation)
            && a.EntityId == key && a.Action == "Update" && a.UserId == s.Actor).OrderBy(a => a.Id).LastAsync();
        using var previous = JsonDocument.Parse(correction.PreviousValue!);
        using var current = JsonDocument.Parse(correction.NewValue!);
        Assert.Equal((int)ResultStatus.OutOfSpecification, previous.RootElement.GetProperty(nameof(SampleLocation.Status)).GetInt32());
        Assert.Equal((int)ResultStatus.WithinLimits, current.RootElement.GetProperty(nameof(SampleLocation.Status)).GetInt32());
    }

    [PostgresFact]
    public async Task Voided_isolate_does_not_count()
    {
        var s = await _setup.SeedAsync();
        await SetStatusAsync(s.Room, ResultStatus.OutOfSpecification);
        var isolate = await _setup.CreateAsync(s);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        AttemptDto choice;
        await using (var act = _setup.Act(s.Actor))
        {
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
            choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.NotIdentified, "Observed result", null), s.Actor);
        }
        await using (var act = _setup.Act(head))
            await _setup.Acceptance(act).ConfirmAsync(choice.Id, isolate.Version,
                new(true, Password, null, choice.Version, null), head);

        uint currentVersion;
        await using (var check = fixture.CreateDbContext())
        {
            Assert.Empty(await new IdentificationRequirementService(check).ListOpenAsync([s.Section], 1, 100));
            currentVersion = await check.Set<Isolate>().AsNoTracking().Where(i => i.Id == isolate.Id).Select(i => i.Version).SingleAsync();
        }
        await using (var act = _setup.Act(s.Actor))
            await Isolates(act).VoidAsync(isolate.Id, "Invalid source", currentVersion, s.Actor);
        await using var after = fixture.CreateDbContext();
        Assert.Equal(s.Room, Assert.Single(await new IdentificationRequirementService(after).ListOpenAsync([s.Section], 1, 100)).SourceRef);
        var stored = await after.Set<Isolate>().AsNoTracking().SingleAsync(i => i.Id == isolate.Id);
        Assert.Equal(choice.Id, stored.FinalAttemptId);
        Assert.Equal(Now.UtcDateTime, stored.VoidedAtUtc);
        Assert.True(await after.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Isolate)
            && a.EntityId == isolate.Id.ToString() && a.UserId == s.Actor && a.Reason == "Invalid source"));
    }

    [PostgresFact]
    public async Task Open_list_and_my_work_are_section_scoped()
    {
        var s = await _setup.SeedAsync();
        var outside = await _setup.SeedAsync();
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        await SetStatusAsync(s.Room, ResultStatus.OutOfSpecification);
        await SetStatusAsync(outside.Room, ResultStatus.OutOfSpecification);
        var recorder = await _setup.AddActorAsync(s, RoleType.SectionHead);
        var chooser = await _setup.AddActorAsync(s, RoleType.SectionHead);
        foreach (var scenario in new[] { s, outside })
        {
            var isolate = await _setup.CreateAsync(scenario);
            var recordingActor = scenario == s ? recorder : scenario.Actor;
            var choosingActor = scenario == s ? chooser : scenario.Actor;
            AttemptDto attempt;
            await using (var act = _setup.Act(recordingActor))
            {
                await Attempts(act).RecordKitAsync(isolate.Id,
                    new("Kit", "Lot", "Profile", $"Generated {Guid.NewGuid():N}", 70, null), recordingActor);
                attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                    new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), recordingActor);
            }
            await using (var act = _setup.Act(choosingActor))
                await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                    new(IdentificationChoice.MorphologyOnly, "Checked morphology", null), choosingActor);
        }

        await using var check = fixture.CreateDbContext();
        var requirements = new IdentificationRequirementService(check);
        var open = Assert.Single(await requirements.ListOpenAsync([s.Section], 1, 100));
        Assert.Equal(s.Room, open.SourceRef);
        Assert.Equal(open, Assert.Single(await requirements.GetOpenAsync(open.SampleId)));
        var source = new IdentificationSource(check, requirements);
        var context = new MyWorkContext(head, new HashSet<string>
        {
            PermissionConstants.TestWorkflowExecute, PermissionConstants.IdentificationConfirm, PermissionConstants.IdentificationConfigure
        }, null, [s.Section], null, Now.UtcDateTime, Now.UtcDateTime.AddHours(1), 1, 1);
        var work = await source.GetAsync(context, 50, default);
        Assert.Equal(3, work.TotalsByGroup["Identification"]);
        Assert.All(work.Items, item => Assert.Equal(s.Section, item.SectionId));
        Assert.Contains(work.Items, item => item.Title == "Unmapped name");
        Assert.Contains(work.Items, item => item.Title == "Confirmation needed");
        Assert.Equal(3, (await source.CountAsync(context, default))[MyWorkUrgencyLevel.Later]);
        var section = await check.DocumentSections.AsNoTracking().SingleAsync(row => row.Id == s.Section);
        var actors = new ActionGuardScenarios(fixture);
        foreach (var (permission, title) in new[]
        {
            (PermissionConstants.TestWorkflowExecute, "Open identification"),
            (PermissionConstants.IdentificationConfigure, "Unmapped name"),
            (PermissionConstants.IdentificationConfirm, "Confirmation needed")
        })
        {
            var granted = context.Permissions.Where(code => code != permission).ToHashSet();
            var actor = await actors.UserAsync(RoleType.SectionHead, granted.ToArray(), section);
            var restricted = context with { UserId = actor.Id, Permissions = granted };
            var restrictedWork = await source.GetAsync(restricted, 50, default);
            Assert.Equal(2, restrictedWork.TotalsByGroup["Identification"]);
            Assert.DoesNotContain(restrictedWork.Items, item => item.Title == title);
            Assert.Equal(2, (await source.CountAsync(restricted, default))[MyWorkUrgencyLevel.Later]);
        }

        foreach (var actor in new[] { chooser, recorder })
        {
            var self = await source.GetAsync(context with { UserId = actor }, 50, default);
            Assert.Equal(2, self.TotalsByGroup["Identification"]);
            Assert.DoesNotContain(self.Items, item => item.Title == "Confirmation needed");
        }
    }

    [PostgresFact]
    public async Task Open_list_entry_point_clamps_page_sizes()
    {
        var s = await _setup.SeedAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var sampleId = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == s.Order)
                .Select(o => o.SampleId).SingleAsync();
            arrange.SampleLocations.AddRange(Enumerable.Range(0, 101).Select(_ => new SampleLocation
            {
                SampleId = sampleId, TestOrderId = s.Order, LocationType = LocationType.Room,
                Status = ResultStatus.ActionLimitExceeded, EnteredAt = Now.UtcDateTime, EnteredByUserId = s.Actor
            }));
            await arrange.SaveChangesAsync();
        }
        await using var check = fixture.CreateDbContext();
        var requirements = new IdentificationRequirementService(check);
        var low = Assert.Single(await requirements.ListOpenAsync([s.Section], 1, 0));
        var high = await requirements.ListOpenAsync([s.Section], 1, 101);
        Assert.Equal(100, high.Count);
        Assert.Equal(low, high[0]);
        var last = Assert.Single(await requirements.ListOpenAsync([s.Section], 2, 101));
        Assert.DoesNotContain(last, high);
    }

    [PostgresFact]
    public async Task Open_list_names_sample_test_and_place_with_a_section_scoped_total()
    {
        var s = await _setup.SeedAsync(submitPlating: true);
        var other = await _setup.SeedAsync();
        await SetStatusAsync(s.Room, ResultStatus.OutOfSpecification);
        await SetStatusAsync(s.Water, ResultStatus.ActionLimitExceeded);
        await SetStatusAsync(other.Room, ResultStatus.ActionLimitExceeded);
        await _setup.CreateAsync(s, plating: true);
        var point = $"WP-{Guid.NewGuid():N}"[..12];
        string reference, testName;
        await using (var arrange = fixture.CreateDbContext())
        {
            var water = new WaterSamplingPoint { Code = point, Location = "Return loop" };
            arrange.Add(water);
            var location = await arrange.SampleLocations.SingleAsync(l => l.Id == s.Water);
            location.WaterSamplingPoint = water;
            await arrange.SaveChangesAsync();
            var order = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == s.Order)
                .Select(o => new { o.TestCode, o.Sample!.ReferenceNumber }).SingleAsync();
            reference = order.ReferenceNumber;
            testName = await arrange.TestDefinitions.AsNoTracking().Where(d => d.Code == order.TestCode)
                .Select(d => d.DisplayName).SingleAsync();
        }

        await using var check = fixture.CreateDbContext();
        var requirements = new IdentificationRequirementService(check);
        var page = await requirements.OpenPageAsync([s.Section], 1, 25);
        // Two readings, and the two biochemical steps that follow the plate.
        Assert.Equal(4, page.TotalCount);
        Assert.Equal(4, page.Items.Count);
        Assert.All(page.Items, row =>
        {
            Assert.Equal(reference, row.SampleReference);
            Assert.Equal(testName, row.TestName);
        });
        // No configuration behind the reading: the server names no place and the screen words it.
        Assert.Null(Assert.Single(page.Items, r => r.Source == "EmRoom").PlaceName);
        var code = await check.DocumentSections.AsNoTracking().Where(d => d.Id == s.Section).Select(d => d.Code).SingleAsync();
        Assert.All(page.Items, row => Assert.Equal(code, row.Lab));
        Assert.Equal(point, Assert.Single(page.Items, r => r.Source == "WaterPoint").PlaceName);
        var pathogen = page.Items.Where(r => r.Source == "PathogenStep").ToList();
        Assert.Equal(["Biochemical 2", "Biochemical 3"], pathogen.Select(r => r.PlaceName!).Order());
        Assert.All(pathogen, row => Assert.Equal((0, 0), (row.RequiredCount, row.IdentifiedCount)));
        var second = await requirements.OpenPageAsync([s.Section], 2, 1);
        Assert.Equal((4, 1, 2), (second.TotalCount, second.Items.Count, second.Page));
        Assert.Equal(page.Items[1].SourceRef, second.Items[0].SourceRef);
        Assert.Equal(100, (await requirements.OpenPageAsync([s.Section], 1, 500)).PageSize);
        var none = await requirements.OpenPageAsync([], 1, 25);
        Assert.Equal((0, 0), (none.TotalCount, none.Items.Count));
    }

    [PostgresFact]
    public async Task A_room_reading_is_named_and_my_work_opens_its_summary_in_the_orders_laboratory()
    {
        var s = await _setup.SeedAsync();
        await SetStatusAsync(s.Room, ResultStatus.OutOfSpecification);
        var roomName = $"Filling room {Guid.NewGuid():N}"[..30];
        await using (var arrange = fixture.CreateDbContext())
        {
            var room = new Room { Name = roomName, GradeClassification = "B", Department = new Department { Name = roomName } };
            var configuration = new RoomTestConfiguration { Room = room, TestType = RoomTestTypes.All.First(), TestCode = "EM_TAMC" };
            arrange.Add(configuration);
            var location = await arrange.SampleLocations.SingleAsync(l => l.Id == s.Room);
            location.RoomTestConfiguration = configuration;
            await arrange.SaveChangesAsync();
        }

        await using var check = fixture.CreateDbContext();
        var requirements = new IdentificationRequirementService(check);
        var row = Assert.Single((await requirements.OpenPageAsync([s.Section], 1, 25)).Items);
        Assert.Equal(roomName, row.PlaceName);

        var section = await check.DocumentSections.AsNoTracking().SingleAsync(d => d.Id == s.Section);
        var context = new MyWorkContext(s.Actor, new HashSet<string> { PermissionConstants.TestWorkflowExecute },
            null, [s.Section], null, Now.UtcDateTime, Now.UtcDateTime.AddHours(1), 1, 1);
        var item = Assert.Single((await new IdentificationSource(check, requirements).GetAsync(context, 50, default)).Items);
        Assert.Equal((section.Code, section.Name), (item.Lab, item.SectionName));
        // A reading is past its test step: the target names the sample only, which opens its summary.
        Assert.Equal((row.SampleId, (int?)null), (item.Target.SampleId!.Value, item.Target.TestOrderId));
    }

    [PostgresFact]
    public async Task Approval_not_blocked_by_open_identification()
    {
        var approvals = new ActionGuardScenarios(fixture);
        var section = await approvals.SectionAsync();
        var reviewer = await approvals.ReviewerAsync(section);
        var head = await approvals.HeadAsync(section);
        var sample = await approvals.UnderApprovalAsync(section, reviewer.Id);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.SampleLocations.Add(new SampleLocation
            {
                SampleId = sample.Sample.Id, TestOrderId = sample.Orders.Single().Id,
                LocationType = LocationType.Room, Status = ResultStatus.ActionLimitExceeded,
                EnteredAt = Now.UtcDateTime, EnteredByUserId = reviewer.Id
            });
            await arrange.SaveChangesAsync();
        }
        await using (var check = fixture.CreateDbContext())
            Assert.Single(await new IdentificationRequirementService(check).GetOpenAsync(sample.Sample.Id));
        await approvals.ApproveAsync(new(head.Id, sample.Sample.Id, section.Id));
        await using var after = fixture.CreateDbContext();
        Assert.Equal(SampleStatus.Approved, await after.Samples.AsNoTracking().Where(s => s.Id == sample.Sample.Id)
            .Select(s => s.Status).SingleAsync());
        Assert.Single(await new IdentificationRequirementService(after).GetOpenAsync(sample.Sample.Id));
        Assert.True(await after.ElectronicSignatures.AsNoTracking().AnyAsync(sig =>
            sig.EntityType == nameof(Sample) && sig.EntityId == sample.Sample.Id && sig.UserId == head.Id
            && sig.MeaningOfSignature == SignatureMeaning.Approved));
        var audit = await AuditAsync(after, nameof(Sample), sample.Sample.Id, head.Id, "Update");
        using var previous = JsonDocument.Parse(audit.PreviousValue!);
        using var current = JsonDocument.Parse(audit.NewValue!);
        Assert.Equal((int)SampleStatus.UnderApproval, previous.RootElement.GetProperty(nameof(Sample.Status)).GetInt32());
        Assert.Equal((int)SampleStatus.Approved, current.RootElement.GetProperty(nameof(Sample.Status)).GetInt32());
    }

    private async Task SetStatusAsync(int locationId, ResultStatus status)
    {
        await using var arrange = fixture.CreateDbContext();
        var location = await arrange.SampleLocations.SingleAsync(l => l.Id == locationId);
        location.Status = status;
        await arrange.SaveChangesAsync();
    }
}
