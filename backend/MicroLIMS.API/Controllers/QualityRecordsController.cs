using System.Text.Json;
using MicroLIMS.Application.Helpers;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/quality")]
public class QualityRecordsController(QualityRecordCore core, QualityLinkService links,
    QualityAttachmentService attachments, QualityCommentService comments,
    QualityQueryService queries, QualityReportBuilder reportBuilder) : ControllerBase
{
    private int Actor => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0",
        System.Globalization.CultureInfo.InvariantCulture);

    [HttpGet("records")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> ListRecords(
        [FromQuery] QualityRecordType? type = null,
        [FromQuery] string? status = null,
        [FromQuery] int? classificationId = null,
        [FromQuery] int? sectionId = null,
        [FromQuery] int? ownerUserId = null,
        [FromQuery] bool? overdue = null,
        [FromQuery] DateTime? from = null,
        [FromQuery] DateTime? to = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        CancellationToken ct = default) =>
        Ok(ApiResponse<PagedResult<QualityRecordListItemDto>>.Ok(
            await queries.ListAsync(new QualityRecordFilter(type, status, classificationId, sectionId,
                ownerUserId, overdue, from, to, page, pageSize), Actor, ct)));

    [HttpGet("records/{id:int}")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetRecordDetail(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<QualityRecordDetailDto>.Ok(await queries.GetDetailAsync(id, Actor, ct)));

    [HttpGet("records/{id:int}/pdf")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetRecordPdf(int id, CancellationToken ct = default)
    {
        var (fileName, bytes) = await reportBuilder.GeneratePdfAsync(id, Actor, ct);
        return File(bytes, "application/pdf", fileName);
    }

    [HttpGet("trends")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetTrends(
        [FromQuery] string groupBy = "type",
        [FromQuery] DateTime? from = null,
        [FromQuery] DateTime? to = null,
        [FromQuery] int repeatWindowDays = 90,
        CancellationToken ct = default) =>
        Ok(ApiResponse<QualityTrendReportDto>.Ok(await queries.GetTrendsAsync(groupBy, from, to, repeatWindowDays, Actor, ct)));

    [HttpGet("~/api/quality-records/trends/export")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> ExportTrends(
        [FromServices] DataExportAuditService exportAudit,
        [FromServices] TimeProvider time,
        [FromQuery] string groupBy = "type",
        [FromQuery] DateTime? from = null,
        [FromQuery] DateTime? to = null,
        [FromQuery] int repeatWindowDays = 90,
        CancellationToken cancellationToken = default)
    {
        var report = await queries.GetTrendsAsync(groupBy, from, to, repeatWindowDays, Actor, cancellationToken);
        var rowCount = report.Groups.Count + report.RepeatCauses.Count;
        if (rowCount > CsvExport.MaxRows)
            throw new InvalidOperationException("This report exceeds the 10,000-row export limit. Narrow the date range and try again.");

        var rows = report.Groups.Select<QualityTrendGroupDto, object?[]>(g =>
            ["Group", g.Key, g.Label, g.TotalCount, g.OpenCount, g.ClosedCount, g.CancelledCount,
                g.RejectedCount, g.AverageTimeToCloseDays, g.OnTimeRate, g.CapaEffectivenessRate,
                null, null, null, null, null, null, null, null, null])
            .Concat(report.RepeatCauses.Select<QualityRepeatCauseDto, object?[]>(r =>
                ["Repeat cause", null, null, null, null, null, null, null, null, null, null,
                    r.CauseCategoryId, r.CauseCategoryName, r.TargetType.ToString(), r.TargetId, r.TargetLabel,
                    r.OccurrenceCount, r.FirstRaisedAtUtc, r.LastRaisedAtUtc, string.Join("; ", r.RecordNumbers)]));
        var csv = CsvExport.Encode(
            ["Row Type", "Group Key", "Group", "Total", "Open", "Closed", "Cancelled", "Rejected",
                "Average Days to Close", "On-Time Rate", "CAPA Effectiveness Rate", "Cause Category ID", "Cause",
                "Target Type", "Target ID", "Target", "Occurrences", "First Raised UTC", "Last Raised UTC", "Record Numbers"],
            rows);
        var filters = JsonSerializer.Serialize(new { report.GroupBy, report.FromUtc, report.ToUtc, report.RepeatWindowDays });
        await exportAudit.LogExportAsync(Actor, filters, rowCount, "QualityTrendsCsv", cancellationToken);
        return File(csv, "text/csv", $"microlims-quality-trends-{time.GetUtcNow():yyyyMMdd-HHmmss}.csv");
    }

    [HttpGet("dashboard")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetDashboard(CancellationToken ct = default) =>
        Ok(ApiResponse<QualityDashboardDto>.Ok(await queries.GetDashboardAsync(Actor, ct)));

    [HttpGet("qa-availability")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetQaAvailability(CancellationToken ct = default) =>
        Ok(ApiResponse<QaAvailabilityDto>.Ok(await queries.GetQaAvailabilityAsync(ct)));

    [HttpGet("{id:int}")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> GetById(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<QualityRecordDto>.Ok(await core.ReadDtoAsync(id, Actor, ct)));

    [HttpPost("{id:int}/links")]
    [Authorize(Policy = PermissionConstants.QualityRaise)]
    public async Task<IActionResult> AddLink(int id, QualityLinkRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<QualityLinkDto>.Ok(await links.AddAsync(id, request.TargetType, request.TargetId, Actor, Version(), ct)));

    [HttpDelete("{id:int}/links/{linkId:int}")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> RemoveLink(int id, int linkId, CancellationToken ct = default)
    {
        await links.RemoveAsync(id, linkId, Actor, Version(), ct);
        return NoContent();
    }

    [HttpGet("{id:int}/links")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> ResolveLinks(int id, int offset = 0, int pageSize = 25, CancellationToken ct = default) =>
        Ok(ApiResponse<PagedResult<QualityLinkDto>>.Ok(await links.ResolvePagedAsync(id, Actor, offset, pageSize, ct)));

    [HttpGet("for/{type}/{targetId:int}")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> ForTarget(QualityLinkTargetType type, int targetId, int offset = 0,
        int pageSize = 25, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<QualityRecordRefDto>>.Ok(await links.ForTargetAsync(type, targetId, Actor, offset, pageSize, ct)));

    [HttpPost("{id:int}/attachments")]
    [Authorize(Policy = PermissionConstants.QualityRaise)]
    [RequestSizeLimit(DiscussionAttachmentPolicy.MaxFileBytes + 1024 * 1024)]
    public async Task<IActionResult> UploadAttachment(int id, IFormFile file, CancellationToken ct = default)
    {
        var version = Version();
        if (file.Length is <= 0 or > DiscussionAttachmentPolicy.MaxFileBytes)
            throw QualityAttachmentService.InvalidAttachment();
        using var buffer = new MemoryStream((int)file.Length);
        await file.CopyToAsync(buffer, ct);
        return Ok(ApiResponse<QualityAttachmentDto>.Ok(
            await attachments.UploadAsync(id, version, file.FileName, buffer.ToArray(), Actor, ct)));
    }

    [HttpGet("{id:int}/attachments/{attachmentId:int}")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> DownloadAttachment(int id, int attachmentId, CancellationToken ct = default)
    {
        var content = await attachments.GetContentAsync(id, attachmentId, Actor, ct);
        Response.Headers["X-Quality-Attachment-Voided"] = content.IsVoided ? "true" : "false";
        return File(content.Bytes, content.ContentType, content.FileName);
    }

    [HttpPost("{id:int}/attachments/{attachmentId:int}/void")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> VoidAttachment(int id, int attachmentId, VoidQualityAttachmentRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<QualityAttachmentDto>.Ok(await attachments.VoidAsync(id, attachmentId, Version(), request.Reason, Actor, ct)));

    [HttpPost("{id:int}/comments")]
    [Authorize(Policy = PermissionConstants.QualityRaise)]
    public async Task<IActionResult> AddComment(int id, AddQualityCommentRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<QualityCommentDto>.Ok(await comments.AddAsync(id, Version(), request.Text, Actor, ct)));

    [HttpGet("{id:int}/comments")]
    [Authorize(Policy = PermissionConstants.QualityView)]
    public async Task<IActionResult> ListComments(int id, int offset = 0, int pageSize = 25, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<QualityCommentDto>>.Ok(await comments.ListAsync(id, Actor, offset, pageSize, ct)));

    private uint Version() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.QualityVersionRequired, "An If-Match quality record version is required.");
}
