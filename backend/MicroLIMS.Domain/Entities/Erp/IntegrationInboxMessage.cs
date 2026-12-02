using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Erp;

// Inbound message received from an ERP or file transport, persisted before
// processing so duplicate (ClientId, ExternalMessageId) deliveries are idempotent.
public class IntegrationInboxMessage
{
    public long Id { get; set; }
    public int? ClientId { get; set; }
    public IntegrationClient? Client { get; set; }

    public IntegrationTransport Transport { get; set; }
    public string ExternalMessageId { get; set; } = string.Empty;
    public string Type { get; set; } = string.Empty;
    public string PayloadJson { get; set; } = string.Empty;

    public DateTime ReceivedAtUtc { get; set; }
    public DateTime? LastProcessingAttemptAtUtc { get; set; }
    public IntegrationInboxStatus Status { get; set; }
    public string? Reason { get; set; }
    public DateTime? ProcessedAtUtc { get; set; }
    public string? ResultEntity { get; set; }
    public int? ResultId { get; set; }
}
