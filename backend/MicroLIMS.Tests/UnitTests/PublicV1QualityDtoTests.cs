using MicroLIMS.Application.DTOs.PublicV1;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class PublicV1QualityDtoTests
{
    [Theory]
    [InlineData(typeof(PublicOosInvestigation), "Conclusion,Number,Phase,Sample,Status,Tests")]
    [InlineData(typeof(PublicQualityRecord), "Classification,DueDate,Laboratory,Number,RaisedAtUtc,Status,Type")]
    [InlineData(typeof(PublicDocument), "Code,EffectiveDateUtc,Revision,Title")]
    public void Public_DTOs_expose_only_approved_properties(Type dto, string expected)
    {
        Assert.Equal(expected.Split(','), dto.GetProperties().Select(p => p.Name).Order(StringComparer.Ordinal));
    }
}
