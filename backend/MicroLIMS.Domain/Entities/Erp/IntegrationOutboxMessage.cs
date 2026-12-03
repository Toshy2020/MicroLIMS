using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.Entities.PublicApi;

namespace MicroLIMS.Domain.Entities.Erp;

// Shared transactional outbox for ERP (SAP QM) and Webhook deliveries.
// Written inside the originating business transaction and delivered after commit.
public class IntegrationOutboxMessage
{
    public long Id { get; set; }
    public IntegrationOutboxChannel Channel { get; set; }
    public string OrderingKey { get; set; } = string.Empty;
    public string Type { get; set; } = string.Empty;
    public int? WebhookSubscriptionId { get; set; }
    public WebhookSubscription? WebhookSubscription { get; set; }

    public string? InspectionLotNumber { get; set; }
    public int? SampleId { get; set; }

    public string PayloadJson { get; set; } = string.Empty;
    public string? AttachmentStorageKey { get; set; }
    public string? AttachmentSha256 { get; set; }

    public Guid MessageGuid { get; set; }
    public IntegrationOutboxStatus Status { get; set; }
    public int Attempts { get; set; }
    public DateTime NextAttemptAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public string? LastError { get; set; }
    public DateTime? DeliveredAtUtc { get; set; }
    public string? PickedUpByAgentCode { get; set; }
    public DateTime? PickedUpAtUtc { get; set; }
    public int? HeldByUserId { get; set; }
    public string? HeldReason { get; set; }
}
