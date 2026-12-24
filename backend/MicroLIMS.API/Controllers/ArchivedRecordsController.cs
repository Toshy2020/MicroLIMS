using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Services;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// The frozen PDFs cut at each final decision - what an auditor asks for
// when they want the record "as issued" rather than as it looks now.
//
// Read-only by design: there is deliberately no POST/PUT/DELETE here, and
// none should be added, for the same reason ElectronicSignature has none.
// Archives are written only as a side effect of a signed decision.
[ApiController]
[Route("api/archived-records")]
[Authorize]
public class ArchivedRecordsController : ControllerBase
{
    private readonly ArchivedRecordAccessService _access;

    public ArchivedRecordsController(ArchivedRecordAccessService access)
    {
        _access = access;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);

    // Archived Sample copies follow laboratory scope: a viewer of only some of the sample's
    // laboratories sees that a copy exists (canDownload = false), a viewer of none sees nothing.
    [HttpGet]
    public async Task<IActionResult> GetForEntity([FromQuery] string entityType, [FromQuery] int entityId, CancellationToken ct = default)
    {
        var records = await _access.ListAsync(entityType, entityId, CurrentUserId, ct);
        return Ok(ApiResponse<object>.Ok(records));
    }

    // Serves the archived bytes. The integrity check runs on every read;
    // a mismatch is surfaced in a response header rather than silently
    // handing back a file that no longer matches what was signed for.
    // An unknown id and a copy the viewer has no right to know about answer the same 404.
    [HttpGet("{id}/download")]
    public async Task<IActionResult> Download(int id, CancellationToken ct = default)
    {
        var result = await _access.OpenAsync(id, CurrentUserId, ct);
        if (result is null) return NotFound(ApiResponse<object>.Fail($"Archived record {id} not found."));

        var (record, bytes, integrityOk) = result.Value;
        Response.Headers.Append("X-Archive-Integrity", integrityOk ? "verified" : "FAILED");
        return File(bytes, "application/pdf", record.FileName);
    }
}
