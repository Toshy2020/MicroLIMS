using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Admin lifecycle of external integration clients (ERP / service accounts) and
// their API keys. Plain keys are returned once on register / rotate-key only.
[ApiController]
[Route("api/integration-clients")]
[Authorize(Policy = PermissionConstants.ErpConfigure)]
public class IntegrationClientsController : ControllerBase
{
    private readonly IntegrationClientService _service;

    public IntegrationClientsController(IntegrationClientService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<IntegrationClientDto>>.Ok(await _service.ListAsync(ct)));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct) =>
        Ok(ApiResponse<IntegrationClientDto>.Ok(await _service.GetAsync(id, ct)));

    [HttpPost]
    public async Task<IActionResult> Register([FromBody] RegisterIntegrationClientRequest request, CancellationToken ct)
    {
        var (client, plainKey) = await _service.RegisterAsync(
            request.Code, request.Name, request.Kind, CurrentUserId, request.ExpiresAtUtc, ct);
        return Ok(ApiResponse<IntegrationClientKeyResponse>.Ok(new IntegrationClientKeyResponse(client, plainKey)));
    }

    [HttpPost("{id:int}/rotate-key")]
    public async Task<IActionResult> RotateKey(int id, [FromBody] RotateIntegrationClientKeyRequest request, CancellationToken ct)
    {
        var (client, plainKey) = await _service.RotateKeyAsync(
            id, request.OverlapMinutes, CurrentUserId, request.ExpiresAtUtc, ct);
        return Ok(ApiResponse<IntegrationClientKeyResponse>.Ok(new IntegrationClientKeyResponse(client, plainKey)));
    }

    [HttpPost("{id:int}/keys/{keyId:int}/revoke")]
    public async Task<IActionResult> RevokeKey(int id, int keyId, [FromBody] RevokeIntegrationClientRequest request, CancellationToken ct)
    {
        await _service.RevokeKeyAsync(id, keyId, request.Reason, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(new { id, keyId }));
    }

    [HttpPost("{id:int}/revoke")]
    public async Task<IActionResult> RevokeClient(int id, [FromBody] RevokeIntegrationClientRequest request, CancellationToken ct)
    {
        await _service.RevokeClientAsync(id, request.Reason, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(new { id }));
    }
}
