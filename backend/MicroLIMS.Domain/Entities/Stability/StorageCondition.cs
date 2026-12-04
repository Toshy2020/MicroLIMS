namespace MicroLIMS.Domain.Entities.Stability;

public sealed class StorageCondition : IVersionedEntity
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public decimal TemperatureC { get; set; }
    public decimal TemperatureToleranceC { get; set; }
    public decimal? RelativeHumidityPct { get; set; }
    public decimal? RelativeHumidityTolerancePct { get; set; }
    public bool IsActive { get; set; } = true;
    public uint Version { get; set; }
}
