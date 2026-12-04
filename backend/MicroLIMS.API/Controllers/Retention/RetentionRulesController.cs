using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers.Retention;

[ApiController]
[Route("api/retention/rules")]
[Authorize]
public sealed class RetentionRulesController(RetentionRuleService rules) : ControllerBase
{
    private int UserId => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;

    [HttpGet]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> List([FromQuery] int? sectionId, CancellationToken ct) =>
        Ok(ApiResponse<IReadOnlyList<RetentionRuleDto>>.Ok(await rules.ListAsync(UserId, sectionId, ct)));

    [HttpGet("{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Get(int id, CancellationToken ct) =>
        Ok(ApiResponse<RetentionRuleDto>.Ok(await rules.GetAsync(id, UserId, ct)));

    [HttpPost]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Create(CreateRetentionRuleRequest request, CancellationToken ct) =>
        Ok(ApiResponse<RetentionRuleDto>.Ok(await rules.CreateAsync(request, UserId, ct)));

    [HttpPut("{id:int}")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Update(int id, UpdateRetentionRuleRequest request, CancellationToken ct) =>
        Ok(ApiResponse<RetentionRuleDto>.Ok(await rules.UpdateAsync(id, request, Version(), UserId, ct)));

    [HttpPost("{id:int}/recalculate")]
    [Authorize(Policy = PermissionConstants.RetentionManage)]
    public async Task<IActionResult> Recalculate(int id, RetentionReasonRequest request, CancellationToken ct) =>
        Ok(ApiResponse<int>.Ok(await rules.RecalculateOpenAsync(id, request.Reason, Version(), UserId, ct)));

    private uint Version() => RecordVersionMiddleware.ParseExpectedVersion(Request)
        ?? throw new BusinessRuleException(MessageCodes.RetentionVersionRequired, "An If-Match record version is required.");
}
