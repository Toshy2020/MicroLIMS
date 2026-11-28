using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Erp;

// Never carries KeyHash; the plain key is returned once beside this DTO by
// RegisterAsync and RotateKeyAsync only.
public record IntegrationClientKeyDto(
    int Id,
    string KeyPrefix,
    DateTime CreatedAtUtc,
    int CreatedByUserId,
    DateTime? ExpiresAtUtc,
    DateTime? ValidUntilUtc,
    DateTime? RevokedAtUtc,
    int? RevokedByUserId,
    string? RevokeReason);

public record IntegrationClientDto(
    int Id,
    uint Version,
    string Code,
    string Name,
    IntegrationClientKind Kind,
    bool IsActive,
    DateTime CreatedAtUtc,
    int CreatedByUserId,
    DateTime? RevokedAtUtc,
    int? RevokedByUserId,
    string? RevokeReason,
    DateTime? LastSeenAtUtc,
    IReadOnlyList<IntegrationClientKeyDto> Keys);

public record RegisterIntegrationClientRequest(
    string Code,
    string Name,
    IntegrationClientKind Kind,
    DateTime? ExpiresAtUtc = null);

public record RotateIntegrationClientKeyRequest(
    int OverlapMinutes = 0,
    DateTime? ExpiresAtUtc = null);

public record RevokeIntegrationClientRequest(string Reason);

public record IntegrationClientKeyResponse(IntegrationClientDto Client, string PlainKey);
