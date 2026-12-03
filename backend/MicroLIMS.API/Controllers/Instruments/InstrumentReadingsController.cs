using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Instruments;

[ApiController]
[Route("api/instrument-readings")]
public class InstrumentReadingsController : ControllerBase
{
    private readonly InstrumentReadingService _service;

    public InstrumentReadingsController(InstrumentReadingService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpPost("frame")]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsSubmitFrame)]
    public async Task<IActionResult> SubmitFrame([FromBody] SubmitInstrumentFrameRequest request, CancellationToken ct)
    {
        var frameBytes = InstrumentFramePayload.Decode(request);
        var reading = await _service.SubmitFrameAsync(
            request.EquipmentId,
            frameBytes,
            InstrumentRoute.Browser,
            CurrentUserId,
            agentId: null,
            ct);
        return Ok(ApiResponse<InstrumentReadingDto>.Ok(reading));
    }

    [HttpGet]
    [Authorize(Policy = PermissionConstants.InstrumentsRead)]
    public async Task<IActionResult> ListRecent(
        [FromQuery] int equipmentId,
        [FromQuery] int take = InstrumentReadingService.DefaultRecentTake,
        CancellationToken ct = default)
    {
        var readings = await _service.ListRecentAsync(equipmentId, take, CurrentUserId, ct);
        return Ok(ApiResponse<IReadOnlyList<InstrumentReadingDto>>.Ok(readings));
    }
}
