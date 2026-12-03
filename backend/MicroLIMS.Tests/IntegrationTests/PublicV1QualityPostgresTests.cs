using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

public sealed partial class PublicV1PostgresTests
{
    [PostgresFact]
    public async Task Quality_lists_project_structured_fields_and_scope_by_resource_and_section()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary.AddDays(-1));
        var investigationNumber = Tag();
        var deviationNumber = Tag();
        var capaNumber = Tag();
        var testCode = Tag();
        var classification = Tag();
        string sampleNumber;
        string labName;
        int labId;
        int otherId;
        await using (var db = fixture.CreateDbContext(clock))
        {
            var (lab, other) = await AddSectionsAsync(db);
            (labId, otherId, labName) = (lab.Id, other.Id, lab.Name);
            var sample = await NewSampleAsync(db, labId, Boundary.AddDays(-1).UtcDateTime);
            sampleNumber = sample.ReferenceNumber;
            var order = new TestOrder { SectionId = labId, TestCode = testCode };
            sample.TestOrders.Add(order);
            db.Samples.Add(sample);
            var qualityClass = new QualityClassification { Name = classification, IsActive = true };
            db.QualityClassifications.Add(qualityClass);
            await db.SaveChangesAsync();

            db.OosInvestigations.Add(new OosInvestigation
            {
                Number = investigationNumber, SampleId = sample.Id, SectionId = labId,
                OpenedAtUtc = clock.GetUtcNow().UtcDateTime, OpenedByUserId = sample.ReceivedByUserId,
                TemplateSnapshotJson = "{}", Status = OosInvestigationStatus.PhaseTwo,
                RootCauseDescription = "private cause",
                Results = [new() { TestOrderId = order.Id, AddedAtUtc = Boundary.UtcDateTime, ResultSummaryAtOpening = "private result" }]
            });
            var deviation = new QualityRecord
            {
                Number = deviationNumber, SectionId = labId, Type = QualityRecordType.Deviation,
                Title = "private title", Description = "private description", RaisedByUserId = sample.ReceivedByUserId,
                RaisedAtUtc = clock.GetUtcNow().UtcDateTime, ClassificationId = qualityClass.Id,
                DeviationDetail = new() { OccurredAtUtc = clock.GetUtcNow().UtcDateTime, Status = QualityDeviationStatus.Raised }
            };
            db.QualityRecords.AddRange(deviation, new QualityRecord
            {
                Number = capaNumber, SectionId = labId, Type = QualityRecordType.Capa,
                RaisedAtUtc = Boundary.UtcDateTime, RaisedByUserId = sample.ReceivedByUserId,
                CapaDetail = new() { Status = CapaStatus.Plan }
            });
            await db.SaveChangesAsync();
        }

        clock.SetUtcNow(Boundary);
        await using (var db = fixture.CreateDbContext(clock))
        {
            var deviation = await db.QualityRecords.Include(r => r.DeviationDetail).SingleAsync(r => r.Number == deviationNumber);
            deviation.DeviationDetail!.Status = QualityDeviationStatus.Investigation;
            await db.SaveChangesAsync();
        }

        var reader = await KeyAsync([(PublicApiResource.Quality, labId)]);
        var otherReader = await KeyAsync([(PublicApiResource.Quality, otherId)]);
        var noQuality = await KeyAsync([(PublicApiResource.Items, null)]);
        var (app, http) = await _host.StartHostAsync(clock);
        await using var host = app;
        using var client = http;

        const string since = "changedSince=2046-12-02T12:00:00%2B02:00";
        var investigation = Assert.Single((await GetAsync<PublicPage<PublicOosInvestigation>>(http, reader,
            $"/oos-investigations?{since}")).Items);
        Assert.Equal(investigationNumber, investigation.Number);
        Assert.Equal(sampleNumber, investigation.Sample);
        Assert.Equal(testCode, Assert.Single(investigation.Tests));
        Assert.Equal(OosInvestigationStatus.PhaseTwo, investigation.Status);
        Assert.Equal(2, investigation.Phase);
        Assert.Null(investigation.Conclusion);

        var records = await GetAsync<PublicPage<PublicQualityRecord>>(http, reader,
            $"/quality-records?type=Deviation&{since}&pageSize=999");
        Assert.Equal(100, records.PageSize);
        var record = Assert.Single(records.Items);
        Assert.Equal(deviationNumber, record.Number);
        Assert.Equal("Investigation", record.Status);
        Assert.Equal(classification, record.Classification);
        Assert.Equal(labName, record.Laboratory);
        Assert.Equal(Boundary.AddDays(-1).UtcDateTime, record.RaisedAtUtc);

        foreach (var route in new[] { "/quality-records", "/oos-investigations" })
        {
            using var missing = await SendAsync(http, noQuality, route);
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
            using var wrongSection = await SendAsync(http, otherReader, $"{route}?sectionId={labId}");
            Assert.Equal(HttpStatusCode.NotFound, wrongSection.StatusCode);
            var scoped = await GetAsync<JsonElement>(http, otherReader, route);
            Assert.Empty(scoped.GetProperty("items").EnumerateArray());
        }
    }

    [PostgresFact]
    public async Task Effective_document_download_requires_file_grant_and_audits_customer_identity()
    {
        const string path = "documents/public.pdf";
        var pdf = "%PDF-1.7\ncontrolled"u8.ToArray();
        var hash = Convert.ToHexString(SHA256.HashData(pdf));
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary);
        int labId;
        int otherId;
        int revisionId;
        int fileId;
        var effective = Tag();
        var draft = Tag();
        var superseded = Tag();
        var obsolete = Tag();
        await using (var db = fixture.CreateDbContext(clock))
        {
            var (lab, other) = await AddSectionsAsync(db);
            (labId, otherId) = (lab.Id, other.Id);
            var user = fixture.SeededUserId;
            foreach (var (code, status) in new[]
                     {
                         (effective, DocumentRevisionStatus.Effective), (draft, DocumentRevisionStatus.Draft),
                         (superseded, DocumentRevisionStatus.Superseded), (obsolete, DocumentRevisionStatus.Obsolete)
                     })
            {
                var master = new DocumentMaster
                {
                    CompanyDocumentCode = code, MicroLimsDocumentId = Tag(), Title = "Controlled SOP",
                    DepartmentId = fixture.SeededDepartmentId, SectionId = labId, DocumentTypeId = fixture.SeededDocTypeId,
                    DocumentOwnerUserId = user, CreatedByUserId = user, CreatedAt = Boundary.UtcDateTime
                };
                var revision = new DocumentRevision
                {
                    DocumentMaster = master, RevisionNumber = "01", RevisionSequence = 1, RevisionStatus = status,
                    CreatedByUserId = user, CreatedAt = Boundary.UtcDateTime, EffectiveDate = Boundary.UtcDateTime
                };
                var file = new RevisionFile
                {
                    DocumentRevision = revision, FileName = "controlled.pdf", FileRole = FileRole.ControlledPdf,
                    ContentType = "application/pdf", StorageKey = path, ContentSha256 = hash, SizeBytes = pdf.Length,
                    UploadedAt = Boundary.UtcDateTime, UploadedByUserId = user
                };
                db.RevisionFiles.Add(file);
                await db.SaveChangesAsync();
                master.CurrentEffectiveRevisionId = revision.Id;
                revision.ControlledPdfFileId = file.Id;
                await db.SaveChangesAsync();
            }

            var identity = await db.DocumentRevisions.AsNoTracking().Where(r => r.DocumentMaster.CompanyDocumentCode == effective)
                .Select(r => new { r.Id, FileId = r.ControlledPdfFileId!.Value }).SingleAsync();
            (revisionId, fileId) = (identity.Id, identity.FileId);
        }

        var reader = await KeyAsync([(PublicApiResource.Documents, labId)]);
        var wrongSection = await KeyAsync([(PublicApiResource.Documents, otherId), (PublicApiResource.DocumentFiles, otherId)]);
        var customer = await KeyAsync([(PublicApiResource.DocumentFiles, labId)], ServiceAccountType.Customer);
        var overgrantedCustomer = await KeyAsync(
            [(PublicApiResource.Documents, labId), (PublicApiResource.Quality, labId), (PublicApiResource.Kpis, labId)],
            ServiceAccountType.Customer);
        var ungranted = await KeyAsync([(PublicApiResource.Samples, null)], ServiceAccountType.Customer);
        var (app, http) = await _host.StartHostAsync(clock, configureServices: services =>
            services.Replace(ServiceDescriptor.Singleton<IFileStorageService>(new ReadOnlyArchive(path, pdf))));
        await using var host = app;
        using var client = http;

        var listing = await GetAsync<PublicPage<PublicDocument>>(http, reader,
            "/documents?changedSince=2046-12-02T10:00:00Z");
        Assert.Equal(new PublicDocument(effective, "Controlled SOP", "01", Boundary.UtcDateTime), Assert.Single(listing.Items));
        foreach (var key in new[] { customer, overgrantedCustomer })
        foreach (var route in new[] { "/documents", "/quality-records", "/oos-investigations", $"/kpis?month=2046-12&sectionId={labId}" })
        {
            using var denied = await SendAsync(http, key, route);
            Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        }

        foreach (var (key, route) in new[]
                 {
                     (wrongSection, $"/documents?sectionId={labId}"), (wrongSection, $"/documents/{effective}/file"),
                     (reader, $"/documents/{effective}/file"), (ungranted, $"/documents/{effective}/file"),
                     (customer, $"/documents/{draft}/file"), (customer, $"/documents/{superseded}/file"),
                     (customer, $"/documents/{obsolete}/file")
                 })
        {
            using var denied = await SendAsync(http, key, route);
            Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        }

        using var downloaded = await SendAsync(http, customer, $"/documents/{effective}/file");
        Assert.Equal(HttpStatusCode.OK, downloaded.StatusCode);
        Assert.Equal("application/pdf", downloaded.Content.Headers.ContentType?.MediaType);
        Assert.Equal(pdf, await downloaded.Content.ReadAsByteArrayAsync());

        await using var assertion = fixture.CreateDbContext();
        var log = Assert.Single(await assertion.DataExportLogs.AsNoTracking()
            .Where(l => l.ExportType == "PublicApiV1Document" && l.UserName == $"IntegrationClient:{customer.ClientId}").ToListAsync());
        Assert.Equal(0, log.UserId);
        Assert.Equal($"IntegrationClient:{customer.ClientId}", log.UserName);
        Assert.Equal(Boundary.UtcDateTime, log.ExportedAt);
        Assert.Equal(1, log.RowCount);
        using var metadata = JsonDocument.Parse(log.FilterJson);
        Assert.Equal(effective, metadata.RootElement.GetProperty("code").GetString());
        Assert.Equal(customer.Id, metadata.RootElement.GetProperty("KeyId").GetInt32());
        Assert.Equal(revisionId, metadata.RootElement.GetProperty("revisionId").GetInt32());
        Assert.Equal(fileId, metadata.RootElement.GetProperty("fileId").GetInt32());
        Assert.Equal(hash, metadata.RootElement.GetProperty("contentSha256").GetString());
    }

    [PostgresFact]
    public async Task Kpis_match_dashboard_for_the_same_month_and_laboratory()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary);
        int labId;
        int otherId;
        await using (var db = fixture.CreateDbContext(clock))
        {
            var (lab, other) = await AddSectionsAsync(db);
            (labId, otherId) = (lab.Id, other.Id);
            foreach (var (id, hours) in new[] { (labId, 12), (otherId, 4) })
            {
                var sample = await NewSampleAsync(db, id, Boundary.AddHours(-hours).UtcDateTime);
                sample.Status = SampleStatus.Approved;
                sample.ApprovedAt = Boundary.UtcDateTime;
                sample.ApprovalDecision = ApprovalDecision.Approve;
                sample.TestOrders.Add(new TestOrder { SectionId = id, TestCode = Tag(), Status = ApprovalStatus.Approved });
                db.Samples.Add(sample);
                await db.SaveChangesAsync();
                db.SampleSectionSignoffs.Add(new SampleSectionSignoff
                {
                    SampleId = sample.Id, SectionId = id, Status = SectionSignoffStatus.Approved,
                    ApprovedAt = Boundary.UtcDateTime, ApprovalDecision = ApprovalDecision.Approve
                });
                await db.SaveChangesAsync();
            }
        }

        var reader = await KeyAsync([(PublicApiResource.Kpis, labId)]);
        var noKpis = await KeyAsync([(PublicApiResource.Quality, labId)]);
        var (app, http) = await _host.StartHostAsync(clock);
        await using var host = app;
        using var client = http;

        var route = $"/kpis?month=2046-12&sectionId={labId}";
        using var missing = await SendAsync(http, noKpis, route);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using var wrongSection = await SendAsync(http, reader, $"/kpis?month=2046-12&sectionId={otherId}");
        Assert.Equal(HttpStatusCode.NotFound, wrongSection.StatusCode);
        var actual = await GetAsync<KpiDashboardDto>(http, reader, route);

        await using var assertion = fixture.CreateDbContext(clock);
        var dashboard = TestServiceFactory.KpiDashboard(assertion, clock, new StubSectionScope(_ => [labId]));
        var expected = await dashboard.GetDashboardAsync(fixture.SeededUserId, false, new DateOnly(2046, 12, 1),
            new DateOnly(2046, 12, 31), null, null, null, null);
        Assert.All(actual.Kpis, tile => Assert.Null(tile.Error));
        Assert.Equal(1, actual.Kpis.Single(tile => tile.Key == "sample-tat").Result!.N);
        Assert.True(JsonNode.DeepEquals(JsonSerializer.SerializeToNode(expected, Json), JsonSerializer.SerializeToNode(actual, Json)));
    }
}
