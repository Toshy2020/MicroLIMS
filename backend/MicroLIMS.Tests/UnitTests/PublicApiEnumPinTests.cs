using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class PublicApiEnumPinTests
{
    [Fact]
    public void Stored_enum_values_are_stable()
    {
        Assert.Equal(1, (int)ServiceAccountType.Internal);
        Assert.Equal(2, (int)ServiceAccountType.Customer);
        Assert.Equal(1, (int)PublicApiResource.Samples);
        Assert.Equal(2, (int)PublicApiResource.Results);
        Assert.Equal(3, (int)PublicApiResource.Certificates);
        Assert.Equal(4, (int)PublicApiResource.Items);
        Assert.Equal(5, (int)PublicApiResource.Quality);
        Assert.Equal(6, (int)PublicApiResource.Documents);
        Assert.Equal(7, (int)PublicApiResource.DocumentFiles);
        Assert.Equal(8, (int)PublicApiResource.Kpis);
    }
}
