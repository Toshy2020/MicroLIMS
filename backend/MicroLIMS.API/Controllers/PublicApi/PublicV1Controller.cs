using MicroLIMS.API.Authorization;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/public/v1")]
[Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ServiceAccountPolicy)]
[EnableRateLimiting(RateLimitingPolicies.PublicApi)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status401Unauthorized, "application/json")]
[ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status403Forbidden, "application/json")]
[ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status429TooManyRequests, "application/json")]
public sealed class PublicV1Controller(PublicV1Query query) : ControllerBase
{
    [HttpGet("samples")]
    [ProducesResponseType(typeof(PublicPage<PublicSample>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    public async Task<ActionResult<PublicPage<PublicSample>>> Samples(
        [FromQuery] DateTimeOffset? changedSince, [FromQuery] PublicSampleStatus? status,
        [FromQuery] string? itemCode, [FromQuery] string? batch,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        if (!HasTimeZone(changedSince) || (status is { } value && !Enum.IsDefined(value))) return InvalidFilter();
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();

        var result = await query.SamplesAsync(principal, changedSince, status, itemCode, batch, page, pageSize, ct);
        return result is null ? Missing() : WithCount(result, result.Items.Count);
    }

    [HttpGet("samples/{number}")]
    [ProducesResponseType(typeof(PublicSample), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
    public async Task<ActionResult<PublicSample>> Sample(string number, CancellationToken ct = default)
    {
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();
        var result = await query.SampleAsync(principal, number, ct);
        return result is null ? Missing() : WithCount(result, 1);
    }

    [HttpGet("samples/{number}/results")]
    [ProducesResponseType(typeof(IReadOnlyList<PublicResult>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
    public async Task<ActionResult<IReadOnlyList<PublicResult>>> Results(string number, CancellationToken ct = default)
    {
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();
        var result = await query.ResultsAsync(principal, number, ct);
        return result is null ? Missing() : WithCount(result, result.Count);
    }

    [HttpGet("samples/{number}/certificate")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
    public async Task<IActionResult> Certificate(string number, CancellationToken ct = default)
    {
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();
        var result = await query.CertificateAsync(principal, number, ct);
        if (result is not { } file) return Missing();

        HttpContext.Items[ApiAccessLogKeys.ResultCount] = 1;
        Response.Headers["X-Content-SHA256"] = file.Hash;
        return File(file.Bytes, "application/pdf", file.FileName);
    }

    [HttpGet("items")]
    [ProducesResponseType(typeof(PublicPage<PublicItem>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
    public async Task<ActionResult<PublicPage<PublicItem>>> Items([FromQuery] DateTimeOffset? changedSince,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        if (!HasTimeZone(changedSince)) return InvalidFilter();
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();

        var result = await query.ItemsAsync(principal, changedSince, page, pageSize, ct);
        return result is null ? Missing() : WithCount(result, result.Items.Count);
    }

    private bool HasTimeZone(DateTimeOffset? changedSince)
    {
        if (changedSince is null) return !Request.Query.ContainsKey("changedSince");
        var value = Request.Query["changedSince"].ToString().Trim();
        return value.EndsWith("Z", StringComparison.OrdinalIgnoreCase)
            || (value.Length >= 6 && value[^6] is '+' or '-' && value[^3] == ':');
    }

    private OkObjectResult WithCount<T>(T data, int count)
    {
        HttpContext.Items[ApiAccessLogKeys.ResultCount] = count;
        return Ok(data);
    }

    private NotFoundObjectResult Missing() =>
        NotFound(Error(MessageCodes.PublicApiRecordNotFound, "Record not found."));

    private BadRequestObjectResult InvalidFilter() =>
        BadRequest(Error(MessageCodes.PublicApiInvalidFilter, "Provide a valid status and a changedSince timestamp with a time zone."));

    private static ApiResponse<object> Error(string code, string message) =>
        ApiResponse<object>.Fail(message, null, null, [new(code, null, message)]);
}
