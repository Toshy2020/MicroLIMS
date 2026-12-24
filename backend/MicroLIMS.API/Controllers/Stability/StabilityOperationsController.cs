using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Stability;

[ApiController]
[Authorize]
[Route("api/stability")]
public sealed class StabilityOperationsController(ChamberService chambers, StabilityPlacementService placements,
    StabilityPullService pulls, StabilityDeviationService deviations, StabilityReminders reminders) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpPost("chambers/{equipmentId:int}/assignment")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> Assign(int equipmentId, AssignChamberRequest request, CancellationToken ct) =>
        RespondAsync(chambers.AssignAsync(equipmentId, request, UserId, ct));

    [HttpPost("protocols/{protocolId:int}/placements")]
    [Authorize(Policy = PermissionConstants.StabilityPull)]
    public Task<IActionResult> Place(int protocolId, PlaceStabilityRequest request, CancellationToken ct) =>
        RespondAsync(placements.PlaceAsync(protocolId, request, UserId, ct));

    [HttpGet("protocols/{protocolId:int}/inventory")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Inventory(int protocolId, CancellationToken ct) =>
        RespondAsync(placements.GetInventoryAsync(protocolId, UserId, ct));

    [HttpPost("placements/{placementId:int}/move")]
    [Authorize(Policy = PermissionConstants.StabilityPull)]
    public Task<IActionResult> Move(int placementId, MoveStabilityUnitsRequest request, CancellationToken ct) =>
        RespondAsync(placements.MoveUnitsAsync(placementId, request, UserId, ct));

    [HttpPost("pulls/{id:int}/pull")]
    [Authorize(Policy = PermissionConstants.StabilityPull)]
    public Task<IActionResult> Pull(int id, PullStabilityRequest request, CancellationToken ct) =>
        RespondAsync(pulls.PullAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("pulls/{id:int}/link-time-zero")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> LinkTimeZero(int id, LinkTimeZeroRequest request, CancellationToken ct) =>
        RespondAsync(pulls.LinkTimeZeroAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("pulls/{id:int}/replace-voided")]
    [Authorize(Policy = PermissionConstants.StabilityPull)]
    public Task<IActionResult> ReplaceVoided(int id, ReplaceVoidedPullRequest request, CancellationToken ct) =>
        RespondAsync(pulls.ReplaceVoidedAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("pulls/{id:int}/replace-time-zero")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> ReplaceTimeZero(int id, LinkTimeZeroRequest request, CancellationToken ct) =>
        RespondAsync(pulls.ReplaceTimeZeroAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("pulls/{id:int}/close-missed")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> CloseMissed(int id, CloseMissedPullRequest request, CancellationToken ct) =>
        RespondAsync(pulls.CloseMissedAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("chambers/excursions")]
    [Authorize(Policy = PermissionConstants.StabilityPull)]
    public Task<IActionResult> Excursion(ExcursionRequest request, CancellationToken ct) =>
        RespondAsync(deviations.RecordExcursionAsync(request, UserId, ct));

    [HttpGet("sections/{sectionId:int}/reminder")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Reminder(int sectionId, CancellationToken ct) =>
        RespondAsync(reminders.GetAsync(sectionId, UserId, ct));

    [HttpPut("sections/{sectionId:int}/reminder")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> SaveReminder(int sectionId, StabilityReminderRequest request, CancellationToken ct) =>
        RespondAsync(reminders.SaveAsync(sectionId, request, UserId, ct));

    private async Task<IActionResult> RespondAsync<T>(Task<T> result) => Ok(ApiResponse<T>.Ok(await result));
}
