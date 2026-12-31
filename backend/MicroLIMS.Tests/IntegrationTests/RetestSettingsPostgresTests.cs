using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Exceptions;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The settings outside the specification rows that decide pass or fail are part of the first result's
// limit: stage rules of a test definition, and the cleaning-residue limit of an HPLC method version.
[Collection("PostgresDatabaseCollection")]
public class RetestSettingsPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "IntegrationPassword123!";
    private const string Principal = "Paracetamol";
    private const string Added = "Caffeine";

    private async Task ChangeAsync(Func<MicroLimsDbContext, Task> change)
    {
        await using var db = fixture.CreateDbContext();
        await change(db);
        await db.SaveChangesAsync();
    }

    // The signing user and the Finished Product section (equipment rule).
    private async Task<int> SectionAndSignerAsync(string tag)
    {
        await using var db = fixture.CreateDbContext();
        var section = await db.DocumentSections.FirstOrDefaultAsync(x => x.Code == PhyschemAreas.SectionCode);
        if (section is null)
        {
            var dept = await db.DocumentDepartments.SingleAsync(d => d.Code == "QC");
            section = new DocumentSection { Name = $"Finished Product Laboratory {tag}", Code = PhyschemAreas.SectionCode, DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(section);
        }
        var user = await db.Users.SingleAsync(u => u.Id == fixture.SeededUserId);
        user.PasswordHash = TestPasswords.Hash(Password);
        user.IsActive = true;
        await db.SaveChangesAsync();
        return section.Id;
    }

    private async Task<int> RetestAsync(int orderId)
    {
        var userId = fixture.SeededUserId;
        int newSampleId;
        await using (var db = fixture.CreateDbContext())
        {
            db.CurrentUserId = userId;
            var sampleId = await db.TestOrders.Where(o => o.Id == orderId).Select(o => o.SampleId).SingleAsync();
            await using var transaction = await db.Database.BeginTransactionAsync();
            var sample = await db.Samples.Include(x => x.TestOrders).SingleAsync(x => x.Id == sampleId);
            var factory = new RetestSampleFactory(db, new ReferenceNumberGenerator(db), TimeProvider.System);
            var added = await factory.AddRetestSampleAsync(sample, [sample.TestOrders.Single(o => o.Id == orderId)],
                _ => userId, $"OOS-S-{orderId}", sample.CauseOfTestingId, userId);
            await db.SaveChangesAsync();
            newSampleId = added.Id;
            await transaction.CommitAsync();
        }
        await using var work = fixture.CreateDbContext();
        var retest = await work.TestOrders.SingleAsync(o => o.SampleId == newSampleId);
        retest.CurrentStep = WorkflowStep.Running;
        retest.Status = ApprovalStatus.InProgress;
        var retestSample = await work.Samples.SingleAsync(x => x.Id == newSampleId);
        retestSample.Status = SampleStatus.InTesting;
        retestSample.PreparationStatus = SamplePreparationStatus.Ready;
        await work.SaveChangesAsync();
        return retest.Id;
    }

    private async Task<ParameterResult> ResultAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        return await db.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == orderId && r.IsActive && r.ParameterName != Added);
    }

    private static bool OfFirst(ParameterResult result) =>
        JsonDocument.Parse(result.CalculationJson!).RootElement.GetProperty("limitOfFirstResult").GetBoolean();

    [PostgresFact]
    public async Task Disintegration_retests_and_their_later_stages_keep_the_first_stage_rules()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var userId = fixture.SeededUserId;
        var sectionId = await SectionAndSignerAsync(tag);
        int definitionId, equipmentId, orderId;
        await using (var db = fixture.CreateDbContext())
        {
            var definition = new TestDefinition
            {
                Code = $"DT_{tag}", DisplayName = $"Disintegration {tag}", SectionId = sectionId, WorkflowType = WorkflowType.Disintegration,
                EquationType = EquationType.Disintegration, DisintegrationMaxStage1Failures = 2, IsActive = true
            };
            var equipment = new Equipment { Name = $"DT tester {tag}", Code = $"DT-{tag}", Type = EquipmentType.DisintegrationTester, SectionId = sectionId };
            var item = new Item { Name = $"Tablet {tag}", Code = $"IT-{tag}", Category = SampleCategory.FinishedProduct, IsActive = true };
            var cause = new CauseOfTesting { Name = $"Routine {tag}" };
            db.AddRange(definition, equipment, item, cause);
            await db.SaveChangesAsync();
            db.Specifications.Add(new Specification
            {
                ItemId = item.Id, TestCode = definition.Code, ParameterName = $"DT {tag}", LimitType = LimitType.DisintegrationTime,
                UpperLimit = 15m, SpecLimit = "NMT 15 min", DisplayOrder = 1
            });
            var sample = new Sample
            {
                ReferenceNumber = $"SMP-{tag}", ControlNumber = $"CTL-{tag}", Category = SampleCategory.FinishedProduct, ItemId = item.Id,
                CauseOfTestingId = cause.Id, ReceivedByUserId = userId, Status = SampleStatus.InTesting
            };
            var order = new TestOrder { TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            sample.TestOrders.Add(order);
            db.Samples.Add(sample);
            await db.SaveChangesAsync();
            (definitionId, equipmentId, orderId) = (definition.Id, equipment.Id, order.Id);
        }

        List<decimal?> Units(int count, int failed) => Enumerable.Range(0, count).Select(i => (decimal?)(i < failed ? 20m : 10m)).ToList();
        async Task Record(int order, List<decimal?> units)
        {
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).RecordDisintegrationResultAsync(order,
                new DisintegrationPayload(DateTime.UtcNow, equipmentId, null, units, Password), userId, "127.0.0.1");
        }
        async Task Stage2(int order, List<decimal?> units)
        {
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).RecordDisintegrationStageAsync(order, new DisintegrationStagePayload(units, Password), userId, "127.0.0.1");
        }
        Task Rules(int stage1, int failures, int minimum) => ChangeAsync(async db =>
        {
            var d = await db.TestDefinitions.SingleAsync(t => t.Id == definitionId);
            (d.DisintegrationStage1Units, d.DisintegrationMaxStage1Failures, d.DisintegrationMinPassTotal) = (stage1, failures, minimum);
        });

        await Record(orderId, Units(6, 0));
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(orderId)).ComparisonStatus);

        var first = await KeptAsync(orderId);

        await Rules(3, 0, 3);   // stricter: one failure would now end the test
        var retest = await RetestAsync(orderId);
        await using (var db = fixture.CreateDbContext())
        {
            var shown = JsonSerializer.Serialize(await new CurrentStepViewService(db, TestServiceFactory.TestWorkflow(db)).GetAsync(retest));
            Assert.Contains("\"firstResultSettings\":{", shown);
            Assert.Contains("\"DisintegrationMaxStage1Failures\":2", shown);
        }
        await Record(retest, Units(6, 1));
        Assert.Equal(ResultStatus.NextStageRequired, (await ResultAsync(retest)).ComparisonStatus);
        await Stage2(retest, Units(12, 0));
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(retest)).ComparisonStatus);

        await Rules(3, 2, 1);   // wider: almost anything would now pass
        var second = await RetestAsync(retest);
        await Record(second, Units(6, 3));
        Assert.Equal(ResultStatus.OutOfSpecification, (await ResultAsync(second)).ComparisonStatus);

        await using var check = fixture.CreateDbContext();
        var kept = await check.TestOrders.AsNoTracking().Where(o => o.Id == second).Select(o => o.JudgedSettingsJson).SingleAsync();
        Assert.Equal(2, FirstResultLimits.ReadSettings(kept)!.Definition.DisintegrationMaxStage1Failures);
        // The kept values are applied to a copy: the test itself keeps what was configured since.
        Assert.Equal(1, (await check.TestDefinitions.AsNoTracking().SingleAsync(t => t.Id == definitionId)).DisintegrationMinPassTotal);
        var audit = await check.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(TestOrder) && a.EntityId == second.ToString() && a.Action == "Update")
            .Select(a => a.NewValue).ToListAsync();
        Assert.Contains(audit, v => v!.Contains("JudgedSettingsJson"));
        Assert.Equal(first, await KeptAsync(orderId));   // the first result and what was kept with it are unchanged
    }

    [PostgresFact]
    public async Task After_cleaning_HPLC_retest_on_a_changed_method_is_judged_against_the_first_residue_limit()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var userId = fixture.SeededUserId;
        var sectionId = await SectionAndSignerAsync(tag);
        int methodId, equipmentId, columnId, standardId, orderId;
        await using (var db = fixture.CreateDbContext())
        {
            var diluent = new SolutionMaster
            {
                SectionId = sectionId, Name = $"Diluent {tag}", Type = SolutionType.Diluent, ShelfLifeValue = 7,
                ShelfLifeUnit = ShelfLifeUnit.Days, StorageCondition = "RT", FinalVolumeMl = 1000m, Instructions = "Filter", IsActive = true
            };
            var standard = new MaterialMasterEntry
            {
                SectionId = sectionId, Code = $"STD-{tag}", Name = $"Standard {tag}", Category = MaterialMasterCategory.ReferenceStandard,
                BaseUnit = MaterialUnit.Gram, IsActive = true, CreatedByUserId = userId, LastModifiedByUserId = userId
            };
            var equipment = new Equipment { Name = $"HPLC {tag}", Code = $"HP-{tag}", Type = EquipmentType.Hplc, SectionId = sectionId };
            var column = new ChromatographyColumn { SectionId = sectionId, Code = $"COL-{tag}", Name = $"C18 {tag}", SerialNumber = $"SN-{tag}", IsActive = true };
            db.AddRange(diluent, standard, equipment, column);
            await db.SaveChangesAsync();
            var method = new HplcMethod
            {
                SectionId = sectionId, Name = $"Cleaning {tag}", Abbreviation = $"AC{tag}", ResultMode = HplcResultMode.CleaningResidue,
                SampleSolutionVolumeMl = 10m, SwabAreaCm2 = 25m, DiluentSolutionId = diluent.Id, ColumnDesignation = "L1",
                CreatedByUserId = userId, LastModifiedByUserId = userId,
                Analytes = { new HplcMethodAnalyte { Name = Principal, DisplayOrder = 1, StandardEntryId = standard.Id, StandardConcentrationUgPerMl = 5m, MacoLimit = 50m, MacoUnit = MacoUnit.UgPerSwab } }
            };
            var definition = new TestDefinition
            {
                Code = $"HPAC_{tag}", DisplayName = $"HPLC swab {tag}", SectionId = sectionId, WorkflowType = WorkflowType.HplcMethodAssay,
                EquationType = EquationType.HplcMethodAssay, HplcMethod = method, IsActive = true
            };
            var cause = new CauseOfTesting { Name = $"Cleaning {tag}" };
            var sample = new Sample
            {
                ReferenceNumber = $"AC-{tag}", ControlNumber = $"C-{tag}", Category = SampleCategory.AfterCleaning, LabSectionId = sectionId,
                CauseOfTesting = cause, ReceivedByUserId = userId, Status = SampleStatus.InTesting,
                PreparationStatus = SamplePreparationStatus.Ready, CleaningTechniques = "HPLC"
            };
            var order = new TestOrder { TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            sample.TestOrders.Add(order);
            db.AddRange(definition, sample);
            await db.SaveChangesAsync();
            (methodId, equipmentId, columnId, standardId, orderId) = (method.Id, equipment.Id, column.Id, standard.Id, order.Id);
        }

        var record = CleaningRecorder(tag, sectionId, methodId, equipmentId, columnId);
        async Task<(HplcRunSample Sample, List<Specification> Specs, IReadOnlyList<string> NotInFirst)> Record(int order, decimal response) =>
            await record(order, response);

        await Record(orderId, 1000m);   // 25 µg/swab
        var first = await ResultAsync(orderId);
        Assert.Equal("25.00 µg/swab", first.ReportedDisplay);
        Assert.Equal(ResultStatus.WithinLimits, first.ComparisonStatus);

        await ChangeAsync(async db =>   // stricter limit, another basis and another swabbed area
        {
            var method = await db.HplcMethods.Include(m => m.Analytes).SingleAsync(m => m.Id == methodId);
            method.SwabAreaCm2 = 100m;
            (method.Analytes.Single().MacoLimit, method.Analytes.Single().MacoUnit) = (0.01m, MacoUnit.UgPerCm2);
        });
        var retest = await RetestAsync(orderId);
        var shownRetest = await Record(retest, 1000m);
        Assert.Equal(50m, Assert.Single(shownRetest.Specs).UpperLimit);
        var repeated = await ResultAsync(retest);
        Assert.Equal("25.00 µg/swab", repeated.ReportedDisplay);
        Assert.Equal(first.SpecLimit, repeated.SpecLimit);
        Assert.Equal(ResultStatus.WithinLimits, repeated.ComparisonStatus);
        Assert.True(OfFirst(repeated));

        await ChangeAsync(async db =>   // wider limit, and an analyte the first result did not have
        {
            var method = await db.HplcMethods.Include(m => m.Analytes).SingleAsync(m => m.Id == methodId);
            (method.Analytes.Single().MacoLimit, method.Analytes.Single().MacoUnit) = (1000m, MacoUnit.UgPerSwab);
            method.Analytes.Add(new HplcMethodAnalyte { Name = Added, DisplayOrder = 2, StandardEntryId = standardId, StandardConcentrationUgPerMl = 5m, MacoLimit = 500m, MacoUnit = MacoUnit.UgPerSwab });
        });
        var second = await RetestAsync(retest);
        var shownSecond = await Record(second, 4400m);   // 110 µg/swab
        Assert.Equal([Added], shownSecond.NotInFirst);
        var again = await ResultAsync(second);
        Assert.Equal(ResultStatus.OutOfSpecification, again.ComparisonStatus);
        Assert.Equal(first.SpecLimit, again.SpecLimit);

        await using var check = fixture.CreateDbContext();
        var added = await check.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == second && r.ParameterName == Added);
        Assert.Equal(ResultStatus.WithinLimits, added.ComparisonStatus);
        Assert.False(OfFirst(added));
        var audit = await check.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(TestOrder) && a.EntityId == second.ToString() && a.Action == "Update")
            .Select(a => a.NewValue).ToListAsync();
        Assert.Contains(audit, v => v!.Contains("JudgedSettingsJson"));
    }

    // What was kept and recorded for the first result; a change of settings and a retest must leave it alone.
    private async Task<(string? Settings, string? Rows, string? Calculation, ResultStatus Status)> KeptAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
        var result = await ResultAsync(orderId);
        return (order.JudgedSettingsJson, order.JudgedLimitsJson, result.CalculationJson, result.ComparisonStatus);
    }

    private Task ChangeDefinitionAsync(int definitionId, Action<TestDefinition> change) =>
        ChangeAsync(async db => change(await db.TestDefinitions.SingleAsync(t => t.Id == definitionId)));

    // One Finished Product order with one specification row and one instrument.
    private async Task<(int DefinitionId, int SpecId, int EquipmentId, int OrderId, int SectionId)> SeedProductOrderAsync(
        string prefix, WorkflowType workflow, EquationType equation, EquipmentType instrument,
        Action<TestDefinition> configure, Action<Specification> limit)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var userId = fixture.SeededUserId;
        var sectionId = await SectionAndSignerAsync(tag);
        await using var db = fixture.CreateDbContext();
        var definition = new TestDefinition
        {
            Code = $"{prefix}_{tag}", DisplayName = $"{prefix} {tag}", SectionId = sectionId, WorkflowType = workflow,
            EquationType = equation, IsActive = true
        };
        configure(definition);
        var equipment = new Equipment { Name = $"{prefix} instrument {tag}", Code = $"{prefix}-{tag}", Type = instrument, SectionId = sectionId };
        var item = new Item { Name = $"Item {tag}", Code = $"IT-{tag}", Category = SampleCategory.FinishedProduct, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Routine {tag}" };
        db.AddRange(definition, equipment, item, cause);
        await db.SaveChangesAsync();
        var spec = new Specification { ItemId = item.Id, TestCode = definition.Code, ParameterName = $"{prefix} {tag}", DisplayOrder = 1 };
        limit(spec);
        db.Specifications.Add(spec);
        var sample = new Sample
        {
            ReferenceNumber = $"SMP-{tag}", ControlNumber = $"CTL-{tag}", Category = SampleCategory.FinishedProduct, ItemId = item.Id,
            CauseOfTestingId = cause.Id, ReceivedByUserId = userId, Status = SampleStatus.InTesting
        };
        var order = new TestOrder { TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
        sample.TestOrders.Add(order);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        return (definition.Id, spec.Id, equipment.Id, order.Id, sectionId);
    }

    [PostgresFact]
    public async Task Dissolution_retest_uses_the_first_stage_offsets()
    {
        var userId = fixture.SeededUserId;
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var seeded = await SeedProductOrderAsync("DIS", WorkflowType.Dissolution, EquationType.Dissolution, EquipmentType.DissolutionTester,
            d => (d.DissolutionS1Offset, d.DissolutionS2MinOffset, d.DissolutionS3MinOffset, d.DissolutionS3MaxBelowS2Min) = (5m, 15m, 25m, 2m),
            x => (x.LimitType, x.LowerLimit, x.LabelClaim, x.LabelClaimUnit, x.Unit, x.SpecLimit) = (LimitType.DissolutionQ, 80m, 18m, "mg", "%", "Q = 80 %"));
        int hplcId, columnId, methodId, analyteId;
        await using (var db = fixture.CreateDbContext())
        {
            var hplc = new Equipment { Name = $"HPLC {tag}", Code = $"HPD-{tag}", Type = EquipmentType.Hplc, SectionId = seeded.SectionId };
            var column = new ChromatographyColumn { SectionId = seeded.SectionId, Code = $"COLD-{tag}", Name = $"C18 {tag}", SerialNumber = $"SND-{tag}", IsActive = true };
            var diluent = new SolutionMaster
            {
                SectionId = seeded.SectionId, Name = $"Diluent D {tag}", Type = SolutionType.Diluent, ShelfLifeValue = 7,
                ShelfLifeUnit = ShelfLifeUnit.Days, StorageCondition = "RT", FinalVolumeMl = 1000m, Instructions = "Filter", IsActive = true
            };
            var standard = new MaterialMasterEntry
            {
                SectionId = seeded.SectionId, Code = $"STDD-{tag}", Name = $"Standard D {tag}", Category = MaterialMasterCategory.ReferenceStandard,
                BaseUnit = MaterialUnit.Gram, IsActive = true, CreatedByUserId = userId, LastModifiedByUserId = userId
            };
            db.AddRange(hplc, column, diluent, standard);
            await db.SaveChangesAsync();
            var method = new HplcMethod
            {
                SectionId = seeded.SectionId, Name = $"Dissolution {tag}", Abbreviation = $"D{tag}", ColumnDesignation = "L1",
                DiluentSolutionId = diluent.Id, CreatedByUserId = userId, LastModifiedByUserId = userId,
                Analytes = { new HplcMethodAnalyte { Name = Principal, DisplayOrder = 1, StandardEntryId = standard.Id, StandardDilution = 2500m } }
            };
            db.HplcMethods.Add(method);
            await db.SaveChangesAsync();
            (hplcId, columnId, methodId, analyteId) = (hplc.Id, column.Id, method.Id, method.Analytes[0].Id);
        }

        // Percent dissolved = area x 200 for this standard.
        async Task Record(int order, params decimal[] areas)
        {
            await using (var db = fixture.CreateDbContext())
                UnitTests.HplcDissolutionStandardTests.SeedRun(db, order, sectionId: seeded.SectionId, equipmentId: hplcId,
                    columnId: columnId, methodId: methodId, userId: userId, firstAnalyteId: analyteId, codeSuffix: $"-{tag}-{order}");
            await using var work = fixture.CreateDbContext();
            work.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(work).RecordDissolutionResultAsync(order,
                new DissolutionPayload(DateTime.UtcNow, seeded.EquipmentId, null, 900m, 1m, areas.ToList(), Password), userId, "127.0.0.1");
        }
        var passing = Enumerable.Repeat(0.43m, 6).ToArray();   // 86 %: at or above Q + 5

        await Record(seeded.OrderId, passing);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(seeded.OrderId)).ComparisonStatus);
        var first = await KeptAsync(seeded.OrderId);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => d.DissolutionS1Offset = 10m);   // stricter
        var retest = await RetestAsync(seeded.OrderId);
        await Record(retest, passing);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(retest)).ComparisonStatus);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => d.DissolutionS1Offset = 0m);   // wider
        var second = await RetestAsync(retest);
        await Record(second, 0.42m, 0.43m, 0.43m, 0.43m, 0.43m, 0.43m);   // one vessel at 84 %
        Assert.Equal(ResultStatus.NextStageRequired, (await ResultAsync(second)).ComparisonStatus);
        Assert.Equal(first, await KeptAsync(seeded.OrderId));
    }

    [PostgresFact]
    public async Task Weight_variation_retest_uses_the_first_bands()
    {
        var userId = fixture.SeededUserId;
        var seeded = await SeedProductOrderAsync("WV", WorkflowType.WeightVariation, EquationType.WeightVariation, EquipmentType.Balance,
            d => (d.WvUnitCount, d.WvTabletBand3Percent, d.WvTabletMaxOutside) = (20, 5m, 2),
            x => (x.LimitType, x.DosageForm, x.Unit, x.SpecLimit) = (LimitType.WeightVariation, DosageForm.Tablet, "mg", "USP <2091>"));

        async Task Record(int order, params decimal[] outside)
        {
            var units = outside.Concat(Enumerable.Repeat(400m, 20 - outside.Length))
                .Select(w => new WeightVariationUnitPayload(WeightMg: w)).ToList();
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).RecordWeightVariationResultAsync(order,
                new WeightVariationPayload(DateTime.UtcNow, seeded.EquipmentId, null, units, Password), userId, "127.0.0.1");
        }

        await Record(seeded.OrderId, 430m, 370m);   // two units 7.5 % from the mean: allowed
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(seeded.OrderId)).ComparisonStatus);
        var first = await KeptAsync(seeded.OrderId);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => (d.WvTabletBand3Percent, d.WvTabletMaxOutside) = (1m, 0));   // stricter
        var retest = await RetestAsync(seeded.OrderId);
        await Record(retest, 430m, 370m);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(retest)).ComparisonStatus);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => (d.WvTabletBand3Percent, d.WvTabletMaxOutside) = (20m, 10));   // wider
        var second = await RetestAsync(retest);
        await Record(second, 430m, 370m, 430m);
        Assert.Equal(ResultStatus.OutOfSpecification, (await ResultAsync(second)).ComparisonStatus);
        Assert.Equal(first, await KeptAsync(seeded.OrderId));
    }

    [PostgresFact]
    public async Task Measurement_retest_uses_the_first_evaluation_basis()
    {
        var userId = fixture.SeededUserId;
        var seeded = await SeedProductOrderAsync("PHM", WorkflowType.Measurement, EquationType.Measurement, EquipmentType.PhMeter,
            d => (d.ReplicateCount, d.EvaluationBasis) = (2, MeasurementEvaluationBasis.Mean),
            x => (x.LimitType, x.LowerLimit, x.UpperLimit, x.SpecLimit) = (LimitType.Range, 5m, 7m, "5 - 7"));

        async Task Record(int order, decimal one, decimal two)
        {
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).RecordMeasurementResultAsync(order,
                new MeasurementPayload(DateTime.UtcNow, seeded.EquipmentId, [new(seeded.SpecId, [one, two])], Password, null), userId, "127.0.0.1");
        }

        await Record(seeded.OrderId, 6.2m, 7.4m);   // mean 6.8 passes, the higher reading alone would not
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(seeded.OrderId)).ComparisonStatus);
        var first = await KeptAsync(seeded.OrderId);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => d.EvaluationBasis = MeasurementEvaluationBasis.EachValue);   // stricter
        var retest = await RetestAsync(seeded.OrderId);
        await Record(retest, 6.2m, 7.4m);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(retest)).ComparisonStatus);

        await ChangeDefinitionAsync(seeded.DefinitionId, d => d.EvaluationBasis = MeasurementEvaluationBasis.Min);   // wider here
        var second = await RetestAsync(retest);
        await Record(second, 6.5m, 8m);   // lowest 6.5 passes, the mean 7.25 does not
        Assert.Equal(ResultStatus.OutOfSpecification, (await ResultAsync(second)).ComparisonStatus);
        Assert.Equal(first, await KeptAsync(seeded.OrderId));
    }

    [PostgresFact]
    public async Task Titration_retest_uses_the_first_maximum_RSD()
    {
        TitrationScenario s;
        await using (var db = fixture.CreateDbContext())
            s = TitrationScenario.Seed(db, new() { ExistingUserId = fixture.SeededUserId, Tweak = t => t.TitrationMaxRsdPercent = 1m });

        async Task Record(int order, decimal secondVolume)
        {
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = s.UserId;
            await TestServiceFactory.TestWorkflow(db).RecordTitrationResultAsync(order,
                UnitTests.TitrationRecorderTests.Payload(s, v2: secondVolume), s.UserId, "127.0.0.1");
        }
        async Task<decimal?> ShownMaximum(int order)
        {
            await using var db = fixture.CreateDbContext();
            return (await new TitrationContextService(db, new UserSectionScopeService(db)).GetContextAsync(order, s.UserId)).MaxRsdPercent;
        }

        await Record(s.Order.Id, 22.5m);   // RSD about 0.3 %
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(s.Order.Id)).ComparisonStatus);
        var first = await KeptAsync(s.Order.Id);

        await ChangeDefinitionAsync(s.Test.Id, d => d.TitrationMaxRsdPercent = 0.1m);   // stricter
        var retest = await RetestAsync(s.Order.Id);
        Assert.Equal(1m, await ShownMaximum(retest));
        await Record(retest, 22.5m);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultAsync(retest)).ComparisonStatus);

        await ChangeDefinitionAsync(s.Test.Id, d => d.TitrationMaxRsdPercent = 50m);   // wider
        var second = await RetestAsync(retest);
        await Record(second, 22.1m);   // RSD about 1.6 %, mean still inside 98-102
        Assert.Equal(ResultStatus.RequiresReview, (await ResultAsync(second)).ComparisonStatus);
        Assert.Equal(first, await KeptAsync(s.Order.Id));
    }

    private sealed record Cleaning(int SectionId, int MethodId, int EquipmentId, int ColumnId, int StandardId, int OrderId);

    // An after-cleaning HPLC order on a cleaning-residue method with one analyte.
    private async Task<Cleaning> SeedCleaningAsync(string tag, decimal macoLimit, MacoUnit unit)
    {
        var userId = fixture.SeededUserId;
        var sectionId = await SectionAndSignerAsync(tag);
        await using var db = fixture.CreateDbContext();
        var diluent = new SolutionMaster
        {
            SectionId = sectionId, Name = $"Diluent {tag}", Type = SolutionType.Diluent, ShelfLifeValue = 7,
            ShelfLifeUnit = ShelfLifeUnit.Days, StorageCondition = "RT", FinalVolumeMl = 1000m, Instructions = "Filter", IsActive = true
        };
        var standard = new MaterialMasterEntry
        {
            SectionId = sectionId, Code = $"STD-{tag}", Name = $"Standard {tag}", Category = MaterialMasterCategory.ReferenceStandard,
            BaseUnit = MaterialUnit.Gram, IsActive = true, CreatedByUserId = userId, LastModifiedByUserId = userId
        };
        var equipment = new Equipment { Name = $"HPLC {tag}", Code = $"HP-{tag}", Type = EquipmentType.Hplc, SectionId = sectionId };
        var column = new ChromatographyColumn { SectionId = sectionId, Code = $"COL-{tag}", Name = $"C18 {tag}", SerialNumber = $"SN-{tag}", IsActive = true };
        db.AddRange(diluent, standard, equipment, column);
        await db.SaveChangesAsync();
        var method = new HplcMethod
        {
            SectionId = sectionId, Name = $"Cleaning {tag}", Abbreviation = $"AC{tag}", ResultMode = HplcResultMode.CleaningResidue,
            SampleSolutionVolumeMl = 10m, SwabAreaCm2 = 25m, DiluentSolutionId = diluent.Id, ColumnDesignation = "L1",
            CreatedByUserId = userId, LastModifiedByUserId = userId,
            Analytes = { new HplcMethodAnalyte { Name = Principal, DisplayOrder = 1, StandardEntryId = standard.Id, StandardConcentrationUgPerMl = 5m, MacoLimit = macoLimit, MacoUnit = unit } }
        };
        var definition = new TestDefinition
        {
            Code = $"HPAC_{tag}", DisplayName = $"HPLC swab {tag}", SectionId = sectionId, WorkflowType = WorkflowType.HplcMethodAssay,
            EquationType = EquationType.HplcMethodAssay, HplcMethod = method, IsActive = true
        };
        var cause = new CauseOfTesting { Name = $"Cleaning {tag}" };
        var sample = new Sample
        {
            ReferenceNumber = $"AC-{tag}", ControlNumber = $"C-{tag}", Category = SampleCategory.AfterCleaning, LabSectionId = sectionId,
            CauseOfTesting = cause, ReceivedByUserId = userId, Status = SampleStatus.InTesting,
            PreparationStatus = SamplePreparationStatus.Ready, CleaningTechniques = "HPLC"
        };
        var order = new TestOrder { TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
        sample.TestOrders.Add(order);
        db.AddRange(definition, sample);
        await db.SaveChangesAsync();
        return new Cleaning(sectionId, method.Id, equipment.Id, column.Id, standard.Id, order.Id);
    }

    private Func<int, decimal, Task<(HplcRunSample Sample, List<Specification> Specs, IReadOnlyList<string> NotInFirst)>> CleaningRecorder(
        string tag, int sectionId, int methodId, int equipmentId, int columnId)
    {
        var runs = 0;
        return (order, response) => SubmitRunAsync($"{tag}-{++runs}", sectionId, methodId, equipmentId, columnId, order,
            method => method.Analytes.Select(a => new HplcReplicateResponse { HplcMethodAnalyteId = a.Id, Response = response }), _ => []);
    }

    // One HPLC run of one sample, submitted for review. A run takes its snapshot of the method as it is
    // when the run starts.
    private async Task<(HplcRunSample Sample, List<Specification> Specs, IReadOnlyList<string> NotInFirst)> SubmitRunAsync(
        string run, int sectionId, int methodId, int equipmentId, int columnId, int order,
        Func<HplcMethod, IEnumerable<HplcReplicateResponse>> responses, Func<HplcMethod, IEnumerable<HplcReplicatePeak>> peaks)
    {
        var userId = fixture.SeededUserId;
        int runSampleId;
        await using (var db = fixture.CreateDbContext())
        {
            db.CurrentUserId = userId;
            var method = await db.HplcMethods.AsNoTracking().Include(m => m.Analytes).Include(m => m.Impurities)
                .SingleAsync(m => m.Id == methodId);
            var hplcRun = new HplcRun
            {
                SectionId = sectionId, Code = $"RUN-{run}", EquipmentId = equipmentId, ChromatographyColumnId = columnId,
                HplcMethodId = methodId, AnalystUserId = userId, StartedAt = DateTime.UtcNow, Status = HplcRunStatus.Open,
                MethodSnapshotJson = JsonSerializer.Serialize(HplcMethodResponse.From(method), SnapshotJson.Options),
                Sst = new HplcSstRecord
                {
                    Code = $"SST-{run}", Status = HplcSstStatus.Passed,
                    Analytes = method.Analytes.Select(a => new HplcSstAnalyte { HplcMethodAnalyteId = a.Id, MeanResponse = 2000m, Passed = true }).ToList()
                }
            };
            db.HplcRuns.Add(hplcRun);
            await db.SaveChangesAsync();
            var runSample = new HplcRunSample { HplcRunId = hplcRun.Id, TestOrderId = order, Status = HplcRunSampleStatus.Assigned, AssignedAt = DateTime.UtcNow, AssignedByUserId = userId };
            var replicate = new HplcSampleReplicate { ReplicateNo = 1, Responses = responses(method).ToList() };
            foreach (var peak in peaks(method)) replicate.Peaks.Add(peak);
            runSample.Replicates.Add(replicate);
            db.HplcRunSamples.Add(runSample);
            await db.SaveChangesAsync();
            db.HplcEvidences.Add(new HplcEvidence
            {
                HplcRunId = hplcRun.Id, HplcRunSampleId = runSample.Id, Context = HplcEvidenceContext.Sample, Kind = HplcEvidenceKind.SampleReport,
                FileName = "r.pdf", ContentType = "application/pdf", FilePath = $"evidences/{run}.pdf", UploadedByUserId = userId, UploadedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
            runSampleId = runSample.Id;
        }
        HplcSampleEntryContext shown;
        await using (var db = fixture.CreateDbContext())
            shown = await HplcSampleEntryContext.LoadAsync(db, runSampleId);
        await using (var db = fixture.CreateDbContext())
        {
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).SubmitHplcMethodAssayAsync(runSampleId, Password, "ok", userId, "127.0.0.1");
        }
        return (shown.RunSample, shown.Specs, shown.NotInFirstResult);
    }

    private async Task<Dictionary<string, ParameterResult>> ResultsAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        return await db.ParameterResults.AsNoTracking().Where(r => r.TestOrderId == orderId && r.IsActive).ToDictionaryAsync(r => r.ParameterName);
    }

    private static decimal? RecordedArea(ParameterResult result)
    {
        using var json = JsonDocument.Parse(result.CalculationJson!);
        return json.RootElement.GetProperty("swabAreaCm2").GetDecimal();
    }

    [PostgresFact]
    public async Task After_cleaning_residue_per_cm2_keeps_each_analyte_on_its_own_swabbed_area()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var seeded = await SeedCleaningAsync(tag, 1m, MacoUnit.UgPerCm2);
        var record = CleaningRecorder(tag, seeded.SectionId, seeded.MethodId, seeded.EquipmentId, seeded.ColumnId);

        await record(seeded.OrderId, 1200m);   // 30 µg/swab over 25 cm² = 1.20 µg/cm²
        var first = await ResultAsync(seeded.OrderId);
        Assert.Equal(("1.20 µg/cm²", ResultStatus.OutOfSpecification), (first.ReportedDisplay, first.ComparisonStatus));

        await ChangeAsync(async db =>   // a larger swabbed area, and an analyte the first result did not have
        {
            var method = await db.HplcMethods.Include(m => m.Analytes).SingleAsync(m => m.Id == seeded.MethodId);
            method.SwabAreaCm2 = 100m;
            method.Analytes.Add(new HplcMethodAnalyte { Name = Added, DisplayOrder = 2, StandardEntryId = seeded.StandardId, StandardConcentrationUgPerMl = 5m, MacoLimit = 1m, MacoUnit = MacoUnit.UgPerCm2 });
        });
        var retest = await RetestAsync(seeded.OrderId);
        await record(retest, 1200m);

        var results = await ResultsAsync(retest);
        var kept = results[Principal];
        Assert.Equal(("1.20 µg/cm²", ResultStatus.OutOfSpecification), (kept.ReportedDisplay, kept.ComparisonStatus));
        Assert.Equal(25m, RecordedArea(kept));
        var added = results[Added];
        Assert.Equal(("0.30 µg/cm²", ResultStatus.WithinLimits), (added.ReportedDisplay, added.ComparisonStatus));
        Assert.Equal(100m, RecordedArea(added));

        // The retest of the retest still reads the first result, not the area of the version the retest ran on.
        var second = await RetestAsync(retest);
        await record(second, 1200m);
        Assert.Equal("1.20 µg/cm²", (await ResultsAsync(second))[Principal].ReportedDisplay);
    }

    private sealed record Related_(string Tag, int SectionId, int FirstMethodId, int NewMethodId, int EquipmentId, int ColumnId, int OrderId, int ItemId);

    // A product order on a related-substances method, and a newer version of it with one more impurity.
    private async Task<Related_> SeedRelatedAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var userId = fixture.SeededUserId;
        var sectionId = await SectionAndSignerAsync(tag);
        await using (var db = fixture.CreateDbContext())
        {
            var diluent = new SolutionMaster
            {
                SectionId = sectionId, Name = $"Diluent R {tag}", Type = SolutionType.Diluent, ShelfLifeValue = 7,
                ShelfLifeUnit = ShelfLifeUnit.Days, StorageCondition = "RT", FinalVolumeMl = 1000m, Instructions = "Filter", IsActive = true
            };
            var standard = new MaterialMasterEntry
            {
                SectionId = sectionId, Code = $"STDR-{tag}", Name = $"Standard R {tag}", Category = MaterialMasterCategory.ReferenceStandard,
                BaseUnit = MaterialUnit.Gram, IsActive = true, CreatedByUserId = userId, LastModifiedByUserId = userId
            };
            var equipment = new Equipment { Name = $"HPLC R {tag}", Code = $"HPR-{tag}", Type = EquipmentType.Hplc, SectionId = sectionId };
            var column = new ChromatographyColumn { SectionId = sectionId, Code = $"COLR-{tag}", Name = $"C18 {tag}", SerialNumber = $"SNR-{tag}", IsActive = true };
            var item = new Item { Name = $"Item {tag}", Code = $"ITR-{tag}", Category = SampleCategory.RawMaterial, IsActive = true };
            db.AddRange(diluent, standard, equipment, column, item);
            await db.SaveChangesAsync();

            HplcMethod Method(string version, decimal disregard, params string[] impurities)
            {
                var method = new HplcMethod
                {
                    SectionId = sectionId, Name = $"Impurities {version} {tag}", Abbreviation = $"RS{version}{tag}",
                    ResultMode = HplcResultMode.RelatedSubstances, ReferenceSolutionPercent = 1m, DisregardLimitPercent = disregard,
                    DiluentSolutionId = diluent.Id, ColumnDesignation = "L1", CreatedByUserId = userId, LastModifiedByUserId = userId,
                    Analytes = { new HplcMethodAnalyte { Name = Principal, DisplayOrder = 1, StandardEntryId = standard.Id } }
                };
                foreach (var (impurity, index) in impurities.Select((x, n) => (x, n)))
                    method.Impurities.Add(new HplcMethodImpurity { Name = impurity, DisplayOrder = index + 1, CorrectionFactor = 1m });
                return method;
            }
            var firstMethod = Method("A", 0.05m, "Impurity A");
            var newMethod = Method("B", 0.2m, "Impurity A", "Impurity B");
            var definition = new TestDefinition
            {
                Code = $"HPRS_{tag}", DisplayName = $"Related {tag}", SectionId = sectionId, WorkflowType = WorkflowType.HplcMethodAssay,
                EquationType = EquationType.HplcMethodAssay, HplcMethod = firstMethod, IsActive = true
            };
            var cause = new CauseOfTesting { Name = $"Related {tag}" };
            db.AddRange(newMethod, definition, cause);
            await db.SaveChangesAsync();
            db.Specifications.AddRange(
                Row(item.Id, definition.Code, firstMethod, RelatedSubstanceRow.Named, 0.5m, "Impurity A"),
                Row(item.Id, definition.Code, firstMethod, RelatedSubstanceRow.Total, 1m));
            var sample = new Sample
            {
                ReferenceNumber = $"RS-{tag}", ControlNumber = $"CR-{tag}", Category = SampleCategory.RawMaterial, ItemId = item.Id,
                CauseOfTestingId = cause.Id, ReceivedByUserId = userId, Status = SampleStatus.InTesting
            };
            var order = new TestOrder { TestCode = definition.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            sample.TestOrders.Add(order);
            db.Samples.Add(sample);
            await db.SaveChangesAsync();
            return new Related_(tag, sectionId, firstMethod.Id, newMethod.Id, equipment.Id, column.Id, order.Id, item.Id);
        }

    }

    static Specification Row(int item, string code, HplcMethod method, RelatedSubstanceRow kind, decimal upper, string? impurity = null) => new()
    {
        ItemId = item, TestCode = code, ParameterName = $"{kind} {impurity}".Trim(), LimitType = LimitType.NotMoreThan, UpperLimit = upper,
        Unit = "%", ResultBasis = ResultBasis.PercentAsIs, RelatedSubstanceRow = kind, HplcMethodAnalyteId = method.Analytes[0].Id,
        HplcMethodImpurityId = impurity is null ? null : method.Impurities.Single(i => i.Name == impurity).Id
    };

    // Impurity A with the given area (none when the version has no such impurity), and an unspecified peak
    // at 0.08 %: over the first disregard limit, under the new one.
    private Task Related(Related_ seeded, string run, int order, int methodId, decimal? impurityArea) =>
        SubmitRunAsync($"{seeded.Tag}-{run}", seeded.SectionId, methodId, seeded.EquipmentId, seeded.ColumnId, order,
            m => [new HplcReplicateResponse { HplcMethodAnalyteId = m.Analytes[0].Id, Response = 1000m }],
            m =>
            {
                var peaks = new List<HplcReplicatePeak> { new() { RelativeRetention = 1.5m, Area = 80m } };
                if (impurityArea is { } area)
                    peaks.Add(new HplcReplicatePeak { HplcMethodImpurityId = m.Impurities.Single(i => i.Name == "Impurity A").Id, Area = area });
                return peaks;
            });

    [PostgresFact]
    public async Task Related_substances_retest_on_a_newer_method_version_is_judged_and_kept_with_the_first_limits()
    {
        var seeded = await SeedRelatedAsync();
        var (tag, _, firstMethodId, newMethodId, _, _, orderId, itemId) = seeded;
        Task Record(string run, int order, int methodId) => Related(seeded, run, order, methodId, 300m);

        await Record("R1", orderId, firstMethodId);
        var first = await ResultsAsync(orderId);
        Assert.Equal((0.38m, ResultStatus.WithinLimits), (first["Total"].ReportedValue, first["Total"].ComparisonStatus));

        // The newer version and the rows now in force: stricter limits on new ids, and one more impurity.
        await ChangeAsync(async db =>
        {
            var method = await db.HplcMethods.Include(m => m.Analytes).Include(m => m.Impurities).SingleAsync(m => m.Id == newMethodId);
            var rows = await db.Specifications.Where(x => x.ItemId == itemId).ToListAsync();
            var code = rows[0].TestCode;
            var impurityA = method.Impurities.Single(i => i.Name == "Impurity A").Id;
            foreach (var row in rows)
            {
                row.HplcMethodAnalyteId = method.Analytes[0].Id;
                var named = row.RelatedSubstanceRow == RelatedSubstanceRow.Named;
                row.HplcMethodImpurityId = named ? impurityA : null;
                row.UpperLimit = named ? 0.1m : 0.2m;
            }
            db.Specifications.Add(Row(itemId, code, method, RelatedSubstanceRow.Named, 0.5m, "Impurity B"));
        });
        var retest = await RetestAsync(orderId);
        await Record("R2", retest, newMethodId);

        var results = await ResultsAsync(retest);
        Assert.Equal((0.38m, ResultStatus.WithinLimits), (results["Total"].ReportedValue, results["Total"].ComparisonStatus));
        Assert.Equal(ResultStatus.WithinLimits, results["Named Impurity A"].ComparisonStatus);
        using (var json = JsonDocument.Parse(results["Total"].CalculationJson!))
            Assert.Equal(0.05m, json.RootElement.GetProperty("disregardLimitPercent").GetDecimal());

        await using var assertDb = fixture.CreateDbContext();
        var order2 = await assertDb.TestOrders.AsNoTracking().SingleAsync(o => o.Id == retest);
        var newer = await assertDb.HplcMethods.AsNoTracking().Include(m => m.Analytes).Include(m => m.Impurities).SingleAsync(m => m.Id == newMethodId);
        var kept = FirstResultLimits.Read(order2.JudgedLimitsJson)!;
        int Id(string name) => newer.Impurities.Single(i => i.Name == name).Id;
        Assert.All(kept, k => Assert.Equal(newer.Analytes[0].Id, k.HplcMethodAnalyteId));
        Assert.Equal(
            new (int?, decimal?)[] { (null, 1m), (Id("Impurity A"), 0.5m), (Id("Impurity B"), 0.5m) }.OrderBy(x => x.Item1),
            kept.Select(k => (k.HplcMethodImpurityId, k.UpperLimit)).OrderBy(x => x.HplcMethodImpurityId));
    }

    [PostgresFact]
    public async Task A_returned_result_keeps_nothing_and_its_correction_takes_the_settings_in_force()
    {
        var userId = fixture.SeededUserId;
        var seeded = await SeedProductOrderAsync("RET", WorkflowType.Measurement, EquationType.Measurement, EquipmentType.PhMeter,
            d => (d.ReplicateCount, d.EvaluationBasis) = (2, MeasurementEvaluationBasis.Mean),
            x => (x.LimitType, x.LowerLimit, x.UpperLimit, x.SpecLimit) = (LimitType.Range, 5m, 7m, "5 - 7"));
        var tag = Guid.NewGuid().ToString("N")[..8];
        int reviewerId;
        await using (var db = fixture.CreateDbContext())
        {
            var role = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.SectionHead).OrderBy(r => r.Id).FirstAsync();
            var section = await db.DocumentSections.AsNoTracking().SingleAsync(x => x.Id == seeded.SectionId);
            var reviewer = new User { Username = $"rev_{tag}", FullName = $"Reviewer {tag}", PasswordHash = "x", RoleId = role.Id, IsActive = true };
            db.Users.Add(reviewer);
            await db.SaveChangesAsync();
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = reviewer.Id, DepartmentId = section.DepartmentId, SectionId = section.Id });
            await db.SaveChangesAsync();
            reviewerId = reviewer.Id;
        }
        async Task Record()
        {
            await using var db = fixture.CreateDbContext();
            db.CurrentUserId = userId;
            await TestServiceFactory.TestWorkflow(db).RecordMeasurementResultAsync(seeded.OrderId,
                new MeasurementPayload(DateTime.UtcNow, seeded.EquipmentId, [new(seeded.SpecId, [6.2m, 7.4m])], Password, null), userId, "127.0.0.1");
        }

        await Record();
        Assert.NotNull((await KeptAsync(seeded.OrderId)).Settings);
        await using (var db = fixture.CreateDbContext())
        {
            db.CurrentUserId = reviewerId;
            await TestServiceFactory.SampleReview(db).ReturnToAnalystAsync(seeded.OrderId, reviewerId, "Check the readings");
        }
        await using (var assertDb = fixture.CreateDbContext())
        {
            var returned = await assertDb.TestOrders.AsNoTracking().SingleAsync(o => o.Id == seeded.OrderId);
            Assert.Null(returned.JudgedSettingsJson);
            Assert.Null(returned.JudgedLimitsJson);
            Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(TestOrder)
                && a.EntityId == seeded.OrderId.ToString() && a.PreviousValue!.Contains(nameof(TestOrder.JudgedSettingsJson))));
        }

        await ChangeDefinitionAsync(seeded.DefinitionId, d => d.EvaluationBasis = MeasurementEvaluationBasis.EachValue);
        await Record();
        Assert.Equal(ResultStatus.OutOfSpecification, (await ResultAsync(seeded.OrderId)).ComparisonStatus);
    }

    // A run of a method version that cannot record this retest: the entry shows why before anything is
    // typed, the server refuses at submit, and nothing is saved.
    private async Task AssertRetestRefusedAsync(Func<Task> submit, int orderId, string missing)
    {
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(submit);
        Assert.Equal(MessageCodes.HplcRetestFailedSubstanceMissing, refused.Code);
        Assert.Equal(missing, refused.Parameters!["names"]);

        int runSampleId;
        await using (var db = fixture.CreateDbContext())
            runSampleId = await db.HplcRunSamples.AsNoTracking().Where(x => x.TestOrderId == orderId).Select(x => x.Id).SingleAsync();
        await using (var db = fixture.CreateDbContext())
        {
            var shown = await HplcSampleEntryContext.LoadAsync(db, runSampleId);
            Assert.Equal([missing], shown.FailedNotInVersion);
            Assert.Contains(missing, shown.SubmitProblem());
        }
        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.TestAnalyses.AsNoTracking().AnyAsync(a => a.TestOrderId == orderId));
            Assert.False(await assertDb.ParameterResults.AsNoTracking().AnyAsync(r => r.TestOrderId == orderId));
            var order = await assertDb.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
            Assert.Null(order.JudgedSettingsJson);
            Assert.Equal(ApprovalStatus.InProgress, order.Status);
        }
        await ChangeAsync(async db =>   // taken off the run, so the next version can be tried
            (await db.HplcRunSamples.SingleAsync(x => x.Id == runSampleId)).Status = HplcRunSampleStatus.Removed);
    }

    // Another version of the cleaning method, with its own analyte ids.
    private async Task<int> CleaningVersionAsync(Cleaning seeded, string name, params string[] analytes)
    {
        await using var db = fixture.CreateDbContext();
        var source = await db.HplcMethods.AsNoTracking().SingleAsync(m => m.Id == seeded.MethodId);
        var method = new HplcMethod
        {
            SectionId = seeded.SectionId, Name = $"{source.Name} {name}", Abbreviation = $"{source.Abbreviation}{name}",
            ResultMode = HplcResultMode.CleaningResidue, SampleSolutionVolumeMl = 10m, DiluentSolutionId = source.DiluentSolutionId,
            ColumnDesignation = "L1", CreatedByUserId = fixture.SeededUserId, LastModifiedByUserId = fixture.SeededUserId
        };
        foreach (var (analyte, index) in analytes.Select((x, n) => (x, n)))
            method.Analytes.Add(new HplcMethodAnalyte
            {
                Name = analyte, DisplayOrder = index + 1, StandardEntryId = seeded.StandardId,
                StandardConcentrationUgPerMl = 5m, MacoLimit = 50m, MacoUnit = MacoUnit.UgPerSwab
            });
        db.HplcMethods.Add(method);
        await db.SaveChangesAsync();
        return method.Id;
    }

    [PostgresFact]
    public async Task After_cleaning_retest_needs_every_analyte_that_failed_and_not_the_ones_that_passed()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var seeded = await SeedCleaningAsync(tag, 50m, MacoUnit.UgPerSwab);
        await ChangeAsync(async db => db.Add(new HplcMethodAnalyte
        {
            HplcMethodId = seeded.MethodId, Name = Added, DisplayOrder = 2, StandardEntryId = seeded.StandardId,
            StandardConcentrationUgPerMl = 5m, MacoLimit = 500m, MacoUnit = MacoUnit.UgPerSwab
        }));
        await CleaningRecorder(tag, seeded.SectionId, seeded.MethodId, seeded.EquipmentId, seeded.ColumnId)(seeded.OrderId, 4400m);   // 110 µg/swab
        var first = await ResultsAsync(seeded.OrderId);
        Assert.Equal(ResultStatus.OutOfSpecification, first[Principal].ComparisonStatus);
        Assert.Equal(ResultStatus.WithinLimits, first[Added].ComparisonStatus);

        var withoutFailed = await CleaningVersionAsync(seeded, "F", Added);
        var withoutPassed = await CleaningVersionAsync(seeded, "P", Principal);
        var retest = await RetestAsync(seeded.OrderId);
        await AssertRetestRefusedAsync(() => CleaningRecorder($"{tag}F", seeded.SectionId, withoutFailed, seeded.EquipmentId, seeded.ColumnId)(retest, 1000m),
            retest, Principal);

        await CleaningRecorder($"{tag}P", seeded.SectionId, withoutPassed, seeded.EquipmentId, seeded.ColumnId)(retest, 1000m);
        Assert.Equal(ResultStatus.WithinLimits, (await ResultsAsync(retest))[Principal].ComparisonStatus);

        // The retest of the retest still looks at what failed first.
        var second = await RetestAsync(retest);
        await AssertRetestRefusedAsync(() => CleaningRecorder($"{tag}S", seeded.SectionId, withoutFailed, seeded.EquipmentId, seeded.ColumnId)(second, 1000m),
            second, Principal);
    }

    [PostgresFact]
    public async Task Item_retest_needs_the_impurity_that_failed()
    {
        var seeded = await SeedRelatedAsync();
        await Related(seeded, "R1", seeded.OrderId, seeded.FirstMethodId, 600m);   // 0.60 %, over 0.5 %
        Assert.Equal(ResultStatus.OutOfSpecification, (await ResultsAsync(seeded.OrderId))["Named Impurity A"].ComparisonStatus);

        int without;
        await using (var db = fixture.CreateDbContext())
        {
            var method = await db.HplcMethods.Include(m => m.Impurities).SingleAsync(m => m.Id == seeded.NewMethodId);
            db.RemoveRange(method.Impurities.Where(i => i.Name == "Impurity A"));
            await db.SaveChangesAsync();
            without = method.Id;
        }
        var retest = await RetestAsync(seeded.OrderId);
        await AssertRetestRefusedAsync(() => Related(seeded, "R2", retest, without, null), retest, "Impurity A");
    }
}
