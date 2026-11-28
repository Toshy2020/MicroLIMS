using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Receives inbound SAP QM messages over REST authenticated by ClientKey (X-Api-Key, ErpClient policy).
[ApiController]
[Route("api/erp/inbound")]
[Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ErpPolicy)]
public class ErpInboundController : ControllerBase
{
    private readonly ErpInboxService _inbox;

    public ErpInboundController(ErpInboxService inbox) => _inbox = inbox;

    [HttpPost]
    public async Task<IActionResult> Receive([FromBody] ErpInboundEnvelope request, CancellationToken ct)
    {
        var clientIdValue = User.FindFirst(ClientKeyDefaults.ClientIdClaim)?.Value;
        if (!int.TryParse(clientIdValue, NumberStyles.Integer, CultureInfo.InvariantCulture, out var clientId))
            return Unauthorized();

        var receipt = await _inbox.ReceiveAsync(clientId, request, IntegrationTransport.Rest, ct);
        return Ok(ApiResponse<ErpReceipt>.Ok(receipt));
    }
}
