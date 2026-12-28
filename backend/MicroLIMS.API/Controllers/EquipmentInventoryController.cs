using MicroLIMS.Shared.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

public record RegisterEquipmentHttpRequest(
    string InstrumentType,
    string ManufacturerName,
    string? SerialNumber,
    string? FirmwareVersion,
    string Code,
    string Location,
    DateTime? CalibrationDueDate,
    int? SectionId = null);

// No status and no calibration due date: those change only by signature.
public record UpdateEquipmentHttpRequest(
    string InstrumentType,
    string ManufacturerName,
    string? SerialNumber,
    string? FirmwareVersion,
    string Code,
    string Location,
    int? SectionId = null);

[ApiController]
[Route("api/inventory/equipment")]
[Authorize(Policy = PermissionConstants.EquipmentManage)]
public class EquipmentInventoryController : ControllerBase
{
    private readonly EquipmentInventoryService _service;
    private readonly EquipmentUseService _use;
    private readonly IUserSectionScopeService _scopeService;

    public EquipmentInventoryController(EquipmentInventoryService service, EquipmentUseService use, IUserSectionScopeService scopeService)
    {
        _use = use;
        _service = service;
        _scopeService = scopeService;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    public async Task<IActionResult> GetAll() =>
        Ok(ApiResponse<object>.Ok(await _service.GetAllAsync(await _scopeService.GetReadableSectionIdsAsync(CurrentUserId))));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id)
    {
        var item = await _service.GetByIdAsync(id, CurrentUserId);
        if (item == null) return NotFound(ApiResponse<object>.Fail($"Equipment {id} not found."));
        return Ok(ApiResponse<object>.Ok(item));
    }

    [HttpGet("print")]
    public async Task<IActionResult> GetForPrint() =>
        Ok(ApiResponse<object>.Ok(await _service.GetForPrintAsync(await _scopeService.GetReadableSectionIdsAsync(CurrentUserId))));

    [HttpGet("active")]
    public async Task<IActionResult> GetActiveEquipment() =>
        Ok(ApiResponse<object>.Ok(await _use.GetInUseAsync(await _scopeService.GetReadableSectionIdsAsync(CurrentUserId))));

    [HttpGet("{id:int}/activities")]
    public async Task<IActionResult> GetActiveActivities(int id)
    {
        return Ok(ApiResponse<object>.Ok(await _use.GetCurrentAsync(id, CurrentUserId)));
    }

    [HttpGet("{id:int}/history")]
    public async Task<IActionResult> GetHistory(int id, [FromQuery] string? itemCode, [FromQuery] DateOnly? fromDate, [FromQuery] DateOnly? toDate)
    {
        return Ok(ApiResponse<object>.Ok(await _use.GetEarlierAsync(id, CurrentUserId, itemCode, fromDate, toDate)));
    }

    [HttpGet("where-is-it")]
    public async Task<IActionResult> WhereIsIt([FromQuery] string query) =>
        Ok(ApiResponse<object>.Ok(await _use.WhereIsItAsync(query, await _scopeService.GetReadableSectionIdsAsync(CurrentUserId))));

    [HttpPost]
    public async Task<IActionResult> Create(RegisterEquipmentHttpRequest r) =>
        Ok(ApiResponse<object>.Ok(await _service.CreateAsync(new SaveEquipmentInventoryRequest(
            r.InstrumentType, r.ManufacturerName, r.SerialNumber, r.FirmwareVersion, r.Code, r.Location,
            r.SectionId, r.CalibrationDueDate), CurrentUserId)));

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, UpdateEquipmentHttpRequest r)
    {
        await _service.UpdateAsync(id, new SaveEquipmentInventoryRequest(
            r.InstrumentType, r.ManufacturerName, r.SerialNumber, r.FirmwareVersion, r.Code, r.Location,
            r.SectionId), CurrentUserId);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    [HttpPost("{id:int}/status")]
    public async Task<IActionResult> ChangeStatus(int id, ChangeEquipmentStatusRequest r, CancellationToken ct) =>
        Ok(ApiResponse<object>.Ok(await _service.ChangeStatusAsync(
            id, r, CurrentUserId, HttpContext.Connection.RemoteIpAddress?.ToString(), ct)));

    [HttpGet("{id:int}/calibrations")]
    public async Task<IActionResult> GetCalibrations(int id, CancellationToken ct) =>
        Ok(ApiResponse<object>.Ok(await _service.GetCalibrationsAsync(id, CurrentUserId, ct)));

    [HttpGet("{id:int}/status-history")]
    public async Task<IActionResult> GetStatusHistory(int id)
    {
        var history = await _service.GetStatusHistoryAsync(id, CurrentUserId);
        return Ok(ApiResponse<object>.Ok(history));
    }
}
