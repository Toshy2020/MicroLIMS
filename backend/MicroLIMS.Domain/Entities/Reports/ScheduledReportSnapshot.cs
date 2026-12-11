namespace MicroLIMS.Domain.Entities.Reports;

public class ScheduledReportSnapshot
{
    public int Id { get; set; }
    public int? ReportId { get; set; }
    public SavedReport? Report { get; set; }
    public int? ScheduleId { get; set; }
    public ReportSchedule? Schedule { get; set; }
    public string ReportName { get; set; } = string.Empty;
    public string Dataset { get; set; } = string.Empty;
    public int OwnerUserId { get; set; }
    public User? Owner { get; set; }
    public int[] RecipientUserIds { get; set; } = [];
    public int[] RecipientSectionIds { get; set; } = [];
    public DateTime RunAtUtc { get; set; }
    public string SpecJson { get; set; } = "{}";
    public byte[] RowsJson { get; set; } = [];
    public int RowCount { get; set; }
    public string RowsSha256 { get; set; } = string.Empty;
}
