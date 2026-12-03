using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/public-api/access-log")]
[Authorize(Policy = PermissionConstants.ApiViewAccessLog)]
public class ApiAccessLogController(ApiAccessLogQuery query) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(int? clientId, long? beforeId, int pageSize = 50, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<ApiAccessLogDto>>.Ok(await query.ListAsync(clientId, beforeId, pageSize, ct)));

    [HttpGet("export")]
    public async Task<IActionResult> Export(
        [FromServices] DataExportAuditService exportAudit,
        [FromServices] TimeProvider time,
        int? clientId,
        CancellationToken cancellationToken = default)
    {
        var rows = await query.ExportAsync(clientId, cancellationToken);
        if (rows.Count > CsvExport.MaxRows)
            throw new InvalidOperationException("This filter matches more than 10,000 access-log rows. Filter by account and try again.");

        var csv = CsvExport.Encode(
            ["ID", "Client ID", "Key ID", "Method", "Path", "Query Parameters", "Status Code",
                "Result Count", "Duration (ms)", "Occurred At UTC", "Client IP"],
            rows.Select<ApiAccessLogDto, object?[]>(r =>
                [r.Id, r.ClientId, r.KeyId, ClientKeyDefaults.RedactCredential(r.Method), ClientKeyDefaults.RedactCredential(r.Path),
                    ClientKeyDefaults.RedactCredential(r.QueryParamsJson), r.StatusCode, r.ResultCount,
                    r.DurationMs, r.OccurredAtUtc, r.ClientIp]));
        var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);
        var filters = JsonSerializer.Serialize(new { clientId });
        await exportAudit.LogExportAsync(userId, filters, rows.Count, "ApiAccessLogCsv", cancellationToken);
        return File(csv, "text/csv", $"microlims-api-access-log-{time.GetUtcNow():yyyyMMdd-HHmmss}.csv");
    }
}
