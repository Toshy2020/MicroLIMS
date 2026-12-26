using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

public sealed record SignSignatureRequestBody(string Password, string Reason);
public sealed record SignatureRequestReasonBody(string Reason);

[ApiController]
[Route("api/signature-requests")]
[Authorize]
public sealed class SignatureRequestsController(SignatureRequestService service) : ControllerBase
{
    private int CurrentUserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);

    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery] SignatureRequestStatus? status = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        [FromQuery] string? search = null,
        CancellationToken ct = default) =>
        Ok(ApiResponse<PagedResult<SignatureRequestDto>>.Ok(await service.ListAsync(CurrentUserId, status, page, pageSize, ct, search)));

    [HttpGet("for-record")]
    public async Task<IActionResult> ForRecord(
        [FromQuery] string entityType,
        [FromQuery] int entityId,
        CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<SignatureRequestDto>>.Ok(await service.ForRecordAsync(entityType, entityId, CurrentUserId, ct)));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<SignatureRequestDto>.Ok(await service.GetByIdAsync(id, CurrentUserId, ct)));

    [HttpPost("{id:int}/sign")]
    public async Task<IActionResult> Sign(int id, [FromBody] SignSignatureRequestBody body, CancellationToken ct = default)
    {
        var version = RequireExpectedVersion();
        var result = await service.SignAsync(
            new SignRequestCommand(id, version, CurrentUserId, body.Password, body.Reason, HttpContext.Connection.RemoteIpAddress?.ToString()),
            ct);
        return Ok(ApiResponse<SignatureRequestDto>.Ok(result));
    }

    [HttpPost("{id:int}/refuse")]
    public async Task<IActionResult> Refuse(int id, [FromBody] SignatureRequestReasonBody body, CancellationToken ct = default)
    {
        var version = RequireExpectedVersion();
        var result = await service.RefuseAsync(new RefuseOrWithdrawCommand(id, version, CurrentUserId, body.Reason), ct);
        return Ok(ApiResponse<SignatureRequestDto>.Ok(result));
    }

    [HttpPost("{id:int}/withdraw")]
    public async Task<IActionResult> Withdraw(int id, [FromBody] SignatureRequestReasonBody body, CancellationToken ct = default)
    {
        var version = RequireExpectedVersion();
        var result = await service.WithdrawAsync(new RefuseOrWithdrawCommand(id, version, CurrentUserId, body.Reason), ct);
        return Ok(ApiResponse<SignatureRequestDto>.Ok(result));
    }

    private uint RequireExpectedVersion()
    {
        var version = RecordVersionMiddleware.ParseExpectedVersion(Request);
        if (version is null or 0)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestVersionRequired,
                "Reload the signature request before submitting again.");
        return version.Value;
    }
}
