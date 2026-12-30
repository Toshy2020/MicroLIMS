namespace MicroLIMS.Domain.Enums;

public enum DocumentApprovalDecision
{
    Approve = 1,
    ReturnForCorrection = 2,
    Decline = 3,
    // Obsolescence only: the recommendation is refused and the revision stays Effective.
    KeepInUse = 4
}
