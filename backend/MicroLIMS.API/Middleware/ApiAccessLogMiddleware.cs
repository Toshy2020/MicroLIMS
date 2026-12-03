using System.Diagnostics;
using System.Text.Json;
using MicroLIMS.API.Authorization;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.API.Middleware;

public static class ApiAccessLogKeys
{
    public static readonly object ResultCount = new();
}

public sealed class ApiAccessLogMiddleware(RequestDelegate next, TimeProvider time, ILogger<ApiAccessLogMiddleware> logger)
{
    private static readonly string[] QueryKeys =
        ["changedSince", "status", "itemCode", "batch", "page", "pageSize", "type", "month", "sectionId", "code"];

    public async Task InvokeAsync(HttpContext context, ApiAccessLogWriter writer, IErrorCaptureService errorCapture)
    {
        var started = Stopwatch.GetTimestamp();
        try
        {
            await next(context);
        }
        finally
        {
            var status = context.Response.StatusCode;
            if (status is 401 or 403)
            {
                if (!context.Items.ContainsKey(ClientKeyDefaults.SecurityAuditRecordedKey))
                {
                    await RecordSecurityDenialAsync(context, writer, errorCapture, status);
                }
            }
            else if (context.User.TryGetPublicApiPrincipal(out var principal))
            {
                try
                {
                    var query = new Dictionary<string, string[]>();
                    foreach (var name in QueryKeys)
                    {
                        if (context.Request.Query.TryGetValue(name, out var values))
                            query.Add(name, values.Take(10).Select(v => Limit(ClientKeyDefaults.RedactCredential(v) ?? "", 256)).ToArray());
                    }

                    await writer.WriteAsync(new ApiAccessLogEntry
                    {
                        ClientId = principal.ClientId,
                        KeyId = principal.KeyId,
                        KeyPrefix = context.User.FindFirst(ClientKeyDefaults.KeyPrefixClaim)?.Value ?? "",
                        Method = Limit(ClientKeyDefaults.RedactCredential(context.Request.Method) ?? "", 10),
                        Path = Limit(ClientKeyDefaults.RedactCredential(context.Request.Path.Value) ?? "", 300),
                        QueryParamsJson = query.Count == 0 ? null : JsonSerializer.Serialize(query),
                        StatusCode = status,
                        ResultCount = context.Items[ApiAccessLogKeys.ResultCount] as int?,
                        DurationMs = (int)Math.Min(int.MaxValue, Stopwatch.GetElapsedTime(started).TotalMilliseconds),
                        OccurredAtUtc = time.GetUtcNow().UtcDateTime,
                        ClientIp = context.Connection.RemoteIpAddress?.ToString(),
                        CorrelationId = Limit(CorrelationIdMiddleware.GetCorrelationId(context), 64)
                    });
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Could not persist access log for public API client {ClientId}.", principal.ClientId);
                    await errorCapture.CaptureAsync(new ErrorCaptureRequest(
                        Source: ErrorSource.Backend,
                        Severity: ErrorSeverity.Warning,
                        CorrelationId: CorrelationIdMiddleware.GetCorrelationId(context),
                        ExceptionType: ex.GetType().FullName ?? ex.GetType().Name,
                        Message: ClientKeyDefaults.RedactCredential(ex.Message) ?? "Could not persist public API access log.",
                        StackTrace: ClientKeyDefaults.RedactCredential(ex.ToString()),
                        RequestPath: ClientKeyDefaults.RedactCredential(context.Request.Path.Value),
                        HttpMethod: ClientKeyDefaults.RedactCredential(context.Request.Method),
                        StatusCode: status,
                        RawContext: JsonSerializer.Serialize(new { principal.ClientId, principal.KeyId })));
                }
            }
        }
    }

    private async Task RecordSecurityDenialAsync(
        HttpContext context, ApiAccessLogWriter writer, IErrorCaptureService errorCapture, int status)
    {
        var clientCode = context.User.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value;
        var reason = context.Items.TryGetValue(ClientKeyDefaults.DenialReasonKey, out var raw)
            && raw is string text && !string.IsNullOrWhiteSpace(text)
            ? ClientKeyDefaults.RedactCredential(text) ?? "Public API access denied."
            : status == StatusCodes.Status401Unauthorized
                ? "Public API authentication required."
                : "Public API access forbidden.";
        try
        {
            var clientIp = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var limiter = context.RequestServices.GetService<AgentAuthFailureAuditLimiter>();
            if (limiter is not null && !limiter.TryAcquire(clientIp))
            {
                logger.LogWarning(
                    "Public API request denied from {ClientIp} ({Reason}); security audit row suppressed (cap reached).",
                    clientIp, reason);
                context.Items[ClientKeyDefaults.SecurityAuditRecordedKey] = true;
                return;
            }

            await writer.WriteSecurityDenialAsync(reason, clientCode);
            context.Items[ClientKeyDefaults.SecurityAuditRecordedKey] = true;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not persist security audit event for denied public API request.");
            await errorCapture.CaptureAsync(new ErrorCaptureRequest(
                Source: ErrorSource.Backend,
                Severity: ErrorSeverity.Warning,
                CorrelationId: CorrelationIdMiddleware.GetCorrelationId(context),
                ExceptionType: ex.GetType().FullName ?? ex.GetType().Name,
                Message: ClientKeyDefaults.RedactCredential(ex.Message) ?? "Could not persist public API security audit event.",
                StackTrace: ClientKeyDefaults.RedactCredential(ex.ToString()),
                RequestPath: ClientKeyDefaults.RedactCredential(context.Request.Path.Value),
                HttpMethod: ClientKeyDefaults.RedactCredential(context.Request.Method),
                StatusCode: status,
                RawContext: clientCode is null ? null : JsonSerializer.Serialize(new { clientCode })));
        }
    }

    private static string Limit(string value, int length) =>
        value.Length <= length ? value : value[..(char.IsHighSurrogate(value[length - 1]) ? length - 1 : length)];
}

public class ApiAccessLogWriter(IServiceScopeFactory scopeFactory)
{
    public virtual async Task WriteAsync(ApiAccessLogEntry entry, CancellationToken ct = default)
    {
        // The endpoint's context may still track a failed mutation or transaction.
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MicroLimsDbContext>();
        db.ApiAccessLogEntries.Add(entry);
        await db.SaveChangesAsync(ct);
    }

    public virtual async Task WriteSecurityDenialAsync(string reason, string? clientCode, CancellationToken ct = default)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MicroLimsDbContext>();
        var audit = scope.ServiceProvider.GetRequiredService<ISecurityAuditService>();
        audit.Record(new SecurityEventRequest(
            SecurityEventCodes.ClientAuthFailed,
            SecurityEventOutcome.Failure,
            Reason: reason,
            Metadata: clientCode is null ? null : JsonSerializer.Serialize(new { clientCode })));
        await db.SaveChangesAsync(ct);
    }
}
