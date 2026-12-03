using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class PublicApiScopeTests
{
    [Theory]
    [InlineData(PublicApiResource.Samples, true)]
    [InlineData(PublicApiResource.Results, true)]
    [InlineData(PublicApiResource.Certificates, true)]
    [InlineData(PublicApiResource.Items, true)]
    [InlineData(PublicApiResource.DocumentFiles, true)]
    [InlineData(PublicApiResource.Documents, false)]
    [InlineData(PublicApiResource.Quality, false)]
    [InlineData(PublicApiResource.Kpis, false)]
    [InlineData((PublicApiResource)0, false)]
    public void Customer_resource_allow_list_is_explicit(PublicApiResource resource, bool allowed) =>
        Assert.Equal(allowed, PublicApiScope.AllowsCustomerResource(resource));

    [Fact]
    public void Section_grants_distinguish_all_specific_and_none()
    {
        var grants = new PublicApiGrants([
            new(PublicApiResource.Samples, 2), new(PublicApiResource.Samples, 4),
            new(PublicApiResource.Results, 3), new(PublicApiResource.Results, null)
        ]);

        Assert.True(grants.HasResource(PublicApiResource.Samples));
        Assert.Equal(new[] { 2, 4 }, grants.GetAllowedSectionIds(PublicApiResource.Samples));
        Assert.Null(grants.GetAllowedSectionIds(PublicApiResource.Results));
        Assert.False(grants.HasResource(PublicApiResource.Quality));
        Assert.Empty(grants.GetAllowedSectionIds(PublicApiResource.Quality)!);
    }
}
