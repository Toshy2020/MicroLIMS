using MicroLIMS.Shared.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Application.Services.MasterData;

namespace MicroLIMS.API.Controllers;

// Master data: media. One of the controllers that share the
// api/masterdata route; the rules and data access live in the
// Application layer (MediaMasterDataService).
[ApiController]
[Route("api/masterdata")]
[Authorize]
public class MediaMasterDataController : ControllerBase
{
    private readonly MediaMasterDataService _service;
    private readonly MediaProductService _mediaProductService;
    private readonly MediaIncubationConditionService _mediaIncubationConditionService;
    private readonly MediaEvaluationPhotoSettingService _photoSettingService;

    public MediaMasterDataController(
        MediaMasterDataService service,
        MediaProductService mediaProductService,
        MediaIncubationConditionService mediaIncubationConditionService,
        MediaEvaluationPhotoSettingService photoSettingService)
    {
        _service = service;
        _mediaProductService = mediaProductService;
        _mediaIncubationConditionService = mediaIncubationConditionService;
        _photoSettingService = photoSettingService;
    }

    private int CurrentUserId => int.TryParse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;

    // ---- Media Products (Media Product Master) ----
    [HttpGet("media-products")]
    public async Task<IActionResult> GetMediaProducts() =>
        Ok(ApiResponse<object>.Ok(await _mediaProductService.GetAllAsync()));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPost("media-products")]
    public async Task<IActionResult> CreateMediaProduct(CreateMediaProductRequest request) =>
        Ok(ApiResponse<object>.Ok(await _mediaProductService.CreateAsync(request.Name, request.Code)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPut("media-products/{id}")]
    public async Task<IActionResult> UpdateMediaProduct(int id, UpdateMediaProductRequest request) =>
        Ok(ApiResponse<object>.Ok(await _mediaProductService.RenameAsync(id, request.Name)));

    // Deactivated products can't be chosen for new lots or configurations; existing data keeps working.
    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPut("media-products/{id}/active")]
    public async Task<IActionResult> SetMediaProductActive(int id, [FromQuery] bool value) =>
        Ok(ApiResponse<object>.Ok(await _mediaProductService.SetActiveAsync(id, value)));

    [Authorize(Roles = RoleConstants.SectionHead)]
    [HttpPut("media-products/{id}/code")]
    public async Task<IActionResult> ChangeMediaProductCode(int id, ChangeMediaProductCodeRequest request) =>
        Ok(ApiResponse<object>.Ok(await _mediaProductService.ChangeCodeAsync(
            id, request.Code, request.Reason, request.Password, CurrentUserId, HttpContext.Connection.RemoteIpAddress?.ToString())));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpDelete("media-products/{id}")]
    public async Task<IActionResult> DeleteMediaProduct(int id)
    {
        await _mediaProductService.DeleteAsync(id);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    // ---- Media Incubation Conditions ----
    [HttpGet("media-incubation-conditions")]
    public async Task<IActionResult> GetMediaIncubationConditions([FromQuery] int? mediaProductId) =>
        Ok(ApiResponse<object>.Ok(await _mediaIncubationConditionService.GetAllAsync(mediaProductId)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPost("media-incubation-conditions")]
    public async Task<IActionResult> CreateMediaIncubationCondition(CreateMediaIncubationConditionRequest request) =>
        Ok(ApiResponse<object>.Ok(await _mediaIncubationConditionService.CreateAsync(
            request.MediaProductId, request.IncubationMinHours, request.IncubationMaxHours, request.TemperatureMin, request.TemperatureMax)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPut("media-incubation-conditions/{id}")]
    public async Task<IActionResult> UpdateMediaIncubationCondition(int id, UpdateMediaIncubationConditionRequest request) =>
        Ok(ApiResponse<object>.Ok(await _mediaIncubationConditionService.UpdateAsync(
            id, request.IncubationMinHours, request.IncubationMaxHours, request.TemperatureMin, request.TemperatureMax)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpDelete("media-incubation-conditions/{id}")]
    public async Task<IActionResult> DeleteMediaIncubationCondition(int id)
    {
        await _mediaIncubationConditionService.DeleteAsync(id);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    // ---- Media Configurations (Media Configuration Migration) ----
    [HttpGet("media-configurations")]
    public async Task<IActionResult> GetMediaConfigurations() =>
        Ok(ApiResponse<object>.Ok(await _service.GetMediaConfigurationsAsync()));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPost("media-configurations")]
    public async Task<IActionResult> CreateMediaConfiguration(CreateMediaConfigurationRequest request) =>
        Ok(ApiResponse<object>.Ok(await _service.CreateMediaConfigurationAsync(request)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPut("media-configurations/{id}")]
    public async Task<IActionResult> UpdateMediaConfiguration(int id, UpdateMediaConfigurationRequest request) =>
        Ok(ApiResponse<object>.Ok(await _service.UpdateMediaConfigurationAsync(id, request)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpDelete("media-configurations/{id}")]
    public async Task<IActionResult> DeleteMediaConfiguration(int id) =>
        Ok(ApiResponse<object>.Ok(await _service.DeleteMediaConfigurationAsync(id)));

    // ---- Media Evaluation Photo Settings ----
    [HttpGet("media-evaluation-photo-settings")]
    public async Task<IActionResult> GetMediaEvaluationPhotoSettings([FromQuery] int? sectionId = null, CancellationToken ct = default) =>
        Ok(ApiResponse<object>.Ok(await _photoSettingService.GetSettingsAsync(CurrentUserId, sectionId, ct)));

    [Authorize(Policy = PermissionConstants.MasterDataManage)]
    [HttpPut("media-evaluation-photo-settings")]
    public async Task<IActionResult> UpdateMediaEvaluationPhotoSetting(UpdateMediaEvaluationPhotoSettingRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<object>.Ok(await _photoSettingService.UpsertSettingAsync(CurrentUserId, request, ct)));
}
