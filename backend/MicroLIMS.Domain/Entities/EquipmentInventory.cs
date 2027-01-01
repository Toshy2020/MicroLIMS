using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// Equipment register under Inventory - every instrument in the
// Microbiology lab (incubators, balances, pipettes, pH meters, LAFs,
// etc.) with serial number, firmware, and calibration due date. Mirrors
// the paper/Excel "List of instruments & equipment in QC laboratories".
//
// Deliberately a separate entity from Domain.Entities.Equipment, which
// is the small, workflow-linked master-data list (Incubator/Autoclave/
// LafCabinet/BiologicalSafetyCabinet/WaterBath/Other) that Media
// Preparation and GPT incubation steps select from. Merging the two
// would force every ruler, pipette, and thermometer into that narrow
// EquipmentType enum and risk breaking the FK the workflow engines
// depend on. This register is a pure asset/calibration list; nothing
// in the workflow engines reads from it.
public class EquipmentInventory : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public string InstrumentType { get; set; } = string.Empty; // free text - too varied for a fixed enum (Incubator, Pipette, pH meter, Ruler, ...)
    public string ManufacturerName { get; set; } = string.Empty;
    public string? SerialNumber { get; set; }
    public string? FirmwareVersion { get; set; }
    public string Code { get; set; } = string.Empty; // e.g. INC-F-ML-F-01-003
    public string Location { get; set; } = string.Empty;

    public DateTime? CalibrationDueDate { get; set; }
    public EquipmentOperationalStatus Status { get; set; } = EquipmentOperationalStatus.InService;

    // Owning laboratory - every asset belongs to exactly one. Nullable only
    // until legacy rows are assigned.
    public int? SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    public int? CalibrationIntervalValue { get; set; }
    public IntervalUnit? CalibrationIntervalUnit { get; set; }
    public DateOnly? LastCalibratedOn { get; set; }

    public int? PmIntervalValue { get; set; }
    public IntervalUnit? PmIntervalUnit { get; set; }
    public DateOnly? LastPmOn { get; set; }

    public DateOnly? AutoOutOfServiceSince { get; set; }

    public int CreatedByUserId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    // Null = last changed automatically by the system.
    public int? LastModifiedByUserId { get; set; }
    public DateTime LastModifiedAt { get; set; } = DateTime.UtcNow;

    // Display convenience for the list/print view. Takes the current time from the caller's injected clock (CLAUDE.md Rule 5.6).
    // Due today still counts as in calibration. Takes the laboratory's date, not the UTC date.
    public bool IsCalibrationOverdueOn(DateOnly labToday) =>
        CalibrationDueDate.HasValue && DateOnly.FromDateTime(CalibrationDueDate.Value) < labToday;

    public EquipmentUseStatus UseStatusOn(DateOnly labToday)
    {
        if (Status == EquipmentOperationalStatus.Retired) return EquipmentUseStatus.Retired;
        // Taken out by a person for another reason: that reason is what must be cleared first.
        var takenOutByAPerson = Status == EquipmentOperationalStatus.OutOfService && AutoOutOfServiceSince == null;
        if (!takenOutByAPerson && IsCalibrationOverdueOn(labToday)) return EquipmentUseStatus.CalibrationOverdue;
        return Status == EquipmentOperationalStatus.InService ? EquipmentUseStatus.ReadyToUse : EquipmentUseStatus.OutOfService;
    }

    public bool IsCalibrationOverdueAt(DateTime nowUtc) => CalibrationDueDate.HasValue && CalibrationDueDate.Value.Date < nowUtc.Date;
}
