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
[Route("api/balance-checks")]
public class BalanceChecksController : ControllerBase
{
    private readonly BalanceCheckService _service;

    public BalanceChecksController(BalanceCheckService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpGet("{equipmentId:int}/config")]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsReadOrManageChecks)]
    public async Task<IActionResult> GetConfig(int equipmentId, CancellationToken ct)
    {
        var config = await _service.GetConfigAsync(equipmentId, CurrentUserId, ct);
        return Ok(ApiResponse<BalanceCheckConfigDto>.Ok(config));
    }

    [HttpPut("{equipmentId:int}/config")]
    [Authorize(Policy = PermissionConstants.InstrumentsManageChecks)]
    public async Task<IActionResult> SaveConfig(
        int equipmentId,
        [FromBody] SaveBalanceCheckConfigRequest request,
        CancellationToken ct)
    {
        var saved = await _service.SaveConfigAsync(equipmentId, request, CurrentUserId, ct);
        return Ok(ApiResponse<BalanceCheckConfigDto>.Ok(saved));
    }

    [HttpGet("{equipmentId:int}/records")]
    [Authorize(Policy = PermissionConstants.InstrumentsRead)]
    public async Task<IActionResult> ListRecords(
        int equipmentId,
        [FromQuery] int take = 20,
        CancellationToken ct = default)
    {
        var records = await _service.ListRecordsAsync(equipmentId, take, CurrentUserId, ct);
        return Ok(ApiResponse<IReadOnlyList<BalanceCheckRecordDto>>.Ok(records));
    }

    [HttpPost("{equipmentId:int}/records")]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsSubmitFrame)]
    public async Task<IActionResult> RecordCheck(
        int equipmentId,
        [FromBody] RecordBalanceCheckRequest request,
        CancellationToken ct)
    {
        var ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString();
        var record = await _service.RecordCheckAsync(equipmentId, request, CurrentUserId, ipAddress, ct);
        return Ok(ApiResponse<BalanceCheckRecordDto>.Ok(record));
    }
}
