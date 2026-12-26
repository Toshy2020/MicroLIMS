namespace MicroLIMS.Shared.Messages;

// SignatureRequest.* refusal codes and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string SignatureRequestNotFound = "SignatureRequest.NotFound";
    public const string SignatureRequestAlreadyWaiting = "SignatureRequest.AlreadyWaiting";
    public const string SignatureRequestNotWaiting = "SignatureRequest.NotWaiting";
    public const string SignatureRequestVersionRequired = "SignatureRequest.VersionRequired";
    public const string SignatureRequestReasonRequired = "SignatureRequest.ReasonRequired";
    public const string SignatureRequestReasonTooLong = "SignatureRequest.ReasonTooLong";
    public const string SignatureRequestPasswordRequired = "SignatureRequest.PasswordRequired";
    public const string SignatureRequestActingUserRequired = "SignatureRequest.ActingUserRequired";
    public const string SignatureRequestSelfDecisionRefused = "SignatureRequest.SelfDecisionRefused";
    public const string SignatureRequestUnauthorized = "SignatureRequest.Unauthorized";
    public const string SignatureRequestRequesterIneligible = "SignatureRequest.RequesterIneligible";
    public const string SignatureRequestWithdrawRequesterOnly = "SignatureRequest.WithdrawRequesterOnly";
    public const string SignatureRequestHandlerMissing = "SignatureRequest.HandlerMissing";
    public const string SignatureRequestOriginalApproverRefused = "SignatureRequest.OriginalApproverRefused";
    public const string SignatureRequestTransactionRequired = "SignatureRequest.TransactionRequired";
    public const string SignatureRequestMeaningChanged = "SignatureRequest.MeaningChanged";

    private static Dictionary<string, string[]> SignatureRequestParameters() => new()
    {
        [SignatureRequestNotFound] = ["requestId"],
        [SignatureRequestAlreadyWaiting] = [],
        [SignatureRequestNotWaiting] = [],
        [SignatureRequestVersionRequired] = [],
        [SignatureRequestReasonRequired] = [],
        [SignatureRequestReasonTooLong] = ["maxLength"],
        [SignatureRequestPasswordRequired] = [],
        [SignatureRequestActingUserRequired] = [],
        [SignatureRequestSelfDecisionRefused] = [],
        [SignatureRequestUnauthorized] = [],
        [SignatureRequestRequesterIneligible] = [],
        [SignatureRequestWithdrawRequesterOnly] = [],
        [SignatureRequestHandlerMissing] = [],
        [SignatureRequestOriginalApproverRefused] = [],
        [SignatureRequestTransactionRequired] = [],
        [SignatureRequestMeaningChanged] = [],
    };
}
