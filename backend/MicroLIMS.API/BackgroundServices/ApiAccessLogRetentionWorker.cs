using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Persistence.DbContext;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.API.BackgroundServices;

public sealed class ApiAccessLogRetentionWorker(
    IServiceScopeFactory scopeFactory, IConfiguration configuration, TimeProvider time,
    IBackgroundJobRunRecorder recorder, ILogger<ApiAccessLogRetentionWorker> logger)
    : BackgroundService, IBackgroundJobWork
{
    public const string ProcessName = nameof(ApiAccessLogRetentionWorker);
    private readonly SemaphoreSlim _runLock = new(1, 1);

    public string JobName => ProcessName;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(WorkerIntervals.Apply(TimeSpan.FromDays(1), configuration), time);
        do
        {
            try
            {
                await ScheduledJobPass.RunAsync(recorder, JobName, RunOnceAsync, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "Public API access log retention failed.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public async Task<int?> RunOnceAsync(CancellationToken ct)
    {
        if (!await _runLock.WaitAsync(0, ct))
            return 0;

        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<MicroLimsDbContext>();
            var days = await WorkerSettings.GetIntAsync(
                scope.ServiceProvider, configuration, SystemSettingKeys.PublicApiAccessLogRetentionDays, ct);
            var cutoff = time.GetUtcNow().UtcDateTime.AddDays(-days);
            const int batchSize = 500;
            var total = 0;
            for (var batch = 0; batch < 40; batch++)
            {
                var oldest = db.ApiAccessLogEntries.Where(e => e.OccurredAtUtc < cutoff)
                    .OrderBy(e => e.OccurredAtUtc).ThenBy(e => e.Id).Take(batchSize).Select(e => e.Id);
                var deleted = await db.ApiAccessLogEntries.Where(e => oldest.Contains(e.Id)).ExecuteDeleteAsync(ct);
                total += deleted;
                if (deleted < batchSize)
                    break;
            }
            return total;
        }
        finally
        {
            _runLock.Release();
        }
    }
}
