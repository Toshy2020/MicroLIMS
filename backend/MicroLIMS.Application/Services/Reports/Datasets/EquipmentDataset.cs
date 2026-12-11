using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public sealed class EquipmentReportRow
{
    public int Id { get; init; }
    public string Code { get; init; } = string.Empty;
    public string InstrumentType { get; init; } = string.Empty;
    public string Manufacturer { get; init; } = string.Empty;
    public string Location { get; init; } = string.Empty;
    public int? SectionId { get; init; }
    public string? Laboratory { get; init; }
    public EquipmentOperationalStatus Status { get; init; }
    public DateOnly? LastCalibratedOn { get; init; }
    public DateTime? CalibrationDueDate { get; init; }
    public bool IsCalibrationOverdue { get; init; }
}

public sealed class EquipmentDataset(IMicroLimsDbContext db, ILabClock? clock = null) : IReportDataset<EquipmentReportRow>
{
    private readonly ILabClock _clock = clock ?? LabClock.Default;

    public string Key => "equipment";
    public string StableSortKey => "id";
    public string? TestFieldKey => null;
    public string HistoryFieldKey => "status";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("id", "Equipment identifier", ReportFieldType.Number),
        new("code", "Code", ReportFieldType.Text),
        new("instrumentType", "Instrument type", ReportFieldType.Text),
        new("manufacturer", "Manufacturer", ReportFieldType.Text),
        new("location", "Location", ReportFieldType.Text),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("status", "Status", ReportFieldType.Enum),
        new("lastCalibratedOn", "Last calibration", ReportFieldType.Date),
        new("calibrationDueDate", "Next calibration due", ReportFieldType.DateTime),
        new("isCalibrationOverdue", "Calibration overdue", ReportFieldType.Bool),
    ]);

    public IQueryable<EquipmentReportRow> Query(ReportPrincipal principal, bool includeHistory) =>
        Query(principal, includeHistory, _clock);

    public IQueryable<EquipmentReportRow> Query(ReportPrincipal principal, bool includeHistory, ILabClock clock)
    {
        var equipment = db.EquipmentInventories.AsNoTracking();
        if (principal.ReadableSectionIds is { } sectionIds)
            equipment = equipment.Where(e => e.SectionId != null && sectionIds.Contains(e.SectionId.Value));

        if (!includeHistory)
            equipment = equipment.Where(e => e.Status != EquipmentOperationalStatus.Retired);

        var todayUtcMidnight = DateTime.SpecifyKind(clock.UtcNow.UtcDateTime.Date, DateTimeKind.Utc);
        return equipment.Select(e => new EquipmentReportRow
        {
            Id = e.Id,
            Code = e.Code,
            InstrumentType = e.InstrumentType,
            Manufacturer = e.ManufacturerName,
            Location = e.Location,
            SectionId = e.SectionId,
            Laboratory = e.Section != null ? e.Section.Name : null,
            Status = e.Status,
            LastCalibratedOn = e.LastCalibratedOn,
            CalibrationDueDate = e.CalibrationDueDate,
            IsCalibrationOverdue = e.CalibrationDueDate.HasValue && e.CalibrationDueDate.Value < todayUtcMidnight,
        });
    }
}
