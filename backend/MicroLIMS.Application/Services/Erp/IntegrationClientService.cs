using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

// Lifecycle of external integration clients (ERP / SAP QM and service accounts)
// and their hashed API keys: list, get, register, rotate (with optional overlap
// window), revoke key, revoke client. Plain keys exist only in the return value
// of RegisterAsync / RotateKeyAsync; the database stores lowercase SHA-256 hex.
public class IntegrationClientService
{
    public const int MaxCodeLength = 50;
    public const int MaxNameLength = 200;
    public const int MaxRevokeReasonLength = 500;
    private const int KeyPrefixLength = 8;

    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;

    public IntegrationClientService(IMicroLimsDbContext db, IAuditEventService audit, ILabClock? clock = null)
    {
        _db = db;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
    }

    // Lowercase SHA-256 hex; also what ClientKeyAuthenticationHandler hashes an incoming header with.
    public static string HashKey(string plainKey) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(plainKey))).ToLowerInvariant();

    public async Task<IReadOnlyList<IntegrationClientDto>> ListAsync(CancellationToken ct = default)
    {
        var clients = await _db.IntegrationClients
            .AsNoTracking()
            .Where(c => c.AccountType == null)
            .OrderBy(c => c.Code)
            .Select(c => new
            {
                c.Id,
                c.Version,
                c.Code,
                c.Name,
                c.Kind,
                c.IsActive,
                c.CreatedAtUtc,
                c.CreatedByUserId,
                c.RevokedAtUtc,
                c.RevokedByUserId,
                c.RevokeReason,
                LastSeenAtUtc = c.Keys.Max(k => k.LastSeenAtUtc),
                Keys = c.Keys
                    .OrderByDescending(k => k.Id)
                    .Select(k => new IntegrationClientKeyDto(
                        k.Id,
                        k.KeyPrefix,
                        k.CreatedAtUtc,
                        k.CreatedByUserId,
                        k.ExpiresAtUtc,
                        k.ValidUntilUtc,
                        k.RevokedAtUtc,
                        k.RevokedByUserId,
                        k.RevokeReason))
                    .ToList()
            })
            .ToListAsync(ct);

        return clients.Select(c => new IntegrationClientDto(
            c.Id, c.Version, c.Code, c.Name, c.Kind, c.IsActive,
            c.CreatedAtUtc, c.CreatedByUserId, c.RevokedAtUtc, c.RevokedByUserId, c.RevokeReason, c.LastSeenAtUtc,
            c.Keys)).ToList();
    }

    public async Task<IntegrationClientDto> GetAsync(int clientId, CancellationToken ct = default)
    {
        var dto = await _db.IntegrationClients
            .AsNoTracking()
            .Where(c => c.Id == clientId && c.AccountType == null)
            .Select(c => new IntegrationClientDto(
                c.Id,
                c.Version,
                c.Code,
                c.Name,
                c.Kind,
                c.IsActive,
                c.CreatedAtUtc,
                c.CreatedByUserId,
                c.RevokedAtUtc,
                c.RevokedByUserId,
                c.RevokeReason,
                c.Keys.Max(k => k.LastSeenAtUtc),
                c.Keys
                    .OrderByDescending(k => k.Id)
                    .Select(k => new IntegrationClientKeyDto(
                        k.Id,
                        k.KeyPrefix,
                        k.CreatedAtUtc,
                        k.CreatedByUserId,
                        k.ExpiresAtUtc,
                        k.ValidUntilUtc,
                        k.RevokedAtUtc,
                        k.RevokedByUserId,
                        k.RevokeReason))
                    .ToList()))
            .FirstOrDefaultAsync(ct);

        return dto ?? throw NotFound(clientId);
    }

    public Task<(IntegrationClientDto Client, string PlainKey)> RegisterAsync(
        string code,
        string name,
        IntegrationClientKind kind,
        int adminUserId,
        DateTime? expiresAtUtc = null,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => RegisterCoreAsync(code, name, kind, adminUserId, expiresAtUtc, ct), ct);

    private async Task<(IntegrationClientDto Client, string PlainKey)> RegisterCoreAsync(
        string code,
        string name,
        IntegrationClientKind kind,
        int adminUserId,
        DateTime? expiresAtUtc,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(code))
            throw new BusinessRuleException(MessageCodes.ErpClientCodeRequired, "Client code is required.");

        var normalizedCode = code.Trim();
        if (normalizedCode.Length > MaxCodeLength || !IsValidCode(normalizedCode))
        {
            throw new BusinessRuleException(
                MessageCodes.ErpClientCodeInvalid,
                $"Client code must be 1 to {MaxCodeLength} characters using letters, digits, hyphens, or underscores.",
                new Dictionary<string, string> { ["maxLength"] = MaxCodeLength.ToString(CultureInfo.InvariantCulture) });
        }

        if (string.IsNullOrWhiteSpace(name))
            throw new BusinessRuleException(MessageCodes.ErpClientNameRequired, "Client name is required.");

        var trimmedName = name.Trim();
        if (trimmedName.Length > MaxNameLength)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpClientNameTooLong,
                $"Client name cannot exceed {MaxNameLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxNameLength.ToString(CultureInfo.InvariantCulture) });
        }

        if (!Enum.IsDefined(kind))
            throw new BusinessRuleException(MessageCodes.ErpClientKindInvalid, "Select a valid integration client kind.");
        if (kind == IntegrationClientKind.ServiceAccount)
            throw new BusinessRuleException(
                MessageCodes.PublicApiServiceAccountRequiresDedicatedEndpoint,
                "Service accounts must be created through the Public API service accounts endpoint with an account type.");

        var now = _clock.UtcNow.UtcDateTime;
        var normalizedExpiresAtUtc = NormalizeOptionalUtc(expiresAtUtc);
        if (normalizedExpiresAtUtc is not null && normalizedExpiresAtUtc <= now)
            throw new BusinessRuleException(MessageCodes.ErpClientExpiryInPast, "Key expiry must be in the future.");

        var codeLower = normalizedCode.ToLowerInvariant();
        var duplicateExists = await _db.IntegrationClients.AsNoTracking()
            .AnyAsync(c => c.Code.ToLower() == codeLower, ct);
        if (duplicateExists)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpClientDuplicateCode,
                $"An integration client with code '{normalizedCode}' already exists.",
                new Dictionary<string, string> { ["code"] = normalizedCode });
        }

        var (plainKey, keyPrefix) = NewKey(normalizedCode);

        var client = new IntegrationClient
        {
            Code = normalizedCode,
            Name = trimmedName,
            Kind = kind,
            IsActive = true,
            CreatedAtUtc = now,
            CreatedByUserId = adminUserId
        };
        var key = new IntegrationClientKey
        {
            Client = client,
            KeyHash = HashKey(plainKey),
            KeyPrefix = keyPrefix,
            CreatedAtUtc = now,
            CreatedByUserId = adminUserId,
            ExpiresAtUtc = normalizedExpiresAtUtc
        };
        client.Keys.Add(key);

        _db.CurrentUserId = adminUserId;
        _db.IntegrationClients.Add(client);
        await _db.SaveChangesAsync(ct);

        await AuditAsync("INTEGRATION_CLIENT_REGISTERED", client, adminUserId, null, ct);
        return (ToDto(client), plainKey);
    }

    public Task<(IntegrationClientDto Client, string PlainKey)> RotateKeyAsync(
        int clientId,
        int overlapMinutes,
        int adminUserId,
        DateTime? expiresAtUtc = null,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => RotateKeyCoreAsync(clientId, overlapMinutes, adminUserId, expiresAtUtc, ct), ct);

    private async Task<(IntegrationClientDto Client, string PlainKey)> RotateKeyCoreAsync(
        int clientId,
        int overlapMinutes,
        int adminUserId,
        DateTime? expiresAtUtc,
        CancellationToken ct)
    {
        if (overlapMinutes < 0)
            throw new BusinessRuleException(MessageCodes.ErpClientOverlapNegative, "Key rotation overlap minutes cannot be negative.");

        var client = await LoadClientWithKeysAsync(clientId, ct);
        RecordVersion.EnsureCurrent(_db, client);
        EnsureActive(client);

        var now = _clock.UtcNow.UtcDateTime;
        var normalizedExpiresAtUtc = NormalizeOptionalUtc(expiresAtUtc);
        if (normalizedExpiresAtUtc is not null && normalizedExpiresAtUtc <= now)
            throw new BusinessRuleException(MessageCodes.ErpClientExpiryInPast, "Key expiry must be in the future.");

        var overlapUntil = overlapMinutes > 0 ? now.AddMinutes(overlapMinutes) : (DateTime?)null;
        foreach (var existingKey in client.Keys)
        {
            if (existingKey.RevokedAtUtc is not null)
                continue;

            if (overlapMinutes == 0)
            {
                existingKey.RevokedAtUtc = now;
                existingKey.RevokedByUserId = adminUserId;
                existingKey.RevokeReason = "Rotated without overlap.";
            }
            else if (existingKey.ValidUntilUtc is null || existingKey.ValidUntilUtc > overlapUntil)
            {
                existingKey.ValidUntilUtc = overlapUntil;
            }
        }

        var (plainKey, keyPrefix) = NewKey(client.Code);
        client.Keys.Add(new IntegrationClientKey
        {
            ClientId = client.Id,
            KeyHash = HashKey(plainKey),
            KeyPrefix = keyPrefix,
            CreatedAtUtc = now,
            CreatedByUserId = adminUserId,
            ExpiresAtUtc = normalizedExpiresAtUtc
        });

        _db.CurrentUserId = adminUserId;
        await _db.SaveChangesAsync(ct);

        await AuditAsync(
            "INTEGRATION_CLIENT_KEY_ROTATED",
            client,
            adminUserId,
            overlapMinutes > 0 ? $"Overlap {overlapMinutes} minute(s)" : "Immediate rotation",
            ct);

        return (ToDto(client), plainKey);
    }

    public Task RevokeKeyAsync(int clientId, int keyId, string reason, int adminUserId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => RevokeKeyCoreAsync(clientId, keyId, reason, adminUserId, ct), ct);

    private async Task RevokeKeyCoreAsync(int clientId, int keyId, string reason, int adminUserId, CancellationToken ct)
    {
        var trimmedReason = ValidateRevokeReason(reason);
        var client = await LoadClientWithKeysAsync(clientId, ct);
        RecordVersion.EnsureCurrent(_db, client);

        var key = client.Keys.FirstOrDefault(k => k.Id == keyId)
            ?? throw new NotFoundException(
                MessageCodes.ErpClientKeyNotFound,
                $"Integration client key {keyId} not found.",
                new Dictionary<string, string> { ["keyId"] = keyId.ToString(CultureInfo.InvariantCulture) });

        if (key.RevokedAtUtc is not null)
            throw new BusinessRuleException(MessageCodes.ErpClientKeyAlreadyRevoked, "This client key has already been revoked.");

        var now = _clock.UtcNow.UtcDateTime;
        _db.CurrentUserId = adminUserId;
        key.RevokedAtUtc = now;
        key.RevokedByUserId = adminUserId;
        key.RevokeReason = trimmedReason;

        await _db.SaveChangesAsync(ct);

        await AuditAsync("INTEGRATION_CLIENT_KEY_REVOKED", client, adminUserId, trimmedReason, ct, keyId);
    }

    public Task RevokeClientAsync(int clientId, string reason, int adminUserId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => RevokeClientCoreAsync(clientId, reason, adminUserId, ct), ct);

    private async Task RevokeClientCoreAsync(int clientId, string reason, int adminUserId, CancellationToken ct)
    {
        var trimmedReason = ValidateRevokeReason(reason);
        var client = await LoadClientWithKeysAsync(clientId, ct);
        RecordVersion.EnsureCurrent(_db, client);
        EnsureActive(client);

        _db.CurrentUserId = adminUserId;
        var now = _clock.UtcNow.UtcDateTime;
        client.IsActive = false;
        client.RevokedAtUtc = now;
        client.RevokedByUserId = adminUserId;
        client.RevokeReason = trimmedReason;

        foreach (var key in client.Keys)
        {
            if (key.RevokedAtUtc is null)
            {
                key.RevokedAtUtc = now;
                key.RevokedByUserId = adminUserId;
                key.RevokeReason = trimmedReason;
            }
        }

        await _db.SaveChangesAsync(ct);

        await AuditAsync("INTEGRATION_CLIENT_REVOKED", client, adminUserId, trimmedReason, ct);
    }

    // Configured public API accounts are managed under Api.Manage. Legacy
    // E2 clients keep their existing lifecycle under Erp.Configure.
    private async Task<IntegrationClient> LoadClientWithKeysAsync(int clientId, CancellationToken ct) =>
        await _db.IntegrationClients
            .Include(c => c.Keys)
            .FirstOrDefaultAsync(c => c.Id == clientId && c.AccountType == null, ct)
        ?? throw NotFound(clientId);

    private static NotFoundException NotFound(int clientId) =>
        new(
            MessageCodes.ErpClientNotFound,
            $"Integration client {clientId} not found.",
            new Dictionary<string, string> { ["clientId"] = clientId.ToString(CultureInfo.InvariantCulture) });

    private static void EnsureActive(IntegrationClient client)
    {
        if (!client.IsActive)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpClientRevoked,
                $"Integration client {client.Code} is revoked.",
                new Dictionary<string, string> { ["clientCode"] = client.Code });
        }
    }

    internal static string ValidateRevokeReason(string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(MessageCodes.ErpClientRevokeReasonRequired, "A reason is required to revoke an integration client or key.");

        var trimmed = reason.Trim();
        if (trimmed.Length > MaxRevokeReasonLength)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpClientRevokeReasonTooLong,
                $"Revoke reason cannot exceed {MaxRevokeReasonLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxRevokeReasonLength.ToString(CultureInfo.InvariantCulture) });
        }

        return trimmed;
    }

    internal static bool IsValidCode(string code)
    {
        foreach (var ch in code)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '-' && ch != '_')
                return false;
        }
        return true;
    }

    internal static DateTime? NormalizeOptionalUtc(DateTime? value) =>
        value switch
        {
            null => null,
            { Kind: DateTimeKind.Utc } dt => dt,
            { Kind: DateTimeKind.Local } dt => dt.ToUniversalTime(),
            var dt => DateTime.SpecifyKind(dt.Value, DateTimeKind.Utc)
        };

    private async Task AuditAsync(
        string actionCode,
        IntegrationClient client,
        int adminUserId,
        string? reason,
        CancellationToken ct,
        int? keyId = null)
    {
        _db.CurrentUserId = adminUserId; // the audit row takes its actor from here; AuditMiddleware only sets it in HTTP requests
        var sourceContext = keyId is int kid
            ? $"{client.Code} ({client.Kind}) / key {kid}"
            : $"{client.Code} ({client.Kind})";
        await _audit.RecordUserEventAsync(
            actionCode,
            AuditActionCategory.Security,
            nameof(IntegrationClient),
            reason: reason,
            entityId: client.Id.ToString(CultureInfo.InvariantCulture),
            sourceContext: sourceContext,
            cancellationToken: ct);
    }

    // lims_client_{Code}_{32 random bytes, base64url}; the prefix is the first
    // characters of the random part, which identifies keys without revealing secret bits.
    internal static (string Key, string Prefix) NewKey(string code)
    {
        var random = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return ($"lims_client_{code}_{random}", random[..KeyPrefixLength]);
    }

    private static IntegrationClientDto ToDto(IntegrationClient client) => new(
        client.Id,
        client.Version,
        client.Code,
        client.Name,
        client.Kind,
        client.IsActive,
        client.CreatedAtUtc,
        client.CreatedByUserId,
        client.RevokedAtUtc,
        client.RevokedByUserId,
        client.RevokeReason,
        client.Keys.Max(k => k.LastSeenAtUtc),
        client.Keys
            .OrderByDescending(k => k.Id)
            .Select(k => new IntegrationClientKeyDto(
                k.Id,
                k.KeyPrefix,
                k.CreatedAtUtc,
                k.CreatedByUserId,
                k.ExpiresAtUtc,
                k.ValidUntilUtc,
                k.RevokedAtUtc,
                k.RevokedByUserId,
                k.RevokeReason))
            .ToList());
}
