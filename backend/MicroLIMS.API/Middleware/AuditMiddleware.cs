using MicroLIMS.API.Authorization;
using MicroLIMS.Persistence.DbContext;
using System.Security.Claims;

namespace MicroLIMS.API.Middleware;

// Stamps the current authenticated user onto the DbContext so
// MicroLimsDbContext.SaveChanges knows who to attribute each audit entry to.
public class AuditMiddleware
{
    private readonly RequestDelegate _next;

    public AuditMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, MicroLimsDbContext db)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var idClaim = context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (int.TryParse(idClaim, out var userId))
                db.CurrentUserId = userId;

            // Instrument agents carry no NameIdentifier; attribute them by code.
            var agentCode = context.User.FindFirst(AgentKeyDefaults.AgentCodeClaim)?.Value;
            if (!string.IsNullOrEmpty(agentCode))
                db.CurrentAgentCode = agentCode;

            // Integration clients carry no NameIdentifier; attribute them as System process.
            var clientCode = context.User.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value;
            if (!string.IsNullOrEmpty(clientCode))
                db.CurrentSystemProcessName = $"IntegrationClient:{clientCode}";
        }

        await _next(context);
    }
}
