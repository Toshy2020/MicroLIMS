using MicroLIMS.Shared.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// Generic step-runner API for any TestDefinition with a configured
// workflow template (WorkflowType + TestWorkflowStep) - replaces the
// separate /api/count-tests and /api/pathogen endpoints. See
// TestWorkflowEngine; nothing here branches on a specific test code.
[ApiController]
[Route("api/test-workflow")]
[Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
public class TestWorkflowController : ControllerBase
{
    private readonly ITestWorkflowEngine _engine;
    private readonly TestWorkflowQueryService _queries;
    private readonly IUserSectionScopeService _scopeService;
    private readonly GroupedTestActionService _groupedTestActionService;
    private readonly CurrentStepViewService _currentStepView;

    public TestWorkflowController(
        ITestWorkflowEngine engine,
        TestWorkflowQueryService queries,
        IUserSectionScopeService scopeService,
        GroupedTestActionService groupedTestActionService,
        CurrentStepViewService currentStepView)
    {
        _engine = engine;
        _queries = queries;
        _scopeService = scopeService;
        _groupedTestActionService = groupedTestActionService;
        _currentStepView = currentStepView;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);
    private RoleType CurrentRole => Enum.TryParse<RoleType>(User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value, out var r) ? r : RoleType.Analyst;
    private string? ClientIpAddress => HttpContext.Connection.RemoteIpAddress?.ToString();

    [HttpGet("actionable-groups")]
    public async Task<IActionResult> GetActionableGroups(
        [FromQuery] string? scope = "mine",
        [FromQuery] string? actionType = null,
        [FromQuery] string? sampleIds = null,
        CancellationToken ct = default)
    {
        List<int>? parsedSampleIds = null;
        if (!string.IsNullOrWhiteSpace(sampleIds))
        {
            parsedSampleIds = sampleIds.Split(',', StringSplitOptions.RemoveEmptyEntries)
                .Select(s => int.TryParse(s.Trim(), out var id) ? id : (int?)null)
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .ToList();
        }

        var userScope = await _scopeService.GetReadableSectionIdsAsync(CurrentUserId, ct);

        var result = await _groupedTestActionService.GetActionableGroupsAsync(
            CurrentUserId, CurrentRole, scope, actionType, parsedSampleIds, userScope, ct);
        return Ok(ApiResponse<ActionableGroupsResponse>.Ok(result));
    }

    [HttpPost("batch-select-media")]
    public async Task<IActionResult> BatchSelectMedia(
        [FromBody] BatchSelectMediaRequest request,
        CancellationToken ct = default)
    {
        if (request.TestOrderIds != null && request.TestOrderIds.Count > 0)
        {
            await _scopeService.EnsureTestOrdersAccessAsync(CurrentUserId, request.TestOrderIds, ct);
        }

        var result = await _groupedTestActionService.ExecuteBatchSelectMediaAsync(
            request, CurrentUserId, CurrentRole, ct);
        return Ok(ApiResponse<BatchSelectMediaResponse>.Ok(result));
    }

    // ApiResponse has no error-code field, so the code travels as the
    // first entry in Errors, with remainingSeconds appended when the
    // failure is an incubation lock.
    private async Task<IActionResult> RunAsync<T>(Func<Task<T>> action)
    {
        try
        {
            return Ok(ApiResponse<object>.Ok((await action())!));
        }
        catch (WorkflowStepException ex)
        {
            var errors = new List<string> { ex.ErrorCode };
            if (ex.RemainingSeconds is long remaining)
                errors.Add(remaining.ToString());
            return BadRequest(ApiResponse<object>.Fail(ex.Message, errors));
        }
    }

    [HttpGet("{testOrderId}/current-step")]
    public async Task<IActionResult> GetCurrentStep(int testOrderId, CancellationToken ct = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, ct, access: SectionAccess.Read);
        return await RunAsync(() => _currentStepView.GetAsync(testOrderId, ct));
    }

    [HttpGet("{testOrderId}/sibling-pathogen-orders")]
    public async Task<IActionResult> GetSiblingPathogenOrders(int testOrderId, CancellationToken ct)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, ct, access: SectionAccess.Read);
        var siblings = await _engine.GetSiblingPathogenOrdersAsync(testOrderId, ct);
        return Ok(ApiResponse<List<SiblingPathogenOrderDto>>.Ok(siblings));
    }

    [HttpGet("{testOrderId}/eligible-incubators/{stepMediaId}")]
    public async Task<IActionResult> GetEligibleIncubators(int testOrderId, int stepMediaId)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, access: SectionAccess.Read);
        return Ok(ApiResponse<object>.Ok(await _queries.GetEligibleIncubatorsAsync(stepMediaId)));
    }

    [HttpGet("{testOrderId}/permitted-confirmatory-media")]
    public async Task<IActionResult> GetPermittedConfirmatoryMedia(int testOrderId, [FromQuery] string stepName)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, access: SectionAccess.Read);
        return Ok(ApiResponse<object>.Ok(await _queries.GetPermittedConfirmatoryMediaAsync(testOrderId, stepName)));
    }

    [HttpPost("{testOrderId}/select-media")]
    public async Task<IActionResult> SelectMedia(int testOrderId, SelectMediaRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(async () =>
        {
            var incubation = await _engine.SelectMediaAsync(testOrderId, request.StepName, request.MediaLotId, request.IncubatorId, CurrentUserId, cancellationToken);
            return new
            {
                incubation.Id, incubation.StepName, incubation.Temperature, incubation.Duration,
                incubation.StartedAt, incubation.ExpectedReadingAt
            };
        });
    }

    // The transfer IS this call - starting stage 2's incubation closes
    // stage 1 and opens a new Incubation row in one step. See
    // TestWorkflowEngine.StartStage2IncubationAsync.
    [HttpPost("{testOrderId}/start-stage-2-incubation")]
    public async Task<IActionResult> StartStage2Incubation(int testOrderId, StartStage2IncubationRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(async () =>
        {
            var incubation = await _engine.StartStage2IncubationAsync(testOrderId, request.StepName, request.IncubatorId, CurrentUserId, cancellationToken);
            return new
            {
                incubation.Id, incubation.StepName, incubation.StageNumber, incubation.ParentIncubationId,
                incubation.Temperature, incubation.Duration, incubation.StartedAt, incubation.ExpectedReadingAt
            };
        });
    }

    // record-result serves CountTest (PlateCount) steps
    private static CountTestPayload BuildCountPayload(RecordTestResultRequest request)
    {
        if (request.RawPlateReadings is { Count: > 0 })
            return new CountTestPayload(request.RawPlateReadings, request.DilutionFactor ?? 1, request.DilutionFactorOverrideNote);
        if (request.PlateReadings is { Count: > 0 })
            return new CountTestPayload(request.PlateReadings, request.DilutionFactor ?? 1, request.DilutionFactorOverrideNote);
        throw new InvalidOperationException("Plate readings are required.");
    }

    [HttpPost("{testOrderId}/record-result")]
    public async Task<IActionResult> RecordResult(int testOrderId, RecordTestResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = BuildCountPayload(request);
            return _engine.RecordResultAsync(testOrderId, request.StepName, payload, CurrentUserId, cancellationToken);
        });
    }

    // What record-result would report for these readings, from the same
    // calculator. Saves nothing; same policy and section scope as record-result.
    [HttpPost("{testOrderId}/preview-count-result")]
    public async Task<IActionResult> PreviewCountResult(int testOrderId, RecordTestResultRequest request)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(async () =>
        {
            var payload = request.RawPlateReadings is { Count: > 0 } || request.PlateReadings is { Count: > 0 }
                ? BuildCountPayload(request)
                : throw new FieldValidationException("At least one plate reading is required to calculate an average.",
                    new[] { new FieldError("rawPlateReadings", "At least one plate reading is required to calculate an average.") });
            var result = await _engine.PreviewCountResultAsync(testOrderId, request.StepName, payload);
            return new { reported = result.Reported, average = result.Average, calculated = result.Calculated, status = result.Status, messages = result.Messages };
        });
    }

    [HttpPost("{testOrderId}/record-measurement-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordMeasurementResult(int testOrderId, RecordMeasurementResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new MeasurementPayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Parameters.Select(p => new MeasurementParameterInput(
                    p.SpecificationId,
                    p.Readings)).ToList(),
                request.Password,
                request.Comment);
            return _engine.RecordMeasurementResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-gravimetric-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordGravimetricResult(int testOrderId, RecordGravimetricResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new GravimetricPayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Conditions,
                request.Parameters.Select(p => new GravimetricParameterInput(
                    p.SpecificationId,
                    p.Replicates.Select(r => new GravimetricReplicateInput(r.Container, r.Initial, r.Final)).ToList())).ToList(),
                request.Password,
                request.Comment);
            return _engine.RecordGravimetricResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpGet("{testOrderId}/titration-context")]
    public async Task<IActionResult> GetTitrationContext(int testOrderId, [FromServices] TitrationContextService context, CancellationToken ct) =>
        await RunAsync(() => context.GetContextAsync(testOrderId, CurrentUserId, ct));

    // The sample's own LOD / water result a dried or anhydrous basis assay will use (null when none is needed or recorded yet).
    [HttpGet("{testOrderId}/moisture")]
    public async Task<IActionResult> GetMoisture(int testOrderId, [FromServices] SampleMoistureResolver resolver, CancellationToken ct)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, ct);
        return await RunAsync(() => resolver.GetForAssayOrderAsync(testOrderId, CurrentUserId, ct));
    }

    [HttpPost("{testOrderId}/record-titration-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordTitrationResult(int testOrderId, RecordTitrationResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new TitrationPayload(
                request.AnalysedAt, request.EquipmentId, request.TitrantPreparationId, request.ExcessPreparationId,
                request.BlankVolumeMl, request.TitrationTemperatureC, request.LossOnDryingPercent, request.AverageUnitWeightMg,
                request.Standards?.Select(s => new TitrationStandardInput(s.MaterialId, s.WeightMg, s.TitreMl, s.WeightCapture)).ToList(),
                request.SpecificationIds ?? new List<int>(),
                request.Replicates?.Select(r => new TitrationReplicateInput(r.SampleWeightMg, r.TitrantVolumeMl, r.WeightCapture)).ToList() ?? new List<TitrationReplicateInput>(),
                request.Password, request.Comment, request.DueTitrantAcknowledged, request.DueTitrantJustification);
            return _engine.RecordTitrationResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-uv-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordUvResult(int testOrderId, RecordUvResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new UvPayload(
                request.AnalysedAt, request.EquipmentId, request.StandardMaterialId, request.StandardWeightG, request.StandardAbsorbance,
                request.Parameters?.Select(p => new UvParameterInput(
                    p.SpecificationId, p.WavelengthNm, p.ReferenceAbsorbance,
                    p.Replicates?.Select(r => new UvReplicateInput(r.WeightG, r.Absorbance, r.WeightCapture)).ToList() ?? new List<UvReplicateInput>())).ToList()
                    ?? new List<UvParameterInput>(),
                request.Password, request.Comment, request.StandardWeightCapture);
            return _engine.RecordUvResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/outsource")]
    [Authorize(Policy = PermissionConstants.TestsOutsource)]
    public async Task<IActionResult> Outsource(int testOrderId, OutsourceTestRequest request)
    {
        return await RunAsync(async () =>
        {
            var payload = new OutsourceTestPayload(request.ExternalLab, request.Reason, request.Password);
            await _engine.OutsourceTestAsync(testOrderId, payload, CurrentUserId, ClientIpAddress);
            return true;
        });
    }

    [HttpPost("{testOrderId}/record-outsourced-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordOutsourcedResult(int testOrderId, RecordOutsourcedResultRequest request, CancellationToken cancellationToken = default)
    {
        return await RunAsync(() =>
        {
            var payload = new RecordOutsourcedResultPayload(
                request.ReportedAt,
                request.ExternalReportNumber,
                request.ReportDocumentId,
                request.Parameters?.Select(p => new OutsourcedParameterInput(p.SpecificationId, p.Value, p.Conforms, p.Observation)).ToList() ?? new List<OutsourcedParameterInput>(),
                request.Password,
                request.Comment);
            return _engine.RecordOutsourcedResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-qualitative-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordQualitativeResult(int testOrderId, RecordQualitativeResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new QualitativePayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Parameters.Select(p => new QualitativeParameterInput(
                    p.SpecificationId,
                    p.Conforms,
                    p.Observation,
                    p.Containers?.Select(c => new QualitativeContainerInput(c.Index, c.Conforms, c.Observation)).ToList())).ToList(),
                request.Password,
                request.Comment,
                request.ContainerCount);
            return _engine.RecordQualitativeResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-dissolution-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordDissolutionResult(int testOrderId, RecordDissolutionResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new DissolutionPayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Conditions,
                request.MediumVolumeMl,
                request.DilutionFactor,
                request.VesselAreas,
                request.Password,
                request.Comment);
            return _engine.RecordDissolutionResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-dissolution-stage")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordDissolutionStage(int testOrderId, RecordDissolutionStageRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new DissolutionStagePayload(
                request.VesselAreas,
                request.Password,
                request.Comment);
            return _engine.RecordDissolutionStageAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-disintegration-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordDisintegrationResult(int testOrderId, RecordDisintegrationResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new DisintegrationPayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Conditions,
                request.UnitMinutes,
                request.Password,
                request.Comment);
            return _engine.RecordDisintegrationResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-disintegration-stage")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordDisintegrationStage(int testOrderId, RecordDisintegrationStageRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var payload = new DisintegrationStagePayload(
                request.UnitMinutes,
                request.Password,
                request.Comment);
            return _engine.RecordDisintegrationStageAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-weight-variation-result")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordWeightVariationResult(int testOrderId, RecordWeightVariationResultRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var units = request.Units?
                .Select(u => new WeightVariationUnitPayload(u.WeightMg, u.GrossMg, u.ShellMg, u.WeightCapture, u.GrossCapture, u.ShellCapture))
                .ToList();
            var payload = new WeightVariationPayload(
                request.AnalysedAt,
                request.EquipmentId,
                request.Conditions,
                units!,
                request.Password,
                request.Comment);
            return _engine.RecordWeightVariationResultAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/record-weight-variation-stage")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordWeightVariationStage(int testOrderId, RecordWeightVariationStageRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var units = request.Units?
                .Select(u => new WeightVariationUnitPayload(u.WeightMg, u.GrossMg, u.ShellMg, u.WeightCapture, u.GrossCapture, u.ShellCapture))
                .ToList();
            var payload = new WeightVariationStagePayload(
                units!,
                request.Password,
                request.Comment);
            return _engine.RecordWeightVariationStageAsync(testOrderId, payload, CurrentUserId, ClientIpAddress, cancellationToken);
        });
    }

    // EM/After Cleaning batch grid - one row per location, populated
    // before any result is entered so the analyst can see limits up front.
    [HttpGet("{testOrderId}/locations")]
    public async Task<IActionResult> GetLocations(int testOrderId)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId, access: SectionAccess.Read);
        return await RunAsync(() => _engine.GetLocationsAsync(testOrderId));
    }

    [HttpPost("{testOrderId}/batch-results")]
    public async Task<IActionResult> RecordBatchResults(int testOrderId, BatchResultsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var locations = request.Locations.Select(l => new BatchLocationReadings(l.SampleLocationId, l.Readings)).ToList();
            return _engine.RecordBatchResultsAsync(testOrderId, locations, CurrentUserId, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/location-results")]
    public async Task<IActionResult> RecordLocationResults(int testOrderId, LocationResultsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.RecordLocationResultsAsync(testOrderId, request.ToDomainInputs(), CurrentUserId, cancellationToken));
    }

    // Water batch count entry - one set of plate readings per sampling
    // point, averaged with no shared dilution factor (see
    // TestWorkflowEngine.RecordWaterBatchReadingsAsync).
    [HttpPost("{testOrderId}/water-batch-readings")]
    public async Task<IActionResult> RecordWaterBatchReadings(int testOrderId, WaterBatchReadingsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var locations = request.Locations.Select(l => new WaterBatchLocationReadings(l.SampleLocationId, l.Readings)).ToList();
            return _engine.RecordWaterBatchReadingsAsync(testOrderId, locations, CurrentUserId, cancellationToken);
        });
    }

    // EM/After Cleaning multi-window incubation - closes the currently
    // open (non-final) window once its minimum duration has elapsed.
    // The analyst then calls select-media again for the next step, same
    // as opening the first window.
    [HttpPost("{testOrderId}/close-incubation-window")]
    public async Task<IActionResult> CloseIncubationWindow(int testOrderId, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(async () =>
        {
            var incubation = await _engine.CloseCurrentIncubationWindowAsync(testOrderId, CurrentUserId, cancellationToken);
            return new { incubation.Id, incubation.StepName, incubation.CompletedAt };
        });
    }

    [HttpPost("{testOrderId}/batch-pathogen-results")]
    public async Task<IActionResult> RecordBatchPathogenResults(int testOrderId, BatchPathogenResultsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() =>
        {
            var observations = request.Locations.Select(l => new BatchLocationObservation(
                l.SampleLocationId,
                l.GrowthObserved ?? throw new InvalidOperationException("A growth observation is required for every location."))).ToList();
            return _engine.RecordBatchPathogenResultsAsync(testOrderId, observations, CurrentUserId, cancellationToken);
        });
    }

    [HttpPost("{testOrderId}/submit-broth")]
    public async Task<IActionResult> SubmitBroth(int testOrderId, SubmitBrothRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.SubmitBrothAsync(testOrderId, request.StepName, request.Observation, CurrentUserId, cancellationToken));
    }

    [HttpPost("{testOrderId}/start-selective-plating-incubation")]
    public async Task<IActionResult> StartSelectivePlatingIncubation(int testOrderId, StartSelectivePlatingIncubationRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(async () =>
        {
            var incubation = await _engine.StartSelectivePlatingIncubationAsync(
                testOrderId, request.StepName, request.MediaLotId, request.EquipmentId, request.IncubationStartUtc, CurrentUserId, cancellationToken);
            return new
            {
                incubation.Id,
                incubation.StepName,
                incubation.IncubationStartUtc,
                incubation.IncubationEndUtc,
                incubation.ExpectedReadingAt
            };
        });
    }

    [HttpPost("{testOrderId}/submit-selective-plating-observation")]
    public async Task<IActionResult> SubmitSelectivePlatingObservation(int testOrderId, SubmitSelectivePlatingObservationRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.SubmitSelectivePlatingObservationAsync(
            testOrderId, request.StepName, request.Observation, request.ObservedAppearanceNote, CurrentUserId, cancellationToken));
    }

    [HttpPost("{testOrderId}/submit-selective-plating")]
    [Obsolete("Use start-selective-plating-incubation followed by submit-selective-plating-observation.")]
    public IActionResult SubmitSelectivePlating_Retired(int testOrderId)
    {
        return StatusCode(410, new
        {
            error = "This endpoint is retired.",
            message = "Use start-selective-plating-incubation followed by submit-selective-plating-observation.",
            replacedBy = new[]
            {
                $"POST /api/test-workflow/{testOrderId}/start-selective-plating-incubation",
                $"POST /api/test-workflow/{testOrderId}/submit-selective-plating-observation"
            }
        });
    }

    [HttpPost("{testOrderId}/submit-confirmatory-setup")]
    public async Task<IActionResult> SubmitConfirmatorySetup(int testOrderId, SubmitConfirmatorySetupRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.SubmitConfirmatorySetupAsync(testOrderId, request.StepName,
            request.Selections.Select(s => new ConfirmatorySelectionInput(s.StepMediaId, s.MediaLotId, s.EquipmentId)).ToList(),
            request.IncubationStartUtc, request.IncubationEndUtc, CurrentUserId, cancellationToken));
    }

    [HttpPost("{testOrderId}/submit-confirmatory-observations")]
    public async Task<IActionResult> SubmitConfirmatoryObservations(int testOrderId, SubmitConfirmatoryObservationsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.SubmitConfirmatoryObservationsAsync(testOrderId, request.StepName,
            request.Observations.Select(o => new ConfirmatoryObservationInput(o.MaterialId, o.Observation)).ToList(),
            CurrentUserId, cancellationToken));
    }

    [HttpPost("{testOrderId}/analyst-decision")]
    public async Task<IActionResult> RecordAnalystDecision(int testOrderId, AnalystDecisionRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.RecordAnalystDecisionAsync(testOrderId, request.Decision, CurrentUserId, cancellationToken));
    }

    [HttpPost("{testOrderId}/submit-biochemical")]
    public async Task<IActionResult> SubmitBiochemical(int testOrderId, SubmitBiochemicalRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.SubmitBiochemicalAsync(testOrderId, request.StepName,
            request.BiochemicalResultText, request.AttachmentId, request.OrganismDetected, CurrentUserId, cancellationToken, request.DetectionReason));
    }

    [Authorize(Policy = PermissionConstants.TestWorkflowBiochemicalDecision)]
    [HttpPost("results/{workflowStepResultId}/biochemical-decision")]
    public async Task<IActionResult> RecordBiochemicalDecision(int workflowStepResultId, BiochemicalReviewRequest request)
    {
        var testOrderId = await _queries.FindTestOrderIdForStepResultAsync(workflowStepResultId);
        if (testOrderId.HasValue)
        {
            await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId.Value);
        }

        return await RunAsync(() => _engine.RecordBiochemicalReviewDecisionAsync(
            workflowStepResultId, request.Approve, request.Comment, CurrentUserId));
    }

    // Bypasses the minimum-duration wait gate for the currently open
    // incubation only - never changes the recorded window/temperature.
    [Authorize(Policy = PermissionConstants.TestWorkflowSupervise)]
    [HttpPost("{testOrderId}/override-minimum-duration")]
    public async Task<IActionResult> OverrideMinimumDuration(int testOrderId)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, testOrderId);
        return await RunAsync(() => _engine.OverrideMinimumDurationAsync(testOrderId, CurrentUserId));
    }
}
