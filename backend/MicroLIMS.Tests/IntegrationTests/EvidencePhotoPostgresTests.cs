using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Imaging;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using SkiaSharp;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[CollectionDefinition(nameof(EvidencePhotoPostgresTests))]
public sealed class EvidencePhotoDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EvidencePhotoPostgresTests))]
public sealed class EvidencePhotoPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset FixedNow = new(2030, 5, 10, 14, 30, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider FixedTime = new(FixedNow);
    private static readonly LabClock FixedClock = new(FixedTime, LabClock.ResolveTimeZone("Africa/Cairo"));

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-001")]
    public async Task Upload_stores_byte_identical_original_derivatives_and_audit_for_every_target_kind()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var originalPng = CreatePng(600, 300);
        var expectedSha = Convert.ToHexString(SHA256.HashData(originalPng)).ToLowerInvariant();

        var targets = new (PhotoTarget Target, bool Locked, string? Reason)[]
        {
            (new PhotoTarget.CountReading(s.CountReadingId), true, "Added later for count plate verification"),
            (new PhotoTarget.StepResult(s.UnlockedConfirmatoryStepResultId), false, null),
            (new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName), false, null),
            (new PhotoTarget.MediaChallenge(s.MediaChallengeId), false, null),
            (new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName, null, "plate-1"), false, null)
        };

        var createdIds = new List<int>();
        foreach (var (target, locked, reason) in targets)
        {
            await using var actDb = fixture.CreateDbContext(FixedTime);
            var svc = CreateService(actDb, storage);
            var dto = await svc.UploadAsync(
                target,
                originalPng,
                "plate.png",
                "image/png",
                "Plate caption",
                "2030-05-10T14:29:00Z",
                reason,
                s.ActorId);

            Assert.Equal(expectedSha, dto.Sha256);
            Assert.Equal(originalPng.LongLength, dto.SizeBytes);
            Assert.Equal("image/png", dto.ContentType);
            Assert.Equal("Plate caption", dto.Caption);
            Assert.Equal("2030-05-10T14:29:00Z", dto.DeviceCapturedAtText);
            Assert.Equal(locked, dto.AddedLater);
            Assert.Equal(reason, dto.AddedLaterReason);
            Assert.Equal(FixedNow.UtcDateTime, dto.UploadedAtUtc);
            createdIds.Add(dto.Id);
        }

        await using var assertDb = fixture.CreateDbContext();
        foreach (var id in createdIds)
        {
            var row = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == id);
            Assert.StartsWith($"evidence-photos/{FixedNow.UtcDateTime:yyyy}/", row.OriginalStorageKey);
            Assert.EndsWith($"/{expectedSha}.png", row.OriginalStorageKey);
            Assert.EndsWith($"/{expectedSha}-display.jpg", row.DisplayStorageKey);
            Assert.EndsWith($"/{expectedSha}-thumb.jpg", row.ThumbStorageKey);

            var storedOriginal = await storage.ReadAsync(row.OriginalStorageKey);
            Assert.Equal(originalPng, storedOriginal);

            var displayBytes = await storage.ReadAsync(row.DisplayStorageKey);
            var thumbBytes = await storage.ReadAsync(row.ThumbStorageKey);
            using var displayBmp = SKBitmap.Decode(displayBytes);
            using var thumbBmp = SKBitmap.Decode(thumbBytes);
            Assert.Equal(600, displayBmp.Width);
            Assert.Equal(320, thumbBmp.Width);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(EvidencePhoto) && a.EntityId == id.ToString() && a.Action == "Create");
            Assert.Equal(s.ActorId, audit.UserId);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(expectedSha, audit.NewValue);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-002")]
    public async Task Duplicate_upload_by_hash_and_target_returns_existing()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(120, 80);

        EvidencePhotoDto first;
        EvidencePhotoDto retry;
        EvidencePhotoDto differentStepSameLocation;
        await using (var act1 = fixture.CreateDbContext(FixedTime))
            first = await CreateService(act1, storage).UploadAsync(
                new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName),
                png, "plate.png", "image/png", "First", null, null, s.ActorId);

        await using (var act2 = fixture.CreateDbContext(FixedTime))
            retry = await CreateService(act2, storage).UploadAsync(
                new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName),
                png, "plate.png", "image/png", "Retry", null, null, s.ActorId);

        // Two different steps on the same location must not collide.
        await using (var act3 = fixture.CreateDbContext(FixedTime))
            differentStepSameLocation = await CreateService(act3, storage).UploadAsync(
                new PhotoTarget.Location(s.UnlockedLocationId, s.ConfirmatoryStepName),
                png, "plate.png", "image/png", "Other step", null, null, s.ActorId);

        Assert.Equal(first.Id, retry.Id);
        Assert.NotEqual(first.Id, differentStepSameLocation.Id);

        await using var assertDb = fixture.CreateDbContext();
        var countForStep = await assertDb.EvidencePhotos.AsNoTracking()
            .CountAsync(p => p.SampleLocationId == s.UnlockedLocationId && p.StepName == s.SelectiveStepName);
        Assert.Equal(1, countForStep);

        // Unique partial index rejects raw duplicate insert at database level as well.
        await using var tx = await assertDb.Database.BeginTransactionAsync();
        var duplicateInsertEx = await Assert.ThrowsAsync<PostgresException>(() =>
            assertDb.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "EvidencePhotos" (
                    "TestOrderId", "SampleLocationId", "StepName",
                    "OriginalStorageKey", "DisplayStorageKey", "ThumbStorageKey",
                    "Sha256", "SizeBytes", "ContentType", "UploadedByUserId", "UploadedAtUtc", "AddedLater")
                VALUES (
                    {s.OrderId}, {s.UnlockedLocationId}, {s.SelectiveStepName},
                    'k1', 'k2', 'k3', {first.Sha256}, 100, 'image/png', {s.ActorId}, {FixedNow.UtcDateTime}, false)
                """));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, duplicateInsertEx.SqlState);
        await tx.RollbackAsync();
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-003")]
    public async Task Append_only_triggers_reject_arbitrary_update_delete_truncate_and_second_void()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        EvidencePhotoDto created;
        await using (var act = fixture.CreateDbContext(FixedTime))
            created = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName),
                png, "plate.png", "image/png", "Original caption", null, null, s.ActorId);

        // Arbitrary UPDATE, DELETE, TRUNCATE must be rejected by DB triggers.
        foreach (var sql in new[]
        {
            $"UPDATE \"EvidencePhotos\" SET \"Caption\" = 'tampered' WHERE \"Id\" = {created.Id}",
            $"UPDATE \"EvidencePhotos\" SET \"Sha256\" = '0000' WHERE \"Id\" = {created.Id}",
            $"DELETE FROM \"EvidencePhotos\" WHERE \"Id\" = {created.Id}",
            "TRUNCATE \"EvidencePhotos\""
        })
        {
            await using var probe = fixture.CreateDbContext();
            await using var tx = await probe.Database.BeginTransactionAsync();
            var pgEx = await Assert.ThrowsAsync<PostgresException>(() => probe.Database.ExecuteSqlRawAsync(sql));
            Assert.Equal(PostgresErrorCodes.RaiseException, pgEx.SqlState);
            await tx.RollbackAsync();
        }

        // One-time void succeeds, second void rejected by both service and trigger.
        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreateService(act, storage).VoidAsync(created.Id, "Blurry plate photograph taken out of focus", s.ActorId);

        await using (var act2 = fixture.CreateDbContext(FixedTime))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(act2, storage).VoidAsync(created.Id, "Attempting a second void", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAlreadyVoided, ex.Code);
        }

        await using (var probe = fixture.CreateDbContext())
        {
            await using var tx = await probe.Database.BeginTransactionAsync();
            var pgEx = await Assert.ThrowsAsync<PostgresException>(() =>
                probe.Database.ExecuteSqlAsync(
                    $"UPDATE \"EvidencePhotos\" SET \"VoidReason\" = 'changed' WHERE \"Id\" = {created.Id}"));
            Assert.Equal(PostgresErrorCodes.RaiseException, pgEx.SqlState);
            await tx.RollbackAsync();
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-003")]
    public async Task Voided_photo_stays_visible_in_list_and_is_audited()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        EvidencePhotoDto uploaded;
        await using (var act = fixture.CreateDbContext(FixedTime))
            uploaded = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName),
                png, "plate.png", "image/png", "Cap", null, null, s.ActorId);

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var shortReasonEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(act, storage).VoidAsync(uploaded.Id, "too short", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoVoidReasonRequired, shortReasonEx.Code);

            await CreateService(act, storage).VoidAsync(uploaded.Id, "Wrong plate photographed by mistake", s.ActorId);
        }

        await using var assertDb = fixture.CreateDbContext();
        var listed = await CreateService(assertDb, storage).ListAsync(new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName), s.ActorId);
        var item = Assert.Single(listed);
        Assert.Equal(uploaded.Id, item.Id);
        Assert.Equal(FixedNow.UtcDateTime, item.VoidedAtUtc);
        Assert.Equal(s.ActorId, item.VoidedByUserId);
        Assert.Equal("Wrong plate photographed by mistake", item.VoidReason);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(EvidencePhoto) && a.EntityId == uploaded.Id.ToString() && a.Action == "Update");
        Assert.Equal(s.ActorId, audit.UserId);
        Assert.Equal("Wrong plate photographed by mistake", audit.Reason);
        Assert.Contains("Wrong plate photographed by mistake", audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-003")]
    public async Task Original_download_verifies_hash_and_records_audit_event()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(120, 90);

        EvidencePhotoDto uploaded;
        await using (var act = fixture.CreateDbContext(FixedTime))
            uploaded = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                png, "plate.png", "image/png", null, null, "Added later for archival verification", s.ActorId);

        byte[] downloaded;
        string contentType;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            (downloaded, contentType, _) = await CreateService(act, storage).GetOriginalAsync(uploaded.Id, s.ActorId);
        }

        Assert.Equal(png, downloaded);
        Assert.Equal("image/png", contentType);

        await using var assertDb = fixture.CreateDbContext();
        var audit = await assertDb.AuditLogs.AsNoTracking()
            .Include(a => a.Changes)
            .SingleAsync(a => a.ActionCode == "EvidencePhotoOriginalDownloaded" && a.EntityId == uploaded.Id.ToString());
        Assert.Equal(s.ActorId, audit.UserId);
        Assert.Equal(s.SampleId, audit.SampleId);
        Assert.Contains(audit.Changes, c => c.FieldName == "Sha256" && c.NewValue == uploaded.Sha256);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-003")]
    public async Task Original_download_refuses_tampered_bytes_and_missing_files_without_download_audit()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(120, 90);

        EvidencePhotoDto uploaded;
        await using (var act = fixture.CreateDbContext(FixedTime))
            uploaded = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                png, "plate.png", "image/png", null, null, "Added later for tamper check", s.ActorId);

        string origKey;
        string displayKey;
        await using (var readDb = fixture.CreateDbContext())
        {
            var row = await readDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == uploaded.Id);
            origKey = row.OriginalStorageKey;
            displayKey = row.DisplayStorageKey;
        }

        // Mutate original bytes in storage -> IntegrityFailed + zero download audit log.
        storage.Files[origKey] = [0x89, 0x50, 0x4E, 0x47, 0x00, 0x01, 0x02, 0x03];
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(act, storage).GetOriginalAsync(uploaded.Id, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoIntegrityFailed, ex.Code);
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.AuditLogs.AsNoTracking()
                .AnyAsync(a => a.ActionCode == "EvidencePhotoOriginalDownloaded" && a.EntityId == uploaded.Id.ToString()));
        }

        // Missing storage object -> EvidencePhoto.FileMissing.
        storage.Files.Remove(origKey);
        storage.Files.Remove(displayKey);
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);
            var origMissing = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.GetOriginalAsync(uploaded.Id, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoFileMissing, origMissing.Code);

            var dispMissing = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.GetDisplayAsync(uploaded.Id, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoFileMissing, dispMissing.Code);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-001")]
    public async Task Upload_refuses_caption_and_device_time_exceeding_max_length()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(80, 80);

        await using var act = fixture.CreateDbContext(FixedTime);
        var svc = CreateService(act, storage);

        var capEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            svc.UploadAsync(new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName), png, "p.png", "image/png", new string('c', 201), null, null, s.ActorId));
        Assert.Equal(MessageCodes.EvidencePhotoCaptionTooLong, capEx.Code);

        var timeEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            svc.UploadAsync(new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName), png, "p.png", "image/png", null, new string('t', 101), null, s.ActorId));
        Assert.Equal(MessageCodes.EvidencePhotoDeviceTimeTooLong, timeEx.Code);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-002")]
    public async Task Voided_photo_allows_reuploading_identical_bytes_on_all_targets()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        var targets = new (PhotoTarget Target, string? Reason)[]
        {
            (new PhotoTarget.CountReading(s.CountReadingId), "Re-upload after void on count reading"),
            (new PhotoTarget.StepResult(s.UnlockedConfirmatoryStepResultId), null),
            (new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName), null),
            (new PhotoTarget.MediaChallenge(s.MediaChallengeId), null),
            (new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName, null, "plate-1"), null)
        };

        var pairs = new List<(int FirstId, int SecondId)>();
        foreach (var (target, reason) in targets)
        {
            EvidencePhotoDto first;
            await using (var act1 = fixture.CreateDbContext(FixedTime))
                first = await CreateService(act1, storage).UploadAsync(target, png, "p.png", "image/png", null, null, reason, s.ActorId);

            await using (var act2 = fixture.CreateDbContext(FixedTime))
                await CreateService(act2, storage).VoidAsync(first.Id, "Blurry image replaced with clearer capture", s.ActorId);

            EvidencePhotoDto reupload;
            await using (var act3 = fixture.CreateDbContext(FixedTime))
                reupload = await CreateService(act3, storage).UploadAsync(target, png, "p.png", "image/png", null, null, reason, s.ActorId);

            Assert.NotEqual(first.Id, reupload.Id);
            Assert.Null(reupload.VoidedAtUtc);
            Assert.Equal(first.Sha256, reupload.Sha256);
            pairs.Add((first.Id, reupload.Id));
        }

        await using var assertDb = fixture.CreateDbContext();
        foreach (var (firstId, secondId) in pairs)
        {
            var voidedRow = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == firstId);
            var activeRow = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == secondId);
            Assert.NotNull(voidedRow.VoidedAtUtc);
            Assert.Null(activeRow.VoidedAtUtc);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-004")]
    public async Task Upload_and_void_refused_on_closed_sample_order_and_terminal_signoff_statuses()
    {
        var storage = new InMemoryFileStorageService();
        var png1 = CreatePng(90, 90, SKColors.Coral);
        var png2 = CreatePng(90, 90, SKColors.SlateBlue);

        // 1. Closed Sample.Status
        var sSample = await SeedScenarioAsync();
        EvidencePhotoDto pSample;
        await using (var act = fixture.CreateDbContext(FixedTime))
            pSample = await CreateService(act, storage).UploadAsync(new PhotoTarget.Pending(sSample.PendingOrderId, sSample.CountStepName), png1, "p.png", "image/png", null, null, null, sSample.ActorId);
        await using (var arrange = fixture.CreateDbContext())
        {
            var sample = await arrange.Samples.SingleAsync(x => x.Id == sSample.SampleId);
            sample.Status = SampleStatus.Approved;
            await arrange.SaveChangesAsync();
        }
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);
            var upEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.Pending(sSample.PendingOrderId, sSample.CountStepName), png2, "p.png", "image/png", null, null, null, sSample.ActorId));
            Assert.Equal(MessageCodes.SampleClosedForChanges, upEx.Code);
            var voidEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.VoidAsync(pSample.Id, "Void attempt after sample approval", sSample.ActorId));
            Assert.Equal(MessageCodes.SampleClosedForChanges, voidEx.Code);
        }

        // 2. Closed TestOrder.Status variants
        foreach (var orderStatus in new[] { ApprovalStatus.Approved, ApprovalStatus.Rejected, ApprovalStatus.Cancelled, ApprovalStatus.Voided })
        {
            var sOrd = await SeedScenarioAsync();
            EvidencePhotoDto pOrd;
            await using (var act = fixture.CreateDbContext(FixedTime))
                pOrd = await CreateService(act, storage).UploadAsync(new PhotoTarget.Pending(sOrd.PendingOrderId, sOrd.CountStepName), png1, "p.png", "image/png", null, null, null, sOrd.ActorId);
            await using (var arrange = fixture.CreateDbContext())
            {
                var ord = await arrange.TestOrders.SingleAsync(x => x.Id == sOrd.PendingOrderId);
                ord.Status = orderStatus;
                await arrange.SaveChangesAsync();
            }
            await using (var act = fixture.CreateDbContext(FixedTime))
            {
                var svc = CreateService(act, storage);
                var upEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    svc.UploadAsync(new PhotoTarget.Pending(sOrd.PendingOrderId, sOrd.CountStepName), png2, "p.png", "image/png", null, null, null, sOrd.ActorId));
                Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, upEx.Code);
                var voidEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    svc.VoidAsync(pOrd.Id, "Void attempt after order closed", sOrd.ActorId));
                Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, voidEx.Code);
            }
        }

        // 3. Terminal SampleSectionSignoff statuses (Rejected / Cancelled / Voided)
        foreach (var signoffStatus in new[] { SectionSignoffStatus.Rejected, SectionSignoffStatus.Cancelled, SectionSignoffStatus.Voided })
        {
            var sSig = await SeedScenarioAsync();
            EvidencePhotoDto pSig;
            await using (var act = fixture.CreateDbContext(FixedTime))
                pSig = await CreateService(act, storage).UploadAsync(new PhotoTarget.Pending(sSig.PendingOrderId, sSig.CountStepName), png1, "p.png", "image/png", null, null, null, sSig.ActorId);
            await using (var arrange = fixture.CreateDbContext())
            {
                arrange.SampleSectionSignoffs.Add(new SampleSectionSignoff
                {
                    SampleId = sSig.SampleId,
                    SectionId = sSig.SectionId,
                    Status = signoffStatus,
                    ApprovedByUserId = sSig.ReviewerId,
                    ApprovedAt = FixedNow.UtcDateTime
                });
                await arrange.SaveChangesAsync();
            }
            await using (var act = fixture.CreateDbContext(FixedTime))
            {
                var svc = CreateService(act, storage);
                var upEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    svc.UploadAsync(new PhotoTarget.Pending(sSig.PendingOrderId, sSig.CountStepName), png2, "p.png", "image/png", null, null, null, sSig.ActorId));
                Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, upEx.Code);
                var voidEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    svc.VoidAsync(pSig.Id, "Void attempt after section signoff terminal", sSig.ActorId));
                Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, voidEx.Code);
            }
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-005")]
    public async Task Location_target_validates_step_name_and_rejects_unlabeled_multi_step_upload()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(80, 80);

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);

            var invalidStep = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.Location(s.UnlockedLocationId, "NonExistentStep"), png, "p.png", "image/png", null, null, null, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoInvalidTarget, invalidStep.Code);

            var unlabeledMulti = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.Location(s.UnlockedLocationId, null), png, "p.png", "image/png", null, null, null, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoInvalidTarget, unlabeledMulti.Code);

            // Upload with valid step succeeds, and ListAsync with StepName: null returns it.
            await svc.UploadAsync(new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName), png, "p.png", "image/png", null, null, null, s.ActorId);
        }

        await using var assertDb = fixture.CreateDbContext();
        var list = await CreateService(assertDb, storage).ListAsync(new PhotoTarget.Location(s.UnlockedLocationId, null), s.ActorId);
        Assert.Single(list);
        Assert.Equal(s.SelectiveStepName, list[0].StepName);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-004")]
    public async Task Upload_to_other_section_reading_refused()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        EvidencePhotoDto uploaded;
        await using (var act = fixture.CreateDbContext(FixedTime))
            uploaded = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                png, "plate.png", "image/png", null, null, "Added later for cross-section test", s.ActorId);

        await using var outsiderAct = fixture.CreateDbContext(FixedTime);
        var outsiderService = CreateService(outsiderAct, storage);

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.UploadAsync(new PhotoTarget.CountReading(s.CountReadingId), png, "p.png", "image/png", null, null, "Added later attempt from other lab", s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.UploadAsync(new PhotoTarget.StepResult(s.UnlockedConfirmatoryStepResultId), png, "p.png", "image/png", null, null, null, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.UploadAsync(new PhotoTarget.Location(s.UnlockedLocationId, s.SelectiveStepName), png, "p.png", "image/png", null, null, null, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.UploadAsync(new PhotoTarget.MediaChallenge(s.MediaChallengeId), png, "p.png", "image/png", null, null, null, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.UploadAsync(new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName), png, "p.png", "image/png", null, null, null, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.ListAsync(new PhotoTarget.CountReading(s.CountReadingId), s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.GetDisplayAsync(uploaded.Id, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.GetOriginalAsync(uploaded.Id, s.OutsiderId));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            outsiderService.VoidAsync(uploaded.Id, "Cross-section void attempt reason", s.OutsiderId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-004")]
    public async Task Upload_refused_when_competency_gate_blocks_analyst()
    {
        var s = await SeedScenarioAsync(enableCompetencyGate: true);
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        await using var act = fixture.CreateDbContext(FixedTime);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            CreateService(act, storage).UploadAsync(
                new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName),
                png, "plate.png", "image/png", null, null, null, s.ActorId));
        Assert.Equal(MessageCodes.CompetencyNotQualified, ex.Code);

        await using var assertDb = fixture.CreateDbContext();
        Assert.Empty(await assertDb.EvidencePhotos.AsNoTracking().Where(p => p.TestOrderId == s.PendingOrderId).ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-004")]
    public async Task Added_later_requires_reason_after_lock_and_marks_photo()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png1 = CreatePng(100, 100, SKColors.Red);
        var png2 = CreatePng(100, 100, SKColors.Green);
        var png3 = CreatePng(100, 100, SKColors.Blue);
        var png4 = CreatePng(100, 100, SKColors.Purple);

        const string countReason = "Plate photo uploaded after count entry";
        const string stepReason = "Selective plate photo added post-entry";
        const string locationReason = "Location plate photo added post-entry";
        const string challengeReason = "Challenge plate photo captured after read";

        EvidencePhotoDto addedCount;
        EvidencePhotoDto addedStep;
        EvidencePhotoDto addedLocation;
        EvidencePhotoDto addedChallenge;

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);

            // Unlocked targets refuse unexpected addedLaterReason.
            var unexpectedPending = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName), png1, "p.png", "image/png", null, null, "Unexpected reason before reading", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonUnexpected, unexpectedPending.Code);

            var unexpectedStepResult = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.StepResult(s.UnlockedConfirmatoryStepResultId), png1, "p.png", "image/png", null, null, "Unexpected reason before reading", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonUnexpected, unexpectedStepResult.Code);

            var unexpectedChallenge = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.MediaChallenge(s.MediaChallengeId), png1, "p.png", "image/png", null, null, "Unexpected reason before reading", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonUnexpected, unexpectedChallenge.Code);

            // Locked targets refuse missing, < 10 char, or > 1000 char reason.
            var missing = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.CountReading(s.CountReadingId), png1, "p.png", "image/png", null, null, null, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonRequired, missing.Code);

            var tooLong = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.CountReading(s.CountReadingId), png1, "p.png", "image/png", null, null, new string('x', 1001), s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonRequired, tooLong.Code);

            var tooShort = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.StepResult(s.SelectiveStepResultId), png1, "p.png", "image/png", null, null, "short", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonRequired, tooShort.Code);

            var lockedLocationMissing = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.Location(s.EnteredLocationId, s.SelectiveStepName), png1, "p.png", "image/png", null, null, "   ", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonRequired, lockedLocationMissing.Code);

            var lockedChallengeMissing = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.MediaChallenge(s.ReadMediaChallengeId), png1, "p.png", "image/png", null, null, null, s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoAddedLaterReasonRequired, lockedChallengeMissing.Code);

            // Valid >= 10 char reason succeeds across all 4 locked target kinds and marks AddedLater = true.
            addedCount = await svc.UploadAsync(new PhotoTarget.CountReading(s.CountReadingId), png1, "p.png", "image/png", null, null, countReason, s.ActorId);
            addedStep = await svc.UploadAsync(new PhotoTarget.StepResult(s.SelectiveStepResultId), png2, "p.png", "image/png", null, null, stepReason, s.ActorId);
            addedLocation = await svc.UploadAsync(new PhotoTarget.Location(s.EnteredLocationId, s.SelectiveStepName), png4, "p.png", "image/png", null, null, locationReason, s.ActorId);
            addedChallenge = await svc.UploadAsync(new PhotoTarget.MediaChallenge(s.ReadMediaChallengeId), png3, "p.png", "image/png", null, null, challengeReason, s.ActorId);

            Assert.True(addedCount.AddedLater);
            Assert.True(addedStep.AddedLater);
            Assert.True(addedLocation.AddedLater);
            Assert.True(addedChallenge.AddedLater);

            // Voiding with > 1000 char reason is refused.
            var voidTooLong = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.VoidAsync(addedCount.Id, new string('v', 1001), s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoVoidReasonRequired, voidTooLong.Code);

            // Location in PendingConfirmation for ConfirmatoryPlating step before confirmatory observations is unlocked!
            var unlockedConfirmatoryLoc = await svc.UploadAsync(
                new PhotoTarget.Location(s.PendingConfirmatoryLocationId, s.ConfirmatoryStepName),
                png1, "p.png", "image/png", null, null, null, s.ActorId);
            Assert.False(unlockedConfirmatoryLoc.AddedLater);
            Assert.Null(unlockedConfirmatoryLoc.AddedLaterReason);
        }

        await using var assertDb = fixture.CreateDbContext();
        foreach (var (id, expectedReason) in new[]
        {
            (addedCount.Id, countReason),
            (addedStep.Id, stepReason),
            (addedLocation.Id, locationReason),
            (addedChallenge.Id, challengeReason)
        })
        {
            var row = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == id);
            Assert.True(row.AddedLater);
            Assert.Equal(expectedReason, row.AddedLaterReason);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(EvidencePhoto) && a.EntityId == id.ToString() && a.Action == "Create");
            Assert.Equal(expectedReason, audit.Reason);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-004")]
    public async Task Upload_and_void_refused_after_section_approval_and_media_completion()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png1 = CreatePng(100, 100, SKColors.Navy);
        var png2 = CreatePng(100, 100, SKColors.Orange);

        EvidencePhotoDto samplePhoto;
        EvidencePhotoDto mediaPhoto;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);
            samplePhoto = await svc.UploadAsync(
                new PhotoTarget.CountReading(s.CountReadingId),
                png1, "p.png", "image/png", null, null, "Added before section approval", s.ActorId);
            mediaPhoto = await svc.UploadAsync(
                new PhotoTarget.MediaChallenge(s.MediaChallengeId),
                png1, "p.png", "image/png", null, null, null, s.ActorId);
        }

        // Approve the sample section & complete the media evaluation.
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.SampleSectionSignoffs.Add(new SampleSectionSignoff
            {
                SampleId = s.SampleId,
                SectionId = s.SectionId,
                Status = SectionSignoffStatus.Approved,
                ApprovedByUserId = s.ReviewerId,
                ApprovedAt = FixedNow.UtcDateTime
            });
            var eval = await arrange.MediaEvaluations.SingleAsync(e => e.Id == s.MediaEvaluationId);
            eval.Status = MediaEvaluationStatus.Completed;
            eval.CompletedAt = FixedNow.UtcDateTime;
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreateService(act, storage);

            var uploadOrderClosed = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.CountReading(s.CountReadingId), png2, "p.png", "image/png", null, null, "Late upload after section approval", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, uploadOrderClosed.Code);

            var voidOrderClosed = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.VoidAsync(samplePhoto.Id, "Attempting void after section approval", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoSectionClosed, voidOrderClosed.Code);

            var uploadMediaDone = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UploadAsync(new PhotoTarget.MediaChallenge(s.MediaChallengeId), png2, "p.png", "image/png", null, null, "Late upload after completion", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoMediaEvaluationCompleted, uploadMediaDone.Code);

            var voidMediaDone = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.VoidAsync(mediaPhoto.Id, "Attempting void after media completion", s.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoMediaEvaluationCompleted, voidMediaDone.Code);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PHO-003")]
    public async Task Down_guard_refuses_populated_data_and_empty_downgrade_preserves_prior_triggers()
    {
        var s = await SeedScenarioAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(80, 80);

        EvidencePhotoDto photo;
        await using (var act = fixture.CreateDbContext(FixedTime))
            photo = await CreateService(act, storage).UploadAsync(
                new PhotoTarget.Pending(s.PendingOrderId, s.CountStepName),
                png, "p.png", "image/png", null, null, null, s.ActorId);

        // Populated database must refuse downgrade.
        await using (var rollback = fixture.CreateDbContext())
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() =>
                rollback.GetService<IMigrator>().MigrateAsync("20261206191642_AddEmTrendRules"));
            Assert.Contains("Cannot downgrade AddEvidencePhotos", ex.MessageText);
            // The newer migrations were already taken back before the refusal; the shared database gets them again.
            await rollback.Database.MigrateAsync();
        }

        // Verify empty downgrade + upgrade in a scratch database preserves prior triggers.
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using var scratch = ScratchPostgresDatabase.NewContext(cs);
            await scratch.Database.MigrateAsync();
            var priorTriggersBefore = await ReadPriorTriggersAsync(scratch);
            Assert.NotEmpty(priorTriggersBefore);

            await scratch.GetService<IMigrator>().MigrateAsync("20261206191642_AddEmTrendRules");
            var priorTriggersAfterDown = await ReadPriorTriggersAsync(scratch);
            Assert.Equal(priorTriggersBefore, priorTriggersAfterDown);

            await scratch.GetService<IMigrator>().MigrateAsync();
            var evidenceTriggers = await scratch.Database.SqlQueryRaw<string>("""
                SELECT tgname AS "Value" FROM pg_trigger
                WHERE NOT tgisinternal AND tgrelid = '"EvidencePhotos"'::regclass
                ORDER BY tgname
                """).ToListAsync();
            Assert.Equal(new[] { "trg_evidencephotos_immutable", "trg_evidencephotos_no_truncate" }, evidenceTriggers);
        });
    }

    private static Task<List<string>> ReadPriorTriggersAsync(MicroLimsDbContext db) =>
        db.Database.SqlQueryRaw<string>("""
            SELECT c.relname || ':' || t.tgname || ':' || t.tgenabled::text AS "Value"
            FROM pg_trigger t
            JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal
              AND c.relname IN ('AuditLogs', 'EmAreaDrawings', 'EmTrendRuleVersions', 'EmTrendFirings', 'Isolates')
            ORDER BY 1
            """).ToListAsync();

    private static EvidencePhotoService CreateService(MicroLimsDbContext db, InMemoryFileStorageService storage) =>
        new(
            db,
            storage,
            new PhotoDerivatives(),
            new EvidencePhotoFileValidator(),
            new UserSectionScopeService(db),
            TestServiceFactory.Competency(db, FixedClock),
            TestServiceFactory.SopCapture(db, FixedTime),
            new AuditEventService(db, new DatabaseSequenceHelper(db), FixedTime),
            FixedTime,
            NullLogger<EvidencePhotoService>.Instance);

    private static byte[] CreatePng(int width, int height, SKColor? color = null)
    {
        using var bmp = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bmp);
        canvas.Clear(color ?? SKColors.Teal);
        using var image = SKImage.FromBitmap(bmp);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    private sealed record Scenario(
        int ActorId,
        int ReviewerId,
        int OutsiderId,
        int SectionId,
        int SampleId,
        int OrderId,
        int PendingOrderId,
        string CountStepName,
        string SelectiveStepName,
        string ConfirmatoryStepName,
        int CountReadingId,
        int SelectiveStepResultId,
        int UnlockedConfirmatoryStepResultId,
        int UnlockedLocationId,
        int EnteredLocationId,
        int PendingConfirmatoryLocationId,
        int MediaEvaluationId,
        int MediaChallengeId,
        int ReadMediaChallengeId);

    private async Task<Scenario> SeedScenarioAsync(bool enableCompetencyGate = false)
    {
        await using var db = fixture.CreateDbContext(FixedTime);
        var token = Guid.NewGuid().ToString("N")[..10];
        var analystRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.Analyst);
        var reviewerRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.Reviewer);

        var actor = new User { Username = $"pho_{token}", FullName = "Photo Analyst", RoleId = analystRole.Id, IsActive = true };
        var reviewer = new User { Username = $"rev_{token}", FullName = "Photo Reviewer", RoleId = reviewerRole.Id, IsActive = true };
        var outsider = new User { Username = $"out_{token}", FullName = "Other Lab Analyst", RoleId = analystRole.Id, IsActive = true };
        var lab = new DocumentSection { Code = $"PHO-{token}", Name = $"Photo Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var otherLab = new DocumentSection { Code = $"OTH-{token}", Name = $"Other Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Photo Cause {token}", IsActive = true };
        var item = new Item { Name = $"Photo Item {token}", Code = $"ITM-{token}", Category = SampleCategory.FinishedProduct };
        var organism = new Organism { ScientificName = $"GenOrg {token}" };
        var product = new MediaProduct { Code = $"MP-{token[..7]}", Name = $"Photo Medium {token}" };
        db.AddRange(actor, reviewer, outsider, lab, otherLab, cause, item, organism, product);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = actor.Id, DepartmentId = lab.DepartmentId, SectionId = lab.Id },
            new UserOrgMembership { UserId = reviewer.Id, DepartmentId = lab.DepartmentId, SectionId = lab.Id },
            new UserOrgMembership { UserId = outsider.Id, DepartmentId = otherLab.DepartmentId, SectionId = otherLab.Id });

        if (enableCompetencyGate)
            db.CompetencySectionSettings.Add(new CompetencySectionSetting { SectionId = lab.Id, GateEnabled = true, ChangedAt = FixedNow.UtcDateTime });

        const string countStep = "Plate Count";
        const string selectiveStep = "Selective Plating";
        const string confirmatoryStep = "Confirmatory Plating";

        var testDef = new TestDefinition
        {
            Code = $"PHOT-{token}",
            DisplayName = $"Photo Test {token}",
            SectionId = lab.Id,
            WorkflowType = WorkflowType.Observation,
            Steps =
            [
                new TestWorkflowStep { StepOrder = 1, StepName = countStep, StepType = StepType.PlateCount },
                new TestWorkflowStep { StepOrder = 2, StepName = selectiveStep, StepType = StepType.SelectivePlating, TargetOrganismId = organism.Id },
                new TestWorkflowStep { StepOrder = 3, StepName = confirmatoryStep, StepType = StepType.ConfirmatoryPlating, TargetOrganismId = organism.Id, IsFinalStep = true }
            ]
        };

        var material = new Material
        {
            SectionId = lab.Id,
            MaterialType = MaterialType.DehydratedMedia,
            MaterialName = product.Name,
            BatchNumber = $"B-{token}",
            Code = product.Code,
            ManufacturerName = "LabCo",
            ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
            ExpiryDate = FixedNow.UtcDateTime.AddDays(30),
            QuantityReceived = 100,
            QuantityRemaining = 100,
            Unit = MaterialUnit.Gram,
            MediaProductId = product.Id
        };
        var media = new Media
        {
            Material = material,
            LotNumber = $"ML-{token}",
            PreparedAt = FixedNow.UtcDateTime.AddDays(-1),
            ExpiryDate = FixedNow.UtcDateTime.AddDays(10),
            PreparedByUserId = actor.Id,
            Status = MediaStatus.Active,
            IsReleasedForUse = true
        };
        var eval = new MediaEvaluation
        {
            Media = media,
            EvaluationType = EvaluationType.GrowthPromotion,
            Status = MediaEvaluationStatus.InProgress
        };
        var unlockedChallenge = new MediaEvaluationChallenge { MediaEvaluation = eval, OrganismId = organism.Id, InitialInoculum = "50 CFU" };
        var readChallenge = new MediaEvaluationChallenge
        {
            MediaEvaluation = eval,
            OrganismId = organism.Id,
            InitialInoculum = "50 CFU",
            ReadAt = FixedNow.UtcDateTime.AddMinutes(-10),
            ReadByUserId = actor.Id,
            Outcome = EvaluationOutcome.Conform
        };

        var sample = new Sample
        {
            ReferenceNumber = $"S-PHO-{token}",
            ControlNumber = $"C-PHO-{token}",
            Category = SampleCategory.FinishedProduct,
            ItemId = item.Id,
            CauseOfTestingId = cause.Id,
            ReceivedByUserId = actor.Id,
            ReceivedAt = FixedNow.UtcDateTime,
            Status = SampleStatus.InTesting
        };
        var order = new TestOrder { Sample = sample, TestCode = testDef.Code, SectionId = lab.Id, CurrentStep = WorkflowStep.Incubating };
        var pendingOrder = new TestOrder { Sample = sample, TestCode = testDef.Code, SectionId = lab.Id, CurrentStep = WorkflowStep.Incubating };
        var countReading = new CountTestReading
        {
            TestOrder = order,
            StepName = countStep,
            PlateReadings = "10,12",
            DilutionFactor = 1,
            ReportedResult = "11",
            Status = ResultStatus.WithinLimits,
            EnteredByUserId = actor.Id,
            EnteredAt = FixedNow.UtcDateTime
        };

        var inc1 = new Incubation { TestOrder = order, StepNumber = 2, StepName = selectiveStep, StartedAt = FixedNow.UtcDateTime.AddDays(-1) };
        var inc2 = new Incubation { TestOrder = order, StepNumber = 3, StepName = confirmatoryStep, StartedAt = FixedNow.UtcDateTime.AddDays(-1) };
        var selectiveResult = new WorkflowStepResult
        {
            Incubation = inc1,
            TestOrder = order,
            StepName = selectiveStep,
            StepType = StepType.SelectivePlating,
            SelectivePlatingObservation = GrowthObservation.GrowthConforming,
            SubmittedByUserId = actor.Id,
            SubmittedAtUtc = FixedNow.UtcDateTime
        };
        var unlockedConfirmatoryResult = new WorkflowStepResult
        {
            Incubation = inc2,
            TestOrder = order,
            StepName = confirmatoryStep,
            StepType = StepType.ConfirmatoryPlating,
            ConfirmatoryResult = null,
            SubmittedByUserId = actor.Id,
            SubmittedAtUtc = FixedNow.UtcDateTime
        };

        var unlockedLoc = new SampleLocation { Sample = sample, TestOrder = order, LocationType = LocationType.Room };
        var enteredLoc = new SampleLocation
        {
            Sample = sample,
            TestOrder = order,
            LocationType = LocationType.Room,
            EnteredAt = FixedNow.UtcDateTime,
            EnteredByUserId = actor.Id,
            Status = ResultStatus.WithinLimits
        };
        var pendingConfirmatoryLoc = new SampleLocation
        {
            Sample = sample,
            TestOrder = order,
            LocationType = LocationType.Room,
            EnteredAt = FixedNow.UtcDateTime,
            EnteredByUserId = actor.Id,
            Status = ResultStatus.PendingConfirmation
        };

        db.AddRange(testDef, material, media, eval, unlockedChallenge, readChallenge, sample, order, pendingOrder,
            countReading, inc1, inc2, selectiveResult, unlockedConfirmatoryResult,
            unlockedLoc, enteredLoc, pendingConfirmatoryLoc);
        await db.SaveChangesAsync();

        return new Scenario(
            actor.Id,
            reviewer.Id,
            outsider.Id,
            lab.Id,
            sample.Id,
            order.Id,
            pendingOrder.Id,
            countStep,
            selectiveStep,
            confirmatoryStep,
            countReading.Id,
            selectiveResult.Id,
            unlockedConfirmatoryResult.Id,
            unlockedLoc.Id,
            enteredLoc.Id,
            pendingConfirmatoryLoc.Id,
            eval.Id,
            unlockedChallenge.Id,
            readChallenge.Id);
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
