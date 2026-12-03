using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/public-api/webhooks")]
[Authorize(Policy = PermissionConstants.ApiManage)]
public sealed class WebhooksController(WebhookService service) : ControllerBase
{
    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);

    [HttpGet("accounts/{accountId:int}")]
    public async Task<IActionResult> List(int accountId, int afterId = 0, int pageSize = 50, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<WebhookSubscriptionDto>>.Ok(await service.ListAsync(accountId, UserId, afterId, pageSize, ct)));

    [HttpPost("accounts/{accountId:int}")]
    public async Task<IActionResult> Create(int accountId, WebhookSettings settings, CancellationToken ct = default)
    {
        var result = await service.CreateAsync(accountId, settings, UserId, ct);
        Response.Headers.CacheControl = "no-store";
        return Ok(ApiResponse<CreatedWebhook>.Ok(result));
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, WebhookSettings settings, CancellationToken ct = default) =>
        Ok(ApiResponse<WebhookSubscriptionDto>.Ok(await service.UpdateAsync(id, settings, UserId, ct)));

    [HttpPost("{id:int}/resume")]
    public async Task<IActionResult> Resume(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<WebhookSubscriptionDto>.Ok(await service.ResumeAsync(id, UserId, ct)));

    [HttpGet("deliveries")]
    public async Task<IActionResult> ListDeliveries(long beforeId = 0, int pageSize = 50, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<WebhookDeliveryDto>>.Ok(await service.ListDeliveriesAsync(UserId, beforeId, pageSize, ct)));

    [HttpPost("deliveries/{id:long}/resend")]
    public async Task<IActionResult> Resend(long id, CancellationToken ct = default)
    {
        await service.ResendAsync(id, UserId, ct);
        return NoContent();
    }
}
