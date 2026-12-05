using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;

namespace MicroLIMS.Tests.WorkflowTests;

public record SeededMedia(int BrothLotId, int SelectiveBrothLotId, int SelectivePlatingLotId, int XldLotId, int TsiLotId,
    int BrothMaterialId, int SelectiveBrothMaterialId, int SelectivePlatingMaterialId, int XldMaterialId, int TsiMaterialId,
    int XldStepMediaId, int TsiStepMediaId, int SelectiveBrothIncubatorId);

// Start-then-read selective plating in one call, for tests that just
// need the step done. The end time is unused (the server sets it).
public static class SelectivePlatingTestExtensions
{
    public static async Task<MicroLIMS.Application.Workflows.StepResultDto> SubmitSelectivePlatingAsync(
        this MicroLIMS.Application.Workflows.ITestWorkflowEngine engine,
        int testOrderId, string stepName, int mediaLotId, int equipmentId,
        DateTime incubationStartUtc, DateTime incubationEndUtc, GrowthObservation observation, int userId)
    {
        await engine.StartSelectivePlatingIncubationAsync(testOrderId, stepName, mediaLotId, equipmentId, incubationStartUtc, userId);
        return await engine.SubmitSelectivePlatingObservationAsync(testOrderId, stepName, observation, null, userId);
    }
}

