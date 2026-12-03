using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.PublicApi;

public sealed record ServiceAccountScopeDto(PublicApiResource Resource, int? SectionId);

public sealed record ServiceAccountSettings(
    string Name, string Owner, string Purpose, string Contact, ServiceAccountType AccountType,
    int? CustomerId, int? RequestsPerMinute, IReadOnlyList<ServiceAccountScopeDto> Scopes);

public sealed record CreateServiceAccountRequest(string Code, ServiceAccountSettings Settings, DateTime? ExpiresAtUtc);
public sealed record IssueServiceAccountKeyRequest(DateTime? ExpiresAtUtc);
public sealed record RotateServiceAccountKeyRequest(int OverlapDays, DateTime? ExpiresAtUtc);
public sealed record RevokeServiceAccountRequest(string Reason);

public sealed record ServiceAccountKeyDto(
    int Id, string KeyPrefix, DateTime CreatedAtUtc, int CreatedByUserId, DateTime? ExpiresAtUtc,
    DateTime? SupersededAtUtc, DateTime? ValidUntilUtc, DateTime? RevokedAtUtc, DateTime? LastSeenAtUtc,
    int? RevokedByUserId, string? RevokeReason);

public sealed record ServiceAccountDto(
    int Id, uint Version, string Code, string Name, string? Owner, string? Purpose, string? Contact,
    ServiceAccountType? AccountType, int? CustomerId, int? RequestsPerMinute, bool IsActive,
    DateTime CreatedAtUtc, int CreatedByUserId, DateTime? RevokedAtUtc, int? RevokedByUserId, string? RevokeReason,
    IReadOnlyList<ServiceAccountScopeDto> Scopes, IReadOnlyList<ServiceAccountKeyDto> Keys);

public sealed record IssuedServiceAccountKey(ServiceAccountDto Account, int KeyId, string PlainKey);
