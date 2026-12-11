namespace MicroLIMS.Domain.Entities.Reports;

public class SavedReport : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int OwnerUserId { get; set; }
    public User? Owner { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Dataset { get; set; } = string.Empty;
    public string SpecJson { get; set; } = "{}";
    public DateTime CreatedAtUtc { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
    public ICollection<ReportShare> Shares { get; set; } = new List<ReportShare>();
    public ICollection<ReportSchedule> Schedules { get; set; } = new List<ReportSchedule>();
}
