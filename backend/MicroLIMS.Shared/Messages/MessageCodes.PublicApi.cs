namespace MicroLIMS.Shared.Messages;

public static partial class MessageCodes
{
    public const string PublicApiInvalidAccount = "PublicApi.InvalidAccount";
    public const string PublicApiInvalidCustomer = "PublicApi.InvalidCustomer";
    public const string PublicApiInvalidRate = "PublicApi.InvalidRate";
    public const string PublicApiInvalidScopes = "PublicApi.InvalidScopes";
    public const string PublicApiCustomerScopeForbidden = "PublicApi.CustomerScopeForbidden";
    public const string PublicApiAccountNotFound = "PublicApi.AccountNotFound";
    public const string PublicApiInvalidOverlap = "PublicApi.InvalidOverlap";
    public const string PublicApiKeyNotRotatable = "PublicApi.KeyNotRotatable";
    public const string PublicApiSectionScopeDenied = "PublicApi.SectionScopeDenied";
    public const string PublicApiServiceAccountRequiresDedicatedEndpoint = "PublicApi.ServiceAccountRequiresDedicatedEndpoint";
    public const string PublicApiClientKindForbidden = "PublicApi.ClientKindForbidden";
    public const string PublicApiScopeForbidden = "PublicApi.ScopeForbidden";

    public const string PublicApiRecordNotFound = "PublicApi.RecordNotFound";
    public const string PublicApiInvalidFilter = "PublicApi.InvalidFilter";

    public const string PublicApiRateLimited = "PublicApi.RateLimited";

    private static Dictionary<string, string[]> PublicApiParameters() => new()
    {
        [PublicApiInvalidAccount] = [],
        [PublicApiInvalidCustomer] = [],
        [PublicApiInvalidRate] = [],
        [PublicApiInvalidScopes] = [],
        [PublicApiCustomerScopeForbidden] = [],
        [PublicApiAccountNotFound] = [],
        [PublicApiInvalidOverlap] = [],
        [PublicApiKeyNotRotatable] = [],
        [PublicApiSectionScopeDenied] = [],
        [PublicApiServiceAccountRequiresDedicatedEndpoint] = [],
        [PublicApiClientKindForbidden] = [],
        [PublicApiScopeForbidden] = [],
        [PublicApiRecordNotFound] = [],
        [PublicApiInvalidFilter] = [],
        [PublicApiRateLimited] = [],
    };
}
