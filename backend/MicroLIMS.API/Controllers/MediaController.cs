using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

public record PrepareMediaHttpRequest(
    int MaterialId, decimal TotalWeight, string TotalVolume,
    int AutoclaveEquipmentId, string AutoclaveProgram, string LoadType, decimal Temperature,
    int CycleTime, int CycleNumber, decimal Ph, DateTime ExpiryDate,
    List<MediaAdditiveInput>? Additives = null,
    CapturedValueInput? TotalWeightCapture = null,
    CapturedValueInput? PhCapture = null);

public record DecideMediaReleaseRequest(string Password, bool Approved, string? Comment);

public record MarkOutOfStockHttpRequest(string? Comment);

// Media Preparation module - the autoclave/cycle/pH grid. Nothing here
// is usable in routine testing until it also passes GPT.
[ApiController]
[Route("api/media")]
[Authorize(Policy = PermissionConstants.MediaPrepare)]
public class MediaController : ControllerBase
{
    private readonly MediaPreparationService _mediaPrep;
    private readonly MediaReleaseService _mediaRelease;
    private readonly MediaStorageService _mediaStorage;
    private readonly MediaSummaryService _summary;
    private readonly MediaExpiryService _expiry;
    private readonly IUserSectionScopeService _scopeService;

    public MediaController(MediaPreparationService mediaPrep, MediaReleaseService mediaRelease, MediaStorageService mediaStorage,
        MediaSummaryService summary, MediaExpiryService expiry, IUserSectionScopeService scopeService)
    {
        _scopeService = scopeService;
        _mediaPrep = mediaPrep;
        _mediaRelease = mediaRelease;
        _mediaStorage = mediaStorage;
        _summary = summary;
        _expiry = expiry;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    public async Task<IActionResult> GetAll() => Ok(ApiResponse<object>.Ok(await _mediaPrep.GetAllAsync((await _scopeService.GetReadableSectionIdsAsync(CurrentUserId)))));

    // Powers the Dashboard's Media Expiry panel.
    [HttpGet("expiring")]
    public async Task<IActionResult> GetExpiring([FromQuery] int withinDays = 7) =>
        Ok(ApiResponse<object>.Ok(await _expiry.GetExpiringAsync(withinDays, (await _scopeService.GetReadableSectionIdsAsync(CurrentUserId)))));

    [HttpGet("released")]
    public async Task<IActionResult> GetReleased([FromQuery] int? materialId, [FromQuery] bool includeExpired = false, [FromQuery] int? excludeId = null) =>
        Ok(ApiResponse<object>.Ok(await _mediaPrep.GetReleasedAsync(materialId, includeExpired, excludeId, (await _scopeService.GetReadableSectionIdsAsync(CurrentUserId)))));

    [HttpPost]
    public async Task<IActionResult> Prepare(PrepareMediaHttpRequest r) =>
        Ok(ApiResponse<object>.Ok(await _mediaPrep.PrepareAsync(new PrepareMediaRequest(
            r.MaterialId, r.TotalWeight, r.TotalVolume,
            r.AutoclaveEquipmentId, r.AutoclaveProgram, r.LoadType, r.Temperature,
            r.CycleTime, r.CycleNumber, r.Ph, r.ExpiryDate, CurrentUserId, r.Additives,
            r.TotalWeightCapture, r.PhCapture))));

    // Lots that passed evaluation and are waiting on a release signature.
    [HttpGet("awaiting-approval")]
    public async Task<IActionResult> GetAwaitingApproval() =>
        Ok(ApiResponse<object>.Ok(await _mediaRelease.GetAwaitingApprovalAsync((await _scopeService.GetReadableSectionIdsAsync(CurrentUserId)))));

    // The release gate itself - Section Head only, matching
    // CryovialController.Approve's restriction on the equivalent action.
    [HttpPost("{id}/release")]
    [Authorize(Policy = PermissionConstants.MediaRelease)]
    public async Task<IActionResult> DecideRelease(int id, DecideMediaReleaseRequest r)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id);
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        await _mediaRelease.DecideAsync(id, CurrentUserId, r.Password, r.Approved, r.Comment, ip);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    [HttpPost("{id}/mark-out-of-stock")]
    [Authorize(Policy = PermissionConstants.MediaPrepare)]
    public async Task<IActionResult> MarkOutOfStock(int id, [FromBody] MarkOutOfStockHttpRequest? request)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id);
        await _mediaPrep.MarkOutOfStockAsync(id, CurrentUserId, request?.Comment);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    [HttpGet("{id}/storage")]
    public async Task<IActionResult> GetStorageEntries(int id)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        return Ok(ApiResponse<object>.Ok(await _mediaStorage.GetStorageEntriesAsync(id)));
    }

    [HttpPost("{id}/storage")]
    public async Task<IActionResult> AddStorageEntry(int id, [FromBody] AddMediaStorageEntryRequest request)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id);
        return Ok(ApiResponse<object>.Ok(await _mediaStorage.AddStorageEntryAsync(id, CurrentUserId, request)));
    }

    [HttpPost("{id}/storage/{entryId}/move")]
    public async Task<IActionResult> MoveStorageEntry(int id, int entryId, [FromBody] MoveMediaStorageEntryRequest request)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id);
        return Ok(ApiResponse<object>.Ok(await _mediaStorage.MoveStorageEntryAsync(id, entryId, CurrentUserId, request)));
    }

    [HttpGet("{id}/summary")]
    public async Task<IActionResult> GetSummary(int id)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var summary = await _summary.GetSummaryAsync(id);
        if (summary is null) return NotFound(ApiResponse<object>.Fail($"Media lot {id} not found."));
        return Ok(ApiResponse<object>.Ok(summary));
    }

    [HttpGet("{id}/summary/pdf")]
    public async Task<IActionResult> GetSummaryPdf(int id)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var result = await _summary.GenerateSummaryPdfAsync(id);
        if (result is null) return NotFound(ApiResponse<object>.Fail($"Media lot {id} not found."));
        return File(result.Value.bytes, "application/pdf", $"{result.Value.fileNameStem}.pdf");
    }

    [HttpGet("{id}/summary/word")]
    public async Task<IActionResult> GetSummaryWord(int id)
    {
        await _scopeService.EnsureMediaAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var result = await _summary.GenerateSummaryWordAsync(id);
        if (result is null) return NotFound(ApiResponse<object>.Fail($"Media lot {id} not found."));
        return File(result.Value.bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", $"{result.Value.fileNameStem}.docx");
    }
}
