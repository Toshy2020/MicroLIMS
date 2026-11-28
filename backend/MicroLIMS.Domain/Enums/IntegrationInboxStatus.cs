namespace MicroLIMS.Domain.Enums;

// Processing status of an inbound integration message.
// Persisted as int; never renumber or reuse values.
public enum IntegrationInboxStatus
{
    Received = 1,
    Processed = 2,
    Refused = 3
}
