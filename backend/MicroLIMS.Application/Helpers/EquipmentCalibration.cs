using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Helpers;

/// <summary>
/// Evaluates whether an equipment record's calibration is current at a given UTC instant.
/// Per CONF-003 (2026-11-11), a missing <see cref="Equipment.CalibrationDueDate"/> counts as in calibration.
/// </summary>
public static class EquipmentCalibration
{
    public static bool IsCurrent(Equipment equipment, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(equipment);
        return IsCurrent(equipment.CalibrationDueDate, nowUtc);
    }

    public static bool IsCurrent(DateTime? calibrationDueDate, DateTime nowUtc) =>
        calibrationDueDate is null || calibrationDueDate.Value >= nowUtc;
}
