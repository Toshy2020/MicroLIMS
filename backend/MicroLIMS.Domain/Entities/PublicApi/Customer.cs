namespace MicroLIMS.Domain.Entities.PublicApi;

public sealed class Customer : IVersionedEntity
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public uint Version { get; set; }
}
