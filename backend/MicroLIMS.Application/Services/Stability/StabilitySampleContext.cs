using MicroLIMS.Application.Abstractions.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

public sealed record StabilitySampleContext(int ProtocolId, string ProtocolNumber, string ConditionCode,
    string ConditionLabel, int Months, string BatchNumber, int PullId)
{
    internal static async Task<Dictionary<int, StabilitySampleContext>> ReadAsync(
        IMicroLimsDbContext db, IEnumerable<int?> scopedPullIds, CancellationToken ct)
    {
        var ids = scopedPullIds.OfType<int>().Distinct().ToArray();
        if (ids.Length == 0)
            return [];

        return await (from pull in db.StabilityPulls.AsNoTracking()
                      join point in db.StabilityTimePoints.AsNoTracking() on pull.TimePointId equals point.Id
                      join study in db.StabilityStudyConditions.AsNoTracking() on point.StudyConditionId equals study.Id
                      join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                      join placement in db.StabilityPlacements.AsNoTracking() on pull.PlacementId equals placement.Id
                      join batch in db.StabilityBatches.AsNoTracking() on placement.BatchId equals batch.Id
                      join protocol in db.StabilityProtocols.AsNoTracking() on placement.ProtocolId equals protocol.Id
                      where ids.Contains(pull.Id)
                      select new StabilitySampleContext(protocol.Id, protocol.Number, condition.Code,
                          condition.Name, point.Months, batch.BatchNumber, pull.Id))
            .ToDictionaryAsync(row => row.PullId, ct);
    }
}
