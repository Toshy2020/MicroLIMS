using System.Security.Claims;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Interfaces;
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
    IdentificationQueries queries, IdentificationAcceptance acceptance, IdentificationMasterData masterData,
    IdentificationRequirementService requirements, IUserSectionScopeService scope) : ControllerBase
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
    public async Task<IActionResult> ListForOrder(int id, int page = 1, int pageSize = 50,
        CancellationToken ct = default, int? workflowStepResultId = null) =>
        Result(await queries.ListForOrderAsync(id, UserId, page, pageSize, ct, workflowStepResultId));

    [HttpGet("sample-locations/{id:int}/isolates")]
    public async Task<IActionResult> ListForLocation(int id, int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await queries.ListForLocationAsync(id, UserId, page, pageSize, ct));

    [HttpGet("isolates/{id:int}/allowed-simple-tests")]
    public async Task<IActionResult> AllowedSimpleTests(int id, CancellationToken ct = default) =>
        Result(await attempts.GetAllowedSimpleTestsAsync(id, UserId, ct));

    [HttpGet("isolates/{id:int}")]
    public async Task<IActionResult> Get(int id, int attemptPage = 1, int attemptPageSize = 50, CancellationToken ct = default) =>
        Result(await queries.GetAsync(id, UserId, attemptPage, attemptPageSize, ct));

    [HttpPost("attempts/{id:int}/accept")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> Accept(int id, CancellationToken ct = default) =>
        Result(await acceptance.AcceptAsync(id, ExpectedVersion(), UserId, ct));

    [HttpPost("attempts/{id:int}/choose")]
    [Authorize(Policy = PermissionConstants.TestWorkflowExecute)]
    public async Task<IActionResult> Choose(int id, ChooseIdentificationRequest request, CancellationToken ct = default) =>
        Result(await acceptance.ChooseAsync(id, ExpectedVersion(), request, UserId, ct));

    [HttpPost("attempts/{id:int}/confirm")]
    [Authorize(Policy = PermissionConstants.IdentificationConfirm)]
    public async Task<IActionResult> Confirm(int id, ConfirmIdentificationRequest request, CancellationToken ct = default)
    {
        var outcome = await acceptance.ConfirmAsync(id, ExpectedVersion(), request, UserId, ct);
        if (outcome.Waiting)
        {
            return StatusCode(StatusCodes.Status202Accepted, ApiResponse<object>.Ok(new
            {
                status = "Waiting",
                requestId = outcome.Request!.Id,
                deliveryWarning = outcome.Request.DeliveryWarning,
                request = outcome.Request
            }));
        }
        return Result(outcome.Attempt);
    }

    [HttpGet("mappings")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> ListMappings(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await masterData.MappingsPageAsync(UserId, page, pageSize, ct));

    [HttpPut("mappings")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> Map(MappingRequest request, CancellationToken ct = default) =>
        Result(await masterData.MapAsync(request, UserId, ct));

    [HttpDelete("mappings/{id:int}")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> DeleteMapping(int id, CancellationToken ct = default)
    {
        await masterData.DeleteMappingAsync(id, UserId, ct);
        return NoContent();
    }

    [HttpGet("thresholds")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> ListThresholds(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await masterData.ThresholdsPageAsync(UserId, page, pageSize, ct));

    [HttpPut("thresholds")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> SetThreshold(ThresholdRequest request, CancellationToken ct = default) =>
        Result(await masterData.SetThresholdAsync(request, UserId, ct));

    [HttpDelete("thresholds/{id:int}")]
    [Authorize(Policy = PermissionConstants.IdentificationConfigure)]
    public async Task<IActionResult> DeleteThreshold(int id, CancellationToken ct = default)
    {
        await masterData.DeleteThresholdAsync(id, UserId, ct);
        return NoContent();
    }

    [HttpGet("open")]
    public async Task<IActionResult> ListOpen(int page = 1, int pageSize = 50, CancellationToken ct = default) =>
        Result(await requirements.OpenPageAsync(await scope.GetReadableSectionIdsAsync(UserId, ct), page, pageSize, ct));

    [HttpGet("queue")]
    public async Task<IActionResult> ListQueue(int page = 1, int pageSize = 25, CancellationToken ct = default) =>
        Result(await queries.QueuePageAsync(UserId, page, pageSize, ct));

    [HttpGet("samples/{id:int}/requirements")]
    public async Task<IActionResult> GetRequirements(int id, CancellationToken ct = default)
    {
        try
        {
            await scope.EnsureSampleAccessAsync(UserId, id, ct, SectionAccess.Read);
        }
        catch (UnauthorizedAccessException)
        {
            throw new CodedAccessDeniedException(MessageCodes.IdentificationSectionAccessDenied,
                "This identification record belongs to a section you cannot access.");
        }
        var sections = await scope.GetReadableSectionIdsAsync(UserId, ct);
        return Result(await requirements.GetOpenForSectionsAsync(id, sections, ct));
    }

    private uint ExpectedVersion() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.IdentificationVersionRequired,
            "Reload the isolate record before submitting again.");

    private IActionResult Result<T>(T value) => Ok(ApiResponse<T>.Ok(value));
}
