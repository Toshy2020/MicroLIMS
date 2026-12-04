using System.Security.Claims;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers.Stability;

[ApiController]
[Authorize]
[Route("api/stability/protocols/{protocolId:int}")]
public sealed class StabilityReportsController(StabilityResultsService results, StabilityReportService reports,
    StabilityReportAttachments attachments) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;
    private string? IpAddress => HttpContext.Connection.RemoteIpAddress?.ToString();

    [HttpGet("results")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Results(int protocolId, CancellationToken ct) =>
        RespondAsync(results.GetResultsAsync(protocolId, UserId, ct));

    [HttpGet("results/trend")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Trend(int protocolId, [FromQuery] string testCode, CancellationToken ct) =>
        RespondAsync(results.GetTrendAsync(protocolId, testCode, UserId, ct));

    [HttpGet("results/csv")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public async Task<IActionResult> Csv(int protocolId, CancellationToken ct) =>
        File(await results.ExportCsvAsync(protocolId, UserId, ct), "text/csv; charset=utf-8", $"stability-{protocolId}-results.csv");

    [HttpGet("report")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Report(int protocolId, CancellationToken ct) =>
        RespondAsync(reports.GetAsync(protocolId, UserId, ct));

    [HttpPost("report")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> CreateDraft(int protocolId, CancellationToken ct) =>
        RespondAsync(reports.CreateDraftAsync(protocolId, UserId, ct));

    [HttpPost("report/conclusion")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> SignConclusion(int protocolId, SignStabilityConclusionRequest request, CancellationToken ct) =>
        RespondAsync(reports.SignConclusionAsync(protocolId, request, UserId, ct, IpAddress));

    [HttpPost("report/approve")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> Approve(int protocolId, StabilityPasswordRequest request, CancellationToken ct) =>
        RespondAsync(reports.ApproveAsync(protocolId, request.Password, UserId, ct, IpAddress));

    [HttpGet("report/pdf")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public async Task<IActionResult> Pdf(int protocolId, CancellationToken ct) =>
        File(await reports.GetPdfAsync(protocolId, UserId, ct), "application/pdf", $"stability-{protocolId}-report.pdf");

    [HttpPost("report/attachments")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    [RequestSizeLimit(DiscussionAttachmentPolicy.MaxFileBytes + 1024 * 1024)]
    public async Task<IActionResult> UploadAttachment(int protocolId, IFormFile file, CancellationToken ct)
    {
        if (file.Length is <= 0 or > DiscussionAttachmentPolicy.MaxFileBytes)
            throw StabilityReportAttachments.InvalidAttachment();
        using var buffer = new MemoryStream((int)file.Length);
        await file.CopyToAsync(buffer, ct);
        return await RespondAsync(attachments.UploadAsync(protocolId, file.FileName, buffer.ToArray(), UserId, ct));
    }

    [HttpGet("report/attachments/{attachmentId:int}")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public async Task<IActionResult> DownloadAttachment(int protocolId, int attachmentId, CancellationToken ct)
    {
        var file = await attachments.DownloadAsync(protocolId, attachmentId, UserId, ct);
        return File(file.Bytes, file.ContentType, file.FileName);
    }

    private async Task<IActionResult> RespondAsync<T>(Task<T> result) => Ok(ApiResponse<T>.Ok(await result));
}
