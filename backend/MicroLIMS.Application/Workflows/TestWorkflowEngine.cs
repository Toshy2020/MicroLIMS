using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Shared.Exceptions;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Workflows;

// Generic step-runner replacing PathogenWorkflowEngine and
// CountTestWorkflowEngine: every test's chain (TAMC's single count
// step, a pathogen's five-stage Broth->Selective Broth->Selective
// Plating->Confirmatory Plating->Biochemical Test chain) is read from
// TestDefinition.WorkflowType + TestWorkflowStep, never hardcoded here.
// Nothing in this file compares against a literal test code or step
// name - that logic lives entirely in master data now.
//
// The engine itself is a facade over the parts of the workflow, each in
// its own class under Workflows/TestWorkflow: TestStepNavigator,
// IncubationStepRecorder, PathogenConfirmationRecorder,
// SingleResultRecorder, DissolutionRecorder,
// DisintegrationRecorder, WeightVariationRecorder,
// HplcMethodAssayRecorder, TitrationRecorder and UvRecorder. They all derive from TestWorkflowSupport,
// which holds what they share.
public class TestWorkflowEngine : ITestWorkflowEngine
{
    private readonly TestWorkflowSupport _support;
    private readonly TestStepNavigator _testStepNavigator;
    private readonly IncubationStepRecorder _incubationStepRecorder;
    private readonly SingleResultRecorder _singleResultRecorder;
    private readonly DissolutionRecorder _dissolutionRecorder;
    private readonly DisintegrationRecorder _disintegrationRecorder;
    private readonly WeightVariationRecorder _weightVariationRecorder;
    private readonly HplcMethodAssayRecorder _hplcMethodAssayRecorder;
    private readonly IcpMethodAssayRecorder _icpMethodAssayRecorder;
    private readonly TitrationRecorder _titrationRecorder;
    private readonly UvRecorder _uvRecorder;
    private readonly OutsourcedRecorder _outsourcedRecorder;
    private readonly PathogenConfirmationRecorder _pathogenConfirmationRecorder;
    private readonly LocationResultRecorder _locationResultRecorder;
    private readonly ILabClock _clock;

    public TestWorkflowEngine(
        IMicroLimsDbContext db, SampleReviewService sampleReviewService, ResultProjectionService resultProjection,
        IncubatorEligibilityService incubatorEligibility, MediaAppearanceSnapshotService appearanceSnapshot,
        SegregationOfDutiesGuard sodGuard, ReviewGateService reviewGate, ICompetencyGuard competency, ISopRevisionCapture sopCapture,
        IElectronicSignatureService? signatureService = null,
        IUserSectionScopeService? sectionScope = null,
        ILabClock? clock = null,
        INotificationPublisher? publisher = null,
        TimeProvider? timeProvider = null,
        CapturedValueService? capturedValues = null,
        PhotoRequirementService? photoRequirement = null)
    {
        var deps = new TestWorkflowDependencies(
            db, sampleReviewService, resultProjection, incubatorEligibility, appearanceSnapshot,
            sodGuard, reviewGate,
            signatureService ?? new ElectronicSignatureService(db),
            sectionScope ?? new UserSectionScopeService(db),
            clock ?? LabClock.Default,
            competency,
            sopCapture,
            publisher,
            timeProvider,
            capturedValues,
            photoRequirement);
        _clock = clock ?? LabClock.Default;
        _support = new TestWorkflowSupport(deps);
        _testStepNavigator = new TestStepNavigator(deps);
        _incubationStepRecorder = new IncubationStepRecorder(deps);
        _singleResultRecorder = new SingleResultRecorder(deps);
        _dissolutionRecorder = new DissolutionRecorder(deps);
        _disintegrationRecorder = new DisintegrationRecorder(deps);
        _weightVariationRecorder = new WeightVariationRecorder(deps);
        _hplcMethodAssayRecorder = new HplcMethodAssayRecorder(deps);
        _icpMethodAssayRecorder = new IcpMethodAssayRecorder(deps);
        _titrationRecorder = new TitrationRecorder(deps);
        _uvRecorder = new UvRecorder(deps);
        _outsourcedRecorder = new OutsourcedRecorder(deps);
        _pathogenConfirmationRecorder = new PathogenConfirmationRecorder(deps);
        _locationResultRecorder = new LocationResultRecorder(deps);
    }

