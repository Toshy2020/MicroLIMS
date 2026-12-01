using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Infrastructure.Erp;

/// <summary>
/// Routes outbox messages by <see cref="IntegrationOutboxChannel"/> and configured site transport.
/// </summary>
public sealed class IntegrationChannelRouter : IIntegrationChannelRouter
{
    private readonly IConfiguration _configuration;
    private readonly RestErpTransport _restTransport;
    private readonly AgentFileErpTransport _fileTransport;
    private readonly IReadOnlyDictionary<IntegrationOutboxChannel, IChannelOutboxTransport> _channelTransports;

    public IntegrationChannelRouter(
        IConfiguration configuration,
        RestErpTransport restTransport,
        AgentFileErpTransport fileTransport,
        IEnumerable<IChannelOutboxTransport>? channelTransports = null)
    {
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _restTransport = restTransport ?? throw new ArgumentNullException(nameof(restTransport));
        _fileTransport = fileTransport ?? throw new ArgumentNullException(nameof(fileTransport));
        _channelTransports = (channelTransports ?? Enumerable.Empty<IChannelOutboxTransport>())
            .ToDictionary(t => t.Channel);
    }

    public IIntegrationOutboxTransport? Resolve(IntegrationOutboxChannel channel)
    {
        if (channel == IntegrationOutboxChannel.Erp)
        {
            var mode = _configuration["Erp:Outbound:Transport"]?.Trim();
            if (string.IsNullOrEmpty(mode) || string.Equals(mode, "Rest", StringComparison.OrdinalIgnoreCase))
                return _restTransport;
            if (string.Equals(mode, "File", StringComparison.OrdinalIgnoreCase)
                || string.Equals(mode, "AgentFile", StringComparison.OrdinalIgnoreCase))
                return _fileTransport;

            return new PermanentFailureTransport($"Unsupported Erp:Outbound:Transport '{mode}'. Expected 'Rest' or 'AgentFile'.");
        }

        return _channelTransports.TryGetValue(channel, out var registered) ? registered : null;
    }

    private sealed class PermanentFailureTransport(string message) : IIntegrationOutboxTransport
    {
        public Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message1, Stream? attachment, CancellationToken ct = default) =>
            Task.FromResult(new DeliveryResult(Succeeded: false, ErrorMessage: message, IsPermanentFailure: true));
    }
}
