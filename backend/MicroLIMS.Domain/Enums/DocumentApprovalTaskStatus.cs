namespace MicroLIMS.Domain.Enums;

public enum DocumentApprovalTaskStatus
{
    Pending = 1,
    Approved = 2,
    ReturnedForCorrection = 3,
    Declined = 4,
    Cancelled = 5,
    KeptInUse = 6
}