    public Task<bool> IsStepDoneAsync(int testOrderId, WorkflowType workflowType, TestWorkflowStep step) =>
        _testStepNavigator.IsStepDoneAsync(testOrderId, workflowType, step);

    public static bool IsStepDone(TestStepFacts facts, WorkflowType workflowType, TestWorkflowStep step) =>
        TestWorkflowSupport.IsStepDone(facts, workflowType, step);

    public Task<CurrentStepResult> GetCurrentStepAsync(int testOrderId) =>
        _testStepNavigator.GetCurrentStepAsync(testOrderId);

    public Task<CurrentStepDetails> GetCurrentStepDetailsAsync(int testOrderId) =>
        _testStepNavigator.GetCurrentStepDetailsAsync(testOrderId);

    public Task<IReadOnlyDictionary<int, CurrentStepLookup>> GetCurrentStepDetailsForOrdersAsync(IReadOnlyCollection<int> testOrderIds) =>
        _testStepNavigator.GetCurrentStepDetailsForOrdersAsync(testOrderIds);

    public async Task<IncubationResponse> SelectMediaAsync(int testOrderId, string stepName, int mediaLotId, int incubatorEquipmentId, int userId, CancellationToken cancellationToken = default) =>
        IncubationResponse.From(await _incubationStepRecorder.SelectMediaAsync(testOrderId, stepName, mediaLotId, incubatorEquipmentId, userId, cancellationToken), _clock.UtcNow.UtcDateTime);

    public Task<List<SiblingPathogenOrderDto>> GetSiblingPathogenOrdersAsync(int testOrderId, CancellationToken ct = default) =>
        _testStepNavigator.GetSiblingPathogenOrdersAsync(testOrderId, ct);

    public Task PropagateSharedTsbToSiblingOrdersAsync(
        int testOrderId,
        int incubationId,
        int userId,
        CancellationToken ct = default) =>
        _support.PropagateSharedTsbToSiblingOrdersAsync(testOrderId, incubationId, userId, ct);

    public async Task<IncubationResponse> StartStage2IncubationAsync(int testOrderId, string stepName, int incubatorEquipmentId, int userId, CancellationToken cancellationToken = default) =>
        IncubationResponse.From(await _incubationStepRecorder.StartStage2IncubationAsync(testOrderId, stepName, incubatorEquipmentId, userId, cancellationToken), _clock.UtcNow.UtcDateTime);

    public Task<TestWorkflowResult> RecordResultAsync(int testOrderId, string stepName, ResultPayload payload, int userId, CancellationToken cancellationToken = default) =>
        _incubationStepRecorder.RecordResultAsync(testOrderId, stepName, payload, userId, cancellationToken);

    public Task<CountCalculationResult> PreviewCountResultAsync(int testOrderId, string stepName, CountTestPayload payload) =>
        _incubationStepRecorder.PreviewCountResultAsync(testOrderId, stepName, payload);

    public async Task<List<TestOrderLocationResponse>> GetLocationsAsync(int testOrderId) =>
        (await _incubationStepRecorder.GetLocationsAsync(testOrderId)).Select(TestOrderLocationResponse.From).ToList();

    public async Task<IncubationResponse> CloseCurrentIncubationWindowAsync(int testOrderId, int userId, CancellationToken cancellationToken = default) =>
        IncubationResponse.From(await _incubationStepRecorder.CloseCurrentIncubationWindowAsync(testOrderId, userId, cancellationToken), _clock.UtcNow.UtcDateTime);

