using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Instruments;

[ApiController]
[Route("api/instrument-formats")]
public class InstrumentFormatsController : ControllerBase
{
    private readonly InstrumentFormatService _service;

    public InstrumentFormatsController(InstrumentFormatService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsReadOrConfigure)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var formats = await _service.ListAsync(ct);
        return Ok(ApiResponse<IReadOnlyList<InstrumentFormatSummaryDto>>.Ok(formats));
    }

    [HttpGet("{id:int}")]
    [Authorize(Policy = PermissionPolicyProvider.InstrumentsReadOrConfigure)]
    public async Task<IActionResult> Get(int id, CancellationToken ct)
    {
        var format = await _service.GetAsync(id, ct);
        return Ok(ApiResponse<InstrumentFormatDetailDto>.Ok(format));
    }

    [HttpPost]
    [Authorize(Policy = PermissionConstants.InstrumentsConfigure)]
    public async Task<IActionResult> Save([FromBody] SaveInstrumentFormatRequest request, CancellationToken ct)
    {
        var saved = await _service.SaveAsync(request, CurrentUserId, ct);
        return Ok(ApiResponse<InstrumentFormatDetailDto>.Ok(saved));
    }

    [HttpPost("test")]
    [Authorize(Policy = PermissionConstants.InstrumentsConfigure)]
    public async Task<IActionResult> Test([FromBody] TestInstrumentFormatRequest request, CancellationToken ct)
    {
        var sampleBytes = new List<byte[]>();
        if (request.Base64Samples is not null)
        {
            foreach (var b64 in request.Base64Samples)
                sampleBytes.Add(Convert.FromBase64String(b64));
        }
        else if (request.Samples is not null)
        {
            foreach (var text in request.Samples)
                sampleBytes.Add(Encoding.UTF8.GetBytes(text ?? string.Empty));
        }

        var draft = new FormatTestDraft(request.Kind, request.ParserKey, request.ConfigJson);
        var results = await _service.TestAsync(draft, sampleBytes, ct);
        return Ok(ApiResponse<IReadOnlyList<FormatSampleTestResult>>.Ok(results));
    }
}
