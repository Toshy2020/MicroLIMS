namespace MicroLIMS.Domain.Entities.Reports;

public class ReportScheduleRecipient
{
    public int Id { get; set; }
    public int ScheduleId { get; set; }
    public ReportSchedule? Schedule { get; set; }
    public int? UserId { get; set; }
    public User? User { get; set; }
    public int? SectionId { get; set; }
    public DocumentSection? Section { get; set; }
}
