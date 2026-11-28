namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Kind of instrument data format configuration (persisted as integer).
/// </summary>
public enum InstrumentFormatKind
{
    Frame = 1,
    ExportCsv = 2,
    ExportXml = 3
}
