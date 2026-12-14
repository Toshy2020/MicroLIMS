using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// Per-section review settings (review by exception). Section Head only (Review.Configure); the service
// narrows every call to the sections the caller may configure.
[ApiController]
[Route("api/review/settings")]
[Authorize(Policy = PermissionConstants.ReviewConfigure)]
public class ReviewSettingsController(ReviewSettingsService settings) : ControllerBase
{
    // NearExpiryDays: 1 to 365, or null to turn the near-expiry warning off. The version the form loaded
    // travels in the If-Match header (0 or absent when the section has no settings row yet).
    public sealed record SetReviewSettingsRequest(int? NearExpiryDays);

    [HttpGet("sections")]
    public async Task<IActionResult> GetSections(CancellationToken cancellationToken) =>
        Ok(ApiResponse<List<ConfigurableReviewSectionDto>>.Ok(await settings.GetSectionsAsync(CurrentUserId, cancellationToken)));

    [HttpGet("{sectionId:int}")]
    public async Task<IActionResult> Get(int sectionId, CancellationToken cancellationToken) =>
        Ok(ApiResponse<ReviewSettingsDto>.Ok(await settings.GetAsync(sectionId, CurrentUserId, cancellationToken)));

    [HttpPut("{sectionId:int}")]
    public async Task<IActionResult> Set(int sectionId, SetReviewSettingsRequest request, CancellationToken cancellationToken) =>
        Ok(ApiResponse<ReviewSettingsDto>.Ok(await settings.SetNearExpiryDaysAsync(
            sectionId, request.NearExpiryDays, RecordVersionMiddleware.ParseExpectedVersion(Request), CurrentUserId, cancellationToken)));

    private int CurrentUserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0");
}
