using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/reports/snapshots")]
[Authorize]
public sealed class ReportSnapshotsController(ReportSnapshotService service) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct = default)
    {
        if (!TryGetUserId(out var userId)) return Forbid();
        return Ok(ApiResponse<ReportSnapshotDto>.Ok(await service.GetAsync(userId, id, ct)));
    }

    private bool TryGetUserId(out int userId) =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out userId) && userId > 0;
}
