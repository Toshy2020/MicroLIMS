using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Identification;

public sealed class OrganismNameMapping
{
    public int Id { get; set; }
    public IdentificationMethod Method { get; set; }
    public string ReportedName { get; set; } = string.Empty;
    public string NameKey { get; set; } = string.Empty;
    public int? OrganismId { get; set; }
    public string? GenusOnly { get; set; }
}

public sealed class IdentificationThreshold
{
    public int Id { get; set; }
    public IdentificationMethod Method { get; set; }
    public string? CardType { get; set; }
    public decimal MinConfidence { get; set; }
}
