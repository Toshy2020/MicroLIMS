using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using System.Security.Claims;

namespace MicroLIMS.API.Controllers.DocumentControl;

[ApiController]
[Route("api/document-control/periodic-reviews")]
[Authorize]
public class PeriodicReviewController : ControllerBase
{
    private readonly IPeriodicReviewService _reviewService;

    public PeriodicReviewController(IPeriodicReviewService reviewService)
    {
        _reviewService = reviewService;
    }

    private int GetCurrentUserId()
    {
        var idClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        if (int.TryParse(idClaim, out var id))
            return id;
        throw new UnauthorizedAccessException("Authenticated user identity could not be determined.");
    }

    [HttpGet("tasks")]
    public async Task<ActionResult<List<PeriodicReviewTaskDto>>> GetReviewTasks(
        [FromQuery] int? masterId,
        [FromQuery] int? revisionId,
        [FromQuery] PeriodicReviewTaskStatus? status,
        [FromQuery] int? reviewerUserId, CancellationToken cancellationToken)
    {
        var tasks = await _reviewService.GetReviewTasksAsync(GetCurrentUserId(), masterId, revisionId, status, reviewerUserId, cancellationToken: cancellationToken);
        return Ok(tasks);
    }

    [HttpGet("tasks/{id}")]
    public async Task<ActionResult<PeriodicReviewTaskDto>> GetReviewTaskById(int id, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var task = await _reviewService.GetReviewTaskByIdAsync(id, userId, cancellationToken: cancellationToken);
        return Ok(task);
    }

    [HttpGet("tasks/{id}/workspace")]
    public async Task<ActionResult<PeriodicReviewWorkspaceDto>> GetReviewWorkspace(int id, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var workspace = await _reviewService.GetReviewWorkspaceAsync(id, userId, cancellationToken: cancellationToken);
        return Ok(workspace);
    }

    [HttpPost("tasks/{id}/findings")]
    public async Task<ActionResult<PeriodicReviewFindingDto>> AddFinding(
        int id,
        [FromBody] CreatePeriodicReviewFindingRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var finding = await _reviewService.AddFindingAsync(id, request, userId, cancellationToken: cancellationToken);
        return CreatedAtAction(nameof(GetReviewTaskById), new { id }, finding);
    }

    [HttpPut("tasks/{id}/findings/{findingId}/resolve")]
    public async Task<ActionResult<PeriodicReviewFindingDto>> ResolveFinding(
        int id,
        int findingId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var finding = await _reviewService.ResolveFindingAsync(id, findingId, userId, cancellationToken: cancellationToken);
        return Ok(finding);
    }

    [HttpPost("tasks/{id}/assign")]
    public async Task<ActionResult<PeriodicReviewTaskDto>> AssignReviewer(
        int id,
        [FromBody] AssignPeriodicReviewerRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var task = await _reviewService.AssignReviewerAsync(id, request, userId, cancellationToken: cancellationToken);
        return Ok(task);
    }

    [HttpPost("tasks/{id}/complete")]
    public async Task<ActionResult<PeriodicReviewTaskDto>> CompleteReview(
        int id,
        [FromBody] CompletePeriodicReviewRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var task = await _reviewService.CompleteReviewAsync(id, request, userId, cancellationToken: cancellationToken);
        return Ok(task);
    }

    [HttpGet("masters/{masterId}/history")]
    public async Task<ActionResult<List<PeriodicReviewTaskDto>>> GetMasterReviewHistory(int masterId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var history = await _reviewService.GetMasterReviewHistoryAsync(masterId, userId, cancellationToken: cancellationToken);
        return Ok(history);
    }

    // A manual worker run, permissioned like the other background jobs. It always runs as of now.
    [HttpPost("trigger-worker")]
    [Authorize(Policy = PermissionConstants.SystemManageJobs)]
    public async Task<ActionResult<PeriodicReviewGenerationResultDto>> TriggerGenerationManually()
    {
        var result = await _reviewService.GenerateDueReviewTasksAsync();
        return Ok(result);
    }
}
