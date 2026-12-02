using System.Security.Claims;
using System.Globalization;
using MicroLIMS.Application.Services.PublicApi;
using Microsoft.AspNetCore.RateLimiting;
using MicroLIMS.API.Authorization;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Shared.Messages;
using System.Threading.RateLimiting;

namespace MicroLIMS.API.Extensions;

public static class RateLimitingPolicies
{
    public const string ClientErrors = "client-errors";

    // Anonymous endpoints that check a secret: login, password-reset
    // request and confirm, admin password-recovery confirm.
    public const string Authentication = "authentication";

    // Anonymous, but called routinely: every signed-in tab refreshes its
    // 15-minute access token, and a lab often shares one public IP.
    public const string TokenRefresh = "token-refresh";

    // Authenticated password change - a stolen session must not become an
    // unlimited current-password guessing oracle.
    public const string PasswordChange = "password-change";

    // Instrument-agent endpoints, per agent (not per address: several agents
    // can share a lab's public IP).
    public const string Agent = "agent";
    public const string PublicApi = "PublicApi";
}

public static class RateLimitingExtensions
{
    public const int DefaultClientErrorsPerWindow = 20;
    public const int DefaultClientErrorWindowSeconds = 60;

    // Per client IP. Generous enough for a lab signing in at shift change
    // from one shared address; per-account lockout (5 failures) still
    // protects each individual account.
    public const int DefaultAuthenticationPerWindow = 20;
    public const int DefaultAuthenticationWindowSeconds = 60;

    public const int DefaultTokenRefreshPerWindow = 60;
    public const int DefaultTokenRefreshWindowSeconds = 60;

    // Per signed-in user.
    public const int DefaultPasswordChangePerWindow = 5;
    public const int DefaultPasswordChangeWindowSeconds = 900;

    // Per authenticated agent. An agent syncs in small batches, so this is
    // far above normal use and only stops a runaway loop.
    public const int DefaultAgentPerWindow = 120;
    public const int DefaultAgentWindowSeconds = 60;

