using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

[ApiController]
[Route("api/erp")]
[Authorize]
public sealed class ErpMonitorController(
    ErpMonitorService monitor, ErpInboxService inbox, ErpFinalDecisionHook decisions,
    IUserSectionScopeService sections) : ControllerBase
{
    private int CurrentUserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
        ? id : throw new UnauthorizedAccessException("User identity claim missing or invalid.");

    [HttpGet("inbox")]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> ListInbox([FromQuery] ErpMonitorFilter filter, IntegrationInboxStatus? status,
        CancellationToken ct = default) =>
        Ok(ApiResponse<PagedResult<ErpMonitorRow>>.Ok(await monitor.ListInboxAsync(CurrentUserId, filter, status, ct)));

    [HttpGet("outbox")]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> ListOutbox([FromQuery] ErpMonitorFilter filter, IntegrationOutboxStatus? status,
        CancellationToken ct = default) =>
        Ok(ApiResponse<PagedResult<ErpMonitorRow>>.Ok(await monitor.ListOutboxAsync(CurrentUserId, filter, status, ct)));

    [HttpGet("inbox/{id:long}/payload")]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> InboxPayload(long id, CancellationToken ct = default) =>
        Ok(ApiResponse<ErpMonitorPayload>.Ok(await monitor.GetPayloadAsync(true, id, CurrentUserId, ct)));

    [HttpGet("outbox/{id:long}/payload")]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> OutboxPayload(long id, CancellationToken ct = default) =>
        Ok(ApiResponse<ErpMonitorPayload>.Ok(await monitor.GetPayloadAsync(false, id, CurrentUserId, ct)));

    [HttpPost("inbox/{id:long}/reprocess")]
    [Authorize(Policy = PermissionConstants.ErpConfigure)]
    public async Task<IActionResult> Reprocess(long id, CancellationToken ct = default)
    {
        await monitor.RequireInboxAccessAsync(id, CurrentUserId, ct);
        return Ok(ApiResponse<ErpReceipt>.Ok(await inbox.ReprocessAsync(id, CurrentUserId, ct)));
    }

    [HttpGet("samples/{sampleId:int}/unmapped-results")]
    [Authorize(Policy = PermissionConstants.ErpMonitor)]
    public async Task<IActionResult> UnmappedResults(int sampleId, CancellationToken ct = default)
    {
        await sections.EnsureSampleAccessAsync(CurrentUserId, sampleId, ct, SectionAccess.Read);
        return Ok(ApiResponse<IReadOnlyList<UnmappedErpResult>>.Ok(await decisions.GetUnmappedResultsAsync(sampleId, ct)));
    }
}
