using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.API.BackgroundServices;

/// <summary>
/// Periodically dispatches eligible <c>IntegrationOutboxMessages</c> after commit.
/// </summary>
public sealed class IntegrationOutboxWorker : BackgroundService
{
    public const string ProcessName = "IntegrationOutboxWorker";

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<IntegrationOutboxWorker> _logger;
    private readonly TimeSpan _interval;
    private readonly bool _enabled;
    private readonly IntegrationOutboxChannel? _channel;
    private readonly IBackgroundJobRunRecorder? _recorder;

    public IntegrationOutboxWorker(
        IServiceScopeFactory scopeFactory,
        IConfiguration configuration,
        ILogger<IntegrationOutboxWorker> logger,
        IBackgroundJobRunRecorder? recorder = null)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        _recorder = recorder;

        var erpEnabled = configuration.GetValue("Erp:Outbound:Enabled", false);
        var webhooksEnabled = configuration.GetValue("Webhooks:Enabled", true);
        _enabled = erpEnabled || webhooksEnabled;
        _channel = (erpEnabled, webhooksEnabled) switch
        {
            (true, false) => IntegrationOutboxChannel.Erp,
            (false, true) => IntegrationOutboxChannel.Webhook,
            _ => null
        };
        var seconds = configuration.GetValue("Erp:Outbound:IntervalSeconds", 30);
        _interval = WorkerIntervals.Apply(TimeSpan.FromSeconds(Math.Max(5, seconds)), configuration);
    }

    private async Task<int?> DispatchAsync(CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>().CurrentSystemProcessName = ProcessName;
        var dispatcher = scope.ServiceProvider.GetRequiredService<IntegrationOutboxDispatcher>();
        return await dispatcher.DispatchBatchAsync(ct: cancellationToken, channel: _channel);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_enabled)
        {
            _logger.LogInformation(
                "Integration outbox worker is disabled for both ERP and webhooks.");
            return;
        }

        _logger.LogInformation(
            "Integration outbox worker is enabled, polling every {IntervalSeconds}s.",
            _interval.TotalSeconds);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await ScheduledJobPass.RunAsync(_recorder, ProcessName, DispatchAsync, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Integration outbox dispatch failed. Retrying on the next interval.");
            }

            try
            {
                await Task.Delay(_interval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
