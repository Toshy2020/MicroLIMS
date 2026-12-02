using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Tests.WorkflowTests;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ClosedSampleGuardPostgresTests(PostgresTestFixture fixture)
{
    private const string ResetReason = "Wrong enrichment broth lot was used";
    private const string Password = "Guard-tests-123!";
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 9, 30, 0, TimeSpan.Zero);

    private sealed record Target(int SampleId, int OrderId, int LocationId, int ObservationId, int MaterialId, int ItemId, string TestCode);

    [PostgresFact]
    public Task Reset_refuses_all_closed_statuses() =>
        PostgresCases.RunAsync(
            new[] { SampleStatus.Approved, SampleStatus.Rejected, SampleStatus.Voided, SampleStatus.Cancelled },
            status => RefusesPathogenAsync((service, t, user) => service.ResetSessionAsync(t.SampleId, ResetReason, user), status));

    [PostgresFact]
    public Task Start_shared_tsb_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.StartSharedTsbAsync(t.SampleId, new(0, 0, Now.UtcDateTime), user));

    [PostgresFact]
    public Task Save_primary_observations_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.SavePrimaryObservationsAsync(t.SampleId,
            new([new(t.LocationId, t.TestCode, GrowthObservation.NoGrowth)]), user));

    [PostgresFact]
    public Task Start_shared_confirmatory_setup_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.StartSharedConfirmatorySetupAsync(t.SampleId,
            new(t.OrderId, [t.LocationId], [t.MaterialId], null, 0, Now.UtcDateTime), user));

    [PostgresFact]
    public Task Save_confirmatory_plate_readings_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.SaveBatchConfirmatoryPlateReadingsAsync(t.SampleId,
            new([new(t.ObservationId, 0, t.MaterialId, GrowthObservation.NoGrowth)]), user));

    [PostgresFact]
    public Task Save_result_matrix_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.SaveResultMatrixAsync(t.SampleId,
            new([new(t.LocationId, t.TestCode, "5", "5 CFU", 5, "Quantitative")]), user));

    [PostgresFact]
    public Task Complete_session_refuses_approved_sample() =>
        RefusesPathogenAsync((service, t, user) => service.CompleteSessionAsync(t.SampleId, user));

    [PostgresFact]
    public Task Manual_preparation_refuses_approved_physicochemical_sample() =>
        RefusesPreparationAsync(confirm: false);

    [PostgresFact]
    public Task Configured_preparation_refuses_approved_physicochemical_sample() =>
        RefusesPreparationAsync(confirm: true);

    [PostgresFact]
    public async Task Reset_open_sample_invalidates_result_and_resets_order()
    {
        Target target;
        await using (var arrange = fixture.CreateDbContext())
            target = await SeedAsync(arrange, SampleStatus.InTesting);

        var clock = new FixedTimeProvider(Now);
        await using (var act = fixture.CreateDbContext(clock))
        {
            act.CurrentUserId = fixture.SeededUserId;
            await TestServiceFactory.PathogenSession(act, timeProvider: clock)
                .ResetSessionAsync(target.SampleId, ResetReason, fixture.SeededUserId);
        }

        await using var verify = fixture.CreateDbContext();
        var result = await verify.Results.IgnoreQueryFilters().AsNoTracking().SingleAsync(r => r.TestOrderId == target.OrderId);
        Assert.Equal(Now.UtcDateTime, result.InvalidatedAt);
        Assert.Equal(ResetReason, result.InvalidationReason);
        Assert.Equal(fixture.SeededUserId, result.InvalidatedByUserId);
        Assert.Equal(ApprovalStatus.Pending, await verify.TestOrders.AsNoTracking().Where(o => o.Id == target.OrderId)
            .Select(o => o.Status).SingleAsync());
        Assert.Equal(SampleStatus.Received, await verify.Samples.AsNoTracking().Where(s => s.Id == target.SampleId)
            .Select(s => s.Status).SingleAsync());
        Assert.False(await verify.LocationPathogenObservations.AsNoTracking().AnyAsync(o => o.Id == target.ObservationId));
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(Result) && a.EntityId == result.Id.ToString() && a.Action == "Update");
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Equal(ResetReason, audit.Reason);
    }

    [PostgresFact]
    public async Task Manual_preparation_of_open_sample_records_preparation_and_signature()
    {
        Target target;
        PrepareSampleRequest request;
        var clock = new FixedTimeProvider(Now);
        await using (var arrange = fixture.CreateDbContext())
        {
            target = await SeedAsync(arrange, SampleStatus.Received, preparation: true);
            var tag = Guid.NewGuid().ToString("N")[..8];
            var user = new User
            {
                Username = $"prep-{tag}", FullName = "Preparation Analyst", IsActive = true,
                RoleId = await arrange.Users.Where(u => u.Id == fixture.SeededUserId).Select(u => u.RoleId).SingleAsync(),
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password),
            };
            arrange.Users.Add(user);
            await arrange.SaveChangesAsync();
            TestServiceFactory.AssignUserToMicroSection(arrange, user.Id);
            var product = await PreparationTestData.ProductAsync(arrange, $"Diluent {tag}", $"D-{tag}");
            var lot = await PreparationTestData.MediaLotAsync(arrange, product, $"LOT-{tag}", expiry: Now.UtcDateTime.AddDays(30));
            request = new(target.SampleId, 1, "PourPlate", null, null, "", "", user.Id, Password,
                PreparationTestData.MediaChoice(product), PreparationTestData.ContainedInMedium, DiluentLotId: lot.Id);
        }

        await using (var act = fixture.CreateDbContext(clock))
        {
            act.CurrentUserId = request.UserId;
            await TestServiceFactory.SamplePreparation(act, clock).PrepareAsync(request);
        }

        await using var verify = fixture.CreateDbContext();
        var prep = await verify.SamplePreparations.AsNoTracking().SingleAsync(p => p.SampleId == target.SampleId);
        Assert.Equal(request.UserId, prep.PreparedByUserId);
        Assert.Equal(request.Amount, prep.Amount);
        Assert.Equal(request.DiluentLotId, prep.DiluentMediaId);
        Assert.False(prep.WasConfirmedFromConfig);
        Assert.NotNull(prep.SourceConfigurationId);
        Assert.Equal(SamplePreparationStatus.Ready, await verify.Samples.AsNoTracking().Where(s => s.Id == target.SampleId)
            .Select(s => s.PreparationStatus).SingleAsync());
        var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s =>
            s.EntityType == ReviewEntityTypes.Sample && s.EntityId == target.SampleId);
        Assert.Equal(request.UserId, signature.UserId);
        Assert.Equal(SignatureMeaning.PreparationConfirmed, signature.MeaningOfSignature);
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(SamplePreparation) && a.EntityId == prep.Id.ToString() && a.Action == "Create");
        Assert.Equal(request.UserId, audit.UserId);
    }

    private Task RefusesPathogenAsync(Func<PathogenSessionService, Target, int, Task> invoke, SampleStatus status = SampleStatus.Approved) =>
        AssertRefusedAsync(status, preparation: false, confirm: false, (db, target) =>
            invoke(TestServiceFactory.PathogenSession(db, timeProvider: new FixedTimeProvider(Now)), target, fixture.SeededUserId));

    private Task RefusesPreparationAsync(bool confirm) =>
        AssertRefusedAsync(SampleStatus.Approved, preparation: true, confirm, (db, target) =>
        {
            var service = TestServiceFactory.SamplePreparation(db, new FixedTimeProvider(Now));
            if (confirm)
                return service.ConfirmFromConfigurationAsync(new(target.SampleId, fixture.SeededUserId, Password));

            return service.PrepareAsync(new(target.SampleId, 1, "PourPlate", null, null, "", "",
                fixture.SeededUserId, Password));
        });

    private async Task AssertRefusedAsync(SampleStatus status, bool preparation, bool confirm, Func<MicroLimsDbContext, Target, Task> invoke)
    {
        Target target;
        string before;
        int auditCount;
        await using (var arrange = fixture.CreateDbContext())
        {
            target = await SeedAsync(arrange, status, preparation, confirm);
            before = await SnapshotAsync(arrange, target);
            auditCount = await arrange.AuditLogs.AsNoTracking().CountAsync();
        }

        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = fixture.SeededUserId;
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => invoke(act, target));
            Assert.Equal(MessageCodes.SampleClosedForChanges, error.Code);
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(before, await SnapshotAsync(verify, target));
        Assert.Equal(auditCount, await verify.AuditLogs.AsNoTracking().CountAsync());
    }

    private async Task<Target> SeedAsync(MicroLimsDbContext db, SampleStatus status, bool preparation = false, bool confirm = false)
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        var sectionCode = preparation ? "FP" : "MICRO";
        var section = await db.DocumentSections.SingleAsync(s => s.Code == sectionCode);
        var cause = await db.CausesOfTesting.FirstOrDefaultAsync() ?? new CauseOfTesting { Name = "Routine testing" };
        var sample = new Sample
        {
            ReferenceNumber = $"SMP-GUARD-{tag}", Category = SampleCategory.FinishedProduct, CauseOfTesting = cause,
            ReceivedByUserId = fixture.SeededUserId, ReceivedAt = Now.UtcDateTime.AddDays(-2), Status = status,
            PreparationStatus = SamplePreparationStatus.NeedsPreparation,
            Item = new Item { Code = $"I-{tag}", Name = $"Guard test item {tag}", Category = SampleCategory.FinishedProduct },
        };
        var order = new TestOrder
        {
            Sample = sample, SectionId = section.Id, TestCode = $"T-{tag}", CurrentStep = WorkflowStep.Running,
            Status = preparation && status == SampleStatus.Approved ? ApprovalStatus.Approved : ApprovalStatus.InProgress,
        };
        db.TestOrders.Add(order);
        db.Results.Add(new Result
        {
            TestOrder = order, RawValue = "7", Type = ResultType.GrowthNoGrowth,
            EnteredAt = Now.UtcDateTime.AddHours(-1), EnteredByUserId = fixture.SeededUserId,
        });

        LocationPathogenObservation? observation = null;
        Material? material = null;
        if (!preparation)
        {
            observation = new LocationPathogenObservation
            {
                SampleLocation = new SampleLocation { Sample = sample, TestOrder = order, LocationType = LocationType.Room, CFUResult = 7 },
                TestOrder = order, GrowthObservation = GrowthObservation.GrowthConforming,
                ObservedAt = Now.UtcDateTime.AddHours(-1), ObservedByUserId = fixture.SeededUserId,
            };
            material = new Material { SectionId = section.Id, MaterialName = "Confirmatory plate", BatchNumber = tag };
            db.ConfirmatoryPlateObservations.Add(
                PathogenConfirmatoryReadingScopePostgresTests.ExistingPlate(observation, material, fixture.SeededUserId));
        }

        await db.SaveChangesAsync();
        if (confirm)
        {
            db.ItemPreparationConfigurations.Add(new ItemPreparationConfiguration
            {
                ItemId = sample.ItemId!.Value, Amount = 1, Technique = "PourPlate", Diluent = "Configured diluent",
                Neutralizer = "Configured neutralizer", CreatedByUserId = fixture.SeededUserId,
            });
            await db.SaveChangesAsync();
        }

        return new(sample.Id, order.Id, observation?.SampleLocationId ?? 0, observation?.Id ?? 0,
            material?.Id ?? 0, sample.ItemId!.Value, order.TestCode);
    }

    private static async Task<string> SnapshotAsync(MicroLimsDbContext db, Target t) =>
        JsonSerializer.Serialize(new
        {
            Samples = await db.Samples.AsNoTracking().Where(s => s.Id == t.SampleId).ToListAsync(),
            Locations = await db.SampleLocations.AsNoTracking().Where(l => l.SampleId == t.SampleId).OrderBy(l => l.Id).ToListAsync(),
            Orders = await db.TestOrders.AsNoTracking().Where(o => o.SampleId == t.SampleId).OrderBy(o => o.Id).ToListAsync(),
            Observations = await db.LocationPathogenObservations.AsNoTracking().Where(o => o.TestOrderId == t.OrderId).OrderBy(o => o.Id).ToListAsync(),
            Plates = await db.ConfirmatoryPlateObservations.AsNoTracking().Where(p =>
                p.SampleLocationId == t.LocationId || p.WorkflowStepResult!.TestOrderId == t.OrderId).OrderBy(p => p.Id).ToListAsync(),
            Incubations = await db.Incubations.AsNoTracking().Where(i => i.TestOrderId == t.OrderId).OrderBy(i => i.Id).ToListAsync(),
            Steps = await db.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == t.OrderId).OrderBy(r => r.Id).ToListAsync(),
            PathogenObservations = await db.PathogenObservations.AsNoTracking().Where(o => o.TestOrderId == t.OrderId).OrderBy(o => o.Id).ToListAsync(),
            CountReadings = await db.CountTestReadings.AsNoTracking().Where(r => r.TestOrderId == t.OrderId).OrderBy(r => r.Id).ToListAsync(),
            Histories = await db.WorkflowHistories.AsNoTracking().Where(h => h.TestOrderId == t.OrderId).OrderBy(h => h.Id).ToListAsync(),
            Results = await db.Results.IgnoreQueryFilters().AsNoTracking().Where(r => r.TestOrderId == t.OrderId).OrderBy(r => r.Id).ToListAsync(),
            Preparations = await db.SamplePreparations.AsNoTracking().Where(p => p.SampleId == t.SampleId).OrderBy(p => p.Id).ToListAsync(),
            Configurations = await db.ItemPreparationConfigurations.AsNoTracking().Where(c => c.ItemId == t.ItemId).OrderBy(c => c.Id).ToListAsync(),
            Signatures = await db.ElectronicSignatures.AsNoTracking().Where(s => s.EntityType == ReviewEntityTypes.Sample && s.EntityId == t.SampleId)
                .OrderBy(s => s.Id).ToListAsync(),
        });
}
