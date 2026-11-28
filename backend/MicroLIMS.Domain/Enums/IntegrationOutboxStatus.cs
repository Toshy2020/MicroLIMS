namespace MicroLIMS.Domain.Enums;

// Delivery status of an outbound integration message.
// Persisted as int; never renumber or reuse values.
public enum IntegrationOutboxStatus
{
    Pending = 1,
    Sending = 2,
    Delivered = 3,
    Failed = 4,
    Held = 5
}
