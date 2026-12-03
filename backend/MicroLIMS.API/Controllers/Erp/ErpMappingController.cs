using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Erp;

// Configures SAP QM mappings (plant -> section, category, usage decision, characteristic).
[ApiController]
[Route("api/erp/mappings")]
[Authorize(Policy = PermissionConstants.ErpConfigure)]
public class ErpMappingController : ControllerBase
{
    private readonly ErpMappingService _service;

    public ErpMappingController(ErpMappingService service) => _service = service;

    private int CurrentUserId => int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    public async Task<IActionResult> GetOverview(CancellationToken ct) =>
        Ok(ApiResponse<ErpMappingsOverviewDto>.Ok(await _service.GetOverviewAsync(ct)));

    [HttpGet("plants")]
    public async Task<IActionResult> ListPlants(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<ErpPlantMappingDto>>.Ok(await _service.ListPlantMappingsAsync(ct)));

    [HttpPost("plants")]
    public async Task<IActionResult> CreatePlant([FromBody] SaveErpPlantMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpPlantMappingDto>.Ok(await _service.CreatePlantMappingAsync(request, CurrentUserId, ct)));

    [HttpPut("plants/{id:int}")]
    public async Task<IActionResult> UpdatePlant(int id, [FromBody] SaveErpPlantMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpPlantMappingDto>.Ok(await _service.UpdatePlantMappingAsync(id, request, CurrentUserId, ct)));

    [HttpPost("plants/{id:int}/deactivate")]
    public async Task<IActionResult> DeactivatePlant(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpPlantMappingDto>.Ok(await _service.SetPlantMappingActiveAsync(id, false, CurrentUserId, ct)));

    [HttpPost("plants/{id:int}/reactivate")]
    public async Task<IActionResult> ReactivatePlant(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpPlantMappingDto>.Ok(await _service.SetPlantMappingActiveAsync(id, true, CurrentUserId, ct)));

    [HttpGet("categories")]
    public async Task<IActionResult> ListCategories(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<ErpCategoryMappingDto>>.Ok(await _service.ListCategoryMappingsAsync(ct)));

    [HttpPost("categories")]
    public async Task<IActionResult> CreateCategory([FromBody] SaveErpCategoryMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpCategoryMappingDto>.Ok(await _service.CreateCategoryMappingAsync(request, CurrentUserId, ct)));

    [HttpPut("categories/{id:int}")]
    public async Task<IActionResult> UpdateCategory(int id, [FromBody] SaveErpCategoryMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpCategoryMappingDto>.Ok(await _service.UpdateCategoryMappingAsync(id, request, CurrentUserId, ct)));

    [HttpPost("categories/{id:int}/deactivate")]
    public async Task<IActionResult> DeactivateCategory(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpCategoryMappingDto>.Ok(await _service.SetCategoryMappingActiveAsync(id, false, CurrentUserId, ct)));

    [HttpPost("categories/{id:int}/reactivate")]
    public async Task<IActionResult> ReactivateCategory(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpCategoryMappingDto>.Ok(await _service.SetCategoryMappingActiveAsync(id, true, CurrentUserId, ct)));

    [HttpGet("decisions")]
    public async Task<IActionResult> ListDecisions(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<ErpDecisionMappingDto>>.Ok(await _service.ListDecisionMappingsAsync(ct)));

    [HttpPost("decisions")]
    public async Task<IActionResult> CreateDecision([FromBody] SaveErpDecisionMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpDecisionMappingDto>.Ok(await _service.CreateDecisionMappingAsync(request, CurrentUserId, ct)));

    [HttpPut("decisions/{id:int}")]
    public async Task<IActionResult> UpdateDecision(int id, [FromBody] SaveErpDecisionMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpDecisionMappingDto>.Ok(await _service.UpdateDecisionMappingAsync(id, request, CurrentUserId, ct)));

    [HttpPost("decisions/{id:int}/deactivate")]
    public async Task<IActionResult> DeactivateDecision(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpDecisionMappingDto>.Ok(await _service.SetDecisionMappingActiveAsync(id, false, CurrentUserId, ct)));

    [HttpPost("decisions/{id:int}/reactivate")]
    public async Task<IActionResult> ReactivateDecision(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpDecisionMappingDto>.Ok(await _service.SetDecisionMappingActiveAsync(id, true, CurrentUserId, ct)));

    [HttpGet("characteristics")]
    public async Task<IActionResult> ListCharacteristics(CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<ErpCharacteristicMappingDto>>.Ok(await _service.ListCharacteristicMappingsAsync(ct)));

    [HttpPost("characteristics")]
    public async Task<IActionResult> CreateCharacteristic([FromBody] SaveErpCharacteristicMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpCharacteristicMappingDto>.Ok(await _service.CreateCharacteristicMappingAsync(request, CurrentUserId, ct)));

    [HttpPut("characteristics/{id:int}")]
    public async Task<IActionResult> UpdateCharacteristic(int id, [FromBody] SaveErpCharacteristicMappingRequest request, CancellationToken ct) =>
        Ok(ApiResponse<ErpCharacteristicMappingDto>.Ok(await _service.UpdateCharacteristicMappingAsync(id, request, CurrentUserId, ct)));

    [HttpPost("characteristics/{id:int}/deactivate")]
    public async Task<IActionResult> DeactivateCharacteristic(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpCharacteristicMappingDto>.Ok(await _service.SetCharacteristicMappingActiveAsync(id, false, CurrentUserId, ct)));

    [HttpPost("characteristics/{id:int}/reactivate")]
    public async Task<IActionResult> ReactivateCharacteristic(int id, CancellationToken ct) =>
        Ok(ApiResponse<ErpCharacteristicMappingDto>.Ok(await _service.SetCharacteristicMappingActiveAsync(id, true, CurrentUserId, ct)));
}
