using System.Security.Claims;
using System.Text.Json;
using DocumentFormat.OpenXml.Packaging;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Destroying a cryovial batch asks for a reason and a signature, refuses a waiting or already
// destroyed batch, and shows the withdrawal on screen and on the printed record.
[Collection("PostgresDatabaseCollection")]
public class CryovialDestroyPostgresTests
{
    private const string Password = "Destroy-Signer1!";
    private const string Sentence = "I withdraw this cryovial batch from use.";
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

        var role = await db.Roles.OrderBy(r => r.Id).FirstAsync(r => r.Type == RoleType.SectionHead);
        var user = new User { Username = $"cd_{tag}", FullName = $"Head {tag}", Email = $"cd_{tag}@example.test", RoleId = role.Id, IsActive = true, PasswordHash = TestPasswords.Hash(Password) };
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
    private async Task RequestAsync(World w, string? reason, int? userId = null, uint? expectedVersion = null,
        string password = Password, IInterceptor? interceptor = null)
    {
        await using var db = interceptor is null ? _fixture.CreateDbContext(new Clock()) : _fixture.CreateDbContext(interceptor);
        db.ExpectedVersion = expectedVersion ?? w.Version;
        var service = new CryovialService(db,
            new MaterialService(db, new UserSectionScopeService(db), new Persistence.Helpers.DatabaseSequenceHelper(db), new Clock()),
            new SegregationOfDutiesGuard(db), new ReviewGateService(db, new ElectronicSignatureService(db, new Clock())),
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
        await controller.Destroy(w.CryovialId, new DestroyCryovialRequest(reason, password));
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
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_SignsTheWithdrawal_BoundToTheBatch_AndAuditsTheSignature()
    {
        var w = await SeedAsync();

        await RequestAsync(w, "  Contamination found  ");

        await using var db = _fixture.CreateDbContext(new Clock());
        var signature = Assert.Single(await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == ReviewEntityTypes.Cryovial && s.EntityId == w.CryovialId).ToListAsync());
        var user = await db.Users.AsNoTracking().Include(u => u.Role).SingleAsync(u => u.Id == w.UserId);
        Assert.Equal(SignatureMeaning.CryovialBatchWithdrawn, signature.MeaningOfSignature);
        Assert.Equal(w.UserId, signature.UserId);
        Assert.Equal(user.Username, signature.UsernameSnapshot);
        Assert.Equal(w.UserName, signature.UserFullNameSnapshot);
        Assert.Equal(user.Role!.Name, signature.RoleNameSnapshot);
        Assert.Equal(Now.UtcDateTime, signature.SignedAt);
        Assert.Equal("Contamination found", signature.Comment);

        var shown = Assert.Single((await TestServiceFactory.CryovialSummary(db).GetSummaryAsync(w.CryovialId))!.Signatures);
        Assert.Equal(Sentence, shown.MeaningText);

        var audit = Assert.Single(await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ElectronicSignature) && a.EntityId == signature.Id.ToString() && a.Action == "Create").ToListAsync());
        Assert.Equal(w.UserId, audit.UserId);
        Assert.Contains("Contamination found", audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_WithAWrongPassword_SignsAndChangesNothing()
    {
        var w = await SeedAsync();

        await Assert.ThrowsAsync<SignatureVerificationException>(() =>
            RequestAsync(w, "Contamination found", password: "not the password"));

        await AssertNothingChangedAsync(w);
        await using var db = _fixture.CreateDbContext(new Clock());
        var refused = Assert.Single(await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ElectronicSignature) && a.EntityId == $"Cryovial:{w.CryovialId}").ToListAsync());
        Assert.Equal("SignatureFailed", refused.Action);
        Assert.Equal(w.UserId, refused.UserId);
    }

    // Fails the audit write, which follows the save of the signature, the event and the batch.
    private sealed class FailBatchAudit : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var changed = eventData.Context!.ChangeTracker.Entries().Where(e => e.State != EntityState.Unchanged).ToList();
            if (changed.All(e => e.Entity is AuditLog) && changed.Any(e => ((AuditLog)e.Entity).EntityName == nameof(Cryovial)))
                throw new InvalidOperationException("audit write failed");
            return base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task Destroy_ThatFailsAfterSigning_LeavesNoSignatureAndNoChange()
    {
        var w = await SeedAsync();

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            RequestAsync(w, "Contamination found", interceptor: new FailBatchAudit()));

        await AssertNothingChangedAsync(w);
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
    public async Task Destroy_IsOnTheScreenRecord_ThePdfAndTheWordRecord_WithItsSignature()
    {
        var w = await SeedAsync();
        await RequestAsync(w, "Contamination found");

        await using var db = _fixture.CreateDbContext(new Clock());
        var summaries = TestServiceFactory.CryovialSummary(db);
        var onScreen = (await summaries.GetSummaryAsync(w.CryovialId))!;
        var entry = Assert.Single(onScreen.Timeline);
        Assert.Equal("BatchDestroyed", entry.EventType);
        Assert.Equal("Contamination found", entry.Comment);
        var signature = Assert.Single(onScreen.Signatures);
        var signedAt = ReportDocumentMapper.Dt(Now.UtcDateTime, null);

        var document = (await summaries.BuildReportDocumentAsync(w.CryovialId))!;
        var timeline = Assert.Single(document.Blocks.OfType<ListBlock>(), l => l.Label == "lifecycle timeline");
        var row = Assert.Single(timeline.Rows);
        Assert.Equal(ReportVocabulary.Humanize("BatchDestroyed"), row.Left);
        Assert.Equal($"{w.UserName}  |  {signedAt}  |  \"Contamination found\"", row.Right);
        var signed = Assert.Single(Assert.Single(document.Blocks.OfType<SignatureBlock>()).Signatures);
        Assert.Equal(w.UserName, signed.PrintedName);
        Assert.Equal(signature.Username, signed.Username);
        Assert.Equal(ReportVocabulary.Humanize(signature.Role), signed.Role);
        Assert.Equal(Sentence, signed.Meaning);
        Assert.Equal(signedAt, signed.SignedAt);
        Assert.Equal("Contamination found", signed.Comment);

        var word = (await summaries.GenerateSummaryWordAsync(w.CryovialId))!.Value;
        using var docx = WordprocessingDocument.Open(new MemoryStream(word.bytes), false);
        var text = docx.MainDocumentPart!.Document.Body!.InnerText;
        Assert.Contains($"BatchDestroyed - {w.UserName} - {signedAt} - \"Contamination found\"", text);
        Assert.Contains($"{w.UserName} (@{signature.Username}, {signature.Role}) - {Sentence} - {signedAt} - \"Contamination found\"", text);
    }

    // The whole printed text of a record that was not destroyed by withdrawal, line by line.
    private static List<string> ExpectedLines(string tag, string status, string? decidedBy, List<string> timeline, List<string> signatures)
    {
        var at = Now.UtcDateTime;
        var lines = new List<string>
        {
            "BATCH IDENTITY", $"Code: {tag}", $"Organism: Organism {tag}", "Reference strain: -", "Manufacturer: Maker",
            $"Source Material: Disk {tag} (batch B-{tag})", $"Expiry Date: {at.AddDays(60):dd-MMM-yyyy}", "",
            "PREPARATION", "Vials Prepared: 5   Vials Remaining: 4", "Storage Condition: Freezer A", "Physical Check: Not confirmed",
            $"Prepared By: Head {tag} - {ReportDocumentMapper.Dt(at.AddDays(-2), null)}", "",
            "APPROVAL STATUS", $"Status: {status}"
        };
        if (decidedBy is not null) lines.Add(decidedBy);
        lines.AddRange(["", "IDENTITY CONFIRMATION PANEL", "(no panel rows)", "", "TIMELINE"]);
        lines.AddRange(timeline);
        lines.Add("");
        lines.AddRange(signatures);
        return lines;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task PrintedRecord_OfABatchThatWasNotDestroyed_IsUnchanged()
    {
        var w = await SeedAsync();

        await using var db = _fixture.CreateDbContext(new Clock());
        var summaries = TestServiceFactory.CryovialSummary(db);
        var record = (await summaries.GetSummaryAsync(w.CryovialId))!;

        Assert.Equal(ExpectedLines(record.Code, "Approved", null, ["(no lifecycle events)"], []),
            CryovialSummaryService.BuildReportLines(record, null));
        var document = (await summaries.BuildReportDocumentAsync(w.CryovialId))!;
        Assert.Empty(Assert.Single(document.Blocks.OfType<ListBlock>(), l => l.Label == "lifecycle timeline").Rows);
        Assert.Empty(document.Blocks.OfType<SignatureBlock>());
    }

    // A rejected batch is also flagged destroyed, but was never withdrawn.
    [PostgresFact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task PrintedRecord_OfARejectedBatch_HasOnlyItsRejection()
    {
        var w = await SeedAsync(ApprovalGateStatus.PendingReview);
        await using (var actDb = _fixture.CreateDbContext(new Clock()))
        {
            actDb.ExpectedVersion = w.Version;
            var service = new CryovialService(actDb,
                new MaterialService(actDb, new UserSectionScopeService(actDb), new Persistence.Helpers.DatabaseSequenceHelper(actDb), new Clock()),
                new SegregationOfDutiesGuard(actDb), new ReviewGateService(actDb, new ElectronicSignatureService(actDb, new Clock())),
                TestServiceFactory.CryovialSummary(actDb), TestServiceFactory.Archive(actDb), new Clock());
            await service.ApproveAsync(w.CryovialId, false, w.OtherLabUserId, Password, "Wrong colonies", null);
        }

        await using var db = _fixture.CreateDbContext(new Clock());
        var summaries = TestServiceFactory.CryovialSummary(db);
        var record = (await summaries.GetSummaryAsync(w.CryovialId))!;
        Assert.True(record.IsDestroyed);
        var entry = Assert.Single(record.Timeline);
        var signature = Assert.Single(record.Signatures);
        var at = ReportDocumentMapper.Dt(Now.UtcDateTime, null);
        var rejecter = record.ApprovedByName;

        Assert.Equal(ExpectedLines(record.Code, "Rejected (destroyed)", $"Decided By: {rejecter} - {at}",
                [$"ApprovalDecisionMade (Reject) - {rejecter} - {ReportDocumentMapper.Dt(entry.Timestamp, null)} - \"Wrong colonies\""],
                ["SIGNATURES", $"{rejecter} (@{signature.Username}, {signature.Role}) - I reject this record; it is not released for use. - {at} - \"Wrong colonies\""]),
            CryovialSummaryService.BuildReportLines(record, null));
        var document = (await summaries.BuildReportDocumentAsync(w.CryovialId))!;
        Assert.Single(Assert.Single(document.Blocks.OfType<ListBlock>(), l => l.Label == "lifecycle timeline").Rows);
        Assert.DoesNotContain(Sentence, Assert.Single(document.Blocks.OfType<SignatureBlock>()).Signatures.Select(s => s.Meaning));
    }

}
