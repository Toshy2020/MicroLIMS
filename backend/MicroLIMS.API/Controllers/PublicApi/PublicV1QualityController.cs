using System.Globalization;
using System.Diagnostics.CodeAnalysis;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Enums;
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
[ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound, "application/json")]
[ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status429TooManyRequests, "application/json")]
public sealed class PublicV1QualityController(PublicV1QualityQuery query) : ControllerBase
{
    [HttpGet("oos-investigations")]
    [ProducesResponseType(typeof(PublicPage<PublicOosInvestigation>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    public async Task<IActionResult> Investigations([FromQuery] DateTimeOffset? changedSince, [FromQuery] int? sectionId,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        if (!TryGetInternalPrincipal(out var principal)) return Missing();
        if (!HasTimeZone(changedSince)) return InvalidFilter("Provide a changedSince timestamp with a time zone.");
        return PageResult(await query.InvestigationsAsync(principal, changedSince, sectionId, page, pageSize, ct));
    }

    [HttpGet("quality-records")]
    [ProducesResponseType(typeof(PublicPage<PublicQualityRecord>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    public async Task<IActionResult> Records([FromQuery] DateTimeOffset? changedSince, [FromQuery] QualityRecordType? type,
        [FromQuery] int? sectionId, [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        if (!TryGetInternalPrincipal(out var principal)) return Missing();
        if (!HasTimeZone(changedSince) || (type is { } value && !Enum.IsDefined(value)))
            return InvalidFilter("Provide a valid type and a changedSince timestamp with a time zone.");
        return PageResult(await query.RecordsAsync(principal, changedSince, type, sectionId, page, pageSize, ct));
    }

    [HttpGet("documents")]
    [ProducesResponseType(typeof(PublicPage<PublicDocument>), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    public async Task<IActionResult> Documents([FromQuery] DateTimeOffset? changedSince, [FromQuery] int? sectionId,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default)
    {
        if (!TryGetInternalPrincipal(out var principal)) return Missing();
        if (!HasTimeZone(changedSince)) return InvalidFilter("Provide a changedSince timestamp with a time zone.");
        return PageResult(await query.DocumentsAsync(principal, changedSince, sectionId, page, pageSize, ct));
    }

    [HttpGet("documents/{code}/file")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, "application/pdf")]
    public async Task<IActionResult> Download(string code, CancellationToken ct)
    {
        if (!User.TryGetPublicApiPrincipal(out var principal)) return Missing();
        var result = await query.DownloadAsync(principal, code, ct);
        if (result is not { } file) return Missing();

        HttpContext.Items[ApiAccessLogKeys.ResultCount] = 1;
        return File(file.Bytes, "application/pdf", file.FileName);
    }

    [HttpGet("kpis")]
    [ProducesResponseType(typeof(KpiDashboardDto), StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest, "application/json")]
    public async Task<IActionResult> Kpis([FromQuery] string? month, [FromQuery] int? sectionId, CancellationToken ct)
    {
        if (!TryGetInternalPrincipal(out var principal)) return Missing();
        if (!DateOnly.TryParseExact(month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var first)
            || first == DateOnly.MinValue || first == new DateOnly(9999, 12, 1) || sectionId is not > 0)
            return InvalidFilter("Provide month as YYYY-MM and a positive sectionId.");

        var result = await query.KpisAsync(principal, first, sectionId.Value, ct);
        if (result is null) return Missing();

        HttpContext.Items[ApiAccessLogKeys.ResultCount] = result.Kpis.Count;
        return Ok(result);
    }

    private bool TryGetInternalPrincipal([NotNullWhen(true)] out PublicApiPrincipal? principal) =>
        User.TryGetPublicApiPrincipal(out principal) && principal.AccountType == ServiceAccountType.Internal;

    private bool HasTimeZone(DateTimeOffset? changedSince)
    {
        if (changedSince is null) return !Request.Query.ContainsKey("changedSince");
        var value = Request.Query["changedSince"].ToString().Trim();
        return value.EndsWith("Z", StringComparison.OrdinalIgnoreCase)
            || (value.Length >= 6 && value[^6] is '+' or '-' && value[^3] == ':');
    }

    private IActionResult PageResult<T>(PublicPage<T>? result)
    {
        if (result is null) return Missing();

        HttpContext.Items[ApiAccessLogKeys.ResultCount] = result.Items.Count;
        return Ok(result);
    }

    private NotFoundObjectResult Missing() =>
        NotFound(Error(MessageCodes.PublicApiRecordNotFound, "Record not found."));

    private BadRequestObjectResult InvalidFilter(string message) =>
        BadRequest(Error(MessageCodes.PublicApiInvalidFilter, message));

    private static ApiResponse<object> Error(string code, string message) =>
        ApiResponse<object>.Fail(message, null, null, [new(code, null, message)]);
}
