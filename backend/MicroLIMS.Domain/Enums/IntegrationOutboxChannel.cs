namespace MicroLIMS.Domain.Enums;

// Logical channel sharing the IntegrationOutboxMessage table.
// Persisted as int; never renumber or reuse values.
public enum IntegrationOutboxChannel
{
    Erp = 1,
    Webhook = 2
}
