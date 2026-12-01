using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/pathogen-session")]
[Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
public class PathogenSessionController : ControllerBase
{
    private readonly PathogenSessionService _sessionService;
    private readonly IUserSectionScopeService _scopeService;

    public PathogenSessionController(PathogenSessionService sessionService, IUserSectionScopeService scopeService)
    {
        _sessionService = sessionService;
        _scopeService = scopeService;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpGet("{sampleId:int}")]
    public async Task<IActionResult> GetSession(int sampleId)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId, access: SectionAccess.Read);
        var session = await _sessionService.GetSessionAsync(sampleId);
        if (session == null)
            return NotFound(ApiResponse<string>.Fail("Testing session / sample not found."));

        return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
    }

    [HttpPost("{sampleId:int}/start-tsb")]
    public async Task<IActionResult> StartSharedTsb(int sampleId, [FromBody] StartSharedTsbRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var res = await _sessionService.StartSharedTsbAsync(sampleId, request, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<SharedTsbStateDto>.Ok(res));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpPost("{sampleId:int}/save-matrix")]
    public async Task<IActionResult> SaveResultMatrix(int sampleId, [FromBody] SaveResultMatrixRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.SaveResultMatrixAsync(sampleId, request, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpPost("{sampleId:int}/save-primary-observations")]
    public async Task<IActionResult> SavePrimaryObservations(int sampleId, [FromBody] SavePrimaryObservationsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.SavePrimaryObservationsAsync(sampleId, request, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpGet("{sampleId:int}/eligible-confirmations")]
    public async Task<IActionResult> GetEligibleConfirmations(int sampleId, [FromQuery] int? testOrderId = null)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId, access: SectionAccess.Read);
        try
        {
            var eligible = await _sessionService.GetEligibleLocationsForConfirmationAsync(sampleId, testOrderId);
            return Ok(ApiResponse<List<EligibleLocationForConfirmationDto>>.Ok(eligible));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpPost("{sampleId:int}/start-confirmatory-setup")]
    public async Task<IActionResult> StartConfirmatorySetup(int sampleId, [FromBody] BatchConfirmatorySetupRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.StartSharedConfirmatorySetupAsync(sampleId, request, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpPost("{sampleId:int}/save-confirmatory-readings")]
    public async Task<IActionResult> SaveConfirmatoryReadings(int sampleId, [FromBody] SaveBatchConfirmatoryPlateReadingsRequest request, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.SaveBatchConfirmatoryPlateReadingsAsync(sampleId, request, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    [HttpPost("{sampleId:int}/complete")]
    public async Task<IActionResult> CompleteSession(int sampleId, CancellationToken cancellationToken = default)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.CompleteSessionAsync(sampleId, CurrentUserId, cancellationToken);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException and not OperationCanceledException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }

    // Resetting wipes every step record, incubation and result for the sample,
    // so it stays with the Section Head rather than the analysts doing the work.
    [HttpPost("{sampleId:int}/reset")]
    [Authorize(Policy = PermissionConstants.TestWorkflowSupervise)]
    public async Task<IActionResult> ResetSession(int sampleId, [FromBody] ResetPathogenSessionRequest? request)
    {
        await _scopeService.EnsurePathogenSampleAccessAsync(CurrentUserId, sampleId);
        try
        {
            var session = await _sessionService.ResetSessionAsync(sampleId, request?.Reason, CurrentUserId);
            return Ok(ApiResponse<PathogenTestingSessionDto>.Ok(session));
        }
        catch (WorkflowStepException ex)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message, new List<string> { ex.ErrorCode, ex.Message }));
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not NotFoundException and not BusinessRuleException)
        {
            return BadRequest(ApiResponse<string>.Fail(ex.Message));
        }
    }
}
