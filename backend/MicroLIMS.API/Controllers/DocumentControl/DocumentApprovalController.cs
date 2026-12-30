using MicroLIMS.Shared.Exceptions;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.DocumentControl;

[ApiController]
[Authorize]
[Route("api/document-control")]
public class DocumentApprovalController : ControllerBase
{
    private readonly IDocumentApprovalService _approvalService;

    public DocumentApprovalController(IDocumentApprovalService approvalService)
    {
        _approvalService = approvalService;
    }

    private int CurrentUserId =>
        int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);

    [HttpPost("revisions/{revisionId:int}/approvals")]
    public async Task<IActionResult> CreateApprovalTask(int revisionId, [FromBody] CreateApprovalTaskRequest request, CancellationToken cancellationToken)
    {
        var result = await _approvalService.CreateApprovalTaskAsync(revisionId, request, CurrentUserId, cancellationToken: cancellationToken);
        return CreatedAtAction(nameof(GetApprovalTask), new { approvalTaskId = result.Id },
            ApiResponse<DocumentApprovalTaskDto>.Ok(result, "Approval task created successfully."));
    }

    [HttpGet("revisions/{revisionId:int}/active-approval")]
    public async Task<IActionResult> GetActiveApprovalTask(int revisionId, CancellationToken cancellationToken)
    {
        var task = await _approvalService.GetActiveApprovalTaskForRevisionAsync(revisionId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentApprovalTaskDto?>.Ok(task));
    }

    [HttpGet("approvals/{approvalTaskId:int}")]
    public async Task<IActionResult> GetApprovalTask(int approvalTaskId, CancellationToken cancellationToken)
    {
        var task = await _approvalService.GetApprovalTaskByIdAsync(approvalTaskId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<DocumentApprovalTaskDto>.Ok(task));
    }

    [HttpGet("approvals")]
    public async Task<IActionResult> GetApprovalTasks(
        [FromQuery] int? revisionId,
        [FromQuery] int? approverUserId,
        [FromQuery] DocumentApprovalTaskStatus? status, CancellationToken cancellationToken)
    {
        var tasks = await _approvalService.GetApprovalTasksAsync(revisionId, approverUserId, status, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<IReadOnlyList<DocumentApprovalTaskDto>>.Ok(tasks));
    }

    [HttpGet("approvals/{approvalTaskId:int}/dossier")]
    public async Task<IActionResult> GetApprovalDossier(int approvalTaskId, CancellationToken cancellationToken)
    {
        var dossier = await _approvalService.GetApprovalDossierAsync(approvalTaskId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<ApprovalDossierDto>.Ok(dossier));
    }

    [HttpGet("approvals/{approvalTaskId:int}/readiness")]
    public async Task<IActionResult> ValidateApprovalReadiness(int approvalTaskId, CancellationToken cancellationToken)
    {
        var readiness = await _approvalService.ValidateApprovalReadinessAsync(approvalTaskId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<ApprovalReadinessDto>.Ok(readiness));
    }

    [HttpPost("approvals/{approvalTaskId:int}/decide")]
    public async Task<IActionResult> ExecuteApprovalDecision(int approvalTaskId, [FromBody] ExecuteApprovalDecisionRequest request, CancellationToken cancellationToken)
    {
        try
        {
            var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
            var result = await _approvalService.ExecuteApprovalDecisionAsync(approvalTaskId, request, CurrentUserId, ip, cancellationToken: cancellationToken);
            return Ok(ApiResponse<DocumentApprovalTaskDto>.Ok(result, $"Approval decision '{request.Decision}' executed successfully."));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(ApiResponse<object>.Fail(ex.Message));
        }
    }

    [HttpPost("approvals/{approvalTaskId:int}/sign")]
    public async Task<IActionResult> SignApproval(int approvalTaskId, [FromBody] SignApprovalRequest request, CancellationToken cancellationToken)
    {
        try
        {
            var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
            var decideRequest = new ExecuteApprovalDecisionRequest(
                Decision: DocumentApprovalDecision.Approve,
                DecisionNotes: request.DecisionNotes,
                EffectiveDate: request.EffectiveDate,
                Password: request.Password
            );

            var result = await _approvalService.ExecuteApprovalDecisionAsync(approvalTaskId, decideRequest, CurrentUserId, ip, cancellationToken: cancellationToken);
            return Ok(ApiResponse<DocumentApprovalTaskDto>.Ok(result, "21 CFR Part 11 Electronic signature applied and revision approved successfully."));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(ApiResponse<object>.Fail(ex.Message));
        }
    }

    [HttpGet("approvals/{approvalTaskId:int}/signature")]
    public async Task<IActionResult> GetApprovalSignature(int approvalTaskId, CancellationToken cancellationToken)
    {
        var signature = await _approvalService.GetApprovalSignatureAsync(approvalTaskId, CurrentUserId, cancellationToken: cancellationToken);
        return Ok(ApiResponse<ElectronicSignatureDto?>.Ok(signature));
    }
}
