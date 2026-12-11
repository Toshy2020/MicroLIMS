using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/reports")]
[Authorize(Policy = PermissionConstants.ReportsBuild)]
public sealed class ReportsBuilderController(
    ReportDatasetRegistry datasets, ReportRunner runner, ReportExportService exports) : ControllerBase
{
    [HttpGet("datasets")]
    public IActionResult Datasets() => Ok(ApiResponse<IReadOnlyList<ReportDatasetInfo>>.Ok(datasets.List()));

    [HttpPost("preview")]
    public async Task<IActionResult> Preview(ReportSpec spec, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportRunResult>.Ok(await runner.PreviewAsync(spec, userId, ct)));
    }

    [HttpPost("export")]
    [Authorize(Policy = PermissionConstants.DataExport)]
    public async Task<IActionResult> Export(ReportSpec spec, [FromQuery] string format, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        var file = await exports.ExportAsync(spec, format, userId, ct);
        return File(file.Content, file.ContentType, file.FileName);
    }

    private bool TryGetUserId(out int userId) =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out userId) && userId > 0;
}
