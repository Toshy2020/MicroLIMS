namespace MicroLIMS.Domain.Enums;

// The group of a physicochemical test in after cleaning, chosen by the Section Head on the
// Test Master. HPLC and ICP method assays are not grouped: their technique is their workflow type.
public enum CleaningGroup
{
    UvScan,
    OtherTest
}
