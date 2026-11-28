namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Submission route through which an instrument reading arrived. Values are persisted as integers and are frozen.
/// </summary>
public enum InstrumentRoute
{
    Browser = 1,
    Agent = 2
}
