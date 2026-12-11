using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/reports/saved/{id:int}/schedules")]
[Authorize(Policy = PermissionConstants.ReportsBuild)]
public sealed class ReportSchedulesController(ReportScheduleService service) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(int id, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<IReadOnlyList<ReportScheduleDto>>.Ok(await service.ListAsync(userId, id, ct)));
    }

    [HttpPost]
    public async Task<IActionResult> Create(int id, SaveReportScheduleRequest request, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportScheduleDto>.Ok(await service.CreateAsync(userId, id, request, ct)));
    }

    [HttpPut("{scheduleId:int}")]
    public async Task<IActionResult> Update(
        int id, int scheduleId, UpdateReportScheduleRequest request, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportScheduleDto>.Ok(await service.UpdateAsync(userId, id, scheduleId, request, ct)));
    }

    [HttpDelete("{scheduleId:int}")]
    public async Task<IActionResult> Delete(int id, int scheduleId, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        await service.DeleteAsync(userId, id, scheduleId, ct);
        return Ok(ApiResponse<object?>.Ok(null));
    }

    [HttpPost("{scheduleId:int}/resume")]
    public async Task<IActionResult> Resume(int id, int scheduleId, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportScheduleDto>.Ok(await service.ResumeAsync(userId, id, scheduleId, ct)));
    }

    private bool TryGetUserId(out int userId) =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out userId) && userId > 0;
}
