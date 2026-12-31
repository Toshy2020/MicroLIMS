using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Imaging;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using SkiaSharp;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[CollectionDefinition(nameof(EvidencePhotoRequirementPostgresTests))]
public sealed class EvidencePhotoRequirementDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EvidencePhotoRequirementPostgresTests))]
[Trait("Requirement", "FS-PHO-005")]
public sealed class EvidencePhotoRequirementPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset FixedNow = new(2031, 6, 15, 12, 0, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider FixedTime = new(FixedNow);
    private static readonly LabClock FixedClock = new(FixedTime, LabClock.ResolveTimeZone("Africa/Cairo"));

    [PostgresFact]
    public async Task Required_photo_enforced_and_pending_bound_across_all_recorders()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        // 1. IncubationStepRecorder.RecordResultAsync (CountTest)
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.RecordResultAsync(env.CountOrderId, "Count Step", new CountTestPayload([10m, 12m], 1m), env.ActorId)),
            new PhotoTarget.Pending(env.CountOrderId, "Count Step"),
            async db =>
            {
                var r = await db.CountTestReadings.AsNoTracking().SingleAsync(x => x.TestOrderId == env.CountOrderId);
                Assert.True(r.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.CountTestReadingId == r.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 2. IncubationStepRecorder.RecordBatchResultsAsync (EM Count)
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.RecordBatchResultsAsync(env.EmCountOrderId, [new BatchLocationReadings(env.EmCountLocId, [5m])], env.ActorId)),
            new PhotoTarget.Pending(env.EmCountOrderId, "EM Count", env.EmCountLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.EmCountLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.SampleLocationId == loc.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 3. IncubationStepRecorder.RecordWaterBatchReadingsAsync
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.RecordWaterBatchReadingsAsync(env.WaterBatchOrderId, [new WaterBatchLocationReadings(env.WaterBatchLocId, [3m])], env.ActorId)),
            new PhotoTarget.Pending(env.WaterBatchOrderId, "Water Count", env.WaterBatchLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.WaterBatchLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.SampleLocationId == loc.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 4. IncubationStepRecorder.RecordBatchPathogenResultsAsync
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.RecordBatchPathogenResultsAsync(env.BatchPathogenOrderId, [new BatchLocationObservation(env.BatchPathogenLocId, false)], env.ActorId)),
            new PhotoTarget.Pending(env.BatchPathogenOrderId, "Batch Pathogen", env.BatchPathogenLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.BatchPathogenLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.SampleLocationId == loc.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 5. LocationResultRecorder.RecordLocationResultsAsync
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.RecordLocationResultsAsync(env.LocResultOrderId, [new LocationResultInput(env.LocResultLocId, 2m, null)], env.ActorId)),
            new PhotoTarget.Pending(env.LocResultOrderId, "Loc Count", env.LocResultLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.LocResultLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.SampleLocationId == loc.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 6-8. PathogenConfirmationRecorder: SelectivePlating -> ConfirmatoryObservations -> Biochemical
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.SubmitSelectivePlatingObservationAsync(env.PathogenOrderId, "Selective", GrowthObservation.GrowthConforming, null, env.ActorId)),
            new PhotoTarget.Pending(env.PathogenOrderId, "Selective"),
            async db =>
            {
                var r = await db.WorkflowStepResults.AsNoTracking().SingleAsync(x => x.TestOrderId == env.PathogenOrderId && x.StepName == "Selective");
                Assert.True(r.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.WorkflowStepResultId == r.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // Confirmatory setup creates WorkflowStepResult first, then upload directly to StepResult(id).
        await RunWorkflow(w => w.SubmitConfirmatorySetupAsync(
            env.PathogenOrderId, "Confirmatory",
            [new ConfirmatorySelectionInput(env.ConfirmatoryStepMediaId, env.MediaLotId, env.IncubatorId)],
            FixedNow.UtcDateTime.AddDays(-2), FixedNow.UtcDateTime.AddDays(-1), env.ActorId));
        int confirmatoryStepResultId;
        await using (var qdb = fixture.CreateDbContext())
            confirmatoryStepResultId = await qdb.WorkflowStepResults.AsNoTracking()
                .Where(r => r.TestOrderId == env.PathogenOrderId && r.StepName == "Confirmatory")
                .Select(r => r.Id).SingleAsync();

        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.SubmitConfirmatoryObservationsAsync(
                env.PathogenOrderId, "Confirmatory",
                [new ConfirmatoryObservationInput(env.MediaMaterialId, GrowthObservation.GrowthConforming)], env.ActorId)),
            new PhotoTarget.StepResult(confirmatoryStepResultId),
            async db =>
            {
                var r = await db.WorkflowStepResults.AsNoTracking().SingleAsync(x => x.Id == confirmatoryStepResultId);
                Assert.True(r.PhotoRequiredAtReading);
                Assert.True(await db.EvidencePhotos.AsNoTracking().AnyAsync(x => x.WorkflowStepResultId == r.Id));
            });

        await RunWorkflow(w => w.RecordAnalystDecisionAsync(env.PathogenOrderId, AnalystDecision.ProceedToBiochemical, env.ActorId));

        await using (var arrangeIso = fixture.CreateDbContext(FixedTime))
        {
            var iso = new Isolate
            {
                Number = $"ISO-2031-{Guid.NewGuid().ToString("N")[..5]}",
                TestOrderId = env.PathogenOrderId,
                WorkflowStepResultId = confirmatoryStepResultId,
                PickedByUserId = env.ActorId,
                PickedAtUtc = FixedNow.UtcDateTime
            };
            arrangeIso.Add(iso);
            await arrangeIso.SaveChangesAsync();

            var attempt = new IdentificationAttempt
            {
                IsolateId = iso.Id,
                Method = IdentificationMethod.ManualKit,
                OrganismId = env.OrganismId,
                Status = IdentificationStatus.Accepted,
                RecordedByUserId = env.ActorId,
                RecordedAtUtc = FixedNow.UtcDateTime,
                ConfirmedByUserId = env.ActorId,
                ConfirmedAtUtc = FixedNow.UtcDateTime
            };
            arrangeIso.Add(attempt);
            await arrangeIso.SaveChangesAsync();

            iso.FinalAttemptId = attempt.Id;
            await arrangeIso.SaveChangesAsync();
        }

        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunWorkflow(w => w.SubmitBiochemicalAsync(env.PathogenOrderId, "Biochem", "Kit positive", null, true, env.ActorId, detectionReason: "Positive identification kit reaction confirmed")),
            new PhotoTarget.Pending(env.PathogenOrderId, "Biochem"),
            async db =>
            {
                var r = await db.WorkflowStepResults.AsNoTracking().SingleAsync(x => x.TestOrderId == env.PathogenOrderId && x.StepName == "Biochem");
                Assert.True(r.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.WorkflowStepResultId == r.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 9-11. PathogenSessionService: SavePrimaryObservationsAsync, SaveBatchConfirmatoryPlateReadingsAsync, SaveResultMatrixAsync
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunSession(s => s.SavePrimaryObservationsAsync(
                env.SessionSampleId,
                new SavePrimaryObservationsRequest([new PrimaryObservationInput(env.SessionPathogenLocId, env.SessionPathogenCode, GrowthObservation.GrowthConforming)]),
                env.ActorId)),
            new PhotoTarget.Pending(env.SessionPathogenOrderId, "Session Selective", env.SessionPathogenLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.SessionPathogenLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                Assert.True(await db.EvidencePhotos.AsNoTracking().AnyAsync(x => x.SampleLocationId == loc.Id && x.StepName == "Session Selective"));
            });

        await RunSession(s => s.StartSharedConfirmatorySetupAsync(
            env.SessionSampleId,
            new BatchConfirmatorySetupRequest(env.SessionPathogenOrderId, [env.SessionPathogenLocId], [env.MediaMaterialId], [env.MediaLotId], env.IncubatorId, FixedNow.UtcDateTime.AddDays(-2)),
            env.ActorId));

        int primaryObsId;
        await using (var qdb = fixture.CreateDbContext())
            primaryObsId = await qdb.LocationPathogenObservations.AsNoTracking()
                .Where(o => o.SampleLocationId == env.SessionPathogenLocId && o.TestOrderId == env.SessionPathogenOrderId)
                .Select(o => o.Id).SingleAsync();

        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunSession(s => s.SaveBatchConfirmatoryPlateReadingsAsync(
                env.SessionSampleId,
                new SaveBatchConfirmatoryPlateReadingsRequest([new BatchConfirmatoryPlateReadingInput(primaryObsId, 0, env.MediaMaterialId, GrowthObservation.GrowthConforming)]),
                env.ActorId)),
            new PhotoTarget.Location(env.SessionPathogenLocId, "Session Confirmatory"),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.SessionPathogenLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                Assert.True(await db.EvidencePhotos.AsNoTracking().AnyAsync(x => x.SampleLocationId == loc.Id && x.StepName == "Session Confirmatory"));
            });

        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunSession(s => s.SaveResultMatrixAsync(
                env.SessionSampleId,
                new SaveResultMatrixRequest([new MatrixCellInput(env.SessionMatrixLocId, env.SessionMatrixCode, "4", "4 CFU", 4m, "Quantitative")]),
                env.ActorId)),
            new PhotoTarget.Pending(env.SessionMatrixOrderId, "Matrix Count", env.SessionMatrixLocId),
            async db =>
            {
                var loc = await db.SampleLocations.AsNoTracking().SingleAsync(x => x.Id == env.SessionMatrixLocId);
                Assert.True(loc.PhotoRequiredAtReading);
                var p = await db.EvidencePhotos.AsNoTracking().SingleAsync(x => x.SampleLocationId == loc.Id);
                Assert.Null(p.PendingTargetKey);
            });

        // 12. MediaEvaluationEngine.RecordResultAsync
        await AssertRequiredAndBindAsync(
            storage, png, env.ActorId,
            () => RunMedia(m => m.RecordResultAsync(new RecordResultRequest(
                env.MediaChallengeId, env.ActorId, 100m, 95m, null, "Prior Lot 01", null, null, null, null))),
            new PhotoTarget.MediaChallenge(env.MediaChallengeId),
            async db =>
            {
                var ch = await db.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == env.MediaChallengeId);
                Assert.True(ch.PhotoRequiredAtReading);
                Assert.True(await db.EvidencePhotos.AsNoTracking().AnyAsync(p => p.MediaEvaluationChallengeId == ch.Id));
            });
    }

    [PostgresFact]
    public async Task Voided_photo_does_not_satisfy_requirement()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        // 1. Voided pending photo on CountReading does not satisfy requirement.
        EvidencePhotoDto uploaded;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            uploaded = await svc.UploadAsync(new PhotoTarget.Pending(env.CountOrderId, "Count Step"), png, "p.png", "image/png", null, null, null, env.ActorId);
            await svc.VoidAsync(uploaded.Id, "Voided before recording because plate was wrong", env.ActorId);
        }

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            RunWorkflow(w => w.RecordResultAsync(env.CountOrderId, "Count Step", new CountTestPayload([10m], 1m), env.ActorId)));
        Assert.Equal(MessageCodes.EvidencePhotoRequired, ex.Code);

        // 2. Voided photo on MediaChallenge does not satisfy requirement.
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            var chPhoto = await svc.UploadAsync(new PhotoTarget.MediaChallenge(env.MediaChallengeId), png, "p.png", "image/png", null, null, null, env.ActorId);
            await svc.VoidAsync(chPhoto.Id, "Voided challenge photo due to glare", env.ActorId);
        }
        var chEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            RunMedia(m => m.RecordResultAsync(new RecordResultRequest(
                env.MediaChallengeId, env.ActorId, 100m, 95m, null, "Prior Lot 01", null, null, null, null))));
        Assert.Equal(MessageCodes.EvidencePhotoRequired, chEx.Code);

        // 3. Voided photo on StepResult (ConfirmatoryPlating) does not satisfy requirement.
        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.Pending(env.PathogenOrderId, "Selective"), png, "p.png", "image/png", null, null, null, env.ActorId);
        await RunWorkflow(w => w.SubmitSelectivePlatingObservationAsync(env.PathogenOrderId, "Selective", GrowthObservation.GrowthConforming, null, env.ActorId));
        await RunWorkflow(w => w.SubmitConfirmatorySetupAsync(
            env.PathogenOrderId, "Confirmatory",
            [new ConfirmatorySelectionInput(env.ConfirmatoryStepMediaId, env.MediaLotId, env.IncubatorId)],
            FixedNow.UtcDateTime.AddDays(-2), FixedNow.UtcDateTime.AddDays(-1), env.ActorId));
        int confirmatoryStepResultId;
        await using (var qdb = fixture.CreateDbContext())
            confirmatoryStepResultId = await qdb.WorkflowStepResults.AsNoTracking()
                .Where(r => r.TestOrderId == env.PathogenOrderId && r.StepName == "Confirmatory")
                .Select(r => r.Id).SingleAsync();

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            var srPhoto = await svc.UploadAsync(new PhotoTarget.StepResult(confirmatoryStepResultId), png, "p.png", "image/png", null, null, null, env.ActorId);
            await svc.VoidAsync(srPhoto.Id, "Voided confirmatory plate photo before observation", env.ActorId);
        }
        var srEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            RunWorkflow(w => w.SubmitConfirmatoryObservationsAsync(
                env.PathogenOrderId, "Confirmatory",
                [new ConfirmatoryObservationInput(env.MediaMaterialId, GrowthObservation.GrowthConforming)], env.ActorId)));
        Assert.Equal(MessageCodes.EvidencePhotoRequired, srEx.Code);

        // 4. B2: Voided bound photo on Location does not satisfy requirement, even with a voided pending photo;
        //    re-uploading identical bytes as a new active pending photo binds cleanly without bypassing or crashing.
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            var locBound = await svc.UploadAsync(new PhotoTarget.Location(env.EmCountLocId, "EM Count"), png, "p.png", "image/png", null, null, null, env.ActorId);
            await svc.VoidAsync(locBound.Id, "Voided bound location photo before reading", env.ActorId);
            var locPending = await svc.UploadAsync(new PhotoTarget.Pending(env.EmCountOrderId, "EM Count", env.EmCountLocId), png, "p.png", "image/png", null, null, null, env.ActorId);
            await svc.VoidAsync(locPending.Id, "Voided pending location photo before reading", env.ActorId);
        }
        var locVoidEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            RunWorkflow(w => w.RecordBatchResultsAsync(env.EmCountOrderId, [new BatchLocationReadings(env.EmCountLocId, [5m])], env.ActorId)));
        Assert.Equal(MessageCodes.EvidencePhotoRequired, locVoidEx.Code);

        // Re-upload identical bytes to Pending(EmCountLocId) and record -> binds cleanly!
        EvidencePhotoDto reuploadedLocPending;
        await using (var act = fixture.CreateDbContext(FixedTime))
            reuploadedLocPending = await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.Pending(env.EmCountOrderId, "EM Count", env.EmCountLocId), png, "p.png", "image/png", null, null, null, env.ActorId);

        await RunWorkflow(w => w.RecordBatchResultsAsync(env.EmCountOrderId, [new BatchLocationReadings(env.EmCountLocId, [5m])], env.ActorId));

        await using var assertDb = fixture.CreateDbContext();
        var boundRow = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.Id == reuploadedLocPending.Id);
        Assert.Equal(env.EmCountLocId, boundRow.SampleLocationId);
        Assert.Null(boundRow.PendingTargetKey);
        Assert.Null(boundRow.VoidedAtUtc);
    }

    [PostgresFact]
    public async Task Duplicate_hash_across_plate_keys_and_unlocked_step_result_binds_without_collision()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        // B1 part 1 + Minor #2: identical bytes uploaded to two plateKeys on Count Step deduplicate cleanly,
        // list without plateKey returns the photo, and RecordResultAsync binds without 23505.
        EvidencePhotoDto plate1;
        EvidencePhotoDto plate2;
        List<EvidencePhotoDto> listedWithoutPlateKey;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            plate1 = await svc.UploadAsync(new PhotoTarget.Pending(env.CountOrderId, "Count Step", null, "plate-1"), png, "p.png", "image/png", null, null, null, env.ActorId);
            plate2 = await svc.UploadAsync(new PhotoTarget.Pending(env.CountOrderId, "Count Step", null, "plate-2"), png, "p.png", "image/png", null, null, null, env.ActorId);
            listedWithoutPlateKey = await svc.ListAsync(new PhotoTarget.Pending(env.CountOrderId, "Count Step"), env.ActorId);
        }

        Assert.Equal(plate1.Id, plate2.Id);
        Assert.Single(listedWithoutPlateKey);
        Assert.Equal(plate1.Id, listedWithoutPlateKey[0].Id);

        await RunWorkflow(w => w.RecordResultAsync(env.CountOrderId, "Count Step", new CountTestPayload([10m], 1m), env.ActorId));

        // B1 part 2: identical bytes uploaded to Pending(Confirmatory) and unlocked StepResult(Confirmatory) deduplicate cleanly.
        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.Pending(env.PathogenOrderId, "Selective"), png, "p.png", "image/png", null, null, null, env.ActorId);
        await RunWorkflow(w => w.SubmitSelectivePlatingObservationAsync(env.PathogenOrderId, "Selective", GrowthObservation.GrowthConforming, null, env.ActorId));
        await RunWorkflow(w => w.SubmitConfirmatorySetupAsync(
            env.PathogenOrderId, "Confirmatory",
            [new ConfirmatorySelectionInput(env.ConfirmatoryStepMediaId, env.MediaLotId, env.IncubatorId)],
            FixedNow.UtcDateTime.AddDays(-2), FixedNow.UtcDateTime.AddDays(-1), env.ActorId));

        int confirmatoryStepResultId;
        await using (var qdb = fixture.CreateDbContext())
            confirmatoryStepResultId = await qdb.WorkflowStepResults.AsNoTracking()
                .Where(r => r.TestOrderId == env.PathogenOrderId && r.StepName == "Confirmatory")
                .Select(r => r.Id).SingleAsync();

        EvidencePhotoDto confPending;
        EvidencePhotoDto confDirect;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = CreatePhotoService(act, storage);
            confPending = await svc.UploadAsync(new PhotoTarget.Pending(env.PathogenOrderId, "Confirmatory"), png, "p.png", "image/png", null, null, null, env.ActorId);
            confDirect = await svc.UploadAsync(new PhotoTarget.StepResult(confirmatoryStepResultId), png, "p.png", "image/png", null, null, null, env.ActorId);
        }
        Assert.Equal(confPending.Id, confDirect.Id);

        await RunWorkflow(w => w.SubmitConfirmatoryObservationsAsync(
            env.PathogenOrderId, "Confirmatory",
            [new ConfirmatoryObservationInput(env.MediaMaterialId, GrowthObservation.GrowthConforming)], env.ActorId));

        await using var assertDb = fixture.CreateDbContext();
        var reading = await assertDb.CountTestReadings.AsNoTracking().SingleAsync(r => r.TestOrderId == env.CountOrderId);
        var boundCountPhoto = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.CountTestReadingId == reading.Id);
        Assert.Equal(plate1.Id, boundCountPhoto.Id);
        Assert.Null(boundCountPhoto.PendingTargetKey);

        var boundConfPhoto = await assertDb.EvidencePhotos.AsNoTracking().SingleAsync(p => p.WorkflowStepResultId == confirmatoryStepResultId);
        Assert.Equal(confPending.Id, boundConfPhoto.Id);
        Assert.Null(boundConfPhoto.PendingTargetKey);
    }

    [PostgresFact]
    public async Task Selective_location_photo_does_not_satisfy_confirmatory_step()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        // B3: Photo on Selective step satisfies SavePrimaryObservationsAsync,
        // but must NOT satisfy Confirmatory step when SaveBatchConfirmatoryPlateReadingsAsync runs.
        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.Location(env.SessionPathogenLocId, "Session Selective"),
                png, "p.png", "image/png", null, null, null, env.ActorId);

        await RunSession(s => s.SavePrimaryObservationsAsync(
            env.SessionSampleId,
            new SavePrimaryObservationsRequest([new PrimaryObservationInput(env.SessionPathogenLocId, env.SessionPathogenCode, GrowthObservation.GrowthConforming)]),
            env.ActorId));

        await RunSession(s => s.StartSharedConfirmatorySetupAsync(
            env.SessionSampleId,
            new BatchConfirmatorySetupRequest(env.SessionPathogenOrderId, [env.SessionPathogenLocId], [env.MediaMaterialId], [env.MediaLotId], env.IncubatorId, FixedNow.UtcDateTime.AddDays(-2)),
            env.ActorId));

        int primaryObsId;
        await using (var qdb = fixture.CreateDbContext())
            primaryObsId = await qdb.LocationPathogenObservations.AsNoTracking()
                .Where(o => o.SampleLocationId == env.SessionPathogenLocId && o.TestOrderId == env.SessionPathogenOrderId)
                .Select(o => o.Id).SingleAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            RunSession(s => s.SaveBatchConfirmatoryPlateReadingsAsync(
                env.SessionSampleId,
                new SaveBatchConfirmatoryPlateReadingsRequest([new BatchConfirmatoryPlateReadingInput(primaryObsId, 0, env.MediaMaterialId, GrowthObservation.GrowthConforming)]),
                env.ActorId)));
        Assert.Equal(MessageCodes.EvidencePhotoRequired, ex.Code);
    }

    [PostgresFact]
    public async Task TestWorkflowStep_refuses_photo_required_on_unsupported_step_types()
    {
        int actorId;
        int testDefId;
        int mediaProductId;
        int conditionId;
        await using (var arrange = fixture.CreateDbContext(FixedTime))
        {
            var token = Guid.NewGuid().ToString("N")[..8];
            var shRole = await arrange.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
            var actor = new User { Username = $"unst_{token}", FullName = "Step Admin", RoleId = shRole.Id, IsActive = true };
            var sec = new DocumentSection { Code = $"US-{token}", Name = $"Unsup Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
            var product = new MediaProduct { Code = $"UP-{token[..7]}", Name = $"Unsup Medium {token}" };
            arrange.AddRange(actor, sec, product);
            await arrange.SaveChangesAsync();

            var condition = new MediaIncubationCondition { MediaProductId = product.Id, IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 30, TemperatureMax = 35 };
            var testDef = new TestDefinition { Code = $"UST-{token}", DisplayName = $"Unsup Test {token}", SectionId = sec.Id, WorkflowType = WorkflowType.Observation };
            arrange.AddRange(condition, testDef);
            arrange.UserOrgMemberships.Add(new UserOrgMembership { UserId = actor.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sec.Id });
            await arrange.SaveChangesAsync();

            actorId = actor.Id;
            testDefId = testDef.Id;
            mediaProductId = product.Id;
            conditionId = condition.Id;
        }

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = new TestWorkflowStepMasterDataService(act, new UserSectionScopeService(act));
            var createEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateTestWorkflowStepAsync(actorId, testDefId, new CreateTestWorkflowStepRequest(
                    "Broth Enrichment", 18, 24, 30m, 35m, false, StepType.BrothEnrichment, null,
                    [new StepMediaRequest(mediaProductId, true, 1, conditionId)], false, null, null, null, null, PhotoRequired: true)));
            Assert.Equal(MessageCodes.EvidencePhotoStepTypeNotSupported, createEx.Code);

            await svc.CreateTestWorkflowStepAsync(actorId, testDefId, new CreateTestWorkflowStepRequest(
                "Broth Enrichment", 18, 24, 30m, 35m, false, StepType.BrothEnrichment, null,
                [new StepMediaRequest(mediaProductId, true, 1, conditionId)], false, null, null, null, null, PhotoRequired: false));
        }

        int stepId;
        await using (var qdb = fixture.CreateDbContext())
            stepId = await qdb.TestWorkflowSteps.AsNoTracking().Where(s => s.TestDefinitionId == testDefId).Select(s => s.Id).SingleAsync();

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = new TestWorkflowStepMasterDataService(act, new UserSectionScopeService(act));
            var updateEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UpdateTestWorkflowStepAsync(actorId, stepId, new UpdateTestWorkflowStepRequest(
                    "Broth Enrichment", 18, 24, 30m, 35m, false, StepType.BrothEnrichment, null,
                    [new StepMediaRequest(mediaProductId, true, 1, conditionId)], false, null, null, null, null, PhotoRequired: true)));
            Assert.Equal(MessageCodes.EvidencePhotoStepTypeNotSupported, updateEx.Code);
        }
    }

    [PostgresFact]
    public async Task Requirement_snapshot_is_unaffected_by_later_configuration_change()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var png = CreatePng(100, 100);

        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.Pending(env.CountOrderId, "Count Step"),
                png, "p.png", "image/png", null, null, null, env.ActorId);

        await RunWorkflow(w => w.RecordResultAsync(env.CountOrderId, "Count Step", new CountTestPayload([10m], 1m), env.ActorId));

        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(
                new PhotoTarget.MediaChallenge(env.MediaChallengeId),
                png, "p.png", "image/png", null, null, null, env.ActorId);

        await RunMedia(m => m.RecordResultAsync(new RecordResultRequest(
            env.MediaChallengeId, env.ActorId, 100m, 95m, null, "Prior Lot 01", null, null, null, null)));

        // Toggle both master data switches off afterwards.
        await using (var arrange = fixture.CreateDbContext())
        {
            var step = await arrange.TestWorkflowSteps.SingleAsync(s => s.Id == env.CountStepId);
            step.PhotoRequired = false;
            var setting = await arrange.MediaEvaluationPhotoSettings.SingleAsync(s => s.SectionId == env.SectionId && s.EvaluationType == EvaluationType.GrowthPromotion);
            setting.PhotoRequired = false;
            await arrange.SaveChangesAsync();
        }

        await using var assertDb = fixture.CreateDbContext();
        var reading = await assertDb.CountTestReadings.AsNoTracking().SingleAsync(r => r.TestOrderId == env.CountOrderId);
        var challenge = await assertDb.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == env.MediaChallengeId);
        Assert.True(reading.PhotoRequiredAtReading);
        Assert.True(challenge.PhotoRequiredAtReading);
    }

    [PostgresFact]
    public async Task MediaEvaluationPhotoSettings_crud_enforces_section_scope_and_all_three_evaluation_types()
    {
        int actorId;
        int outsiderId;
        int sectionId;
        await using (var arrange = fixture.CreateDbContext(FixedTime))
        {
            var token = Guid.NewGuid().ToString("N")[..10];
            var shRole = await arrange.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
            var actor = new User { Username = $"sh_{token}", FullName = "Section Head", RoleId = shRole.Id, IsActive = true };
            var outsider = new User { Username = $"sho_{token}", FullName = "Other SH", RoleId = shRole.Id, IsActive = true };
            var sec = new DocumentSection { Code = $"MS-{token}", Name = $"Media Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
            var otherSec = new DocumentSection { Code = $"MO-{token}", Name = $"Other Media Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
            arrange.AddRange(actor, outsider, sec, otherSec);
            await arrange.SaveChangesAsync();
            arrange.UserOrgMemberships.AddRange(
                new UserOrgMembership { UserId = actor.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sec.Id },
                new UserOrgMembership { UserId = outsider.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = otherSec.Id });
            await arrange.SaveChangesAsync();
            actorId = actor.Id;
            outsiderId = outsider.Id;
            sectionId = sec.Id;
        }

        MediaEvaluationPhotoSettingDto gp;
        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var svc = new MediaEvaluationPhotoSettingService(act, new UserSectionScopeService(act));
            var initial = await svc.GetSettingsAsync(actorId, sectionId);
            Assert.Equal(3, initial.Count);
            Assert.All(initial, s => Assert.False(s.PhotoRequired));

            gp = await svc.UpsertSettingAsync(actorId, new(sectionId, EvaluationType.GrowthPromotion, true));
            await svc.UpsertSettingAsync(actorId, new(sectionId, EvaluationType.IndicationInhibition, true));
            await svc.UpsertSettingAsync(actorId, new(sectionId, EvaluationType.EnrichmentCharacteristics, false));
            await svc.UpsertSettingAsync(actorId, new(sectionId, EvaluationType.GrowthPromotion, false));

            // Other section refused.
            var denied = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UpsertSettingAsync(outsiderId, new(sectionId, EvaluationType.GrowthPromotion, false)));
            Assert.Equal(MessageCodes.UserNotMemberOfSelectedSection, denied.Code);
        }

        // Stale version check.
        await using (var stale = fixture.CreateDbContext(FixedTime))
        {
            stale.ExpectedVersion = gp.Version - 1;
            var svc = new MediaEvaluationPhotoSettingService(stale, new UserSectionScopeService(stale));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                svc.UpsertSettingAsync(actorId, new(sectionId, EvaluationType.GrowthPromotion, true)));
        }

        await using var assertDb = fixture.CreateDbContext();
        var after = await new MediaEvaluationPhotoSettingService(assertDb, new UserSectionScopeService(assertDb)).GetSettingsAsync(actorId, sectionId);
        Assert.False(after.Single(x => x.EvaluationType == EvaluationType.GrowthPromotion).PhotoRequired);
        Assert.True(after.Single(x => x.EvaluationType == EvaluationType.IndicationInhibition).PhotoRequired);
        Assert.False(after.Single(x => x.EvaluationType == EvaluationType.EnrichmentCharacteristics).PhotoRequired);

        var gpSettingId = await assertDb.MediaEvaluationPhotoSettings.AsNoTracking()
            .Where(x => x.SectionId == sectionId && x.EvaluationType == EvaluationType.GrowthPromotion)
            .Select(x => x.Id)
            .SingleAsync();
        var gpAudits = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(MediaEvaluationPhotoSetting) && a.EntityId == gpSettingId.ToString() && a.UserId == actorId)
            .OrderBy(a => a.Id)
            .ToListAsync();
        Assert.Equal(2, gpAudits.Count);
        Assert.Equal("Create", gpAudits[0].Action);
        Assert.Null(gpAudits[0].PreviousValue);
        Assert.Contains("\"PhotoRequired\":true", gpAudits[0].NewValue);
        Assert.Equal("Update", gpAudits[1].Action);
        Assert.Contains("\"PhotoRequired\":true", gpAudits[1].PreviousValue);
        Assert.Contains("\"PhotoRequired\":false", gpAudits[1].NewValue);
    }

    [PostgresFact]
    public async Task TestWorkflowStep_PhotoRequired_round_trips_through_master_data_and_current_step()
    {
        int actorId;
        int testDefId;
        int testOrderId;
        int mediaProductId;
        int conditionId;
        await using (var arrange = fixture.CreateDbContext(FixedTime))
        {
            var token = Guid.NewGuid().ToString("N")[..10];
            var shRole = await arrange.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
            var actor = new User { Username = $"step_{token}", FullName = "Step Admin", RoleId = shRole.Id, IsActive = true };
            var sec = new DocumentSection { Code = $"ST-{token}", Name = $"Step Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
            var cause = new CauseOfTesting { Name = $"Step Cause {token}", IsActive = true };
            var item = new Item { Name = $"Step Item {token}", Code = $"SI-{token}", Category = SampleCategory.FinishedProduct };
            var product = new MediaProduct { Code = $"SMP-{token[..6]}", Name = $"Step Medium {token}" };
            arrange.AddRange(actor, sec, cause, item, product);
            await arrange.SaveChangesAsync();

            var condition = new MediaIncubationCondition { MediaProductId = product.Id, IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 30, TemperatureMax = 35 };
            var testDef = new TestDefinition { Code = $"STD-{token}", DisplayName = $"Step Test {token}", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest };
            var sample = new Sample { ReferenceNumber = $"SS-{token}", ControlNumber = $"SC-{token}", Category = SampleCategory.FinishedProduct, ItemId = item.Id, CauseOfTestingId = cause.Id, ReceivedByUserId = actor.Id, ReceivedAt = FixedNow.UtcDateTime };
            var order = new TestOrder { Sample = sample, TestCode = testDef.Code, SectionId = sec.Id };
            arrange.AddRange(condition, testDef, sample, order);
            arrange.UserOrgMemberships.Add(new UserOrgMembership { UserId = actor.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sec.Id });
            await arrange.SaveChangesAsync();

            actorId = actor.Id;
            testDefId = testDef.Id;
            testOrderId = order.Id;
            mediaProductId = product.Id;
            conditionId = condition.Id;
        }

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var stepSvc = new TestWorkflowStepMasterDataService(act, new UserSectionScopeService(act));
            await stepSvc.CreateTestWorkflowStepAsync(actorId, testDefId, new CreateTestWorkflowStepRequest(
                "Count Plate", 18, 24, 30m, 35m, true, StepType.PlateCount, null,
                [new StepMediaRequest(mediaProductId, true, 1, conditionId)], false, null, null, null, null, PhotoRequired: true));
        }

        await using var assertDb = fixture.CreateDbContext();
        var stepRow = await assertDb.TestWorkflowSteps.AsNoTracking().SingleAsync(s => s.TestDefinitionId == testDefId);
        Assert.True(stepRow.PhotoRequired);

        var stepSvcRead = new TestWorkflowStepMasterDataService(assertDb, new UserSectionScopeService(assertDb));
        var stepsObj = await stepSvcRead.GetTestWorkflowStepsAsync(testDefId);
        var json = System.Text.Json.JsonSerializer.Serialize(stepsObj);
        Assert.Contains("\"PhotoRequired\":true", json);

        var currentStepSvc = new CurrentStepViewService(assertDb, CreateWorkflow(assertDb), FixedTime);
        var currentObj = await currentStepSvc.GetAsync(testOrderId);
        var currentJson = System.Text.Json.JsonSerializer.Serialize(currentObj);
        Assert.Contains("\"PhotoRequired\":true", currentJson);

        await using (var actUpdate = fixture.CreateDbContext(FixedTime))
        {
            var stepSvc = new TestWorkflowStepMasterDataService(actUpdate, new UserSectionScopeService(actUpdate));
            await stepSvc.UpdateTestWorkflowStepAsync(actorId, stepRow.Id, new UpdateTestWorkflowStepRequest(
                "Count Plate", 18, 24, 30m, 35m, true, StepType.PlateCount, null,
                [new StepMediaRequest(mediaProductId, true, 1, conditionId)], false, null, null, null, null, PhotoRequired: false));
        }

        await using var verifyOff = fixture.CreateDbContext();
        Assert.False((await verifyOff.TestWorkflowSteps.AsNoTracking().SingleAsync(s => s.Id == stepRow.Id)).PhotoRequired);
    }

    [PostgresFact]
    public Task Pending_count_upload_is_bound_and_late_pending_upload_is_refused() => VerifyPendingTimingAsync(false, null);

    [PostgresFact]
    public Task Pending_plate_upload_is_bound_and_late_pending_plate_upload_is_refused() => VerifyPendingTimingAsync(false, "plate-2");

    [PostgresFact]
    public Task Pending_location_upload_is_bound_and_late_pending_location_upload_is_refused() => VerifyPendingTimingAsync(true, null);

    [PostgresFact]
    public Task Pending_location_plate_upload_is_bound_and_late_pending_upload_is_refused() => VerifyPendingTimingAsync(true, "plate-3");

    [PostgresFact]
    public async Task Pending_step_upload_is_bound_and_late_pending_step_upload_is_refused()
    {
        var env = await SeedRecordersEnvironmentAsync();
        var storage = new InMemoryFileStorageService();
        var target = new PhotoTarget.Pending(env.PathogenOrderId, "Selective");
        EvidencePhotoDto accepted;
        await using (var act = fixture.CreateDbContext(FixedTime))
            accepted = await CreatePhotoService(act, storage).UploadAsync(target, CreatePng(100, 100), "before.png", "image/png", "Before step save", null, null, env.ActorId);

        await RunWorkflow(w => w.SubmitSelectivePlatingObservationAsync(env.PathogenOrderId, "Selective", GrowthObservation.GrowthConforming, null, env.ActorId));

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => CreatePhotoService(act, storage).UploadAsync(
                target, CreatePng(101, 101), "after.png", "image/png", "After step save", null, null, env.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoPendingTargetAlreadyRecorded, refusal.Code);
        }

        await using var verify = fixture.CreateDbContext();
        var photo = Assert.Single(await verify.EvidencePhotos.AsNoTracking().Where(p => p.TestOrderId == env.PathogenOrderId).ToListAsync());
        var stepId = await verify.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == env.PathogenOrderId && r.StepName == "Selective").Select(r => r.Id).SingleAsync();
        Assert.Equal(accepted.Id, photo.Id);
        Assert.Equal(stepId, photo.WorkflowStepResultId);
        Assert.Null(photo.PendingTargetKey);
        Assert.False(photo.AddedLater);
        var audits = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(EvidencePhoto) && a.UserId == env.ActorId).ToListAsync();
        var audit = Assert.Single(audits, a => a.Action == "Create");
        Assert.Equal(photo.Id.ToString(), audit.EntityId);
        Assert.Contains("Before step save", audit.NewValue);
        Assert.DoesNotContain(audits, a => a.NewValue?.Contains("After step save") == true);
    }

    private async Task VerifyPendingTimingAsync(bool location, string? plateKey)
    {
        var env = await SeedRecordersEnvironmentAsync();
        var orderId = location ? env.EmCountOrderId : env.CountOrderId;
        var step = location ? "EM Count" : "Count Step";
        int? locationId = location ? env.EmCountLocId : null;
        await using (var arrange = fixture.CreateDbContext(FixedTime))
        {
            var testCode = await arrange.TestOrders.Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
            var configuredStep = await arrange.TestWorkflowSteps.SingleAsync(s => s.StepName == step && s.TestDefinition!.Code == testCode);
            configuredStep.PhotoRequired = false;
            await arrange.SaveChangesAsync();
        }

        var storage = new InMemoryFileStorageService();
        var target = new PhotoTarget.Pending(orderId, step, locationId, plateKey);
        EvidencePhotoDto accepted;
        await using (var act = fixture.CreateDbContext(FixedTime))
            accepted = await CreatePhotoService(act, storage).UploadAsync(target, CreatePng(100, 100), "before.png", "image/png", "Before save", null, null, env.ActorId);

        if (location)
            await RunWorkflow(w => w.RecordBatchResultsAsync(orderId, [new BatchLocationReadings(env.EmCountLocId, [5m])], env.ActorId));
        else
            await RunWorkflow(w => w.RecordResultAsync(orderId, step, new CountTestPayload([10m], 1m), env.ActorId));

        await using (var act = fixture.CreateDbContext(FixedTime))
        {
            var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => CreatePhotoService(act, storage).UploadAsync(
                target, CreatePng(101, 101), "after.png", "image/png", "After save", null, null, env.ActorId));
            Assert.Equal(MessageCodes.EvidencePhotoPendingTargetAlreadyRecorded, refusal.Code);
        }

        await using var verify = fixture.CreateDbContext();
        var photo = Assert.Single(await verify.EvidencePhotos.AsNoTracking().Where(p => p.TestOrderId == orderId).ToListAsync());
        Assert.Equal(accepted.Id, photo.Id);
        Assert.Equal(step, photo.StepName);
        Assert.Null(photo.PendingTargetKey);
        Assert.Equal(locationId, photo.SampleLocationId);
        if (!location)
            Assert.Equal(await verify.CountTestReadings.AsNoTracking().Where(r => r.TestOrderId == orderId && r.StepName == step).Select(r => r.Id).SingleAsync(), photo.CountTestReadingId);
        Assert.False(photo.AddedLater);
        Assert.Equal(env.ActorId, photo.UploadedByUserId);
        Assert.Equal(FixedNow.UtcDateTime, photo.UploadedAtUtc);
        var audits = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(EvidencePhoto) && a.UserId == env.ActorId).ToListAsync();
        var creation = Assert.Single(audits, a => a.Action == "Create");
        Assert.Equal(photo.Id.ToString(), creation.EntityId);
        Assert.Contains("Before save", creation.NewValue);
        Assert.DoesNotContain(audits, a => a.NewValue?.Contains("After save") == true);
    }

    private async Task AssertRequiredAndBindAsync(
        InMemoryFileStorageService storage,
        byte[] png,
        int actorId,
        Func<Task> executeRecorder,
        PhotoTarget uploadTarget,
        Func<MicroLimsDbContext, Task> verifyBound)
    {
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(executeRecorder);
        Assert.Equal(MessageCodes.EvidencePhotoRequired, ex.Code);

        await using (var act = fixture.CreateDbContext(FixedTime))
            await CreatePhotoService(act, storage).UploadAsync(uploadTarget, png, "plate.png", "image/png", null, null, null, actorId);

        await executeRecorder();

        await using var assertDb = fixture.CreateDbContext();
        await verifyBound(assertDb);
    }

    internal async Task RunWorkflow(Func<ITestWorkflowEngine, Task> action)
    {
        await using var db = fixture.CreateDbContext(FixedTime);
        await action(CreateWorkflow(db));
    }

    internal async Task RunSession(Func<PathogenSessionService, Task> action)
    {
        await using var db = fixture.CreateDbContext(FixedTime);
        var svc = new PathogenSessionService(
            db,
            TestServiceFactory.Competency(db, FixedClock),
            TestServiceFactory.SopCapture(db, FixedTime),
            new UserSectionScopeService(db),
            TestServiceFactory.AppearanceSnapshot(db),
            new ConfirmationAgreementEvaluator(),
            new IncubatorEligibilityService(db),
            FixedTime,
            new PhotoRequirementService(db));
        await action(svc);
    }

    private async Task RunMedia(Func<MediaEvaluationEngine, Task> action)
    {
        await using var db = fixture.CreateDbContext(FixedTime);
        var scope = new UserSectionScopeService(db);
        var matSvc = TestServiceFactory.Material(db, scope);
        var engine = new MediaEvaluationEngine(db, matSvc, scope, FixedTime, new PhotoRequirementService(db));
        await action(engine);
    }

    internal static ITestWorkflowEngine CreateWorkflow(MicroLimsDbContext db) =>
        TestServiceFactory.TestWorkflow(
            db,
            clock: FixedClock,
            competency: TestServiceFactory.Competency(db, FixedClock),
            sopCapture: TestServiceFactory.SopCapture(db, FixedTime));

    private static EvidencePhotoService CreatePhotoService(MicroLimsDbContext db, InMemoryFileStorageService storage) =>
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

    private static byte[] CreatePng(int width, int height)
    {
        using var bmp = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bmp);
        canvas.Clear(SKColors.ForestGreen);
        using var image = SKImage.FromBitmap(bmp);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    internal sealed record RecordersEnvironment(
        int ActorId,
        int SectionId,
        int MediaLotId,
        int MediaMaterialId,
        int OrganismId,
        int IncubatorId,
        int CountOrderId,
        int CountStepId,
        int EmCountOrderId,
        int EmCountLocId,
        int WaterBatchOrderId,
        int WaterBatchLocId,
        int BatchPathogenOrderId,
        int BatchPathogenLocId,
        int LocResultOrderId,
        int LocResultLocId,
        int PathogenOrderId,
        int ConfirmatoryStepMediaId,
        int SessionSampleId,
        int SessionPathogenOrderId,
        string SessionPathogenCode,
        int SessionPathogenLocId,
        int SessionMatrixOrderId,
        string SessionMatrixCode,
        int SessionMatrixLocId,
        int MediaChallengeId);

    internal async Task<RecordersEnvironment> SeedRecordersEnvironmentAsync()
    {
        await using var db = fixture.CreateDbContext(FixedTime);
        var token = Guid.NewGuid().ToString("N")[..8];
        var analystRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.Analyst);
        var actor = new User { Username = $"req_{token}", FullName = "Requirement Analyst", RoleId = analystRole.Id, IsActive = true };
        var sec = new DocumentSection { Code = $"REQ-{token}", Name = $"Requirement Lab {token}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Req Cause {token}", IsActive = true };
        var item = new Item { Name = $"Req Item {token}", Code = $"RI-{token}", Category = SampleCategory.FinishedProduct };
        var organism = new Organism { ScientificName = $"ReqOrg {token}" };
        var product = new MediaProduct { Code = $"RP-{token[..7]}", Name = $"Req Medium {token}" };
        var dept = new Department { Name = $"Req Dept {token}" };
        var waterDept = new WaterDepartment { Name = $"Req Water {token}" };
        var incubator = new Equipment { Section = sec, Code = $"RINC-{token}", Name = $"Inc {token}", Type = EquipmentType.Incubator, SetPointTemperature = 32m };
        db.AddRange(actor, sec, cause, item, organism, product, dept, waterDept, incubator);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = actor.Id, DepartmentId = sec.DepartmentId, SectionId = sec.Id });

        var condition = new MediaIncubationCondition { MediaProductId = product.Id, IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 30, TemperatureMax = 35 };
        var material = new Material
        {
            SectionId = sec.Id, MaterialType = MaterialType.DehydratedMedia, MaterialName = product.Name,
            BatchNumber = $"RB-{token}", Code = product.Code, ManufacturerName = "LabCo",
            ReceivingDate = FixedNow.UtcDateTime.AddDays(-5), ExpiryDate = FixedNow.UtcDateTime.AddDays(30),
            QuantityReceived = 500, QuantityRemaining = 500, Unit = MaterialUnit.Gram, MediaProductId = product.Id
        };
        var media = new Media
        {
            Material = material, LotNumber = $"RL-{token}", PreparedAt = FixedNow.UtcDateTime.AddDays(-2),
            ExpiryDate = FixedNow.UtcDateTime.AddDays(10), PreparedByUserId = actor.Id, Status = MediaStatus.Active, IsReleasedForUse = true
        };
        var room = new Room { Name = $"Room {token}", DepartmentId = dept.Id };
        var waterPt = new WaterSamplingPoint { Code = $"WP-{token}", Location = "Loop", WaterDepartmentId = waterDept.Id };
        db.AddRange(condition, material, media, room, waterPt);
        await db.SaveChangesAsync();

        // Test definitions (all with PhotoRequired = true on their recorded steps)
        var countDef = new TestDefinition
        {
            Code = $"CNT-{token}", DisplayName = "Count", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "Count Step", StepType = StepType.PlateCount, IsFinalStep = true, PhotoRequired = true }]
        };
        countDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var emCountDef = new TestDefinition
        {
            Code = $"EMC-{token}", DisplayName = "EM Count", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "EM Count", StepType = StepType.PlateCount, IsFinalStep = true, PhotoRequired = true }]
        };
        emCountDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var waterBatchDef = new TestDefinition
        {
            Code = $"WBC-{token}", DisplayName = "Water Batch", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "Water Count", StepType = StepType.PlateCount, IsFinalStep = true, PhotoRequired = true }]
        };
        waterBatchDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var batchPatDef = new TestDefinition
        {
            Code = $"BPT-{token}", DisplayName = "Batch Pathogen", SectionId = sec.Id, WorkflowType = WorkflowType.Observation,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "Batch Pathogen", StepType = StepType.SelectivePlating, TargetOrganismId = organism.Id, IsFinalStep = true, PhotoRequired = true }]
        };
        batchPatDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var locResDef = new TestDefinition
        {
            Code = $"LRS-{token}", DisplayName = "Location Result", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "Loc Count", StepType = StepType.PlateCount, IsFinalStep = true, PhotoRequired = true }]
        };

        var pathogenDef = new TestDefinition
        {
            Code = $"PAT-{token}", DisplayName = "Pathogen", SectionId = sec.Id, WorkflowType = WorkflowType.Observation,
            Steps =
            [
                new TestWorkflowStep { StepOrder = 1, StepName = "Selective", StepType = StepType.SelectivePlating, TargetOrganismId = organism.Id, PhotoRequired = true },
                new TestWorkflowStep { StepOrder = 2, StepName = "Confirmatory", StepType = StepType.ConfirmatoryPlating, TargetOrganismId = organism.Id, ConfirmatoryMediaCount = 1, PhotoRequired = true },
                new TestWorkflowStep { StepOrder = 3, StepName = "Biochem", StepType = StepType.BiochemicalTest, PhenotypicTestType = PhenotypicTestType.IdentificationKit, IsFinalStep = true, PhotoRequired = true }
            ]
        };
        pathogenDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });
        pathogenDef.Steps[1].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = false, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var sessionPatDef = new TestDefinition
        {
            Code = $"SPAT-{token}", DisplayName = "Session Pathogen", SectionId = sec.Id, WorkflowType = WorkflowType.Observation,
            Steps =
            [
                new TestWorkflowStep { StepOrder = 1, StepName = "Session Selective", StepType = StepType.SelectivePlating, TargetOrganismId = organism.Id, PhotoRequired = true },
                new TestWorkflowStep { StepOrder = 2, StepName = "Session Confirmatory", StepType = StepType.ConfirmatoryPlating, TargetOrganismId = organism.Id, ConfirmatoryMediaCount = 1, IsFinalStep = true, PhotoRequired = true }
            ]
        };
        sessionPatDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });
        sessionPatDef.Steps[1].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = false, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        var sessionMatrixDef = new TestDefinition
        {
            Code = $"SMAT-{token}", DisplayName = "Session Matrix", SectionId = sec.Id, WorkflowType = WorkflowType.CountTest,
            Steps = [new TestWorkflowStep { StepOrder = 1, StepName = "Matrix Count", StepType = StepType.PlateCount, IsFinalStep = true, PhotoRequired = true }]
        };
        sessionMatrixDef.Steps[0].StepMedia.Add(new TestWorkflowStepMedia { MediaProductId = product.Id, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });

        db.AddRange(countDef, emCountDef, waterBatchDef, batchPatDef, locResDef, pathogenDef, sessionPatDef, sessionMatrixDef);
        await db.SaveChangesAsync();

        var roomConfig = new RoomTestConfiguration { RoomId = room.Id, TestCode = emCountDef.Code, TestType = RoomTestTypes.PassiveAirSample, SpecLimit = "<=10", Unit = "CFU/plate/4 hours" };
        var samplingConfig = new SamplingConfiguration { WaterSamplingPointId = waterPt.Id, TestCode = waterBatchDef.Code, LimitType = LimitType.NotMoreThan, UpperLimit = 100m, SpecLimit = "<=100", Unit = "CFU/mL" };
        var locResConfig = new SamplingConfiguration { WaterSamplingPointId = waterPt.Id, TestCode = locResDef.Code, LimitType = LimitType.NotMoreThan, UpperLimit = 100m, SpecLimit = "<=100", Unit = "CFU/mL" };
        var matrixSamplingConfig = new SamplingConfiguration { WaterSamplingPointId = waterPt.Id, TestCode = sessionMatrixDef.Code, LimitType = LimitType.NotMoreThan, UpperLimit = 100m, SpecLimit = "<=100", Unit = "CFU/mL" };
        var itemSpec = new Specification { ItemId = item.Id, TestCode = countDef.Code, LimitType = LimitType.NotMoreThan, UpperLimit = 100m, SpecLimit = "<=100", Unit = "CFU/g", DilutionFactor = 1m };
        db.AddRange(roomConfig, samplingConfig, locResConfig, matrixSamplingConfig, itemSpec);
        await db.SaveChangesAsync();

        // Samples & Orders
        Sample MakeSample(string suffix, SampleCategory cat, int? itemId = null, int? wpId = null) => new()
        {
            ReferenceNumber = $"SR-{suffix}-{token}", ControlNumber = $"CR-{suffix}-{token}", Category = cat,
            ItemId = itemId, WaterSamplingPointId = wpId, CauseOfTestingId = cause.Id,
            ReceivedByUserId = actor.Id, ReceivedAt = FixedNow.UtcDateTime, Status = SampleStatus.InTesting,
            PreparationStatus = SamplePreparationStatus.Ready
        };

        var sCount = MakeSample("CNT", SampleCategory.FinishedProduct, itemId: item.Id);
        var oCount = new TestOrder { Sample = sCount, TestCode = countDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var iCount = new Incubation { TestOrder = oCount, StepNumber = 1, StepName = "Count Step", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };

        var sEm = MakeSample("EM", SampleCategory.EnvironmentalMonitoring);
        var oEm = new TestOrder { Sample = sEm, TestCode = emCountDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var lEm = new SampleLocation { Sample = sEm, TestOrder = oEm, LocationType = LocationType.Room, RoomTestConfigurationId = roomConfig.Id };
        var iEm = new Incubation { TestOrder = oEm, StepNumber = 1, StepName = "EM Count", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };

        var sWat = MakeSample("WAT", SampleCategory.Water, wpId: waterPt.Id);
        var oWat = new TestOrder { Sample = sWat, TestCode = waterBatchDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var lWat = new SampleLocation { Sample = sWat, TestOrder = oWat, LocationType = LocationType.WaterSamplingPoint, WaterSamplingPointId = waterPt.Id, SamplingConfigurationId = samplingConfig.Id };
        var iWat = new Incubation { TestOrder = oWat, StepNumber = 1, StepName = "Water Count", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };

        var sBPat = MakeSample("BP", SampleCategory.EnvironmentalMonitoring);
        var oBPat = new TestOrder { Sample = sBPat, TestCode = batchPatDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var lBPat = new SampleLocation { Sample = sBPat, TestOrder = oBPat, LocationType = LocationType.Room, RoomTestConfigurationId = roomConfig.Id };
        var iBPat = new Incubation { TestOrder = oBPat, StepNumber = 1, StepName = "Batch Pathogen", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };

        var sLRes = MakeSample("LR", SampleCategory.Water, wpId: waterPt.Id);
        var oLRes = new TestOrder { Sample = sLRes, TestCode = locResDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var lLRes = new SampleLocation { Sample = sLRes, TestOrder = oLRes, LocationType = LocationType.WaterSamplingPoint, WaterSamplingPointId = waterPt.Id, SamplingConfigurationId = locResConfig.Id };

        var sPat = MakeSample("PAT", SampleCategory.FinishedProduct, itemId: item.Id);
        var oPat = new TestOrder { Sample = sPat, TestCode = pathogenDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Incubating };
        var iPat = new Incubation { TestOrder = oPat, StepNumber = 1, StepName = "Selective", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };

        var sSess = MakeSample("SES", SampleCategory.Water, wpId: waterPt.Id);
        var oSessPat = new TestOrder { Sample = sSess, TestCode = sessionPatDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Running };
        var oSessMat = new TestOrder { Sample = sSess, TestCode = sessionMatrixDef.Code, SectionId = sec.Id, CurrentStep = WorkflowStep.Running };
        var lSessPat = new SampleLocation { Sample = sSess, TestOrder = oSessPat, LocationType = LocationType.WaterSamplingPoint, WaterSamplingPointId = waterPt.Id };
        var lSessMat = new SampleLocation { Sample = sSess, TestOrder = oSessMat, LocationType = LocationType.WaterSamplingPoint, WaterSamplingPointId = waterPt.Id, SamplingConfigurationId = matrixSamplingConfig.Id };
        var iSessPat = new Incubation { TestOrder = oSessPat, StepNumber = 1, StepName = "Session Selective", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };
        var iSessMat = new Incubation { TestOrder = oSessMat, StepNumber = 1, StepName = "Matrix Count", MediaId = media.Id, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), IncubationStartUtc = FixedNow.UtcDateTime.AddDays(-2), IncubationEndUtc = FixedNow.UtcDateTime.AddHours(-1) };
        var wsrSessPat = new WorkflowStepResult { Incubation = iSessPat, TestOrder = oSessPat, StepName = "Session Selective", StepType = StepType.SelectivePlating, SubmittedByUserId = actor.Id, SubmittedAtUtc = FixedNow.UtcDateTime.AddHours(-1) };

        // Media evaluation + setting
        db.MediaConfigurations.Add(new MediaConfiguration
        {
            MediaProductId = product.Id, Name = product.Name, EvaluationType = EvaluationType.GrowthPromotion,
            MediaIncubationConditionId = condition.Id, RecoveryPercentMin = 50m, RecoveryPercentMax = 200m
        });
        db.MediaEvaluationPhotoSettings.Add(new MediaEvaluationPhotoSetting
        {
            SectionId = sec.Id, EvaluationType = EvaluationType.GrowthPromotion, PhotoRequired = true
        });
        var mediaEval = new MediaEvaluation { Media = media, EvaluationType = EvaluationType.GrowthPromotion, Status = MediaEvaluationStatus.InProgress };
        var evalInc = new Incubation { StepName = "MediaEvaluation", Media = media, IncubatorEquipmentId = incubator.Id, StartedAt = FixedNow.UtcDateTime.AddDays(-2), ExpectedReadingAt = FixedNow.UtcDateTime.AddHours(-1) };
        var challenge = new MediaEvaluationChallenge { MediaEvaluation = mediaEval, OrganismId = organism.Id, InitialInoculum = "50 CFU", Incubation = evalInc };

        db.AddRange(
            sCount, oCount, iCount,
            sEm, oEm, lEm, iEm,
            sWat, oWat, lWat, iWat,
            sBPat, oBPat, lBPat, iBPat,
            sLRes, oLRes, lLRes,
            sPat, oPat, iPat,
            sSess, oSessPat, oSessMat, lSessPat, lSessMat, iSessPat, iSessMat, wsrSessPat,
            mediaEval, evalInc, challenge);
        await db.SaveChangesAsync();

        return new RecordersEnvironment(
            actor.Id,
            sec.Id,
            media.Id,
            material.Id,
            organism.Id,
            incubator.Id,
            oCount.Id,
            countDef.Steps[0].Id,
            oEm.Id,
            lEm.Id,
            oWat.Id,
            lWat.Id,
            oBPat.Id,
            lBPat.Id,
            oLRes.Id,
            lLRes.Id,
            oPat.Id,
            pathogenDef.Steps[1].StepMedia[0].Id,
            sSess.Id,
            oSessPat.Id,
            sessionPatDef.Code,
            lSessPat.Id,
            oSessMat.Id,
            sessionMatrixDef.Code,
            lSessMat.Id,
            challenge.Id);
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
