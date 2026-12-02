using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Helpers;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class ApiAccessLogQuery(IMicroLimsDbContext db)
{
    public async Task<IReadOnlyList<ApiAccessLogDto>> ListAsync(
        int? clientId, long? beforeId, int pageSize, CancellationToken ct = default)
    {
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 50);
        return await db.ApiAccessLogEntries.AsNoTracking()
            .Where(e => (clientId == null || e.ClientId == clientId) && (beforeId == null || e.Id < beforeId))
            .OrderByDescending(e => e.Id).Take(size)
            .Select(e => new ApiAccessLogDto(e.Id, e.ClientId, e.KeyId, e.KeyPrefix, e.Method, e.Path,
                e.QueryParamsJson, e.StatusCode, e.ResultCount, e.DurationMs, e.OccurredAtUtc, e.ClientIp, e.CorrelationId))
            .ToListAsync(ct);
    }
}
