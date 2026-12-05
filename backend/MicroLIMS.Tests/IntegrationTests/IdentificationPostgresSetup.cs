using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Shared.Constants;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

internal sealed class IdentificationPostgresSetup(PostgresTestFixture fixture)
{
    internal static readonly DateTimeOffset Now = new(2033, 12, 31, 23, 10, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider Time = new(Now);
    private static readonly LabClock Clock = new(Time, LabClock.ResolveTimeZone("Africa/Cairo"));

    internal sealed record Scenario(int Actor, int OutsideActor, int Order, int OtherOrder, int Plating, int PlateStep, int ConfirmatoryMaterial,
        int Unentered, int Room, int Water, int Machine, int Section);

    internal async Task<Scenario> SeedAsync(bool gate = false, bool legacy = false, bool submitPlating = false,
        bool confirmatory = false, bool separateLocationOrder = false)
    {
        await using var db = fixture.CreateDbContext(Time);
        var token = Guid.NewGuid().ToString("N")[..10];
        var role = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.Analyst);
        var actor = new User { Username = $"idn_{token}", FullName = "Identification analyst", RoleId = role.Id, IsActive = true };
        var outsider = new User { Username = $"out_{token}", FullName = "Outside analyst", RoleId = role.Id, IsActive = true };
        var lab = new DocumentSection { Code = $"IDN-{token}", Name = $"Identification lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Identification {token}", IsActive = true };
        var item = new Item { Name = $"Identification sample {token}", Code = $"ITEM-{token}", Category = SampleCategory.FinishedProduct };
        db.AddRange(actor, outsider, lab, cause, item);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = actor.Id, DepartmentId = lab.DepartmentId, SectionId = lab.Id });
        if (gate)
            db.CompetencySectionSettings.Add(new CompetencySectionSetting { SectionId = lab.Id, GateEnabled = true, ChangedAt = Now.UtcDateTime });

        TestWorkflowStep Plate(string name, int order, StepType type) =>
            new() { StepName = name, StepOrder = order, StepType = type };
        TestWorkflowStep Biochemical(int order, PhenotypicTestType fallback, params PhenotypicTestType[] tests) =>
            new()
            {
                StepName = $"Biochemical {order}",
                StepType = StepType.BiochemicalTest,
                StepOrder = order,
                PhenotypicTestType = fallback,
                PhenotypicTests = tests.Select(type => new TestWorkflowStepPhenotypicTest { PhenotypicTestType = type }).ToList()
            };
        var target = new Organism { ScientificName = $"Generated {token}" };
        var product = new MediaProduct { Code = $"P-{token[..8]}", Name = $"Identification medium {token}" };
        db.AddRange(target, product);
        await db.SaveChangesAsync();

        var plate = Plate("Plate A", 1, confirmatory ? StepType.ConfirmatoryPlating : StepType.SelectivePlating);
        var firstBiochemical = Biochemical(2, PhenotypicTestType.Gram);
        var secondPlate = Plate("Plate B", 4, StepType.ConfirmatoryPlating);
        var lastPlate = Plate("Plate C", 6, StepType.SelectivePlating);
        var test = new TestDefinition
        {
            Code = $"TEST-{token}", DisplayName = $"Identification {token}", SectionId = lab.Id,
            WorkflowType = WorkflowType.Observation,
            Steps = [plate, firstBiochemical, secondPlate, Biochemical(5, PhenotypicTestType.Catalase), lastPlate]
        };
        if (!legacy)
            test.Steps.Add(Biochemical(3, PhenotypicTestType.Coagulase, PhenotypicTestType.Oxidase,
                PhenotypicTestType.Antibiogram, PhenotypicTestType.IdentificationKit));
        foreach (var plating in new[] { plate, secondPlate, lastPlate })
        {
            plating.TargetOrganismId = target.Id;
            plating.ConfirmatoryMediaCount = 1;
            plating.StepMedia.Add(new TestWorkflowStepMedia
            {
                MediaProductId = product.Id, IsRequired = plating.StepType == StepType.SelectivePlating,
                IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35
            });
        }
        Assert.All(test.Steps, step => Assert.Empty(WorkflowTemplateValidator.Validate(step)));
        var sample = new Sample
        {
            ReferenceNumber = $"S-{token}", ControlNumber = $"C-{token}", Category = SampleCategory.FinishedProduct,
            ItemId = item.Id, CauseOfTestingId = cause.Id, ReceivedByUserId = actor.Id, ReceivedAt = Now.UtcDateTime
        };
        var order = new TestOrder { TestCode = test.Code, SectionId = lab.Id, Sample = sample };
        var other = new TestOrder { TestCode = test.Code, SectionId = lab.Id, Sample = sample };
        db.AddRange(test, order, other);
        await db.SaveChangesAsync();


        var medium = plate.StepMedia.Single();
        Media? media = null;
        Equipment? incubator = null;
        if (submitPlating || confirmatory)
        {
            media = new Media
            {
                Material = new Material { SectionId = lab.Id, BatchNumber = token, MaterialName = product.Name, MediaProduct = product },
                LotNumber = $"IDN-{token}", PreparedAt = Now.UtcDateTime.AddDays(-2),
                ExpiryDate = Now.UtcDateTime.AddDays(10), PreparedByUserId = actor.Id,
                Status = MediaStatus.Active, IsReleasedForUse = true
            };
            incubator = new Equipment
            {
                SectionId = lab.Id, Code = $"INC-{token}", Name = $"Incubator {token}", Type = EquipmentType.Incubator, SetPointTemperature = 32
            };
            db.AddRange(media, incubator);
            await db.SaveChangesAsync();
            if (!confirmatory)
            {
                db.Incubations.Add(new Incubation
                {
                    TestOrderId = order.Id, StepNumber = plate.StepOrder, StepName = plate.StepName,
                    StartedAt = Now.UtcDateTime.AddDays(-1), IncubationStartUtc = Now.UtcDateTime.AddDays(-1),
                    MediaId = media.Id, IncubatorEquipmentId = incubator.Id
                });
            }
        }
        SampleLocation Location(LocationType type, bool entered) => new()
        {
            SampleId = sample.Id, TestOrderId = separateLocationOrder ? other.Id : order.Id, LocationType = type,
            EnteredAt = entered ? Now.UtcDateTime : null, EnteredByUserId = entered ? actor.Id : null,
            Status = entered ? ResultStatus.AlertLimitExceeded : null
        };
        var room = Location(LocationType.Room, true);
        var water = Location(LocationType.WaterSamplingPoint, true);
        var machine = Location(LocationType.MachinePart, true);
        var unentered = Location(LocationType.Room, false);
        db.AddRange(room, water, machine, unentered);
        await db.SaveChangesAsync();
        if (confirmatory)
        {
            var start = Now.UtcDateTime.AddDays(-2);
            await using var act = Act(actor.Id);
            await Workflow(act).SubmitConfirmatorySetupAsync(order.Id, plate.StepName,
                [new(medium.Id, media!.Id, incubator!.Id)], start, start.AddDays(1), actor.Id);
        }
        else if (submitPlating)
        {
            await using var act = Act(actor.Id);
            await Workflow(act).SubmitSelectivePlatingObservationAsync(order.Id, plate.StepName,
                GrowthObservation.GrowthConforming, null, actor.Id);
        }

        var platingId = submitPlating || confirmatory
            ? await db.WorkflowStepResults.AsNoTracking()
                .Where(r => r.TestOrderId == order.Id && r.StepName == plate.StepName).Select(r => r.Id).SingleAsync()
            : 0;
        return new(actor.Id, outsider.Id, order.Id, other.Id, platingId, plate.Id, media?.MaterialId ?? 0,
            unentered.Id, room.Id, water.Id, machine.Id, lab.Id);
    }

    internal static ITestWorkflowEngine Workflow(MicroLimsDbContext db) =>
        TestServiceFactory.TestWorkflow(db, clock: Clock, competency: TestServiceFactory.Competency(db, Clock),
            sopCapture: TestServiceFactory.SopCapture(db, Time));

    internal async Task EnableGateAsync(Scenario scenario)
    {
        await using var db = fixture.CreateDbContext(Time);
        db.CompetencySectionSettings.Add(new CompetencySectionSetting
        {
            SectionId = scenario.Section, GateEnabled = true, ChangedAt = Now.UtcDateTime
        });
        await db.SaveChangesAsync();
    }

    internal MicroLimsDbContext Act(int user)
    {
        var db = fixture.CreateDbContext(Time);
        db.CurrentUserId = user;
        return db;
    }

    internal static IsolateService Isolates(MicroLimsDbContext db) =>
        new(db, Clock, new UserSectionScopeService(db), Recording(db), TestServiceFactory.Competency(db, Clock), TestServiceFactory.SopCapture(db, Time));

    internal static IdentificationService Attempts(MicroLimsDbContext db) =>
        new(db, Clock, Recording(db), TestServiceFactory.Competency(db, Clock), TestServiceFactory.SopCapture(db, Time));

    internal const string Password = "Fixture-only-identification-password!";

    internal async Task<int> AddActorAsync(Scenario scenario, RoleType type, bool member = true)
    {
        await using var db = fixture.CreateDbContext(Time);
        if (type == RoleType.Qa)
        {
            var section = await db.DocumentSections.AsNoTracking().SingleAsync(row => row.Id == scenario.Section);
            var qa = await new ActionGuardScenarios(fixture).UserAsync(RoleType.Qa,
                [PermissionConstants.ErpApproveCorrection], member ? [section] : []);
            var qaUser = await db.Users.SingleAsync(row => row.Id == qa.Id);
            qaUser.PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password);
            await db.SaveChangesAsync();
            return qaUser.Id;
        }

        var role = await db.Roles.AsNoTracking().SingleAsync(r => r.Type == type && r.Name == "Document Controller"
            && r.IsSystemRole);
        var user = new User
        {
            Username = $"idn_{Guid.NewGuid():N}", FullName = "Identification fixture actor",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password), RoleId = role.Id, IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        if (member)
        {
            db.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = user.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = scenario.Section
            });
            await db.SaveChangesAsync();
        }
        return user.Id;
    }

    internal IdentificationAcceptance Acceptance(MicroLimsDbContext db)
    {
        var signatures = new ElectronicSignatureService(db, Time);
        var permissions = new PermissionService(db);
        return new(db, Recording(db), new UserSectionScopeService(db), permissions, signatures,
            new PostDecisionCorrectionGate(db, signatures, permissions,
                new AuditEventService(db, fixture.CreateSequenceHelper(db)), Time),
            TestServiceFactory.Competency(db, Clock), TestServiceFactory.SopCapture(db, Time), Clock);
    }

    internal static IdentificationMasterData MasterData(MicroLimsDbContext db) => new(db, new PermissionService(db));

    private static IdentificationRecording Recording(MicroLimsDbContext db) =>
        new(db, new PermissionService(db), new UserSectionScopeService(db));

    internal async Task<IsolateDto> CreateAsync(Scenario scenario, bool plating = false)
    {
        await using var db = Act(scenario.Actor);
        return await Isolates(db).CreateAsync(new(plating ? scenario.Plating : null,
            plating ? null : scenario.Room, "Recorded medium", "Plate 1", "Colony description"), scenario.Actor);
    }

    internal static async Task<AuditLog> AuditAsync(MicroLimsDbContext db, string entity, int recordId, int actor, string action)
    {
        var key = recordId.ToString();
        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == entity && a.EntityId == key && a.Action == action);
        Assert.Equal(actor, audit.UserId);
        Assert.NotNull(audit.NewValue);
        if (action == "Create")
            Assert.Null(audit.PreviousValue);
        else
            Assert.NotNull(audit.PreviousValue);
        return audit;
    }

    internal async Task AssertSqlRefusedAsync(FormattableString command, string targetTable,
        string sqlState = PostgresErrorCodes.RaiseException, string? constraint = null)
    {
        await using var db = fixture.CreateDbContext();
        await using var transaction = await db.Database.BeginTransactionAsync();
        var error = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlAsync(command));
        Assert.Equal(sqlState, error.SqlState);
        if (sqlState == PostgresErrorCodes.RaiseException)
            Assert.Contains(targetTable, error.MessageText, StringComparison.Ordinal);
        else
            Assert.Equal(targetTable, error.TableName);
        if (constraint is not null)
            Assert.Equal(constraint, error.ConstraintName);
        await transaction.RollbackAsync();
    }

    internal async Task<int> SeedIsolateWithoutCaptureAsync(Scenario scenario)
    {
        await using var db = Act(scenario.Actor);
        var isolate = new Isolate
        {
            Number = $"Seed-{Guid.NewGuid():N}", TestOrderId = scenario.Order, SampleLocationId = scenario.Room,
            ColonyDescription = "Recorded colony", PickedByUserId = scenario.Actor, PickedAtUtc = Now.UtcDateTime
        };
        db.Set<Isolate>().Add(isolate);
        await db.SaveChangesAsync();
        return isolate.Id;
    }

    internal async Task<int> AddEffectiveSopAsync(Scenario scenario)
    {
        await using var db = fixture.CreateDbContext();
        var code = $"SOP-{Guid.NewGuid():N}";
        var master = await ItemSopResolverPostgresTests.AddMasterAsync(db, fixture, code);
        var revision = await ItemSopResolverPostgresTests.AddRevisionAsync(db, fixture, master, 1,
            DocumentRevisionStatus.Effective, current: true);
        var itemId = await db.TestOrders.Where(o => o.Id == scenario.Order).Select(o => o.Sample!.ItemId).SingleAsync();
        var item = await db.Items.SingleAsync(i => i.Id == itemId);
        item.SopNumber = code;
        await db.SaveChangesAsync();
        return revision.Id;
    }

    internal async Task AssertUncapturedAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
        Assert.Null(order.SopRevisionId);
        Assert.Null(order.SopCaptureStatus);
    }

    internal async Task AssertCapturedAsync(Scenario scenario, int revision)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == scenario.Order);
        Assert.Equal(SopCaptureStatus.Captured, order.SopCaptureStatus);
        Assert.Equal(revision, order.SopRevisionId);
        Assert.Equal(Now.UtcDateTime, order.SopCapturedAtUtc);
        var audit = await AuditAsync(db, nameof(TestOrder), order.Id, scenario.Actor, "Update");
        using var values = System.Text.Json.JsonDocument.Parse(audit.NewValue!);
        Assert.Equal(revision, values.RootElement.GetProperty(nameof(TestOrder.SopRevisionId)).GetInt32());
    }

    internal async Task<WriteCounts> CountWritesAsync(Scenario scenario)
    {
        await using var db = fixture.CreateDbContext();
        var isolates = db.Set<Isolate>().AsNoTracking().Where(i => i.TestOrderId == scenario.Order);
        var attempts = db.Set<IdentificationAttempt>().AsNoTracking().Where(a => isolates.Any(i => i.Id == a.IsolateId));
        return new(await isolates.CountAsync(), await isolates.CountAsync(i => i.VoidedAtUtc != null),
            await attempts.CountAsync(),
            await db.Set<KitIdentification>().AsNoTracking().CountAsync(d => attempts.Any(a => a.Id == d.IdentificationAttemptId)),
            await db.Set<VitekIdentification>().AsNoTracking().CountAsync(d => attempts.Any(a => a.Id == d.IdentificationAttemptId)),
            await db.Set<SimpleTestResult>().AsNoTracking().CountAsync(d => attempts.Any(a => a.Id == d.IdentificationAttemptId)),
            await db.AuditLogs.AsNoTracking().CountAsync());
    }

    internal sealed record WriteCounts(int Isolates, int Voided, int Attempts, int Kits, int Vitek, int SimpleTests, int Audits);

}
