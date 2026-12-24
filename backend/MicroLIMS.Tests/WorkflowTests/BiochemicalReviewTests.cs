using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

public class BiochemicalReviewTests
{
    private const int AnalystId = 4;
    private const int ReviewerId = 9;

    private static async Task<(int orderId, ITestWorkflowEngine engine, MicroLimsDbContext db)> AllConformingAsync()
    {
        var db = PathogenTestData.NewDb();
        var (order, media, incubator) = await PathogenTestData.SeedFiveStageOrderAsync(db);
        var engine = TestServiceFactory.TestWorkflow(db);
        var start = DateTime.UtcNow.AddHours(-30);
        var end = DateTime.UtcNow.AddHours(-6);

        await engine.SubmitBrothAsync(order.Id, "Broth Enrichment", media.BrothLotId, incubator.Id, start, end, null, AnalystId);
        await engine.SubmitBrothAsync(order.Id, "Selective Broth", media.SelectiveBrothLotId, media.SelectiveBrothIncubatorId, start, end, null, AnalystId);
        await engine.SubmitSelectivePlatingAsync(order.Id, "Selective Plating", media.SelectivePlatingLotId, incubator.Id,
            start, end, GrowthObservation.GrowthConforming, AnalystId);
        await engine.SubmitConfirmatorySetupAsync(order.Id, "Confirmatory Plating", new[]
        {
            new ConfirmatorySelectionInput(media.XldStepMediaId, media.XldLotId, incubator.Id),
            new ConfirmatorySelectionInput(media.TsiStepMediaId, media.TsiLotId, incubator.Id)
        }, start, end, AnalystId);
        await engine.SubmitConfirmatoryObservationsAsync(order.Id, "Confirmatory Plating", new[]
        {
            new ConfirmatoryObservationInput(media.XldMaterialId, GrowthObservation.GrowthConforming),
            new ConfirmatoryObservationInput(media.TsiMaterialId, GrowthObservation.GrowthConforming)
        }, AnalystId);
        return (order.Id, engine, db);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-011")]
    public async Task SubmitAsDetected_SetsDetectedAndFlagsTheMissingBiochemical()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;

        var result = await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);

        Assert.Equal(ResultStatus.Detected, result.WorkflowFinalResult);
        Assert.Contains("BiochemicalNotPerformed", result.Flags);

