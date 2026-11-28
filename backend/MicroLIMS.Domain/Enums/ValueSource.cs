namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Provenance of a captured laboratory measurement. Persisted as integers; names and numbers are frozen.
/// </summary>
public enum ValueSource
{
    Manual = 1,
    Instrument = 2,
    InstrumentOcr = 3
}
