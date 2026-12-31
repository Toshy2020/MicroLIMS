using MicroLIMS.Shared.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

// The sample's full corrected details (see SampleCorrectionRequest), plus the
// reason and the signer's password.
public record CorrectSampleRequest(
    string Reason,
    string Password,
    string ControlNumber,
    string SampledBy,
    int CauseOfTestingId,
    string? BatchNumber = null,
    DateTime? MfgDate = null,
    DateTime? ExpDate = null,
    string? SampleQuantity = null,
    string? ProductionStage = null,
    string? PreviousProductName = null,
    string? PreviousProductBatchNumber = null,
    string? StorageCondition = null,
    int? StorageTimeHours = null,
    int? ItemId = null,
    int? WaterDepartmentId = null,
    int? DepartmentId = null,
    int? MachineId = null,
    string? Grade = null);

public record AssignAnalystRequest(int? AnalystUserId, string? Reason);

public record AssignTestAnalystsRequest(List<TestAnalystAssignment> Assignments, string? Reason);

public record VoidSampleRequest(string Reason, string Password, string? ExpectedMeaning = null);

public record AddLaboratoryRequest(int SectionId, string Password, string Reason, string? ExpectedMeaning = null);

public record SelectSampleTestsRequest(List<string> TestCodes, string Password, string? Comment);

[ApiController]
[Route("api/samples")]
[Authorize]
public class SampleController : ControllerBase
{
    private readonly IReceivingService _receivingService;
    private readonly SampleCorrectionService _correctionService;
    private readonly SampleAssignmentService _assignmentService;
    private readonly IUserSectionScopeService _scopeService;
    private readonly AddLaboratoryService _addLaboratory;
    private readonly ReceiptLabService _receiptLabs;
    private readonly SampleTestSelectionService _testSelection;
    private readonly SampleBatchReceiveService _batchReceive;
    private readonly SampleBulkAssignmentService? _bulkAssign;

    public SampleController(
        IReceivingService receivingService,
        SampleCorrectionService correctionService,
        SampleAssignmentService assignmentService,
        IUserSectionScopeService scopeService,
        AddLaboratoryService addLaboratory,
        ReceiptLabService receiptLabs,
        SampleTestSelectionService testSelection,
        SampleBatchReceiveService batchReceive,
        SampleBulkAssignmentService? bulkAssign = null)
    {
        _testSelection = testSelection;
        _receivingService = receivingService;
        _correctionService = correctionService;
        _assignmentService = assignmentService;
        _scopeService = scopeService;
        _addLaboratory = addLaboratory;
        _receiptLabs = receiptLabs;
        _batchReceive = batchReceive;
        _bulkAssign = bulkAssign;
    }

