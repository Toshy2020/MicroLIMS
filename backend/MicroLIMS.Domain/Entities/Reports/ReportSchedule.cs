using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Reports;

public class ReportSchedule : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int ReportId { get; set; }
    public SavedReport? Report { get; set; }
    public ReportScheduleFrequency Frequency { get; set; }
    public DayOfWeek? Weekday { get; set; }
    public int? DayOfMonth { get; set; }
    public TimeOnly LocalTime { get; set; }
    public bool IsActive { get; set; } = true;
    public int ConsecutiveFailures { get; set; }
    public DateTime? PausedAtUtc { get; set; }
    public DateTime NextRunAtUtc { get; set; }
    public DateTime? LastRunAtUtc { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
    public ICollection<ReportScheduleRecipient> Recipients { get; set; } = new List<ReportScheduleRecipient>();
}
