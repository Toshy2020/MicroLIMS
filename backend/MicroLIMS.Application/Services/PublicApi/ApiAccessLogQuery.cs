using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Helpers;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class ApiAccessLogQuery(IMicroLimsDbContext db)
{
    public Task<IReadOnlyList<ApiAccessLogDto>> ListAsync(
        int? clientId, long? beforeId, int pageSize, CancellationToken ct = default)
    {
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 50);
        return ReadAsync(clientId, beforeId, size, includeListMetadata: true, ct);
    }

    public Task<IReadOnlyList<ApiAccessLogDto>> ExportAsync(
        int? clientId, CancellationToken cancellationToken = default) =>
        ReadAsync(clientId, beforeId: null, CsvExport.MaxRows + 1, includeListMetadata: false, cancellationToken);

    private async Task<IReadOnlyList<ApiAccessLogDto>> ReadAsync(
        int? clientId, long? beforeId, int size, bool includeListMetadata, CancellationToken ct)
    {
        return await db.ApiAccessLogEntries.AsNoTracking()
            .Where(e => (clientId == null || e.ClientId == clientId) && (beforeId == null || e.Id < beforeId))
            .OrderByDescending(e => e.Id).Take(size)
            .Select(e => new ApiAccessLogDto(e.Id, e.ClientId, e.KeyId, includeListMetadata ? e.KeyPrefix : string.Empty, e.Method, e.Path,
                e.QueryParamsJson, e.StatusCode, e.ResultCount, e.DurationMs, e.OccurredAtUtc, e.ClientIp, includeListMetadata ? e.CorrelationId : null))
            .ToListAsync(ct);
    }
}
