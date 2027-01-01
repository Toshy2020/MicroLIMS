namespace MicroLIMS.Domain.Enums;

// The one answer to "can this instrument be used?", worked out by the server from the recorded status, the
// calibration due date and the laboratory's date. Never stored.
public enum EquipmentUseStatus
{
    CalibrationOverdue,
    OutOfService,
    ReadyToUse,
    Retired
}
