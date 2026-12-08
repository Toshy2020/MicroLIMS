using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Instruments;

namespace MicroLIMS.API.BackgroundServices;

/// <summary>
/// Periodically sweeps active instrument agents and notifies administrators and section heads
/// when an agent misses heartbeats and becomes Late or Offline.
/// </summary>
public sealed class InstrumentHealthWorker : BackgroundService
{
    public const string ProcessName = "InstrumentHealthWorker";
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<InstrumentHealthWorker> _logger;
    private readonly IBackgroundJobRunRecorder? _recorder;
    private readonly TimeSpan _interval;

    public InstrumentHealthWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<InstrumentHealthWorker> logger,
        IBackgroundJobRunRecorder? recorder = null, IConfiguration? configuration = null)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        _recorder = recorder;
        _interval = WorkerIntervals.Apply(Interval, configuration);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("[{Worker}] Starting. Every {Minutes} minute(s).", ProcessName, _interval.TotalMinutes);
        using var timer = new PeriodicTimer(_interval);

        try
        {
            await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
            do
            {
                await RunCycleAsync(stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task RunCycleAsync(CancellationToken cancellationToken)
    {
        try
        {
            await ScheduledJobPass.RunAsync(_recorder, ProcessName, SweepAsync, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[{Worker}] Health sweep failed; retrying on next tick.", ProcessName);
        }
    }

    private async Task<int?> SweepAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>().CurrentSystemProcessName = ProcessName;
        var health = scope.ServiceProvider.GetRequiredService<InstrumentHealthService>();
        return await health.CheckAndNotifyAsync(cancellationToken);
    }
}
