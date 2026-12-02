using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Json;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed partial class PublicV1PostgresTests(PostgresTestFixture fixture)
{
    private const string Prefix = "/api/public/v1";
    private static readonly DateTimeOffset Boundary = new(2046, 12, 2, 10, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly ErpClientAndSchemaPostgresTests _host = new(fixture);

    static PublicV1PostgresTests() => ApiJsonOptions.Configure(Json);

    [PostgresFact]
    public async Task Samples_and_items_return_content_and_apply_inclusive_utc_changed_since_and_paging()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary.AddSeconds(-1));
        string batch = Tag();
        string beforeCode = Tag();
        string atCode = Tag();
        string afterCode = Tag();
        string atNumber;
        string afterNumber;
        int sectionId;
        int otherSectionId;
        await using (var db = fixture.CreateDbContext(clock))
        {
            var (section, other) = await AddSectionsAsync(db);
            (sectionId, otherSectionId) = (section.Id, other.Id);
            var before = new Item { Code = beforeCode, Name = "Before", Category = SampleCategory.FinishedProduct };
            var at = new Item { Code = atCode, Name = "At boundary", Category = SampleCategory.FinishedProduct };
            var after = new Item { Code = afterCode, Name = "After", Category = SampleCategory.FinishedProduct, IsActive = false };

            db.Items.Add(before);
            db.Samples.Add(await NewSampleAsync(db, sectionId, Boundary.AddSeconds(-1).UtcDateTime, before, batch));
            await db.SaveChangesAsync();

            clock.SetUtcNow(Boundary);
            var sampleAt = await NewSampleAsync(db, sectionId, Boundary.UtcDateTime, at, batch);
            atNumber = sampleAt.ReferenceNumber;
            db.Items.Add(at);
            db.Samples.Add(sampleAt);
            await db.SaveChangesAsync();

            clock.SetUtcNow(Boundary.AddSeconds(1));
            var sampleAfter = await NewSampleAsync(db, sectionId, Boundary.AddSeconds(1).UtcDateTime, after, batch);
            afterNumber = sampleAfter.ReferenceNumber;
            db.Items.Add(after);
            db.Samples.AddRange(sampleAfter, await NewSampleAsync(db, otherSectionId, Boundary.UtcDateTime, at, batch));
            await db.SaveChangesAsync();
        }

        var key = await KeyAsync([(PublicApiResource.Samples, sectionId), (PublicApiResource.Items, null)]);
        var (app, http) = await _host.StartHostAsync(clock);
        await using var host = app;
        using var client = http;

        const string since = "2046-12-02T12:00:00%2B02:00";
        var page = await GetAsync<PublicPage<PublicSample>>(http, key, $"/samples?changedSince={since}&status=Received&batch={batch}&pageSize=999");
        Assert.Equal(100, page.PageSize);
        Assert.Equal(2, page.TotalCount);
        Assert.Equal([atNumber, afterNumber], page.Items.Select(s => s.Number));
        var filtered = await GetAsync<PublicPage<PublicSample>>(http, key, $"/samples?itemCode={atCode}&batch={batch}&pageSize=1");
        Assert.Equal(atNumber, Assert.Single(filtered.Items).Number);
        Assert.Equal(1, filtered.TotalCount);

        var detail = await GetAsync<PublicSample>(http, key, $"/samples/{atNumber}");
        Assert.Equal(atCode, detail.ItemCode);
        Assert.Equal("At boundary", detail.ItemName);
        Assert.Equal(batch, detail.Batch);
        Assert.Equal($"C-{atNumber}", detail.ControlNumber);
        Assert.Equal(PublicSampleCategory.FinishedProduct, detail.Category);
        Assert.Equal(PublicSampleStatus.Received, detail.Status);
        Assert.Null(detail.Decision);
        Assert.Null(detail.DecidedAtUtc);
        Assert.Null(detail.Customer);
        Assert.Equal(Boundary.UtcDateTime, detail.ReceivedAtUtc);
        Assert.Equal(DateTimeKind.Utc, detail.ReceivedAtUtc.Kind);

        var next = await GetAsync<PublicPage<PublicSample>>(http, key, $"/samples?batch={batch}&changedSince=2046-12-02T10:00:00.000001Z");
        Assert.Equal(afterNumber, Assert.Single(next.Items).Number);
        using var invalid = await SendAsync(http, key, "/samples?changedSince=2046-12-02T10:00:00");
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var items = await GetAsync<PublicPage<PublicItem>>(http, key, $"/items?changedSince={since}&pageSize=999");
        Assert.Equal(100, items.PageSize);
        Assert.DoesNotContain(items.Items, i => i.Code == beforeCode);
        Assert.Contains(new PublicItem(atCode, "At boundary", PublicSampleCategory.FinishedProduct, true), items.Items);
        Assert.Contains(new PublicItem(afterCode, "After", PublicSampleCategory.FinishedProduct, false), items.Items);
    }

    [PostgresFact]
    public async Task Missing_resources_sections_unknown_numbers_and_customer_samples_are_hidden_and_logged_once_per_call()
    {
        string number;
        int otherSectionId;
        await using (var db = fixture.CreateDbContext())
        {
            var (section, other) = await AddSectionsAsync(db);
            otherSectionId = other.Id;
            var sample = await NewSampleAsync(db, section.Id, Boundary.UtcDateTime);
            db.Samples.Add(sample);
            await db.SaveChangesAsync();
            number = sample.ReferenceNumber;
        }

        var noResource = await KeyAsync([(PublicApiResource.Items, null)]);
        var wrongSection = await KeyAsync([(PublicApiResource.Samples, otherSectionId), (PublicApiResource.Results, otherSectionId),
            (PublicApiResource.Certificates, otherSectionId)]);
        var customer = await KeyAsync([(PublicApiResource.Samples, null), (PublicApiResource.Results, null), (PublicApiResource.Certificates, null)],
            ServiceAccountType.Customer);
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary));
        await using var host = app;
        using var client = http;

        using var noList = await SendAsync(http, noResource, "/samples");
        Assert.Equal(HttpStatusCode.NotFound, noList.StatusCode);
        foreach (var key in new[] { noResource, wrongSection, customer })
        {
            using var unknown = await SendAsync(http, key, "/samples/UNKNOWN");
            Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
            var unknownBody = await unknown.Content.ReadAsStringAsync();
            foreach (var route in new[] { $"/samples/{number}", $"/samples/{number}/results", $"/samples/{number}/certificate" })
            {
                using var denied = await SendAsync(http, key, route);
                Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
                Assert.Equal(unknownBody, await denied.Content.ReadAsStringAsync());
            }
        }
        Assert.Empty((await GetAsync<PublicPage<PublicSample>>(http, customer, "/samples")).Items);
        Assert.Empty((await GetAsync<PublicPage<PublicSample>>(http, wrongSection, "/samples")).Items);

        await using var assertion = fixture.CreateDbContext();
        foreach (var (key, accepted) in new[] { (noResource, false), (wrongSection, true), (customer, true) })
        {
            var logs = await assertion.ApiAccessLogEntries.AsNoTracking().Where(a => a.ClientId == key.ClientId)
                .OrderBy(a => a.Id).ToListAsync();
            Assert.Equal(5, logs.Count);
            Assert.Equal(5, logs.Select(a => a.Path).Distinct().Count());
            Assert.Equal(4 + (accepted ? 0 : 1), logs.Count(a => a.StatusCode == 404 && a.ResultCount == null));
            if (accepted) Assert.Equal(0, Assert.Single(logs, a => a.StatusCode == 200).ResultCount);
        }
    }

    [PostgresFact]
    public async Task Partially_decided_sample_returns_only_approved_sections()
    {
        var sample = await AddResultsAsync();
        var all = await KeyAsync([(PublicApiResource.Results, null)]);
        var otherSection = await KeyAsync([(PublicApiResource.Results, sample.OtherSectionId)]);
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary));
        await using var host = app;
        using var client = http;

        var result = Assert.Single(await GetAsync<List<PublicResult>>(http, all, $"/samples/{sample.Number}/results"));
        Assert.Equal(new PublicResult(sample.TestName, "<1", "CFU/g", "100", PublicResultConformance.Conforms), result);
        Assert.Empty(await GetAsync<List<PublicResult>>(http, otherSection, $"/samples/{sample.Number}/results"));
        using var denied = await SendAsync(http, all, $"/samples/{sample.Number}");
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
    }

    [PostgresFact]
    public async Task Invalidated_results_are_never_returned()
    {
        var sample = await AddResultsAsync(invalidateOrder: true);
        var key = await KeyAsync([(PublicApiResource.Results, null)]);
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary));
        await using var host = app;
        using var client = http;

        Assert.Empty(await GetAsync<List<PublicResult>>(http, key, $"/samples/{sample.Number}/results"));
    }

    [PostgresFact]
    public async Task Certificate_returns_archive_bytes_and_sha256_and_writes_an_attributable_export_log()
    {
        const string storagePath = "archives/test.pdf";
        var bytes = "%PDF-1.7\narchived"u8.ToArray();
        var hash = Convert.ToHexString(SHA256.HashData(bytes));
        string number;
        int archiveId;
        int sectionId;
        int customerId;
        await using (var db = fixture.CreateDbContext())
        {
            var (section, other) = await AddSectionsAsync(db);
            sectionId = section.Id;
            var sample = await NewSampleAsync(db, sectionId, Boundary.AddHours(-1).UtcDateTime);
            var owner = new Customer { Code = Tag().ToUpperInvariant(), Name = "Legacy certificate customer" };
            db.Customers.Add(owner);
            await db.SaveChangesAsync();
            customerId = owner.Id;
            sample.CustomerId = customerId;
            sample.Status = SampleStatus.Approved;
            sample.ApprovedAt = Boundary.UtcDateTime;
            sample.ApprovedByUserId = sample.ReceivedByUserId;
            sample.ApprovalDecision = ApprovalDecision.Approve;
            sample.TestOrders.Add(new TestOrder { SectionId = other.Id, TestCode = Tag(), Status = ApprovalStatus.Approved });
            db.Samples.Add(sample);
            await db.SaveChangesAsync();
            number = sample.ReferenceNumber;
            var record = new ArchivedRecord
            {
                EntityType = ReviewEntityTypes.Sample, EntityId = sample.Id, DocumentId = number, FileName = "certificate.pdf",
                StoragePath = storagePath, SizeBytes = bytes.Length, ContentSha256 = hash, Reason = "Sample Approve",
                GeneratedByUserId = sample.ReceivedByUserId, GeneratedByNameSnapshot = "Approver", GeneratedAt = Boundary.UtcDateTime
            };
            db.ArchivedRecords.Add(record);
            await db.SaveChangesAsync();
            archiveId = record.Id;
        }

        var key = await KeyAsync([(PublicApiResource.Certificates, null)]);
        var restricted = await KeyAsync([(PublicApiResource.Certificates, sectionId)]);
        var customer = await KeyAsync([(PublicApiResource.Certificates, null)], ServiceAccountType.Customer, customerId);
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary.AddMinutes(1));
        var (app, http) = await _host.StartHostAsync(clock, configureServices: services =>
            services.Replace(ServiceDescriptor.Singleton<IFileStorageService>(new ReadOnlyArchive(storagePath, bytes))));
        await using var host = app;
        using var client = http;
        var route = $"/samples/{number}/certificate";
        using var denied = await SendAsync(http, restricted, route);
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        using var unattributed = await SendAsync(http, customer, route);
        Assert.Equal(HttpStatusCode.NotFound, unattributed.StatusCode);
        using var response = await SendAsync(http, key, route);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/pdf", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(bytes, await response.Content.ReadAsByteArrayAsync());
        Assert.Equal(hash, Assert.Single(response.Headers.GetValues("X-Content-SHA256")));

        await using var assertion = fixture.CreateDbContext();
        var entry = await assertion.DataExportLogs.AsNoTracking()
            .SingleAsync(e => e.ExportType == "PublicApiV1Certificate" && e.FilterJson.Contains(number));
        Assert.Equal($"IntegrationClient:{key.ClientId}", entry.UserName);
        Assert.Equal(0, entry.UserId);
        Assert.Equal(key.ClientId, entry.ServiceAccountClientId);
        Assert.Equal(key.Code, entry.ServiceAccountClientCode);
        Assert.Equal(1, entry.RowCount);
        Assert.Equal(clock.GetUtcNow().UtcDateTime, entry.ExportedAt);
        using var metadata = JsonDocument.Parse(entry.FilterJson);
        Assert.Equal(key.ClientId, metadata.RootElement.GetProperty("ClientId").GetInt32());
        Assert.Equal(key.Id, metadata.RootElement.GetProperty("KeyId").GetInt32());
        Assert.Equal(archiveId, metadata.RootElement.GetProperty("archiveId").GetInt32());
        Assert.Equal(hash, metadata.RootElement.GetProperty("contentSha256").GetString());
        var log = await assertion.ApiAccessLogEntries.AsNoTracking().SingleAsync(a => a.ClientId == key.ClientId);
        Assert.Equal(1, log.ResultCount);
        Assert.Equal(200, log.StatusCode);
    }

    [PostgresFact]
    public async Task Customer_filter_is_applied_before_count_and_paging_and_hides_other_samples()
    {
        var batch = Tag();
        int customerId;
        string[] visible;
        string[] hidden;
        await using (var arrange = fixture.CreateDbContext())
        {
            var (section, _) = await AddSectionsAsync(arrange);
            var a = new Customer { Code = Tag().ToUpperInvariant(), Name = "Customer A" };
            var b = new Customer { Code = Tag().ToUpperInvariant(), Name = "Customer B" };
            arrange.Customers.AddRange(a, b);
            await arrange.SaveChangesAsync();
            customerId = a.Id;

            var pending = await NewSampleAsync(arrange, section.Id, Boundary.UtcDateTime, batch: batch);
            pending.CustomerId = a.Id;
            var other = await NewSampleAsync(arrange, section.Id, Boundary.UtcDateTime, batch: batch);
            other.CustomerId = b.Id;
            other.Status = SampleStatus.Approved;
            var approved = await NewSampleAsync(arrange, section.Id, Boundary.UtcDateTime, batch: batch);
            approved.CustomerId = a.Id;
            approved.Status = SampleStatus.Approved;
            var rejected = await NewSampleAsync(arrange, section.Id, Boundary.UtcDateTime, batch: batch);
            rejected.CustomerId = a.Id;
            rejected.Status = SampleStatus.Rejected;
            arrange.Samples.AddRange(pending, other, approved, rejected);
            await arrange.SaveChangesAsync();
            visible = [approved.ReferenceNumber, rejected.ReferenceNumber];
            hidden = [pending.ReferenceNumber, other.ReferenceNumber];
        }

        var key = await KeyAsync([(PublicApiResource.Samples, null), (PublicApiResource.Results, null),
            (PublicApiResource.Certificates, null)], ServiceAccountType.Customer, customerId);
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary));
        await using var host = app;
        using var client = http;

        for (var i = 0; i < visible.Length; i++)
        {
            var page = await GetAsync<PublicPage<PublicSample>>(http, key, $"/samples?batch={batch}&pageSize=1&page={i + 1}");
            Assert.Equal(2, page.TotalCount);
            Assert.Equal(visible[i], Assert.Single(page.Items).Number);
            Assert.Equal(visible[i], (await GetAsync<PublicSample>(http, key, $"/samples/{visible[i]}")).Number);
            Assert.Empty(await GetAsync<List<PublicResult>>(http, key, $"/samples/{visible[i]}/results"));
        }

        foreach (var number in hidden)
        foreach (var suffix in new[] { "", "/results", "/certificate" })
        {
            using var response = await SendAsync(http, key, $"/samples/{number}{suffix}");
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        }
    }

    [PostgresFact]
    public async Task Results_use_the_same_descendant_retest_as_the_internal_report()
    {
        int sampleId;
        int customerId;
        string number;
        await using (var arrange = fixture.CreateDbContext())
        {
            var (section, _) = await AddSectionsAsync(arrange);
            var origin = await NewSampleAsync(arrange, section.Id, Boundary.AddHours(-2).UtcDateTime);
            var customer = new Customer { Code = Tag().ToUpperInvariant(), Name = "Retest customer" };
            arrange.Customers.Add(customer);
            await arrange.SaveChangesAsync();
            customerId = customer.Id;
            origin.CustomerId = customerId;
            origin.Status = SampleStatus.Approved;
            origin.OosGroupCode = Tag();
            var testCode = Tag();
            var superseded = new TestOrder
            {
                SectionId = section.Id, TestCode = testCode, IsSuperseded = true, Status = ApprovalStatus.Rejected
            };
            origin.TestOrders.Add(superseded);
            arrange.Samples.Add(origin);
            await arrange.SaveChangesAsync();
            (sampleId, number) = (origin.Id, origin.ReferenceNumber);
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = Tag(), SampleId = sampleId, SectionId = section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.Concluded, Conclusion = OosConclusion.Invalidated,
                OpenedAtUtc = origin.ReceivedAt, OpenedByUserId = origin.ReceivedByUserId, TemplateSnapshotJson = "{}",
                Results = [new()
                {
                    TestOrderId = superseded.Id, IsInvalidated = true,
                    AddedAtUtc = origin.ReceivedAt, InvalidatedAtUtc = origin.ReceivedAt
                }]
            });

            var retest = await NewSampleAsync(arrange, section.Id, Boundary.AddHours(-1).UtcDateTime);
            retest.Status = SampleStatus.Approved;
            retest.OosGroupCode = origin.OosGroupCode;
            retest.OriginSampleId = sampleId;
            var retestOrder = new TestOrder { SectionId = section.Id, TestCode = testCode, Status = ApprovalStatus.Approved };
            retest.TestOrders.Add(retestOrder);
            arrange.Samples.Add(retest);
            await arrange.SaveChangesAsync();
            arrange.CountTestReadings.Add(new CountTestReading
            {
                TestOrderId = retestOrder.Id, ReportedResult = "<2", SpecLimit = "100", Status = ResultStatus.WithinLimits,
                EnteredAt = Boundary.UtcDateTime, EnteredByUserId = retest.ReceivedByUserId
            });
            await arrange.SaveChangesAsync();
        }

        var key = await KeyAsync([(PublicApiResource.Results, null)], ServiceAccountType.Customer, customerId);
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Boundary));
        await using var host = app;
        using var client = http;
        var result = Assert.Single(await GetAsync<List<PublicResult>>(http, key, $"/samples/{number}/results"));

        await using var assertion = app.Services.CreateAsyncScope();
        var summary = await assertion.ServiceProvider.GetRequiredService<SampleSummaryService>().GetSummaryAsync(sampleId);
        Assert.NotNull(summary);
        var order = Assert.Single(summary.TestOrders, o => !o.IsSuperseded);
        Assert.NotNull(order.SourceSampleReferenceNumber);
        var reading = Assert.Single(order.CountTestReadings);
        Assert.Equal("<2", result.ReportedValue);
        Assert.Equal(reading.ReportedResult, result.ReportedValue);
        Assert.Equal(reading.SpecLimit, result.SpecificationText);
        Assert.Equal((PublicResultConformance)Assert.Single(TestOrderConformance.Outcomes(order)), result.Conformance);
    }

    private async Task<(string Number, string TestName, int OtherSectionId)> AddResultsAsync(bool invalidateOrder = false)
    {
        await using var db = fixture.CreateDbContext();
        var (section, other) = await AddSectionsAsync(db);
        var sample = await NewSampleAsync(db, section.Id, Boundary.AddMinutes(-30).UtcDateTime);
        sample.Status = SampleStatus.UnderApproval;
        var testName = Tag();
        var approved = new TestOrder { SectionId = section.Id, TestCode = testName, Status = ApprovalStatus.Approved };
        // Staged as Approved at the order level to exercise the independent section signoff gate.
        var pending = new TestOrder { SectionId = other.Id, TestCode = Tag(), Status = ApprovalStatus.Approved };
        var invalidated = new TestOrder { SectionId = section.Id, TestCode = Tag(), Status = ApprovalStatus.Approved };
        sample.TestOrders.AddRange([approved, pending, invalidated]);
        sample.SectionSignoffs.AddRange([
            new() { SectionId = section.Id, Status = SectionSignoffStatus.Approved, ApprovedAt = Boundary.UtcDateTime },
            new() { SectionId = other.Id, Status = SectionSignoffStatus.UnderApproval }
        ]);
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        db.Results.Add(new Result
        {
            TestOrderId = invalidated.Id, RawValue = "WITHDRAWN", EnteredAt = Boundary.UtcDateTime,
            EnteredByUserId = sample.ReceivedByUserId, InvalidatedAt = Boundary.UtcDateTime,
            InvalidatedByUserId = sample.ReceivedByUserId, InvalidationReason = "Fixture reset"
        });
        db.CountTestReadings.AddRange(new CountTestReading
        {
            TestOrderId = approved.Id, Status = ResultStatus.WithinLimits, ReportedResult = "999", IsActive = false,
            EnteredAt = Boundary.UtcDateTime, EnteredByUserId = sample.ReceivedByUserId
        }, new CountTestReading
        {
            TestOrderId = approved.Id, Status = ResultStatus.WithinLimits, ReportedResult = "<1", SpecLimit = "100",
            EnteredAt = Boundary.UtcDateTime, EnteredByUserId = sample.ReceivedByUserId
        }, new CountTestReading
        {
            TestOrderId = pending.Id, Status = ResultStatus.WithinLimits, ReportedResult = "22",
            EnteredAt = Boundary.UtcDateTime, EnteredByUserId = sample.ReceivedByUserId
        });
        if (invalidateOrder)
        {
            db.OosInvestigations.Add(new OosInvestigation
            {
                Number = Tag(), SampleId = sample.Id, SectionId = section.Id, Kind = OosInvestigationKind.Oos,
                OpenedAtUtc = Boundary.UtcDateTime, OpenedByUserId = sample.ReceivedByUserId, TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = approved.Id, IsInvalidated = true, AddedAtUtc = Boundary.UtcDateTime,
                    InvalidatedAtUtc = Boundary.UtcDateTime }]
            });
        }
        await db.SaveChangesAsync();
        var readingId = await db.CountTestReadings.AsNoTracking()
            .Where(r => r.TestOrderId == approved.Id && r.IsActive).Select(r => r.Id).SingleAsync();
        db.ResultRecords.Add(new ResultRecord
        {
            SampleId = sample.Id, TestOrderId = approved.Id, SourceTable = nameof(CountTestReading), SourceId = readingId,
            Unit = "CFU/g", ResultEnteredAt = Boundary.UtcDateTime, UpdatedAt = Boundary.UtcDateTime,
            ResultEnteredByUserId = sample.ReceivedByUserId
        });
        await db.SaveChangesAsync();
        return (sample.ReferenceNumber, testName, other.Id);
    }

    private static async Task<Sample> NewSampleAsync(Persistence.DbContext.MicroLimsDbContext db, int sectionId,
        DateTime at, Item? item = null, string? batch = null)
    {
        var number = Tag();
        var userId = await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.Id).FirstAsync();
        var causeId = await db.CausesOfTesting.AsNoTracking().OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();
        return new Sample
        {
            ReferenceNumber = number, ControlNumber = $"C-{number}", Item = item, BatchNumber = batch,
            Category = SampleCategory.FinishedProduct, LabSectionId = sectionId,
            CauseOfTestingId = causeId, ReceivedByUserId = userId, ReceivedAt = at
        };
    }

    private async Task<(DocumentSection Section, DocumentSection Other)> AddSectionsAsync(Persistence.DbContext.MicroLimsDbContext db)
    {
        var a = new DocumentSection { DepartmentId = fixture.SeededDepartmentId, Code = Tag(), Name = Tag() };
        var b = new DocumentSection { DepartmentId = fixture.SeededDepartmentId, Code = Tag(), Name = Tag() };
        db.DocumentSections.AddRange(a, b);
        await db.SaveChangesAsync();
        return (a, b);
    }

    internal sealed record Key(string Plain, int ClientId, int Id, string Code);

    internal async Task<Key> KeyAsync((PublicApiResource Resource, int? Section)[] grants,
        ServiceAccountType accountType = ServiceAccountType.Internal, int? customerId = null)
    {
        await using var db = fixture.CreateDbContext();
        var user = await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.Id).FirstAsync();
        var plain = $"lims_client_{Guid.NewGuid():N}";
        int? customerId = null;
        if (accountType == ServiceAccountType.Customer)
        {
            var customer = new Customer { Code = Tag().ToUpperInvariant(), Name = "Public API test customer" };
            db.Customers.Add(customer);
            await db.SaveChangesAsync();
            customerId = customer.Id;
        }
        var key = new IntegrationClientKey
        {
            KeyPrefix = plain[..20], KeyHash = IntegrationClientService.HashKey(plain),
            CreatedAtUtc = Boundary.UtcDateTime, CreatedByUserId = user
        };
        if (accountType == ServiceAccountType.Customer && customerId is null)
        {
            var customer = new Customer { Code = Tag().ToUpperInvariant(), Name = "API test customer" };
            db.Customers.Add(customer);
            await db.SaveChangesAsync();
            customerId = customer.Id;
        }

        var identity = new IntegrationClient
        {
            Kind = IntegrationClientKind.ServiceAccount, AccountType = accountType, Code = Tag(),
            CustomerId = customerId, Name = "API test account",
            CreatedAtUtc = Boundary.UtcDateTime, CreatedByUserId = user, Keys = [key],
            Scopes = grants.Select(g => new ServiceAccountScope { Resource = g.Resource, SectionId = g.Section }).ToList()
        };
        db.IntegrationClients.Add(identity);
        await db.SaveChangesAsync();
        return new Key(plain, identity.Id, key.Id, identity.Code);
    }

    private static async Task<T> GetAsync<T>(HttpClient http, Key key, string route)
    {
        using var response = await SendAsync(http, key, route);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return Assert.IsType<T>(await response.Content.ReadFromJsonAsync<T>(Json));
    }

    internal static Task<HttpResponseMessage> SendAsync(HttpClient http, Key key, string route) =>
        ErpClientAndSchemaPostgresTests.SendAsync(http, HttpMethod.Get, Prefix + route, key.Plain);

    private static string Tag() => $"PV{Guid.NewGuid():N}"[..12];

    private sealed class ReadOnlyArchive(string path, byte[] bytes) : IFileStorageService
    {
        public Task<byte[]> ReadAsync(string key) => Task.FromResult(key == path ? bytes : throw new StoredFileNotFoundException(key));
        public Task<string> SaveAsync(string fileName, byte[] content) => throw new NotSupportedException();
    }
}
