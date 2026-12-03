using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Agent;

/// <summary>
/// Dispatches pending and previously in-flight items from <see cref="Outbox"/> to <see cref="IIngestClient"/>.
/// </summary>
public sealed class OutboxDispatchWorker : BackgroundService
{
    private readonly Outbox _outbox;
    private readonly IIngestClient _client;
    private readonly AgentSettings _settings;
    private readonly TimeProvider _time;
    private readonly ILogger<OutboxDispatchWorker> _logger;

    public OutboxDispatchWorker(
        Outbox outbox,
        IIngestClient client,
        AgentSettings settings,
        TimeProvider timeProvider,
        ILogger<OutboxDispatchWorker> logger)
    {
        _outbox = outbox;
        _client = client;
        _settings = settings;
        _time = timeProvider;
        _logger = logger;
    }

    public async Task<int> DispatchOnceAsync(CancellationToken ct = default)
    {
        if (_client.IsKeyRevoked)
            return 0;

        var items = await _outbox.GetPendingOrSentAsync(limit: 50, ct);
        var confirmed = 0;

        foreach (var item in items)
        {
            ct.ThrowIfCancellationRequested();
            if (_client.IsKeyRevoked)
                break;

            await _outbox.MarkSentAsync(item.Id, ct);

            var result = item.Kind switch
            {
                OutboxItemKind.Frame => await _client.SendFrameAsync(item.EquipmentId, item.PayloadBytes ?? [], ct),
                OutboxItemKind.ExportFile => await _client.SendExportFileAsync(item, ct),
                _ => new IngestSendResult(IngestSendOutcome.PermanentRejection, Error: $"Unsupported outbox kind {item.Kind}.")
            };

            switch (result.Outcome)
            {
                case IngestSendOutcome.Confirmed:
                    await _outbox.MarkConfirmedAsync(item.Id, ct);
                    confirmed++;
                    break;

                case IngestSendOutcome.KeyRevoked:
                    // Keep the item Pending so unsent data survives intact until a new key is installed.
                    await _outbox.MarkFailedAttemptAsync(item.Id, result.Error ?? "Agent key revoked.", ct);
                    _logger.LogError("Agent key revoked during dispatch; stopping dispatch and keeping outbox rows intact.");
                    return confirmed;

                case IngestSendOutcome.PermanentRejection:
                    await _outbox.MarkRejectedAsync(item.Id, result.Error ?? "Rejected by server.", ct);
                    _logger.LogWarning("Outbox item {Id} permanently rejected: {Error}", item.Id, result.Error);
                    break;

                case IngestSendOutcome.TransientFailure:
                    await _outbox.MarkFailedAttemptAsync(item.Id, result.Error ?? "Transient failure.", ct);
                    break;
            }
        }

        return confirmed;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await _outbox.InitializeAsync(stoppingToken);
        var interval = TimeSpan.FromSeconds(Math.Max(1, _settings.DispatchIntervalSeconds));

        while (!stoppingToken.IsCancellationRequested && !_client.IsKeyRevoked)
        {
            try
            {
                await DispatchOnceAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Unexpected error during outbox dispatch.");
            }

            if (_client.IsKeyRevoked)
                break;

            try
            {
                await Task.Delay(interval, _time, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }
}
