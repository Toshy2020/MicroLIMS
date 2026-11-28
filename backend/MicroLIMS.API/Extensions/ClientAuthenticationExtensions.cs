using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MicroLIMS.API.Authorization;

namespace MicroLIMS.API.Extensions;

// The "ClientKey" scheme for external ERP and service-account clients. Not a
// default scheme: JWT stays the default, and only endpoints that name ClientKey
// (ErpClient / ServiceAccountClient policies) accept the X-Api-Key header.
public static class ClientAuthenticationExtensions
{
    public static IServiceCollection AddMicroLimsClientAuthentication(this IServiceCollection services)
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddSingleton(sp =>
        {
            var config = sp.GetRequiredService<IConfiguration>();
            return new AgentAuthFailureAuditLimiter(
                sp.GetRequiredService<TimeProvider>(),
                config.GetValue("RateLimiting:AgentAuthAudit:PerIpPerWindow", AgentAuthFailureAuditLimiter.MaxPerWindow),
                config.GetValue("RateLimiting:AgentAuthAudit:GlobalPerWindow", AgentAuthFailureAuditLimiter.MaxGlobalPerWindow));
        });
        services.AddAuthentication()
            .AddScheme<AuthenticationSchemeOptions, ClientKeyAuthenticationHandler>(ClientKeyDefaults.Scheme, null);
        return services;
    }
}
