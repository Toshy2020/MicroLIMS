using System.Security.Claims;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/identification")]
[Authorize]
public sealed class IdentificationController(IsolateService isolates, IdentificationService attempts,
    IdentificationQueries queries) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpPost("isolates")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> Create(CreateIsolateRequest request, CancellationToken ct = default) =>
        Result(await isolates.CreateAsync(request, UserId, ct));

    [HttpPost("isolates/{id:int}/sub-cultures")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> SubCulture(int id, SubCultureRequest request, CancellationToken ct = default) =>
        Result(await isolates.SubCultureAsync(id, request, UserId, ct));

    [HttpPost("isolates/{id:int}/void")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> Void(int id, VoidIsolateRequest request, CancellationToken ct = default)
    {
        var version = RecordVersionMiddleware.ParseExpectedVersion(Request)
            ?? throw new BusinessRuleException(MessageCodes.IdentificationVersionRequired,
                "Reload the isolate record before submitting again.");
        return Result(await isolates.VoidAsync(id, request.Reason, version, UserId, ct));
    }

    [HttpPost("isolates/{id:int}/attempts/kit")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordKit(int id, KitIdentificationRequest request, CancellationToken ct = default) =>
        Result(await attempts.RecordKitAsync(id, request, UserId, ct));

    [HttpPost("isolates/{id:int}/attempts/simple-tests")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordSimpleTests(int id, SimpleIdentificationRequest request, CancellationToken ct = default) =>
        Result(await attempts.RecordSimpleTestsAsync(id, request, UserId, ct));

    [HttpPost("isolates/{id:int}/attempts/vitek-manual")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> RecordVitekManual(int id, VitekManualRequest request, CancellationToken ct = default) =>
        Result(await attempts.RecordVitekManualAsync(id, request, UserId, ct));

    [HttpGet("test-orders/{id:int}/isolates")]
    public async Task<IActionResult> ListForOrder(int id, int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await queries.ListForOrderAsync(id, UserId, page, pageSize, ct));

    [HttpGet("sample-locations/{id:int}/isolates")]
    public async Task<IActionResult> ListForLocation(int id, int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await queries.ListForLocationAsync(id, UserId, page, pageSize, ct));

    [HttpGet("isolates/{id:int}")]
    public async Task<IActionResult> Get(int id, int attemptPage = 1, int attemptPageSize = 50, CancellationToken ct = default) =>
        Result(await queries.GetAsync(id, UserId, attemptPage, attemptPageSize, ct));

    private IActionResult Result<T>(T value) => Ok(ApiResponse<T>.Ok(value));
}
