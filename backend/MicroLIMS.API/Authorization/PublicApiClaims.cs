using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.API.Authorization;

public static class PublicApiClaims
{
    public static bool TryGetPublicApiPrincipal(this ClaimsPrincipal user, [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out PublicApiPrincipal? principal)
    {
        var identity = user.Identities.FirstOrDefault(i => i.IsAuthenticated && i.AuthenticationType == ClientKeyDefaults.Scheme);
        if (identity?.FindFirst(ClientKeyDefaults.ClientKindClaim)?.Value == nameof(IntegrationClientKind.ServiceAccount)
            && Parse(identity, ClientKeyDefaults.ClientIdClaim) is > 0 and var clientId
            && Parse(identity, ClientKeyDefaults.KeyIdClaim) is > 0 and var keyId
            && identity.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value is { Length: > 0 } clientCode
            && Enum.TryParse<ServiceAccountType>(identity.FindFirst(ClientKeyDefaults.AccountTypeClaim)?.Value, out var type)
            && Enum.IsDefined(type))
        {
            var customerId = Parse(identity, ClientKeyDefaults.CustomerIdClaim);
            if (type == ServiceAccountType.Customer ? customerId is > 0 : customerId is null)
            {
                principal = new PublicApiPrincipal(clientId, keyId, type, customerId, clientCode);
                return true;
            }
        }

        principal = null;
        return false;
    }

    private static int? Parse(ClaimsIdentity identity, string claim) =>
        int.TryParse(identity.FindFirst(claim)?.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var result)
            ? result : null;
}
