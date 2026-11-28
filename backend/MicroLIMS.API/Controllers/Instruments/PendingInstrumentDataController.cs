using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Instruments;

[ApiController]
[Route("api/instrument-data")]
[Authorize]
public class PendingInstrumentDataController : ControllerBase
{
    private readonly PendingInstrumentDataService _service;

    public PendingInstrumentDataController(PendingInstrumentDataService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
    private string? ClientIpAddress => HttpContext.Connection.RemoteIpAddress?.ToString();

    [HttpGet("pending")]
    [Authorize(Policy = PermissionConstants.InstrumentsRead)]
    public async Task<IActionResult> ListPending([FromQuery] int equipmentId, CancellationToken ct)
    {
        var items = await _service.ListPendingAsync(equipmentId, CurrentUserId, ct);
        return Ok(ApiResponse<IReadOnlyList<PendingIngestItemDto>>.Ok(items));
    }

    [HttpGet("{ingestVersionId:int}/propose/hplc/{runId:int}")]
    [Authorize(Policy = PermissionConstants.InstrumentsRead)]
    public async Task<IActionResult> ProposeHplc(int ingestVersionId, int runId, CancellationToken ct)
    {
        var rows = await _service.ProposeForHplcRunAsync(ingestVersionId, runId, CurrentUserId, ct);
        return Ok(ApiResponse<IReadOnlyList<ProposedExportRowDto>>.Ok(rows));
    }

    [HttpGet("{ingestVersionId:int}/propose/icp/{runId:int}")]
    [Authorize(Policy = PermissionConstants.InstrumentsRead)]
    public async Task<IActionResult> ProposeIcp(int ingestVersionId, int runId, CancellationToken ct)
    {
        var rows = await _service.ProposeForIcpRunAsync(ingestVersionId, runId, CurrentUserId, ct);
        return Ok(ApiResponse<IReadOnlyList<ProposedExportRowDto>>.Ok(rows));
    }

    [HttpPost("{ingestVersionId:int}/adopt/hplc/{runId:int}")]
    [Authorize(Policy = PermissionConstants.HplcOperate)]
    public async Task<IActionResult> AdoptHplc(
        int ingestVersionId,
        int runId,
        [FromBody] AdoptExportRequest request,
        CancellationToken ct)
    {
        var result = await _service.AdoptToHplcRunAsync(runId, ingestVersionId, request, CurrentUserId, ClientIpAddress, ct);
        return Ok(ApiResponse<AdoptExportResultDto>.Ok(result));
    }

    [HttpPost("{ingestVersionId:int}/adopt/icp/{runId:int}")]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsSubmitFrame)]
    public async Task<IActionResult> AdoptIcp(
        int ingestVersionId,
        int runId,
        [FromBody] AdoptExportRequest request,
        CancellationToken ct)
    {
        var result = await _service.AdoptToIcpRunAsync(runId, ingestVersionId, request, CurrentUserId, ClientIpAddress, ct);
        return Ok(ApiResponse<AdoptExportResultDto>.Ok(result));
    }
}
