namespace MicroLIMS.Application.DTOs.PublicApi;

public sealed record ApiAccessLogDto(
    long Id, int ClientId, int KeyId, string KeyPrefix, string Method, string Path, string? QueryParamsJson,
    int StatusCode, int? ResultCount, int DurationMs, DateTime OccurredAtUtc, string? ClientIp, string? CorrelationId);
