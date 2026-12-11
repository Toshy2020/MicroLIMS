using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/reports/saved")]
[Authorize(Policy = PermissionConstants.ReportsBuild)]
public sealed class SavedReportsController(SavedReportService service) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportListResponse>.Ok(await service.ListAsync(userId, ct)));
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.GetAsync(userId, id, ct)));
    }

    [HttpPost]
    public async Task<IActionResult> Create(SaveReportRequest request, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.CreateAsync(userId, request, ct)));
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, UpdateSavedReportRequest request, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.UpdateAsync(userId, id, request, ct)));
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        await service.DeleteAsync(userId, id, ct);
        return Ok(ApiResponse<object?>.Ok(null));
    }

    [HttpPost("{id:int}/copy")]
    public async Task<IActionResult> Copy(
        int id,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CopySavedReportRequest? request = null,
        CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.CopyAsync(userId, id, request, ct)));
    }

    [HttpPost("{id:int}/share")]
    [Authorize(Policy = PermissionConstants.ReportsShare)]
    public async Task<IActionResult> Share(int id, ShareSavedReportRequest request, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.ShareAsync(userId, id, request, ct)));
    }

    [HttpPost("{id:int}/unshare")]
    public async Task<IActionResult> Unshare(
        int id,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] UnshareSavedReportRequest? request = null,
        CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<SavedReportDto>.Ok(await service.UnshareAsync(userId, id, request, ct)));
    }

    [HttpPost("{id:int}/preview")]
    public async Task<IActionResult> Preview(int id, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportRunResult>.Ok(await service.PreviewAsync(userId, id, ct)));
    }

    [HttpPost("{id:int}/export")]
    [Authorize(Policy = PermissionConstants.DataExport)]
    public async Task<IActionResult> Export(int id, [FromQuery] string format, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        var file = await service.ExportAsync(userId, id, format, ct);
        return File(file.Content, file.ContentType, file.FileName);
    }

    private bool TryGetUserId(out int userId) =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out userId) && userId > 0;
}
