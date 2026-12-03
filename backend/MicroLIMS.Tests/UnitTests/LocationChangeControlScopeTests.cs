using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class LocationChangeControlScopeTests
{
    [Theory]
    [InlineData(QualityLinkTargetType.WaterSamplingPoint, "WaterSamplingPoints")]
    [InlineData(QualityLinkTargetType.Room, "Rooms")]
    public void Scoped_location_search_and_section_resolution_translate_to_sql(QualityLinkTargetType type, string table)
    {
        // Only compile the SQL. No connection is opened.
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only").Options;
        using var db = new MicroLimsDbContext(options);
        var searchSql = ChangeControlTargetSearch.Readable(db, type, [42])
            .Where(location => location.Id == 17).ToQueryString();
        var sectionSql = LocationChangeControlScope.Sections(db, type)
            .Where(s => s.LocationId == 17).Select(s => s.SectionId).Distinct().ToQueryString();

        Assert.Contains(table, searchSql);
        Assert.Contains("NOT EXISTS", searchSql);
        Assert.Contains("SectionId", sectionSql);
        Assert.Contains("TestDefinitions", sectionSql);
    }
}
