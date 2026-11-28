namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Parse outcome for a raw instrument frame. Values are persisted as integers and are frozen.
/// </summary>
public enum InstrumentParseStatus
{
    Ok = 1,
    Unstable = 2,
    Unreadable = 3,
    Overload = 4,
    Underload = 5,
    DeviceError = 6
}
