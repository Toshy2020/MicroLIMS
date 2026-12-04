using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Stability;

internal static class StabilityPullEligibility
{
    internal static string? BlockedReason(StabilityPull pull, StabilityProtocolStatus protocol, DateOnly today) =>
        (protocol, pull.Status) switch
        {
            (not StabilityProtocolStatus.Approved, _) => MessageCodes.StabilityProtocolNotApproved,
            (_, StabilityPullStatus.Missed) => MessageCodes.StabilityPullWindowClosed,
            (_, not StabilityPullStatus.Scheduled) => MessageCodes.StabilityPullNotScheduled,
            _ when today < pull.WindowStart => MessageCodes.StabilityPullNotOpen,
            _ when today > pull.WindowEnd => MessageCodes.StabilityPullWindowClosed,
            _ => null
        };
}
