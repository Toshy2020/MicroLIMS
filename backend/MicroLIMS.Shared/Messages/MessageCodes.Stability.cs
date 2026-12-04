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

    private static Dictionary<string, string[]> StabilityParameters() => new()
    {
        [StabilityRoleCannotHoldPermissions] = ["conflicts"],
        [StabilityAccessDenied] = [],
        [StabilityConditionNotFound] = [],
        [StabilityConditionInUse] = [],
        [StabilityConditionInvalid] = [],
        [StabilityConditionDuplicateCode] = [],
        [ItemCannotDeleteStabilityProtocol] = ["name"]
    };
}
