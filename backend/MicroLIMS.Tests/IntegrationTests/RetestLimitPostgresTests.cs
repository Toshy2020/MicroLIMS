using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using System.Text.Json;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// A retest of a chemistry location result is judged against the limit kept with the FIRST result,
// not against the configuration as it stands when the retest is recorded (LocationLimits).
[Collection("PostgresDatabaseCollection")]
public class RetestLimitPostgresTests
{
    private readonly PostgresTestFixture _fixture;

    public RetestLimitPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed record Lab(string Tag, int UserId, int SectionId, string TestCode, int CauseId);

    private sealed record First(Lab Lab, int SampleId, int OrderId, int LocationId, int ConfigId, bool Water);

    private async Task<Lab> ArrangeLabAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        await using var db = _fixture.CreateDbContext();
        var dept = await db.DocumentDepartments.SingleAsync(d => d.Code == "QC");
        var section = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == PhyschemAreas.SectionCode);
        if (section is null)
        {
            section = new DocumentSection { Name = $"Physicochemical Laboratory {tag}", Code = PhyschemAreas.SectionCode, DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(section);
            await db.SaveChangesAsync();
        }
        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.SectionHead);
        var user = new User { FullName = $"Head {tag}", Username = $"head_{tag}", PasswordHash = "hashed_dummy", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        var cause = new CauseOfTesting { Name = $"Retest check {tag}" };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = dept.Id, SectionId = section.Id });
        var test = new TestDefinition
        {
            Code = $"CH-{tag}", DisplayName = $"Chemistry {tag}", SectionId = section.Id, WorkflowType = WorkflowType.Qualitative,
            EquationType = EquationType.Qualitative, PhyschemArea = PhyschemArea.Both, CleaningGroup = CleaningGroup.UvScan
        };
        db.TestDefinitions.Add(test);
        await db.SaveChangesAsync();
        return new Lab(tag, user.Id, section.Id, test.Code, cause.Id);
    }

    // A received, prepared sample with one location and nothing recorded yet.
    private async Task<First> ArrangeFirstAsync(LimitType limitType, decimal? upper, string? expected, bool water = false)
    {
        var lab = await ArrangeLabAsync();
        await using var db = _fixture.CreateDbContext();
        int configId;
        var location = new SampleLocation { LocationType = LocationType.MachinePart };
        var sample = new Sample
        {
            ReferenceNumber = $"RL-{lab.Tag}", Category = water ? SampleCategory.Water : SampleCategory.AfterCleaning,
            LabSectionId = lab.SectionId, CauseOfTestingId = lab.CauseId, SampledBy = "Tester", ReceivedByUserId = lab.UserId,
            Status = SampleStatus.Received, PreparationStatus = SamplePreparationStatus.Ready,
            ControlNumber = $"C-{lab.Tag}", CleaningTechniques = water ? null : "UV"
        };
        if (water)
        {
            var department = new WaterDepartment { Name = $"Water {lab.Tag}" };
            var point = new WaterSamplingPoint { Code = $"W-{lab.Tag}", Location = "Loop", WaterDepartment = department };
            var config = new SamplingConfiguration
            {
                WaterSamplingPoint = point, TestCode = lab.TestCode, LimitType = limitType,
                UpperLimit = upper, ExpectedResultText = expected, Unit = "µS/cm"
            };
            db.SamplingConfigurations.Add(config);
            await db.SaveChangesAsync();
            configId = config.Id;
            sample.WaterDepartmentId = department.Id;
            location.LocationType = LocationType.WaterSamplingPoint;
            location.WaterSamplingPointId = point.Id;
            location.SamplingConfigurationId = config.Id;
        }
        else
        {
            var machine = new Machine { Name = $"Mixer {lab.Tag}", IsActive = true };
            var part = new MachinePart { Machine = machine, Name = $"Bowl {lab.Tag}" };
            var config = new MachinePartConfiguration
            {
                MachinePart = part, TestType = "Rinse", TestCode = lab.TestCode, LimitType = limitType,
                UpperLimit = upper, ExpectedResultText = expected, Unit = "ppm"
            };
            db.MachinePartConfigurations.Add(config);
            await db.SaveChangesAsync();
            configId = config.Id;
            sample.MachineId = machine.Id;
            location.MachinePartConfigurationId = config.Id;
        }
        var order = new TestOrder
        {
            TestCode = lab.TestCode, SectionId = lab.SectionId, Status = ApprovalStatus.Pending,
            CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = lab.UserId
        };
        sample.TestOrders.Add(order);
        location.TestOrder = order;
        sample.Locations.Add(location);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        return new First(lab, sample.Id, order.Id, location.Id, configId, water);
    }

    private async Task RecordAsync(Lab lab, int orderId, int locationId, decimal? value = null, string? text = null)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = lab.UserId;
        await TestServiceFactory.TestWorkflow(db).RecordLocationResultsAsync(orderId, [new(locationId, value, text)], lab.UserId);
    }

    // The retest of one order, through the same factory the OOS plan uses.
    private async Task<(int OrderId, int LocationId)> RetestAsync(Lab lab, int sampleId, int orderId)
    {
        int newSampleId;
        await using (var db = _fixture.CreateDbContext())
        {
            db.CurrentUserId = lab.UserId;
            await using var transaction = await db.Database.BeginTransactionAsync();
            var sample = await db.Samples.Include(s => s.TestOrders).SingleAsync(s => s.Id == sampleId);
            var factory = new RetestSampleFactory(db, new ReferenceNumberGenerator(db), TimeProvider.System);
            var retest = await factory.AddRetestSampleAsync(sample, [sample.TestOrders.Single(o => o.Id == orderId)],
                _ => lab.UserId, $"OOS-{lab.Tag}-{orderId}", lab.CauseId, lab.UserId);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            newSampleId = retest.Id;
        }
        await using var read = _fixture.CreateDbContext();
        var location = await read.SampleLocations.AsNoTracking().SingleAsync(l => l.SampleId == newSampleId);
        return (location.TestOrderId, location.Id);
    }

    private async Task ChangeLimitAsync(First first, LimitType limitType, decimal? upper, string? expected)
    {
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = first.Lab.UserId;
        if (first.Water)
        {
            var config = await db.SamplingConfigurations.SingleAsync(c => c.Id == first.ConfigId);
            (config.LimitType, config.UpperLimit, config.ExpectedResultText) = (limitType, upper, expected);
        }
        else
        {
            var config = await db.MachinePartConfigurations.SingleAsync(c => c.Id == first.ConfigId);
            (config.LimitType, config.UpperLimit, config.ExpectedResultText) = (limitType, upper, expected);
        }
        await db.SaveChangesAsync();
    }

    private async Task<SampleLocation> StoredAsync(int locationId)
    {
        await using var db = _fixture.CreateDbContext();
        return await db.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == locationId);
    }

    private async Task<JsonElement> WindowRowAsync(int orderId)
    {
        await using var db = _fixture.CreateDbContext();
        var view = await new CurrentStepViewService(db, TestServiceFactory.TestWorkflow(db)).GetAsync(orderId);
        return JsonSerializer.SerializeToElement(view).GetProperty("locations")[0];
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public async Task AWidenedLimit_DoesNotPassTheRetest_NorTheRetestOfTheRetest()
    {
        var first = await ArrangeFirstAsync(LimitType.NotMoreThan, 5m, null);
        await RecordAsync(first.Lab, first.OrderId, first.LocationId, 7m);
        var original = await StoredAsync(first.LocationId);
        Assert.Equal(ResultStatus.OutOfSpecification, original.Status);
        Assert.Equal((LimitType.NotMoreThan, 5m, "ppm"), (original.JudgedLimitType!.Value, original.JudgedUpperLimit!.Value, original.JudgedUnit));
        Assert.True(original.JudgedLowerInclusive);
        Assert.True(original.JudgedUpperInclusive);

        var retest = await RetestAsync(first.Lab, first.SampleId, first.OrderId);
        await ChangeLimitAsync(first, LimitType.NotMoreThan, 10m, null);

        var shown = await WindowRowAsync(retest.OrderId);
        Assert.Equal(5m, shown.GetProperty("upperLimit").GetDecimal());
        Assert.Equal(original.SpecLimit, shown.GetProperty("specLimit").GetString());
        Assert.True(shown.GetProperty("limitOfFirstResult").GetBoolean());

        await RecordAsync(first.Lab, retest.OrderId, retest.LocationId, 7m);
        var second = await StoredAsync(retest.LocationId);
        Assert.Equal(first.LocationId, second.OriginLocationId);
        Assert.Equal(ResultStatus.OutOfSpecification, second.Status);
        Assert.Equal(original.SpecLimit, second.SpecLimit);
        Assert.Equal(5m, second.JudgedUpperLimit);

        await using (var db = _fixture.CreateDbContext())
        {
            var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(SampleLocation) && a.EntityId == retest.LocationId.ToString()
                && a.Action == "Update" && a.NewValue!.Contains("\"JudgedUpperLimit\":5"));
            Assert.Equal(first.Lab.UserId, audit.UserId);
        }

        // The retest of the retest goes back to the first result, not to the configuration.
        await using (var db = _fixture.CreateDbContext())
        {
            var sampleId = (await db.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == retest.LocationId)).SampleId;
            var third = await RetestAsync(first.Lab, sampleId, retest.OrderId);
            await ChangeLimitAsync(first, LimitType.NotMoreThan, 20m, null);
            await RecordAsync(first.Lab, third.OrderId, third.LocationId, 8m);
            var stored = await StoredAsync(third.LocationId);
            Assert.Equal(ResultStatus.OutOfSpecification, stored.Status);
            Assert.Equal(5m, stored.JudgedUpperLimit);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public async Task AFirstTest_IsJudgedAgainstTheLimitInForce()
    {
        var first = await ArrangeFirstAsync(LimitType.NotMoreThan, 5m, null);
        await ChangeLimitAsync(first, LimitType.NotMoreThan, 10m, null);

        var shown = await WindowRowAsync(first.OrderId);
        Assert.Equal(10m, shown.GetProperty("upperLimit").GetDecimal());
        Assert.False(shown.GetProperty("limitOfFirstResult").GetBoolean());

        await RecordAsync(first.Lab, first.OrderId, first.LocationId, 7m);
        var stored = await StoredAsync(first.LocationId);
        Assert.Equal(ResultStatus.WithinLimits, stored.Status);
        Assert.Equal(10m, stored.JudgedUpperLimit);
        Assert.Null(stored.OriginLocationId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public async Task AUvScanMovedToAnOtherTest_KeepsNoPeaksOnItsRetest()
    {
        var first = await ArrangeFirstAsync(LimitType.Qualitative, null, "No peaks");
        await RecordAsync(first.Lab, first.OrderId, first.LocationId, text: "Peaks detected");
        var retest = await RetestAsync(first.Lab, first.SampleId, first.OrderId);
        await using (var db = _fixture.CreateDbContext())
        {
            (await db.TestDefinitions.SingleAsync(t => t.Code == first.Lab.TestCode)).CleaningGroup = CleaningGroup.OtherTest;
            await db.SaveChangesAsync();
        }
        await ChangeLimitAsync(first, LimitType.NotMoreThan, 7m, null);

        var shown = await WindowRowAsync(retest.OrderId);
        Assert.Equal("Qualitative", shown.GetProperty("limitType").GetString());
        Assert.Equal("No peaks", shown.GetProperty("expectedResultText").GetString());

        await RecordAsync(first.Lab, retest.OrderId, retest.LocationId, text: "Peaks detected");
        var stored = await StoredAsync(retest.LocationId);
        Assert.Equal(ResultStatus.OutOfSpecification, stored.Status);
        Assert.Equal("No peaks", stored.SpecLimit);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-WAT-009")]
    public async Task WaterRetest_IsJudgedAgainstTheFirstLimit()
    {
        var first = await ArrangeFirstAsync(LimitType.NotMoreThan, 1.3m, null, water: true);
        await RecordAsync(first.Lab, first.OrderId, first.LocationId, 1.5m);
        var retest = await RetestAsync(first.Lab, first.SampleId, first.OrderId);
        await ChangeLimitAsync(first, LimitType.NotMoreThan, 2m, null);

        await RecordAsync(first.Lab, retest.OrderId, retest.LocationId, 1.5m);
        var stored = await StoredAsync(retest.LocationId);
        Assert.Equal(ResultStatus.OutOfSpecification, stored.Status);
        Assert.Equal(1.3m, stored.JudgedUpperLimit);
        Assert.Equal("µS/cm", stored.Unit);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public Task AnOriginalWithoutAResult_LeavesTheLimitInForce() => AssertTheLimitInForceCountsAsync(recordedBefore: false);

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public Task AResultRecordedBeforeLimitsWereKept_LeavesTheLimitInForce() => AssertTheLimitInForceCountsAsync(recordedBefore: true);

    private async Task AssertTheLimitInForceCountsAsync(bool recordedBefore)
    {
        var first = await ArrangeFirstAsync(LimitType.NotMoreThan, 5m, null);
        if (recordedBefore)
        {
            await RecordAsync(first.Lab, first.OrderId, first.LocationId, 7m);
            await using var db = _fixture.CreateDbContext();
            var location = await db.SampleLocations.SingleAsync(l => l.Id == first.LocationId);
            (location.JudgedLimitType, location.JudgedUpperLimit) = (null, null);
            await db.SaveChangesAsync();
        }
        var retest = await RetestAsync(first.Lab, first.SampleId, first.OrderId);
        await ChangeLimitAsync(first, LimitType.NotMoreThan, 10m, null);

        Assert.False((await WindowRowAsync(retest.OrderId)).GetProperty("limitOfFirstResult").GetBoolean());
        await RecordAsync(first.Lab, retest.OrderId, retest.LocationId, 7m);
        Assert.Equal(ResultStatus.WithinLimits, (await StoredAsync(retest.LocationId)).Status);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ACL-008")]
    public async Task Migration_AddsTheKeptLimit_AndCanBeTakenBack()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using var db = ScratchPostgresDatabase.NewContext(cs);
            var migrator = db.GetService<IMigrator>();
            await migrator.MigrateAsync();
            await migrator.MigrateAsync("20261230103752_AddTestCleaningGroup");
            await migrator.MigrateAsync();
            Assert.Empty(await db.SampleLocations.AsNoTracking().Where(l => l.OriginLocationId != null).ToListAsync());
        });
    }
}
