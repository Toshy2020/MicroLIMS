using MicroLIMS.API.Middleware;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Retention;

[ApiController]
[Route("api/retention")]
[Authorize]
public sealed class RetentionController(
    StorageLocationService locations,
    RetainedSampleService samples,
    CustodyService custody) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet("locations")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> ListLocations(
        [FromQuery] int? sectionId = null,
        [FromQuery] bool includeInactive = false,
        CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<StorageLocationDto>>.Ok(
            await locations.ListAsync(UserId, sectionId, includeInactive, ct)));

    [HttpGet("locations/{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> GetLocation(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<StorageLocationDto>.Ok(
            await locations.GetByIdAsync(id, UserId, ct)));

    [HttpPost("locations")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> CreateLocation(
        CreateStorageLocationRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<StorageLocationDto>.Ok(
            await locations.CreateAsync(request, UserId, ct)));

    [HttpPut("locations/{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> UpdateLocation(
        int id,
        UpdateStorageLocationRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<StorageLocationDto>.Ok(
            await locations.UpdateAsync(id, request, Version(), UserId, ct)));

    [HttpPost("locations/{id:int}/deactivate")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> DeactivateLocation(
        int id,
        DeactivateStorageLocationRequest? request = null,
        CancellationToken ct = default) =>
        Ok(ApiResponse<StorageLocationDto>.Ok(
            await locations.DeactivateAsync(id, request?.Reason, Version(), UserId, ct)));

    [HttpPost("locations/{id:int}/reactivate")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> ReactivateLocation(
        int id,
        CancellationToken ct = default) =>
        Ok(ApiResponse<StorageLocationDto>.Ok(
            await locations.ReactivateAsync(id, Version(), UserId, ct)));

    [HttpGet("samples")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> ListSamples(
        [FromQuery] RetainedSampleStatus? status = null,
        [FromQuery] int? locationId = null,
        [FromQuery] string? search = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default) =>
        Ok(ApiResponse<PagedRetentionResult<RetainedSampleSummaryDto>>.Ok(
            await samples.ListAsync(UserId, status, locationId, search, page, pageSize, ct)));

    [HttpGet("samples/{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> GetSample(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await samples.GetByIdAsync(id, UserId, ct)));

    [HttpGet("samples/by-sample/{sampleId:int}")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> GetBySample(int sampleId, CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleSummaryDto?>.Ok(
            await samples.GetBySampleIdAsync(sampleId, UserId, ct)));

    [HttpGet("samples/writable-sections/{sampleId:int}")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> WritableSectionsForSample(int sampleId, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<RetentionSectionOptionDto>>.Ok(
            await samples.GetWritableSectionsForSampleAsync(sampleId, UserId, ct)));

    [HttpPost("samples")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> RegisterSample(
        RegisterRetainedSampleRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await samples.RegisterManualAsync(request, UserId, ct)));

    [HttpPost("samples/{id:int}/put-away")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> PutAway(
        int id,
        MoveRetainedSampleRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.MoveAsync(id, RetainedSampleEventKind.PutAway, request, Version(), UserId, ct)));

    [HttpPost("samples/{id:int}/take-out")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> TakeOut(
        int id,
        MoveRetainedSampleRequest? request = null,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.MoveAsync(id, RetainedSampleEventKind.TakenOut, request ?? new MoveRetainedSampleRequest(), Version(), UserId, ct)));

    [HttpPost("samples/{id:int}/return")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> ReturnSample(
        int id,
        MoveRetainedSampleRequest? request = null,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.MoveAsync(id, RetainedSampleEventKind.Returned, request ?? new MoveRetainedSampleRequest(), Version(), UserId, ct)));

    [HttpPost("samples/{id:int}/transfer")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> Transfer(
        int id,
        MoveRetainedSampleRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.MoveAsync(id, RetainedSampleEventKind.Transferred, request, Version(), UserId, ct)));

    [HttpPost("samples/{id:int}/withdraw")]
    [Authorize(Policy = PermissionConstants.RetentionMove)]
    public async Task<IActionResult> Withdraw(
        int id,
        WithdrawRetainedSampleRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.WithdrawAsync(id, request, Version(), UserId, ct)));

    [HttpPost("samples/{id:int}/correct")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Correct(
        int id,
        CorrectRetainedSampleQuantityRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetainedSampleDetailDto>.Ok(
            await custody.CorrectAsync(id, request, Version(), UserId, ct)));

    [HttpGet("samples/out-too-long")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> ListOutTooLong(CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<RetainedSampleSummaryDto>>.Ok(
            await custody.ListOutTooLongAsync(UserId, ct)));

    [HttpPost("scan/resolve")]
    [Authorize(Policy = PermissionConstants.RetentionView)]
    public async Task<IActionResult> ResolveScan(
        RetentionScanResolveRequest request,
        CancellationToken ct = default) =>
        Ok(ApiResponse<RetentionScanMatchDto>.Ok(
            await custody.ResolveScanAsync(request.Value, UserId, ct)));

    private uint Version() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.RetentionVersionRequired, "An If-Match record version is required.");
}
