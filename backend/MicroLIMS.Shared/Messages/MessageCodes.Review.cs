namespace MicroLIMS.Shared.Messages;

// Review.* refusal codes (review by exception) and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string ReviewExceptionNoLongerPresent = "Review.ExceptionNoLongerPresent";
    public const string ReviewExceptionTickConflict = "Review.ExceptionTickConflict";
    public const string ReviewExceptionsNotSeen = "Review.ExceptionsNotSeen";
    public const string ReviewExceptionCommentTooLong = "Review.ExceptionCommentTooLong";
    public const string ReviewConfigureRequired = "Review.ConfigureRequired";
    public const string ReviewSettingsSectionNotFound = "Review.SettingsSectionNotFound";
    public const string ReviewNearExpiryDaysInvalid = "Review.NearExpiryDaysInvalid";
    public const string ReviewSettingsVersionStale = "Review.SettingsVersionStale";

    private static Dictionary<string, string[]> ReviewParameters() => new()
    {
        [ReviewExceptionNoLongerPresent] = [],
        [ReviewExceptionTickConflict] = [],
        [ReviewExceptionsNotSeen] = ["count", "keys"],
        [ReviewExceptionCommentTooLong] = ["max"],
        [ReviewConfigureRequired] = [],
        [ReviewSettingsSectionNotFound] = [],
        [ReviewNearExpiryDaysInvalid] = [],
        [ReviewSettingsVersionStale] = [],
    };
}
