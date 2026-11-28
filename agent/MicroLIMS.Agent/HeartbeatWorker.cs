using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Agent;

/// <summary>
/// Periodically sends heartbeats using the injected <see cref="TimeProvider"/> until shutdown or key revocation.
/// </summary>
public sealed class HeartbeatWorker : BackgroundService
{
    private readonly IIngestClient _client;
    private readonly AgentSettings _settings;
    private readonly TimeProvider _time;
    private readonly ILogger<HeartbeatWorker> _logger;

    public HeartbeatWorker(
        IIngestClient client,
        AgentSettings settings,
        TimeProvider timeProvider,
        ILogger<HeartbeatWorker> logger)
    {
        _client = client;
        _settings = settings;
        _time = timeProvider;
        _logger = logger;
    }

    public Task<IngestSendResult> SendOnceAsync(CancellationToken ct = default) =>
        _client.SendHeartbeatAsync(ct);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(Math.Max(1, _settings.HeartbeatIntervalSeconds));

        while (!stoppingToken.IsCancellationRequested && !_client.IsKeyRevoked)
        {
            try
            {
                var result = await SendOnceAsync(stoppingToken);
                if (result.Outcome == IngestSendOutcome.KeyRevoked)
                {
                    _logger.LogError("Agent key was revoked; stopping heartbeat worker.");
                    break;
                }
                if (result.Outcome != IngestSendOutcome.Confirmed)
                {
                    _logger.LogWarning("Heartbeat failed: {Error}", result.Error);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Unexpected error sending heartbeat.");
            }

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
