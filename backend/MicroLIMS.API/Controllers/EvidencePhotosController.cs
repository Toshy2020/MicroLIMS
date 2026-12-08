using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/evidence-photos")]
[Authorize]
public class EvidencePhotosController : ControllerBase
{
    private readonly EvidencePhotoService _service;

    public EvidencePhotosController(EvidencePhotoService service)
    {
        _service = service;
    }

    private int CurrentUserId =>
        int.TryParse(User?.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;

    [HttpGet]
    public async Task<IActionResult> GetAll(
        [FromQuery] string targetType,
        [FromQuery] int? targetId,
        [FromQuery] int? testOrderId,
        [FromQuery] string? stepName,
        [FromQuery] int? sampleLocationId,
        [FromQuery] string? plateKey,
        CancellationToken ct = default)
    {
        var target = ParseTarget(targetType, targetId, testOrderId, stepName, sampleLocationId, plateKey);
        var photos = await _service.ListAsync(target, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(photos));
    }

    [HttpGet("sample/{sampleId:int}")]
    public async Task<IActionResult> GetForSample(int sampleId, CancellationToken ct = default)
    {
        var photos = await _service.ListForSampleAsync(sampleId, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(photos));
    }

    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    [HttpPost]
    [RequestSizeLimit(31_457_280)]
    public async Task<IActionResult> Upload(
        IFormFile? file,
        [FromForm] string targetType,
        [FromForm] int? targetId,
        [FromForm] int? testOrderId,
        [FromForm] string? stepName,
        [FromForm] int? sampleLocationId,
        [FromForm] string? plateKey,
        [FromForm] string? caption,
        [FromForm] string? deviceCapturedAtText,
        [FromForm] string? addedLaterReason,
        CancellationToken ct = default)
    {
        var target = ParseTarget(targetType, targetId, testOrderId, stepName, sampleLocationId, plateKey);

        byte[] content = Array.Empty<byte>();
        if (file is not null && file.Length > 0)
        {
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            content = ms.ToArray();
        }

        var result = await _service.UploadAsync(
            target,
            content,
            file?.FileName ?? string.Empty,
            file?.ContentType ?? string.Empty,
            caption,
            deviceCapturedAtText,
            addedLaterReason,
            CurrentUserId,
            ct);

        return Ok(ApiResponse<object>.Ok(result));
    }

    [HttpGet("{id:int}/display")]
    public async Task<IActionResult> GetDisplay(int id, CancellationToken ct = default)
    {
        var (bytes, contentType) = await _service.GetDisplayAsync(id, CurrentUserId, ct);
        if (Response is not null)
            Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(bytes, contentType);
    }

    [HttpGet("{id:int}/thumb")]
    public async Task<IActionResult> GetThumb(int id, CancellationToken ct = default)
    {
        var (bytes, contentType) = await _service.GetThumbAsync(id, CurrentUserId, ct);
        if (Response is not null)
            Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(bytes, contentType);
    }

    [HttpGet("{id:int}/original")]
    public async Task<IActionResult> GetOriginal(int id, CancellationToken ct = default)
    {
        var (bytes, contentType, fileName) = await _service.GetOriginalAsync(id, CurrentUserId, ct);
        if (Response is not null)
        {
            Response.Headers["Content-Disposition"] = $"attachment; filename=\"{Uri.EscapeDataString(fileName)}\"";
            Response.Headers["X-Content-Type-Options"] = "nosniff";
        }
        return File(bytes, contentType);
    }

    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    [HttpPost("{id:int}/void")]
    public async Task<IActionResult> Void(int id, VoidEvidencePhotoRequest request, CancellationToken ct = default)
    {
        var result = await _service.VoidAsync(id, request?.Reason ?? string.Empty, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(result));
    }

    private static PhotoTarget ParseTarget(
        string? targetType,
        int? targetId,
        int? testOrderId,
        string? stepName,
        int? sampleLocationId,
        string? plateKey)
    {
        var kind = (targetType ?? string.Empty).Trim().ToLowerInvariant();
        return kind switch
        {
            "countreading" or "count_reading" when targetId is int cid && cid > 0
                => new PhotoTarget.CountReading(cid),
            "stepresult" or "step_result" when targetId is int srid && srid > 0
                => new PhotoTarget.StepResult(srid),
            "location" when (targetId ?? sampleLocationId) is int lid && lid > 0
                => new PhotoTarget.Location(lid, stepName),
            "mediachallenge" or "media_challenge" when targetId is int mcid && mcid > 0
                => new PhotoTarget.MediaChallenge(mcid),
            "pending" when (testOrderId ?? targetId) is int oid && oid > 0 && !string.IsNullOrWhiteSpace(stepName)
                => new PhotoTarget.Pending(oid, stepName, sampleLocationId, plateKey),
            _ => throw new BusinessRuleException(
                MessageCodes.EvidencePhotoInvalidTarget,
                "The evidence photo target is invalid or incomplete.")
        };
    }
}