    public async Task<IncubationResponse> OverrideMinimumDurationAsync(int testOrderId, int userId) =>
        IncubationResponse.From(await _incubationStepRecorder.OverrideMinimumDurationAsync(testOrderId, userId), _clock.UtcNow.UtcDateTime);

    public Task<TestWorkflowResult> RecordBatchResultsAsync(int testOrderId, List<BatchLocationReadings> locations, int userId, CancellationToken cancellationToken = default) =>
        _incubationStepRecorder.RecordBatchResultsAsync(testOrderId, locations, userId, cancellationToken);

    public Task<TestWorkflowResult> RecordWaterBatchReadingsAsync(int testOrderId, List<WaterBatchLocationReadings> locations, int userId, CancellationToken cancellationToken = default) =>
        _incubationStepRecorder.RecordWaterBatchReadingsAsync(testOrderId, locations, userId, cancellationToken);

    public Task<TestWorkflowResult> RecordBatchPathogenResultsAsync(
        int testOrderId, List<BatchLocationObservation>? observations, int userId, CancellationToken cancellationToken = default) =>
        _incubationStepRecorder.RecordBatchPathogenResultsAsync(testOrderId, observations, userId, cancellationToken);

    public Task<TestWorkflowResult> RecordLocationResultsAsync(
        int testOrderId, List<LocationResultInput> inputs, int userId, CancellationToken cancellationToken = default) =>
        _locationResultRecorder.RecordLocationResultsAsync(testOrderId, inputs, userId, cancellationToken);

    public static string GetCfuUnit(SampleCategory category, string? prepUnit) =>
        IncubationStepRecorder.GetCfuUnit(category, prepUnit);

    public static (ResultStatus status, string? exceeded) Compare(decimal value, string? alert, string? action, string? spec) =>
        IncubationStepRecorder.Compare(value, alert, action, spec);

