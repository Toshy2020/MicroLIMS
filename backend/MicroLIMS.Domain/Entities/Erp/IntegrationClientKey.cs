using MicroLIMS.Domain.Attributes;

namespace MicroLIMS.Domain.Entities.Erp;

// API key belonging to an IntegrationClient. Stored solely as a SHA-256 hex
// hash and marked [AuditRedacted] so automatic audit capture never logs hashes.
public class IntegrationClientKey
{
    public int Id { get; set; }
    public int ClientId { get; set; }
    public IntegrationClient? Client { get; set; }

    [AuditRedacted]
    public string KeyHash { get; set; } = string.Empty;
    public string KeyPrefix { get; set; } = string.Empty;

    public DateTime CreatedAtUtc { get; set; }
    public int CreatedByUserId { get; set; }
    public DateTime? ExpiresAtUtc { get; set; }
    public DateTime? SupersededAtUtc { get; set; }
    public DateTime? ValidUntilUtc { get; set; }
    public DateTime? RevokedAtUtc { get; set; }
    public int? RevokedByUserId { get; set; }
    public string? RevokeReason { get; set; }
    public DateTime? LastSeenAtUtc { get; set; }

    public bool IsValidAt(DateTime nowUtc) =>
        RevokedAtUtc is null
        && (ExpiresAtUtc is null || ExpiresAtUtc > nowUtc)
        && (ValidUntilUtc is null || ValidUntilUtc > nowUtc);
}
