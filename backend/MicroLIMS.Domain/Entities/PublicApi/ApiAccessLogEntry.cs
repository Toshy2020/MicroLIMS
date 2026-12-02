namespace MicroLIMS.Domain.Entities.PublicApi;

public class ApiAccessLogEntry
{
    public long Id { get; set; }
    public int ClientId { get; set; }
    public int KeyId { get; set; }
    public string KeyPrefix { get; set; } = string.Empty;
    public string Method { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public string? QueryParamsJson { get; set; }
    public int StatusCode { get; set; }
    public int? ResultCount { get; set; }
    public int DurationMs { get; set; }
    public DateTime OccurredAtUtc { get; set; }
    public string? ClientIp { get; set; }
    public string? CorrelationId { get; set; }
}
