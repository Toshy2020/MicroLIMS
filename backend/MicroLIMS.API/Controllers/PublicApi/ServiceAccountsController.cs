using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/public-api/accounts")]
[Authorize(Policy = PermissionConstants.ApiManage)]
public class ServiceAccountsController(ServiceAccountService service) : ControllerBase
{
    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);

    [HttpGet]
    public async Task<IActionResult> List(int afterId = 0, int pageSize = 50, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<ServiceAccountDto>>.Ok(await service.ListAsync(UserId, afterId, pageSize, ct)));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<ServiceAccountDto>.Ok(await service.GetAsync(id, UserId, ct)));

    [HttpPost]
    public async Task<IActionResult> Create(CreateServiceAccountRequest request, CancellationToken ct = default) =>
        OneTimeKey(await service.CreateAsync(request, UserId, ct));

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, ServiceAccountSettings request, CancellationToken ct = default) =>
        Ok(ApiResponse<ServiceAccountDto>.Ok(await service.UpdateAsync(id, request, UserId, ct)));

    [HttpPost("{id:int}/keys")]
    public async Task<IActionResult> IssueKey(int id, IssueServiceAccountKeyRequest request, CancellationToken ct = default) =>
        OneTimeKey(await service.IssueKeyAsync(id, request.ExpiresAtUtc, UserId, ct));

    [HttpPost("{id:int}/keys/{keyId:int}/rotate")]
    public async Task<IActionResult> RotateKey(int id, int keyId, RotateServiceAccountKeyRequest request, CancellationToken ct = default) =>
        OneTimeKey(await service.RotateKeyAsync(id, keyId, request.OverlapDays, request.ExpiresAtUtc, UserId, ct));

    [HttpPost("{id:int}/keys/{keyId:int}/revoke")]
    public async Task<IActionResult> RevokeKey(int id, int keyId, RevokeServiceAccountRequest request, CancellationToken ct = default)
    {
        await service.RevokeKeyAsync(id, keyId, request.Reason, UserId, ct);
        return NoContent();
    }

    [HttpPost("{id:int}/revoke")]
    public async Task<IActionResult> Revoke(int id, RevokeServiceAccountRequest request, CancellationToken ct = default)
    {
        await service.RevokeAsync(id, request.Reason, UserId, ct);
        return NoContent();
    }

    private IActionResult OneTimeKey(IssuedServiceAccountKey key)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(ApiResponse<IssuedServiceAccountKey>.Ok(key));
    }
}
