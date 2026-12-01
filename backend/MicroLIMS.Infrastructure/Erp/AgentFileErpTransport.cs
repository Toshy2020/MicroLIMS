using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;

namespace MicroLIMS.Infrastructure.Erp;

/// <summary>
/// Marks a claimed ERP outbox message as awaiting pickup by the on-site edge agent
/// (<c>GET api/erp/outbound/next</c> and <c>POST api/erp/outbound/{guid}/written</c>).
/// </summary>
public sealed class AgentFileErpTransport : IDeferredAgentOutboxTransport
{
    public Task<DeliveryResult> SendAsync(
        IntegrationOutboxMessage message,
        Stream? attachment,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(message);
        return Task.FromResult(new DeliveryResult(Succeeded: true, DeferredToAgentPickup: true));
    }
}
