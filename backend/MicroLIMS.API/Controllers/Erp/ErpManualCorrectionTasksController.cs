using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Lists and closes manual SAP correction tasks created when QA approves a post-decision correction.
[ApiController]
[Route("api/erp/manual-correction-tasks")]
[Authorize]
public class ErpManualCorrectionTasksController : ControllerBase
{
    private readonly ErpCorrectionService _corrections;
    private readonly ErpMonitorService _monitor;

    public ErpManualCorrectionTasksController(ErpCorrectionService corrections, ErpMonitorService monitor)
    {
        _corrections = corrections;
        _monitor = monitor;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value, CultureInfo.InvariantCulture);

    [HttpGet]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> List(
        [FromQuery] bool? openOnly = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default)
    {
        var sampleIds = await _monitor.ReadableSampleIdsAsync(CurrentUserId, ct);
        var tasks = await _corrections.ListManualCorrectionTasksAsync(openOnly, page, pageSize, ct, sampleIds);
        return Ok(ApiResponse<IReadOnlyList<ErpManualCorrectionTaskDto>>.Ok(tasks));
    }

    [HttpPost("{id:int}/close")]
    [Authorize(Policy = PermissionConstants.ErpApproveCorrection)]
    public async Task<IActionResult> Close(int id, [FromBody] CloseManualCorrectionTaskRequest request, CancellationToken ct = default)
    {
        await _monitor.RequireTaskAccessAsync(id, CurrentUserId, ct);
        var task = await _corrections.CloseManualCorrectionTaskAsync(id, CurrentUserId, request.Comment, ct);
        return Ok(ApiResponse<ErpManualCorrectionTaskDto>.Ok(task));
    }
}
