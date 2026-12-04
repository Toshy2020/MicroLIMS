namespace MicroLIMS.Domain.Enums;

// Hierarchy is strictly Room < Unit < Shelf < Box; a child's level
// must be numerically higher than its parent's (levels may be skipped).
public enum StorageLevel
{
    Room = 1,
    Unit = 2,
    Shelf = 3,
    Box = 4
}

public enum RetainedSampleStatus
{
    InStorage = 1,
    Out = 2,
    DisposalRequested = 3,
    Disposed = 4
}

public enum RetainedSampleEventKind
{
    Registered = 1,
    PutAway = 2,
    TakenOut = 3,
    Returned = 4,
    Transferred = 5,
    Withdrawn = 6,
    DisposalRequested = 7,
    Disposed = 8,
    Corrected = 9
}

public enum RetentionBasis
{
    MonthsAfterReceipt = 1,
    MonthsAfterExpiry = 2
}

public enum DisposalRequestStatus
{
    Draft = 1,
    Requested = 2,
    Approved = 3,
    Closed = 4,
    Cancelled = 5
}
