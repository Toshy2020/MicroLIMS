using System.Diagnostics;

namespace MicroLIMS.API.Middleware;

public class RequestLoggingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<RequestLoggingMiddleware> _logger;

    public RequestLoggingMiddleware(RequestDelegate next, ILogger<RequestLoggingMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var sw = Stopwatch.StartNew();
        await _next(context);
        sw.Stop();
        _logger.LogInformation("{Method} {Path} -> {StatusCode} ({ElapsedMs}ms)",
            context.Request.Method, Authorization.ClientKeyDefaults.RedactCredential(context.Request.Path.Value),
            context.Response.StatusCode, sw.ElapsedMilliseconds);
    }
}
