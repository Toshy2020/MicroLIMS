using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

internal static class StabilitySampleWarning
{
    internal const string ExpiredCalibration =
        "This stability pull was taken from a chamber with expired calibration. A signed justification is linked to the pull.";

    internal static async Task<HashSet<int>> ReadAffectedSampleIdsAsync(
        IMicroLimsDbContext db, IEnumerable<Sample> samples, CancellationToken ct)
    {
        var linkedIds = samples.Where(s => s.StabilityPullId.HasValue).Select(s => s.Id).ToArray();
        if (linkedIds.Length == 0) return [];

        var affected = await (from sample in db.Samples.AsNoTracking()
                              join pull in db.StabilityPulls.AsNoTracking() on sample.StabilityPullId equals pull.Id
                              where linkedIds.Contains(sample.Id) && pull.SampleId == sample.Id && pull.CalibrationJustification != null
                              select sample.Id).ToListAsync(ct);
        return affected.ToHashSet();
    }

    internal static IReadOnlyList<string> AddTo(IReadOnlyList<string> warnings) =>
        warnings.Contains(ExpiredCalibration) ? warnings : [..warnings, ExpiredCalibration];
}
