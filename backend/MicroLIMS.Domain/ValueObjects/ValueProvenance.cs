using System.ComponentModel.DataAnnotations;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.ValueObjects;

/// <summary>
/// Owned provenance metadata stored beside each connected measurement value.
/// </summary>
public class ValueProvenance
{
    public ValueSource Source { get; set; } = ValueSource.Manual;
    public int? ReadingId { get; set; }
    public int? EquipmentId { get; set; }
    public InstrumentRoute? Route { get; set; }

    [MaxLength(1000)]
    public string? ManualReason { get; set; }
}
