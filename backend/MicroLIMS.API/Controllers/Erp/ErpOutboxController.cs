using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Administrative and QA operations on the integration outbox (manual retry of Failed messages,
// QA-signed release of Held messages).
[ApiController]
[Route("api/erp/outbox")]
[Authorize]
public class ErpOutboxController : ControllerBase
{
    private readonly IntegrationOutboxDispatcher _dispatcher;
    private readonly ErpCorrectionService _corrections;

    public ErpOutboxController(IntegrationOutboxDispatcher dispatcher, ErpCorrectionService corrections)
    {
        _dispatcher = dispatcher;
        _corrections = corrections;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value, CultureInfo.InvariantCulture);

    [HttpPost("{id:long}/retry")]
    [Authorize(Policy = PermissionConstants.ErpConfigure)]
    public async Task<IActionResult> Retry(long id, CancellationToken ct)
    {
        var result = await _dispatcher.ManualRetryAsync(id, CurrentUserId, ct);
        return Ok(ApiResponse<ErpOutboxRetryDto>.Ok(result));
    }

    [HttpPost("{id:long}/release-hold")]
    [Authorize(Policy = PermissionConstants.ErpApproveCorrection)]
    public async Task<IActionResult> ReleaseHold(long id, [FromBody] ReleaseHeldOutboxMessageRequest request, CancellationToken ct)
    {
        var result = await _corrections.ReleaseHeldOutboxMessageAsync(
            id,
            CurrentUserId,
            request.QaUsername,
            request.QaPassword,
            request.Reason,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            ct);
        return Ok(ApiResponse<ErpOutboxReleaseDto>.Ok(result));
    }
}
