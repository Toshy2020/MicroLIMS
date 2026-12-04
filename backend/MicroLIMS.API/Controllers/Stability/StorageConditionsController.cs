using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Stability;

[ApiController]
[Route("api/stability/storage-conditions")]
[Authorize]
public sealed class StorageConditionsController(StorageConditionService service) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    // Storage conditions form a site-wide catalog and have no section assignment.
    [HttpGet]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public async Task<IActionResult> List(CancellationToken cancellationToken) =>
        Ok(ApiResponse<List<StorageConditionResponse>>.Ok(await service.ListAsync(UserId, cancellationToken)));

    [HttpPost]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public async Task<IActionResult> Create(SaveStorageConditionRequest request, CancellationToken cancellationToken) =>
        Ok(ApiResponse<StorageConditionResponse>.Ok(await service.CreateAsync(UserId, request, cancellationToken)));

    [HttpPut("{id:int}")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public async Task<IActionResult> Update(int id, SaveStorageConditionRequest request, CancellationToken cancellationToken) =>
        Ok(ApiResponse<StorageConditionResponse>.Ok(await service.UpdateAsync(UserId, id, request, cancellationToken)));

    [HttpPatch("{id:int}/active")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public async Task<IActionResult> SetActive(int id, StorageConditionActiveRequest request, CancellationToken cancellationToken) =>
        Ok(ApiResponse<StorageConditionResponse>.Ok(await service.SetActiveAsync(UserId, id, request.IsActive, cancellationToken)));
}

public sealed record StorageConditionActiveRequest(bool IsActive);
