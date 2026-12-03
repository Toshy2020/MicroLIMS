using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class ServiceAccountService(IMicroLimsDbContext db, ILabClock clock, IUserSectionScopeService sectionScope)
{
    public const int DefaultRequestsPerMinute = 60;
    public const int MaxRequestsPerMinute = 6000;

    private IQueryable<IntegrationClient> Accounts => db.IntegrationClients
        .Where(c => c.Kind == IntegrationClientKind.ServiceAccount && c.AccountType != null);

    private static readonly Expression<Func<IntegrationClient, ServiceAccountDto>> Project = c =>
        new(c.Id, c.Version, c.Code, c.Name, c.Owner, c.Purpose, c.Contact, c.AccountType,
            c.CustomerId, c.RequestsPerMinute, c.IsActive, c.CreatedAtUtc, c.CreatedByUserId,
            c.RevokedAtUtc, c.RevokedByUserId, c.RevokeReason,
            c.Scopes.OrderBy(s => s.Resource).ThenBy(s => s.SectionId)
                .Select(s => new ServiceAccountScopeDto(s.Resource, s.SectionId)).ToList(),
            c.Keys.OrderByDescending(k => k.Id).Select(k => new ServiceAccountKeyDto(
                k.Id, k.KeyPrefix, k.CreatedAtUtc, k.CreatedByUserId, k.ExpiresAtUtc, k.SupersededAtUtc,
                k.ValidUntilUtc, k.RevokedAtUtc, k.LastSeenAtUtc, k.RevokedByUserId, k.RevokeReason)).ToList());

    private static readonly Func<IntegrationClient, ServiceAccountDto> Map = Project.Compile();

    public async Task<IReadOnlyList<ServiceAccountDto>> ListAsync(int userId, int afterId, int pageSize, CancellationToken ct = default)
    {
        var allowed = await sectionScope.GetReadableSectionIdsAsync(userId, ct);
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 50);
        return await VisibleAccounts(allowed).Where(c => c.Id > afterId).OrderBy(c => c.Id)
            .Take(size).Select(Project).ToListAsync(ct);
    }

    public async Task<ServiceAccountDto> GetAsync(int id, int userId, CancellationToken ct = default)
    {
        var allowed = await sectionScope.GetReadableSectionIdsAsync(userId, ct);
        return await VisibleAccounts(allowed).Where(c => c.Id == id).Select(Project).SingleOrDefaultAsync(ct)
            ?? throw AccountNotFound();
    }

    private IQueryable<IntegrationClient> VisibleAccounts(IReadOnlyList<int>? allowed) =>
        allowed is null ? Accounts.AsNoTracking() : Accounts.AsNoTracking()
            .Where(c => !c.Scopes.Any(s => s.SectionId == null || !allowed.Contains(s.SectionId.Value)));

    public async Task<IssuedServiceAccountKey> CreateAsync(CreateServiceAccountRequest request, int userId, CancellationToken ct = default)
    {
        await ValidateSettingsAsync(request.Settings, userId, ct);
        var code = request.Code.Trim().ToUpperInvariant();
        if (code.Length == 0 || code.Length > IntegrationClientService.MaxCodeLength || !IntegrationClientService.IsValidCode(code))
            throw new BusinessRuleException(MessageCodes.ErpClientCodeInvalid, "Provide a valid client code.",
                new Dictionary<string, string> { ["maxLength"] = IntegrationClientService.MaxCodeLength.ToString(System.Globalization.CultureInfo.InvariantCulture) });

        if (await db.IntegrationClients.AsNoTracking().AnyAsync(c => c.Code.ToUpper() == code, ct))
            throw new BusinessRuleException(MessageCodes.ErpClientDuplicateCode, $"An integration client with code '{code}' already exists.",
                new Dictionary<string, string> { ["code"] = code });

        var now = clock.UtcNow.UtcDateTime;
        var client = new IntegrationClient
        {
            Code = code, Kind = IntegrationClientKind.ServiceAccount, CreatedAtUtc = now, CreatedByUserId = userId
        };
        ApplySettings(client, request.Settings);
        var (key, plainKey) = AddKey(client, userId, now, request.ExpiresAtUtc);
        db.CurrentUserId = userId;
        db.IntegrationClients.Add(client);
        await db.SaveChangesAsync(ct);
        return new IssuedServiceAccountKey(Map(client), key.Id, plainKey);
    }

    public async Task<ServiceAccountDto> UpdateAsync(int id, ServiceAccountSettings settings, int userId, CancellationToken ct = default)
    {
        var client = await LoadForWriteAsync(id, userId, ct);
        await ValidateSettingsAsync(settings, userId, ct);
        ApplySettings(client, settings);
        await SaveAccountMutationAsync(client, ct);
        return Map(client);
    }

    public async Task<IssuedServiceAccountKey> IssueKeyAsync(int id, DateTime? expiresAtUtc, int userId, CancellationToken ct = default)
    {
        var client = await LoadForWriteAsync(id, userId, ct);
        var (key, plainKey) = AddKey(client, userId, clock.UtcNow.UtcDateTime, expiresAtUtc);
        await SaveAccountMutationAsync(client, ct);
        return new IssuedServiceAccountKey(Map(client), key.Id, plainKey);
    }

    public async Task<IssuedServiceAccountKey> RotateKeyAsync(
        int id, int keyId, int overlapDays, DateTime? expiresAtUtc, int userId, CancellationToken ct = default)
    {
        if (overlapDays is < 0 or > 7)
            throw new BusinessRuleException(MessageCodes.PublicApiInvalidOverlap, "Key rotation overlap must be between 0 and 7 days.");

        var client = await LoadForWriteAsync(id, userId, ct);
        var oldKey = FindKey(client, keyId);
        var now = clock.UtcNow.UtcDateTime;
        if (!oldKey.IsValidAt(now) || oldKey.SupersededAtUtc is not null)
            throw new BusinessRuleException(MessageCodes.PublicApiKeyNotRotatable, "Only a valid, unsuperseded key can be rotated.");

        var (key, plainKey) = AddKey(client, userId, now, expiresAtUtc);
        oldKey.SupersededAtUtc = now;
        if (overlapDays == 0)
            Revoke(oldKey, now, userId, "Immediate rotation");
        else
            oldKey.ValidUntilUtc = now.AddDays(overlapDays);

        await SaveAccountMutationAsync(client, ct);
        return new IssuedServiceAccountKey(Map(client), key.Id, plainKey);
    }

    public async Task RevokeKeyAsync(int id, int keyId, string reason, int userId, CancellationToken ct = default)
    {
        reason = IntegrationClientService.ValidateRevokeReason(reason);
        var client = await LoadForWriteAsync(id, userId, ct);
        var key = FindKey(client, keyId);
        if (key.RevokedAtUtc is not null)
            throw new BusinessRuleException(MessageCodes.ErpClientKeyAlreadyRevoked, "This client key has already been revoked.");

        Revoke(key, clock.UtcNow.UtcDateTime, userId, reason);
        using var auditReason = AuditReasonScope.Append(db, reason);
        await SaveAccountMutationAsync(client, ct);
    }

    public async Task RevokeAsync(int id, string reason, int userId, CancellationToken ct = default)
    {
        reason = IntegrationClientService.ValidateRevokeReason(reason);
        var client = await LoadForWriteAsync(id, userId, ct);
        var now = clock.UtcNow.UtcDateTime;
        client.IsActive = false;
        client.RevokedAtUtc = now;
        client.RevokedByUserId = userId;
        client.RevokeReason = reason;
        foreach (var key in client.Keys.Where(k => k.RevokedAtUtc is null))
            Revoke(key, now, userId, reason);

        using var auditReason = AuditReasonScope.Append(db, reason);
        await SaveAccountMutationAsync(client, ct);
    }

    private Task<int> SaveAccountMutationAsync(IntegrationClient client, CancellationToken ct)
    {
        // Advance xmin for child-only changes too, serializing competing
        // mutations of the account, its scopes, and its keys.
        db.ChangeTracker.Entries<IntegrationClient>().Single(e => ReferenceEquals(e.Entity, client))
            .Property(c => c.Name).IsModified = true;
        return db.SaveChangesAsync(ct);
    }

    private async Task<IntegrationClient> LoadForWriteAsync(int id, int userId, CancellationToken ct)
    {
        // Load the account and both collections in a single SQL query so its version
        // and authorization scope come from the same database snapshot.
        var client = await Accounts.Include(c => c.Scopes).Include(c => c.Keys).AsSingleQuery()
            .SingleOrDefaultAsync(c => c.Id == id, ct) ?? throw AccountNotFound();
        await EnsureConfigurableAsync(userId, client.Scopes.Select(s => s.SectionId), ct);
        RecordVersion.EnsureCurrent(db, client);
        if (!client.IsActive)
            throw new BusinessRuleException(MessageCodes.ErpClientRevoked, $"Integration client {client.Code} is revoked.",
                new Dictionary<string, string> { ["clientCode"] = client.Code });

        db.CurrentUserId = userId;
        return client;
    }

    private async Task ValidateSettingsAsync(ServiceAccountSettings settings, int userId, CancellationToken ct)
    {
        if (!Enum.IsDefined(settings.AccountType) || !ValidText(settings.Name, 200)
            || !ValidText(settings.Owner, 200) || !ValidText(settings.Purpose, 500) || !ValidText(settings.Contact, 200))
            throw new BusinessRuleException(MessageCodes.PublicApiInvalidAccount,
                "Provide a valid service account type, name, owner, purpose, and contact.");

        var isCustomer = settings.AccountType == ServiceAccountType.Customer;
        if (isCustomer ? settings.CustomerId is null or <= 0 : settings.CustomerId is not null)
            throw new BusinessRuleException(MessageCodes.PublicApiInvalidCustomer,
                "Customer accounts require a positive customer ID. Internal accounts must leave it blank.");

        if (isCustomer && !await db.Customers.AsNoTracking().AnyAsync(c => c.Id == settings.CustomerId, ct))
            throw new BusinessRuleException(MessageCodes.CustomerNotFound, "The customer could not be found.");

        if (settings.RequestsPerMinute is < 1 or > MaxRequestsPerMinute)
            throw new BusinessRuleException(MessageCodes.PublicApiInvalidRate, "Requests per minute must be between 1 and 6000.");

        var scopes = settings.Scopes;
        if (scopes.Any(s => s is null || !Enum.IsDefined(s.Resource)) || scopes.Distinct().Count() != scopes.Count)
            throw InvalidScopes();

        if (isCustomer && scopes.Any(s => !PublicApiScope.AllowsCustomerResource(s.Resource)))
            throw new BusinessRuleException(MessageCodes.PublicApiCustomerScopeForbidden, "This resource cannot be granted to a customer account.");

        await EnsureConfigurableAsync(userId, scopes.Select(s => s.SectionId), ct);
        var sections = scopes.Where(s => s.SectionId.HasValue).Select(s => s.SectionId.GetValueOrDefault()).Distinct().ToArray();
        if (sections.Length > 0 && await db.DocumentSections.AsNoTracking()
                .CountAsync(s => s.IsActive && sections.Contains(s.Id), ct) != sections.Length)
            throw InvalidScopes();
    }

    private async Task EnsureConfigurableAsync(int userId, IEnumerable<int?> sections, CancellationToken ct)
    {
        var allowed = await sectionScope.GetConfigurableSectionIdsAsync(userId, ct);
        if (allowed is not null && sections.Any(s => s is null || !allowed.Contains(s.Value)))
            throw new CodedAccessDeniedException(MessageCodes.PublicApiSectionScopeDenied,
                "You do not have access to all sections covered by this account.");
    }

    private static bool ValidText(string text, int maxLength) =>
        !string.IsNullOrWhiteSpace(text) && text.Trim().Length <= maxLength;

    private void ApplySettings(IntegrationClient client, ServiceAccountSettings settings)
    {
        client.Name = settings.Name.Trim();
        client.Owner = settings.Owner.Trim();
        client.Purpose = settings.Purpose.Trim();
        client.Contact = settings.Contact.Trim();
        client.AccountType = settings.AccountType;
        client.CustomerId = settings.CustomerId;
        client.RequestsPerMinute = settings.RequestsPerMinute;

        var existing = client.Scopes.ToDictionary(s => new ServiceAccountScopeDto(s.Resource, s.SectionId));
        foreach (var (scope, row) in existing)
        {
            if (!settings.Scopes.Contains(scope))
            {
                db.ServiceAccountScopes.Remove(row);
                client.Scopes.Remove(row);
            }
        }

        foreach (var scope in settings.Scopes.Where(s => !existing.ContainsKey(s)))
            client.Scopes.Add(new ServiceAccountScope { Client = client, Resource = scope.Resource, SectionId = scope.SectionId });
    }

    private static (IntegrationClientKey Key, string PlainKey) AddKey(IntegrationClient client, int userId, DateTime now, DateTime? expiry)
    {
        var expiresAtUtc = IntegrationClientService.NormalizeOptionalUtc(expiry);
        if (expiresAtUtc <= now)
            throw new BusinessRuleException(MessageCodes.ErpClientExpiryInPast, "Key expiry must be in the future.");

        var (plainKey, prefix) = IntegrationClientService.NewKey(client.Code);
        var key = new IntegrationClientKey
        {
            Client = client, KeyHash = IntegrationClientService.HashKey(plainKey), KeyPrefix = prefix,
            CreatedAtUtc = now, CreatedByUserId = userId, ExpiresAtUtc = expiresAtUtc
        };
        client.Keys.Add(key);
        return (key, plainKey);
    }

    private static IntegrationClientKey FindKey(IntegrationClient client, int keyId) =>
        client.Keys.SingleOrDefault(k => k.Id == keyId)
        ?? throw new NotFoundException(MessageCodes.ErpClientKeyNotFound, $"Integration client key {keyId} not found.",
            new Dictionary<string, string> { ["keyId"] = keyId.ToString(System.Globalization.CultureInfo.InvariantCulture) });

    private static void Revoke(IntegrationClientKey key, DateTime now, int userId, string reason)
    {
        key.RevokedAtUtc = now;
        key.RevokedByUserId = userId;
        key.RevokeReason = reason;
    }

    private static NotFoundException AccountNotFound() =>
        new(MessageCodes.PublicApiAccountNotFound, "Service account not found.");

    private static BusinessRuleException InvalidScopes() =>
        new(MessageCodes.PublicApiInvalidScopes, "Scopes must be unique and use valid resources and active sections.");
}