    private int CurrentUserId => int.Parse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)!.Value);
    private bool CanReceiveForAnyLab => User.HasClaim("permission", PermissionConstants.SamplesReceive);

    [HttpPost]
    [Authorize(Policy = PermissionConstants.SamplesReceiveOwnLab)]
    public async Task<IActionResult> Receive(ReceiveItemBasedSampleRequest request, CancellationToken ct = default)
    {
        // UnauthorizedAccessException (targeting a lab outside the
        // user's scope) is mapped globally by ExceptionMiddleware to
        // 403, so it is deliberately left uncaught here.
        var targets = await _receiptLabs.ResolveTargetsAsync(CurrentUserId, CanReceiveForAnyLab, request.TargetSectionIds, ct);
        var sample = await _receivingService.ReceiveSampleAsync(new ItemBasedReceiveRequest(
            request.ItemId, request.CauseOfTestingId, request.SampleQuantity, request.SampledBy,
            request.BatchNumber, request.ControlNumber, request.MfgDate, request.ExpDate,
            request.ProductionStage, CurrentUserId, targets, request.Grade, request.CustomerId,
            request.RetentionQuantity, request.RetentionQuantityUnit, request.RetentionSectionId), ct);
        return Ok(ApiResponse<object>.Ok(sample));
    }

    // All four single-row receive actions (Sample, Water, EM, AfterCleaning)
    // require SamplesReceiveOwnLab, so the same policy applies to every category.
    [HttpPost("receive-batch")]
    [Authorize(Policy = PermissionConstants.SamplesReceiveOwnLab)]
    public async Task<IActionResult> ReceiveBatch(BatchReceiveRequest request, CancellationToken ct = default)
    {
        var result = await _batchReceive.ReceiveAsync(request, CurrentUserId, CanReceiveForAnyLab, ct);
        return Ok(ApiResponse<BatchReceiveResult>.Ok(result));
    }

    // The water points, rooms or machine parts that can be chosen while receiving, with why some cannot.
    [HttpGet("preparation-choices")]
    [Authorize(Policy = PermissionConstants.SamplesReceiveOwnLab)]
    public async Task<IActionResult> PreparationChoices(
        [FromServices] ReceiptChoicesService choices,
        [FromQuery] MicroLIMS.Domain.Enums.SampleCategory category, [FromQuery] int groupId,
        [FromQuery] int? labSectionId = null, [FromQuery] int? previousProductItemId = null,
        [FromQuery] string? techniques = null, CancellationToken ct = default) =>
        Ok(ApiResponse<object>.Ok(await choices.GetAsync(CurrentUserId, category, groupId, labSectionId, previousProductItemId,
            techniques?.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), ct)));

    // Lists which laboratories the given item's assigned tests belong to,
    // so the Receiving page's lab picker only ever offers real choices.
    [HttpGet("receipt-labs")]
    public async Task<IActionResult> ReceiptLabs([FromQuery] int itemId, CancellationToken ct = default) =>
        Ok(ApiResponse<object>.Ok(await _receiptLabs.GetForItemAsync(itemId, CurrentUserId, CanReceiveForAnyLab, ct)));

    // Analysts record the work; correcting or voiding the sample record is
    // for a Reviewer, Section Head or System Administrator.
    [HttpPut("{id}/correct")]
    [Authorize(Policy = PermissionConstants.SamplesCorrect)]
    public async Task<IActionResult> Correct(int id, CorrectSampleRequest request, CancellationToken ct = default)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct: ct);
        var sample = await _correctionService.CorrectAsync(
            id,
            new SampleCorrectionRequest(
                request.ControlNumber, request.SampledBy, request.CauseOfTestingId,
                request.BatchNumber, request.MfgDate, request.ExpDate, request.SampleQuantity,
                request.ProductionStage, request.PreviousProductName, request.PreviousProductBatchNumber,
                request.StorageCondition, request.StorageTimeHours,
                request.ItemId, request.WaterDepartmentId, request.DepartmentId, request.MachineId, request.Grade),
            request.Reason,
            request.Password,
            CurrentUserId,
            HttpContext.Connection.RemoteIpAddress?.ToString(), ct);
        return Ok(ApiResponse<object>.Ok(sample));
    }

    [HttpPut("{id}/assign-analyst")]
    [Authorize(Policy = PermissionConstants.SamplesAssignAnalyst)]
    public async Task<IActionResult> AssignAnalyst(int id, AssignAnalystRequest request, CancellationToken ct = default)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct);
        var sample = await _assignmentService.AssignAnalystAsync(id, request.AnalystUserId, CurrentUserId, request.Reason, ct);
        return Ok(ApiResponse<object>.Ok(sample));
    }

    [HttpPost("bulk-assign")]
    [Authorize(Policy = PermissionConstants.SamplesAssignAnalyst)]
    public async Task<IActionResult> BulkAssign(BulkAssignRequest request, CancellationToken ct = default)
    {
        var result = await _bulkAssign!.AssignAsync(request, CurrentUserId, ct);
        return Ok(ApiResponse<BulkAssignResult>.Ok(result));
    }

    // Each test on the sample, who is on it, and who the caller may put on it.
    [HttpGet("{id}/assignment-options")]
    [Authorize(Policy = PermissionConstants.SamplesAssignAnalyst)]
    public async Task<IActionResult> AssignmentOptions(int id, CancellationToken ct = default)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct);
        return Ok(ApiResponse<object>.Ok(await _assignmentService.GetAssignmentOptionsAsync(id, CurrentUserId, ct)));
    }

    // A different analyst per test, saved together.
    [HttpPut("{id}/test-assignments")]
    [Authorize(Policy = PermissionConstants.SamplesAssignAnalyst)]
    public async Task<IActionResult> AssignTestAnalysts(int id, AssignTestAnalystsRequest request, CancellationToken ct = default)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct);
        var sample = await _assignmentService.AssignTestsAsync(id, request.Assignments ?? new(), CurrentUserId, request.Reason, ct);
        return Ok(ApiResponse<object>.Ok(sample));
    }

    // Matches the exact permission and scope rules of each corresponding submit endpoint:
    // - Void / CustomerChange: SamplesCorrect + EnsureSampleAccessAsync
    // - Reopen (AddLaboratory): SamplesReceive only, no EnsureSampleAccessAsync (CONF-062)
    // An identity replacement has no preview here: its screen reads it with the isolate (ReadReplacementContextAsync).
    [HttpGet("{id}/change-approval")]
    public async Task<IActionResult> GetChangeApproval(
        int id,
        [FromQuery] PostDecisionChangeKind kind,
        [FromServices] PermissionService permissions,
        [FromServices] MicroLIMS.Application.Services.SignatureRequests.SignatureRequestService signatureRequests,
        CancellationToken ct = default)
    {
        switch (kind)
        {
            case PostDecisionChangeKind.Void:
            case PostDecisionChangeKind.CustomerChange:
                if (!await permissions.UserHasPermissionAsync(CurrentUserId, PermissionConstants.SamplesCorrect, ct))
                    return Forbid();
                await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct: ct);
                break;

            case PostDecisionChangeKind.Reopen:
                if (!await permissions.UserHasPermissionAsync(CurrentUserId, PermissionConstants.SamplesReceive, ct))
                    return Forbid();
                break;

            default:
                return BadRequest(ApiResponse<object>.Fail("Unsupported change kind."));
        }

        return Ok(ApiResponse<object>.Ok(
            await signatureRequests.GetSampleChangeApprovalPreviewAsync(id, kind, ct)));
    }

    [HttpPost("{id}/void")]
    [Authorize(Policy = PermissionConstants.SamplesCorrect)]
    public async Task<IActionResult> Void(int id, [FromBody] VoidSampleRequest request, CancellationToken ct = default)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct: ct);
        var outcome = await _correctionService.VoidAsync(
            id, request.Reason, request.Password, CurrentUserId, HttpContext.Connection.RemoteIpAddress?.ToString(), ct,
            request.ExpectedMeaning);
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
        return Ok(ApiResponse<object>.Ok(outcome.Sample!));
    }

    // Periodic retest: the tests of the laboratories still pending; canSelect marks those the caller may choose
    // (read-only for everyone else with access to the sample).
    [HttpGet("{id}/test-selection")]
    public async Task<IActionResult> GetTestSelection(int id, CancellationToken ct)
    {
        await _scopeService.EnsureSampleAccessAsync(CurrentUserId, id, ct);
        return Ok(ApiResponse<object>.Ok(await _testSelection.GetEligibleAsync(id, CurrentUserId, ct)));
    }

    [HttpPost("{id}/test-selection")]
    [Authorize(Policy = PermissionConstants.SamplesCorrect)]
    public async Task<IActionResult> SelectTests(int id, SelectSampleTestsRequest request, CancellationToken ct)
    {
        await _testSelection.SelectAsync(id, new SelectTestsRequest(request.TestCodes ?? new(), request.Password, request.Comment),
            CurrentUserId, HttpContext.Connection.RemoteIpAddress?.ToString(), ct);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    // A second laboratory's tests added to a sample already received -
    // same sample, same reference number.
    [HttpPost("{id}/laboratories")]
    [Authorize(Policy = PermissionConstants.SamplesReceive)]
    public async Task<IActionResult> AddLaboratory(int id, AddLaboratoryRequest request, CancellationToken ct = default)
    {
        var outcome = await _addLaboratory.AddAsync(id, request.SectionId, CurrentUserId, request.Password, request.Reason,
            HttpContext.Connection.RemoteIpAddress?.ToString(), ct, request.ExpectedMeaning);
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
        return Ok(ApiResponse<object>.Ok(new { }));
    }
}
