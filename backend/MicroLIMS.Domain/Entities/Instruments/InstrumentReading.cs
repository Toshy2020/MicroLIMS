using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Instruments;

/// <summary>
/// Append-only raw instrument reading (balance weight, pH, etc.) stored with its SHA-256 hash and parse outcome.
/// Protected at the PostgreSQL trigger level against UPDATE, DELETE, and TRUNCATE.
/// </summary>
public class InstrumentReading
{
    public int Id { get; set; }
    public int EquipmentId { get; set; }
    public Equipment? Equipment { get; set; }
    public InstrumentReadingKind Kind { get; set; }
    public InstrumentRoute Route { get; set; }
    public int? AgentId { get; set; }
    public InstrumentAgent? Agent { get; set; }
    public int? SubmittedByUserId { get; set; }
    public byte[] RawFrame { get; set; } = Array.Empty<byte>();
    public string RawSha256 { get; set; } = string.Empty;
    public int FormatVersionId { get; set; }
    public InstrumentFormatVersion? FormatVersion { get; set; }
    public InstrumentParseStatus ParseStatus { get; set; }
    public string? ValueText { get; set; }
    public decimal? Value { get; set; }
    public string? Unit { get; set; }
    public string? InstrumentTimeText { get; set; }
    public DateTime ReceivedAtUtc { get; set; }

    public InstrumentReadingUse? Use { get; set; }
}

/// <summary>
/// Append-only link binding a single <see cref="InstrumentReading"/> to the laboratory record field that consumed it.
/// Protected by a unique index on <see cref="ReadingId"/> and PostgreSQL append-only triggers.
/// </summary>
public class InstrumentReadingUse
{
    public int Id { get; set; }
    public int ReadingId { get; set; }
    public InstrumentReading? Reading { get; set; }
    public string TargetEntity { get; set; } = string.Empty;
    public int TargetId { get; set; }
    public string FieldKey { get; set; } = string.Empty;
    public int UsedByUserId { get; set; }
    public DateTime UsedAtUtc { get; set; }
}
