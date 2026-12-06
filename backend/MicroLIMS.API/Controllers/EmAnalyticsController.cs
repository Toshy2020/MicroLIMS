using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Authorize]
[Route("api/em-analytics")]
public sealed class EmAnalyticsController(EmGradeService grades, EmAreaService areas, EmStateService state) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet("grades")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<List<EmGradeDto>> ListGrades(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        grades.ListAsync(page, pageSize, ct);

    [HttpPost("grades")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmGradeDto> CreateGrade(EmGradeInput input, CancellationToken ct = default) =>
        grades.SaveAsync(null, input, UserId, ct: ct);

    [HttpPut("grades/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmGradeDto> UpdateGrade(int id, EmGradeInput input, CancellationToken ct = default) =>
        grades.SaveAsync(id, input, UserId, ExpectedVersion(), ct);

    [HttpDelete("grades/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> DeleteGrade(int id, CancellationToken ct = default)
    {
        await grades.DeleteAsync(id, UserId, ExpectedVersion(), ct);
        return NoContent();
    }

    private uint ExpectedVersion() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.EmGradeVersionRequired, "A record version is required. Reload the record and try again.");

    [HttpPost("grades/mapping")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> MapGrades(IReadOnlyList<EmGradeMappingInput> input, CancellationToken ct = default)
    {
        await grades.MapGradesAsync(input, UserId, ct);
        return NoContent();
    }

    [HttpGet("areas")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<List<EmAreaDto>> ListAreas(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        areas.ListAsync(UserId, page, pageSize, ct);

    [HttpPost("areas")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmAreaDto> CreateArea(EmAreaInput input, CancellationToken ct = default) =>
        areas.CreateAsync(input, UserId, ct);

    [HttpGet("areas/{areaId:int}/drawings")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<List<EmDrawingDto>> ListDrawings(int areaId, int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        areas.ListDrawingsAsync(areaId, UserId, page, pageSize, ct);

    [HttpGet("areas/{areaId:int}/drawings/{version:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public async Task<IActionResult> ReadDrawing(int areaId, int version, CancellationToken ct = default)
    {
        var drawing = await areas.ReadDrawingAsync(areaId, version, UserId, ct);
        return File(drawing.Bytes, drawing.ContentType);
    }

    [HttpPost("areas/{areaId:int}/drawings")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    [RequestSizeLimit(EmAreaService.MaxDrawingBytes + 65536)]
    public async Task<EmDrawingDto> UploadDrawing(int areaId, IFormFile file, CancellationToken ct = default)
    {
        if (file.Length > EmAreaService.MaxDrawingBytes)
            throw new BusinessRuleException(MessageCodes.EmDrawingSize, "The drawing must be no larger than 20 MB.");
        using var buffer = new MemoryStream((int)file.Length);
        await file.CopyToAsync(buffer, ct);
        return await areas.UploadAsync(areaId, buffer.ToArray(), UserId, ct);
    }

    [HttpPost("areas/{areaId:int}/markers")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmMarkerDto> CreateMarker(int areaId, EmMarkerInput input, CancellationToken ct = default) =>
        areas.SaveMarkerAsync(areaId, null, input, UserId, ct);

    [HttpPut("areas/{areaId:int}/markers/{markerId:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmMarkerDto> UpdateMarker(int areaId, int markerId, EmMarkerInput input, CancellationToken ct = default) =>
        areas.SaveMarkerAsync(areaId, markerId, input, UserId, ct);

    [HttpPost("areas/{areaId:int}/drawings/{version:int}/confirm-markers")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> ConfirmMarkers(int areaId, int version, CancellationToken ct = default)
    {
        await areas.ConfirmMarkersAsync(areaId, version, UserId, ct);
        return NoContent();
    }

    [HttpGet("areas/{areaId:int}/state")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<EmAreaState> GetAreaState(int areaId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
        state.GetAreaStateAsync(areaId, from, to, UserId, ct);

    [HttpGet("rooms/{roomId:int}/panel")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<EmRoomPanel> GetRoomPanel(int roomId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
        state.GetRoomPanelAsync(roomId, from, to, UserId, ct);
}
