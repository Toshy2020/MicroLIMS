using System.Security.Claims;
using System.Text.Json;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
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
public sealed class EmAnalyticsController(EmGradeService grades, EmAreaService areas, EmStateService state,
    EmSeasonService seasons, EmTrendRuleService rules, EmTrendService trends, EmFloraService flora) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet("seasons")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<List<EmSeasonDto>> ListSeasons(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        seasons.ListAsync(UserId, page, pageSize, ct);

    [HttpPost("seasons")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmSeasonDto> CreateSeason(EmSeasonInput input, CancellationToken ct = default) =>
        seasons.SaveAsync(null, input, UserId, ct: ct);

    [HttpPut("seasons/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmSeasonDto> UpdateSeason(int id, EmSeasonInput input, CancellationToken ct = default) =>
        seasons.SaveAsync(id, input, UserId, TrendVersion(), ct);

    [HttpDelete("seasons/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> DeleteSeason(int id, CancellationToken ct = default)
    {
        await seasons.DeleteAsync(id, UserId, TrendVersion(), ct);
        return NoContent();
    }

    [HttpGet("rules")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<List<EmRuleDto>> ListRules(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        rules.ListAsync(UserId, page, pageSize, ct);

    [HttpGet("rules/{id:int}/versions")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<List<EmRuleVersionDto>> ListRuleVersions(int id, int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        rules.VersionsAsync(id, UserId, page, pageSize, ct);

    [HttpPost("rules")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmRuleDto> CreateRule(EmRuleCreate input, CancellationToken ct = default) =>
        rules.CreateAsync(input, UserId, ct);

    [HttpPut("rules/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmRuleDto> EditRule(int id, EmRuleEdit input, CancellationToken ct = default) =>
        rules.EditAsync(id, input, UserId, TrendVersion(), ct);

    [HttpDelete("rules/{id:int}")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> DeleteRule(int id, CancellationToken ct = default)
    {
        await rules.EditAsync(id, new(false, null), UserId, TrendVersion(), ct);
        return NoContent();
    }

    [HttpGet("trends")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<IReadOnlyList<EmTrendBucket>> GetTrends([FromQuery] EmTrendQuery query, CancellationToken ct = default) =>
        trends.GetTrendAsync(query, UserId, ct);

    [HttpGet("flora")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<EmFloraReport> GetFlora(int? roomId, int? gradeId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
        flora.GetFloraAsync(roomId, gradeId, from, to, UserId, ct);

    [HttpGet("trends/export")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public async Task<IActionResult> ExportTrends([FromQuery] EmTrendQuery query, [FromServices] DataExportAuditService audit,
        [FromServices] TimeProvider time, CancellationToken ct = default)
    {
        var rows = await trends.GetTrendAsync(query, UserId, ct, forExport: true);
        var csv = CsvExport.Encode(["Group", "Period start", "Season", "Samples", "Alert or above", "Action or above",
            "Growth", "Recovery rate percent"], rows.Select<EmTrendBucket, object?[]>(r =>
            [r.Group, r.PeriodStart.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), r.Season,
             r.SampleCount, r.AlertCount, r.ActionCount, r.GrowthCount, r.RecoveryRatePercent]));
        await audit.LogExportAsync(UserId, JsonSerializer.Serialize(query), rows.Count, "EmTrendsCsv", ct);
        return File(csv, "text/csv", $"microlims-em-trends-{time.GetUtcNow():yyyyMMdd-HHmmss}.csv");
    }

    [HttpGet("flora/export")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public async Task<IActionResult> ExportFlora(int? roomId, int? gradeId, DateOnly from, DateOnly to,
        [FromServices] DataExportAuditService audit, [FromServices] TimeProvider time, CancellationToken ct = default)
    {
        var report = await flora.GetFloraAsync(roomId, gradeId, from, to, UserId, ct, forExport: true);
        var count = report.Groups.Sum(g => g.Links.Count);
        var csv = CsvExport.Encode(["Level", "Identity", "Count", "Isolate ID", "Sample ID", "Note"],
            report.Groups.SelectMany(g => g.Links.Select<EmFloraLink, object?[]>(l =>
                [g.Level, g.Name, g.Count, l.IsolateId, l.SampleId, report.Note])));
        await audit.LogExportAsync(UserId, JsonSerializer.Serialize(new { roomId, gradeId, from, to }), count, "EmFloraCsv", ct);
        return File(csv, "text/csv", $"microlims-em-flora-{time.GetUtcNow():yyyyMMdd-HHmmss}.csv");
    }

    private uint TrendVersion() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.EmTrendVersionRequired, "A record version is required. Reload the record and try again.");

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

    [HttpGet("grades/mapping")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public Task<EmGradeMappingStatus> GetGradeMapping(CancellationToken ct = default) =>
        grades.GetMappingStatusAsync(ct);

    [HttpPost("grades/mapping")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsConfigure)]
    public async Task<IActionResult> MapGrades(IReadOnlyList<EmGradeMappingInput> input, CancellationToken ct = default)
    {
        await grades.MapGradesAsync(input, UserId, ct);
        return NoContent();
    }

    [HttpGet("targets")]
    [Authorize(Policy = PermissionConstants.EmAnalyticsView)]
    public Task<EmTargetsDto> GetTargets(CancellationToken ct = default) =>
        areas.GetTargetsAsync(UserId, ct);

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
