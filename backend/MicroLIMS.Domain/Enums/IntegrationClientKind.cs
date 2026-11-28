namespace MicroLIMS.Domain.Enums;

// Machine client category for API-key authentication ("ClientKey" scheme).
// Persisted as int; never renumber or reuse values.
public enum IntegrationClientKind
{
    Erp = 1,
    ServiceAccount = 2
}
