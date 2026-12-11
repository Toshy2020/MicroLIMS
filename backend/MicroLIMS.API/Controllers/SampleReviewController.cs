using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// SectionId: which laboratory section's tests are being reviewed. Optional -
// needed only when more than one section of the sample is under review.
// RetentionQuantity/Unit: raw-material physicochemical review only (SampleReviewService validates).
public record CompleteSampleReviewRequest(string Password, string? Comment, int? SectionId = null, decimal? RetentionQuantity = null, string? RetentionQuantityUnit = null);
public record ReturnTestToAnalystRequest(int TestOrderId, string? Reason);
// Seen: tick (true) or untick (false) one review exception for the signed-in reviewer.
public record SetReviewExceptionTickRequest(int SectionId, bool Seen, string? Comment);

// Sample-level review, reached by clicking a Sample's lifecycle badge in
// the Testing Workspace rather than a standalone Review page.
[ApiController]
[Route("api/samples/{id}/review")]
[Authorize(Policy = PermissionConstants.SamplesReview)]
public class SampleReviewController : ControllerBase
{
    private readonly SampleReviewService _reviewService;
    private readonly IUserSectionScopeService _scopeService;

    private readonly IOosNotifier _oosNotifier;
    private readonly IReviewExceptionTickService _ticks;
    private readonly ILogger<SampleReviewController> _logger;

    public SampleReviewController(SampleReviewService reviewService, IUserSectionScopeService scopeService,
        IOosNotifier oosNotifier, IReviewExceptionTickService ticks, ILogger<SampleReviewController> logger)
    {
        _ticks = ticks;
        _reviewService = reviewService;
        _scopeService = scopeService;
        _oosNotifier = oosNotifier;
        _logger = logger;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpPost("complete")]
    public async Task<IActionResult> Complete(int id, CompleteSampleReviewRequest request, CancellationToken ct = default)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        var oos = await _reviewService.CompleteReviewAsync(id, CurrentUserId, request.Password, request.Comment, ip,
            request.SectionId, request.RetentionQuantity, request.RetentionQuantityUnit, ct);
        if (oos is { Opened: true } opened)
            await OosPostCommitNotification.SendAsync(_oosNotifier.OpenedAsync, opened.InvestigationId, _logger, ct);
        else if (oos is { PhaseTwoStarted: true } phaseTwo)
            await OosPostCommitNotification.SendAsync(_oosNotifier.PhaseTwoStartedAsync, phaseTwo.InvestigationId, _logger, ct);
        if (oos is { ExcursionOpened: true, ExcursionId: int excursionId })
            await OosPostCommitNotification.SendAsync(_oosNotifier.OpenedAsync, excursionId, _logger, ct);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    // Returns one test order on this sample to the analyst for revision
    // (count tests only - see SampleReviewService.ReturnToAnalystAsync). The
    // `id` route param (sample id) isn't needed by the service itself
    // (the transition is entirely TestOrderId-scoped, including reverting
    // the parent Sample's own status if needed) - kept on this route
    // because that's where a reviewer actually reaches this action from
    // (SampleSummaryDialog.tsx's per-test view).
    [HttpPost("return-test")]
    public async Task<IActionResult> ReturnTestToAnalyst(int id, ReturnTestToAnalystRequest request)
    {
        await _scopeService.EnsureTestOrderAccessAsync(CurrentUserId, request.TestOrderId);
        var result = await _reviewService.ReturnToAnalystAsync(request.TestOrderId, CurrentUserId, request.Reason);
        return Ok(ApiResponse<object>.Ok(result));
    }

    // The section's review exceptions with the signed-in reviewer's own "Seen" ticks (404 outside the reviewer's sections).
    [HttpGet("exceptions")]
    public async Task<IActionResult> GetExceptions(int id, [FromQuery] int sectionId, CancellationToken ct = default)
    {
        var result = await _ticks.GetAsync(id, sectionId, CurrentUserId, ct);
        return Ok(ApiResponse<ReviewExceptionListDto>.Ok(result));
    }

    // Ticks or unticks one exception for the signed-in reviewer.
    [HttpPut("exceptions/{key}/tick")]
    public async Task<IActionResult> SetExceptionTick(int id, string key, SetReviewExceptionTickRequest request, CancellationToken ct = default)
    {
        var result = await _ticks.SetAsync(id, request.SectionId, key, CurrentUserId, request.Seen, request.Comment, ct);
        return Ok(ApiResponse<ReviewExceptionTickDto>.Ok(result));
    }
}
