using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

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

    // Keys are "lims_client_<code>_<random>" (IntegrationClientService.NewKey).
    internal const string KeyPrefix = "lims_client_";
    internal const int MaxKeyLength = 256;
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
            return AuthenticateResult.NoResult();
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
                ClientCode = k.Client!.Code,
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

        await TouchLastSeenAsync(db, keyRow.Id, keyRow.KeyLastSeenAtUtc, now, ct);

        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClientKeyDefaults.ClientIdClaim, keyRow.ClientId.ToString(CultureInfo.InvariantCulture)),
            new Claim(ClientKeyDefaults.ClientCodeClaim, keyRow.ClientCode),
            new Claim(ClientKeyDefaults.ClientKindClaim, keyRow.ClientKind.ToString())
        }, Scheme.Name);

        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name));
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
                return AuthenticateResult.Fail(reason);
            }

            var audit = Context.RequestServices.GetRequiredService<ISecurityAuditService>();
            audit.Record(new SecurityEventRequest(
                SecurityEventCodes.ClientAuthFailed,
                SecurityEventOutcome.Failure,
                Reason: reason,
                Metadata: clientCode is null ? null : JsonSerializer.Serialize(new { clientCode })));
            await Context.RequestServices.GetRequiredService<IMicroLimsDbContext>().SaveChangesAsync(ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Logger.LogWarning(ex, "Could not record the failed integration client authentication.");
        }

        return AuthenticateResult.Fail(reason);
    }
}
