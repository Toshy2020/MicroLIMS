using System.IO.Compression;
using System.Security.Claims;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Tests.Fixtures;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G42 + G44: Sample summary, PDF, and Word exports must enforce laboratory section
// scope on timeline events, top-level signatures, and flat review/approval fields
// on the server (URS-RPT-001, URS-RPT-007, FS-RPT-006, FS-RPT-010, CLAUDE.md 3.3.5 / 5.2).
[Collection("PostgresDatabaseCollection")]
public class SampleSummaryLabScopePostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "LabScope-Password-1";
    private static readonly DateTimeOffset T0 = new(2026, 12, 10, 9, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions CamelJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private sealed record TwoLabSeed(
        int SampleId,
        int LabAId,
        string LabAName,
        int LabBId,
        string LabBName,
        int ViewerAId,
        int ViewerBId,
        int ViewerAllId,
        int ViewerViewAllId);

    private sealed record SingleLabSeed(
        int SampleId,
        int LabAId,
        int ViewerAId);

    private static LabClock FixedClock(DateTimeOffset at) =>
        new(new FixedTimeProvider(at), TimeZoneInfo.Utc);

    private static SampleSummaryService CreateSummaryService(MicroLimsDbContext db, DateTimeOffset at)
    {
        var time = new FixedTimeProvider(at);
        var clock = FixedClock(at);
        var reviewGate = new ReviewGateService(db, new ElectronicSignatureService(db, time));
        return new SampleSummaryService(db, new PdfGenerator(), new WordGenerator(), reviewGate, new OosGate(db, new OosOpeningRule(db)), time, clock);
    }

    private static SampleSummaryController CreateController(MicroLimsDbContext db, int userId, DateTimeOffset at)
    {
        var controller = new SampleSummaryController(CreateSummaryService(db, at), new UserSectionScopeService(db))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, userId.ToString())
                    ], "test"))
                }
            }
        };
        return controller;
    }

    private static async Task<int> NewUserAsync(
        MicroLimsDbContext db,
        string fullName,
        string usernamePrefix,
        RoleType roleType,
        int departmentId,
        int[] memberSectionIds,
        bool grantViewAll = false)
    {
        var role = db.Roles.Add(new Role
        {
            Name = TestData.Unique($"ls_role_{usernamePrefix}"),
            Type = roleType,
            IsActive = true
        }).Entity;
        await db.SaveChangesAsync();

        if (grantViewAll)
        {
            var perm = await db.Permissions.FirstOrDefaultAsync(p => p.Code == PermissionConstants.SectionsViewAll);
            if (perm is null)
            {
                perm = db.Permissions.Add(new Permission
                {
                    Code = PermissionConstants.SectionsViewAll,
                    Description = "View all laboratory sections"
                }).Entity;
                await db.SaveChangesAsync();
            }
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = perm.Id });
            await db.SaveChangesAsync();
        }

        var user = db.Users.Add(new User
        {
            Username = TestData.Unique(usernamePrefix),
            FullName = fullName,
            RoleId = role.Id,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password),
            IsActive = true
        }).Entity;
        await db.SaveChangesAsync();

        foreach (var sid in memberSectionIds)
        {
            db.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = user.Id,
                DepartmentId = departmentId,
                SectionId = sid,
                CreatedAt = T0.UtcDateTime
            });
        }
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<int> SignAsync(
        MicroLimsDbContext db,
        DateTimeOffset at,
        int userId,
        SignatureMeaning meaning,
        int sampleId,
        string? comment = null)
    {
        var sig = await new ElectronicSignatureService(db, new FixedTimeProvider(at))
            .SignAsync(userId, Password, meaning, ReviewEntityTypes.Sample, sampleId, comment, null);
        await db.SaveChangesAsync();
        return sig.Id;
    }

    private static void AddEvent(
        MicroLimsDbContext db,
        int sampleId,
        ReviewWorkflowEventType type,
        int userId,
        string actorName,
        DateTimeOffset at,
        string? comment = null,
        ApprovalDecision? decision = null,
        int? sectionId = null)
    {
        db.ReviewWorkflowEvents.Add(new ReviewWorkflowEvent
        {
            EntityType = ReviewEntityTypes.Sample,
            EntityId = sampleId,
            EventType = type,
            PerformedByUserId = userId,
            PerformedByNameSnapshot = actorName,
            Timestamp = at.UtcDateTime,
            Comment = comment,
            Decision = decision,
            SectionId = sectionId
        });
    }

    private static ReviewExceptionList NewReviewLink(int sampleId, int sectionId, int reviewerId, int signatureId, DateTimeOffset at) => new()
    {
        SampleId = sampleId,
        SectionId = sectionId,
        ReviewerUserId = reviewerId,
        ReviewSignatureId = signatureId,
        ExceptionCount = 0,
        ListSha256 = new string('b', 64),
        RecordedAtUtc = at.UtcDateTime
    };

    private async Task<TwoLabSeed> SeedTwoLabSampleAsync(bool includeVoid = false)
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labAId = scenario.Section.Id;
        var labAName = scenario.Section.Name;
        var microSection = TestServiceFactory.EnsureMicroSection(db);
        var labBId = microSection.Id;
        var labBName = microSection.Name;

        var deptId = scenario.Section.DepartmentId;

        var microTestCode = TestData.Unique("TAMC_LS");
        db.TestDefinitions.Add(new TestDefinition
        {
            Code = microTestCode,
            DisplayName = "Micro Count",
            SectionId = labBId,
            WorkflowType = WorkflowType.CountTest
        });
        db.TestOrders.Add(new TestOrder
        {
            SampleId = sampleId,
            TestCode = microTestCode,
            SectionId = labBId,
            Status = ApprovalStatus.Rejected,
            CurrentStep = WorkflowStep.Approved
        });
        await db.SaveChangesAsync();

        var alphaRev = await NewUserAsync(db, "Alpha Reviewer", "ls_arev", RoleType.Reviewer, deptId, [labAId]);
        var alphaHead = await NewUserAsync(db, "Alpha Head", "ls_ahead", RoleType.SectionHead, deptId, [labAId]);
        var bravoRev = await NewUserAsync(db, "Bravo Reviewer", "ls_brev", RoleType.Reviewer, deptId, [labBId]);
        var bravoHead = await NewUserAsync(db, "Bravo Head", "ls_bhead", RoleType.SectionHead, deptId, [labBId]);
        var prepUser = await NewUserAsync(db, "Prep Person", "ls_prep", RoleType.Analyst, deptId, [labBId]);
        var corrUser = await NewUserAsync(db, "Corrector Person", "ls_corr", RoleType.SectionHead, deptId, [labAId]);
        var addLabUser = await NewUserAsync(db, "AddLab Person", "ls_addlab", RoleType.SectionHead, deptId, [labBId]);
        var legacyRev = await NewUserAsync(db, "Legacy Reviewer", "ls_legrev", RoleType.Reviewer, deptId, [labBId]);

        var viewerA = await NewUserAsync(db, "Viewer LabA", "ls_viewa", RoleType.Reviewer, deptId, [labAId]);
        var viewerB = await NewUserAsync(db, "Viewer LabB", "ls_viewb", RoleType.Reviewer, deptId, [labBId]);
        var viewerAll = await NewUserAsync(db, "Viewer AllLabs", "ls_viewall", RoleType.Reviewer, deptId, [labAId, labBId]);
        var viewerViewAll = await NewUserAsync(db, "Viewer SectionsViewAll", "ls_viewperm", RoleType.Reviewer, deptId, [], grantViewAll: true);

        // Signatures
        var prepSig = await SignAsync(db, T0.AddMinutes(5), prepUser, SignatureMeaning.PreparationConfirmed, sampleId, "Whole-sample-prep-comment");
        var corrSig = await SignAsync(db, T0.AddMinutes(10), corrUser, SignatureMeaning.SampleCorrected, sampleId, "Whole-sample-correction-comment");
        var addLabSig = await SignAsync(db, T0.AddMinutes(15), addLabUser, SignatureMeaning.LaboratoryAdded, sampleId, "Added-LabB-sig-comment");
        var labARevSig = await SignAsync(db, T0.AddHours(1), alphaRev, SignatureMeaning.Reviewed, sampleId, "LabA-secret-comment-rev");
        var labBRevSig = await SignAsync(db, T0.AddHours(2), bravoRev, SignatureMeaning.Reviewed, sampleId, "LabB-secret-comment-rev");
        var legacyRevSig = await SignAsync(db, T0.AddHours(2).AddMinutes(30), legacyRev, SignatureMeaning.Reviewed, sampleId, "Legacy-unlinked-comment");
        var labBRejSig = await SignAsync(db, T0.AddHours(3), bravoHead, SignatureMeaning.Rejected, sampleId, "LabB-secret-comment-rej");
        var labAAppSig = await SignAsync(db, T0.AddHours(4), alphaHead, SignatureMeaning.Approved, sampleId, "LabA-secret-comment-app");
        _ = (prepSig, corrSig, addLabSig, legacyRevSig);

        if (includeVoid)
        {
            await SignAsync(db, T0.AddHours(5), corrUser, SignatureMeaning.SampleVoided, sampleId, "Whole-sample-void-comment");
        }

        // Section signoffs — Lab A Approved, Lab B Rejected
        db.SampleSectionSignoffs.AddRange(
            new SampleSectionSignoff
            {
                SampleId = sampleId,
                SectionId = labAId,
                Status = includeVoid ? SectionSignoffStatus.Voided : SectionSignoffStatus.Approved,
                ReviewedByUserId = alphaRev,
                ReviewedAt = T0.AddHours(1).UtcDateTime,
                ReviewSignatureId = labARevSig,
                ApprovedByUserId = alphaHead,
                ApprovedAt = T0.AddHours(4).UtcDateTime,
                ApprovalDecision = ApprovalDecision.Approve,
                ApprovalSignatureId = labAAppSig,
                CertificateRemarks = "LabA-cert-remarks"
            },
            new SampleSectionSignoff
            {
                SampleId = sampleId,
                SectionId = labBId,
                Status = includeVoid ? SectionSignoffStatus.Voided : SectionSignoffStatus.Rejected,
                ReviewedByUserId = bravoRev,
                ReviewedAt = T0.AddHours(2).UtcDateTime,
                ReviewSignatureId = labBRevSig,
                ApprovedByUserId = bravoHead,
                ApprovedAt = T0.AddHours(3).UtcDateTime,
                ApprovalDecision = ApprovalDecision.Reject,
                ApprovalSignatureId = labBRejSig,
                CertificateRemarks = "LabB-cert-remarks"
            });

        db.ReviewExceptionLists.AddRange(
            NewReviewLink(sampleId, labAId, alphaRev, labARevSig, T0.AddHours(1)),
            NewReviewLink(sampleId, labBId, bravoRev, labBRevSig, T0.AddHours(2)));

        // Timeline events covering every case
        AddEvent(db, sampleId, ReviewWorkflowEventType.SampleCorrected, corrUser, "Corrector Person", T0.AddMinutes(10), "Whole-sample-correction-comment", sectionId: null);
        AddEvent(db, sampleId, ReviewWorkflowEventType.LaboratoryAdded, addLabUser, "AddLab Person", T0.AddMinutes(15), "Added-LabB-comment", sectionId: labBId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.SubmittedForReview, prepUser, "NullSec Submitter", T0.AddMinutes(30), "NullSec-submit-comment", sectionId: null);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ReviewCompleted, alphaRev, "Alpha Reviewer", T0.AddHours(1), "LabA-secret-comment-rev", sectionId: labAId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ReviewCompleted, bravoRev, "Bravo Reviewer", T0.AddHours(2), "LabB-secret-comment-rev", sectionId: labBId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ApprovalDecisionMade, bravoHead, "Bravo Head", T0.AddHours(3), "LabB-secret-comment-rej", ApprovalDecision.Reject, sectionId: labBId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ApprovalDecisionMade, alphaHead, "Alpha Head", T0.AddHours(4), "LabA-secret-comment-app", ApprovalDecision.Approve, sectionId: labAId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ApprovalDecisionMade, bravoHead, "NullSec Approver", T0.AddHours(4).AddMinutes(10), "NullSec-approve-comment", ApprovalDecision.Approve, sectionId: null);
        AddEvent(db, sampleId, ReviewWorkflowEventType.SectionTestingClosed, bravoHead, "NullSec Closer", T0.AddHours(4).AddMinutes(20), "NullSec-close-comment", sectionId: null);

        if (includeVoid)
        {
            AddEvent(db, sampleId, ReviewWorkflowEventType.SampleVoided, corrUser, "Corrector Person", T0.AddHours(5), "Whole-sample-void-comment", sectionId: null);
        }

        // Flat sample-level fields
        var sample = await db.Samples.SingleAsync(s => s.Id == sampleId);
        sample.Status = includeVoid ? SampleStatus.Voided : SampleStatus.Rejected;
        sample.ReviewedByUserId = bravoRev;
        sample.ReviewedAt = T0.AddHours(2).UtcDateTime;
        sample.ApprovedByUserId = alphaHead;
        sample.ApprovedAt = T0.AddHours(4).UtcDateTime;
        sample.ApprovalDecision = ApprovalDecision.Reject;
        sample.CertificateRemarks = includeVoid ? "Voided: Whole-sample-void-comment" : "Flat-sample-remarks";
        await db.SaveChangesAsync();

        return new TwoLabSeed(sampleId, labAId, labAName, labBId, labBName, viewerA, viewerB, viewerAll, viewerViewAll);
    }

    private async Task<SingleLabSeed> SeedSingleLabSampleAsync()
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labAId = scenario.Section.Id;
        var deptId = scenario.Section.DepartmentId;

        var rev = await NewUserAsync(db, "Single Reviewer", "ls_srev", RoleType.Reviewer, deptId, [labAId]);
        var head = await NewUserAsync(db, "Single Head", "ls_shead", RoleType.SectionHead, deptId, [labAId]);
        var viewerA = await NewUserAsync(db, "Single Viewer", "ls_sview", RoleType.Reviewer, deptId, [labAId]);

        var revSig = await SignAsync(db, T0.AddHours(1), rev, SignatureMeaning.Reviewed, sampleId, "Single-review-comment");
        var appSig = await SignAsync(db, T0.AddHours(2), head, SignatureMeaning.Approved, sampleId, "Single-approve-comment");

        db.SampleSectionSignoffs.Add(new SampleSectionSignoff
        {
            SampleId = sampleId,
            SectionId = labAId,
            Status = SectionSignoffStatus.Approved,
            ReviewedByUserId = rev,
            ReviewedAt = T0.AddHours(1).UtcDateTime,
            ReviewSignatureId = revSig,
            ApprovedByUserId = head,
            ApprovedAt = T0.AddHours(2).UtcDateTime,
            ApprovalDecision = ApprovalDecision.Approve,
            ApprovalSignatureId = appSig,
            CertificateRemarks = "Single-lab-remarks"
        });
        db.ReviewExceptionLists.Add(NewReviewLink(sampleId, labAId, rev, revSig, T0.AddHours(1)));
        AddEvent(db, sampleId, ReviewWorkflowEventType.ReviewCompleted, rev, "Single Reviewer", T0.AddHours(1), "Single-review-comment", sectionId: labAId);
        AddEvent(db, sampleId, ReviewWorkflowEventType.ApprovalDecisionMade, head, "Single Head", T0.AddHours(2), "Single-approve-comment", ApprovalDecision.Approve, sectionId: labAId);

        var sample = await db.Samples.SingleAsync(s => s.Id == sampleId);
        sample.Status = SampleStatus.Approved;
        sample.ReviewedByUserId = rev;
        sample.ReviewedAt = T0.AddHours(1).UtcDateTime;
        sample.ApprovedByUserId = head;
        sample.ApprovedAt = T0.AddHours(2).UtcDateTime;
        sample.ApprovalDecision = ApprovalDecision.Approve;
        sample.CertificateRemarks = "Single-lab-remarks";
        await db.SaveChangesAsync();

        return new SingleLabSeed(sampleId, labAId, viewerA);
    }

    private async Task<(SampleSummaryDto Dto, string Json, string PdfText, string WordText)> FetchAllViaControllerAsync(int sampleId, int viewerUserId)
    {
        SampleSummaryDto dto;
        string json;
        await using (var db = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var result = await CreateController(db, viewerUserId, T0).GetSummary(sampleId, forCertificate: false);
            var ok = Assert.IsType<OkObjectResult>(result);
            var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
            dto = Assert.IsType<SampleSummaryDto>(envelope.Data);
            json = JsonSerializer.Serialize(dto, CamelJson);
        }

        string pdfText;
        await using (var db = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var result = await CreateController(db, viewerUserId, T0).GetSummaryPdf(sampleId);
            var file = Assert.IsType<FileContentResult>(result);
            using var pdf = PdfDocument.Open(file.FileContents);
            pdfText = string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
        }

        string wordText;
        await using (var db = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var result = await CreateController(db, viewerUserId, T0).GetSummaryWord(sampleId);
            var file = Assert.IsType<FileContentResult>(result);
            wordText = ExtractDocxText(file.FileContents);
        }

        return (dto, json, pdfText, wordText);
    }

    private static string ExtractDocxText(byte[] docxBytes)
    {
        using var ms = new MemoryStream(docxBytes);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
        var entry = zip.GetEntry("word/document.xml") ?? throw new InvalidOperationException("Missing word/document.xml");
        using var stream = entry.Open();
        var doc = XDocument.Load(stream);
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        return string.Join("\n", doc.Descendants(w + "t").Select(t => t.Value));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ViewerA_SummaryJsonPdfWord_HidesLabBNullSectionUnattributableAndFlatFields_KeepsWholeSample()
    {
        var seed = await SeedTwoLabSampleAsync();

        var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);

        // Verify persisted state is still intact (Rule 4.1 / AsNoTracking)
        await using (var assertDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var count = await assertDb.ElectronicSignatures.AsNoTracking()
                .CountAsync(s => s.EntityType == ReviewEntityTypes.Sample && s.EntityId == seed.SampleId);
            Assert.Equal(8, count);
        }

        Assert.False(dto.AllSectionsVisible);

        // Flat fields cleared for limited viewer on multi-lab sample
        Assert.Null(dto.ReviewedByName);
        Assert.Null(dto.ReviewedAt);
        Assert.Null(dto.ApprovedByName);
        Assert.Null(dto.ApprovedAt);
        Assert.Null(dto.ApprovalDecision);
        Assert.Null(dto.CertificateRemarks);

        // Timeline keeps every event (no silent gap)
        Assert.Equal(9, dto.Timeline.Count);

        // Whole-sample event stays complete
        var corrEvent = Assert.Single(dto.Timeline, e => e.EventType == "SampleCorrected");
        Assert.False(corrEvent.DetailsHidden);
        Assert.Equal("Corrector Person", corrEvent.PerformedByName);
        Assert.Equal("Whole-sample-correction-comment", corrEvent.Comment);

        // Lab A events stay complete
        var labARev = Assert.Single(dto.Timeline, e => e.Timestamp == T0.AddHours(1).UtcDateTime);
        Assert.False(labARev.DetailsHidden);
        Assert.Equal("Alpha Reviewer", labARev.PerformedByName);
        Assert.Equal("LabA-secret-comment-rev", labARev.Comment);

        var labAApp = Assert.Single(dto.Timeline, e => e.Timestamp == T0.AddHours(4).UtcDateTime);
        Assert.False(labAApp.DetailsHidden);
        Assert.Equal("Alpha Head", labAApp.PerformedByName);
        Assert.Equal("Approve", labAApp.Decision);

        // Lab B events (including LaboratoryAdded) are redacted
        foreach (var ts in new[] { T0.AddMinutes(15), T0.AddHours(2), T0.AddHours(3) })
        {
            var ev = Assert.Single(dto.Timeline, e => e.Timestamp == ts.UtcDateTime);
            Assert.True(ev.DetailsHidden);
            Assert.Equal(seed.LabBName, ev.SectionName);
            Assert.Equal(string.Empty, ev.PerformedByName);
            Assert.Null(ev.Comment);
            Assert.Null(ev.Decision);
        }

        // Null-SectionId review/decision/closure events are redacted when any section is hidden
        foreach (var ts in new[] { T0.AddMinutes(30), T0.AddHours(4).AddMinutes(10), T0.AddHours(4).AddMinutes(20) })
        {
            var ev = Assert.Single(dto.Timeline, e => e.Timestamp == ts.UtcDateTime);
            Assert.True(ev.DetailsHidden);
            Assert.Equal(string.Empty, ev.PerformedByName);
            Assert.Null(ev.Comment);
            Assert.Null(ev.Decision);
        }

        // Signatures: keep whole-sample (Prep, Corrected) + Lab A (Reviewed, Approved) = 4
        // Hidden out-of-scope: Lab B (Reviewed, Rejected) = 2
        // Hidden unlinked: LaboratoryAdded + Legacy Reviewed = 2
        Assert.Equal(4, dto.Signatures.Count);
        Assert.Equal(2, dto.HiddenSignatureCount);
        Assert.Contains("\"hiddenUnlinkedSignatureCount\":2", json);
        Assert.NotNull(dto.HiddenSignatureSections);
        Assert.Contains(seed.LabBName, dto.HiddenSignatureSections);
        Assert.Contains(dto.Signatures, s => s.Meaning == "PreparationConfirmed");
        Assert.Contains(dto.Signatures, s => s.Meaning == "SampleCorrected");
        Assert.Contains(dto.Signatures, s => s.PrintedName == "Alpha Reviewer");
        Assert.Contains(dto.Signatures, s => s.PrintedName == "Alpha Head");

        // No Lab B, null-section, or unattributable content leaks in JSON, PDF, or Word
        string[] forbidden =
        [
            "Bravo Reviewer", "Bravo Head", "AddLab Person", "Legacy Reviewer",
            "NullSec Submitter", "NullSec Approver", "NullSec Closer",
            "LabB-secret-comment-rev", "LabB-secret-comment-rej", "LabB-cert-remarks",
            "Added-LabB-comment", "Added-LabB-sig-comment",
            "NullSec-submit-comment", "NullSec-approve-comment", "NullSec-close-comment",
            "Legacy-unlinked-comment", "Flat-sample-remarks"
        ];
        foreach (var secret in forbidden)
        {
            Assert.DoesNotContain(secret, json);
            Assert.DoesNotContain(secret, pdfText);
            Assert.DoesNotContain(secret, wordText);
        }

        // Partial report notice, distinct neutral wording for unlinked/no-section, and visible Lab A decisions in PDF and Word
        Assert.Contains("Partial report", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Details hidden: you do not have access to this laboratory", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Details not shown: laboratory not recorded", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("2 signatures not shown: you do not have access", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("2 signatures not shown: not linked to a laboratory", pdfText, StringComparison.OrdinalIgnoreCase);

        Assert.Contains("PARTIAL REPORT", wordText);
        Assert.Contains("Details hidden: you do not have access to this laboratory", wordText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Details not shown: laboratory not recorded", wordText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("2 signatures not shown: you do not have access", wordText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("2 signatures not shown: not linked to a laboratory", wordText, StringComparison.OrdinalIgnoreCase);

        // Item 7: visible section's reviewer, approver, decision and time printed even though flat fields are cleared
        Assert.Contains("VISIBLE LABORATORY DECISIONS", wordText);
        Assert.Contains("Alpha Reviewer", wordText);
        Assert.Contains("Alpha Head", wordText);
        Assert.Contains("Approve", wordText);

        // Shown signatures retain full 11.50 manifestation
        Assert.Contains("Alpha Reviewer", pdfText);
        Assert.Contains("Whole-sample-prep-comment", pdfText);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ViewerB_SummaryJsonPdfWord_HidesLabA_ShowsLabBAndLaboratoryAddedEvent()
    {
        var seed = await SeedTwoLabSampleAsync();

        var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerBId);

        Assert.False(dto.AllSectionsVisible);
        Assert.Null(dto.ReviewedByName);
        Assert.Null(dto.ApprovedByName);
        Assert.Null(dto.ApprovalDecision);

        // LaboratoryAdded has SectionId = Lab B, so viewer B sees the event details
        var addLabEv = Assert.Single(dto.Timeline, e => e.EventType == "LaboratoryAdded");
        Assert.False(addLabEv.DetailsHidden);
        Assert.Equal("AddLab Person", addLabEv.PerformedByName);
        Assert.Equal("Added-LabB-comment", addLabEv.Comment);

        // Lab A events are hidden
        var labARev = Assert.Single(dto.Timeline, e => e.Timestamp == T0.AddHours(1).UtcDateTime);
        Assert.True(labARev.DetailsHidden);
        Assert.Equal(seed.LabAName, labARev.SectionName);

        // Signatures: keep whole-sample (2) + Lab B (2) = 4
        // Hidden out-of-scope: Lab A (2); Hidden unlinked: LaboratoryAdded + Legacy Reviewed = 2
        Assert.Equal(4, dto.Signatures.Count);
        Assert.Equal(2, dto.HiddenSignatureCount);
        Assert.Contains("\"hiddenUnlinkedSignatureCount\":2", json);
        Assert.NotNull(dto.HiddenSignatureSections);
        Assert.Contains(seed.LabAName, dto.HiddenSignatureSections);

        string[] forbidden =
        [
            "Alpha Reviewer", "Alpha Head",
            "LabA-secret-comment-rev", "LabA-secret-comment-app", "LabA-cert-remarks",
            "Added-LabB-sig-comment", "Legacy-unlinked-comment",
            "NullSec Submitter", "NullSec Approver", "NullSec Closer",
            "Flat-sample-remarks"
        ];
        foreach (var secret in forbidden)
        {
            Assert.DoesNotContain(secret, json);
            Assert.DoesNotContain(secret, pdfText);
            Assert.DoesNotContain(secret, wordText);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task FullViewers_AllSectionsAndSectionsViewAll_SeeCompleteUnredactedOutput()
    {
        var seed = await SeedTwoLabSampleAsync();

        foreach (var viewerId in new[] { seed.ViewerAllId, seed.ViewerViewAllId })
        {
            var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, viewerId);

            Assert.True(dto.AllSectionsVisible);
            Assert.Null(dto.HiddenSignatureCount);
            Assert.Null(dto.HiddenSignatureSections);
            Assert.DoesNotContain("hiddenSignatureCount", json);
            Assert.DoesNotContain("hiddenUnlinkedSignatureCount", json);
            Assert.DoesNotContain("hiddenSignatureSections", json);
            Assert.DoesNotContain("detailsHidden", json);
            var timelineJson = json.Split("\"timeline\":")[1].Split("]")[0];
            Assert.DoesNotContain("\"sectionName\"", timelineJson);
            Assert.DoesNotContain("\"sectionId\"", timelineJson);
            Assert.Equal(8, dto.Signatures.Count);
            Assert.Equal(9, dto.Timeline.Count);
            Assert.All(dto.Timeline, e => Assert.False(e.DetailsHidden));

            Assert.Equal("Bravo Reviewer", dto.ReviewedByName);
            Assert.Equal("Alpha Head", dto.ApprovedByName);
            Assert.Equal("Reject", dto.ApprovalDecision);
            Assert.Equal("Flat-sample-remarks", dto.CertificateRemarks);

            Assert.Contains("Alpha Reviewer", json);
            Assert.Contains("Bravo Reviewer", json);
            Assert.Contains("Legacy Reviewer", json);
            Assert.Contains("Added-LabB-sig-comment", json);
            Assert.Contains("NullSec-approve-comment", json);

            Assert.DoesNotContain("Partial report", pdfText, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("Details hidden", pdfText, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("PARTIAL REPORT", wordText);
            Assert.DoesNotContain("Details hidden", wordText, StringComparison.OrdinalIgnoreCase);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task SingleLabSample_KeepsFlatFieldsTimelineAndSignaturesUnchanged()
    {
        var seed = await SeedSingleLabSampleAsync();

        var (dto, _, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);

        Assert.True(dto.AllSectionsVisible);
        Assert.Equal("Single Reviewer", dto.ReviewedByName);
        Assert.Equal("Single Head", dto.ApprovedByName);
        Assert.Equal("Approve", dto.ApprovalDecision);
        Assert.Equal("Single-lab-remarks", dto.CertificateRemarks);
        Assert.Equal(2, dto.Signatures.Count);
        Assert.Null(dto.HiddenSignatureCount);
        Assert.All(dto.Timeline, e => Assert.False(e.DetailsHidden));
        Assert.DoesNotContain("Partial report", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("PARTIAL REPORT", wordText);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task VoidedTwoLabSample_KeepsWholeSampleVoidEventSignatureAndReason()
    {
        var seed = await SeedTwoLabSampleAsync(includeVoid: true);

        var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);

        Assert.False(dto.AllSectionsVisible);
        Assert.Equal("Voided: Whole-sample-void-comment", dto.CertificateRemarks);
        Assert.Null(dto.ReviewedByName);
        Assert.Null(dto.ApprovedByName);
        Assert.Null(dto.ApprovalDecision);

        var voidEvent = Assert.Single(dto.Timeline, e => e.EventType == "SampleVoided");
        Assert.False(voidEvent.DetailsHidden);
        Assert.Equal("Corrector Person", voidEvent.PerformedByName);
        Assert.Equal("Whole-sample-void-comment", voidEvent.Comment);
        Assert.Contains(dto.Signatures, s => s.Meaning == "SampleVoided");

        Assert.DoesNotContain("Bravo Reviewer", json);
        Assert.DoesNotContain("Bravo Reviewer", pdfText);
        Assert.DoesNotContain("Bravo Reviewer", wordText);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ForCertificate_Final_LimitedViewer_KeepsResultsAndSignerBlocks_StripsUnreadFields()
    {
        var seed = await SeedTwoLabSampleAsync();

        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var labAOrder = await actDb.TestOrders.FirstAsync(o => o.SampleId == seed.SampleId && o.SectionId == seed.LabAId);
            actDb.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = labAOrder.Id,
                FromStep = WorkflowStep.Running,
                ToStep = WorkflowStep.Ready,
                Note = "LabA-history-note",
                PerformedByUserId = seed.ViewerAId,
                Timestamp = T0.AddMinutes(45).UtcDateTime
            });
            var labBOrder = await actDb.TestOrders.FirstAsync(o => o.SampleId == seed.SampleId && o.SectionId == seed.LabBId);
            actDb.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = labBOrder.Id,
                FromStep = WorkflowStep.Running,
                ToStep = WorkflowStep.Ready,
                Note = "LabB-secret-history-note",
                PerformedByUserId = seed.ViewerBId,
                Timestamp = T0.AddMinutes(50).UtcDateTime
            });
            await actDb.SaveChangesAsync();
        }

        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var result = await CreateController(db, seed.ViewerAId, T0).GetSummary(seed.SampleId, forCertificate: true);
        var ok = Assert.IsType<OkObjectResult>(result);
        var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
        var dto = Assert.IsType<SampleSummaryDto>(envelope.Data);
        var json = JsonSerializer.Serialize(dto, CamelJson);

        // Combined certificate decision preserved: both labs' results and signer blocks remain available
        Assert.True(dto.AllSectionsVisible);
        Assert.Equal(2, dto.Sections.Count);
        Assert.All(dto.Sections, s => Assert.True(s.CanView));
        Assert.Equal(2, dto.TestOrders.Count);
        Assert.All(dto.Sections, s => Assert.NotEmpty(s.Signatures));

        // Unread fields stripped for a limited viewer on a final sample
        Assert.Empty(dto.Timeline);
        Assert.Null(dto.ManualEntryCount);
        Assert.All(dto.TestOrders, o => Assert.Empty(o.WorkflowHistory));
        Assert.All(dto.TestOrders, o => Assert.Null(o.ProvenanceSummary));
        Assert.All(dto.Signatures, s => Assert.Null(s.Comment));
        Assert.All(dto.Sections.SelectMany(s => s.Signatures), s => Assert.Null(s.Comment));
        Assert.DoesNotContain(dto.Signatures, s => s.PrintedName is "Legacy Reviewer" or "AddLab Person" or "Bravo Reviewer" or "Bravo Head");

        foreach (var secret in new[]
        {
            "LabB-secret-comment-rev", "LabB-secret-comment-rej", "LabB-secret-history-note",
            "LabA-history-note", "LabA-secret-comment-rev", "LabA-secret-comment-app",
            "Legacy-unlinked-comment", "Added-LabB-sig-comment", "NullSec-submit-comment",
            "NullSec-approve-comment", "NullSec-close-comment", "Whole-sample-prep-comment"
        })
        {
            Assert.DoesNotContain(secret, json);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ForCertificate_NotFinal_LimitedViewer_RemainsFullyScoped()
    {
        var seed = await SeedTwoLabSampleAsync();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var sample = await actDb.Samples.SingleAsync(s => s.Id == seed.SampleId);
            sample.Status = SampleStatus.UnderApproval;
            var labASignoff = await actDb.SampleSectionSignoffs.SingleAsync(s => s.SampleId == seed.SampleId && s.SectionId == seed.LabAId);
            labASignoff.Status = SectionSignoffStatus.UnderApproval;
            var labBSignoff = await actDb.SampleSectionSignoffs.SingleAsync(s => s.SampleId == seed.SampleId && s.SectionId == seed.LabBId);
            labBSignoff.Status = SectionSignoffStatus.UnderApproval;
            await actDb.SaveChangesAsync();
        }

        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var result = await CreateController(db, seed.ViewerAId, T0).GetSummary(seed.SampleId, forCertificate: true);
        var ok = Assert.IsType<OkObjectResult>(result);
        var envelope = Assert.IsType<ApiResponse<object>>(ok.Value);
        var dto = Assert.IsType<SampleSummaryDto>(envelope.Data);
        var json = JsonSerializer.Serialize(dto, CamelJson);

        Assert.False(dto.AllSectionsVisible);
        Assert.Single(dto.TestOrders);
        Assert.Equal(seed.LabAId, dto.TestOrders[0].SectionId);
        Assert.DoesNotContain("Bravo Reviewer", json);
        Assert.DoesNotContain("LabB-secret-comment-rev", json);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task TestsSelected_IsNotWholeSample_HiddenAndCountedAsUnlinked()
    {
        var seed = await SeedTwoLabSampleAsync();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var selector = await NewUserAsync(actDb, "Tests Selector", "ls_tsel", RoleType.Analyst,
                (await actDb.DocumentSections.SingleAsync(s => s.Id == seed.LabBId)).DepartmentId, [seed.LabBId]);
            await SignAsync(actDb, T0.AddMinutes(2), selector, SignatureMeaning.TestsSelected, seed.SampleId, "LabB-tests-selected-comment");
        }

        var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);

        Assert.DoesNotContain(dto.Signatures, s => s.Meaning == nameof(SignatureMeaning.TestsSelected));
        Assert.DoesNotContain("Tests Selector", json);
        Assert.DoesNotContain("LabB-tests-selected-comment", json);
        Assert.DoesNotContain("LabB-tests-selected-comment", pdfText);
        Assert.DoesNotContain("LabB-tests-selected-comment", wordText);
        Assert.Contains("\"hiddenUnlinkedSignatureCount\":3", json);
        Assert.Contains("3 signatures not shown: not linked to a laboratory", pdfText, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("3 signatures not shown: not linked to a laboratory", wordText, StringComparison.OrdinalIgnoreCase);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task RepeatedReviewLinkedOnlyByReviewExceptionLists_AndCloseRetestNewSampleSignatures_FollowSectionLinks()
    {
        var seed = await SeedTwoLabSampleAsync();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var deptId = (await actDb.DocumentSections.SingleAsync(s => s.Id == seed.LabBId)).DepartmentId;
            var repRevA = await NewUserAsync(actDb, "Repeat Rev A", "ls_rreva", RoleType.Reviewer, deptId, [seed.LabAId]);
            var repRevB = await NewUserAsync(actDb, "Repeat Rev B", "ls_rrevb", RoleType.Reviewer, deptId, [seed.LabBId]);
            var closerB = await NewUserAsync(actDb, "Closer B", "ls_clsb", RoleType.SectionHead, deptId, [seed.LabBId]);
            var retestHeadB = await NewUserAsync(actDb, "Retest Head B", "ls_retb", RoleType.SectionHead, deptId, [seed.LabBId]);
            var newSampleHeadA = await NewUserAsync(actDb, "NewSample Head A", "ls_newa", RoleType.SectionHead, deptId, [seed.LabAId]);

            var repSigA = await SignAsync(actDb, T0.AddHours(1).AddMinutes(10), repRevA, SignatureMeaning.Reviewed, seed.SampleId, "RepRevA-comment");
            var repSigB = await SignAsync(actDb, T0.AddHours(2).AddMinutes(10), repRevB, SignatureMeaning.Reviewed, seed.SampleId, "RepRevB-comment");
            var closeSigB = await SignAsync(actDb, T0.AddHours(3).AddMinutes(10), closerB, SignatureMeaning.TestingClosed, seed.SampleId, "CloseB-comment");
            var retestSigB = await SignAsync(actDb, T0.AddHours(3).AddMinutes(20), retestHeadB, SignatureMeaning.RetestRequested, seed.SampleId, "RetestB-comment");
            var newSampleSigA = await SignAsync(actDb, T0.AddHours(4).AddMinutes(10), newSampleHeadA, SignatureMeaning.NewSampleRequested, seed.SampleId, "NewSampleA-comment");

            // Linked ONLY by ReviewExceptionLists (NOT SampleSectionSignoff.ReviewSignatureId)
            actDb.ReviewExceptionLists.AddRange(
                NewReviewLink(seed.SampleId, seed.LabAId, repRevA, repSigA, T0.AddHours(1).AddMinutes(10)),
                NewReviewLink(seed.SampleId, seed.LabBId, repRevB, repSigB, T0.AddHours(2).AddMinutes(10)));

            var signoffA = await actDb.SampleSectionSignoffs.SingleAsync(s => s.SampleId == seed.SampleId && s.SectionId == seed.LabAId);
            signoffA.ApprovalSignatureId = newSampleSigA;
            var signoffB = await actDb.SampleSectionSignoffs.SingleAsync(s => s.SampleId == seed.SampleId && s.SectionId == seed.LabBId);
            signoffB.CloseSignatureId = closeSigB;
            signoffB.ApprovalSignatureId = retestSigB;
            await actDb.SaveChangesAsync();
        }

        var (dtoA, jsonA, _, _) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);
        Assert.Contains(dtoA.Signatures, s => s.PrintedName == "Repeat Rev A");
        Assert.Contains(dtoA.Signatures, s => s.PrintedName == "NewSample Head A");
        Assert.DoesNotContain(dtoA.Signatures, s => s.PrintedName == "Repeat Rev B");
        Assert.DoesNotContain(dtoA.Signatures, s => s.PrintedName == "Closer B");
        Assert.DoesNotContain(dtoA.Signatures, s => s.PrintedName == "Retest Head B");
        Assert.DoesNotContain("RepRevB-comment", jsonA);
        Assert.DoesNotContain("CloseB-comment", jsonA);
        Assert.DoesNotContain("RetestB-comment", jsonA);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task SamePersonSigningBothLabsAndTwiceInOne_AttributedByRecordedLinksOnly()
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labAId = scenario.Section.Id;
        var labBId = TestServiceFactory.EnsureMicroSection(db).Id;
        var deptId = scenario.Section.DepartmentId;

        db.TestDefinitions.Add(new TestDefinition { Code = TestData.Unique("TAMC_SP"), DisplayName = "Count", SectionId = labBId, WorkflowType = WorkflowType.CountTest });
        var microCode = db.TestDefinitions.Local.Last().Code;
        db.TestOrders.Add(new TestOrder { SampleId = sampleId, TestCode = microCode, SectionId = labBId, Status = ApprovalStatus.Reviewed, CurrentStep = WorkflowStep.Reviewed });
        await db.SaveChangesAsync();

        var dualUser = await NewUserAsync(db, "Dual Signer", "ls_dual", RoleType.Reviewer, deptId, [labAId, labBId]);
        var viewerA = await NewUserAsync(db, "Viewer A Only", "ls_vaonly", RoleType.Reviewer, deptId, [labAId]);

        var sigA1 = await SignAsync(db, T0.AddHours(1), dualUser, SignatureMeaning.Reviewed, sampleId, "Dual-A-first");
        var sigA2 = await SignAsync(db, T0.AddHours(2), dualUser, SignatureMeaning.Reviewed, sampleId, "Dual-A-second");
        var sigB1 = await SignAsync(db, T0.AddHours(3), dualUser, SignatureMeaning.Reviewed, sampleId, "Dual-B-only");

        db.SampleSectionSignoffs.AddRange(
            new SampleSectionSignoff { SampleId = sampleId, SectionId = labAId, Status = SectionSignoffStatus.UnderApproval, ReviewedByUserId = dualUser, ReviewedAt = T0.AddHours(2).UtcDateTime, ReviewSignatureId = sigA2 },
            new SampleSectionSignoff { SampleId = sampleId, SectionId = labBId, Status = SectionSignoffStatus.UnderApproval, ReviewedByUserId = dualUser, ReviewedAt = T0.AddHours(3).UtcDateTime, ReviewSignatureId = sigB1 });
        db.ReviewExceptionLists.AddRange(
            NewReviewLink(sampleId, labAId, dualUser, sigA1, T0.AddHours(1)),
            NewReviewLink(sampleId, labAId, dualUser, sigA2, T0.AddHours(2)),
            NewReviewLink(sampleId, labBId, dualUser, sigB1, T0.AddHours(3)));
        await db.SaveChangesAsync();

        var (dto, json, _, _) = await FetchAllViaControllerAsync(sampleId, viewerA);
        Assert.Equal(2, dto.Signatures.Count);
        Assert.Contains(dto.Signatures, s => s.Comment == "Dual-A-first");
        Assert.Contains(dto.Signatures, s => s.Comment == "Dual-A-second");
        Assert.DoesNotContain("Dual-B-only", json);
        Assert.Equal(1, dto.HiddenSignatureCount);
        Assert.Contains("\"hiddenUnlinkedSignatureCount\":0", json);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task ZeroHiddenSignatures_EmitsZeroMarkers_NotNull()
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labAId = scenario.Section.Id;
        var labBId = TestServiceFactory.EnsureMicroSection(db).Id;
        var deptId = scenario.Section.DepartmentId;

        var microCode = TestData.Unique("TAMC_ZH");
        db.TestDefinitions.Add(new TestDefinition { Code = microCode, DisplayName = "Count", SectionId = labBId, WorkflowType = WorkflowType.CountTest });
        db.TestOrders.Add(new TestOrder { SampleId = sampleId, TestCode = microCode, SectionId = labBId, Status = ApprovalStatus.InProgress, CurrentStep = WorkflowStep.Running });
        await db.SaveChangesAsync();

        var revA = await NewUserAsync(db, "Only A Rev", "ls_oa", RoleType.Reviewer, deptId, [labAId]);
        var viewerA = await NewUserAsync(db, "Viewer A Zero", "ls_vaz", RoleType.Reviewer, deptId, [labAId]);
        var sigA = await SignAsync(db, T0.AddHours(1), revA, SignatureMeaning.Reviewed, sampleId, "Only-A-comment");

        db.SampleSectionSignoffs.AddRange(
            new SampleSectionSignoff { SampleId = sampleId, SectionId = labAId, Status = SectionSignoffStatus.UnderApproval, ReviewedByUserId = revA, ReviewedAt = T0.AddHours(1).UtcDateTime, ReviewSignatureId = sigA },
            new SampleSectionSignoff { SampleId = sampleId, SectionId = labBId, Status = SectionSignoffStatus.InTesting });
        db.ReviewExceptionLists.Add(NewReviewLink(sampleId, labAId, revA, sigA, T0.AddHours(1)));
        await db.SaveChangesAsync();

        var (dto, json, _, _) = await FetchAllViaControllerAsync(sampleId, viewerA);
        Assert.False(dto.AllSectionsVisible);
        Assert.Equal(0, dto.HiddenSignatureCount);
        Assert.Contains("\"hiddenSignatureCount\":0", json);
        Assert.Contains("\"hiddenUnlinkedSignatureCount\":0", json);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task PropagatedOutcome_PartialPdfWord_PrintsVisibleSectionDecisionAndTime()
    {
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var scenario = TitrationScenario.Seed(db, new TitrationScenario.Options { ExistingUserId = fixture.SeededUserId });
        var sampleId = scenario.Order.SampleId;
        var labAId = scenario.Section.Id;
        var labBId = TestServiceFactory.EnsureMicroSection(db).Id;
        var deptId = scenario.Section.DepartmentId;

        var microCode = TestData.Unique("TAMC_PO");
        db.TestDefinitions.Add(new TestDefinition { Code = microCode, DisplayName = "Count", SectionId = labBId, WorkflowType = WorkflowType.CountTest });
        db.TestOrders.Add(new TestOrder { SampleId = sampleId, TestCode = microCode, SectionId = labBId, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved });
        await db.SaveChangesAsync();

        var revA = await NewUserAsync(db, "Prop Rev A", "ls_pra", RoleType.Reviewer, deptId, [labAId]);
        var headA = await NewUserAsync(db, "Prop Head A", "ls_pha", RoleType.SectionHead, deptId, [labAId]);
        var viewerA = await NewUserAsync(db, "Prop Viewer A", "ls_pva", RoleType.Reviewer, deptId, [labAId]);

        db.SampleSectionSignoffs.AddRange(
            new SampleSectionSignoff
            {
                SampleId = sampleId,
                SectionId = labAId,
                Status = SectionSignoffStatus.Approved,
                ReviewedByUserId = revA,
                ReviewedAt = T0.AddHours(1).UtcDateTime,
                ApprovedByUserId = headA,
                ApprovedAt = T0.AddHours(2).UtcDateTime,
                ApprovalDecision = ApprovalDecision.RetestRetainedSample
            },
            new SampleSectionSignoff { SampleId = sampleId, SectionId = labBId, Status = SectionSignoffStatus.Approved });
        var sample = await db.Samples.SingleAsync(s => s.Id == sampleId);
        sample.Status = SampleStatus.Approved;
        await db.SaveChangesAsync();

        var (dto, _, pdfText, wordText) = await FetchAllViaControllerAsync(sampleId, viewerA);
        Assert.False(dto.AllSectionsVisible);
        Assert.Null(dto.ApprovedByName);
        Assert.Contains("Prop Rev A", pdfText);
        Assert.Contains("Prop Head A", pdfText);
        Assert.Contains("Prop Rev A", wordText);

        // The head who approved the retest sample did not request the retest:
        // the outcome carries the name and time, the request carries neither.
        var rows = ReportDocumentMapper.VisibleSectionDecisionRows(dto, TimeZoneInfo.Utc);
        var approvedAt = ReportDocumentMapper.Dt(T0.AddHours(2).UtcDateTime, TimeZoneInfo.Utc);
        Assert.Equal($"Approved after retest · Prop Head A · {approvedAt}",
            Assert.Single(rows, r => r.Label.StartsWith("Decision (", StringComparison.Ordinal)).Value);
        Assert.Equal("Retest retained sample",
            Assert.Single(rows, r => r.Label.StartsWith("Earlier request (", StringComparison.Ordinal)).Value, ignoreCase: true);
        Assert.Contains("Approved after retest", wordText);
        Assert.DoesNotContain("RetestRetainedSample", wordText);
    }

    [Theory]
    [InlineData("Approved", "Approve", "Approve")]
    [InlineData("Rejected", "NewSampleRequest", "Rejected after retest")]
    [InlineData("RetestRequested", "RetestRetainedSample", "Retest retained sample")]
    public void VisibleSectionDecisionRows_NamesTheDecisionThatPersonMade(string status, string decision, string expected)
    {
        var dto = new SampleSummaryDto
        {
            Sections = [new SampleSectionSummaryDto { SectionName = "Lab", CanView = true, Status = status, ApprovalDecision = decision, ApprovedByName = "Head" }]
        };
        var row = Assert.Single(ReportDocumentMapper.VisibleSectionDecisionRows(dto, null), r => r.Label == "Decision (Lab)");
        Assert.Equal($"{expected} · Head", row.Value, ignoreCase: true);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task BuildReportDocumentAsync_TwoLabSample_IsCompleteAndNotPartial()
    {
        var seed = await SeedTwoLabSampleAsync();
        await using var db = fixture.CreateDbContext(new FixedTimeProvider(T0));
        var doc = await CreateSummaryService(db, T0).BuildReportDocumentAsync(seed.SampleId);
        Assert.NotNull(doc);
        var pdfBytes = await new PdfGenerator().GenerateReportAsync(doc!);
        using var pdf = PdfDocument.Open(pdfBytes);
        var text = string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));

        Assert.DoesNotContain("Partial report", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Details hidden", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("not shown", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Alpha Reviewer", text);
        Assert.Contains("Bravo Reviewer", text);
        Assert.Contains("Alpha Head", text);
        Assert.Contains("Bravo Head", text);
        Assert.Contains("Legacy Reviewer", text);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    [Trait("Requirement", "FS-RPT-010")]
    public async Task FilterTimeline_OutOfScopeSectionEventHiddenUnconditionally_EvenWhenAllCurrentSectionsVisible()
    {
        var seed = await SeedSingleLabSampleAsync();
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var otherSection = TestServiceFactory.EnsureMicroSection(actDb);
            var otherUser = await NewUserAsync(actDb, "Removed Lab Actor", "ls_rem", RoleType.Reviewer, otherSection.DepartmentId, [otherSection.Id]);
            AddEvent(actDb, seed.SampleId, ReviewWorkflowEventType.ReviewCompleted, otherUser, "Removed Lab Actor",
                T0.AddHours(3), "Removed-lab-secret-comment", sectionId: otherSection.Id);
            await actDb.SaveChangesAsync();
        }

        var (dto, json, pdfText, wordText) = await FetchAllViaControllerAsync(seed.SampleId, seed.ViewerAId);
        // All CURRENT sections on the sample (only Lab A) are visible, yet the event for the other section MUST be hidden
        Assert.True(dto.AllSectionsVisible);
        var hiddenEv = Assert.Single(dto.Timeline, e => e.Timestamp == T0.AddHours(3).UtcDateTime);
        Assert.True(hiddenEv.DetailsHidden);
        Assert.Equal(string.Empty, hiddenEv.PerformedByName);
        Assert.Null(hiddenEv.Comment);
        Assert.DoesNotContain("Removed Lab Actor", json);
        Assert.DoesNotContain("Removed-lab-secret-comment", json);
        Assert.DoesNotContain("Removed Lab Actor", pdfText);
        Assert.DoesNotContain("Removed Lab Actor", wordText);
    }
}