    public Task<TestWorkflowResult> RecordMeasurementResultAsync(
        int testOrderId, MeasurementPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _singleResultRecorder.RecordMeasurementResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordTitrationResultAsync(
        int testOrderId, TitrationPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _titrationRecorder.RecordTitrationResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task OutsourceTestAsync(int testOrderId, OutsourceTestPayload payload, int userId, string? ipAddress = null) =>
        _outsourcedRecorder.OutsourceTestAsync(testOrderId, payload, userId, ipAddress);

    public Task<TestWorkflowResult> RecordOutsourcedResultAsync(int testOrderId, RecordOutsourcedResultPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _outsourcedRecorder.RecordOutsourcedResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordUvResultAsync(
        int testOrderId, UvPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _uvRecorder.RecordUvResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordGravimetricResultAsync(
        int testOrderId, GravimetricPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _singleResultRecorder.RecordGravimetricResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordQualitativeResultAsync(
        int testOrderId, QualitativePayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _singleResultRecorder.RecordQualitativeResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordDissolutionResultAsync(
        int testOrderId, DissolutionPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _dissolutionRecorder.RecordDissolutionResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordDissolutionStageAsync(
        int testOrderId, DissolutionStagePayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _dissolutionRecorder.RecordDissolutionStageAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordDisintegrationResultAsync(
        int testOrderId, DisintegrationPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _disintegrationRecorder.RecordDisintegrationResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordDisintegrationStageAsync(
        int testOrderId, DisintegrationStagePayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _disintegrationRecorder.RecordDisintegrationStageAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordWeightVariationResultAsync(
        int testOrderId, WeightVariationPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _weightVariationRecorder.RecordWeightVariationResultAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> RecordWeightVariationStageAsync(
        int testOrderId, WeightVariationStagePayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _weightVariationRecorder.RecordWeightVariationStageAsync(testOrderId, payload, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> SubmitHplcMethodAssayAsync(
        int runSampleId, string password, string? comment, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _hplcMethodAssayRecorder.SubmitAsync(runSampleId, password, comment, userId, ipAddress, cancellationToken);

    public Task<TestWorkflowResult> SubmitIcpMethodAssayAsync(
        int runSampleId, string password, string? comment, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        _icpMethodAssayRecorder.SubmitAsync(runSampleId, password, comment, userId, ipAddress, cancellationToken);

    public Task<StepResultDto> SubmitBrothAsync(
        int testOrderId, string stepName, string? observation, int userId, CancellationToken cancellationToken = default) =>
        _pathogenConfirmationRecorder.SubmitBrothAsync(testOrderId, stepName, observation, userId, cancellationToken);

    public async Task<IncubationResponse> StartSelectivePlatingIncubationAsync(
        int testOrderId, string stepName, int mediaLotId, int equipmentId, DateTime? incubationStartUtc, int userId, CancellationToken cancellationToken = default) =>
        IncubationResponse.From(await _pathogenConfirmationRecorder.StartSelectivePlatingIncubationAsync(testOrderId, stepName, mediaLotId, equipmentId, incubationStartUtc, userId, cancellationToken), _clock.UtcNow.UtcDateTime);

    public Task<StepResultDto> SubmitSelectivePlatingObservationAsync(
        int testOrderId, string stepName, GrowthObservation observation, string? observedAppearanceNote, int userId, CancellationToken cancellationToken = default) =>
        _pathogenConfirmationRecorder.SubmitSelectivePlatingObservationAsync(testOrderId, stepName, observation, observedAppearanceNote, userId, cancellationToken);

    public Task<StepResultDto> SubmitConfirmatorySetupAsync(
        int testOrderId, string stepName, IReadOnlyList<ConfirmatorySelectionInput> selections,
        DateTime incubationStartUtc, DateTime incubationEndUtc, int userId, CancellationToken cancellationToken = default) =>
        _pathogenConfirmationRecorder.SubmitConfirmatorySetupAsync(testOrderId, stepName, selections, incubationStartUtc, incubationEndUtc, userId, cancellationToken);

    public Task<ConfirmatoryOutcomeDto> SubmitConfirmatoryObservationsAsync(
        int testOrderId, string stepName, IReadOnlyList<ConfirmatoryObservationInput> observations, int userId, CancellationToken cancellationToken = default) =>
        _pathogenConfirmationRecorder.SubmitConfirmatoryObservationsAsync(testOrderId, stepName, observations, userId, cancellationToken);

    public Task<StepResultDto> RecordAnalystDecisionAsync(int testOrderId, AnalystDecision decision, int userId, CancellationToken cancellationToken = default) =>
        _pathogenConfirmationRecorder.RecordAnalystDecisionAsync(testOrderId, decision, userId, cancellationToken);

    public Task<StepResultDto> SubmitBiochemicalAsync(
        int testOrderId, string stepName, string? biochemicalResultText, int? attachmentId, bool organismDetected, int userId, CancellationToken cancellationToken = default, string? detectionReason = null) =>
        _pathogenConfirmationRecorder.SubmitBiochemicalAsync(testOrderId, stepName, biochemicalResultText, attachmentId, organismDetected, userId, cancellationToken, detectionReason);

    public Task<StepResultDto> RecordBiochemicalReviewDecisionAsync(
        int workflowStepResultId, bool approve, string comment, int reviewerUserId) =>
        _pathogenConfirmationRecorder.RecordBiochemicalReviewDecisionAsync(workflowStepResultId, approve, comment, reviewerUserId);

    public Task<WorkflowStep> AdvanceAsync(int testOrderId, int performedByUserId, string? note = null) =>
        _testStepNavigator.AdvanceAsync(testOrderId, performedByUserId, note);

    public Task<List<string>> ValidateAsync(int testOrderId) =>
        _testStepNavigator.ValidateAsync(testOrderId);

    public Task<bool> IsCompleteAsync(int testOrderId) =>
        _testStepNavigator.IsCompleteAsync(testOrderId);
}
