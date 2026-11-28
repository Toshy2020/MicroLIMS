using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Erp;

// Identity of an external integration system or service account (e.g. SAP QM
// middleware or a public API caller). Keys live solely in IntegrationClientKey
// so a client can hold multiple active keys during rotation overlap windows.
public class IntegrationClient : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public IntegrationClientKind Kind { get; set; }

    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; }
    public int CreatedByUserId { get; set; }
    public DateTime? RevokedAtUtc { get; set; }
    public int? RevokedByUserId { get; set; }
    public string? RevokeReason { get; set; }
    public DateTime? LastSeenAtUtc { get; set; }

    public ICollection<IntegrationClientKey> Keys { get; set; } = new List<IntegrationClientKey>();
}
