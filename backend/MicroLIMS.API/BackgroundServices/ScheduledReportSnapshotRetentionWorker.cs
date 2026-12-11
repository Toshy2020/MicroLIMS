using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Reports;

namespace MicroLIMS.API.BackgroundServices;

public sealed class ScheduledReportSnapshotRetentionWorker : BackgroundService, IBackgroundJobWork
{
    public const string ProcessName = ScheduledReportSnapshotRetentionService.WorkerProcessName;
    public const int DefaultIntervalHours = 24;

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ScheduledReportSnapshotRetentionWorker> _logger;
    private readonly TimeProvider _time;
    private readonly IBackgroundJobRunRecorder? _recorder;
    private readonly IConfiguration? _configuration;
    private readonly SemaphoreSlim _concurrencyLock = new(1, 1);

    public ScheduledReportSnapshotRetentionWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<ScheduledReportSnapshotRetentionWorker> logger,
        TimeProvider? time = null,
        IBackgroundJobRunRecorder? recorder = null,
        IConfiguration? configuration = null)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        _time = time ?? TimeProvider.System;
        _recorder = recorder;
        _configuration = configuration;
    }

    public string JobName => ProcessName;

    private bool Enabled => _configuration?.GetValue<bool?>("Reports:SnapshotRetentionEnabled") ?? true;

    private int IntervalHours =>
        _configuration?.GetValue<int?>("Reports:SnapshotRetentionIntervalHours") is > 0 and var h
            ? h
            : DefaultIntervalHours;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Enabled)
        {
            _logger.LogInformation("[{Worker}] Disabled via Reports:SnapshotRetentionEnabled.", ProcessName);
            return;
        }

        var interval = WorkerIntervals.Apply(TimeSpan.FromHours(IntervalHours), _configuration);
        _logger.LogInformation("[{Worker}] Starting. Every {Hours} hour(s).", ProcessName, interval.TotalHours);

        using var timer = new PeriodicTimer(interval, _time);

        try
        {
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
            await ScheduledJobPass.RunAsync(_recorder, ProcessName, RunOnceAsync, cancellationToken);
        }
        catch (OperationCanceledException) when (stoppingTokenIsCancellationRequested(cancellationToken))
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[{Worker}] Unhandled exception during snapshot retention pass.", ProcessName);
        }
    }

    private static bool stoppingTokenIsCancellationRequested(CancellationToken ct) => ct.IsCancellationRequested;

    public async Task<int?> RunOnceAsync(CancellationToken cancellationToken = default)
    {
        if (!await _concurrencyLock.WaitAsync(0, cancellationToken))
        {
            _logger.LogWarning("[{Worker}] Previous retention pass still running. Skipping tick.", ProcessName);
            return 0;
        }

        try
        {
            await using var scope = _scopeFactory.CreateAsyncScope();
            scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>().CurrentSystemProcessName = ProcessName;
            var retention = scope.ServiceProvider.GetRequiredService<ScheduledReportSnapshotRetentionService>();
            var deleted = await retention.PurgeExpiredAsync(cancellationToken);
            if (deleted > 0)
                _logger.LogInformation("[{Worker}] Purged {Count} expired report snapshot(s).", ProcessName, deleted);
            return deleted;
        }
        finally
        {
            _concurrencyLock.Release();
        }
    }
}
