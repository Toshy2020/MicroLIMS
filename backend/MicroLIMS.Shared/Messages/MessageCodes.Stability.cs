namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string StabilityRoleCannotHoldPermissions = "Stability.RoleCannotHoldPermissions";
    public const string StabilityAccessDenied = "Stability.AccessDenied";
    public const string StabilityConditionNotFound = "Stability.ConditionNotFound";
    public const string StabilityConditionInUse = "Stability.ConditionInUse";
    public const string StabilityConditionInvalid = "Stability.ConditionInvalid";
    public const string StabilityConditionDuplicateCode = "Stability.ConditionDuplicateCode";
    public const string ItemCannotDeleteStabilityProtocol = "Item.CannotDeleteStabilityProtocol";

    public const string StabilityVersionRequired = "Stability.VersionRequired";
    public const string StabilityRecordNotFound = "Stability.RecordNotFound";
    public const string StabilityInvalid = "Stability.Invalid";
    public const string StabilityTransitionRefused = "Stability.TransitionRefused";
    public const string StabilityIndependentApprovalRequired = "Stability.IndependentApprovalRequired";
    public const string StabilityChamberRequired = "Stability.ChamberRequired";
    public const string StabilityChamberConditionMismatch = "Stability.ChamberConditionMismatch";
    public const string StabilityCalibrationExpired = "Stability.CalibrationExpired";
    public const string StabilityInsufficientUnits = "Stability.InsufficientUnits";
    public const string StabilityPullNotOpen = "Stability.PullNotOpen";
    public const string StabilityPullNotScheduled = "Stability.PullNotScheduled";
    public const string StabilityProtocolNotApproved = "Stability.ProtocolNotApproved";
    public const string StabilityPullWindowClosed = "Stability.PullWindowClosed";
    public const string StabilityExplicitTestsNotAssigned = "Stability.ExplicitTestsNotAssigned";
    public const string StabilityPlacementAlreadyExists = "Stability.PlacementAlreadyExists";
    public const string StabilityTimeZeroSampleInvalid = "Stability.TimeZeroSampleInvalid";
    public const string StabilityChamberOccupied = "Stability.ChamberOccupied";
    public const string StabilitySetupMissing = "Stability.SetupMissing";

    public const string StabilityVersionConflict = "Stability.VersionConflict";
    public const string StabilitySignatureRefused = "Stability.SignatureRefused";

    public const string StabilityChamberSectionMismatch = "Stability.ChamberSectionMismatch";
    public const string StabilityReportOpenPulls = "Stability.ReportOpenPulls";
    public const string StabilityMixedLimitStages = "Stability.MixedLimitStages";
    public const string StabilityPullNotVoided = "Stability.PullNotVoided";
    public const string StabilityPullAlreadyReplaced = "Stability.PullAlreadyReplaced";
    public const string StabilityReplacementSignatureRequired = "Stability.ReplacementSignatureRequired";
    public const string StabilityReportIssued = "Stability.ReportIssued";
    public const string StabilityReasonTooLong = "Stability.ReasonTooLong";
    public const string StabilityReleaseSampleAlreadyLinked = "Stability.ReleaseSampleAlreadyLinked";

    private static Dictionary<string, string[]> StabilityParameters() => new()
    {
        [StabilityRoleCannotHoldPermissions] = ["conflicts"],
        [StabilityAccessDenied] = [],
        [StabilityConditionNotFound] = [],
        [StabilityConditionInUse] = [],
        [StabilityConditionInvalid] = [],
        [StabilityConditionDuplicateCode] = [],
        [StabilityVersionRequired] = [],
        [StabilityRecordNotFound] = [],
        [StabilityInvalid] = [],
        [StabilityTransitionRefused] = [],
        [StabilityIndependentApprovalRequired] = [],
        [StabilityChamberRequired] = [],
        [StabilityChamberConditionMismatch] = [],
        [StabilityCalibrationExpired] = [],
        [StabilityInsufficientUnits] = ["available", "required", "shortfall"],
        [StabilityPullNotOpen] = ["date"],
        [StabilityPullNotScheduled] = [],
        [StabilityProtocolNotApproved] = [],
        [StabilityPullWindowClosed] = ["date"],
        [StabilityExplicitTestsNotAssigned] = [],
        [StabilityPlacementAlreadyExists] = [],
        [StabilityTimeZeroSampleInvalid] = [],
        [StabilityChamberOccupied] = [],
        [StabilitySetupMissing] = [],
        [StabilityVersionConflict] = [],
        [StabilitySignatureRefused] = [],
        [StabilityChamberSectionMismatch] = [],
        [StabilityReportOpenPulls] = ["pulls"],
        [StabilityMixedLimitStages] = [],
        [StabilityPullNotVoided] = [],
        [StabilityPullAlreadyReplaced] = [],
        [StabilityReplacementSignatureRequired] = [],
        [StabilityReportIssued] = [],
        [StabilityReasonTooLong] = ["max"],
        [StabilityReleaseSampleAlreadyLinked] = [],
        [ItemCannotDeleteStabilityProtocol] = ["name"]
    };
}
