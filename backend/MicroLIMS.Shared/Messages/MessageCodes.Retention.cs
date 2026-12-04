namespace MicroLIMS.Shared.Messages;

// Retention.* refusal codes and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string RetentionAccessDenied = "Retention.AccessDenied";
    public const string RetentionAlreadyInStorage = "Retention.AlreadyInStorage";
    public const string RetentionAlreadyRegistered = "Retention.AlreadyRegistered";
    public const string RetentionCannotMoveDisposed = "Retention.CannotMoveDisposed";
    public const string RetentionInsufficientQuantity = "Retention.InsufficientQuantity";
    public const string RetentionLocationCannotDeactivateInUse = "Retention.LocationCannotDeactivateInUse";
    public const string RetentionLocationCodeDuplicate = "Retention.LocationCodeDuplicate";
    public const string RetentionLocationCodeRequired = "Retention.LocationCodeRequired";
    public const string RetentionLocationEquipmentNotFound = "Retention.LocationEquipmentNotFound";
    public const string RetentionLocationEquipmentOnlyUnit = "Retention.LocationEquipmentOnlyUnit";
    public const string RetentionLocationEquipmentOutOfService = "Retention.LocationEquipmentOutOfService";
    public const string RetentionLocationGridInvalid = "Retention.LocationGridInvalid";
    public const string RetentionLocationGridOnlyBox = "Retention.LocationGridOnlyBox";
    public const string RetentionLocationHierarchyInvalid = "Retention.LocationHierarchyInvalid";
    public const string RetentionLocationInactive = "Retention.LocationInactive";
    public const string RetentionLocationNameRequired = "Retention.LocationNameRequired";
    public const string RetentionLocationNotFound = "Retention.LocationNotFound";
    public const string RetentionLocationParentInactive = "Retention.LocationParentInactive";
    public const string RetentionLocationParentNotFound = "Retention.LocationParentNotFound";
    public const string RetentionLocationSectionMismatch = "Retention.LocationSectionMismatch";
    public const string RetentionMustBeInStorage = "Retention.MustBeInStorage";
    public const string RetentionNotOut = "Retention.NotOut";
    public const string RetentionOosNotFound = "Retention.OosNotFound";
    public const string RetentionOosSampleMismatch = "Retention.OosSampleMismatch";
    public const string RetentionPositionNotAllowed = "Retention.PositionNotAllowed";
    public const string RetentionPositionOccupied = "Retention.PositionOccupied";
    public const string RetentionPositionOutOfBounds = "Retention.PositionOutOfBounds";
    public const string RetentionPositionRequired = "Retention.PositionRequired";
    public const string RetentionQuantityPositive = "Retention.QuantityPositive";
    public const string RetentionReasonRequired = "Retention.ReasonRequired";
    public const string RetentionSampleNotFound = "Retention.SampleNotFound";
    public const string RetentionScanNotRetentionEntity = "Retention.ScanNotRetentionEntity";
    public const string RetentionVersionConflict = "Retention.VersionConflict";

    public const string RetentionEventNotFound = "Retention.EventNotFound";

    public const string RetentionNotInStorage = "Retention.NotInStorage";

    public const string RetentionSectionRequired = "Retention.SectionRequired";

    public const string RetentionVersionRequired = "Retention.VersionRequired";

    public const string SampleRetentionRecordedAtReceipt = "Sample.RetentionRecordedAtReceipt";

    public const string RetentionRuleNotFound = "Retention.RuleNotFound";
    public const string RetentionRuleInvalid = "Retention.RuleInvalid";
    public const string RetentionRuleDuplicate = "Retention.RuleDuplicate";
    public const string RetentionDisposalNotFound = "Retention.DisposalNotFound";
    public const string RetentionDisposalItemsRequired = "Retention.DisposalItemsRequired";
    public const string RetentionDisposalSelfApproval = "Retention.DisposalSelfApproval";
    public const string RetentionDisposalState = "Retention.DisposalState";
    public const string RetentionDisposalItemUnavailable = "Retention.DisposalItemUnavailable";
    public const string RetentionDisposalMethodRequired = "Retention.DisposalMethodRequired";
    public const string RetentionDisposalSelectSample = "Retention.DisposalSelectSample";
    public const string RetentionDisposalSignatureRefused = "Retention.DisposalSignatureRefused";
    public const string RetentionDisposalLinked = "Retention.DisposalLinked";

    private static Dictionary<string, string[]> RetentionParameters() => new()
    {
        [RetentionRuleNotFound] = [],
        [RetentionRuleInvalid] = [],
        [RetentionRuleDuplicate] = [],
        [RetentionDisposalNotFound] = [],
        [RetentionDisposalItemsRequired] = [],
        [RetentionDisposalSelfApproval] = [],
        [RetentionDisposalState] = [],
        [RetentionDisposalItemUnavailable] = [],
        [RetentionDisposalMethodRequired] = [],
        [RetentionDisposalSelectSample] = [],
        [RetentionDisposalSignatureRefused] = [],
        [RetentionDisposalLinked] = ["record"],
        [RetentionEventNotFound] = [],
        [RetentionNotInStorage] = [],
        [RetentionSectionRequired] = [],
        [RetentionVersionRequired] = [],
        [RetentionAccessDenied] = [],
        [RetentionAlreadyInStorage] = [],
        [RetentionAlreadyRegistered] = [],
        [RetentionCannotMoveDisposed] = [],
        [RetentionInsufficientQuantity] = ["remaining"],
        [RetentionLocationCannotDeactivateInUse] = [],
        [RetentionLocationCodeDuplicate] = ["code"],
        [RetentionLocationCodeRequired] = [],
        [RetentionLocationEquipmentNotFound] = [],
        [RetentionLocationEquipmentOnlyUnit] = [],
        [RetentionLocationEquipmentOutOfService] = [],
        [RetentionLocationGridInvalid] = [],
        [RetentionLocationGridOnlyBox] = [],
        [RetentionLocationHierarchyInvalid] = [],
        [RetentionLocationInactive] = [],
        [RetentionLocationNameRequired] = [],
        [RetentionLocationNotFound] = [],
        [RetentionLocationParentInactive] = [],
        [RetentionLocationParentNotFound] = [],
        [RetentionLocationSectionMismatch] = [],
        [RetentionMustBeInStorage] = [],
        [RetentionNotOut] = [],
        [RetentionOosNotFound] = [],
        [RetentionOosSampleMismatch] = [],
        [RetentionPositionNotAllowed] = [],
        [RetentionPositionOccupied] = ["position"],
        [RetentionPositionOutOfBounds] = ["position"],
        [RetentionPositionRequired] = [],
        [RetentionQuantityPositive] = [],
        [RetentionReasonRequired] = [],
        [RetentionSampleNotFound] = [],
        [RetentionScanNotRetentionEntity] = [],
        [RetentionVersionConflict] = [],
    };
}
