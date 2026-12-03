using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Interfaces;

/// <summary>
/// Outcome of attempting to deliver a single <see cref="IntegrationOutboxMessage"/> through a transport.
/// </summary>
public sealed record DeliveryResult(
    bool Succeeded,
    int? HttpStatusCode = null,
    string? ErrorMessage = null,
    bool DeferredToAgentPickup = false,
    bool IsPermanentFailure = false);

/// <summary>
/// Delivers a claimed <see cref="IntegrationOutboxMessage"/> (and optional attachment stream) to an external endpoint or queue.
/// Implementations must never store or return credentials in <see cref="DeliveryResult.ErrorMessage"/> or logs.
/// </summary>
public interface IIntegrationOutboxTransport
{
    Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default);
}

/// <summary>
/// Marker for transports (such as agent file pickup) that defer attachment retrieval to the agent's pickup request
/// rather than streaming the attachment during the dispatcher pass.
/// </summary>
public interface IDeferredAgentOutboxTransport : IIntegrationOutboxTransport
{
}

/// <summary>
/// Optional channel-specific transport registration (used by non-ERP channels such as Webhooks).
/// </summary>
public interface IChannelOutboxTransport : IIntegrationOutboxTransport
{
    IntegrationOutboxChannel Channel { get; }
}

/// <summary>
/// Resolves the active <see cref="IIntegrationOutboxTransport"/> for a given <see cref="IntegrationOutboxChannel"/>.
/// </summary>
public interface IIntegrationChannelRouter
{
    IIntegrationOutboxTransport? Resolve(IntegrationOutboxChannel channel);
}