        var stored = await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating");
        Assert.True(stored.SkippedBiochemical);
    }

    [Fact]
    public async Task ProceedToBiochemical_UnlocksTheStepWithoutSettingAResult()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;

        var result = await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.ProceedToBiochemical, AnalystId);

        Assert.Null(result.WorkflowFinalResult);
        Assert.True(result.NextStepUnlocked);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-011")]
    public async Task AnalystDecision_BeforeAllConforming_IsRejected()
    {
        var db = PathogenTestData.NewDb();
        await using var _ = db;
        var (order, _, _) = await PathogenTestData.SeedFiveStageOrderAsync(db);
        var engine = TestServiceFactory.TestWorkflow(db);

        await Assert.ThrowsAsync<BusinessRuleException>(
            () => engine.RecordAnalystDecisionAsync(order.Id, AnalystDecision.SubmitAsDetected, AnalystId));
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-011")]
    public async Task SubmitBiochemical_SetsDetectedAndClearsTheSkippedFlag()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.ProceedToBiochemical, AnalystId);

        await PathogenTestData.SeedFinalIdentityAsync(db, orderId, AnalystId);
        var result = await engine.SubmitBiochemicalAsync(orderId, "Biochemical Test", "IMViC: + + - -", null, true, AnalystId, detectionReason: "Documented supporting evidence");

        Assert.Equal(ResultStatus.Detected, result.WorkflowFinalResult);
        Assert.Empty(result.Flags);

        var stored = await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Biochemical Test");
        Assert.False(stored.SkippedBiochemical);
        Assert.Equal("IMViC: + + - -", stored.BiochemicalResultText);
    }

    [Fact]
    public async Task SubmitBiochemical_WithBlankText_UsesIdentitySummary()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.ProceedToBiochemical, AnalystId);

        await PathogenTestData.SeedFinalIdentityAsync(db, orderId, AnalystId);
        await engine.SubmitBiochemicalAsync(orderId, "Biochemical Test", "   ", null, false, AnalystId);
        var result = await db.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.StepType == StepType.BiochemicalTest);
        Assert.Equal("Not identified", result.BiochemicalResultText);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task ReviewerApprove_ClearsRequiresBiochemical()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);
        var resultId = (await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating")).Id;

        await engine.RecordBiochemicalReviewDecisionAsync(resultId, approve: true, "Evidence sufficient.", ReviewerId);

        var stored = await db.WorkflowStepResults.SingleAsync(r => r.Id == resultId);
        var order = await db.TestOrders.SingleAsync(t => t.Id == orderId);
        Assert.False(stored.RequiresBiochemical);
        Assert.Null(stored.ReturnedAtUtc);
        var ev = Assert.Single(await db.ReviewWorkflowEvents.AsNoTracking()
            .Where(e => e.EntityType == MicroLIMS.Application.Services.ReviewEntityTypes.Sample && e.EntityId == order.SampleId && e.EventType == ReviewWorkflowEventType.ReviewCompleted)
            .ToListAsync());
        Assert.Equal(order.SectionId, ev.SectionId);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task ReviewerReturn_SetsTheReturnFieldsAndNotifiesTheAnalyst()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);
        var resultId = (await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating")).Id;

        // A fresh engine sharing the same db verifies the analyst notification
        // persisted for the bell — PathogenTestData.SeedFiveStageOrderAsync sets
        // AssignedAnalystId = AnalystId specifically for this.
        var notifyingEngine = TestServiceFactory.TestWorkflow(db);
        await notifyingEngine.RecordBiochemicalReviewDecisionAsync(resultId, approve: false, "Required per SOP-MB-007.", ReviewerId);

        var stored = await db.WorkflowStepResults.SingleAsync(r => r.Id == resultId);
        Assert.True(stored.RequiresBiochemical);
        Assert.Equal("Required per SOP-MB-007.", stored.ReturnReason);
        Assert.Equal(ReviewerId, stored.ReturnedByUserId);
        Assert.NotNull(stored.ReturnedAtUtc);

        var order = await db.TestOrders.Include(t => t.Sample).SingleAsync(t => t.Id == orderId);
        var expectedMessage = $"Test {order.TestCode} for sample {order.Sample!.ReferenceNumber} was returned for biochemical confirmation: Required per SOP-MB-007.";

        // Persisted so it survives in the analyst's notification bell.
        var logged = Assert.Single(await db.NotificationLogs.Where(n => n.Type == "TestReturnedForBiochemical").ToListAsync());
        Assert.Equal(AnalystId, logged.UserId);
        Assert.Equal(expectedMessage, logged.Message);
        Assert.Equal("warning", logged.Severity);
        Assert.False(logged.IsRead);
        Assert.Equal(order.SampleId, logged.SampleId);
        Assert.Equal(orderId, logged.TestOrderId);

        var ev = Assert.Single(await db.ReviewWorkflowEvents.AsNoTracking()
            .Where(e => e.EntityType == MicroLIMS.Application.Services.ReviewEntityTypes.Sample && e.EntityId == order.SampleId && e.EventType == ReviewWorkflowEventType.ReviewCompleted)
            .ToListAsync());
        Assert.Equal(order.SectionId, ev.SectionId);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task ReviewerReturn_WithoutAReason_IsRejected()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);
        var resultId = (await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating")).Id;

        await Assert.ThrowsAsync<BusinessRuleException>(
            () => engine.RecordBiochemicalReviewDecisionAsync(resultId, approve: false, "  ", ReviewerId));
    }

    // The send-back accepted ANY WorkflowStepResult id. Returning a
    // selective plating row on a NotDetected order moved it back to
    // Incubating, and SubmitBiochemicalAsync then refused it - no path
    // could advance the order again, stranding it permanently.
    [Fact]
    public async Task ReviewerReturn_OnASelectivePlatingResult_IsRejectedAndLeavesTheOrderFinalized()
    {
        await using var db = PathogenTestData.NewDb();
        var (order, media, incubator) = await PathogenTestData.SeedFiveStageOrderAsync(db);
        var engine = TestServiceFactory.TestWorkflow(db);
        var start = DateTime.UtcNow.AddHours(-30);
        var end = DateTime.UtcNow.AddHours(-6);

        await engine.SubmitBrothAsync(order.Id, "Broth Enrichment", media.BrothLotId, incubator.Id, start, end, null, AnalystId);
        await engine.SubmitBrothAsync(order.Id, "Selective Broth", media.SelectiveBrothLotId, media.SelectiveBrothIncubatorId, start, end, null, AnalystId);
        await engine.SubmitSelectivePlatingAsync(order.Id, "Selective Plating", media.SelectivePlatingLotId, incubator.Id,
            start, end, GrowthObservation.NoGrowth, AnalystId);

        var platingResult = await db.WorkflowStepResults.SingleAsync(r => r.StepType == StepType.SelectivePlating);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(
            () => engine.RecordBiochemicalReviewDecisionAsync(platingResult.Id, approve: false, "Do it properly.", ReviewerId));
        Assert.Contains("SelectivePlating", ex.Message);

        var reloaded = await db.TestOrders.SingleAsync(t => t.Id == order.Id);
        Assert.Equal(WorkflowStep.Ready, reloaded.CurrentStep);
    }

    // Only a result submitted as Detected WITHOUT biochemical
    // confirmation is a decidable subject here.
    [Fact]
    public async Task ReviewerReturn_OnAConfirmatoryResultThatWasBiochemicallyConfirmed_IsRejected()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.ProceedToBiochemical, AnalystId);
        await PathogenTestData.SeedFinalIdentityAsync(db, orderId, AnalystId);
        await engine.SubmitBiochemicalAsync(orderId, "Biochemical Test", "IMViC: + + - -", null, true, AnalystId, detectionReason: "Documented supporting evidence");

        var confirmatory = await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating");
        Assert.False(confirmatory.SkippedBiochemical);

        await Assert.ThrowsAsync<BusinessRuleException>(
            () => engine.RecordBiochemicalReviewDecisionAsync(confirmatory.Id, approve: false, "Not convinced.", ReviewerId));

        var reloaded = await db.TestOrders.SingleAsync(t => t.Id == orderId);
        Assert.Equal(WorkflowStep.Ready, reloaded.CurrentStep);
    }

    // After a legitimate send-back the analyst can still finish the job -
    // proves the guards above did not close the real path.
    [Fact]
    public async Task ReviewerReturn_ThenBiochemicalSubmission_CompletesTheOrder()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);
        var resultId = (await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating")).Id;

        await engine.RecordBiochemicalReviewDecisionAsync(resultId, approve: false, "Required per SOP-MB-007.", ReviewerId);
        await PathogenTestData.SeedFinalIdentityAsync(db, orderId, AnalystId);
        var final = await engine.SubmitBiochemicalAsync(orderId, "Biochemical Test", "IMViC: + + - -", null, true, AnalystId, detectionReason: "Documented supporting evidence");

        Assert.Equal(ResultStatus.Detected, final.WorkflowFinalResult);
        var reloaded = await db.TestOrders.SingleAsync(t => t.Id == orderId);
        Assert.Equal(WorkflowStep.Ready, reloaded.CurrentStep);
    }

    [Fact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task ReviewerCannotDecideOnTheirOwnResult()
    {
        var (orderId, engine, db) = await AllConformingAsync();
        await using var _ = db;
        await engine.RecordAnalystDecisionAsync(orderId, AnalystDecision.SubmitAsDetected, AnalystId);
        var resultId = (await db.WorkflowStepResults.SingleAsync(r => r.StepName == "Confirmatory Plating")).Id;

        var ex = await Assert.ThrowsAsync<WorkflowStepException>(
            () => engine.RecordBiochemicalReviewDecisionAsync(resultId, approve: true, "Fine.", AnalystId));

        Assert.Equal(WorkflowErrorCodes.SegregationOfDutiesViolation, ex.ErrorCode);
    }
}
