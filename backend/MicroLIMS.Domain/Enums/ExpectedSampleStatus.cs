namespace MicroLIMS.Domain.Enums;

// Lifecycle state of an ERP-expected sample before and after lab receipt.
// Persisted as int; never renumber or reuse values.
public enum ExpectedSampleStatus
{
    Expected = 1,
    Received = 2,
    Cancelled = 3
}
