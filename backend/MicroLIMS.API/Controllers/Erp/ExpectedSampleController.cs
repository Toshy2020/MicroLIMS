using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

[ApiController]
[Route("api/erp/expected-samples")]
[Authorize]
public sealed class ExpectedSampleController(ExpectedSampleService expectedSamples) : ControllerBase
{
    private int CurrentUserId =>
        int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            ? userId
            : throw new UnauthorizedAccessException("User identity claim missing or invalid.");

    [HttpGet]
    [Authorize(Policy = PermissionConstants.SamplesReceiveOwnLab)]
    public async Task<IActionResult> List(CancellationToken ct = default, int page = 1, int pageSize = 25) =>
        Ok(ApiResponse<object>.Ok(await expectedSamples.ListAsync(CurrentUserId, page, pageSize, ct)));

    [HttpPost("{id:int}/receive")]
    [Authorize(Policy = PermissionConstants.SamplesReceiveOwnLab)]
    public async Task<IActionResult> Receive(int id, ReceiveFromExpectedRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<object>.Ok(await expectedSamples.ReceiveAsync(id, request, CurrentUserId, ct)));
}
