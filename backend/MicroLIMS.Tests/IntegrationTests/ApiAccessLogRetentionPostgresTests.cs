using MicroLIMS.API.BackgroundServices;
using MicroLIMS.API.Extensions;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.SystemSettings;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ApiAccessLogRetentionPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

    [PostgresFact]
    public async Task Update_and_truncate_are_refused_but_retention_deletes_expired_rows()
    {
        long oldId;
        long boundaryId;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var account = new IntegrationClient
            {
                Kind = IntegrationClientKind.ServiceAccount, AccountType = ServiceAccountType.Internal,
                Name = "Retention test", Code = $"RET_{Guid.NewGuid():N}", CreatedAtUtc = Now.UtcDateTime,
                CreatedByUserId = fixture.SeededUserId
            };
            var key = new IntegrationClientKey
            {
                Client = account, KeyHash = Guid.NewGuid().ToString("N"), KeyPrefix = "test",
                CreatedByUserId = fixture.SeededUserId, CreatedAtUtc = Now.UtcDateTime
            };
            arrangeDb.IntegrationClientKeys.Add(key);
            await arrangeDb.SaveChangesAsync();
            var boundary = new ApiAccessLogEntry
            {
                ClientId = account.Id, KeyId = key.Id, KeyPrefix = key.KeyPrefix, Method = "GET",
                Path = "/api/public/v1/items", StatusCode = 200, OccurredAtUtc = Now.AddDays(-730).UtcDateTime
            };
            var old = new ApiAccessLogEntry
            {
                ClientId = account.Id, KeyId = key.Id, KeyPrefix = key.KeyPrefix, Method = "GET",
                Path = "/api/public/v1/items", StatusCode = 200, OccurredAtUtc = boundary.OccurredAtUtc.AddSeconds(-1)
            };
            arrangeDb.ApiAccessLogEntries.AddRange(old, boundary);
            await arrangeDb.SaveChangesAsync();
            oldId = old.Id;
            boundaryId = boundary.Id;
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            await using var tx = await actDb.Database.BeginTransactionAsync();
            var error = await Assert.ThrowsAsync<PostgresException>(() => actDb.Database.ExecuteSqlInterpolatedAsync(
                $"""UPDATE "ApiAccessLogEntries" SET "StatusCode" = 404 WHERE "Id" = {oldId}"""));
            Assert.Equal(PostgresErrorCodes.RaiseException, error.SqlState);
            Assert.Contains("append-only", error.MessageText);
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            // Roll back even if the guard was accidentally removed.
            await using var tx = await actDb.Database.BeginTransactionAsync();
            var error = await Assert.ThrowsAsync<PostgresException>(() => actDb.Database.ExecuteSqlRawAsync(
                """TRUNCATE TABLE "ApiAccessLogEntries" """));
            Assert.Equal(PostgresErrorCodes.RaiseException, error.SqlState);
            Assert.Contains("append-only", error.MessageText);
        }

        await using (var checkDb = fixture.CreateDbContext())
            Assert.Equal(200, (await checkDb.ApiAccessLogEntries.AsNoTracking().SingleAsync(e => e.Id == oldId)).StatusCode);

        var configuration = new ConfigurationBuilder().Build();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddMicroLimsDbContext(options => options.UseNpgsql(fixture.TestConnectionString));
        services.AddApplicationServices(configuration);
        services.Replace(ServiceDescriptor.Singleton<TimeProvider>(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Now)));
        // Resolve the production worker and run one scheduled pass through the real recorder.
        await using var provider = services.BuildServiceProvider();
        var worker = provider.GetRequiredService<ApiAccessLogRetentionWorker>();
        var recorder = provider.GetRequiredService<IBackgroundJobRunRecorder>();

        long maxRunIdBefore;
        await using (var preRunDb = fixture.CreateDbContext())
            maxRunIdBefore = await preRunDb.BackgroundJobRuns.AsNoTracking().MaxAsync(r => (long?)r.Id) ?? 0;

        var run = await recorder.RunAsync(
            worker.JobName, BackgroundJobTrigger.Schedule, null, null, worker.RunOnceAsync, default);
        Assert.Equal(BackgroundJobOutcome.Succeeded, run.Outcome);
        Assert.True(run.ItemsProcessed >= 1);

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.ApiAccessLogEntries.AsNoTracking().AnyAsync(e => e.Id == oldId));
        Assert.Equal(200, (await assertDb.ApiAccessLogEntries.AsNoTracking().SingleAsync(e => e.Id == boundaryId)).StatusCode);

        var jobRun = await assertDb.BackgroundJobRuns.AsNoTracking()
            .SingleAsync(r => r.Id > maxRunIdBefore && r.JobName == ApiAccessLogRetentionWorker.ProcessName);
        Assert.Equal(BackgroundJobTrigger.Schedule, jobRun.TriggeredBy);
        Assert.Equal(BackgroundJobOutcome.Succeeded, jobRun.Outcome);
        Assert.True(jobRun.ItemsProcessed >= 1);
        Assert.Equal(Now.UtcDateTime, jobRun.StartedAt);
        Assert.Equal(Now.UtcDateTime, jobRun.FinishedAt);
        Assert.StartsWith("retention.", SystemSettingKeys.PublicApiAccessLogRetentionDays, StringComparison.Ordinal);
    }
}
