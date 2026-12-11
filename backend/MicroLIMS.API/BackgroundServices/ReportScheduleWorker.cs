using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Reports;

namespace MicroLIMS.API.BackgroundServices;

public sealed class ReportScheduleWorker : BackgroundService
{
    public const string ProcessName = ReportScheduleProcessor.WorkerProcessName;
    public const int DefaultIntervalSeconds = 60;

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ReportScheduleWorker> _logger;
    private readonly TimeProvider _time;
    private readonly IBackgroundJobRunRecorder? _recorder;
    private readonly IConfiguration? _configuration;
    private readonly SemaphoreSlim _concurrencyLock = new(1, 1);

    public ReportScheduleWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<ReportScheduleWorker> logger,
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

    private bool Enabled => _configuration?.GetValue<bool?>("ReportSchedules:Enabled") ?? true;

    private int IntervalSeconds =>
        _configuration?.GetValue<int?>("ReportSchedules:IntervalSeconds") is > 0 and var s
            ? s
            : DefaultIntervalSeconds;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Enabled)
        {
            _logger.LogInformation("[{Worker}] Disabled via ReportSchedules:Enabled.", ProcessName);
            return;
        }

        var interval = WorkerIntervals.Apply(TimeSpan.FromSeconds(IntervalSeconds), _configuration);
        _logger.LogInformation("[{Worker}] Starting. Every {Seconds} second(s).", ProcessName, interval.TotalSeconds);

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
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[{Worker}] Unhandled exception during report schedule pass.", ProcessName);
        }
    }

    public async Task<int?> RunOnceAsync(CancellationToken cancellationToken = default)
    {
        if (!await _concurrencyLock.WaitAsync(0, cancellationToken))
        {
            _logger.LogWarning("[{Worker}] Previous pass still running. Skipping tick.", ProcessName);
            return 0;
        }

        try
        {
            await using var scope = _scopeFactory.CreateAsyncScope();
            scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>().CurrentSystemProcessName = ProcessName;
            var processor = scope.ServiceProvider.GetRequiredService<ReportScheduleProcessor>();
            var processed = await processor.RunDueAsync(cancellationToken);
            if (processed > 0)
                _logger.LogInformation("[{Worker}] Processed {Count} due report schedule(s).", ProcessName, processed);
            return processed;
        }
        finally
        {
            _concurrencyLock.Release();
        }
    }
}
