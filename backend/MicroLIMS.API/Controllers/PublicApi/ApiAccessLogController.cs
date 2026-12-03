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
}
