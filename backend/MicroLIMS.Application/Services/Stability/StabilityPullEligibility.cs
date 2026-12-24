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

    // G89: why a pull whose sample was voided cannot be replaced by a new pull or a new release-sample link right now;
    // closing the time point as missed is checked on its own (CloseMissedBlockedReason).
    internal static string? ReplaceBlockedReason(StabilityPull pull, StabilityProtocolStatus protocol, bool discontinued, bool reportIssued, DateOnly today) =>
        (protocol, pull.Status) switch
        {
            _ when reportIssued => MessageCodes.StabilityReportIssued,
            (not StabilityProtocolStatus.Approved, _) => MessageCodes.StabilityProtocolNotApproved,
            _ when discontinued => MessageCodes.StabilityTransitionRefused,
            (_, StabilityPullStatus.Pulled) when today < pull.WindowStart => MessageCodes.StabilityPullNotOpen,
            _ => null
        };

    internal static string? CloseMissedBlockedReason(StabilityProtocolStatus protocol, bool reportIssued) =>
        reportIssued ? MessageCodes.StabilityReportIssued
        : protocol is StabilityProtocolStatus.Approved or StabilityProtocolStatus.Discontinued
            ? null : MessageCodes.StabilityProtocolNotApproved;

    // The pull row nobody replaces: the one the grid, report, trends, export, reminders and units use.
    internal static IQueryable<StabilityPull> Current(this IQueryable<StabilityPull> pulls, IQueryable<StabilityPull> all) =>
        pulls.Where(p => !all.Any(r => r.ReplacesPullId == p.Id));
}
