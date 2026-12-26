using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// The signature trail for a record - what an auditor asks to see.
// Read-only: there is deliberately no POST/PUT/DELETE here or anywhere
// else for ElectronicSignature - see the entity's append-only comment.
[ApiController]
[Route("api/signatures")]
[Authorize(Policy = PermissionConstants.SignaturesManage)]
public class SignaturesController : ControllerBase
{
    private readonly ElectronicSignatureService _signatures;

    private readonly SignatureRequestService _requests;

    public SignaturesController(ElectronicSignatureService signatures, SignatureRequestService requests)
    {
        _signatures = signatures;
        _requests = requests;
    }

    [HttpGet]
    public async Task<IActionResult> GetTrail([FromQuery] string entityType, [FromQuery] int entityId)
    {
        // A request's signatures are shown to whoever may see the request itself (refuses everyone else).
        if (entityType == nameof(SignatureRequest))
            await _requests.GetByIdAsync(entityId,
                int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture));
        return Ok(ApiResponse<object>.Ok(await _signatures.GetTrailAsync(entityType, entityId)));
    }
}
