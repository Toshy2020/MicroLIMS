using MicroLIMS.Domain.Attributes;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Domain.Entities.PublicApi;

public sealed class WebhookSubscription : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int AccountId { get; set; }
    public IntegrationClient Account { get; set; } = null!;
    public string Url { get; set; } = string.Empty;
    public string[] Events { get; set; } = [];

    [AuditRedacted]
    public string SecretProtected { get; set; } = string.Empty;

    public bool IsActive { get; set; } = true;
    public DateTime? PausedAtUtc { get; set; }
    public DateTime? ConsecutiveFailuresSinceUtc { get; set; }
}
