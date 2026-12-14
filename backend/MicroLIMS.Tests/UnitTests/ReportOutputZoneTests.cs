using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportOutputZoneTests
{
    private static readonly TimeZoneInfo Zone = TimeZoneInfo.CreateCustomTimeZone("Test", TimeSpan.FromHours(2), "Test", "Test");
    private static readonly DateTime Instant = new(2026, 12, 11, 23, 10, 21, DateTimeKind.Utc);

    private static Dictionary<string, string> Fields(string csv)
    {
        var lines = csv.TrimEnd().Split(Environment.NewLine);
        return lines[0].Split(',').Zip(lines[1].Split(',')).ToDictionary(x => x.First, x => x.Second);
    }

    [Fact, Trait("Requirement", "FS-RPT-003")]
    public void Results_export_converts_both_entry_columns_and_approval()
    {
        var row = new ResultRecordResponse
        {
            ReferenceNumber = "Sample", SubjectName = "Lot", TestCode = "T", TestDisplayName = "Test",
            ReportedValue = "1", ResultEnteredByName = "Analyst", ResultEnteredAt = Instant, ApprovedAt = Instant.AddMinutes(4)
        };
        var cells = Fields(ReportingController.BuildCsv([row], Zone));
        Assert.Equal("12 Dec 2026 01:10 +02:00", cells["Date/Time"]);
        Assert.Equal("2026-12-12 01:10:21 +02:00", cells["Entered At"]);
        Assert.Equal("2026-12-12 01:14:21 +02:00", cells["Approved At"]);
    }

    [Fact, Trait("Requirement", "FS-RPT-003")]
    public void Media_export_converts_approval_completion_and_read_times()
    {
        var row = new MediaGptExportRowDto("lot", "media", Instant, Instant, "", true, "", null, Instant,
            "", "", null, Instant.AddMinutes(1), "", null, null, null, "", null, null, null, null, null,
            null, null, null, null, null, null, Instant.AddMinutes(2));
        var cells = Fields(ReportingController.BuildMediaGptCsv([row], Zone));
        Assert.Equal("2026-12-12 01:10 +02:00", cells["Approved At"]);
        Assert.Equal("2026-12-12 01:11 +02:00", cells["Evaluation Completed At"]);
        Assert.Equal("2026-12-12 01:12 +02:00", cells["Read At"]);
        // PreparedAt is an instant: the lab calendar day, as on the PDF report.
        Assert.Equal("2026-12-12", cells["Prepared Date"]);
    }

    [Fact, Trait("Requirement", "FS-RPT-003")]
    public void Reference_strain_export_converts_approval_and_preparation_times()
    {
        var row = new ReferenceStrainExportRowDto("", null, "", "", "", "", Instant, Instant, Instant,
            1, 1, "", "", false, "", null, Instant, 0, 0, 0, 0);
        var cells = Fields(ReportingController.BuildReferenceStrainCsv([row], Zone));
        Assert.Equal("2026-12-12 01:10 +02:00", cells["Approved At"]);
        Assert.Equal("2026-12-12", cells["Prepared Date"]);
    }

    [Fact, Trait("Requirement", "FS-MED-005")]
    public void Challenge_source_displays_the_thaw_in_lab_time()
    {
        var challenge = new MediaEvaluationChallenge { Cryovial = new() { Code = "V1" }, ThawEvent = new() { ThawedAt = Instant } };
        Assert.Equal("Cryovial V1, vial thawed 12-Dec-2026 01:10 +02:00", MediaGptReportService.StrainSource(challenge, Zone));
    }
}
