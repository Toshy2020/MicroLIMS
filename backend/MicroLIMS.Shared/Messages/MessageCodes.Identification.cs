namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string IdentificationSectionAccessDenied = "Identification.SectionAccessDenied";
    public const string IdentificationAccessDenied = "Identification.AccessDenied";
    public const string IdentificationQueueDenied = "Identification.QueueDenied";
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

    public const string IdentificationConfigurationNotFound = "Identification.ConfigurationNotFound";
    public const string IdentificationConfigureDenied = "Identification.ConfigureDenied";
    public const string IdentificationConfigurationInvalid = "Identification.ConfigurationInvalid";
    public const string IdentificationGenusRequired = "Identification.GenusRequired";
    public const string IdentificationAttemptNotFound = "Identification.AttemptNotFound";
    public const string IdentificationReplacementSignatureRequired = "Identification.ReplacementSignatureRequired";
    public const string IdentificationReplacementNeedsSectionHead = "Identification.ReplacementNeedsSectionHead";
    public const string IdentificationReplacementSignerMismatch = "Identification.ReplacementSignerMismatch";
    public const string IdentificationReplacementAwaitingQa = "Identification.ReplacementAwaitingQa";
    public const string IdentificationPasswordRequired = "Identification.PasswordRequired";
    public const string IdentificationPasswordInvalid = "Identification.PasswordInvalid";
    public const string IdentificationConfirmDenied = "Identification.ConfirmDenied";
    public const string IdentificationSelfConfirmation = "Identification.SelfConfirmation";
    public const string IdentificationDecisionInvalid = "Identification.DecisionInvalid";
    public const string IdentificationBiochemicalIsolateRequired = "Identification.BiochemicalIsolateRequired";
    public const string IdentificationBiochemicalFinalRequired = "Identification.BiochemicalFinalRequired";
    public const string IdentificationBiochemicalTargetDetected = "Identification.BiochemicalTargetDetected";
    public const string IdentificationBiochemicalDetectionReasonRequired = "Identification.BiochemicalDetectionReasonRequired";

    public const string IdentificationOrganismMappingInUse = "Identification.OrganismMappingInUse";

    private static Dictionary<string, string[]> IdentificationParameters() => new()
    {
        [IdentificationSectionAccessDenied] = [],
        [IdentificationAccessDenied] = [],
        [IdentificationQueueDenied] = [],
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
        [IdentificationConfigurationNotFound] = [],
        [IdentificationOrganismMappingInUse] = [],
        [IdentificationConfigureDenied] = [],
        [IdentificationConfigurationInvalid] = [],
        [IdentificationGenusRequired] = [],
        [IdentificationAttemptNotFound] = [],
        [IdentificationReplacementSignatureRequired] = [],
        [IdentificationReplacementNeedsSectionHead] = [],
        [IdentificationReplacementSignerMismatch] = [],
        [IdentificationReplacementAwaitingQa] = [],
        [IdentificationPasswordRequired] = [],
        [IdentificationPasswordInvalid] = [],
        [IdentificationConfirmDenied] = [],
        [IdentificationSelfConfirmation] = [],
        [IdentificationDecisionInvalid] = [],
        [IdentificationBiochemicalIsolateRequired] = [],
        [IdentificationBiochemicalFinalRequired] = [],
        [IdentificationBiochemicalTargetDetected] = [],
        [IdentificationBiochemicalDetectionReasonRequired] = [],
    };
}
