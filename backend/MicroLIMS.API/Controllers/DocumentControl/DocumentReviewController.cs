using MicroLIMS.Shared.Exceptions;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.DocumentControl;

[ApiController]
[Authorize]
[Route("api/document-control")]
public class DocumentReviewController : ControllerBase
{
    private readonly IDocumentReviewService _reviewService;

    public DocumentReviewController(IDocumentReviewService reviewService)
    {
        _reviewService = reviewService;
    }

    private int CurrentUserId =>
        int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpPost("revisions/{id:int}/submit-review")]
    public async Task<IActionResult> SubmitForReview(int id, [FromBody] SubmitForReviewRequest request, CancellationToken cancellationToken)
    {
        var task = await _reviewService.SubmitForReviewAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewTaskDto>.Ok(task, "Revision submitted for technical review successfully."));
    }

    [HttpGet("reviews/{id:int}")]
    public async Task<IActionResult> GetReviewTaskById(int id, CancellationToken cancellationToken)
    {
        var task = await _reviewService.GetReviewTaskByIdAsync(id, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewTaskDto>.Ok(task));
    }

    [HttpGet("revisions/{id:int}/review-tasks")]
    public async Task<IActionResult> GetReviewTasksByRevisionId(int id, CancellationToken cancellationToken)
    {
        var tasks = await _reviewService.GetReviewTasksByRevisionIdAsync(id, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<List<DocumentReviewTaskDto>>.Ok(tasks));
    }

    [HttpGet("reviews/my-tasks")]
    public async Task<IActionResult> GetMyAssignedReviewTasks(CancellationToken cancellationToken)
    {
        var tasks = await _reviewService.GetMyAssignedReviewTasksAsync(CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<List<DocumentReviewTaskDto>>.Ok(tasks));
    }

    [HttpPost("reviews/{id:int}/findings")]
    public async Task<IActionResult> AddReviewFinding(int id, [FromBody] AddReviewFindingRequest request, CancellationToken cancellationToken)
    {
        var finding = await _reviewService.AddReviewFindingAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewFindingDto>.Ok(finding, "Review finding created successfully."));
    }

    [HttpPost("findings/{id:int}/respond")]
    public async Task<IActionResult> RespondToFinding(int id, [FromBody] RespondToFindingRequest request, CancellationToken cancellationToken)
    {
        var finding = await _reviewService.RespondToFindingAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewFindingDto>.Ok(finding, "Author response recorded successfully."));
    }

    [HttpPost("findings/{id:int}/verify")]
    public async Task<IActionResult> VerifyFinding(int id, [FromBody] VerifyFindingRequest request, CancellationToken cancellationToken)
    {
        var finding = await _reviewService.VerifyFindingAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewFindingDto>.Ok(finding, "Finding marked as verified by reviewer."));
    }

    [HttpPost("findings/{id:int}/reopen")]
    public async Task<IActionResult> ReopenFinding(int id, [FromBody] ReopenFindingRequest request, CancellationToken cancellationToken)
    {
        var finding = await _reviewService.ReopenFindingAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewFindingDto>.Ok(finding, "Finding returned to Open."));
    }

    [HttpPost("findings/{id:int}/resolve")]
    public async Task<IActionResult> ResolveFinding(int id, CancellationToken cancellationToken)
    {
        var finding = await _reviewService.ResolveFindingAsync(id, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewFindingDto>.Ok(finding, "Finding marked as resolved."));
    }

    [HttpPost("reviews/{id:int}/decide")]
    public async Task<IActionResult> DecideReview(int id, [FromBody] ReviewDecisionRequest request, CancellationToken cancellationToken)
    {
        var task = await _reviewService.DecideReviewAsync(id, request, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentReviewTaskDto>.Ok(task, "Review decision recorded successfully."));
    }
}
