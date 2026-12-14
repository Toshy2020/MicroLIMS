using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class QualitativeResultPostgresIntegrationTests
{
    private readonly PostgresTestFixture _fixture;

    public QualitativeResultPostgresIntegrationTests(PostgresTestFixture fixture)
    {
        _fixture = fixture;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHY-005")]
    public async Task RecordQualitativeResult_PostgresEndToEnd_CreatesSignedAnalysisAndResults()
    {
        var uid = Guid.NewGuid().ToString("N")[..6];
        await using var db = _fixture.CreateDbContext();

        var section = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == "FP")
            ?? await db.DocumentSections.FirstAsync(s => s.Code == "MICRO");

        var user = await db.Users.FirstAsync(u => u.Id == _fixture.SeededUserId);
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword("IntegrationPassword123!");
        user.IsActive = true;

        var testDef = new TestDefinition
        {
            Code = $"QUAL_TEST_{uid}",
            DisplayName = $"Appearance Test {uid}",
            SectionId = section.Id,
            WorkflowType = WorkflowType.Qualitative,
            EquationType = EquationType.Qualitative,
            IsActive = true
        };
        db.TestDefinitions.Add(testDef);
        await db.SaveChangesAsync();

        var item = new Item
        {
            Name = $"Liquid Formulation {uid}",
            Code = $"ITEM-Q-{uid}",
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        db.Items.Add(item);
        await db.SaveChangesAsync();

        var spec = new Specification
        {
            ItemId = item.Id,
            TestCode = testDef.Code,
            ParameterName = "Appearance",
            LimitType = LimitType.Qualitative,
            SpecLimit = "Clear colourless liquid",
            DisplayOrder = 1
        };
        db.Specifications.Add(spec);

        var cause = await db.CausesOfTesting.FirstOrDefaultAsync()
            ?? db.CausesOfTesting.Add(new CauseOfTesting { Name = "Routine Testing", IsActive = true }).Entity;

        var sample = new Sample
        {
            ReferenceNumber = $"SMP-Q-{uid}",
            Category = SampleCategory.FinishedProduct,
            ItemId = item.Id,
            ReceivedAt = DateTime.UtcNow,
            CauseOfTesting = cause,
            ReceivedByUserId = _fixture.SeededUserId,
            Status = SampleStatus.InTesting
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        var order = new TestOrder
        {
            SampleId = sample.Id,
            TestCode = testDef.Code,
            SectionId = section.Id,
            CurrentStep = WorkflowStep.Running,
            Status = ApprovalStatus.InProgress
        };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();

        var engine = TestServiceFactory.TestWorkflow(db);

        var payload = new QualitativePayload(
            AnalysedAt: DateTime.UtcNow,
            EquipmentId: null,
            Parameters: new List<QualitativeParameterInput>
            {
                new(spec.Id, Conforms: true, Observation: "Clear colourless liquid, odourless")
            },
            Password: "IntegrationPassword123!",
            Comment: "Postgres e2e Qualitative");

        var result = await engine.RecordQualitativeResultAsync(order.Id, payload, _fixture.SeededUserId, "127.0.0.1");

        Assert.Equal(ResultStatus.WithinLimits, result.Status);
        Assert.Contains("Complies", result.OutcomeSummary);

        // Verify persistence in Postgres
        await using var verifyDb = _fixture.CreateDbContext();
        var savedAnalysis = await verifyDb.TestAnalyses
            .Include(e => e.Signature)
            .Include(e => e.ParameterResults)
                .ThenInclude(pr => pr.Readings)
            .FirstOrDefaultAsync(e => e.TestOrderId == order.Id);

        Assert.NotNull(savedAnalysis);
        Assert.Equal(WorkflowType.Qualitative, savedAnalysis.AnalysisType);
        Assert.Null(savedAnalysis.EquipmentId);
        Assert.True(savedAnalysis.IsActive);
        Assert.Null(savedAnalysis.ConditionsJson);

        Assert.NotNull(savedAnalysis.Signature);
        Assert.Equal(SignatureMeaning.ResultRecorded, savedAnalysis.Signature.MeaningOfSignature);
        Assert.Equal("TestOrder", savedAnalysis.Signature.EntityType);
        Assert.Equal(order.Id, savedAnalysis.Signature.EntityId);

        Assert.Single(savedAnalysis.ParameterResults);
        var savedParam = savedAnalysis.ParameterResults[0];
        Assert.Equal(spec.Id, savedParam.SpecificationId);
        Assert.Null(savedParam.ReportedValue);
        Assert.Equal("Complies", savedParam.ReportedDisplay);
        Assert.Equal(ResultStatus.WithinLimits, savedParam.ComparisonStatus);
        Assert.Equal("Clear colourless liquid", savedParam.SpecLimit);
        Assert.True(savedParam.IsActive);
        Assert.NotNull(savedParam.CalculationJson);

        using var calc = JsonDocument.Parse(savedParam.CalculationJson!);
        Assert.True(calc.RootElement.GetProperty("conforms").GetBoolean());
        Assert.Equal("Clear colourless liquid", calc.RootElement.GetProperty("expected").GetString());

        Assert.Single(savedParam.Readings);
        var reading = savedParam.Readings[0];
        Assert.Equal(ReadingKind.Replicate, reading.Kind);
        Assert.Equal(1, reading.Index);
        Assert.Equal("Clear colourless liquid, odourless", reading.Text);
        Assert.True(reading.Passed);

        // Verify generic Result row
        var genericResult = await verifyDb.Results.FirstOrDefaultAsync(r => r.TestOrderId == order.Id);
        Assert.NotNull(genericResult);
        Assert.Contains("Appearance=Complies", genericResult.RawValue);
        Assert.Contains("Complies (WithinLimits)", genericResult.InterpretedValue);
        Assert.Equal(ResultType.Interpretive, genericResult.Type);

        // Verify TestOrder status
        var verifiedOrder = await verifyDb.TestOrders.FindAsync(order.Id);
        Assert.NotNull(verifiedOrder);
        Assert.Equal(ApprovalStatus.ResultEntered, verifiedOrder.Status);

        // Verify projected ResultRecord
        var projected = await verifyDb.ResultRecords.FirstOrDefaultAsync(r => r.TestOrderId == order.Id && r.SourceTable == "ParameterResult" && r.SourceId == savedParam.Id);
        Assert.NotNull(projected);
        Assert.Equal("Complies", projected.ReportedValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHY-005")]
    public async Task RecordQualitativeResult_PerContainer_PostgresEndToEnd_PersistsReadingsAndFinalizesOrder()
    {
        var uid = Guid.NewGuid().ToString("N")[..6];
        await using var db = _fixture.CreateDbContext();

        var section = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == "FP")
            ?? await db.DocumentSections.FirstAsync(s => s.Code == "MICRO");

        var user = await db.Users.FirstAsync(u => u.Id == _fixture.SeededUserId);
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword("IntegrationPassword123!");
        user.IsActive = true;

        var testDef = new TestDefinition
        {
            Code = $"QUAL_PC_{uid}",
            DisplayName = $"Description Test {uid}",
            SectionId = section.Id,
            WorkflowType = WorkflowType.Qualitative,
            EquationType = EquationType.Qualitative,
            PerContainer = true,
            IsActive = true
        };
        db.TestDefinitions.Add(testDef);

        var item = new Item
        {
            Name = $"Raw Material {uid}",
            Code = $"ITEM-PC-{uid}",
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        db.Items.Add(item);
        await db.SaveChangesAsync();

        var spec = new Specification
        {
            ItemId = item.Id,
            TestCode = testDef.Code,
            ParameterName = "Description",
            LimitType = LimitType.Qualitative,
            SpecLimit = "White crystalline powder",
            DisplayOrder = 1
        };
        db.Specifications.Add(spec);

        var cause = await db.CausesOfTesting.FirstOrDefaultAsync()
            ?? db.CausesOfTesting.Add(new CauseOfTesting { Name = "Routine Testing", IsActive = true }).Entity;

        var sample = new Sample
        {
            ReferenceNumber = $"SMP-PC-{uid}",
            Category = SampleCategory.FinishedProduct,
            ItemId = item.Id,
            ReceivedAt = DateTime.UtcNow,
            CauseOfTesting = cause,
            ReceivedByUserId = _fixture.SeededUserId,
            Status = SampleStatus.InTesting
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        var order = new TestOrder
        {
            SampleId = sample.Id,
            TestCode = testDef.Code,
            SectionId = section.Id,
            CurrentStep = WorkflowStep.Running,
            Status = ApprovalStatus.InProgress
        };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();

        var engine = TestServiceFactory.TestWorkflow(db);
        var payload = new QualitativePayload(
            AnalysedAt: DateTime.UtcNow,
            EquipmentId: null,
            Parameters: new List<QualitativeParameterInput>
            {
                new(spec.Id, Conforms: true, Observation: null, Containers: new List<QualitativeContainerInput>
                {
                    new(1, true, "White powder"),
                    new(2, false, "Lumps"),
                    new(3, true, "White powder")
                })
            },
            Password: "IntegrationPassword123!",
            ContainerCount: 3);

        var result = await engine.RecordQualitativeResultAsync(order.Id, payload, _fixture.SeededUserId, "127.0.0.1");
        Assert.Equal(ResultStatus.OutOfSpecification, result.Status);

        await using var verifyDb = _fixture.CreateDbContext();
        var saved = await verifyDb.TestAnalyses
            .Include(e => e.Signature)
            .Include(e => e.ParameterResults).ThenInclude(pr => pr.Readings)
            .SingleAsync(e => e.TestOrderId == order.Id);

        Assert.NotNull(saved.Signature);
        var param = Assert.Single(saved.ParameterResults);
        Assert.Equal("Container 2 of 3 does not comply", param.ReportedDisplay);
        Assert.Equal(ResultStatus.OutOfSpecification, param.ComparisonStatus);
        Assert.Equal(3, param.Readings.Count);
        Assert.Equal(new[] { 1, 2, 3 }, param.Readings.Select(r => r.Index).OrderBy(i => i).ToArray());
        Assert.Equal(new bool?[] { true, false, true }, param.Readings.OrderBy(r => r.Index).Select(r => r.Passed).ToArray());
        Assert.Equal("Lumps", param.Readings.Single(r => r.Index == 2).Text);

        using var calc = JsonDocument.Parse(param.CalculationJson!);
        Assert.Equal(3, calc.RootElement.GetProperty("containerCount").GetInt32());
        Assert.Equal(new[] { 2 }, calc.RootElement.GetProperty("failedContainers").EnumerateArray().Select(e => e.GetInt32()).ToArray());

        var verifiedOrder = await verifyDb.TestOrders.FindAsync(order.Id);
        Assert.Equal(ApprovalStatus.ResultEntered, verifiedOrder!.Status);
    }


    [PostgresFact]
    public async Task RecordQualitativeResult_PerContainer_ManyFailures_FitsDisplayColumn()
    {
        var uid = Guid.NewGuid().ToString("N")[..6];
        await using var db = _fixture.CreateDbContext();

        var section = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == "FP")
            ?? await db.DocumentSections.FirstAsync(s => s.Code == "MICRO");

        var user = await db.Users.FirstAsync(u => u.Id == _fixture.SeededUserId);
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword("IntegrationPassword123!");
        user.IsActive = true;

        var testDef = new TestDefinition
        {
            Code = $"QUAL_PCM_{uid}",
            DisplayName = $"Description Test {uid}",
            SectionId = section.Id,
            WorkflowType = WorkflowType.Qualitative,
            EquationType = EquationType.Qualitative,
            PerContainer = true,
            IsActive = true
        };
        db.TestDefinitions.Add(testDef);

        var item = new Item
        {
            Name = $"Raw Material {uid}",
            Code = $"ITEM-PCM-{uid}",
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        db.Items.Add(item);
        await db.SaveChangesAsync();

        var spec = new Specification
        {
            ItemId = item.Id,
            TestCode = testDef.Code,
            ParameterName = "Description",
            LimitType = LimitType.Qualitative,
            SpecLimit = "White crystalline powder",
            DisplayOrder = 1
        };
        db.Specifications.Add(spec);

        var cause = await db.CausesOfTesting.FirstOrDefaultAsync()
            ?? db.CausesOfTesting.Add(new CauseOfTesting { Name = "Routine Testing", IsActive = true }).Entity;

        var sample = new Sample
        {
            ReferenceNumber = $"SMP-PCM-{uid}",
            Category = SampleCategory.FinishedProduct,
            ItemId = item.Id,
            ReceivedAt = DateTime.UtcNow,
            CauseOfTesting = cause,
            ReceivedByUserId = _fixture.SeededUserId,
            Status = SampleStatus.InTesting
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        var order = new TestOrder
        {
            SampleId = sample.Id,
            TestCode = testDef.Code,
            SectionId = section.Id,
            CurrentStep = WorkflowStep.Running,
            Status = ApprovalStatus.InProgress
        };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();

        var engine = TestServiceFactory.TestWorkflow(db);
        // 30 failing of 200: the listed wording would exceed varchar(100) and fail on Postgres.
        var containers = Enumerable.Range(1, 200)
            .Select(i => new QualitativeContainerInput(i, i > 30, i <= 30 ? "Lumps" : null)).ToList();
        var payload = new QualitativePayload(
            AnalysedAt: DateTime.UtcNow,
            EquipmentId: null,
            Parameters: new List<QualitativeParameterInput> { new(spec.Id, Conforms: true, Observation: null, Containers: containers) },
            Password: "IntegrationPassword123!",
            ContainerCount: 200);

        var result = await engine.RecordQualitativeResultAsync(order.Id, payload, _fixture.SeededUserId, "127.0.0.1");
        Assert.Equal(ResultStatus.OutOfSpecification, result.Status);

        await using var verifyDb = _fixture.CreateDbContext();
        var param = await verifyDb.ParameterResults.Include(p => p.Readings).SingleAsync(p => p.TestOrderId == order.Id);
        Assert.Equal("30 of 200 containers do not comply", param.ReportedDisplay);
        Assert.Equal(200, param.Readings.Count);
    }
}
