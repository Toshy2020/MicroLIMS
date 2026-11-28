using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Instruments;

/// <summary>
/// Configurable instrument parsing format (serial frame, CSV export, or XML export).
/// Configuration changes append a new <see cref="InstrumentFormatVersion"/> without mutating prior versions.
/// </summary>
public class InstrumentFormat : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public string Name { get; set; } = string.Empty;
    public InstrumentFormatKind Kind { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; }
    public int CreatedByUserId { get; set; }

    public List<InstrumentFormatVersion> Versions { get; set; } = new();
}

/// <summary>
/// Immutable, append-only version of an <see cref="InstrumentFormat"/>.
/// Protected at the PostgreSQL trigger level against UPDATE, DELETE, and TRUNCATE.
/// </summary>
public class InstrumentFormatVersion
{
    public int Id { get; set; }
    public int FormatId { get; set; }
    public InstrumentFormat? Format { get; set; }
    public int VersionNo { get; set; }
    public string ParserKey { get; set; } = string.Empty;
    public string ConfigJson { get; set; } = "{}";
    public int CreatedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}
