namespace MicroLIMS.Domain.Entities.Reports;

public class ReportShare
{
    public int Id { get; set; }
    public int ReportId { get; set; }
    public SavedReport? Report { get; set; }
    public int? SectionId { get; set; }
    public DocumentSection? Section { get; set; }
}
