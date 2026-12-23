using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// Pure calculation characterization & behavior tests for DashboardService.GetAnalystMetricsAsync
// (CALC-083: on-time incubation reading rate with 4-hour tolerance, rounded to 1 decimal place).
public class DashboardAnalystMetricsTests
{
    private static readonly DateTimeOffset FixedNow = new(2026, 6, 15, 12, 0, 0, TimeSpan.Zero);

    private static MicroLimsDbContext CreateDb(string dbName, TimeProvider clock) =>
        new(new DbContextOptionsBuilder<MicroLimsDbContext>().UseInMemoryDatabase(dbName).Options, clock);

    private sealed record SeededIds(int AnalystId, int MicroSectionId);

    private static async Task<SeededIds> SeedAsync(
        string dbName,
        TimeProvider clock,
        IEnumerable<(DateTime? ExpectedAt, DateTime? CompletedAt)> incubations)
    {
        await using var db = CreateDb(dbName, clock);

        var dept = new DocumentDepartment
        {
            Name = TestData.Unique("QC Dept "),
            Code = TestData.Unique("QC"),
            IsActive = true
        };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var section = new DocumentSection
        {
            Name = TestData.Unique("Micro "),
            Code = TestData.Unique("MIC"),
            DepartmentId = dept.Id,
            IsActive = true
        };
        var role = new Role { Name = TestData.Unique("Analyst "), Type = RoleType.Analyst, IsActive = true };
        var cause = new CauseOfTesting { Name = TestData.Unique("Routine ") };
        db.DocumentSections.Add(section);
        db.Roles.Add(role);
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();

        var analyst = new User
        {
            Username = TestData.Unique("analyst"),
            FullName = TestData.Unique("Analyst "),
            RoleId = role.Id,
            Role = role,
            IsActive = true
        };
        db.Users.Add(analyst);
        await db.SaveChangesAsync();

        var sample = new Sample
        {
            ReferenceNumber = TestData.Unique("FP-"),
            ControlNumber = TestData.Unique("CTL-"),
            Category = SampleCategory.FinishedProduct,
            Status = SampleStatus.InTesting,
            CauseOfTestingId = cause.Id,
            CauseOfTesting = cause,
            ReceivedAt = FixedNow.UtcDateTime.AddDays(-2)
        };
        var order = new TestOrder
        {
            TestCode = TestData.Unique("TST"),
            SectionId = section.Id,
            Status = ApprovalStatus.InProgress,
            AssignedAnalystId = analyst.Id
        };
        foreach (var (expectedAt, completedAt) in incubations)
        {
            order.Incubations.Add(new Incubation
            {
                StepName = TestData.Unique("Stage "),
                StartedByUserId = analyst.Id,
                StartedAt = FixedNow.UtcDateTime.AddDays(-2),
                ExpectedReadingAt = expectedAt,
                CompletedAt = completedAt
            });
        }
        sample.TestOrders.Add(order);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        return new SeededIds(analyst.Id, section.Id);
    }

    [Fact]
    [Trait("Requirement", "CALC-083")]
    public async Task OnTimeReadingRate_AllOnTimeIncludingExactFourHourBoundary_Is100()
    {
        var dbName = Guid.NewGuid().ToString();
        var clock = new FixedTimeProvider(FixedNow);
        var expected = FixedNow.UtcDateTime.AddHours(-10);
        var seeded = await SeedAsync(dbName, clock,
        [
            (expected, expected.AddHours(-1)),
            (expected, expected.AddHours(4))
        ]);

        await using var actDb = CreateDb(dbName, clock);
        var service = new DashboardService(actDb, TestServiceFactory.Kpi(actDb), clock);

        var metrics = await service.GetAnalystMetricsAsync(seeded.AnalystId);

        Assert.Equal(100.0, metrics.OnTimeReadingRate);
    }

    [Fact]
    [Trait("Requirement", "CALC-083")]
    public async Task OnTimeReadingRate_OneLateOutOfThree_RoundsToOneDecimal()
    {
        var dbName = Guid.NewGuid().ToString();
        var clock = new FixedTimeProvider(FixedNow);
        var expected = FixedNow.UtcDateTime.AddHours(-10);
        var seeded = await SeedAsync(dbName, clock,
        [
            (expected, expected),
            (expected, expected.AddHours(2)),
            (expected, expected.AddHours(4).AddSeconds(1))
        ]);

        await using var actDb = CreateDb(dbName, clock);
        var service = new DashboardService(actDb, TestServiceFactory.Kpi(actDb), clock);

        var metrics = await service.GetAnalystMetricsAsync(seeded.AnalystId);

        Assert.Equal(66.7, metrics.OnTimeReadingRate);
    }

    [Fact]
    [Trait("Requirement", "CALC-083")]
    public async Task OnTimeReadingRate_AllLate_IsRealZero()
    {
        var dbName = Guid.NewGuid().ToString();
        var clock = new FixedTimeProvider(FixedNow);
        var expected = FixedNow.UtcDateTime.AddHours(-10);
        var seeded = await SeedAsync(dbName, clock,
        [
            (expected, expected.AddHours(5))
        ]);

        await using var actDb = CreateDb(dbName, clock);
        var service = new DashboardService(actDb, TestServiceFactory.Kpi(actDb), clock);

        var metrics = await service.GetAnalystMetricsAsync(seeded.AnalystId);

        Assert.Equal(0.0, metrics.OnTimeReadingRate);
    }

    [Fact]
    [Trait("Requirement", "CALC-083")]
    public async Task OnTimeReadingRate_NoCompletedIncubations_IsNull()
    {
        var dbName = Guid.NewGuid().ToString();
        var clock = new FixedTimeProvider(FixedNow);
        var expected = FixedNow.UtcDateTime.AddHours(-2);
        var seeded = await SeedAsync(dbName, clock,
        [
            (expected, null),
            (null, FixedNow.UtcDateTime.AddHours(-1))
        ]);

        await using var actDb = CreateDb(dbName, clock);
        var service = new DashboardService(actDb, TestServiceFactory.Kpi(actDb), clock);

        var metrics = await service.GetAnalystMetricsAsync(seeded.AnalystId);

        Assert.Null(metrics.OnTimeReadingRate);
    }

    [Fact]
    [Trait("Requirement", "CALC-083")]
    public async Task OnTimeReadingRate_NoIncubationsAtAll_IsNull()
    {
        var dbName = Guid.NewGuid().ToString();
        var clock = new FixedTimeProvider(FixedNow);
        var seeded = await SeedAsync(dbName, clock, []);

        await using var actDb = CreateDb(dbName, clock);
        var service = new DashboardService(actDb, TestServiceFactory.Kpi(actDb), clock);

        var metrics = await service.GetAnalystMetricsAsync(seeded.AnalystId);

        Assert.Null(metrics.OnTimeReadingRate);
    }
}
