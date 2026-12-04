using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class RetentionQueryTranslationTests
{
    [Fact]
    [Trait("Requirement", "FS-RET-003")]
    public void Register_translates_scope_search_sort_and_paging_to_sql()
    {
        using var db = CreateTranslationContext();
        var filtered = RetainedSampleService.FilterRegister(db, [42, 51], RetainedSampleStatus.InStorage, 17, "batch");
        var sql = RetainedSampleService.ProjectRegisterPage(filtered, 2, 10).ToQueryString();

        Assert.Contains("\"SectionId\" = ANY", sql);
        Assert.Contains("\"LocationId\" =", sql);
        Assert.Contains("lower(", sql);
        Assert.Matches("ORDER BY \\w+\\.\"CreatedAtUtc\" DESC, \\w+\\.\"Id\" DESC", sql);
        Assert.Contains("LIMIT", sql);
        Assert.Contains("OFFSET", sql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-004")]
    public void Out_too_long_translates_scope_cutoff_and_sort_to_sql()
    {
        using var db = CreateTranslationContext();
        var cutoffUtc = new DateTime(2026, 12, 4, 8, 0, 0, DateTimeKind.Utc);
        var sql = CustodyService.QueryOutTooLong(db, [], cutoffUtc).ToQueryString();

        Assert.Contains("\"SectionId\" = ANY", sql);
        Assert.Contains("\"LastCheckedOutAtUtc\" <=", sql);
        Assert.Matches("ORDER BY \\w+\\.\"LastCheckedOutAtUtc\"", sql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-002")]
    public void Storage_locations_translate_scope_sort_and_occupancy_projection_to_sql()
    {
        using var db = CreateTranslationContext();
        var service = new StorageLocationService(db, new UserSectionScopeService(db));
        var sql = service.QueryLocations([42, 51], sectionId: 42, includeInactive: false).ToQueryString();

        Assert.Contains("\"SectionId\" = ANY", sql);
        Assert.Contains("count(*)", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Matches("ORDER BY \\w+\\.\"Level\", \\w+\\.\"Code\"", sql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-005")]
    public void Retention_rules_translate_scope_filter_and_sort_to_sql()
    {
        using var db = CreateTranslationContext();
        var sql = RetentionRuleService.QueryRules(db, [42, 51], 42).ToQueryString();

        Assert.Contains("\"SectionId\" = ANY", sql);
        Assert.Contains("\"SectionId\" =", sql);
        Assert.Matches("ORDER BY \\w+\\.\"SectionId\", \\w+\\.\"Category\", \\w+\\.\"ItemId\", \\w+\\.\"Id\"", sql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-006")]
    public void Disposal_due_and_requests_translate_scope_filter_sort_and_paging_to_sql()
    {
        using var db = CreateTranslationContext();
        var dueSql = DisposalService.QueryDue(db, [42, 51], new DateOnly(2026, 12, 4)).ToQueryString();
        var reqSql = DisposalService.QueryRequests(db, [42, 51]).Skip(0).Take(50).ToQueryString();

        Assert.Contains("\"RetentionEndDate\" IS NOT NULL", dueSql);
        Assert.Contains("\"RetentionEndDate\" <=", dueSql);
        Assert.Contains("\"SectionId\" = ANY", dueSql);
        Assert.Matches("ORDER BY \\w+\\.\"RetentionEndDate\", \\w+\\.\"Id\"", dueSql);

        Assert.Contains("\"SectionId\" = ANY", reqSql);
        Assert.Matches("ORDER BY \\w+\\.\"Id\" DESC", reqSql);
        Assert.Contains("LIMIT", reqSql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-001")]
    public void By_sample_translates_scope_and_sample_filter_to_sql()
    {
        using var db = CreateTranslationContext();
        var sql = RetainedSampleService.QueryBySample(db, [42, 51], 99).ToQueryString();

        Assert.Contains("\"SectionId\" = ANY", sql);
        Assert.Contains("\"SampleId\" =", sql);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-001")]
    public void Writable_sections_query_translates_active_and_id_filter_to_sql()
    {
        using var db = CreateTranslationContext();
        var sql = RetainedSampleService.QuerySectionsByIds(db, [42, 51]).ToQueryString();

        Assert.Contains("\"IsActive\"", sql);
        Assert.Contains("\"Id\" = ANY", sql);
        Assert.Matches("ORDER BY \\w+\\.\"Name\", \\w+\\.\"Id\"", sql);
    }

    // ToQueryString compiles with the Npgsql provider without opening a database connection.
    private static MicroLimsDbContext CreateTranslationContext() =>
        new(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only").Options);
}
