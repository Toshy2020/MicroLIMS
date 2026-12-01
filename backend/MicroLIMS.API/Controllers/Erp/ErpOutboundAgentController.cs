using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Extensions;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Serves queued ERP outbound messages to the on-site edge agent (X-Agent-Key, InstrumentAgent policy)
// and records written confirmations when Erp:Outbound:Transport is File / AgentFile.
[ApiController]
[Route("api/erp/outbound")]
[Authorize(AuthenticationSchemes = AgentKeyDefaults.Scheme, Policy = AgentKeyDefaults.Policy)]
[EnableRateLimiting(RateLimitingPolicies.Agent)]
public class ErpOutboundAgentController : ControllerBase
{
    private readonly ErpOutboundAgentService _agentService;

    public ErpOutboundAgentController(ErpOutboundAgentService agentService) =>
        _agentService = agentService;

    [HttpGet("next")]
    public async Task<IActionResult> GetNext(CancellationToken ct)
    {
        var agentCode = User.FindFirst(AgentKeyDefaults.AgentCodeClaim)?.Value;
        var next = await _agentService.GetNextAsync(agentCode, ct);
        return Ok(ApiResponse<ErpOutboundAgentMessageDto?>.Ok(next));
    }

    [HttpPost("{guid:guid}/written")]
    public async Task<IActionResult> ConfirmWritten(Guid guid, CancellationToken ct)
    {
        var agentCode = User.FindFirst(AgentKeyDefaults.AgentCodeClaim)?.Value;
        var result = await _agentService.ConfirmWrittenAsync(guid, agentCode, ct);
        return Ok(ApiResponse<ErpOutboundConfirmDto>.Ok(result));
    }
}
