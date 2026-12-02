using MicroLIMS.API.Authorization;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Middleware;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Swashbuckle.AspNetCore.Swagger;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/public/v1/openapi.json")]
[ApiExplorerSettings(IgnoreApi = true)]
[Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ServiceAccountPolicy)]
[EnableRateLimiting(RateLimitingPolicies.PublicApi)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class PublicV1OpenApiController(ISwaggerProvider swagger) : ControllerBase
{
    [HttpGet]
    public IActionResult Get()
    {
        if (!User.TryGetPublicApiPrincipal(out _)) return Forbid(ClientKeyDefaults.Scheme);

        HttpContext.Items[ApiAccessLogKeys.ResultCount] = 1;
        return Content(PublicV1OpenApi.Serialize(swagger.GetSwagger(PublicV1OpenApi.DocumentName)), "application/json");
    }
}
