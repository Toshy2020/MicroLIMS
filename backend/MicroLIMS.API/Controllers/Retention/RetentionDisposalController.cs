using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Retention;

[ApiController]
[Route("api/retention/disposal")]
[Authorize]
public sealed class RetentionDisposalController(DisposalService disposal) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet("due")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> Due(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<RetainedSampleSummaryDto>>.Ok(await disposal.DueAsync(UserId, ct)));

    [HttpGet("requests")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> List([FromQuery] int page = 1, [FromQuery] int pageSize = 50, CancellationToken ct = default) =>
        Ok(ApiResponse<PagedRetentionResult<DisposalRequestSummaryDto>>.Ok(await disposal.ListAsync(UserId, page, pageSize, ct)));

    [HttpGet("requests/{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.GetAsync(id, UserId, ct)));

    [HttpPost("requests")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Create(CreateDisposalRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.CreateAsync(request, UserId, ct)));

    [HttpPost("requests/{id:int}/items")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> AddItems(int id, AddDisposalItemsRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.AddItemsAsync(id, request.RetainedSampleIds, Version(), UserId, ct)));

    [HttpDelete("requests/{id:int}/items/{retainedSampleId:int}")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> RemoveItem(int id, int retainedSampleId, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.RemoveItemAsync(id, retainedSampleId, Version(), UserId, ct)));

    [HttpPost("requests/{id:int}/request")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> RequestDisposal(int id, SignDisposalRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.RequestAsync(id, request, Version(), UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString())));

    [HttpPost("requests/{id:int}/approve")]
    [Authorize(Policy = PermissionConstants.RetentionApproveDisposal)]
    public async Task<IActionResult> Approve(int id, ApproveDisposalRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.ApproveAsync(id, request, Version(), UserId, ct, HttpContext.Connection.RemoteIpAddress?.ToString())));

    [HttpPost("requests/{id:int}/dispose-item")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> DisposeItem(int id, DisposeRetainedSampleRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.DisposeItemAsync(id, request, Version(), UserId, ct)));

    [HttpPost("requests/{id:int}/cancel")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Cancel(int id, RetentionReasonRequest request, CancellationToken ct) =>
        Ok(ApiResponse<DisposalRequestDetailDto>.Ok(await disposal.CancelAsync(id, request.Reason, Version(), UserId, ct)));

    private uint Version() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.RetentionVersionRequired, "An If-Match record version is required.");
}
