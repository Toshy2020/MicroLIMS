namespace MicroLIMS.Shared.Messages;

// Erp.* refusal codes and the placeholders their sentences use (see MessageCodes.cs).
public static partial class MessageCodes
{
    public const string ErpClientCodeRequired = "Erp.ClientCodeRequired";
    public const string ErpClientCodeInvalid = "Erp.ClientCodeInvalid";
    public const string ErpClientDuplicateCode = "Erp.ClientDuplicateCode";
    public const string ErpClientNameRequired = "Erp.ClientNameRequired";
    public const string ErpClientNameTooLong = "Erp.ClientNameTooLong";
    public const string ErpClientKindInvalid = "Erp.ClientKindInvalid";
    public const string ErpClientExpiryInPast = "Erp.ClientExpiryInPast";
    public const string ErpClientNotFound = "Erp.ClientNotFound";
    public const string ErpClientRevoked = "Erp.ClientRevoked";
    public const string ErpClientKeyNotFound = "Erp.ClientKeyNotFound";
    public const string ErpClientKeyAlreadyRevoked = "Erp.ClientKeyAlreadyRevoked";
    public const string ErpClientOverlapNegative = "Erp.ClientOverlapNegative";
    public const string ErpClientRevokeReasonRequired = "Erp.ClientRevokeReasonRequired";
    public const string ErpClientRevokeReasonTooLong = "Erp.ClientRevokeReasonTooLong";

    private static Dictionary<string, string[]> ErpParameters() => new()
    {
        [ErpClientCodeRequired] = [],
        [ErpClientCodeInvalid] = ["maxLength"],
        [ErpClientDuplicateCode] = ["code"],
        [ErpClientNameRequired] = [],
        [ErpClientNameTooLong] = ["maxLength"],
        [ErpClientKindInvalid] = [],
        [ErpClientExpiryInPast] = [],
        [ErpClientNotFound] = ["clientId"],
        [ErpClientRevoked] = ["clientCode"],
        [ErpClientKeyNotFound] = ["keyId"],
        [ErpClientKeyAlreadyRevoked] = [],
        [ErpClientOverlapNegative] = [],
        [ErpClientRevokeReasonRequired] = [],
        [ErpClientRevokeReasonTooLong] = ["maxLength"],
    };
}
