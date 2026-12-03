using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Authorization;

public static class ClientKeyDefaults
{
    public const string Scheme = "ClientKey";
    public const string HeaderName = "X-Api-Key";
    public const string ErpPolicy = "ErpClient";
    public const string ServiceAccountPolicy = "ServiceAccountClient";

    public const string ClientIdClaim = "client_id";
    public const string ClientCodeClaim = "client_code";
    public const string ClientKindClaim = "client_kind";
    public const string KeyIdClaim = "client_key_id";
    public const string KeyPrefixClaim = "client_key_prefix";
    public const string AccountTypeClaim = "client_account_type";
    public const string CustomerIdClaim = "client_customer_id";
    public const string RequestsPerMinuteClaim = "client_rpm";

    // Keys are "lims_client_<code>_<random>" (IntegrationClientService.NewKey).
    internal const string KeyPrefix = "lims_client_";
    internal const int MaxKeyLength = 256;

    internal static readonly object SecurityAuditRecordedKey = new();
    internal static readonly object DenialReasonKey = new();

    internal static string? RedactCredential(string? value) =>
        value?.Contains(KeyPrefix, StringComparison.OrdinalIgnoreCase) == true ? "[redacted]" : value;
}

// Authenticates an external integration client (ERP / SAP QM or service account)
// by its X-Api-Key header against IntegrationClientKeys. Only runs for endpoints
// that name the "ClientKey" scheme, so a human JWT never passes here and a client
// key opens nothing guarded by the default JWT scheme.
//
// The principal deliberately carries NO NameIdentifier claim: AuditMiddleware and
// MustChangePasswordFilter read NameIdentifier as a human user id.
public sealed class ClientKeyAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    private static readonly TimeSpan LastSeenInterval = TimeSpan.FromMinutes(1);

    private readonly TimeProvider _time;

    public ClientKeyAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        TimeProvider time)
        : base(options, logger, encoder)
    {
        _time = time;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue(ClientKeyDefaults.HeaderName, out var values)
            || string.IsNullOrWhiteSpace(values.ToString()))
        {
            return Request.Path.StartsWithSegments("/api/public")
                ? await FailAsync("A client key is required.", null, Context.RequestAborted)
                : AuthenticateResult.NoResult();
        }

        var ct = Context.RequestAborted;
        var key = values.ToString();
        if (values.Count != 1
            || key.Length > ClientKeyDefaults.MaxKeyLength
            || !key.StartsWith(ClientKeyDefaults.KeyPrefix, StringComparison.Ordinal))
        {
            return await FailAsync("Malformed client key.", null, ct);
        }

        var db = Context.RequestServices.GetRequiredService<IMicroLimsDbContext>();
        var hash = IntegrationClientService.HashKey(key);
        var keyRow = await db.IntegrationClientKeys.AsNoTracking()
            .Where(k => k.KeyHash == hash)
            .Select(k => new
            {
                k.Id,
                k.ClientId,
                k.RevokedAtUtc,
                k.ExpiresAtUtc,
                k.ValidUntilUtc,
                k.KeyPrefix,
                ClientCode = k.Client!.Code,
                k.Client.AccountType,
                k.Client.CustomerId,
                k.Client.RequestsPerMinute,
                ClientKind = k.Client.Kind,
                ClientIsActive = k.Client.IsActive,
                KeyLastSeenAtUtc = k.LastSeenAtUtc
            })
            .FirstOrDefaultAsync(ct);

        if (keyRow is null)
            return await FailAsync("Unknown client key.", null, ct);

        if (!keyRow.ClientIsActive)
            return await FailAsync("Integration client has been revoked.", keyRow.ClientCode, ct);

        if (keyRow.RevokedAtUtc is not null)
            return await FailAsync("Client key has been revoked.", keyRow.ClientCode, ct);

        var now = _time.GetUtcNow().UtcDateTime;
        if (keyRow.ExpiresAtUtc is not null && keyRow.ExpiresAtUtc <= now)
            return await FailAsync("Client key has expired.", keyRow.ClientCode, ct);

        if (keyRow.ValidUntilUtc is not null && keyRow.ValidUntilUtc <= now)
            return await FailAsync("Client key overlap window has expired.", keyRow.ClientCode, ct);

        if (Request.Path.StartsWithSegments("/api/public")
            && keyRow.ClientKind == IntegrationClientKind.ServiceAccount
            && (keyRow.AccountType is not (ServiceAccountType.Internal or ServiceAccountType.Customer)
                || (keyRow.AccountType == ServiceAccountType.Customer ? keyRow.CustomerId is null or <= 0 : keyRow.CustomerId is not null)))
            return await FailAsync("Service account configuration is incomplete.", keyRow.ClientCode, ct);

        await TouchLastSeenAsync(db, keyRow.Id, keyRow.KeyLastSeenAtUtc, now, ct);

        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClientKeyDefaults.ClientIdClaim, keyRow.ClientId.ToString(CultureInfo.InvariantCulture)),
            new Claim(ClientKeyDefaults.ClientCodeClaim, keyRow.ClientCode),
            new Claim(ClientKeyDefaults.ClientKindClaim, keyRow.ClientKind.ToString()),
            new Claim(ClientKeyDefaults.KeyIdClaim, keyRow.Id.ToString(CultureInfo.InvariantCulture)),
            new Claim(ClientKeyDefaults.KeyPrefixClaim, keyRow.KeyPrefix)
        }, Scheme.Name);
        if (keyRow.AccountType is { } accountType)
            identity.AddClaim(new Claim(ClientKeyDefaults.AccountTypeClaim, accountType.ToString()));
        if (keyRow.CustomerId is { } customerId)
            identity.AddClaim(new Claim(ClientKeyDefaults.CustomerIdClaim, customerId.ToString(CultureInfo.InvariantCulture)));
        if (keyRow.RequestsPerMinute is { } rpm)
            identity.AddClaim(new Claim(ClientKeyDefaults.RequestsPerMinuteClaim, rpm.ToString(CultureInfo.InvariantCulture)));

        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name));
    }

    protected override async Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        var (code, message) = ResolveForbiddenReason();
        await FailAsync(message,
            Context.User.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value, Context.RequestAborted);
        await base.HandleForbiddenAsync(properties);
        if (!Response.HasStarted)
        {
            Response.ContentType = "application/json";
            await Response.WriteAsJsonAsync(
                ApiResponse<object>.Fail(message, null, null, [new ApiError(code, null, message)]),
                Context.RequestAborted);
        }
    }

    private (string Code, string Message) ResolveForbiddenReason()
    {
        var clientKind = Context.User.FindFirst(ClientKeyDefaults.ClientKindClaim)?.Value;
        var policies = Context.GetEndpoint()?.Metadata
            .GetOrderedMetadata<IAuthorizeData>()
            .Select(d => d.Policy)
            .Where(p => !string.IsNullOrEmpty(p))
            .ToArray() ?? [];

        var wrongKind =
            (policies.Contains(ClientKeyDefaults.ErpPolicy, StringComparer.Ordinal)
                && clientKind != nameof(IntegrationClientKind.Erp))
            || (policies.Contains(ClientKeyDefaults.ServiceAccountPolicy, StringComparer.Ordinal)
                && clientKind != nameof(IntegrationClientKind.ServiceAccount))
            || (Request.Path.StartsWithSegments("/api/public")
                && clientKind != nameof(IntegrationClientKind.ServiceAccount));

        return wrongKind
            ? (MessageCodes.PublicApiClientKindForbidden, "Client kind is not allowed for this endpoint.")
            : (MessageCodes.PublicApiScopeForbidden, "This service account does not have the required scope for this endpoint.");
    }

    // At most once a minute per key. Set-based on IntegrationClientKey (non-versioned)
    // so it neither bumps IntegrationClient.Version (xmin) nor writes a GxP AuditLog
    // entry per request. Never fails authentication.
    private async Task TouchLastSeenAsync(
        IMicroLimsDbContext db, int keyId, DateTime? lastSeen, DateTime now, CancellationToken ct)
    {
        if (lastSeen is { } seen && now - seen < LastSeenInterval)
            return;

        var cutoff = now - LastSeenInterval;
        try
        {
            await db.IntegrationClientKeys
                .Where(k => k.Id == keyId && (k.LastSeenAtUtc == null || k.LastSeenAtUtc <= cutoff))
                .ExecuteUpdateAsync(s => s.SetProperty(k => k.LastSeenAtUtc, now), ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Logger.LogWarning(ex, "Could not update LastSeenAtUtc for integration client key {KeyId}.", keyId);
        }
    }

    // Records the failure (client code if known, reason, IP; never the key or
    // its hash) and fails the request.
    private async Task<AuthenticateResult> FailAsync(string reason, string? clientCode, CancellationToken ct)
    {
        try
        {
            var clientIp = Context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            if (!Context.RequestServices.GetRequiredService<AgentAuthFailureAuditLimiter>().TryAcquire(clientIp))
            {
                Logger.LogWarning(
                    "Integration client authentication failed from {ClientIp} ({Reason}); audit row suppressed (per-address or global cap reached).",
                    clientIp, reason);
                Context.Items[ClientKeyDefaults.SecurityAuditRecordedKey] = true;
                return AuthenticateResult.Fail(reason);
            }

            var audit = Context.RequestServices.GetRequiredService<ISecurityAuditService>();
            audit.Record(new SecurityEventRequest(
                SecurityEventCodes.ClientAuthFailed,
                SecurityEventOutcome.Failure,
                Reason: reason,
                Metadata: clientCode is null ? null : JsonSerializer.Serialize(new { clientCode })));
            await Context.RequestServices.GetRequiredService<IMicroLimsDbContext>().SaveChangesAsync(ct);
            Context.Items[ClientKeyDefaults.SecurityAuditRecordedKey] = true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Logger.LogWarning(ex, "Could not record the failed integration client authentication.");
        }

        return AuthenticateResult.Fail(reason);
    }
}
