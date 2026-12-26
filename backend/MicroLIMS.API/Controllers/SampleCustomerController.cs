using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/samples/{id:int}/customer")]
[Authorize(Policy = PermissionConstants.SamplesCorrect)]
public sealed class SampleCustomerController(SampleCustomerService service) : ControllerBase
{
    [HttpPut]
    public async Task<IActionResult> Update(int id, ChangeSampleCustomerRequest request, CancellationToken ct = default)
    {
        var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);
        var outcome = await service.ChangeAsync(id, request, userId, HttpContext.Connection.RemoteIpAddress?.ToString(), ct);
        if (outcome.Waiting)
        {
            return StatusCode(StatusCodes.Status202Accepted, ApiResponse<object>.Ok(new
            {
                status = "Waiting",
                requestId = outcome.Request!.Id,
                deliveryWarning = outcome.Request.DeliveryWarning,
                request = outcome.Request
            }));
        }
        return Ok(ApiResponse<SampleCustomerDto>.Ok(outcome.Result!));
    }
}
