namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string IdentificationSectionAccessDenied = "Identification.SectionAccessDenied";
    public const string IdentificationAccessDenied = "Identification.AccessDenied";
    public const string IdentificationSourceRequired = "Identification.SourceRequired";
    public const string IdentificationSourceNotFound = "Identification.SourceNotFound";
    public const string IdentificationIneligibleSource = "Identification.IneligibleSource";
    public const string IdentificationIsolateNotFound = "Identification.IsolateNotFound";
    public const string IdentificationIsolateVoided = "Identification.IsolateVoided";
    public const string IdentificationVoidReasonRequired = "Identification.VoidReasonRequired";
    public const string IdentificationVersionRequired = "Identification.VersionRequired";
    public const string IdentificationVersionConflict = "Identification.VersionConflict";
    public const string IdentificationDetailsRequired = "Identification.DetailsRequired";
    public const string IdentificationEntryReasonRequired = "Identification.EntryReasonRequired";
    public const string IdentificationSimpleTestNotAllowed = "Identification.SimpleTestNotAllowed";
    public const string IdentificationDuplicateSimpleTest = "Identification.DuplicateSimpleTest";

    public const string IdentificationPercentageOutOfRange = "Identification.PercentageOutOfRange";

    private static Dictionary<string, string[]> IdentificationParameters() => new()
    {
        [IdentificationSectionAccessDenied] = [],
        [IdentificationAccessDenied] = [],
        [IdentificationSourceRequired] = [],
        [IdentificationSourceNotFound] = [],
        [IdentificationIneligibleSource] = [],
        [IdentificationIsolateNotFound] = [],
        [IdentificationIsolateVoided] = [],
        [IdentificationVoidReasonRequired] = [],
        [IdentificationVersionRequired] = [],
        [IdentificationVersionConflict] = [],
        [IdentificationDetailsRequired] = [],
        [IdentificationEntryReasonRequired] = [],
        [IdentificationSimpleTestNotAllowed] = [],
        [IdentificationDuplicateSimpleTest] = [],
        [IdentificationPercentageOutOfRange] = [],
    };
}
