using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.SignatureRequests;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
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
    private readonly SignatureRequestService _requests;

    public SignaturesController(SignatureRequestService requests) => _requests = requests;

    [HttpGet]
    public async Task<IActionResult> GetTrail([FromQuery] string entityType, [FromQuery] int entityId)
    {
        var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);
        return Ok(ApiResponse<object>.Ok(await _requests.GetRecordTrailAsync(entityType, entityId, userId)));
    }
}
