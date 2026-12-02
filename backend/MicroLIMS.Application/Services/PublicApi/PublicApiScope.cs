using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record PublicApiPrincipal(int ClientId, int KeyId, ServiceAccountType AccountType, int? CustomerId);

public sealed class PublicApiScope(IMicroLimsDbContext db)
{
    private IQueryable<ServiceAccountScope> Scopes(PublicApiPrincipal principal) =>
        db.ServiceAccountScopes.AsNoTracking()
            .Where(s => s.ClientId == principal.ClientId
                && s.Client.Kind == IntegrationClientKind.ServiceAccount && s.Client.IsActive
                && s.Client.AccountType == principal.AccountType && s.Client.CustomerId == principal.CustomerId
                && (s.SectionId == null || db.DocumentSections.Any(d => d.Id == s.SectionId && d.IsActive)));

    internal IQueryable<int?> AllowedSections(PublicApiPrincipal principal, PublicApiResource resource) =>
        AllowsResource(principal, resource)
            ? Scopes(principal).Where(s => s.Resource == resource).Select(s => s.SectionId)
            : Scopes(principal).Where(_ => false).Select(s => s.SectionId);

    public IQueryable<Sample> ApplySamples(IQueryable<Sample> samples, PublicApiPrincipal principal) =>
        ApplySamples(samples, principal, PublicApiResource.Samples);

    public IQueryable<Sample> ApplySamples(IQueryable<Sample> samples, PublicApiPrincipal principal,
        PublicApiResource resource)
    {
        var sections = AllowedSections(principal, resource);

        return ApplySampleCustomerPredicate(samples, principal).Where(s => sections.Any(section =>
            section == null || s.LabSectionId == section
            || s.TestOrders.Any(o => o.SectionId == section)
            || s.SectionSignoffs.Any(so => so.SectionId == section)
            || (s.AwaitingTestSelection && s.PendingTargetSectionIds != null
                && ("," + s.PendingTargetSectionIds + ",").Contains("," + section.ToString() + ","))));
    }

    // E3 T3: add the Sample.CustomerId match and final-decision predicate here.
    private static IQueryable<Sample> ApplySampleCustomerPredicate(IQueryable<Sample> samples, PublicApiPrincipal principal) =>
        principal.AccountType == ServiceAccountType.Internal ? samples : samples.Where(_ => false);

    public async Task<PublicApiGrants> LoadAsync(PublicApiPrincipal principal, CancellationToken ct = default)
    {
        var scopes = await Scopes(principal)
            .Select(s => new ServiceAccountScopeDto(s.Resource, s.SectionId))
            .ToListAsync(ct);
        return new PublicApiGrants(scopes.Where(s => AllowsResource(principal, s.Resource)).ToList());
    }

    private static bool AllowsResource(PublicApiPrincipal principal, PublicApiResource resource) => principal.AccountType switch
    {
        ServiceAccountType.Internal => principal.CustomerId is null,
        ServiceAccountType.Customer => principal.CustomerId is > 0 && AllowsCustomerResource(resource),
        _ => false
    };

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