// Builds the canonical five-stage pathogen template plus every master
// row it depends on. Mirrors DbSeeder.SeedPathogenTemplate.
public static class PathogenTestData
{
    internal static async Task SeedFinalIdentityAsync(MicroLimsDbContext db, int orderId, int analyst)
    {
        var source = await db.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == orderId
            && (r.StepType == StepType.SelectivePlating || r.StepType == StepType.ConfirmatoryPlating))
            .OrderByDescending(r => r.Id).FirstAsync();
        var isolate = new Isolate
        {
            Id = (await db.Set<Isolate>().AsNoTracking().MaxAsync(i => (int?)i.Id) ?? 0) + 1,
            Number = Guid.NewGuid().ToString("N"), TestOrderId = orderId, WorkflowStepResultId = source.Id,
            PickedAtUtc = source.SubmittedAtUtc, PickedByUserId = analyst, ColonyDescription = "Fixture isolate"
        };
        db.Set<Isolate>().Add(isolate);
        await db.SaveChangesAsync();
        const string password = "Pathogen-fixture-signature";
        var section = TestServiceFactory.EnsureMicroSection(db);
        var order = await db.TestOrders.SingleAsync(o => o.Id == orderId);
        order.SectionId = section.Id;
        var analystRole = new Role { Type = RoleType.Analyst, Name = "Pathogen fixture analyst", IsActive = true };
        var headRole = new Role { Type = RoleType.SectionHead, Name = "Pathogen fixture head", IsActive = true };
        var tester = await db.Users.SingleOrDefaultAsync(u => u.Id == analyst);
        if (tester is null)
        {
            tester = new User { Id = analyst, Username = $"analyst_{analyst}", IsActive = true };
            db.Users.Add(tester);
        }
        tester.Role = analystRole;
        var head = new User { Username = "identification-head", Role = headRole, IsActive = true,
            PasswordHash = TestPasswords.Hash(password), FullName = "Independent Section Head" };
        db.Users.Add(head);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = analyst, SectionId = section.Id, DepartmentId = section.DepartmentId },
            new UserOrgMembership { UserId = head.Id, SectionId = section.Id, DepartmentId = section.DepartmentId });
        db.RolePermissions.AddRange(
            new RolePermission { RoleId = analystRole.Id, Permission = new Permission { Code = PermissionConstants.TestWorkflowExecute } },
            new RolePermission { RoleId = headRole.Id, Permission = new Permission { Code = PermissionConstants.IdentificationConfirm } });

        var steps = await db.TestWorkflowSteps.Include(step => step.PhenotypicTests)
            .Where(step => step.TestDefinition!.Code == order.TestCode).ToListAsync();
        var plate = steps.Single(step => step.StepName == source.StepName);
        var next = steps.First(step => step.StepType == StepType.BiochemicalTest
            && WorkflowPlating.FindPrecedingStep(steps, step.StepOrder)?.Id == plate.Id);
        if (next.PhenotypicTestType is null && next.PhenotypicTests.Count == 0)
            next.PhenotypicTestType = PhenotypicTestType.Gram;
        var test = next.PhenotypicTests.Count == 0 ? next.PhenotypicTestType!.Value
            : next.PhenotypicTests.First(t => t.PhenotypicTestType is not (PhenotypicTestType.IdentificationKit
                or PhenotypicTestType.Antibiogram)).PhenotypicTestType;
        await db.SaveChangesAsync();

        var time = new FixedTimeProvider(new DateTimeOffset(source.SubmittedAtUtc));
        var clock = new LabClock(time, LabClock.ResolveTimeZone("Africa/Cairo"));
        var options = (DbContextOptions<MicroLimsDbContext>)db.GetService<IDbContextOptions>();
        await using var recordDb = new MicroLimsDbContext(options) { CurrentUserId = analyst };
        var recorder = new IdentificationRecording(recordDb, new PermissionService(recordDb), new UserSectionScopeService(recordDb));
        var attempt = await new IdentificationService(recordDb, clock, recorder,
            TestServiceFactory.Competency(recordDb, clock), TestServiceFactory.SopCapture(recordDb, time))
            .RecordSimpleTestsAsync(isolate.Id, new(null, [new(test, "Observed", null)]), analyst);

        IdentificationAcceptance Acceptance(MicroLimsDbContext context)
        {
            var scope = new UserSectionScopeService(context);
            var permissions = new PermissionService(context);
            var signatures = new ElectronicSignatureService(context, time);
            return new(context, new IdentificationRecording(context, permissions, scope), scope, permissions, signatures,
                new PostDecisionCorrectionGate(context, signatures, permissions,
                    new AuditEventService(context, new DatabaseSequenceHelper(context), time), time),
                TestServiceFactory.Competency(context, clock), TestServiceFactory.SopCapture(context, time), clock);
        }

        await using var chooseDb = new MicroLimsDbContext(options) { CurrentUserId = analyst };
        var chosen = await Acceptance(chooseDb).ChooseAsync(attempt.Id, isolate.Version,
            new(IdentificationChoice.NotIdentified, "Recorded observation does not establish identity", null), analyst);
        await using var confirmDb = new MicroLimsDbContext(options) { CurrentUserId = head.Id };
        await Acceptance(confirmDb).ConfirmAsync(chosen.Id, isolate.Version,
            new(true, password, null, chosen.Version, null), head.Id);
    }

    public static MicroLimsDbContext NewDb()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new MicroLimsDbContext(options);
    }

    public static async Task<(TestOrder order, SeededMedia media, Equipment incubator)> SeedFiveStageOrderAsync(MicroLimsDbContext db)
    {
        var organism = new Organism { ScientificName = "Salmonella enterica" };
        db.Organisms.Add(organism);

        var incubator = new Equipment { Name = "INC-03", Code = "INC-03", Type = EquipmentType.Incubator, SetPointTemperature = 36 };
        // Selective Broth's 41-43C range is disjoint from every other
        // step's 35-37C - a real incubator can't serve both, so this
        // fixture needs a second one rather than one shared set point.
        var selectiveBrothIncubator = new Equipment { Name = "INC-07", Code = "INC-07", Type = EquipmentType.Incubator, SetPointTemperature = 42 };
        db.Equipment.AddRange(incubator, selectiveBrothIncubator);

        var test = new TestDefinition { Code = "PATHOGEN_SALMONELLA", DisplayName = "Salmonella", WorkflowType = WorkflowType.Observation };
        db.TestDefinitions.Add(test);
        await db.SaveChangesAsync();

        var steps = new[]
        {
            new TestWorkflowStep { TestDefinitionId = test.Id, StepOrder = 1, StepName = "Broth Enrichment", IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37, StepType = StepType.BrothEnrichment },
            new TestWorkflowStep { TestDefinitionId = test.Id, StepOrder = 2, StepName = "Selective Broth", IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 41, TemperatureMax = 43, StepType = StepType.SelectiveBroth },
            new TestWorkflowStep { TestDefinitionId = test.Id, StepOrder = 3, StepName = "Selective Plating", IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37, StepType = StepType.SelectivePlating, TargetOrganismId = organism.Id },
            new TestWorkflowStep { TestDefinitionId = test.Id, StepOrder = 4, StepName = "Confirmatory Plating", IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37, StepType = StepType.ConfirmatoryPlating, TargetOrganismId = organism.Id },
            new TestWorkflowStep { TestDefinitionId = test.Id, StepOrder = 5, StepName = "Biochemical Test", IncubationMinHours = 0, IncubationMaxHours = 0, TemperatureMin = 35, TemperatureMax = 37, IsFinalStep = true, StepType = StepType.BiochemicalTest }
        };
        db.TestWorkflowSteps.AddRange(steps);
        await db.SaveChangesAsync();

        var (brothMaterial, brothLot) = await AddMediumAsync(db, "Tryptone Soya Broth", "TSB/1/26");
        var (selBrothMaterial, selBrothLot) = await AddMediumAsync(db, "Rappaport Vassiliadis Broth", "RVS/1/26");
        var (platingMaterial, platingLot) = await AddMediumAsync(db, "XLD Agar", "XLD/1/26");
        var (tsiMaterial, tsiLot) = await AddMediumAsync(db, "TSI Agar", "TSI/1/26");

        // IncubationMinHours/MaxHours mirror each parent step's own 18-24h
        // window - these are now the operative source at execution time
        // (see TestWorkflowEngine.cs), not the step-level fields above.
        db.TestWorkflowStepMedias.AddRange(
            new TestWorkflowStepMedia { TestWorkflowStepId = steps[0].Id, MediaProductId = MediaProductTestData.ProductIdFor(db, brothMaterial.Id), TempMin = 35, TempMax = 37, IncubationMinHours = 18, IncubationMaxHours = 24, IsRequired = true, DisplayOrder = 1 },
            new TestWorkflowStepMedia { TestWorkflowStepId = steps[1].Id, MediaProductId = MediaProductTestData.ProductIdFor(db, selBrothMaterial.Id), TempMin = 41, TempMax = 43, IncubationMinHours = 18, IncubationMaxHours = 24, IsRequired = true, DisplayOrder = 1 },
            new TestWorkflowStepMedia { TestWorkflowStepId = steps[2].Id, MediaProductId = MediaProductTestData.ProductIdFor(db, platingMaterial.Id), TempMin = 35, TempMax = 37, IncubationMinHours = 18, IncubationMaxHours = 24, IsRequired = true, DisplayOrder = 1 });
        var xldStepMedia = new TestWorkflowStepMedia { TestWorkflowStepId = steps[3].Id, MediaProductId = MediaProductTestData.ProductIdFor(db, platingMaterial.Id), TempMin = 35, TempMax = 37, IncubationMinHours = 18, IncubationMaxHours = 24, IsRequired = false, DisplayOrder = 1 };
        var tsiStepMedia = new TestWorkflowStepMedia { TestWorkflowStepId = steps[3].Id, MediaProductId = MediaProductTestData.ProductIdFor(db, tsiMaterial.Id), TempMin = 35, TempMax = 37, IncubationMinHours = 18, IncubationMaxHours = 24, IsRequired = false, DisplayOrder = 2 };
        db.TestWorkflowStepMedias.AddRange(xldStepMedia, tsiStepMedia);

        var xldProduct = await MediaProductTestData.CreateOrGetAsync(db, "XLD Agar", "XLD");
        var tsiProduct = await MediaProductTestData.CreateOrGetAsync(db, "TSI Agar", "TSI");

        db.MediaConfigurations.AddRange(
            new MediaConfiguration
            {
                MediaProductId = xldProduct.Id,
                Name = "XLD Agar", EvaluationType = EvaluationType.IndicationInhibition,
                IncubationCondition = MediaProductTestData.Condition(xldProduct, 18, 24, 35, 37),
                Challenges = new List<MediaConfigurationChallenge> { new() { OrganismId = organism.Id, ExpectedDescription = "Red colonies with black centres" } }
            },
            new MediaConfiguration
            {
                MediaProductId = tsiProduct.Id,
                Name = "TSI Agar", EvaluationType = EvaluationType.IndicationInhibition,
                IncubationCondition = MediaProductTestData.Condition(tsiProduct, 18, 24, 35, 37),
                Challenges = new List<MediaConfigurationChallenge> { new() { OrganismId = organism.Id, ExpectedDescription = "Alkaline slant, acid butt, H2S positive" } }
            });
        await db.SaveChangesAsync();

        var sample = new Sample { Category = SampleCategory.FinishedProduct, ControlNumber = "CTRL-1", Status = SampleStatus.Received };
        // Set so the reviewer-send-back notification path (which notifies
        // AssignedAnalystId) is actually reachable from this fixture -
        // without it, RecordBiochemicalReviewDecisionAsync's notify call is
        // silently skipped and a test named for it exercises nothing.
        var order = new TestOrder { TestCode = "PATHOGEN_SALMONELLA", Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = 4 };
        sample.TestOrders.Add(order);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        var media = new SeededMedia(brothLot.Id, selBrothLot.Id, platingLot.Id, platingLot.Id, tsiLot.Id,
            brothMaterial.Id, selBrothMaterial.Id, platingMaterial.Id, platingMaterial.Id, tsiMaterial.Id,
            xldStepMedia.Id, tsiStepMedia.Id, selectiveBrothIncubator.Id);
        return (order, media, incubator);
    }

    private static async Task<(Material material, Media lot)> AddMediumAsync(MicroLimsDbContext db, string materialName, string lotNumber)
    {
        var code = lotNumber.Split('/')[0];
        var product = await MediaProductTestData.CreateOrGetAsync(db, materialName, code);
        var material = new Material
        {
            MaterialType = MaterialType.DehydratedMedia, MaterialName = materialName, ManufacturerName = "Himedia",
            BatchNumber = $"LOT-{lotNumber}", ReceivingDate = DateTime.UtcNow.AddDays(-10), Location = "Micro Lab",
            QuantityReceived = 500, QuantityRemaining = 500, Unit = MaterialUnit.Gram,
            Code = code, MediaProductId = product.Id
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();

        var lot = new Media { MaterialId = material.Id, LotNumber = lotNumber, IsReleasedForUse = true, Status = MediaStatus.Active, ExpiryDate = DateTime.UtcNow.AddDays(30) };
        db.Media.Add(lot);
        await db.SaveChangesAsync();
        return (material, lot);
    }

    public static async Task<MicroLIMS.Application.Workflows.StepResultDto> SubmitBrothAsync(this MicroLIMS.Application.Workflows.ITestWorkflowEngine engine,
        int testOrderId, string stepName, int mediaLotId, int incubatorEquipmentId,
        DateTime startUtc, DateTime endUtc, string? observation, int userId)
    {
        var started = await engine.SelectMediaAsync(testOrderId, stepName, mediaLotId, incubatorEquipmentId, userId);
        var incubation = (await TestServiceFactory.DatabaseOf(engine).Incubations.FindAsync(started.Id))!;
        incubation.StartedAt = startUtc;
        incubation.IncubationStartUtc = startUtc;
        incubation.IncubationEndUtc = endUtc;
        incubation.ExpectedReadingAt = endUtc;
        return await engine.SubmitBrothAsync(testOrderId, stepName, observation, userId);
    }
}
