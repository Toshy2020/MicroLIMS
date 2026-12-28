namespace MicroLIMS.Domain.Enums;

// Computed at read time from approval state, expiry, quantity tracking,
// remaining stock and COA state (Material.UseStatusAt) - never stored.
// Serialized as string in JSON via ApiJsonOptions.
public enum MaterialUseStatus
{
    ReadyToUse,
    Low,
    WaitingForRelease,
    CertificateMissing,
    Expired,
    UsedUp,
    Rejected
}
