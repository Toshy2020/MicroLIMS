using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G47: an archived copy of a Sample is the frozen report, so it carries every laboratory's data.
// A viewer who can read all of the sample's laboratories (or holds Sections.ViewAll) lists and
// downloads it; a viewer who can read some sees that a copy exists but cannot open it; a viewer
// who can read none sees nothing (URS-RPT-001, URS-RPT-007, FS-RPT-006/010, CLAUDE.md 5.2).
// Every call goes through ArchivedRecordsController on real PostgreSQL.
[Collection("PostgresDatabaseCollection")]
public class ArchivedRecordsLabScopePostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "ArchiveScope-Password-1";
    private static readonly DateTime T0 = new(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc);
    private static readonly JsonSerializerOptions CamelJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private const string SecretReason = "SECRET-REASON-7f3a";
    private const string SecretPerson = "SECRET-PERSON-91bc";
    private const string SecretFile = "SECRET-FILE-44de.pdf";
    private const string SecretDocument = "SECRET-DOC-02aa";
    private const string SecretPath = "archives/SECRET-PATH-5c1d";

    public enum Shape
    {
        TwoLabOrders,
        SingleLab,
        NotApplicableInB,
        SupersededOrderInB,
        SignoffOnlyInB,
        EventOnlyInB,
        LabSectionOnlyB,
        PendingTargetOnlyB,
        ReviewListOnlyB,
        LinkedRetestInB,
        NoLaboratory,
    }

    private sealed record Seed(
        int SampleId, int LabA, int LabB, int LabC,
        int ViewerA, int ViewerB, int ViewerAB, int ViewerC, int ViewerAll, int ViewerNone,
        int ArchiveId, byte[] Bytes, string Sha);

    private sealed class CountingStorage : IFileStorageService
    {
        public Dictionary<string, byte[]> Files { get; } = new();
        public int Reads { get; private set; }
        public Task<string> SaveAsync(string fileName, byte[] content) { Files[fileName] = content; return Task.FromResult(fileName); }
        public Task<byte[]> ReadAsync(string path)
        {
            Reads++;
            return Files.TryGetValue(path, out var c) ? Task.FromResult(c) : Task.FromException<byte[]>(new StoredFileNotFoundException(path));
        }
    }

    private static async Task<int> NewUserAsync(MicroLimsDbContext db, string prefix, int departmentId, int[] sections, bool viewAll = false, bool departmentWide = false)
    {
        var role = db.Roles.Add(new Role { Name = TestData.Unique($"as_role_{prefix}"), Type = RoleType.Reviewer, IsActive = true }).Entity;
        await db.SaveChangesAsync();
        if (viewAll)
        {
            var perm = await db.Permissions.FirstOrDefaultAsync(p => p.Code == PermissionConstants.SectionsViewAll)
                ?? db.Permissions.Add(new Permission { Code = PermissionConstants.SectionsViewAll, Description = "View all laboratory sections" }).Entity;
            await db.SaveChangesAsync();
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = perm.Id });
            await db.SaveChangesAsync();
        }
        var user = db.Users.Add(new User
        {
            Username = TestData.Unique($"as_{prefix}"), FullName = $"Archive {prefix}", RoleId = role.Id,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password), IsActive = true
        }).Entity;
        await db.SaveChangesAsync();
        foreach (var s in sections)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = departmentId, SectionId = s, CreatedAt = T0 });
        if (departmentWide)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = departmentId, SectionId = null, CreatedAt = T0 });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<TestOrder> AddOrderAsync(MicroLimsDbContext db, int sampleId, int sectionId, bool superseded = false, string? code = null)
    {
        if (code is null)
        {
            code = TestData.Unique("ASC");
            db.TestDefinitions.Add(new TestDefinition { Code = code, DisplayName = "Archive scope test", SectionId = sectionId, WorkflowType = WorkflowType.CountTest });
        }
        var order = db.TestOrders.Add(new TestOrder
        {
            SampleId = sampleId, TestCode = code, SectionId = sectionId, IsSuperseded = superseded,
            Status = ApprovalStatus.InProgress, CurrentStep = WorkflowStep.Running
        }).Entity;
        await db.SaveChangesAsync();
        return order;
    }

    private async Task<Seed> SeedAsync(Shape shape, CountingStorage storage)
    {
        await using var db = fixture.CreateDbContext();
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labA = scenario.Section.Id;
        var labB = TestServiceFactory.EnsureMicroSection(db).Id;
        var dept = scenario.Section.DepartmentId;
        var sectionC = db.DocumentSections.Add(new DocumentSection
        {
            Name = TestData.Unique("Archive lab C "), Code = TestData.Unique("AC", 6), DepartmentId = dept, IsActive = true
        }).Entity;
        await db.SaveChangesAsync();
        var labC = sectionC.Id;

        switch (shape)
        {
            case Shape.TwoLabOrders:
                await AddOrderAsync(db, sampleId, labB);
                break;
            case Shape.SingleLab:
                break;
            case Shape.NotApplicableInB:
            {
                // An approved "not applicable" record for a laboratory-B test: the report prints a line for it,
                // but the user decided (2026-12-22) that this alone does not make B one of the sample's laboratories.
                var code = TestData.Unique("NAB");
                db.TestDefinitions.Add(new TestDefinition { Code = code, DisplayName = "Not applicable test", SectionId = labB, WorkflowType = WorkflowType.CountTest });
                var itemId = await db.Samples.AsNoTracking().Where(x => x.Id == sampleId).Select(x => x.ItemId!.Value).SingleAsync();
                db.NotApplicableTests.Add(new NotApplicableTest
                {
                    ItemId = itemId, TestCode = code, Status = NotApplicableStatus.Approved, Justification = "j", Criticality = "c",
                    ImmediateAction = "i", LongTermAction = "l", Reference = "FORM-001", CreatedByUserId = fixture.SeededUserId
                });
                await db.SaveChangesAsync();
                break;
            }
            case Shape.SupersededOrderInB:
                await AddOrderAsync(db, sampleId, labB, superseded: true);
                break;
            case Shape.SignoffOnlyInB:
                db.SampleSectionSignoffs.Add(new SampleSectionSignoff { SampleId = sampleId, SectionId = labB, Status = SectionSignoffStatus.Cancelled });
                await db.SaveChangesAsync();
                break;
            case Shape.EventOnlyInB:
                db.ReviewWorkflowEvents.Add(new ReviewWorkflowEvent
                {
                    EntityType = ReviewEntityTypes.Sample, EntityId = sampleId, EventType = ReviewWorkflowEventType.ReviewCompleted,
                    PerformedByUserId = fixture.SeededUserId, PerformedByNameSnapshot = "Event Person", Timestamp = T0, SectionId = labB
                });
                await db.SaveChangesAsync();
                break;
            case Shape.LabSectionOnlyB:
                (await db.Samples.SingleAsync(s => s.Id == sampleId)).LabSectionId = labB;
                await db.SaveChangesAsync();
                break;
            case Shape.PendingTargetOnlyB:
            {
                var s = await db.Samples.SingleAsync(x => x.Id == sampleId);
                s.AwaitingTestSelection = true;
                s.PendingTargetSectionIds = labB.ToString();
                await db.SaveChangesAsync();
                break;
            }
            case Shape.ReviewListOnlyB:
            {
                var sig = await new ElectronicSignatureService(db, TimeProvider.System)
                    .SignAsync(fixture.SeededUserId, TitrationScenario.Password, SignatureMeaning.Reviewed, ReviewEntityTypes.Sample, sampleId, "c", null);
                await db.SaveChangesAsync();
                db.ReviewExceptionLists.Add(new ReviewExceptionList
                {
                    SampleId = sampleId, SectionId = labB, ReviewerUserId = fixture.SeededUserId, ReviewSignatureId = sig.Id,
                    ExceptionCount = 0, ListSha256 = new string('b', 64), RecordedAtUtc = T0
                });
                await db.SaveChangesAsync();
                break;
            }
            case Shape.LinkedRetestInB:
            {
                var parentOrder = await db.TestOrders.SingleAsync(o => o.Id == scenario.Order.Id);
                parentOrder.IsSuperseded = true;
                (await db.Samples.SingleAsync(s => s.Id == sampleId)).OosGroupCode = TestData.Unique("OOS", 10);
                await db.SaveChangesAsync();
                var child = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
                var childSample = await db.Samples.SingleAsync(s => s.Id == child.Order.SampleId);
                childSample.OriginSampleId = sampleId;
                var childOrder = await db.TestOrders.SingleAsync(o => o.Id == child.Order.Id);
                childOrder.TestCode = parentOrder.TestCode;
                childOrder.SectionId = labB;
                await db.SaveChangesAsync();
                break;
            }
            case Shape.NoLaboratory:
                db.TestOrders.Remove(await db.TestOrders.SingleAsync(o => o.Id == scenario.Order.Id));
                await db.SaveChangesAsync();
                break;
        }

        var viewerA = await NewUserAsync(db, "a", dept, [labA]);
        var viewerB = await NewUserAsync(db, "b", dept, [labB]);
        var viewerAB = await NewUserAsync(db, "ab", dept, [labA, labB]);
        var viewerC = await NewUserAsync(db, "c", dept, [labC]);
        var viewerAll = await NewUserAsync(db, "all", dept, [], viewAll: true);
        var viewerNone = await NewUserAsync(db, "none", dept, []);

        var (archiveId, bytes, sha) = await AddArchiveAsync(db, storage, ReviewEntityTypes.Sample, sampleId);
        return new Seed(sampleId, labA, labB, labC, viewerA, viewerB, viewerAB, viewerC, viewerAll, viewerNone, archiveId, bytes, sha);
    }

    private static async Task<(int Id, byte[] Bytes, string Sha)> AddArchiveAsync(
        MicroLimsDbContext db, CountingStorage storage, string entityType, int entityId, DateTime? generatedAt = null)
    {
        var bytes = Encoding.UTF8.GetBytes($"%PDF-frozen-{Guid.NewGuid():N}");
        var path = $"{SecretPath}/{Guid.NewGuid():N}/frozen.pdf";
        storage.Files[path] = bytes;
        var sha = Convert.ToHexString(SHA256.HashData(bytes));
        var row = db.ArchivedRecords.Add(new ArchivedRecord
        {
            EntityType = entityType, EntityId = entityId, DocumentId = SecretDocument, FileName = SecretFile,
            StoragePath = path, SizeBytes = bytes.LongLength, ContentSha256 = sha, Reason = SecretReason,
            GeneratedByUserId = db.Users.AsNoTracking().Select(u => u.Id).First(), GeneratedByNameSnapshot = SecretPerson,
            GeneratedAt = generatedAt ?? T0
        }).Entity;
        await db.SaveChangesAsync();
        return (row.Id, bytes, sha);
    }

    private ArchivedRecordsController CreateController(MicroLimsDbContext db, CountingStorage storage, int userId)
    {
        var archive = new RecordArchiveService(db, new PdfGenerator(), storage, NullLogger<RecordArchiveService>.Instance);
        var controller = new ArchivedRecordsController(new ArchivedRecordAccessService(db, new UserSectionScopeService(db), archive))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "test"))
                }
            }
        };
        return controller;
    }

    private async Task<JsonElement> ListAsync(CountingStorage storage, int userId, string type, int id)
    {
        await using var db = fixture.CreateDbContext();
        var result = await CreateController(db, storage, userId).GetForEntity(type, id);
        var ok = Assert.IsType<OkObjectResult>(result);
        return JsonSerializer.SerializeToElement(ok.Value, CamelJson).GetProperty("data");
    }

    private async Task<IActionResult> DownloadAsync(CountingStorage storage, int userId, int archiveId, Action<IHeaderDictionary>? headers = null)
    {
        await using var db = fixture.CreateDbContext();
        var controller = CreateController(db, storage, userId);
        var result = await controller.Download(archiveId);
        headers?.Invoke(controller.Response.Headers);
        return result;
    }

    private static void AssertFullRow(JsonElement row, Seed seed)
    {
        Assert.Equal(seed.ArchiveId, row.GetProperty("id").GetInt32());
        Assert.Equal(SecretReason, row.GetProperty("reason").GetString());
        Assert.Equal(SecretPerson, row.GetProperty("generatedByNameSnapshot").GetString());
        Assert.Equal(SecretFile, row.GetProperty("fileName").GetString());
        Assert.Equal(SecretDocument, row.GetProperty("documentId").GetString());
        Assert.Equal(seed.Sha, row.GetProperty("contentSha256").GetString());
        Assert.True(row.GetProperty("canDownload").GetBoolean());
    }

    private static void AssertPartialRow(JsonElement row, Seed seed)
    {
        var raw = row.GetRawText();
        foreach (var secret in new[] { SecretReason, SecretPerson, SecretFile, SecretDocument, SecretPath, seed.Sha })
            Assert.DoesNotContain(secret, raw, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(seed.ArchiveId, row.GetProperty("id").GetInt32());
        Assert.Equal("Sample", row.GetProperty("entityType").GetString());
        Assert.Equal(seed.SampleId, row.GetProperty("entityId").GetInt32());
        Assert.Equal(T0, row.GetProperty("generatedAt").GetDateTime().ToUniversalTime());
        Assert.False(row.GetProperty("canDownload").GetBoolean());
        var names = row.EnumerateObject().Select(p => p.Name).OrderBy(n => n).ToArray();
        Assert.Equal(["canDownload", "entityId", "entityType", "generatedAt", "id"], names);
    }

    private static void AssertDenied(CodedAccessDeniedException ex)
    {
        Assert.Equal(MessageCodes.ReportArchiveNeedsAllLaboratories, ex.Code);
        Assert.DoesNotContain(SecretReason, ex.Message);
        Assert.DoesNotContain(SecretPerson, ex.Message);
        Assert.DoesNotContain(SecretFile, ex.Message);
    }

    private static string NotFoundMessage(IActionResult result, int id)
    {
        var nf = Assert.IsType<NotFoundObjectResult>(result);
        var json = JsonSerializer.SerializeToElement(nf.Value, CamelJson).GetRawText();
        return json.Replace(id.ToString(), "{id}");
    }

    // ---- full viewers -----------------------------------------------------------------

    [PostgresFact]
    public async Task FullViewer_AllLaboratories_ListsAndDownloadsEverything()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);

        var list = await ListAsync(storage, seed.ViewerAB, "Sample", seed.SampleId);
        AssertFullRow(Assert.Single(list.EnumerateArray()), seed);

        IHeaderDictionary? headers = null;
        var result = await DownloadAsync(storage, seed.ViewerAB, seed.ArchiveId, h => headers = h);
        var file = Assert.IsType<FileContentResult>(result);
        Assert.Equal(seed.Bytes, file.FileContents);
        Assert.Equal("verified", headers!["X-Archive-Integrity"].ToString());
        Assert.Equal(1, storage.Reads);
        await using var check = fixture.CreateDbContext();
        Assert.Contains(SecretPath, await check.ArchivedRecords.AsNoTracking().Where(a => a.Id == seed.ArchiveId).Select(a => a.StoragePath).SingleAsync());
    }

    [PostgresFact]
    public async Task SectionsViewAll_ListsAndDownloadsWithoutMembership()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);

        var list = await ListAsync(storage, seed.ViewerAll, "Sample", seed.SampleId);
        AssertFullRow(Assert.Single(list.EnumerateArray()), seed);
        var file = Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerAll, seed.ArchiveId));
        Assert.Equal(seed.Bytes, file.FileContents);
    }

    [PostgresFact]
    public async Task SingleLaboratorySample_MemberOfThatLaboratory_IsFullViewer()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.SingleLab, storage);

        AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray()), seed);
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerA, seed.ArchiveId));
        // A member of another laboratory reads none of this sample's laboratories.
        Assert.Empty((await ListAsync(storage, seed.ViewerB, "Sample", seed.SampleId)).EnumerateArray());
    }

    // ---- partial viewers --------------------------------------------------------------

    [PostgresFact]
    public async Task PartialViewer_SeesExistenceOnly_AndCannotDownload()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);

        foreach (var viewer in new[] { seed.ViewerA, seed.ViewerB })
        {
            var list = await ListAsync(storage, viewer, "Sample", seed.SampleId);
            AssertPartialRow(Assert.Single(list.EnumerateArray()), seed);

            var ex = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, viewer, seed.ArchiveId));
            AssertDenied(ex);
        }
        Assert.Equal(0, storage.Reads);
    }

    [PostgresFact]
    public async Task ViewerOfNoneOfTheLaboratories_SeesNothing_AndNotFoundEqualsUnknownId()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);

        foreach (var viewer in new[] { seed.ViewerC, seed.ViewerNone })
        {
            Assert.Empty((await ListAsync(storage, viewer, "Sample", seed.SampleId)).EnumerateArray());

            var denied = await DownloadAsync(storage, viewer, seed.ArchiveId);
            var unknownId = seed.ArchiveId + 100000;
            var unknown = await DownloadAsync(storage, viewer, unknownId);
            Assert.Equal(NotFoundMessage(unknown, unknownId), NotFoundMessage(denied, seed.ArchiveId));
        }
        Assert.Equal(0, storage.Reads);
    }

    // The laboratory exists only in one place the frozen PDF could reveal it: a viewer of the
    // order laboratory alone is partial, a viewer of both is full. Each shape fails closed.
    [PostgresFact]
    public Task LaboratoryFoundOnlyOnOneRecord_StillCountsAsALaboratoryOfTheSample() =>
        PostgresCases.RunAsync(
            [Shape.SupersededOrderInB, Shape.SignoffOnlyInB, Shape.EventOnlyInB, Shape.LabSectionOnlyB,
             Shape.PendingTargetOnlyB, Shape.ReviewListOnlyB, Shape.LinkedRetestInB],
            LaboratoryFoundOnlyOnOneRecordAsync);

    private async Task LaboratoryFoundOnlyOnOneRecordAsync(Shape shape)
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(shape, storage);

        AssertPartialRow(Assert.Single((await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray()), seed);
        AssertDenied(await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, seed.ViewerA, seed.ArchiveId)));
        Assert.Equal(0, storage.Reads);

        AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerAB, "Sample", seed.SampleId)).EnumerateArray()), seed);
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerAB, seed.ArchiveId));
    }

    [PostgresFact]
    public async Task LaboratoryOnlyOnALinkedRetest_ViewerOfThatLaboratoryAlone_IsPartial()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.LinkedRetestInB, storage);

        AssertPartialRow(Assert.Single((await ListAsync(storage, seed.ViewerB, "Sample", seed.SampleId)).EnumerateArray()), seed);
        AssertDenied(await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, seed.ViewerB, seed.ArchiveId)));
    }

    [PostgresFact]
    public async Task NoDeterminableLaboratory_OnlyViewAllMayDownload_OthersSeeNothing()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.NoLaboratory, storage);

        foreach (var viewer in new[] { seed.ViewerA, seed.ViewerAB, seed.ViewerNone })
        {
            Assert.Empty((await ListAsync(storage, viewer, "Sample", seed.SampleId)).EnumerateArray());
            Assert.IsType<NotFoundObjectResult>(await DownloadAsync(storage, viewer, seed.ArchiveId));
        }
        Assert.Equal(0, storage.Reads);

        AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerAll, "Sample", seed.SampleId)).EnumerateArray()), seed);
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerAll, seed.ArchiveId));
    }

    // ---- unchanged behaviour ----------------------------------------------------------

    [PostgresFact]
    public Task MediaAndCryovialArchives_BehaveAsBefore_ForAnyAuthenticatedViewer() =>
        PostgresCases.RunAsync(["Media", "Cryovial"], MediaOrCryovialArchiveBehavesAsBeforeAsync);

    private async Task MediaOrCryovialArchiveBehavesAsBeforeAsync(string entityType)
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        int entityId = Random.Shared.Next(1_000_000, 2_000_000);
        int archiveId;
        string sha;
        await using (var db = fixture.CreateDbContext())
            (archiveId, _, sha) = await AddArchiveAsync(db, storage, entityType, entityId);

        var list = await ListAsync(storage, seed.ViewerNone, entityType, entityId);
        var row = Assert.Single(list.EnumerateArray());
        Assert.Equal(SecretReason, row.GetProperty("reason").GetString());
        Assert.Equal(SecretPerson, row.GetProperty("generatedByNameSnapshot").GetString());
        Assert.Equal(sha, row.GetProperty("contentSha256").GetString());
        Assert.Equal(entityType, row.GetProperty("entityType").GetString());

        Assert.True(row.GetProperty("canDownload").GetBoolean());

        IHeaderDictionary? headers = null;
        var file = Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerNone, archiveId, h => headers = h));
        Assert.Equal(Convert.ToHexString(SHA256.HashData(file.FileContents)), sha);
        Assert.Equal("verified", headers!["X-Archive-Integrity"].ToString());
    }

    [PostgresFact]
    public async Task IntegrityFailure_HeaderIsKept_ForAnAllowedDownload()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        await using (var db = fixture.CreateDbContext())
        {
            var path = await db.ArchivedRecords.AsNoTracking().Where(a => a.Id == seed.ArchiveId).Select(a => a.StoragePath).SingleAsync();
            storage.Files[path] = Encoding.UTF8.GetBytes("tampered");
        }

        IHeaderDictionary? headers = null;
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerAB, seed.ArchiveId, h => headers = h));
        Assert.Equal("FAILED", headers!["X-Archive-Integrity"].ToString());
    }

    [PostgresFact]
    public async Task ArchivedRows_AreNotChangedByViewing()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        _ = await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId);

        await using var assertDb = fixture.CreateDbContext();
        var row = await assertDb.ArchivedRecords.AsNoTracking().SingleAsync(a => a.Id == seed.ArchiveId);
        Assert.Equal(SecretReason, row.Reason);
        Assert.Equal(seed.Sha, row.ContentSha256);
        Assert.Equal(T0, row.GeneratedAt);
    }

    // ---- round 1: more shapes --------------------------------------------------------

    [PostgresFact]
    public async Task ApprovedNotApplicableLine_DoesNotMakeItsLaboratoryOneOfTheSamplesLaboratories()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.NotApplicableInB, storage);

        AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray()), seed);
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerA, seed.ArchiveId));
        // A viewer of B alone has no laboratory of the sample.
        Assert.Empty((await ListAsync(storage, seed.ViewerB, "Sample", seed.SampleId)).EnumerateArray());
    }

    [PostgresFact]
    public async Task SeveralArchivedRows_AreListedNewestFirst_AndEachPartialRowIsRestricted()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        // Inserted out of date order: newest, then oldest, then one with the same date as the seeded copy (T0).
        int newest, oldest, tied;
        await using (var db = fixture.CreateDbContext())
        {
            (newest, _, _) = await AddArchiveAsync(db, storage, ReviewEntityTypes.Sample, seed.SampleId, T0.AddDays(2));
            (oldest, _, _) = await AddArchiveAsync(db, storage, ReviewEntityTypes.Sample, seed.SampleId, T0.AddDays(-2));
            (tied, _, _) = await AddArchiveAsync(db, storage, ReviewEntityTypes.Sample, seed.SampleId);
        }
        int[] expected = [newest, tied, seed.ArchiveId, oldest];

        var full = (await ListAsync(storage, seed.ViewerAB, "Sample", seed.SampleId)).EnumerateArray().ToList();
        Assert.Equal(expected, full.Select(r => r.GetProperty("id").GetInt32()));
        Assert.All(full, r => Assert.True(r.GetProperty("canDownload").GetBoolean()));

        var partial = (await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray().ToList();
        Assert.Equal(expected, partial.Select(r => r.GetProperty("id").GetInt32()));
        foreach (var r in partial)
            Assert.Equal(["canDownload", "entityId", "entityType", "generatedAt", "id"], r.EnumerateObject().Select(p => p.Name).OrderBy(n => n).ToArray());
    }

    [PostgresFact]
    public async Task ArchiveOfAMissingSample_IsHiddenFromEveryoneButViewAll()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        var missingSampleId = seed.SampleId + 900000;
        int archiveId;
        await using (var db = fixture.CreateDbContext())
            (archiveId, _, _) = await AddArchiveAsync(db, storage, ReviewEntityTypes.Sample, missingSampleId);

        Assert.Empty((await ListAsync(storage, seed.ViewerAB, "Sample", missingSampleId)).EnumerateArray());
        Assert.IsType<NotFoundObjectResult>(await DownloadAsync(storage, seed.ViewerAB, archiveId));
        Assert.Single((await ListAsync(storage, seed.ViewerAll, "Sample", missingSampleId)).EnumerateArray());
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, seed.ViewerAll, archiveId));
    }

    [PostgresFact]
    public async Task InactiveLaboratory_CannotBeRead_SoEvenAViewerOfBothIsPartial()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        await using (var db = fixture.CreateDbContext())
        {
            (await db.DocumentSections.SingleAsync(x => x.Id == seed.LabB)).IsActive = false;
            await db.SaveChangesAsync();
        }
        try
        {
            AssertPartialRow(Assert.Single((await ListAsync(storage, seed.ViewerAB, "Sample", seed.SampleId)).EnumerateArray()), seed);
            AssertDenied(await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, seed.ViewerAB, seed.ArchiveId)));
            AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerAll, "Sample", seed.SampleId)).EnumerateArray()), seed);
        }
        finally
        {
            await using var db = fixture.CreateDbContext();
            (await db.DocumentSections.SingleAsync(x => x.Id == seed.LabB)).IsActive = true;
            await db.SaveChangesAsync();
        }
    }

    [PostgresFact]
    public async Task DepartmentWideMembership_ReadsEveryActiveLaboratoryOfTheDepartment()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        int wide;
        await using (var db = fixture.CreateDbContext())
        {
            var dept = await db.DocumentSections.AsNoTracking().Where(x => x.Id == seed.LabA).Select(x => x.DepartmentId).SingleAsync();
            wide = await NewUserAsync(db, "wide", dept, [], departmentWide: true);
        }

        AssertFullRow(Assert.Single((await ListAsync(storage, wide, "Sample", seed.SampleId)).EnumerateArray()), seed);
        Assert.IsType<FileContentResult>(await DownloadAsync(storage, wide, seed.ArchiveId));
    }

    [PostgresFact]
    public async Task LaboratoryAddedAfterTheCopyWasMade_CountsAsALaboratoryOfTheSample()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.SingleLab, storage);
        AssertFullRow(Assert.Single((await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray()), seed);

        await using (var db = fixture.CreateDbContext())
            await AddOrderAsync(db, seed.SampleId, seed.LabB);

        AssertPartialRow(Assert.Single((await ListAsync(storage, seed.ViewerA, "Sample", seed.SampleId)).EnumerateArray()), seed);
        AssertDenied(await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, seed.ViewerA, seed.ArchiveId)));
    }

    [PostgresFact]
    public async Task ViewerOfAnotherLaboratory_CannotSeeOrDownloadASingleLaboratorySample_AndAll404BodiesAreEqual()
    {
        var storage = new CountingStorage();
        var single = await SeedAsync(Shape.SingleLab, storage);
        var none = await SeedAsync(Shape.NoLaboratory, storage);

        Assert.Empty((await ListAsync(storage, single.ViewerB, "Sample", single.SampleId)).EnumerateArray());
        var noAccess = NotFoundMessage(await DownloadAsync(storage, single.ViewerB, single.ArchiveId), single.ArchiveId);
        var noLaboratory = NotFoundMessage(await DownloadAsync(storage, none.ViewerA, none.ArchiveId), none.ArchiveId);
        var unknownId = single.ArchiveId + 700000;
        var unknown = NotFoundMessage(await DownloadAsync(storage, single.ViewerB, unknownId), unknownId);
        Assert.Equal(unknown, noAccess);
        Assert.Equal(unknown, noLaboratory);
        Assert.Equal(0, storage.Reads);
    }

    [PostgresFact]
    public async Task StoredEntityTypeIsComparedIgnoringCase_SoAnOddCasingFailsClosed()
    {
        var storage = new CountingStorage();
        var seed = await SeedAsync(Shape.TwoLabOrders, storage);
        int oddId;
        await using (var db = fixture.CreateDbContext())
            (oddId, _, _) = await AddArchiveAsync(db, storage, "SAMPLE", seed.SampleId);

        // The list matches the stored type exactly; the row it finds still follows sample scope.
        var row = Assert.Single((await ListAsync(storage, seed.ViewerA, "SAMPLE", seed.SampleId)).EnumerateArray());
        Assert.Equal(oddId, row.GetProperty("id").GetInt32());
        Assert.False(row.GetProperty("canDownload").GetBoolean());
        Assert.DoesNotContain(SecretReason, row.GetRawText());

        AssertDenied(await Assert.ThrowsAsync<CodedAccessDeniedException>(() => DownloadAsync(storage, seed.ViewerA, oddId)));
        Assert.IsType<NotFoundObjectResult>(await DownloadAsync(storage, seed.ViewerC, oddId));
        Assert.Empty((await ListAsync(storage, seed.ViewerC, "SAMPLE", seed.SampleId)).EnumerateArray());
        Assert.Equal(0, storage.Reads);
    }
}
