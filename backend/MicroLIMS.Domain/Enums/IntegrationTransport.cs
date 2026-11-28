namespace MicroLIMS.Domain.Enums;

// Transport used to deliver or receive an integration message.
// Persisted as int; never renumber or reuse values.
public enum IntegrationTransport
{
    Rest = 1,
    File = 2
}
