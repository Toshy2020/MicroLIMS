using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Imaging;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Tests.Fixtures;
using SkiaSharp;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[CollectionDefinition(nameof(EvidencePhotoReportPostgresTests))]
public sealed class EvidencePhotoReportDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EvidencePhotoReportPostgresTests))]
[Trait("URS", "URS-PHO-005")]
[Trait("Requirement", "FS-PHO-005")]
public sealed class EvidencePhotoReportPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset FixedNow = new(2030, 5, 10, 14, 30, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider FixedTime = new(FixedNow);
    private static readonly LabClock FixedClock = new(FixedTime, TimeZoneInfo.CreateCustomTimeZone("FixtureLab", TimeSpan.FromHours(2), "Fixture Lab", "Fixture Lab"));

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-006")]
    public async Task SummaryPdf_PrintsSignedRecordNameMeaningAndSigningTimeWithOffset()
    {
        var scenario = await SeedScenarioAsync();
        int signatureId;
        await using (var arrangeDb = fixture.CreateDbContext(FixedTime))
        {
            var signer = await arrangeDb.Users.AsNoTracking().SingleAsync(u => u.Id == scenario.ActorId);
            var signature = new ElectronicSignature
            {
                EntityType = nameof(Sample), EntityId = scenario.SampleId, UserId = signer.Id,
                UserFullNameSnapshot = signer.FullName, UsernameSnapshot = signer.Username,
                RoleSnapshot = "Analyst", MeaningOfSignature = SignatureMeaning.Reviewed,
                SignedAt = new DateTime(2026, 1, 15, 10, 5, 0, DateTimeKind.Utc)
            };
            arrangeDb.ElectronicSignatures.Add(signature);
            await arrangeDb.SaveChangesAsync();
            // Bind the review signature to Section A via the real sign-off link so a Section A
            // viewer can see it (G42 hides unattributable signatures when another section is hidden).
            arrangeDb.SampleSectionSignoffs.Add(new SampleSectionSignoff
            {
                SampleId = scenario.SampleId,
                SectionId = scenario.SectionAId,
                Status = SectionSignoffStatus.UnderApproval,
                ReviewedByUserId = signer.Id,
                ReviewedAt = signature.SignedAt,
                ReviewSignatureId = signature.Id
            });
            await arrangeDb.SaveChangesAsync();
            signatureId = signature.Id;
        }

        byte[] bytes;
        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var result = await CreateSummaryService(actDb, new InMemoryFileStorageService())
                .GenerateSummaryPdfAsync(scenario.SampleId, [scenario.SectionAId]);
            Assert.NotNull(result);
            bytes = result.Value.bytes;
        }

        await using var assertDb = fixture.CreateDbContext(FixedTime);
        var signed = await assertDb.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == signatureId);
        using var pdf = PdfDocument.Open(bytes);
        var text = string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
        Assert.Contains(signed.UserFullNameSnapshot + " @" + signed.UsernameSnapshot, text);
        Assert.Contains("15-Jan-2026 12:05 +02:00", text);
        Assert.Contains("I have reviewed the test data and confirm it is complete and accurate.", text);
    }

    [PostgresFact]
    public async Task SummaryPdf_WithIncludePhotosTrue_EmbedsNonVoidedPhotosAndCaptions_AndExcludesVoided()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var activePng = CreatePng(320, 200, SKColors.Navy);
        var voidedPng = CreatePng(320, 200, SKColors.DarkRed);

        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(actDb, storage);
            await svc.UploadAsync(
                new PhotoTarget.Location(s.LocationAId, s.StepAName),
                activePng,
                "active-plate.png",
                "image/png",
                "Active CFU plate",
                null,
                "Re-photographed during supervisory count review",
                s.ActorId);

            var voided = await svc.UploadAsync(
                new PhotoTarget.Location(s.LocationAId, s.StepAName),
                voidedPng,
                "voided-plate.png",
                "image/png",
                "Voided blurry photo",
                null,
                "Initial blurred shot uploaded after reading",
                s.ActorId);

            await svc.VoidAsync(voided.Id, "Blurred plate image replaced by clear shot", s.ActorId);
        }

        byte[] pdfBytes;
        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var summaryService = CreateSummaryService(actDb, storage);
            var res = await summaryService.GenerateSummaryPdfAsync(s.SampleId, [s.SectionAId], includePhotos: true);
            Assert.NotNull(res);
            pdfBytes = res.Value.bytes;
        }

        using var pdf = PdfDocument.Open(pdfBytes);
        var images = pdf.GetPages().SelectMany(p => p.GetImages()).ToList();
        Assert.Single(images);

        var appendixPage = Assert.Single(pdf.GetPages(), p => p.GetImages().Any());
        var text = string.Join(" ", appendixPage.GetWords().Select(w => w.Text));
        Assert.Contains("EVIDENCE PHOTOS APPENDIX", text);
        Assert.Contains(s.TestCodeA, text);
        Assert.Contains(s.StepAName, text);
        Assert.Contains(s.LocationAName, text);
        Assert.Contains("10-May-2030 16:30 +02:00", text);
        Assert.Contains("Active CFU plate", text);
        Assert.Contains("Evidence Actor", text);
        Assert.Contains("Added later: Re-photographed during supervisory count review", text);
        Assert.DoesNotContain("Voided blurry photo", text);
        Assert.DoesNotContain("Initial blurred shot uploaded after reading", text);
    }

    [PostgresFact]
    public async Task SummaryPdf_WithIncludePhotosFalse_OmitsPhotoAppendix()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var activePng = CreatePng(320, 200, SKColors.ForestGreen);

        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            await CreatePhotoService(actDb, storage).UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                activePng,
                "active-plate.png",
                "image/png",
                "Plate should not appear when unchecked",
                null,
                "Uploaded after reading for verification",
                s.ActorId);
        }

        byte[] pdfBytes;
        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var summaryService = CreateSummaryService(actDb, storage);
            var res = await summaryService.GenerateSummaryPdfAsync(s.SampleId, [s.SectionAId], includePhotos: false);
            Assert.NotNull(res);
            pdfBytes = res.Value.bytes;
        }

        using var pdf = PdfDocument.Open(pdfBytes);
        Assert.Empty(pdf.GetPages().SelectMany(p => p.GetImages()));
        var text = string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
        Assert.DoesNotContain("EVIDENCE PHOTOS APPENDIX", text);
        Assert.DoesNotContain("Plate should not appear when unchecked", text);
    }

    [PostgresFact]
    public async Task CertificateDocument_NeverIncludesEvidencePhotos()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();

        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            await CreatePhotoService(actDb, storage).UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                CreatePng(320, 200, SKColors.SteelBlue),
                "plate.png",
                "image/png",
                "Certificate must not include me",
                null,
                "Uploaded after reading for audit record",
                s.ActorId);
        }

        await using var assertDb = fixture.CreateDbContext(FixedTime);
        var summaryService = CreateSummaryService(assertDb, storage);
        var coaSummary = await summaryService.GetCertificateSummaryAsync(s.SampleId, [s.SectionAId]);
        var archivedDoc = await summaryService.BuildReportDocumentAsync(s.SampleId);

        Assert.NotNull(coaSummary);
        const string photoCaption = "Certificate must not include me";
        Assert.True(await assertDb.EvidencePhotos.AsNoTracking()
            .AnyAsync(p => p.CountTestReadingId == s.CountReadingId && p.Caption == photoCaption && p.VoidedAtUtc == null));
        var certificate = System.Text.Json.JsonSerializer.Serialize(coaSummary.Certificate);
        Assert.DoesNotContain(photoCaption, certificate);
        Assert.DoesNotContain("Evidence Photos", certificate, StringComparison.OrdinalIgnoreCase);
        Assert.NotNull(archivedDoc);
        Assert.Empty(archivedDoc.Blocks.OfType<ImageBlock>());
        Assert.DoesNotContain(archivedDoc.Blocks.OfType<HeadingBlock>(), b => b.Text.Contains("Evidence Photos", StringComparison.OrdinalIgnoreCase));
    }

    [PostgresFact]
    public async Task ListForSampleAsync_FiltersByReadableSections_AndDeniesUnreadableSample()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();

        int photoAId;
        int photoBId;
        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(actDb, storage);
            photoAId = (await svc.UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                CreatePng(160, 120, SKColors.Blue),
                "secA.png",
                "image/png",
                "Section A plate",
                null,
                "Added later in section A for verification",
                s.ActorId)).Id;

            photoBId = (await svc.UploadAsync(
                new PhotoTarget.Pending(s.OrderBId, s.StepBName),
                CreatePng(160, 120, SKColors.Orange),
                "secB.png",
                "image/png",
                "Section B plate",
                null,
                null,
                s.SectionBActorId)).Id;
        }

        await using (var assertDb = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(assertDb, storage);
            var sectionAPhotos = await svc.ListForSampleAsync(s.SampleId, s.ActorId);
            var single = Assert.Single(sectionAPhotos);
            Assert.Equal(photoAId, single.Id);
            Assert.DoesNotContain(sectionAPhotos, p => p.Id == photoBId);

            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => svc.ListForSampleAsync(s.SampleId, s.OutsiderId));
        }

        // Verify A2: Pending(testOrderId, stepName, sampleLocationId) lists both plain location-pending and plate-keyed pending.
        await using (var actDb = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(actDb, storage);
            await svc.UploadAsync(
                new PhotoTarget.Pending(s.OrderBId, s.StepBName, s.LocationBId),
                CreatePng(160, 120, SKColors.Purple),
                "loc-plain.png",
                "image/png",
                "Plain loc pending",
                null,
                null,
                s.SectionBActorId);
            await svc.UploadAsync(
                new PhotoTarget.Pending(s.OrderBId, s.StepBName, s.LocationBId, "plate-2"),
                CreatePng(160, 120, SKColors.Teal),
                "loc-plate.png",
                "image/png",
                "Plate keyed loc pending",
                null,
                null,
                s.SectionBActorId);
        }

        await using (var assertDb = fixture.CreateDbContext(FixedTime))
        {
            var locPending = await CreatePhotoService(assertDb, storage)
                .ListAsync(new PhotoTarget.Pending(s.OrderBId, s.StepBName, s.LocationBId), s.SectionBActorId);
            Assert.Equal(2, locPending.Count);
            Assert.Contains(locPending, p => p.Caption == "Plain loc pending");
            Assert.Contains(locPending, p => p.Caption == "Plate keyed loc pending");
        }
    }

    private static SampleSummaryService CreateSummaryService(MicroLimsDbContext db, InMemoryFileStorageService storage) =>
        new(
            db,
            new PdfGenerator(),
            new WordGenerator(),
            TestServiceFactory.ReviewGate(db),
            new OosGate(db, new OosOpeningRule(db)),
            FixedTime,
            FixedClock,
            fileStorage: storage,
            photoDerivatives: new PhotoDerivatives());

    private static EvidencePhotoService CreatePhotoService(MicroLimsDbContext db, InMemoryFileStorageService storage) =>
        new(
            db,
            storage,
            new PhotoDerivatives(),
            new EvidencePhotoFileValidator(EvidencePhotoFileValidator.DefaultMaxFileSizeBytes),
            new UserSectionScopeService(db),
            TestServiceFactory.Competency(db, FixedClock),
            TestServiceFactory.SopCapture(db, FixedTime),
            new AuditEventService(db, new DatabaseSequenceHelper(db), FixedTime),
            FixedTime,
            NullLogger<EvidencePhotoService>.Instance);

    private static byte[] CreatePng(int width, int height, SKColor color)
    {
        using var bmp = new SKBitmap(width, height);
        using (var canvas = new SKCanvas(bmp))
            canvas.Clear(color);
        using var image = SKImage.FromBitmap(bmp);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    private sealed record Scenario(
        int ActorId,
        int SectionBActorId,
        int OutsiderId,
        int SectionAId,
        int SampleId,
        int CountReadingId,
        string TestCodeA,
        int OrderBId,
        string StepBName,
        int LocationBId,
        int LocationAId,
        string LocationAName,
        string StepAName);

    private async Task<Scenario> SeedScenarioAsync()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        await using var db = fixture.CreateDbContext(FixedTime);

        var analystRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.Analyst);
        var labA = new DocumentSection { Code = $"MA{token}", Name = $"Micro A {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var labB = new DocumentSection { Code = $"MB{token}", Name = $"Micro B {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var labC = new DocumentSection { Code = $"MC{token}", Name = $"Micro C {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Routine {token}", IsActive = true };
        var item = new Item { Name = $"Item {token}", Code = $"I{token}", Category = SampleCategory.FinishedProduct };
        var actor = new User { FullName = "Evidence Actor", Username = $"actor_{token}", RoleId = analystRole.Id, IsActive = true };
        var actorB = new User { FullName = "Section B Actor", Username = $"actorb_{token}", RoleId = analystRole.Id, IsActive = true };
        var outsider = new User { FullName = "Outsider User", Username = $"out_{token}", RoleId = analystRole.Id, IsActive = true };

        db.AddRange(labA, labB, labC, cause, item, actor, actorB, outsider);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = actor.Id, DepartmentId = labA.DepartmentId, SectionId = labA.Id },
            new UserOrgMembership { UserId = actorB.Id, DepartmentId = labB.DepartmentId, SectionId = labB.Id },
            new UserOrgMembership { UserId = outsider.Id, DepartmentId = labC.DepartmentId, SectionId = labC.Id });

        const string stepA = "Plate Count";
        const string stepB = "Water Count";
        var defA = new TestDefinition
        {
            Code = $"TA-{token}",
            DisplayName = $"Count A {token}",
            SectionId = labA.Id,
            WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = stepA, StepType = StepType.PlateCount, IsFinalStep = true }]
        };
        var defB = new TestDefinition
        {
            Code = $"TB-{token}",
            DisplayName = $"Count B {token}",
            SectionId = labB.Id,
            WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = stepB, StepType = StepType.PlateCount, IsFinalStep = true }]
        };

        var sample = new Sample
        {
            ReferenceNumber = $"S-RPT-{token}",
            ControlNumber = $"C-RPT-{token}",
            Category = SampleCategory.FinishedProduct,
            ItemId = item.Id,
            CauseOfTestingId = cause.Id,
            ReceivedByUserId = actor.Id,
            ReceivedAt = FixedNow.UtcDateTime,
            Status = SampleStatus.InTesting
        };
        var orderA = new TestOrder { Sample = sample, TestCode = defA.Code, SectionId = labA.Id, CurrentStep = WorkflowStep.Ready, Status = ApprovalStatus.Pending };
        var orderB = new TestOrder { Sample = sample, TestCode = defB.Code, SectionId = labB.Id, CurrentStep = WorkflowStep.Incubating };
        var readingA = new CountTestReading
        {
            TestOrder = orderA,
            StepName = stepA,
            PlateReadings = "12,14",
            DilutionFactor = 1,
            ReportedResult = "13",
            Status = ResultStatus.WithinLimits,
            EnteredByUserId = actor.Id,
            EnteredAt = FixedNow.UtcDateTime
        };
        var locB = new SampleLocation { Sample = sample, TestOrder = orderB, LocationType = LocationType.Room };

        var dept = new Department { Name = $"Appendix Dept {token}" };
        var room = new Room { Name = "Appendix Sampling Room " + token, Department = dept };
        var locA = new SampleLocation
        {
            Sample = sample, TestOrder = orderA, LocationType = LocationType.Room,
            RoomTestConfiguration = new RoomTestConfiguration { Room = room, TestCode = defA.Code },
            EnteredAt = FixedNow.UtcDateTime, EnteredByUserId = actor.Id, Status = ResultStatus.WithinLimits
        };
        db.AddRange(defA, defB, sample, orderA, orderB, readingA, locB, locA);
        await db.SaveChangesAsync();

        return new Scenario(actor.Id, actorB.Id, outsider.Id, labA.Id, sample.Id, readingA.Id, defA.Code, orderB.Id, stepB, locB.Id, locA.Id, room.Name, stepA);
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
