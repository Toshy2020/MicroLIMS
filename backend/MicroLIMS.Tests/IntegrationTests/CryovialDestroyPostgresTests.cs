using System.Security.Claims;
using System.Text.Json;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Destroying a cryovial batch asks for a reason, refuses a waiting or already
// destroyed batch, and keeps the reason on the audit trail and the timeline.
[Collection("PostgresDatabaseCollection")]
public class CryovialDestroyPostgresTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 30, 9, 0, 0, TimeSpan.Zero);
    private readonly PostgresTestFixture _fixture;

    public CryovialDestroyPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed record World(int CryovialId, int UserId, int OtherLabUserId, string UserName, uint Version);

    private async Task<World> SeedAsync(ApprovalGateStatus status = ApprovalGateStatus.Approved, bool destroyed = false)
    {
        var tag = TestData.Unique("CD", 8);
        await using var db = _fixture.CreateDbContext(new Clock());
        var dept = new DocumentDepartment { Name = $"Dept {tag}", Code = $"D{tag}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();
        var lab = new DocumentSection { Name = $"Lab {tag}", Code = $"A{tag}", DepartmentId = dept.Id, IsActive = true };
        var otherLab = new DocumentSection { Name = $"Other {tag}", Code = $"B{tag}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(lab, otherLab);
        await db.SaveChangesAsync();

        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.SectionHead);
        var user = new User { Username = $"cd_{tag}", FullName = $"Head {tag}", Email = $"cd_{tag}@example.test", RoleId = role.Id, IsActive = true, PasswordHash = TestPasswords.Hash("Unused-Password1!") };
        var other = new User { Username = $"cdo_{tag}", FullName = $"Other {tag}", Email = $"cdo_{tag}@example.test", RoleId = role.Id, IsActive = true, PasswordHash = user.PasswordHash };
        db.Users.AddRange(user, other);
        var organism = new Organism { ScientificName = $"Organism {tag}" };
        db.Organisms.Add(organism);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = user.Id, DepartmentId = dept.Id, SectionId = lab.Id },
            new UserOrgMembership { UserId = other.Id, DepartmentId = dept.Id, SectionId = otherLab.Id });

        var material = new Material
        {
            SectionId = lab.Id, MaterialType = MaterialType.LyophilizedMicroorganism, MaterialName = $"Disk {tag}",
            ManufacturerName = "Maker", BatchNumber = $"B-{tag}", ReceivingDate = Now.UtcDateTime.AddDays(-5),
            ExpiryDate = Now.UtcDateTime.AddYears(1), Location = "Freezer", QuantityReceived = 10, QuantityRemaining = 10,
            Unit = MaterialUnit.Disc, OrganismId = organism.Id
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();
        var batch = new Cryovial
        {
            Code = tag, MaterialId = material.Id, OrganismId = organism.Id, OrganismNameSnapshot = organism.ScientificName,
            ManufacturerName = "Maker", ExpiryDate = Now.UtcDateTime.AddDays(60), NumberOfVialsPrepared = 5, VialsRemaining = 4,
            StorageCondition = "Freezer A", PreparedAt = Now.UtcDateTime.AddDays(-2), PreparedByUserId = user.Id,
            ApprovalStatus = status, IsDestroyed = destroyed
        };
        db.Cryovials.Add(batch);
        await db.SaveChangesAsync();
        var version = (await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == batch.Id)).Version;
        return new World(batch.Id, user.Id, other.Id, user.FullName, version);
    }

    // The request as the API takes it: the controller's laboratory check, then the service.
    private async Task RequestAsync(World w, string? reason, int? userId = null, uint? expectedVersion = null)
    {
        await using var db = _fixture.CreateDbContext(new Clock());
        db.ExpectedVersion = expectedVersion ?? w.Version;
        var service = new CryovialService(db,
            new MaterialService(db, new UserSectionScopeService(db), new Persistence.Helpers.DatabaseSequenceHelper(db), new Clock()),
            new SegregationOfDutiesGuard(db), TestServiceFactory.ReviewGate(db),
            TestServiceFactory.CryovialSummary(db), TestServiceFactory.Archive(db), new Clock());
        var controller = new CryovialController(service, TestServiceFactory.CryovialSummary(db), new UserSectionScopeService(db))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, (userId ?? w.UserId).ToString())], "test"))
                }
            }
        };
        await controller.Destroy(w.CryovialId, new DestroyCryovialRequest(reason));
    }

    private async Task AssertNothingChangedAsync(World w, bool destroyed = false)
    {
        await using var db = _fixture.CreateDbContext(new Clock());
        var batch = await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == w.CryovialId);
        Assert.Equal(destroyed, batch.IsDestroyed);
        Assert.Equal(w.Version, batch.Version);
        Assert.Empty(await db.ReviewWorkflowEvents.AsNoTracking()
            .Where(e => e.EntityType == ReviewEntityTypes.Cryovial && e.EntityId == w.CryovialId).ToListAsync());
        Assert.Empty(await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == ReviewEntityTypes.Cryovial && s.EntityId == w.CryovialId).ToListAsync());
        Assert.Empty(await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Cryovial) && a.EntityId == w.CryovialId.ToString() && a.Action == "Update").ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_StoresTheState_AndTheReason_OnTheAuditRowAndTheTimeline()
    {
        var w = await SeedAsync();

        await RequestAsync(w, "  Contamination found  ");

        await using var db = _fixture.CreateDbContext(new Clock());
        var batch = await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == w.CryovialId);
        Assert.True(batch.IsDestroyed);
        Assert.NotEqual(w.Version, batch.Version);
        Assert.Equal(4, batch.VialsRemaining);

        var audit = Assert.Single(await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Cryovial) && a.EntityId == w.CryovialId.ToString() && a.Action == "Update").ToListAsync());
        Assert.Equal(w.UserId, audit.UserId);
        Assert.Equal("Contamination found", audit.Reason);
        Assert.False(JsonDocument.Parse(audit.PreviousValue!).RootElement.GetProperty("IsDestroyed").GetBoolean());
        Assert.True(JsonDocument.Parse(audit.NewValue!).RootElement.GetProperty("IsDestroyed").GetBoolean());

        var entry = Assert.Single(await db.ReviewWorkflowEvents.AsNoTracking()
            .Where(e => e.EntityType == ReviewEntityTypes.Cryovial && e.EntityId == w.CryovialId).ToListAsync());
        Assert.Equal(ReviewWorkflowEventType.BatchDestroyed, entry.EventType);
        Assert.Equal("Contamination found", entry.Comment);
        Assert.Equal(w.UserId, entry.PerformedByUserId);
        Assert.Equal(w.UserName, entry.PerformedByNameSnapshot);
        Assert.Equal(Now.UtcDateTime, entry.Timestamp);
    }

    [PostgresFact]
    public Task Destroy_AcceptsAReasonAtEitherLimit() => PostgresCases.RunAsync(new[] { 5, 500 }, async length =>
    {
        var w = await SeedAsync();

        await RequestAsync(w, new string('x', length));

        await using var db = _fixture.CreateDbContext(new Clock());
        Assert.True((await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == w.CryovialId)).IsDestroyed);
    });

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public Task Destroy_WithoutAUsableReason_ChangesNothing() =>
        PostgresCases.RunAsync(new[] { null, "", "     ", "  four  ", new string('x', 501) }, async reason =>
        {
            var w = await SeedAsync();

            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => RequestAsync(w, reason));

            Assert.Equal(MessageCodes.CryovialDestroyReasonRequired, refused.Code);
            await AssertNothingChangedAsync(w);
        });

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_WithAStaleVersion_ChangesNothing()
    {
        var w = await SeedAsync();

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
            RequestAsync(w, "Contamination found", expectedVersion: w.Version + 1));

        await AssertNothingChangedAsync(w);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_OfAnAlreadyDestroyedBatch_IsRefused()
    {
        var w = await SeedAsync(destroyed: true);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => RequestAsync(w, "Contamination found"));

        Assert.Equal(MessageCodes.CryovialAlreadyDestroyed, refused.Code);
        await AssertNothingChangedAsync(w, destroyed: true);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_OfABatchWaitingForApproval_IsRefused()
    {
        var w = await SeedAsync(ApprovalGateStatus.PendingReview);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => RequestAsync(w, "Contamination found"));

        Assert.Equal(MessageCodes.CryovialPendingCannotDestroy, refused.Code);
        await AssertNothingChangedAsync(w);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-001")]
    public async Task Destroy_WithoutAccessToTheLaboratory_ChangesNothing()
    {
        var w = await SeedAsync();

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            RequestAsync(w, "Contamination found", userId: w.OtherLabUserId));

        await AssertNothingChangedAsync(w);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_IsShownOnScreen_AndLeftOutOfThePrintedRecord()
    {
        var w = await SeedAsync();
        await RequestAsync(w, "Contamination found");

        await using var db = _fixture.CreateDbContext(new Clock());
        var summaries = TestServiceFactory.CryovialSummary(db);
        var onScreen = (await summaries.GetSummaryAsync(w.CryovialId))!;
        var entry = Assert.Single(onScreen.Timeline);
        Assert.Equal("BatchDestroyed", entry.EventType);
        Assert.Equal("Contamination found", entry.Comment);

        var pdf = JsonSerializer.Serialize((object?)await summaries.BuildReportDocumentAsync(w.CryovialId),
            new JsonSerializerOptions { Converters = { new PolymorphicBlocks() } });
        Assert.Contains("identity confirmation panel", pdf);
        Assert.DoesNotContain("Contamination found", pdf);
        var lines = CryovialSummaryService.BuildReportLines(onScreen, null);
        Assert.Contains("(no lifecycle events)", lines);
        Assert.DoesNotContain(lines, l => l.Contains("Contamination found"));
    }

    // Writes each report block with its own properties, not only the base type's.
    private sealed class PolymorphicBlocks : System.Text.Json.Serialization.JsonConverter<Application.Abstractions.Pdf.ReportBlock>
    {
        public override Application.Abstractions.Pdf.ReportBlock Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
            throw new NotSupportedException();

        public override void Write(Utf8JsonWriter writer, Application.Abstractions.Pdf.ReportBlock value, JsonSerializerOptions options) =>
            JsonSerializer.Serialize(writer, value, value.GetType(), new JsonSerializerOptions { IncludeFields = true });
    }
}
