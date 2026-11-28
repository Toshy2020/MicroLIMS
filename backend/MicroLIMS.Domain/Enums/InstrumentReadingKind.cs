namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Measurement kind of a captured instrument reading. Values are persisted as integers and are frozen.
/// </summary>
public enum InstrumentReadingKind
{
    Weight = 1,
    Ph = 2,
    Other = 3
}
