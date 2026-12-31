using System.Text.Json;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Every other kind of limit: microbiology counts per location and per sample, the water pathogen
// result matrix and product specification rows. A retest, and the retest of that retest, is judged
// against the limit kept with the first result (FirstResultLimits).
[Collection("PostgresDatabaseCollection")]
public class RetestLimitKindsPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "IntegrationPassword123!";
    private static readonly DateTimeOffset Now = new(2031, 6, 15, 12, 0, 0, TimeSpan.Zero);
    private readonly EvidencePhotoRequirementPostgresTests _env = new(fixture);

    private async Task<EvidencePhotoRequirementPostgresTests.RecordersEnvironment> EnvAsync()
    {
        var env = await _env.SeedRecordersEnvironmentAsync();
        await using var db = fixture.CreateDbContext();
        foreach (var orderId in new[] { env.CountOrderId, env.EmCountOrderId, env.WaterBatchOrderId, env.SessionMatrixOrderId, env.SessionPathogenOrderId })
        {
            var code = await db.TestOrders.Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
            foreach (var step in await db.TestWorkflowSteps.Where(s => s.TestDefinition!.Code == code).ToListAsync())
                step.PhotoRequired = false;
            // The shared seed writes "<=x", which the count comparison does not read: use the "NMT x" form.
            foreach (var room in await db.RoomTestConfigurations.Where(c => c.TestCode == code).ToListAsync())
                room.SpecLimit = "NMT 10";
            foreach (var point in await db.SamplingConfigurations.Where(c => c.TestCode == code).ToListAsync())
                point.SpecLimit = "NMT 100";
            foreach (var spec in await db.Specifications.Where(c => c.TestCode == code).ToListAsync())
                spec.SpecLimit = "NMT 100";
        }
        await db.SaveChangesAsync();
        return env;
    }

    // The retest of one order; the new order is put back into incubation as the first one was.
    private async Task<(int SampleId, int OrderId, int? LocationId)> RetestAsync(int orderId, int actorId, string stepName)
    {
        int sampleId, newSampleId;
        await using (var db = fixture.CreateDbContext())
        {
            db.CurrentUserId = actorId;
            sampleId = await db.TestOrders.Where(o => o.Id == orderId).Select(o => o.SampleId).SingleAsync();
            await using var transaction = await db.Database.BeginTransactionAsync();
            var sample = await db.Samples.Include(s => s.TestOrders).SingleAsync(s => s.Id == sampleId);
            var factory = new RetestSampleFactory(db, new ReferenceNumberGenerator(db), TimeProvider.System);
            var retest = await factory.AddRetestSampleAsync(sample, [sample.TestOrders.Single(o => o.Id == orderId)],
                _ => actorId, $"OOS-K-{orderId}", sample.CauseOfTestingId, actorId);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            newSampleId = retest.Id;
        }
        await using var work = fixture.CreateDbContext();
        var order = await work.TestOrders.SingleAsync(o => o.SampleId == newSampleId);
        var retestSample = await work.Samples.SingleAsync(s => s.Id == newSampleId);
        retestSample.Status = SampleStatus.InTesting;
        retestSample.PreparationStatus = SamplePreparationStatus.Ready;
        order.CurrentStep = WorkflowStep.Incubating;
        var template = await work.Incubations.AsNoTracking().FirstAsync(i => i.TestOrderId == orderId && i.StepName == stepName);
        work.Incubations.Add(new Incubation
        {
            TestOrderId = order.Id, StepNumber = template.StepNumber, StepName = stepName, MediaId = template.MediaId,
            IncubatorEquipmentId = template.IncubatorEquipmentId, StartedAt = Now.UtcDateTime.AddDays(-2),
            IncubationStartUtc = Now.UtcDateTime.AddDays(-2), IncubationEndUtc = Now.UtcDateTime.AddHours(-1)
        });
        await work.SaveChangesAsync();
        var locationId = await work.SampleLocations.Where(l => l.TestOrderId == order.Id).Select(l => (int?)l.Id).FirstOrDefaultAsync();
        return (newSampleId, order.Id, locationId);
    }

    private async Task<SampleLocation> LocationAsync(int id)
    {
        await using var db = fixture.CreateDbContext();
        return await db.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == id);
    }

    private async Task ChangeAsync(Func<MicroLimsDbContext, Task> change)
    {
        await using var db = fixture.CreateDbContext();
        await change(db);
        await db.SaveChangesAsync();
    }

    private Task ChangeRoomLimitAsync(int orderId, string spec) => ChangeAsync(async db =>
    {
        var id = await db.SampleLocations.Where(l => l.TestOrderId == orderId).Select(l => l.RoomTestConfigurationId).SingleAsync();
        (await db.RoomTestConfigurations.SingleAsync(c => c.Id == id)).SpecLimit = spec;
    });

    private Task ChangePointLimitAsync(int orderId, decimal upper) => ChangeAsync(async db =>
    {
        var id = await db.SampleLocations.Where(l => l.TestOrderId == orderId).Select(l => l.SamplingConfigurationId).SingleAsync();
        var config = await db.SamplingConfigurations.SingleAsync(c => c.Id == id);
        config.UpperLimit = upper;
        config.SpecLimit = $"NMT {upper}";
    });

    private async Task AssertKeptAsync(int locationId, ResultStatus status, string specLimit)
    {
        var location = await LocationAsync(locationId);
        Assert.Equal(specLimit, location.SpecLimit);
        Assert.Equal(status, location.Status);
    }

    [PostgresFact]
    public async Task Environmental_count_of_a_retest_and_of_its_retest_uses_the_first_limit()
    {
        var env = await EnvAsync();
        Task Record(int order, int location, decimal value) => _env.RunWorkflow(w =>
            w.RecordBatchResultsAsync(order, [new BatchLocationReadings(location, [value])], env.ActorId));

        await Record(env.EmCountOrderId, env.EmCountLocId, 5m);
        await ChangeRoomLimitAsync(env.EmCountOrderId, "NMT 3");
        var retest = await RetestAsync(env.EmCountOrderId, env.ActorId, "EM Count");

        // Before entry the grid shows the limit that will be used.
        await using (var db = fixture.CreateDbContext())
        {
            var shown = Assert.Single(await TestServiceFactory.TestWorkflow(db).GetLocationsAsync(retest.OrderId));
            Assert.Equal("NMT 10", shown.SpecLimit);
            Assert.True(shown.LimitOfFirstResult);
        }
        await Record(retest.OrderId, retest.LocationId!.Value, 5m);
        await AssertKeptAsync(retest.LocationId.Value, ResultStatus.WithinLimits, "NMT 10");

        await ChangeRoomLimitAsync(env.EmCountOrderId, "NMT 100");
        var second = await RetestAsync(retest.OrderId, env.ActorId, "EM Count");
        await Record(second.OrderId, second.LocationId!.Value, 50m);
        await AssertKeptAsync(second.LocationId.Value, ResultStatus.OutOfSpecification, "NMT 10");

        await using var audit = fixture.CreateDbContext();
        var rows = await audit.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(SampleLocation) && a.EntityId == second.LocationId.Value.ToString() && a.Action == "Update")
            .Select(a => a.NewValue).ToListAsync();
        Assert.Contains(rows, v => v!.Contains("\"SpecLimit\""));
    }

    [PostgresFact]
    public async Task Water_count_of_a_retest_and_of_its_retest_uses_the_first_limit()
    {
        var env = await EnvAsync();
        Task Record(int order, int location, decimal value) => _env.RunWorkflow(w =>
            w.RecordWaterBatchReadingsAsync(order, [new WaterBatchLocationReadings(location, [value])], env.ActorId));

        await Record(env.WaterBatchOrderId, env.WaterBatchLocId, 3m);
        await ChangePointLimitAsync(env.WaterBatchOrderId, 1m);
        var retest = await RetestAsync(env.WaterBatchOrderId, env.ActorId, "Water Count");
        await Record(retest.OrderId, retest.LocationId!.Value, 3m);
        await AssertKeptAsync(retest.LocationId.Value, ResultStatus.WithinLimits, "NMT 100");

        await ChangePointLimitAsync(env.WaterBatchOrderId, 1000m);
        var second = await RetestAsync(retest.OrderId, env.ActorId, "Water Count");
        await Record(second.OrderId, second.LocationId!.Value, 500m);
        await AssertKeptAsync(second.LocationId.Value, ResultStatus.OutOfSpecification, "NMT 100");
    }

    [PostgresFact]
    public async Task Water_result_matrix_of_a_retest_uses_the_first_limit()
    {
        var env = await EnvAsync();
        Task Save(int sample, int location, decimal value) => _env.RunSession(s => s.SaveResultMatrixAsync(sample,
            new([new(location, env.SessionMatrixCode, value.ToString("0"), $"{value:0} CFU", value, "Quantitative")]), env.ActorId));

        await Save(env.SessionSampleId, env.SessionMatrixLocId, 5m);
        await ChangePointLimitAsync(env.SessionMatrixOrderId, 1m);
        var retest = await RetestAsync(env.SessionMatrixOrderId, env.ActorId, "Matrix Count");
        await Save(retest.SampleId, retest.LocationId!.Value, 5m);
        await AssertKeptAsync(retest.LocationId.Value, ResultStatus.WithinLimits, "NMT 100");

        await ChangePointLimitAsync(env.SessionMatrixOrderId, 1000m);
        var second = await RetestAsync(retest.OrderId, env.ActorId, "Matrix Count");
        await Save(second.SampleId, second.LocationId!.Value, 500m);
        await AssertKeptAsync(second.LocationId.Value, ResultStatus.OutOfSpecification, "NMT 100");
    }

    [PostgresFact]
    public async Task Product_count_of_a_retest_uses_the_first_specification_even_after_it_is_retired()
    {
        var env = await EnvAsync();
        async Task<TestWorkflowResult> Record(int order, string reading)
        {
            await using var db = fixture.CreateDbContext(new FixedTimeProvider(Now));
            db.CurrentUserId = env.ActorId;
            return await EvidencePhotoRequirementPostgresTests.CreateWorkflow(db)
                .RecordResultAsync(order, "Count Step", new CountTestPayload([reading], 1m), env.ActorId);
        }
        async Task<CountTestReading> Reading(int order)
        {
            await using var db = fixture.CreateDbContext();
            return await db.CountTestReadings.AsNoTracking().SingleAsync(r => r.TestOrderId == order);
        }
        string code;
        await using (var db = fixture.CreateDbContext())
            code = await db.TestOrders.Where(o => o.Id == env.CountOrderId).Select(o => o.TestCode).SingleAsync();

        await Record(env.CountOrderId, "5");

        await using (var db = fixture.CreateDbContext())
        {
            var kept = await db.TestOrders.AsNoTracking().Where(o => o.Id == env.CountOrderId).Select(o => o.JudgedLimitsJson).SingleAsync();
            Assert.Contains("NMT 100", kept);
            var audit = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(TestOrder) && a.EntityId == env.CountOrderId.ToString() && a.Action == "Update")
                .Select(a => a.NewValue).ToListAsync();
            Assert.Contains(audit, v => v!.Contains("JudgedLimitsJson"));
        }

        await ChangeAsync(async db =>
        {
            var spec = await db.Specifications.SingleAsync(s => s.TestCode == code);
            spec.UpperLimit = 1m;
            spec.SpecLimit = "NMT 1";
            spec.IsRetired = true;
            spec.RetiredAt = Now.UtcDateTime;
        });
        var retest = await RetestAsync(env.CountOrderId, env.ActorId, "Count Step");
        await Record(retest.OrderId, "50");
        var first = await Reading(retest.OrderId);
        Assert.Equal("NMT 100", first.SpecLimit);
        Assert.Equal(ResultStatus.WithinLimits, first.Status);

        var second = await RetestAsync(retest.OrderId, env.ActorId, "Count Step");
        await Record(second.OrderId, "500");
        var again = await Reading(second.OrderId);
        Assert.Equal("NMT 100", again.SpecLimit);
        Assert.Equal(ResultStatus.OutOfSpecification, again.Status);
    }

    [PostgresFact]
    public async Task Product_parameter_of_a_retest_and_of_its_retest_is_judged_against_the_first_specification()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var userId = fixture.SeededUserId;
        int sectionId, specId, equipmentId, orderId;
        await using (var db = fixture.CreateDbContext())
        {
            // Product tests run in the Finished Product section (equipment rule).
            var section = await db.DocumentSections.FirstOrDefaultAsync(x => x.Code == PhyschemAreas.SectionCode);
            if (section is null)
            {
                var dept = await db.DocumentDepartments.SingleAsync(d => d.Code == "QC");
                section = new DocumentSection { Name = $"Finished Product Laboratory {tag}", Code = PhyschemAreas.SectionCode, DepartmentId = dept.Id, IsActive = true };
                db.DocumentSections.Add(section);
                await db.SaveChangesAsync();
            }
            sectionId = section.Id;
            var user = await db.Users.SingleAsync(u => u.Id == userId);
            user.PasswordHash = TestPasswords.Hash(Password);
            user.IsActive = true;
            var definition = new TestDefinition
            {
                Code = $"PH_{tag}", DisplayName = $"pH {tag}", SectionId = sectionId, WorkflowType = WorkflowType.Measurement,
                EquationType = EquationType.Measurement, ReplicateCount = 1,
                EvaluationBasis = MeasurementEvaluationBasis.Mean, IsActive = true
            };
            var equipment = new Equipment { Name = $"pH meter {tag}", Code = $"EQ-{tag}", Type = EquipmentType.PhMeter, SectionId = sectionId };
            var item = new Item { Name = $"Tablet {tag}", Code = $"IT-{tag}", Category = SampleCategory.FinishedProduct, IsActive = true };
            var cause = new CauseOfTesting { Name = $"Routine {tag}" };
            db.AddRange(definition, equipment, item, cause);
            await db.SaveChangesAsync();
            var spec = new Specification
            {
                ItemId = item.Id, TestCode = definition.Code, ParameterName = $"pH {tag}", LimitType = LimitType.Range,
                LowerLimit = 5m, UpperLimit = 7m, SpecLimit = "5 - 7", DisplayOrder = 1
            };
            db.Specifications.Add(spec);
            var sample = new Sample
            {
                ReferenceNumber = $"SMP-{tag}", ControlNumber = $"CTL-{tag}", Category = SampleCategory.FinishedProduct, ItemId = item.Id,
                CauseOfTestingId = cause.Id, ReceivedByUserId = userId, Status = SampleStatus.InTesting
            };
            var order = new TestOrder
            {
                TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress
            };
            sample.TestOrders.Add(order);
            db.Samples.Add(sample);
            await db.SaveChangesAsync();
            (specId, equipmentId, orderId) = (spec.Id, equipment.Id, order.Id);
        }

        async Task<ParameterResult> Record(int order, decimal value)
        {
            await using (var db = fixture.CreateDbContext())
            {
                db.CurrentUserId = userId;
                await TestServiceFactory.TestWorkflow(db).RecordMeasurementResultAsync(order,
                    new MeasurementPayload(DateTime.UtcNow, equipmentId, [new(specId, [value])], Password, null), userId, "127.0.0.1");
            }
            await using var read = fixture.CreateDbContext();
            return await read.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == order && r.IsActive);
        }
        async Task<int> Retest(int order)
        {
            int newSampleId;
            await using (var db = fixture.CreateDbContext())
            {
                db.CurrentUserId = userId;
                var sampleId = await db.TestOrders.Where(o => o.Id == order).Select(o => o.SampleId).SingleAsync();
                await using var transaction = await db.Database.BeginTransactionAsync();
                var sample = await db.Samples.Include(x => x.TestOrders).SingleAsync(x => x.Id == sampleId);
                var factory = new RetestSampleFactory(db, new ReferenceNumberGenerator(db), TimeProvider.System);
                var added = await factory.AddRetestSampleAsync(sample, [sample.TestOrders.Single(o => o.Id == order)],
                    _ => userId, $"OOS-P-{order}", sample.CauseOfTestingId, userId);
                await db.SaveChangesAsync();
                newSampleId = added.Id;
                await transaction.CommitAsync();
            }
            await using var work = fixture.CreateDbContext();
            var retest = await work.TestOrders.SingleAsync(o => o.SampleId == newSampleId);
            retest.CurrentStep = WorkflowStep.Running;
            retest.Status = ApprovalStatus.InProgress;
            (await work.Samples.SingleAsync(x => x.Id == newSampleId)).Status = SampleStatus.InTesting;
            await work.SaveChangesAsync();
            return retest.Id;
        }
        Task Limits(decimal lower, decimal upper, bool retired = false) => ChangeAsync(async db =>
        {
            var spec = await db.Specifications.SingleAsync(x => x.Id == specId);
            (spec.LowerLimit, spec.UpperLimit, spec.SpecLimit) = (lower, upper, $"{lower} - {upper}");
            spec.IsRetired = retired;
            spec.RetiredAt = retired ? DateTime.UtcNow : null;
        });

        var first = await Record(orderId, 6.5m);
        Assert.Equal("5 - 7", first.SpecLimit);

        await Limits(5m, 6m);   // stricter
        var retest = await Retest(orderId);
        await using (var db = fixture.CreateDbContext())
        {
            var current = await new CurrentStepViewService(db, TestServiceFactory.TestWorkflow(db))
                .GetAsync(retest);
            var json = System.Text.Json.JsonSerializer.Serialize(current);
            Assert.Contains("\"firstResultLimits\":[{\"parameterName\":\"pH " + tag + "\"", json);
            Assert.Equal(7m, Assert.Single(await SpecificationLookup.ForSampleAsync(db,
                (await db.TestOrders.Where(o => o.Id == retest).Select(o => o.SampleId).SingleAsync()),
                (await db.Specifications.Where(x => x.Id == specId).Select(x => x.ItemId).SingleAsync()),
                (await db.TestOrders.Where(o => o.Id == retest).Select(o => o.TestCode).SingleAsync()))).UpperLimit);
        }
        var repeated = await Record(retest, 6.5m);
        Assert.Equal("5 - 7", repeated.SpecLimit);
        Assert.Equal(ResultStatus.WithinLimits, repeated.ComparisonStatus);

        await Limits(1m, 14m, retired: true);   // wider, and the row retired
        var again = await Record(await Retest(retest), 7.5m);
        Assert.Equal("5 - 7", again.SpecLimit);
        Assert.Equal(ResultStatus.OutOfSpecification, again.ComparisonStatus);
    }

    // The limits of an after cleaning ICP test are the element cleaning limits of the test master.
    [PostgresFact]
    public async Task After_cleaning_ICP_retest_is_judged_against_the_first_cleaning_limit()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var pdf = "%PDF-1.4 test"u8.ToArray();
        await using var db = fixture.CreateDbContext();
        var section = TestServiceFactory.EnsureMicroSection(db);
        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.Analyst);
        var user = new User { Username = $"icpac_{tag}", FullName = "ICP Analyst", RoleId = role.Id, IsActive = true, PasswordHash = TestPasswords.Hash(Password) };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        TestServiceFactory.AssignUserToMicroSection(db, user.Id);
        db.CurrentUserId = user.Id;
        var userId = user.Id;
        var entry = new MaterialMasterEntry
        {
            SectionId = section.Id, Code = $"ICPAC-{tag}", Name = $"ICP cal {tag}", Category = MaterialMasterCategory.ReferenceStandard,
            BaseUnit = MaterialUnit.Milliliter, IsActive = true, CreatedByUserId = userId, CreatedAt = DateTime.UtcNow,
            LastModifiedByUserId = userId, LastModifiedAt = DateTime.UtcNow
        };
        db.MaterialMasterEntries.Add(entry);
        await db.SaveChangesAsync();
        var lot = new Material
        {
            SectionId = section.Id, MaterialType = MaterialType.ReferenceStandard, MaterialMasterEntryId = entry.Id,
            MaterialName = entry.Name, ManufacturerName = "Acme", BatchNumber = $"LOT-{tag}",
            ReceivingDate = DateTime.UtcNow.AddDays(-10), ExpiryDate = DateTime.UtcNow.AddYears(1), Location = "Shelf",
            QuantityReceived = 100m, QuantityRemaining = 100m, Unit = MaterialUnit.Milliliter,
            Purity = 99.5m, MoisturePercent = 0m, CreatedByUserId = userId, LastModifiedByUserId = userId
        };
        var equipment = new Equipment { Name = $"ICP {tag}", Code = $"ICPAC-E-{tag}", Type = EquipmentType.IcpOes, SectionId = section.Id, CalibrationDueDate = DateTime.UtcNow.AddYears(1) };
        var definition = new TestDefinition
        {
            Code = $"ICPAC_{tag}", DisplayName = $"ICP residue {tag}", SectionId = section.Id,
            WorkflowType = WorkflowType.IcpMethodAssay, EquationType = EquationType.IcpMethodAssay, IsActive = true,
            IcpMode = IcpTestMode.Impurity, IcpSampleForm = IcpSampleForm.Solid,
            IcpElements = { new TestDefinitionIcpElement { Symbol = "Pb", DisplayOrder = 0, CleaningLimitPpm = 5m, TargetPpm = 10m } }
        };
        var cause = new CauseOfTesting { Name = $"Cleaning {tag}" };
        var sample = new Sample
        {
            ReferenceNumber = $"AC-{tag}", Category = SampleCategory.AfterCleaning, LabSectionId = section.Id, CauseOfTesting = cause,
            ReceivedByUserId = userId, Status = SampleStatus.InTesting, ControlNumber = $"C-{tag}", ReceivedAt = DateTime.UtcNow
        };
        var order = new TestOrder { TestCode = definition.Code, SectionId = section.Id, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
        sample.TestOrders.Add(order);
        db.AddRange(lot, equipment, definition, sample);
        await db.SaveChangesAsync();
        var element = definition.IcpElements.Single();

        var service = TestServiceFactory.IcpRun(db);
        var run = await service.StartRunAsync(new StartIcpRunRequest(equipment.Id), userId);
        run = await service.SaveCalibrationAsync(run.Id, new SaveIcpCalibrationRequest(lot.Id, new() { new SaveIcpCalibrationElementInput("Pb", 0.9999m) }), userId);
        await service.UploadEvidenceAsync(run.Id, null, IcpEvidenceContext.Calibration, IcpEvidenceKind.CalibrationReport,
            "cal.pdf", "application/pdf", new MemoryStream(pdf), userId);
        await service.ConfirmCalibrationAsync(run.Id, new ConfirmIcpCalibrationRequest(Password, null), userId, null);

        async Task<(ParameterResult Result, bool OfFirst)> Record(int orderId, decimal ppm)
        {
            run = await service.AssignSamplesAsync(run.Id, new AssignIcpSamplesRequest(new List<int> { orderId }, Password, null), userId, null);
            var runSampleId = run.Samples.Single(x => x.TestOrderId == orderId).Id;
            var shown = await service.SaveEntryAsync(runSampleId, new SaveIcpSampleEntryRequest(null, new() { new IcpConcentrationInput(element.Id, ppm) }), userId);
            await service.UploadEvidenceAsync(run.Id, runSampleId, IcpEvidenceContext.Sample, IcpEvidenceKind.SampleReport,
                "s.pdf", "application/pdf", new MemoryStream(pdf), userId);
            await TestServiceFactory.TestWorkflow(db).SubmitIcpMethodAssayAsync(runSampleId, Password, "ok", userId, "127.0.0.1");
            await using var read = fixture.CreateDbContext();
            return (await read.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == orderId && r.IsActive), shown.LimitOfFirstResult);
        }

        var first = await Record(order.Id, 3m);
        Assert.False(first.OfFirst);
        await ChangeAsync(async change =>
            (await change.TestDefinitions.Include(t => t.IcpElements).SingleAsync(t => t.Id == definition.Id)).IcpElements.Single().CleaningLimitPpm = 1m);

        await using (var work = fixture.CreateDbContext())
        {
            work.CurrentUserId = userId;
            await using var transaction = await work.Database.BeginTransactionAsync();
            var origin = await work.Samples.Include(x => x.TestOrders).SingleAsync(x => x.Id == sample.Id);
            var factory = new RetestSampleFactory(work, new ReferenceNumberGenerator(work), TimeProvider.System);
            await factory.AddRetestSampleAsync(origin, [origin.TestOrders.Single()], _ => userId, $"OOS-I-{tag}", origin.CauseOfTestingId, userId);
            await work.SaveChangesAsync();
            await transaction.CommitAsync();
        }
        var retest = await db.TestOrders.SingleAsync(o => o.TestCode == definition.Code && o.Id != order.Id);
        retest.CurrentStep = WorkflowStep.Running;
        retest.Status = ApprovalStatus.InProgress;
        (await db.Samples.SingleAsync(x => x.Id == retest.SampleId)).Status = SampleStatus.InTesting;
        await db.SaveChangesAsync();

        var repeated = await Record(retest.Id, 3m);
        Assert.True(repeated.OfFirst);
        Assert.Equal(first.Result.SpecLimit, repeated.Result.SpecLimit);
        Assert.Equal(ResultStatus.WithinLimits, repeated.Result.ComparisonStatus);
    }
}
