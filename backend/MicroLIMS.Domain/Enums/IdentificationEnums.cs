namespace MicroLIMS.Domain.Enums;

public enum IdentificationMethod
{
    Vitek2,
    ManualKit,
    SimpleTests
}

// Persisted integers also define the database trigger's transition table.
public enum IdentificationStatus
{
    Pending = 0,
    Proposed = 1,
    AwaitingConfirmation = 2,
    Accepted = 3,
    Rejected = 4,
    HeldUnmapped = 5
}

public enum IdentificationChoice
{
    Accept,
    Repeat,
    OtherMethod,
    GenusOnly,
    NotIdentified,
    MorphologyOnly
}
