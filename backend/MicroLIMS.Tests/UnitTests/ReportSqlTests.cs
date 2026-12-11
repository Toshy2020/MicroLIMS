using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportSqlTests
{
    [Fact]
    [Trait("Requirement", "FS-RPT-012")]
    [Trait("Requirement", "FS-RPT-013")]
    public void Postgres_provider_translates_grouping_aggregates_scope_and_history()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var dataset = new ResultsDataset(db);
        var spec = new ReportSpec
        {
            Dataset = "results",
            GroupBy = ["testCode", "unit"],
            IncludeHistory = true,
            Aggregates = Enum.GetValues<ReportFunction>().Select(fn => new ReportAggregate("numericValue", fn)).ToArray(),
            Sort = [new("Avg:numericValue", true)],
            Filters = [new("approvalStatus", ReportOperator.Eq, ["Approved"])]
        };
        var sql = ((IReportDataset)dataset).Compile(new ReportPrincipal(1, [22]), spec, LabClock.Default).Query.ToQueryString();
        Assert.Contains("GROUP BY", sql);
        Assert.Contains("ORDER BY", sql);
        foreach (var aggregate in new[] { "count(", "sum(", "avg(", "min(", "max(" })
            Assert.Contains(aggregate, sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("SectionId", sql);
        Assert.Contains("IsInvalidated", sql);
        Assert.Contains("IsSuperseded", sql);
        Assert.Contains("CASE", sql);
    }
}
