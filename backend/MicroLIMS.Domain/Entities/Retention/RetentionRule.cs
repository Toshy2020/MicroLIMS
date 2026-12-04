using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Retention;

public sealed class RetentionRule : IVersionedEntity
{
    public int Id { get; set; }
    public int SectionId { get; set; }
    public SampleCategory Category { get; set; }
    public int? ItemId { get; set; }
    public RetentionBasis Basis { get; set; }
    public int Months { get; set; }
    public bool IsActive { get; set; }
    public uint Version { get; set; }
}
