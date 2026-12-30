using MicroLIMS.Shared.Exceptions;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.DocumentControl;

[ApiController]
[Authorize]
[Route("api/document-control")]
public class DocumentAuditController : ControllerBase
{
    private readonly IDocumentAuditService _auditService;

    public const string TruncatedHeader = "X-Export-Truncated";

    public DocumentAuditController(IDocumentAuditService auditService)
    {
        _auditService = auditService;
    }

    private int CurrentUserId =>
        int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpGet("audit")]
    public async Task<IActionResult> SearchAuditTrail([FromQuery] DocumentAuditFilterRequest filter, CancellationToken cancellationToken)
    {
        var result = await _auditService.SearchAuditLogsAsync(filter, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentAuditResponse>.Ok(result));
    }

    [HttpGet("documents/{id:int}/audit")]
    public async Task<IActionResult> GetDocumentAuditHistory(int id, [FromQuery] int? revisionId = null, CancellationToken cancellationToken = default)
    {
        var result = await _auditService.GetRecordAuditHistoryAsync(id, revisionId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<List<DocumentAuditItemDto>>.Ok(result));
    }

    [HttpPost("audit/export")]
    public async Task<IActionResult> ExportAuditTrail([FromBody] DocumentAuditFilterRequest filter, CancellationToken cancellationToken)
    {
        var (bytes, contentType, fileName, truncated) = await _auditService.ExportAuditTrailAsync(filter, CurrentUserId, cancellationToken: cancellationToken);

        Response.Headers["Content-Disposition"] = $"attachment; filename=\"{fileName}\"";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        // More rows match than one file holds: the screen says so. The file itself is unchanged.
        if (truncated)
            Response.Headers[TruncatedHeader] = "true";

        return File(bytes, contentType);
    }
}
