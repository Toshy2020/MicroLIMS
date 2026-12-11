using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

// Sample-level review/approval: the whole Sample moves through
// UnderReview -> UnderApproval -> Approved/Rejected as one unit, driven
// by TestWorkflowEngine.RecordResultAsync auto-submitting once every
// TestOrder on it is Ready. Seeding mirrors CountTestWorkflowTests'
// single-step TAMC template.
public class SampleReviewApprovalTests
{
    private const string Password = "Correct-Horse-1!";

    private static MicroLimsDbContext NewDb()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new MicroLimsDbContext(options);
    }

    private static async Task<User> SeedUser(MicroLimsDbContext db, int id, RoleType roleType = RoleType.Reviewer)
    {
        var role = new Role { Type = roleType, Name = roleType.ToString() };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var user = new User { Id = id, FullName = $"User {id}", Username = $"user{id}", RoleId = role.Id, PasswordHash = TestPasswords.Hash(Password) };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        TestServiceFactory.AssignUserToMicroSection(db, user.Id);
        return user;
    }

    private static SampleReviewService NewReviewService(MicroLimsDbContext db) => TestServiceFactory.SampleReview(db);

    private static SampleApprovalService NewApprovalService(MicroLimsDbContext db) => TestServiceFactory.SampleApproval(db);

    // One Sample with a single TAMC (CountTest, single-step) TestOrder -
    // recording its result completes the Sample's only test.
    private static async Task<(Sample sample, TestOrder order, Media media)> SeedSingleTestSampleAsync(MicroLimsDbContext db)
    {
        var testDefinition = new TestDefinition { Code = "TAMC", DisplayName = "Total Aerobic Microbial Count", WorkflowType = WorkflowType.CountTest };
        db.TestDefinitions.Add(testDefinition);
        await db.SaveChangesAsync();

        var step = new TestWorkflowStep
        {
            TestDefinitionId = testDefinition.Id, StepOrder = 1, StepName = "CountIncubation", 
            IncubationMinHours = 72, IncubationMaxHours = 120, TemperatureMin = 30, TemperatureMax = 35,
            IsFinalStep = true
        };
        db.TestWorkflowSteps.Add(step);

        var material = new Material
        {
            SectionId = TestServiceFactory.EnsureMicroSection(db).Id,
            MaterialType = MaterialType.DehydratedMedia, MaterialName = "TSA Powder", ManufacturerName = "Himedia",
            BatchNumber = "LOT-001", ReceivingDate = DateTime.UtcNow.AddDays(-10), Code = "TSA",
            Location = "Micro Lab", QuantityReceived = 500, QuantityRemaining = 500, Unit = MaterialUnit.Gram
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();
        db.TestWorkflowStepMedias.Add(new TestWorkflowStepMedia { TestWorkflowStepId = step.Id, MediaProductId = MediaProductTestData.ProductIdFor(db, material.Id), TempMin = 30, TempMax = 35, IncubationMinHours = 72, IncubationMaxHours = 120 });

        var media = new Media { MaterialId = material.Id, LotNumber = "TSA/1/26", IsReleasedForUse = true, Status = MediaStatus.Active, ExpiryDate = DateTime.UtcNow.AddDays(30) };
        db.Media.Add(media);
        // First Equipment row added to this fresh in-memory DB, so it gets
        // Id 1 - matching the hardcoded incubatorEquipmentId: 1 the tests
        // below pass to SelectMediaAsync, which now enforces incubator
        // eligibility (temperature must fall within the step medium's range).
        db.Equipment.Add(new Equipment { Name = "Incubator", Code = "INC-1", Type = EquipmentType.Incubator, SetPointTemperature = 32 });

        var point = new WaterSamplingPoint { Code = "WP-01", Location = "Utility Room", AssignedTestCodes = new() { "TAMC" } };
        db.WaterSamplingPoints.Add(point);
        await db.SaveChangesAsync();

        db.SamplingConfigurations.Add(new SamplingConfiguration { WaterSamplingPointId = point.Id, TestCode = "TAMC", AlertLimit = "10", ActionLimit = "50", SpecLimit = "100" });

        var sample = new Sample { Category = SampleCategory.Water, WaterSamplingPointId = point.Id, ControlNumber = "CTRL-1", Status = SampleStatus.InTesting };
        var order = new TestOrder { SectionId = TestServiceFactory.EnsureMicroSection(db).Id, TestCode = "TAMC", Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting };
        sample.TestOrders.Add(order);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        return (sample, order, media);
    }

    // Drives the seeded TestOrder to Ready, entered by analystId - the
    // point where AutoSubmitForReviewIfReadyAsync fires.
    private static async Task CompleteTestAsync(MicroLimsDbContext db, TestOrder order, Media media, int analystId)
    {
        var engine = TestServiceFactory.TestWorkflow(db);
        await engine.SelectMediaAsync(order.Id, "CountIncubation", media.Id, incubatorEquipmentId: 1, userId: analystId);
        await engine.RecordResultAsync(order.Id, "CountIncubation", new CountTestPayload(new List<decimal> { 10 }, 1), userId: analystId);
    }

    [Fact]
    public async Task RecordResultAsync_LastTestReady_AutoSubmitsSampleForReview()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);

        await CompleteTestAsync(db, order, media, analystId: 1);

        var reloaded = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.UnderReview, reloaded.Status);

        var events = await db.ReviewWorkflowEvents
            .Where(e => e.EntityType == ReviewEntityTypes.Sample && e.EntityId == sample.Id)
            .ToListAsync();
        Assert.Single(events);
        Assert.Equal(ReviewWorkflowEventType.SubmittedForReview, events[0].EventType);
    }

    [Fact]
    public async Task CompleteReviewAsync_ReviewerTestedTheSample_Throws()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1);
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 1, Password, null, null));
        Assert.Contains("cannot review a sample you tested", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_ApproverWasTheReviewer_Throws()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 2, Password, ApprovalDecision.Approve, null, null));
        Assert.Contains("cannot approve a sample you reviewed", ex.Message);
    }

    // Sample approval runs the shared segregation-of-duties guard, so any
    // hand in the test - not just the assigned analyst or a result entry -
    // bars the section head from approving it.
    private static async Task AssertSectionHeadCannotApproveAfterAsync(Action<MicroLimsDbContext, Sample, TestOrder> involveSectionHead)
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await NewReviewService(db).CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        involveSectionHead(db, sample, order);
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            NewApprovalService(db).DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null));
        Assert.Equal("You cannot approve a sample you tested.", ex.Message);
    }

    [Fact]
    public Task DecideAsync_ApproverPreparedTheSample_Throws() =>
        AssertSectionHeadCannotApproveAfterAsync((db, sample, _) => db.SamplePreparations.Add(new SamplePreparation
        {
            SampleId = sample.Id, Amount = 10m, Technique = "PourPlate", PreparedByUserId = 3, Neutralizer = "Tween", Diluent = "Buffer"
        }));

    [Fact]
    public Task DecideAsync_ApproverSubmittedAStepResult_Throws() =>
        AssertSectionHeadCannotApproveAfterAsync((db, _, order) => db.WorkflowStepResults.Add(new WorkflowStepResult
        {
            TestOrderId = order.Id, StepName = "Selective Plating", SubmittedByUserId = 3
        }));

    [Fact]
    public Task DecideAsync_ApproverOnlyReadTheConfirmatoryPlates_Throws() =>
        AssertSectionHeadCannotApproveAfterAsync((db, _, order) => db.WorkflowStepResults.Add(new WorkflowStepResult
        {
            TestOrderId = order.Id, StepName = "Confirmatory Plating", SubmittedByUserId = 1,
            ConfirmatoryObservations = { new ConfirmatoryPlateObservation { MaterialId = 1, Observation = GrowthObservation.GrowthConforming, RecordedByUserId = 3 } }
        }));

    [Fact]
    public Task DecideAsync_ApproverEnteredATestAnalysis_Throws() =>
        AssertSectionHeadCannotApproveAfterAsync((db, _, order) => db.TestAnalyses.Add(new TestAnalysis
        {
            TestOrderId = order.Id, AnalysisType = WorkflowType.Dissolution, EnteredByUserId = 3, IsActive = true
        }));

    [Fact]
    public async Task DecideAsync_Approve_SetsSampleAndTestOrdersApproved()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.Approved, reloadedSample.Status);
        Assert.Equal(ApprovalDecision.Approve, reloadedSample.ApprovalDecision);
        Assert.Equal(3, reloadedSample.ApprovedByUserId);

        var reloadedOrder = await db.TestOrders.FirstAsync(t => t.Id == order.Id);
        Assert.Equal(ApprovalStatus.Approved, reloadedOrder.Status);
        Assert.Equal(WorkflowStep.Approved, reloadedOrder.CurrentStep);

        var histories = await db.WorkflowHistories.Where(h => h.TestOrderId == order.Id).ToListAsync();
        Assert.Contains(histories, h => h.FromStep == WorkflowStep.Ready && h.ToStep == WorkflowStep.Reviewed && h.PerformedByUserId == 2);
        Assert.Contains(histories, h => h.FromStep == WorkflowStep.Reviewed && h.ToStep == WorkflowStep.Approved && h.PerformedByUserId == 3);
    }

    // Dissolution takes its system suitability from the workspace run: a sole
    // run sample on an abandoned run cannot reach approval.
    [Fact]
    public async Task DecideAsync_Approve_DissolutionOnAbandonedRun_Throws()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await NewReviewService(db).CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var definition = await db.TestDefinitions.SingleAsync(t => t.Code == order.TestCode);
        definition.WorkflowType = WorkflowType.Dissolution;
        definition.RequiresSystemSuitability = true;
        db.TestAnalyses.Add(new TestAnalysis { TestOrderId = order.Id, AnalysisType = WorkflowType.Dissolution, EnteredByUserId = 1, IsActive = true });
        await db.SaveChangesAsync();
        MicroLIMS.Tests.UnitTests.HplcDissolutionStandardTests.SeedRun(db, order.Id, runStatus: HplcRunStatus.Abandoned);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            NewApprovalService(db).DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null));

        Assert.Contains("lacks an HPLC run with a passed system suitability", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_Approve_DissolutionOnPassedRun_Succeeds()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await NewReviewService(db).CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var definition = await db.TestDefinitions.SingleAsync(t => t.Code == order.TestCode);
        definition.WorkflowType = WorkflowType.Dissolution;
        definition.RequiresSystemSuitability = true;
        db.TestAnalyses.Add(new TestAnalysis { TestOrderId = order.Id, AnalysisType = WorkflowType.Dissolution, EnteredByUserId = 1, IsActive = true });
        await db.SaveChangesAsync();
        MicroLIMS.Tests.UnitTests.HplcDissolutionStandardTests.SeedRun(db, order.Id);

        await NewApprovalService(db).DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null);

        Assert.Equal(ApprovalStatus.Approved, (await db.TestOrders.SingleAsync(t => t.Id == order.Id)).Status);
    }

    // CertificateRemarks is the Approver-only, customer-facing field added
    // for the Product/RM/PM Certificate of Analysis - distinct from the
    // internal Comment above, and must round-trip exactly as typed.
    [Fact]
    public async Task DecideAsync_Approve_WithCertificateRemarks_PersistsRemarks()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null, "  Released per protocol XYZ.  ");

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal("Released per protocol XYZ.", reloadedSample.CertificateRemarks);
    }

    [Fact]
    public async Task DecideAsync_Approve_WithoutCertificateRemarks_LeavesNull()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Null(reloadedSample.CertificateRemarks);
    }

    private static async Task<CauseOfTesting> SeedRetestCauseAsync(MicroLimsDbContext db)
    {
        var cause = new CauseOfTesting { Name = "Retest", IsActive = true };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();
        return cause;
    }

    // A Sample already sitting at UnderApproval with two current
    // TestOrders, both assigned to analystId - built directly (no
    // TestWorkflowEngine plumbing needed) since these OOS-retest tests
    // only exercise SampleApprovalService's own branching logic.
    private static async Task<(Sample sample, TestOrder tamc, TestOrder tymc)> SeedTwoTestSampleUnderApprovalAsync(
        MicroLimsDbContext db, int analystId, int reviewedByUserId)
    {
        var sample = new Sample
        {
            Category = SampleCategory.Water,
            ControlNumber = "CTRL-OOS-1",
            Status = SampleStatus.UnderApproval,
            ReviewedByUserId = reviewedByUserId
        };
        var tamc = new TestOrder { SectionId = TestServiceFactory.EnsureMicroSection(db).Id, TestCode = "TAMC", Status = ApprovalStatus.Reviewed, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = analystId };
        var tymc = new TestOrder { SectionId = TestServiceFactory.EnsureMicroSection(db).Id, TestCode = "TYMC", Status = ApprovalStatus.Reviewed, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = analystId };
        sample.TestOrders.Add(tamc);
        sample.TestOrders.Add(tymc);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        return (sample, tamc, tymc);
    }

    [Fact]
    public async Task DecideAsync_RetestRetainedSample_SpinsOffNewSampleWithOnlySelectedTestAndHoldsOriginal()
    {
        await using var db = NewDb();
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await SeedRetestCauseAsync(db);
        var (sample, tamc, tymc) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.RetestRetainedSample,
            null, null, selectedTestOrderIds: new List<int> { tamc.Id });

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.RetestRequested, reloadedSample.Status);
        Assert.Equal(ApprovalDecision.RetestRetainedSample, reloadedSample.ApprovalDecision);

        var reloadedTamc = await db.TestOrders.FirstAsync(t => t.Id == tamc.Id);
        Assert.True(reloadedTamc.IsSuperseded);

        // The non-selected TestOrder must be left completely untouched -
        // this is the exact bug being fixed: the old code superseded and
        // re-queued every TestOrder on the sample regardless of whether
        // it actually failed.
        var reloadedTymc = await db.TestOrders.FirstAsync(t => t.Id == tymc.Id);
        Assert.False(reloadedTymc.IsSuperseded);
        Assert.Equal(ApprovalStatus.Reviewed, reloadedTymc.Status);

        // No replacement TestOrder is created on the original sample any more.
        Assert.Equal(2, await db.TestOrders.CountAsync(t => t.SampleId == sample.Id));

        var newSample = await db.Samples.SingleAsync(s => s.OriginSampleId == sample.Id);
        Assert.NotEqual(sample.ReferenceNumber, newSample.ReferenceNumber);
        Assert.Equal(sample.Category, newSample.Category);
        Assert.Equal(SampleStatus.Received, newSample.Status);
        Assert.Equal(SamplePreparationStatus.NeedsPreparation, newSample.PreparationStatus);

        var newOrder = await db.TestOrders.SingleAsync(t => t.SampleId == newSample.Id);
        Assert.Equal("TAMC", newOrder.TestCode);
        Assert.Equal(1, newOrder.AssignedAnalystId);
        Assert.False(newOrder.IsSuperseded);
        Assert.Equal(WorkflowStep.Waiting, newOrder.CurrentStep);
    }

    [Fact]
    public async Task DecideAsync_RetestRetainedSample_SetsOosGroupCodeOnOriginAndSpinoff()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3);
        await SeedRetestCauseAsync(db);
        var (sample, tamc, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.RetestRetainedSample,
            null, null, selectedTestOrderIds: new List<int> { tamc.Id });

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.NotNull(reloadedSample.OosGroupCode);
        Assert.StartsWith("OOS", reloadedSample.OosGroupCode);

        var spinoff = await db.Samples.SingleAsync(s => s.OriginSampleId == sample.Id);
        Assert.Equal(reloadedSample.OosGroupCode, spinoff.OosGroupCode);
    }

    [Fact]
    public async Task DecideAsync_RetestRetainedSample_WithoutSelectedTests_Throws()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3);
        await SeedRetestCauseAsync(db);
        var (sample, _, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.RetestRetainedSample, null, null));
        Assert.Contains("At least one test must be selected", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_NewSampleRequest_CreatesTwoSamplesWithTwoDifferentAnalysts()
    {
        await using var db = NewDb();
        await SeedUser(db, 1); // original analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await SeedUser(db, 4, RoleType.Analyst); // new analyst one
        await SeedUser(db, 5, RoleType.Analyst); // new analyst two
        await SeedRetestCauseAsync(db);
        var (sample, tamc, tymc) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.NewSampleRequest,
            null, null, selectedTestOrderIds: new List<int> { tamc.Id }, newSampleAnalystOneId: 4, newSampleAnalystTwoId: 5);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.RetestRequested, reloadedSample.Status);
        Assert.Equal(ApprovalDecision.NewSampleRequest, reloadedSample.ApprovalDecision);

        var reloadedTamc = await db.TestOrders.FirstAsync(t => t.Id == tamc.Id);
        Assert.True(reloadedTamc.IsSuperseded);
        var reloadedTymc = await db.TestOrders.FirstAsync(t => t.Id == tymc.Id);
        Assert.False(reloadedTymc.IsSuperseded);

        var newSamples = await db.Samples.Where(s => s.OriginSampleId == sample.Id).ToListAsync();
        Assert.Equal(2, newSamples.Count);
        Assert.NotEqual(newSamples[0].ReferenceNumber, newSamples[1].ReferenceNumber);

        var assignedAnalysts = new List<int?>();
        foreach (var s in newSamples)
        {
            var order = await db.TestOrders.SingleAsync(t => t.SampleId == s.Id);
            Assert.Equal("TAMC", order.TestCode);
            assignedAnalysts.Add(order.AssignedAnalystId);
        }
        Assert.Equal(new List<int?> { 4, 5 }, assignedAnalysts.OrderBy(a => a).ToList());
    }

    [Fact]
    public async Task DecideAsync_NewSampleRequest_SameAnalystForBothNewSamples_Throws()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3);
        await SeedUser(db, 4, RoleType.Analyst);
        await SeedRetestCauseAsync(db);
        var (sample, tamc, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.NewSampleRequest,
                null, null, selectedTestOrderIds: new List<int> { tamc.Id }, newSampleAnalystOneId: 4, newSampleAnalystTwoId: 4));
        Assert.Contains("two different analysts", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_NewSampleRequest_AnalystSameAsOriginalTester_Throws()
    {
        await using var db = NewDb();
        await SeedUser(db, 1, RoleType.Analyst); // original analyst - also Analyst-role, so it clears eligibility and must be caught by the segregation check instead
        await SeedUser(db, 2);
        await SeedUser(db, 3);
        await SeedUser(db, 5, RoleType.Analyst);
        await SeedRetestCauseAsync(db);
        var (sample, tamc, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.NewSampleRequest,
                null, null, selectedTestOrderIds: new List<int> { tamc.Id }, newSampleAnalystOneId: 1, newSampleAnalystTwoId: 5));
        Assert.Contains("may be the analyst who tested the original sample", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_NewSampleRequest_ReviewerMayTakeANewSample()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3, RoleType.SectionHead);
        await SeedUser(db, 4, RoleType.Analyst);
        await SeedUser(db, 6, RoleType.Reviewer);
        await SeedRetestCauseAsync(db);
        var (sample, tamc, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        await NewApprovalService(db).DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.NewSampleRequest,
            null, null, selectedTestOrderIds: new List<int> { tamc.Id }, newSampleAnalystOneId: 4, newSampleAnalystTwoId: 6);

        var newSampleIds = await db.Samples.Where(s => s.OriginSampleId == sample.Id).Select(s => s.Id).ToListAsync();
        var analysts = await db.TestOrders.Where(t => newSampleIds.Contains(t.SampleId)).Select(t => t.AssignedAnalystId).ToListAsync();
        Assert.Equal(new int?[] { 4, 6 }, analysts.OrderBy(a => a));
    }

    [Fact]
    public async Task DecideAsync_NewSampleRequest_AnotherSectionHeadChosen_Throws()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3, RoleType.SectionHead);
        await SeedUser(db, 4, RoleType.Analyst);
        await SeedUser(db, 7, RoleType.SectionHead); // only 7 may assign 7
        await SeedRetestCauseAsync(db);
        var (sample, tamc, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.NewSampleRequest,
                null, null, selectedTestOrderIds: new List<int> { tamc.Id }, newSampleAnalystOneId: 4, newSampleAnalystTwoId: 7));
        Assert.Contains("a Section Head can only assign themselves", ex.Message);
    }

    [Fact]
    public async Task DecideAsync_RetestRetainedSample_SelectedTestNotOnSample_Throws()
    {
        await using var db = NewDb();
        await SeedUser(db, 1);
        await SeedUser(db, 2);
        await SeedUser(db, 3);
        await SeedRetestCauseAsync(db);
        var (sample, _, _) = await SeedTwoTestSampleUnderApprovalAsync(db, analystId: 1, reviewedByUserId: 2);

        var approvalService = NewApprovalService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.RetestRetainedSample,
                null, null, selectedTestOrderIds: new List<int> { 999999 }));
        Assert.Contains("do not belong to this sample", ex.Message);
    }

    [Fact]
    public async Task CompleteReviewAsync_SetsNonSupersededOrdersReviewed_AddsHistory_LeavesSupersededUntouched()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        var reviewer = await SeedUser(db, 2); // reviewer
        await CompleteTestAsync(db, order, media, analystId: 1);

        // Add a superseded order on the same sample
        var supersededOrder = new TestOrder
        {
            SectionId = TestServiceFactory.EnsureMicroSection(db).Id,
            SampleId = sample.Id,
            TestCode = "TAMC-OLD",
            Status = ApprovalStatus.Pending,
            CurrentStep = WorkflowStep.Waiting,
            IsSuperseded = true
        };
        db.TestOrders.Add(supersededOrder);
        await db.SaveChangesAsync();

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, "Looks good", null);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.UnderApproval, reloadedSample.Status);

        var reloadedOrder = await db.TestOrders.FirstAsync(t => t.Id == order.Id);
        Assert.Equal(ApprovalStatus.Reviewed, reloadedOrder.Status);
        Assert.Equal(WorkflowStep.Reviewed, reloadedOrder.CurrentStep);

        var histories = await db.WorkflowHistories.Where(h => h.TestOrderId == order.Id).ToListAsync();
        var reviewHistory = Assert.Single(histories, h => h.ToStep == WorkflowStep.Reviewed);
        Assert.Equal(WorkflowStep.Ready, reviewHistory.FromStep);
        Assert.Equal(2, reviewHistory.PerformedByUserId);
        Assert.Contains(reviewer.FullName, reviewHistory.Note);

        var reloadedSuperseded = await db.TestOrders.FirstAsync(t => t.Id == supersededOrder.Id);
        Assert.Equal(ApprovalStatus.Pending, reloadedSuperseded.Status);
        Assert.Equal(WorkflowStep.Waiting, reloadedSuperseded.CurrentStep);
        Assert.True(reloadedSuperseded.IsSuperseded);
        Assert.Empty(await db.WorkflowHistories.Where(h => h.TestOrderId == supersededOrder.Id).ToListAsync());
    }

    [Fact]
    public async Task CompleteReviewAsync_WhenNonSupersededOrderNotReady_ThrowsAndWritesNothing()
    {
        await using var db = NewDb();
        var (sample, order, _) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer

        // Set sample to UnderReview manually, but leave test order at Waiting
        sample.Status = SampleStatus.UnderReview;
        order.CurrentStep = WorkflowStep.Waiting;
        await db.SaveChangesAsync();

        var reviewService = NewReviewService(db);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null));
        Assert.Contains("not in Ready step", ex.Message);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.UnderReview, reloadedSample.Status);
        Assert.Null(reloadedSample.ReviewedByUserId);

        var reloadedOrder = await db.TestOrders.FirstAsync(t => t.Id == order.Id);
        Assert.Equal(WorkflowStep.Waiting, reloadedOrder.CurrentStep);
        Assert.Equal(ApprovalStatus.Pending, reloadedOrder.Status);

        Assert.Empty(await db.WorkflowHistories.ToListAsync());
        Assert.Empty(await db.ElectronicSignatures.ToListAsync());
    }

    [Fact]
    public async Task DecideAsync_Reject_SetsSampleAndTestOrdersRejected_WithWorkflowHistory()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        var sectionHead = await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);

        var reviewService = NewReviewService(db);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await reviewService.CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var approvalService = NewApprovalService(db);
        await approvalService.DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Reject, "Data discrepancy", null);

        var reloadedSample = await db.Samples.FirstAsync(s => s.Id == sample.Id);
        Assert.Equal(SampleStatus.Rejected, reloadedSample.Status);
        Assert.Equal(ApprovalDecision.Reject, reloadedSample.ApprovalDecision);

        var reloadedOrder = await db.TestOrders.FirstAsync(t => t.Id == order.Id);
        Assert.Equal(ApprovalStatus.Rejected, reloadedOrder.Status);
        Assert.Equal(WorkflowStep.Reviewed, reloadedOrder.CurrentStep); // CurrentStep left unchanged on Reject

        var histories = await db.WorkflowHistories.Where(h => h.TestOrderId == order.Id).ToListAsync();
        var rejectHistory = Assert.Single(histories, h => h.Note != null && h.Note.Contains("rejected"));
        Assert.Equal(WorkflowStep.Reviewed, rejectHistory.FromStep);
        Assert.Equal(WorkflowStep.Reviewed, rejectHistory.ToStep);
        Assert.Equal(3, rejectHistory.PerformedByUserId);
        Assert.Contains(sectionHead.FullName, rejectHistory.Note);
    }

    // The gate must stay closed for an SST-flagged test that cannot get a
    // workspace run (legacy suitability runs are gone).
    [Fact]
    public async Task DecideAsync_Approve_SstFlaggedNonWorkspaceTest_Throws()
    {
        await using var db = NewDb();
        var (sample, order, media) = await SeedSingleTestSampleAsync(db);
        await SeedUser(db, 1); // analyst
        await SeedUser(db, 2); // reviewer
        await SeedUser(db, 3); // section head
        await CompleteTestAsync(db, order, media, analystId: 1);
        await ReviewExceptionTestHelper.TickAllAsync(() => db, sample.Id, null, reviewerId: 2, ownsContexts: false);
        await NewReviewService(db).CompleteReviewAsync(sample.Id, reviewerUserId: 2, Password, null, null);

        var definition = await db.TestDefinitions.SingleAsync(t => t.Code == order.TestCode);
        definition.RequiresSystemSuitability = true;
        db.TestAnalyses.Add(new TestAnalysis { TestOrderId = order.Id, AnalysisType = WorkflowType.Dissolution, EnteredByUserId = 1, IsActive = true });
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            NewApprovalService(db).DecideAsync(sample.Id, sectionHeadUserId: 3, Password, ApprovalDecision.Approve, null, null));

        Assert.Contains("only HPLC workspace tests (assay, dissolution) can supply one", ex.Message);
    }
}