    public static IServiceCollection AddMicroLimsRateLimiting(
        this IServiceCollection services, IConfiguration config)
    {
        // POST /api/system/client-errors is anonymous by necessity, so it is
        // the one endpoint where an unauthenticated caller can cause a
        // database write. A crash loop in one browser tab can also fire the
        // window handlers hundreds of times a second without any malice, so
        // this protects against the honest case as much as the hostile one.
        var clientErrors = Window(config, "ErrorMonitoring:ClientErrors", "PerWindow",
            DefaultClientErrorsPerWindow, DefaultClientErrorWindowSeconds);

        var authentication = Window(config, "RateLimiting:Authentication", "PermitLimit",
            DefaultAuthenticationPerWindow, DefaultAuthenticationWindowSeconds);

        var tokenRefresh = Window(config, "RateLimiting:TokenRefresh", "PermitLimit",
            DefaultTokenRefreshPerWindow, DefaultTokenRefreshWindowSeconds);

        var passwordChange = Window(config, "RateLimiting:PasswordChange", "PermitLimit",
            DefaultPasswordChangePerWindow, DefaultPasswordChangeWindowSeconds);

        var agent = Window(config, "RateLimiting:Agent", "PermitLimit",
            DefaultAgentPerWindow, DefaultAgentWindowSeconds);

        var publicApiDefault = Math.Clamp(
            config.GetValue<int?>("RateLimiting:PublicApi:PermitLimit") ?? ServiceAccountService.DefaultRequestsPerMinute,
            1, ServiceAccountService.MaxRequestsPerMinute);

        services.AddRateLimiter(options =>
        {
            options.AddPolicy(RateLimitingPolicies.ClientErrors, httpContext =>
                FixedWindow(ClientIp(httpContext), clientErrors));

            options.AddPolicy(RateLimitingPolicies.Authentication, httpContext =>
                FixedWindow(ClientIp(httpContext), authentication));

            options.AddPolicy(RateLimitingPolicies.TokenRefresh, httpContext =>
                FixedWindow(ClientIp(httpContext), tokenRefresh));

            // Runs after authentication (see Program.cs), so the user is
            // known; fall back to the IP only if somehow it is not.
            options.AddPolicy(RateLimitingPolicies.PasswordChange, httpContext =>
                FixedWindow(
                    httpContext.User.FindFirst(ClaimTypes.NameIdentifier)?.Value is { } userId
                        ? "user:" + userId
                        : ClientIp(httpContext),
                    passwordChange));

            // Runs after authentication, so the agent is known; a request
            // that somehow has none falls back to the address.
            options.AddPolicy(RateLimitingPolicies.Agent, httpContext =>
                FixedWindow(
                    httpContext.User.FindFirst(AgentKeyDefaults.AgentIdClaim)?.Value is { } agentId
                        ? "agent:" + agentId
                        : ClientIp(httpContext),
                    agent));

            options.AddPolicy(RateLimitingPolicies.PublicApi, httpContext =>
            {
                var rpm = publicApiDefault;
                var partition = ClientIp(httpContext);
                if (httpContext.User.TryGetPublicApiPrincipal(out var account))
                {
                    var claim = httpContext.User.FindFirst(ClientKeyDefaults.RequestsPerMinuteClaim)?.Value;
                    if (int.TryParse(claim, NumberStyles.None, CultureInfo.InvariantCulture, out var limit)
                        && limit is >= 1 and <= ServiceAccountService.MaxRequestsPerMinute)
                        rpm = limit;

                    partition = FormattableString.Invariant($"client:{account.ClientId}:{rpm}");
                }
                return FixedWindow(partition, (rpm, TimeSpan.FromSeconds(60)));
            });

            options.OnRejected = async (context, cancellationToken) =>
            {
                context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                    context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
                context.HttpContext.Response.ContentType = "application/json";
                var apiPolicy = context.HttpContext.GetEndpoint()?.Metadata.GetMetadata<EnableRateLimitingAttribute>();
                var response = ApiResponse<object>.Fail("Too many requests. Please wait a moment and try again.");
                if (apiPolicy?.PolicyName == RateLimitingPolicies.PublicApi)
                {
                    const string message = "Too many public API requests. Retry after the indicated delay.";
                    response = ApiResponse<object>.Fail(message, null, null,
                        [new ApiError(MessageCodes.PublicApiRateLimited, null, message)]);
                }

                await context.HttpContext.Response.WriteAsJsonAsync(response, cancellationToken);
            };
        });

        return services;
    }

    // Behind Render's proxy the socket address is the load balancer, so
    // partition on the forwarded client address that UseForwardedHeaders
    // has already resolved (see TrustedProxyConfiguration for which
    // proxies are trusted). Unknown addresses share one bucket rather than
    // getting a free pass each.
    internal static string ClientIp(HttpContext httpContext) =>
        "ip:" + (httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown");

    internal static RateLimitPartition<string> FixedWindow(string partitionKey, (int PermitLimit, TimeSpan Window) limits) =>
        RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = limits.PermitLimit,
            Window = limits.Window,
            // No queue: a rejected request is refused, not delayed. Holding
            // requests open would turn a flood into a thread-pool problem.
            QueueLimit = 0
        });

    internal static (int PermitLimit, TimeSpan Window) Window(
        IConfiguration config, string section, string permitKey, int defaultPermits, int defaultWindowSeconds) =>
        (Positive(config.GetValue<int?>($"{section}:{permitKey}"), defaultPermits),
         TimeSpan.FromSeconds(Positive(config.GetValue<int?>($"{section}:WindowSeconds"), defaultWindowSeconds)));

    private static int Positive(int? configured, int fallback) =>
        configured is > 0 ? configured.Value : fallback;
}
