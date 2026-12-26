namespace MicroLIMS.Domain.Enums;

// Kind of operation queued for an independent second person's signature on their own screen.
// Persisted as int; never renumber or reuse values.
public enum SignatureRequestKind
{
    IdentificationReplacement = 1,
    SampleVoid = 2,
    SampleCustomerChange = 3,
    SampleAddLaboratory = 4,
    MonitoringWindowChange = 5,
    MonitoringDeviationClose = 6
}

// Lifecycle status of a SignatureRequest. Persisted as int; never renumber or reuse values.
public enum SignatureRequestStatus
{
    Waiting = 0,
    Signed = 1,
    Refused = 2,
    Withdrawn = 3,
    Outdated = 4
}
