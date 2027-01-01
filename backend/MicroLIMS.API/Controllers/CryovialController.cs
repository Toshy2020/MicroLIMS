using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

public record IdentityConfirmationRowRequest(int MediaId, int IncubatorEquipmentId, DateTime IncubationStart, DateTime IncubationEnd, string ObservationText);
public record PrepareCryovialsHttpRequest(
    int MaterialId, int NumberOfVialsPrepared, DateTime ExpiryDate, string StorageCondition, bool PhysicalCheckConfirmed, string PhysicalCheckText,
    List<IdentityConfirmationRowRequest> Panel, int DiscsUsed);
public record ApproveRequest(bool Approved, string Password, string? Comment);
public record ThawVialRequest(string? Notes);
public record DestroyCryovialRequest(string? Reason, string Password);
public record MoveCryovialStorageRequest(int? EquipmentId, string? LocationText, string Reason);

// Cryovial batches - prepared directly from a LyophilizedMicroorganism
// Material row, identity-confirmed, and approval-gated before GPT can
// reference them.
[ApiController]
[Route("api/cryovials")]
[Authorize(Policy = PermissionConstants.CryovialsManage)]
public class CryovialController : ControllerBase
{
    private readonly CryovialService _service;
    private readonly CryovialSummaryService _summary;
    private readonly IUserSectionScopeService _scopeService;

    public CryovialController(CryovialService service, CryovialSummaryService summary, IUserSectionScopeService scopeService)
    {
        _scopeService = scopeService;
        _service = service;
        _summary = summary;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    [HttpGet]
    public async Task<IActionResult> GetAll() => Ok(ApiResponse<object>.Ok(await _service.GetAllAsync((await _scopeService.GetReadableSectionIdsAsync(CurrentUserId)))));

    [HttpPost("prepare")]
    public async Task<IActionResult> PrepareCryovials(PrepareCryovialsHttpRequest r) =>
        Ok(ApiResponse<object>.Ok(await _service.PrepareCryovialsAsync(new PrepareCryovialsRequest(
            r.MaterialId, r.NumberOfVialsPrepared, r.ExpiryDate, r.StorageCondition, r.PhysicalCheckConfirmed, r.PhysicalCheckText,
            r.Panel.Select(p => new IdentityConfirmationRow(p.MediaId, p.IncubatorEquipmentId, p.IncubationStart, p.IncubationEnd, p.ObservationText)).ToList(),
            r.DiscsUsed, CurrentUserId))));

    [HttpPost("{id}/approve")]
    [Authorize(Policy = PermissionConstants.CryovialsApprove)]
    public async Task<IActionResult> Approve(int id, ApproveRequest r)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id);
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        return Ok(ApiResponse<object>.Ok(await _service.ApproveAsync(id, r.Approved, CurrentUserId, r.Password, r.Comment, ip)));
    }

    [HttpPost("{id}/destroy")]
    public async Task<IActionResult> Destroy(int id, [FromBody] DestroyCryovialRequest r)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id);
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        await _service.DestroyAsync(id, CurrentUserId, r.Password, r.Reason, ip);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    [HttpPost("{id}/thaw")]
    public async Task<IActionResult> ThawVial(int id, ThawVialRequest r)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id);
        return Ok(ApiResponse<object>.Ok(await _service.ThawVialAsync(id, CurrentUserId, r.Notes)));
    }

    [HttpPost("{id}/move-storage")]
    // Moving a cryovial batch is a supervisory action: limited to the roles
    // that approve batches (System Administrator, Section Head).
    [Authorize(Policy = PermissionConstants.CryovialsApprove)]
    public async Task<IActionResult> MoveStorage(int id, [FromBody] MoveCryovialStorageRequest r)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id);
        return Ok(ApiResponse<object>.Ok(await _service.MoveStorageAsync(id, CurrentUserId, r.EquipmentId, r.LocationText, r.Reason)));
    }

    [HttpGet("{id}/summary")]
    public async Task<IActionResult> GetSummary(int id)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var summary = await _summary.GetSummaryAsync(id);
        if (summary is null) return NotFound(ApiResponse<object>.Fail($"Cryovial batch {id} not found."));
        return Ok(ApiResponse<object>.Ok(summary));
    }

    [HttpGet("{id}/summary/pdf")]
    public async Task<IActionResult> GetSummaryPdf(int id)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var result = await _summary.GenerateSummaryPdfAsync(id);
        if (result is null) return NotFound(ApiResponse<object>.Fail($"Cryovial batch {id} not found."));
        return File(result.Value.bytes, "application/pdf", $"{result.Value.fileNameStem}.pdf");
    }

    [HttpGet("{id}/summary/word")]
    public async Task<IActionResult> GetSummaryWord(int id)
    {
        await _scopeService.EnsureCryovialAccessAsync(CurrentUserId, id, access: SectionAccess.Read);
        var result = await _summary.GenerateSummaryWordAsync(id);
        if (result is null) return NotFound(ApiResponse<object>.Fail($"Cryovial batch {id} not found."));
        return File(result.Value.bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", $"{result.Value.fileNameStem}.docx");
    }
}
