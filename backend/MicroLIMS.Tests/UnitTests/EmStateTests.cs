using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-EMA-003")]
public sealed class EmStateTests
{
    [Theory]
    [InlineData(ResultStatus.WithinLimits, EmMarkerState.Within)]
    [InlineData(ResultStatus.Absent, EmMarkerState.Within)]
    [InlineData(ResultStatus.NotDetected, EmMarkerState.Within)]
    [InlineData(ResultStatus.AlertLimitExceeded, EmMarkerState.Alert)]
    [InlineData(ResultStatus.ActionLimitExceeded, EmMarkerState.Action)]
    [InlineData(ResultStatus.OutOfSpecification, EmMarkerState.Action)]
    [InlineData(ResultStatus.Detected, EmMarkerState.Action)]
    [InlineData(ResultStatus.RequiresReview, EmMarkerState.NeedsReview)]
    [InlineData(ResultStatus.PendingConfirmation, EmMarkerState.NeedsReview)]
    [InlineData(ResultStatus.Inconclusive, EmMarkerState.NeedsReview)]
    [InlineData(ResultStatus.LimitsNotConfigured, EmMarkerState.NeedsReview)]
    [InlineData(ResultStatus.NextStageRequired, EmMarkerState.NeedsReview)]
    [InlineData((ResultStatus)0, EmMarkerState.NeedsReview)]
    public void Every_stored_result_status_maps_to_a_marker_state(ResultStatus status, EmMarkerState expected) =>
        Assert.Equal(expected, EmStateService.DetermineState([new(status, 1)], false));

    [Theory]
    [InlineData(null, null, false, EmMarkerState.NoData)]
    [InlineData(null, null, true, EmMarkerState.Overdue)]
    [InlineData(ResultStatus.WithinLimits, null, true, EmMarkerState.Overdue)]
    [InlineData(ResultStatus.RequiresReview, ResultStatus.WithinLimits, true, EmMarkerState.NeedsReview)]
    [InlineData(ResultStatus.AlertLimitExceeded, ResultStatus.PendingConfirmation, true, EmMarkerState.Alert)]
    [InlineData(ResultStatus.Detected, ResultStatus.AlertLimitExceeded, true, EmMarkerState.Action)]
    public void Marker_state_uses_the_highest_priority(
        ResultStatus? first, ResultStatus? second, bool overdue, EmMarkerState expected)
    {
        var counts = new[] { first, second }.OfType<ResultStatus>().Select(status => new EmStatusCount(status, 1));
        Assert.Equal(expected, EmStateService.DetermineState(counts, overdue));
    }
}
