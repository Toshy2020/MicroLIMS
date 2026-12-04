using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Stability;

[ApiController]
[Authorize]
[Route("api/stability/protocols")]
public sealed class StabilityProtocolsController(StabilityProtocolService protocols, StabilityAmendmentService amendments) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> List([FromQuery] StabilityProtocolStatus? status, [FromQuery] string? search,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default) =>
        RespondAsync(protocols.ListAsync(status, search, page, pageSize, UserId, ct));

    [HttpGet("{id:int}")]
    [Authorize(Policy = PermissionConstants.StabilityView)]
    public Task<IActionResult> Get(int id, CancellationToken ct) => RespondAsync(protocols.GetAsync(id, UserId, ct));

    [HttpPost]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> Create(CreateProtocolRequest request, CancellationToken ct) =>
        RespondAsync(protocols.CreateAsync(request, UserId, ct));

    [HttpPut("{id:int}/draft")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> SaveDraft(int id, ProtocolDraft request, CancellationToken ct) =>
        RespondAsync(protocols.SaveDraftAsync(id, request, UserId, ct));

    [HttpPost("{id:int}/author")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> Author(int id, StabilityPasswordRequest request, CancellationToken ct) =>
        RespondAsync(protocols.AuthorAsync(id, request.Password, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("{id:int}/approve")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> Approve(int id, StabilityPasswordRequest request, CancellationToken ct) =>
        RespondAsync(protocols.ApproveAsync(id, request.Password, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("{id:int}/return")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> Return(int id, ReturnStabilityRequest request, CancellationToken ct) =>
        RespondAsync(protocols.ReturnAsync(id, request.Comment, UserId, ct));

    [HttpPost("{id:int}/discontinue")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> Discontinue(int id, DiscontinueStabilityRequest request, CancellationToken ct) =>
        RespondAsync(protocols.DiscontinueAsync(id, request, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("{id:int}/amendments")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> CreateAmendment(int id, CreateAmendmentRequest request, CancellationToken ct) =>
        RespondAsync(amendments.CreateAmendmentAsync(id, request, UserId, ct));

    [HttpPut("amendments/{id:int}/draft")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> SaveAmendment(int id, AmendmentChange request, CancellationToken ct) =>
        RespondAsync(amendments.SaveAmendmentAsync(id, request, UserId, ct));

    [HttpPost("amendments/{id:int}/author")]
    [Authorize(Policy = PermissionConstants.StabilityManage)]
    public Task<IActionResult> AuthorAmendment(int id, StabilityPasswordRequest request, CancellationToken ct) =>
        RespondAsync(amendments.AuthorAmendmentAsync(id, request.Password, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("amendments/{id:int}/approve")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> ApproveAmendment(int id, StabilityPasswordRequest request, CancellationToken ct) =>
        RespondAsync(amendments.ApproveAmendmentAsync(id, request.Password, UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString()));

    [HttpPost("amendments/{id:int}/return")]
    [Authorize(Policy = PermissionConstants.StabilityApprove)]
    public Task<IActionResult> ReturnAmendment(int id, ReturnStabilityRequest request, CancellationToken ct) =>
        RespondAsync(amendments.ReturnAmendmentAsync(id, request.Comment, UserId, ct));

    private async Task<IActionResult> RespondAsync<T>(Task<T> result) => Ok(ApiResponse<T>.Ok(await result));
}

public sealed record StabilityPasswordRequest(string Password);
public sealed record ReturnStabilityRequest(string Comment);
