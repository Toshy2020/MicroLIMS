using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Persistence.DbContext;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

public sealed class IdentificationQueryTranslationTests
{
    [Fact]
    public void Open_requirements_translate_to_postgres_before_execution()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only").Options);
        var sql = new IdentificationRequirementService(db).Query([7], 101)
            .OrderBy(r => r.Source).Take(10).ToQueryString();
        Assert.Contains("UNION ALL", sql);
        Assert.Contains("LIMIT", sql);
    }
}
