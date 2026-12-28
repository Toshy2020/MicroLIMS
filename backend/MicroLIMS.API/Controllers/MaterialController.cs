using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

public record SaveMaterialHttpRequest(
    MaterialType MaterialType, string MaterialName, string ManufacturerName, string BatchNumber,
    DateTime ReceivingDate, DateTime? ExpiryDate, string? Code, string Location,
    decimal QuantityReceived, MaterialUnit? Unit, decimal? MinimumStockLevel, string? AtccNumber, int? OrganismId,
    int? MediaProductId = null, int? SectionId = null, decimal? Purity = null, string? CustomType = null,
    int? MaterialMasterEntryId = null, decimal? MoisturePercent = null, string? StorageCondition = null,
    int? ReferenceOrganismId = null);

// Inventory module - Materials Stock. Day-to-day updates (receiving,
// stock count) are done by Analysts as well as Section Head/Admin,
// matching the access level of Reference Strain receiving.
[ApiController]
[Route("api/inventory/materials")]
[Authorize(Policy = PermissionConstants.MaterialsManage)]
public class MaterialController : ControllerBase
{
    private readonly MaterialService _service;

    public MaterialController(MaterialService service)
    {
        _service = service;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    // ?type=DehydratedMedia lets Media Preparation's stock picker filter
    // down to just the usable dehydrated media containers.
    [HttpGet]
    public async Task<IActionResult> GetAll([FromQuery] MaterialType? type) =>
        Ok(ApiResponse<object>.Ok(await _service.GetAllAsync(CurrentUserId, type, HttpContext?.RequestAborted ?? default)));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id)
    {
        var item = await _service.GetByIdAsync(id, CurrentUserId, HttpContext?.RequestAborted ?? default);
        if (item == null) return NotFound(ApiResponse<object>.Fail($"Material {id} not found."));
        return Ok(ApiResponse<object>.Ok(item));
    }

    // Suitability Run picker: usable (in stock, not expired) reference standards in the caller's sections (REQ-FP-012).
    [HttpGet("usable-reference-standards")]
    public async Task<IActionResult> GetUsableReferenceStandards() =>
        Ok(ApiResponse<object>.Ok(await _service.GetUsableReferenceStandardsAsync(CurrentUserId)));

    // Print/view list: default lists ReadyToUse and Low only; includeHeld=true adds held/rejected/COA-missing lots.
    // Expired and UsedUp lots are excluded in both modes.
    [HttpGet("print")]
    public async Task<IActionResult> GetForPrint([FromQuery] bool includeHeld = false) =>
        Ok(ApiResponse<object>.Ok(await _service.GetForPrintAsync(CurrentUserId, includeHeld, HttpContext?.RequestAborted ?? default)));

    // Type picker for the Add/Edit dialog: the lab's built-in types plus
    // the custom type names it has already used.
    [HttpGet("type-options")]
    public async Task<IActionResult> GetTypeOptions([FromQuery] int? sectionId) =>
        Ok(ApiResponse<object>.Ok(await _service.GetTypeOptionsAsync(CurrentUserId, sectionId)));

    [HttpGet("default-unit")]
    public IActionResult GetDefaultUnit([FromQuery] MaterialType materialType) =>
        Ok(ApiResponse<object>.Ok(new { unit = MaterialService.DefaultUnitFor(materialType) }));

    [HttpPost]
    public async Task<IActionResult> Create(SaveMaterialHttpRequest r) =>
        Ok(ApiResponse<object>.Ok(await _service.CreateAsync(new SaveMaterialRequest(
            r.MaterialType, r.MaterialName, r.ManufacturerName, r.BatchNumber, r.ReceivingDate, r.ExpiryDate,
            r.Code, r.Location, r.QuantityReceived, r.Unit, r.MinimumStockLevel, r.AtccNumber, r.OrganismId,
            r.MediaProductId, r.SectionId, r.Purity, r.CustomType,
            r.MaterialMasterEntryId, r.MoisturePercent, r.StorageCondition, r.ReferenceOrganismId), CurrentUserId)));

    [HttpPut("{id}")]
    public async Task<IActionResult> Update(int id, SaveMaterialHttpRequest r)
    {
        await _service.UpdateAsync(id, new SaveMaterialRequest(
            r.MaterialType, r.MaterialName, r.ManufacturerName, r.BatchNumber, r.ReceivingDate, r.ExpiryDate,
            r.Code, r.Location, r.QuantityReceived, r.Unit, r.MinimumStockLevel, r.AtccNumber, r.OrganismId,
            r.MediaProductId, r.SectionId, r.Purity, r.CustomType,
            r.MaterialMasterEntryId, r.MoisturePercent, r.StorageCondition, r.ReferenceOrganismId),
            CurrentUserId, ChangeReasonHeader.Read(Request), HttpContext?.RequestAborted ?? default);
        return Ok(ApiResponse<object>.Ok(new { }));
    }
}
