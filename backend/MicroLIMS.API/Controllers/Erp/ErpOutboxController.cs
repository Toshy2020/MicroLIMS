using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Administrative operations on the integration outbox (manual retry of Failed messages).
[ApiController]
[Route("api/erp/outbox")]
[Authorize(Policy = PermissionConstants.ErpConfigure)]
public class ErpOutboxController : ControllerBase
{
    private readonly IntegrationOutboxDispatcher _dispatcher;

    public ErpOutboxController(IntegrationOutboxDispatcher dispatcher) =>
        _dispatcher = dispatcher;

    [HttpPost("{id:long}/retry")]
    public async Task<IActionResult> Retry(long id, CancellationToken ct)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value, CultureInfo.InvariantCulture);
        var result = await _dispatcher.ManualRetryAsync(id, userId, ct);
        return Ok(ApiResponse<ErpOutboxRetryDto>.Ok(result));
    }
}
