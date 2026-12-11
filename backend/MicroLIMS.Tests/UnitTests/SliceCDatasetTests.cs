using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SliceCDatasetTests
{
    private static readonly DateTimeOffset FixedNow = new(2026, 12, 9, 12, 0, 0, TimeSpan.Zero);

    private sealed class FakeClock(DateTimeOffset utcNow) : ILabClock
    {
        public DateTimeOffset UtcNow => utcNow;
        public TimeZoneInfo LabTimeZone => TimeZoneInfo.Utc;
        public DateTime ToLabLocal(DateTime utcDateTime) => DateTime.SpecifyKind(utcDateTime, DateTimeKind.Utc);
        public DateOnly LabToday => DateOnly.FromDateTime(utcNow.UtcDateTime);
    }

    private static MicroLimsDbContext NewInMemoryDb(string name) => new(
        new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(name)
            .Options);

    [Fact]
    [Trait("Requirement", "FS-RPT-023")]
    public void Registry_contains_quality_dataset_with_expected_fields_and_omits_source()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var clock = new FakeClock(FixedNow);
        var registry = new ReportDatasetRegistry(
        [
            new ResultsDataset(db),
            new MediaDataset(db),
            new EquipmentDataset(db, clock),
            new StockDataset(db, clock),
            new QualityRecordsDataset(db)
        ]);

        var quality = registry.Resolve("quality");
        Assert.Equal("number", quality.StableSortKey);
        Assert.Equal(["number", "type"], quality.StableSortKeys);
        Assert.Equal("historyState", quality.HistoryFieldKey);
        Assert.Null(quality.TestFieldKey);
        Assert.Equal(
            ["causeCategory", "classification", "closedAtUtc", "dueDate", "historyState", "laboratory", "number", "raisedAtUtc", "sectionId", "status", "type"],
            quality.Fields.Select(f => f.Key).OrderBy(k => k).ToArray());
        Assert.DoesNotContain(quality.Fields, f => f.Key == "source");
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-023")]
    public void Postgres_provider_translates_quality_dataset_union_grouping_filters_and_history_to_sql()
    {
        using var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseNpgsql("Host=localhost;Database=unused").Options);
        var clock = new FakeClock(FixedNow);
        IReportDataset dataset = new QualityRecordsDataset(db);

        var flatSql = dataset.Compile(new ReportPrincipal(7, [11]), new ReportSpec
        {
            Dataset = "quality",
            Columns = ["type", "number", "status", "classification", "laboratory", "raisedAtUtc", "dueDate", "closedAtUtc", "causeCategory"],
            IncludeHistory = true,
            Filters =
            [
                new("type", ReportOperator.In, ["Oos", "Deviation"]),
                new("status", ReportOperator.Neq, ["Closed"])
            ]
        }, clock).Query.ToQueryString();

        Assert.Contains("UNION ALL", flatSql);
        Assert.Single(Regex.Matches(flatSql, @"FROM ""OosInvestigations"""));
        Assert.Single(Regex.Matches(flatSql, @"FROM ""QualityRecords"""));
        Assert.Contains("QualityRecordSteps", flatSql);
        Assert.Contains("OosCauseCategories", flatSql);
        Assert.Contains("QualityClassifications", flatSql);
        Assert.Matches(@"""OosInvestigations""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", flatSql);
        Assert.Matches(@"""QualityRecords""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s+IS NULL\s+OR\s+[^\r\n]*""SectionId""\s*=\s*ANY\s*\(@", flatSql);
        Assert.Matches(@"ORDER BY\b[^\r\n]*""Number""[^\r\n]*""Type""", flatSql);
        Assert.Contains("@", flatSql);

        var groupedSql = dataset.Compile(new ReportPrincipal(7, [11]), new ReportSpec
        {
            Dataset = "quality",
            GroupBy = ["type"],
            Aggregates = [new("number", ReportFunction.Count)],
            IncludeHistory = true
        }, clock).Query.ToQueryString();

        Assert.Contains("GROUP BY", groupedSql);
        Assert.Contains("UNION ALL", groupedSql);
        Assert.Single(Regex.Matches(groupedSql, @"FROM ""OosInvestigations"""));
        Assert.Single(Regex.Matches(groupedSql, @"FROM ""QualityRecords"""));
        Assert.Contains("count(", groupedSql, StringComparison.OrdinalIgnoreCase);
        Assert.Matches(@"""OosInvestigations""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s*=\s*ANY\s*\(@", groupedSql);
        Assert.Matches(@"""QualityRecords""[\s\S]*\bWHERE\b[\s\S]*""SectionId""\s+IS NULL\s+OR\s+[^\r\n]*""SectionId""\s*=\s*ANY\s*\(@", groupedSql);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-023")]
    public void Quality_dataset_maps_every_enum_value_unknown_fallbacks_fields_and_stable_sort()
    {
        var dbName = Guid.NewGuid().ToString("N");
        var closedAt = FixedNow.UtcDateTime.AddHours(-2);
        const int viewerUserId = 101;

        using (var arrangeDb = NewInMemoryDb(dbName))
        {
            var secA = new DocumentSection { Id = 10, Name = "Microbiology" };
            arrangeDb.DocumentSections.Add(secA);

            var pQualView = new Permission { Id = 1, Code = PermissionConstants.QualityView };
            var pOosView = new Permission { Id = 2, Code = PermissionConstants.OosView };
            arrangeDb.Permissions.AddRange(pQualView, pOosView);

            var role = new Role { Id = 1, Name = "Reviewer", Type = RoleType.Reviewer, IsActive = true };
            arrangeDb.Roles.Add(role);
            arrangeDb.RolePermissions.AddRange(
                new RolePermission { Id = 1, RoleId = role.Id, PermissionId = pQualView.Id, Permission = pQualView },
                new RolePermission { Id = 2, RoleId = role.Id, PermissionId = pOosView.Id, Permission = pOosView });
            arrangeDb.Users.Add(new User
            {
                Id = viewerUserId, FullName = "Reviewer", Username = "rev", PasswordHash = "h",
                RoleId = role.Id, Role = role, IsActive = true
            });

            var major = new QualityClassification { Id = 2, Name = "Major", Order = 2, IsActive = true };
            var equipCause = new OosCauseCategory { Id = 2, Name = "Equipment", IsActive = true };
            arrangeDb.QualityClassifications.Add(major);
            arrangeDb.OosCauseCategories.Add(equipCause);

            var sample = new Sample { Id = 1, ReferenceNumber = "S-1", Category = SampleCategory.FinishedProduct, Status = SampleStatus.UnderApproval };
            arrangeDb.Samples.Add(sample);

            var nextOosId = 1;
            void AddOos(string number, OosInvestigationKind kind, OosInvestigationStatus status, int? causeId = null, DateOnly? due = null, DateTime? concluded = null) =>
                arrangeDb.OosInvestigations.Add(new OosInvestigation
                {
                    Id = nextOosId++, Number = number, Kind = kind, Status = status,
                    SampleId = sample.Id, SectionId = secA.Id,
                    OpenedAtUtc = FixedNow.UtcDateTime.AddDays(-1), OpenedByUserId = viewerUserId,
                    DueDate = due, ConcludedAtUtc = concluded, RootCauseCategoryId = causeId
                });

            foreach (var kind in Enum.GetValues<OosInvestigationKind>())
                AddOos($"OOS-KIND-{kind}", kind, OosInvestigationStatus.PhaseOne);
            AddOos("OOS-KIND-UNK", (OosInvestigationKind)999, OosInvestigationStatus.PhaseOne);

            foreach (var status in Enum.GetValues<OosInvestigationStatus>())
                AddOos($"OOS-STAT-{status}", OosInvestigationKind.Oos, status,
                    causeId: status == OosInvestigationStatus.Concluded ? 2 : null,
                    due: status == OosInvestigationStatus.Concluded ? new DateOnly(2026, 12, 15) : null,
                    concluded: status == OosInvestigationStatus.Concluded ? closedAt : null);
            AddOos("OOS-STAT-UNK", OosInvestigationKind.Oos, (OosInvestigationStatus)999);

            AddOos("TIE-0001", OosInvestigationKind.Oos, OosInvestigationStatus.PhaseOne);

            var nextQrId = 1;
            var nextStepId = 1;
            void AddQr(
                string number, QualityRecordType type, int? sectionId = 10, int? classificationId = null,
                bool isCancelled = false, DateOnly? due = null,
                DeviationDetail? dev = null, CapaDetail? capa = null, ChangeControlDetail? cc = null, ComplaintDetail? cmp = null,
                QualityStepKind? closedStepKind = null)
            {
                var id = nextQrId++;
                var qr = new QualityRecord
                {
                    Id = id, Number = number, Type = type, SectionId = sectionId,
                    ClassificationId = classificationId, RaisedByUserId = viewerUserId, OwnerUserId = viewerUserId,
                    RaisedAtUtc = FixedNow.UtcDateTime.AddDays(-1), DueDate = due, IsCancelled = isCancelled,
                    DeviationDetail = dev, CapaDetail = capa, ChangeControlDetail = cc, ComplaintDetail = cmp,
                    Steps = closedStepKind is { } stepKind
                        ? [new QualityRecordStep { Id = nextStepId++, RecordId = id, Kind = stepKind, SignedByUserId = viewerUserId, SignedAtUtc = closedAt, SignatureId = 1 }]
                        : []
                };
                if (dev is not null) dev.RecordId = id;
                if (capa is not null) capa.RecordId = id;
                if (cc is not null) cc.RecordId = id;
                if (cmp is not null) cmp.RecordId = id;
                arrangeDb.QualityRecords.Add(qr);
            }

            foreach (var type in Enum.GetValues<QualityRecordType>())
            {
                switch (type)
                {
                    case QualityRecordType.Deviation:
                        AddQr($"QR-TYPE-{type}", type, dev: new DeviationDetail { Status = QualityDeviationStatus.Raised, ImmediateAction = "Act" });
                        break;
                    case QualityRecordType.Capa:
                        AddQr($"QR-TYPE-{type}", type, sectionId: null, capa: new CapaDetail { Status = CapaStatus.Plan });
                        break;
                    case QualityRecordType.ChangeControl:
                        AddQr($"QR-TYPE-{type}", type, cc: new ChangeControlDetail { Status = ChangeControlStatus.Proposed, Reason = "R" });
                        break;
                    case QualityRecordType.Complaint:
                        AddQr($"QR-TYPE-{type}", type, cmp: new ComplaintDetail { Status = ComplaintStatus.Received, Source = "S", ReceivedOn = new DateOnly(2026, 12, 8), ComplaintText = "T" });
                        break;
                }
            }
            AddQr("QR-TYPE-UNK", (QualityRecordType)999);

            foreach (var s in Enum.GetValues<QualityDeviationStatus>())
                AddQr($"DEV-STAT-{s}", QualityRecordType.Deviation,
                    classificationId: s == QualityDeviationStatus.Closed ? 2 : null,
                    due: s == QualityDeviationStatus.Closed ? new DateOnly(2026, 12, 20) : null,
                    dev: new DeviationDetail { Status = s, RootCauseCategoryId = s == QualityDeviationStatus.Closed ? 2 : null, ImmediateAction = "Act" },
                    closedStepKind: s == QualityDeviationStatus.Closed ? QualityStepKind.DeviationClosed : null);
            AddQr("DEV-STAT-UNK", QualityRecordType.Deviation,
                dev: new DeviationDetail { Status = (QualityDeviationStatus)999, ImmediateAction = "Act" });

            foreach (var s in Enum.GetValues<CapaStatus>())
                AddQr($"CAPA-STAT-{s}", QualityRecordType.Capa, capa: new CapaDetail { Status = s });
            AddQr("CAPA-STAT-UNK", QualityRecordType.Capa, capa: new CapaDetail { Status = (CapaStatus)999 });

            foreach (var s in Enum.GetValues<ChangeControlStatus>())
                AddQr($"CC-STAT-{s}", QualityRecordType.ChangeControl, cc: new ChangeControlDetail { Status = s, Reason = "R" });
            AddQr("CC-STAT-UNK", QualityRecordType.ChangeControl, cc: new ChangeControlDetail { Status = (ChangeControlStatus)999, Reason = "R" });

            foreach (var s in Enum.GetValues<ComplaintStatus>())
                AddQr($"CMP-STAT-{s}", QualityRecordType.Complaint,
                    cmp: new ComplaintDetail { Status = s, Source = "S", ReceivedOn = new DateOnly(2026, 12, 8), ComplaintText = "T" });
            AddQr("CMP-STAT-UNK", QualityRecordType.Complaint,
                cmp: new ComplaintDetail { Status = (ComplaintStatus)999, Source = "S", ReceivedOn = new DateOnly(2026, 12, 8), ComplaintText = "T" });

            AddQr("QR-CANCELLED", QualityRecordType.Complaint, isCancelled: true,
                cmp: new ComplaintDetail { Status = ComplaintStatus.Closed, Source = "S", ReceivedOn = new DateOnly(2026, 12, 8), ComplaintText = "T" },
                closedStepKind: QualityStepKind.ComplaintClosed);

            AddQr("TIE-0001", QualityRecordType.Deviation,
                dev: new DeviationDetail { Status = QualityDeviationStatus.Raised, ImmediateAction = "Act" });

            arrangeDb.SaveChanges();
        }

        using var actDb = NewInMemoryDb(dbName);
        var dataset = new QualityRecordsDataset(actDb);
        var principal = new ReportPrincipal(viewerUserId, null);

        var currentRows = dataset.Query(principal, includeHistory: false).ToList();
        var allRows = dataset.Query(principal, includeHistory: true).ToList();
        Assert.Empty(actDb.ChangeTracker.Entries());

        Assert.DoesNotContain(currentRows, r => r.Number == "QR-CANCELLED");
        var cancelledRow = Assert.Single(allRows, r => r.Number == "QR-CANCELLED");
        Assert.Equal(QualityHistoryState.Cancelled, cancelledRow.HistoryState);
        Assert.Equal("Cancelled", cancelledRow.Status);
        Assert.Null(cancelledRow.ClosedAtUtc);

        var byNumber = allRows.Where(r => r.Number != "TIE-0001").ToDictionary(r => r.Number);

        foreach (var kind in Enum.GetValues<OosInvestigationKind>())
            Assert.Equal(kind.ToString(), byNumber[$"OOS-KIND-{kind}"].Type.ToString());
        Assert.Equal(QualityReportRecordType.Unknown, byNumber["OOS-KIND-UNK"].Type);

        foreach (var status in Enum.GetValues<OosInvestigationStatus>())
            Assert.Equal(status.ToString(), byNumber[$"OOS-STAT-{status}"].Status);
        Assert.Equal("Unknown", byNumber["OOS-STAT-UNK"].Status);

        foreach (var type in Enum.GetValues<QualityRecordType>())
            Assert.Equal(type.ToString(), byNumber[$"QR-TYPE-{type}"].Type.ToString());
        Assert.Equal(QualityReportRecordType.Unknown, byNumber["QR-TYPE-UNK"].Type);
        Assert.Equal("Unknown", byNumber["QR-TYPE-UNK"].Status);

        foreach (var s in Enum.GetValues<QualityDeviationStatus>())
            Assert.Equal(s.ToString(), byNumber[$"DEV-STAT-{s}"].Status);
        Assert.Equal("Unknown", byNumber["DEV-STAT-UNK"].Status);

        foreach (var s in Enum.GetValues<CapaStatus>())
            Assert.Equal(s.ToString(), byNumber[$"CAPA-STAT-{s}"].Status);
        Assert.Equal("Unknown", byNumber["CAPA-STAT-UNK"].Status);

        foreach (var s in Enum.GetValues<ChangeControlStatus>())
            Assert.Equal(s.ToString(), byNumber[$"CC-STAT-{s}"].Status);
        Assert.Equal("Unknown", byNumber["CC-STAT-UNK"].Status);

        foreach (var s in Enum.GetValues<ComplaintStatus>())
            Assert.Equal(s.ToString(), byNumber[$"CMP-STAT-{s}"].Status);
        Assert.Equal("Unknown", byNumber["CMP-STAT-UNK"].Status);

        var devClosed = byNumber[$"DEV-STAT-{QualityDeviationStatus.Closed}"];
        Assert.Equal("Major", devClosed.Classification);
        Assert.Equal("Microbiology", devClosed.Laboratory);
        Assert.Equal(closedAt, devClosed.ClosedAtUtc);
        Assert.Equal("Equipment", devClosed.CauseCategory);
        Assert.Equal(new DateOnly(2026, 12, 20), devClosed.DueDate);

        var oosConcluded = byNumber[$"OOS-STAT-{OosInvestigationStatus.Concluded}"];
        Assert.Null(oosConcluded.Classification);
        Assert.Equal("Microbiology", oosConcluded.Laboratory);
        Assert.Equal(closedAt, oosConcluded.ClosedAtUtc);
        Assert.Equal("Equipment", oosConcluded.CauseCategory);
        Assert.Equal(new DateOnly(2026, 12, 15), oosConcluded.DueDate);

        var siteWideCapa = byNumber[$"QR-TYPE-{QualityRecordType.Capa}"];
        Assert.Null(siteWideCapa.SectionId);
        Assert.Null(siteWideCapa.Laboratory);

        var compiledTieRows = ((IReportDataset)dataset).Compile(principal, new ReportSpec
        {
            Dataset = "quality",
            Columns = ["number", "type"],
            Filters = [new("number", ReportOperator.Eq, ["TIE-0001"])]
        }, new FakeClock(FixedNow)).Query.ToList();
        Assert.Equal(2, compiledTieRows.Count);
        Assert.Equal(QualityReportRecordType.Oos, compiledTieRows[0][1]);
        Assert.Equal(QualityReportRecordType.Deviation, compiledTieRows[1][1]);
    }
}
