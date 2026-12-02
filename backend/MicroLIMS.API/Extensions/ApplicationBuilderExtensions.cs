using MicroLIMS.API.Middleware;

namespace MicroLIMS.API.Extensions;

public static class ApplicationBuilderExtensions
{
    // Runs before authentication: safe to log/catch exceptions this early.
    public static IApplicationBuilder UseMicroLimsEarlyPipeline(this IApplicationBuilder app)
    {
        // First in the pipeline - ExceptionMiddleware needs the
        // correlation id to already exist when it catches.
        app.UseMiddleware<CorrelationIdMiddleware>();
        // Observe the final HTTP status, including responses written by the exception handler.
        app.UseWhen(context => context.Request.Path.StartsWithSegments("/api/public"),
            branch => branch.UseMiddleware<ApiAccessLogMiddleware>());
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseMiddleware<RequestLoggingMiddleware>();
        return app;
    }

    // Between UseAuthentication and UseAuthorization: the X-Agent-Key check
    // happens inside UseAuthorization, so the throttle must precede it.
    public static IApplicationBuilder UseMicroLimsAgentPreAuthThrottle(this IApplicationBuilder app)
    {
        app.UseMiddleware<AgentKeyPreAuthThrottleMiddleware>();
        return app;
    }

    // Must run AFTER UseAuthentication/UseAuthorization - it reads
    // HttpContext.User, which is only populated once auth has run.
    public static IApplicationBuilder UseMicroLimsAuditPipeline(this IApplicationBuilder app)
    {
        app.UseMiddleware<AuditMiddleware>();
        app.UseMiddleware<DraftContextMiddleware>();
        app.UseMiddleware<RecordVersionMiddleware>();
        app.UseMiddleware<ChangeControlHeaderMiddleware>();
        return app;
    }
}
