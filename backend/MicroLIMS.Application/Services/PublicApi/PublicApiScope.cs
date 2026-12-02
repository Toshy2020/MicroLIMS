using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record PublicApiPrincipal(int ClientId, int KeyId, ServiceAccountType AccountType, int? CustomerId);

public sealed class PublicApiScope(IMicroLimsDbContext db)
{
    public async Task<PublicApiGrants> LoadAsync(PublicApiPrincipal principal, CancellationToken ct = default)
    {
        var scopes = await db.ServiceAccountScopes.AsNoTracking()
            .Where(s => s.ClientId == principal.ClientId
                && s.Client.Kind == IntegrationClientKind.ServiceAccount && s.Client.IsActive
                && s.Client.AccountType == principal.AccountType && s.Client.CustomerId == principal.CustomerId
                && (s.SectionId == null || db.DocumentSections.Any(d => d.Id == s.SectionId && d.IsActive)))
            .Select(s => new ServiceAccountScopeDto(s.Resource, s.SectionId))
            .ToListAsync(ct);
        return new PublicApiGrants(scopes.Where(s => principal.AccountType switch
        {
            ServiceAccountType.Internal => principal.CustomerId is null,
            ServiceAccountType.Customer => principal.CustomerId is > 0 && AllowsCustomerResource(s.Resource),
            _ => false
        }).ToList());
    }

    public static bool AllowsCustomerResource(PublicApiResource resource) =>
        resource is PublicApiResource.Samples or PublicApiResource.Results or PublicApiResource.Certificates
            or PublicApiResource.Items or PublicApiResource.DocumentFiles;
}

public sealed class PublicApiGrants(IReadOnlyList<ServiceAccountScopeDto> scopes)
{
    public bool HasResource(PublicApiResource resource) => scopes.Any(s => s.Resource == resource);

    // Null allows every section. An empty array grants none.
    public IReadOnlyList<int>? GetAllowedSectionIds(PublicApiResource resource)
    {
        var matching = scopes.Where(s => s.Resource == resource).ToList();
        return matching.Any(s => s.SectionId is null)
            ? null
            : matching.Select(s => s.SectionId.GetValueOrDefault()).ToArray();
    }
}
