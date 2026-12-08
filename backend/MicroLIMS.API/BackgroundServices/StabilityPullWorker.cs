using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Stability;

namespace MicroLIMS.API.BackgroundServices;

public sealed class StabilityPullWorker(IServiceScopeFactory scopes, IConfiguration config,
    ILogger<StabilityPullWorker> logger, IBackgroundJobRunRecorder? recorder = null) : BackgroundService
{
    public const string ProcessName = StabilityDeviationService.MissedProcessName;
    public const int DefaultIntervalMinutes = 60;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (config.GetValue<bool?>("StabilityPulls:Enabled") == false) return;
        var interval = config.GetValue<int?>("StabilityPulls:IntervalMinutes") is > 0 and var minutes
            ? minutes : DefaultIntervalMinutes;
        using var timer = new PeriodicTimer(WorkerIntervals.Apply(TimeSpan.FromMinutes(interval), config));
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
            do
            {
                try
                {
                    await ScheduledJobPass.RunAsync(recorder, ProcessName, ScanAsync, stoppingToken);
                }
                catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogError(ex, "Could not mark missed stability pulls. The next scan will retry.");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task<int?> ScanAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<StabilityPullService>().MarkMissedAsync(ct);
    }
}
