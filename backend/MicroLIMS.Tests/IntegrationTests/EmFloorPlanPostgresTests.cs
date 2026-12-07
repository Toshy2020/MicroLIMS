using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Imaging;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-EMA-002")]
public sealed class EmFloorPlanPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task New_drawing_version_keeps_relative_positions()
    {
        var (section, actor, outsider, roomId) = await ArrangeAsync();
        var files = new DrawingStorage();
        var bytes = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII=");
        var replacement = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC");
        EmAreaDto area;
        EmMarkerDto marker;
        await using (var act = fixture.CreateDbContext())
        {
            var service = Service(act, files);
            area = await service.CreateAsync(new("Floor plan", section), actor);
            marker = await service.SaveMarkerAsync(area.Id, null, new(roomId, null, .15m, .75m, null), actor);
            await service.UploadAsync(area.Id, bytes, actor);
            await service.ConfirmMarkersAsync(area.Id, 1, actor);
        }

        await using (var confirmed = fixture.CreateDbContext())
            Assert.False(await confirmed.EmAreas.AsNoTracking().Where(a => a.Id == area.Id)
                .Select(a => a.ConfirmMarkers).SingleAsync());

        await using (var act = fixture.CreateDbContext())
        {
            var service = Service(act, files);
            await service.UploadAsync(area.Id, replacement, actor);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => service.ConfirmMarkersAsync(area.Id, 1, actor));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                service.SaveMarkerAsync(area.Id, marker.Id, new(roomId, null, .25m, .25m, marker.Version - 1), actor));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.ListDrawingsAsync(area.Id, outsider, 1, 10));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.ReadDrawingAsync(area.Id, 2, outsider));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.UploadAsync(area.Id, bytes, outsider));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.ConfirmMarkersAsync(area.Id, 2, outsider));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.SaveMarkerAsync(area.Id, marker.Id, new(roomId, null, .5m, .5m, marker.Version), outsider));
        }

        await using var verify = fixture.CreateDbContext();
        var persisted = await verify.EmMarkers.AsNoTracking().SingleAsync(m => m.Id == marker.Id);
        Assert.Equal(marker.Version, persisted.Version);
        Assert.Equal(marker.X, persisted.X);
        Assert.Equal(marker.Y, persisted.Y);
        Assert.Equal(roomId, persisted.RoomId);
        Assert.Null(persisted.WaterSamplingPointId);
        var markerAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(EmMarker) && a.EntityId == marker.Id.ToString());
        Assert.Equal(actor, markerAudit.UserId);
        Assert.Equal("Create", markerAudit.Action);
        Assert.Null(markerAudit.PreviousValue);
        Assert.Contains(nameof(EmMarker.RoomId), markerAudit.NewValue);
        Assert.True(await verify.EmAreas.AsNoTracking().Where(a => a.Id == area.Id).Select(a => a.ConfirmMarkers).SingleAsync());
        var drawings = await verify.EmAreaDrawings.AsNoTracking().Where(d => d.AreaId == area.Id)
            .OrderBy(d => d.VersionNo).ToListAsync();
        Assert.Equal(new[] { 1, 2 }, drawings.Select(d => d.VersionNo));
        foreach (var drawing in drawings)
        {
            Assert.Equal($"em-areas/{area.Id}/{drawing.VersionNo}.png", drawing.StorageKey);
            Assert.Equal("image/png", drawing.ContentType);
            Assert.Equal(drawing.VersionNo, drawing.Width);
            var image = drawing.VersionNo == 1 ? bytes : replacement;
            Assert.Equal(1, drawing.Height);
            Assert.Equal(actor, drawing.UploadedByUserId);
            Assert.Equal(DateTimeKind.Utc, drawing.UploadedAtUtc.Kind);
            Assert.Equal(Convert.ToHexString(SHA256.HashData(image)), drawing.Sha256);
            Assert.Equal(image, await files.ReadAsync(drawing.StorageKey));
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(EmAreaDrawing) && a.EntityId == drawing.Id.ToString());
            Assert.Equal(actor, audit.UserId);
            Assert.Equal("Create", audit.Action);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(drawing.Sha256, audit.NewValue);
        }

        foreach (var statement in new[]
        {
            """UPDATE "EmAreaDrawings" SET "Width" = 2""",
            """DELETE FROM "EmAreaDrawings" """,
            """TRUNCATE "EmAreaDrawings" """
        })
        {
            await using var attempt = fixture.CreateDbContext();
            await Assert.ThrowsAsync<PostgresException>(() => attempt.Database.ExecuteSqlRawAsync(statement));
        }
    }

    [PostgresFact]
    public async Task Shared_area_marker_move_requires_scope_on_existing_and_proposed_targets()
    {
        var (_, actor, _, ownRoom) = await ArrangeAsync();
        var (_, otherActor, _, foreignRoom) = await ArrangeAsync();
        int unusedOwnRoom;
        await using (var arrange = fixture.CreateDbContext())
        {
            var source = await arrange.Rooms.AsNoTracking().SingleAsync(r => r.Id == ownRoom);
            var code = await arrange.RoomTestConfigurations.AsNoTracking().Where(c => c.RoomId == ownRoom)
                .Select(c => c.TestCode).SingleAsync();
            var room = new Room { Name = "Unmarked room", DepartmentId = source.DepartmentId };
            arrange.RoomTestConfigurations.Add(new RoomTestConfiguration { Room = room, TestCode = code, TestType = "Active Air" });
            await arrange.SaveChangesAsync();
            unusedOwnRoom = room.Id;
        }

        int areaId;
        EmMarkerDto own;
        EmMarkerDto foreign;
        await using (var act = fixture.CreateDbContext())
        {
            var service = Service(act, new DrawingStorage());
            areaId = (await service.CreateAsync(new("Shared area", null), actor)).Id;
            own = await service.SaveMarkerAsync(areaId, null, new(ownRoom, null, .1m, .1m, null), actor);
            foreign = await service.SaveMarkerAsync(areaId, null, new(foreignRoom, null, .2m, .2m, null), otherActor);
        }
        await using (var act = fixture.CreateDbContext())
        {
            var service = Service(act, new DrawingStorage());
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.SaveMarkerAsync(areaId, foreign.Id, new(unusedOwnRoom, null, .5m, .5m, foreign.Version), actor));
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.SaveMarkerAsync(areaId, own.Id, new(foreignRoom, null, .6m, .6m, own.Version), actor));
            await service.SaveMarkerAsync(areaId, own.Id, new(unusedOwnRoom, null, .75m, .75m, own.Version), actor);
        }

        await using var verify = fixture.CreateDbContext();
        var untouched = await verify.EmMarkers.AsNoTracking().SingleAsync(m => m.Id == foreign.Id);
        Assert.Equal((foreign.RoomId, foreign.X, foreign.Y, foreign.Version),
            (untouched.RoomId, untouched.X, untouched.Y, untouched.Version));
        var moved = await verify.EmMarkers.AsNoTracking().SingleAsync(m => m.Id == own.Id);
        Assert.Equal(unusedOwnRoom, moved.RoomId);
        Assert.Equal((.75m, .75m), (moved.X, moved.Y));
        Assert.NotEqual(own.Version, moved.Version);
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(EmMarker) && a.EntityId == own.Id.ToString() && a.Action == "Update");
        Assert.Equal(actor, audit.UserId);
        Assert.NotEqual(audit.PreviousValue, audit.NewValue);
        Assert.Contains(nameof(EmMarker.RoomId), audit.NewValue);
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(EmMarker) && a.EntityId == foreign.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    public async Task File_type_size_content_and_invalid_marker_constraints_are_refused()
    {
        var (section, actor, _, roomId) = await ArrangeAsync();
        var storage = new DrawingStorage();
        int areaId;
        await using (var act = fixture.CreateDbContext())
        {
            var service = Service(act, storage);
            areaId = (await service.CreateAsync(new("Drawing refusal", section), actor)).Id;
            await PostgresCases.RunAsync(new (byte[] Bytes, string Code)[]
            {
                ("%PDF-1.4"u8.ToArray(), MessageCodes.EmDrawingPdfUnsupported),
                ("garbage"u8.ToArray(), MessageCodes.EmDrawingType),
                ([0xff, 0xd8, 0xff], MessageCodes.EmDrawingType),
                (new byte[EmAreaService.MaxDrawingBytes + 1], MessageCodes.EmDrawingSize)
            }, async item =>
            {
                var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() => service.UploadAsync(areaId, item.Bytes, actor));
                Assert.Equal(item.Code, refusal.Code);
            });
        }

        int pointId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var point = new WaterSamplingPoint { Code = $"WP-{Guid.NewGuid():N}" };
            arrange.WaterSamplingPoints.Add(point);
            await arrange.SaveChangesAsync();
            pointId = point.Id;
        }
        foreach (var (target, point, x, y, constraint) in new (int?, int?, decimal, decimal, string)[]
        {
            (null, null, .1m, .1m, "CK_EmMarkers_Target"),
            (roomId, pointId, .1m, .1m, "CK_EmMarkers_Target"),
            (roomId, null, -0.1m, .1m, "CK_EmMarkers_Position"),
            (roomId, null, .1m, 1.1m, "CK_EmMarkers_Position")
        })
        {
            await using var tryDb = fixture.CreateDbContext();
            tryDb.EmMarkers.Add(new EmMarker { AreaId = areaId, RoomId = target, WaterSamplingPointId = point, X = x, Y = y });
            var refused = await Assert.ThrowsAsync<DbUpdateException>(() => tryDb.SaveChangesAsync());
            Assert.Equal(constraint, Assert.IsType<PostgresException>(refused.InnerException).ConstraintName);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.EmAreaDrawings.AsNoTracking().AnyAsync(d => d.AreaId == areaId));
        Assert.False(await verify.EmMarkers.AsNoTracking().AnyAsync(m => m.AreaId == areaId));
        Assert.Empty(storage.Files);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-003")]
    public async Task Lab_date_boundaries_and_overlapping_missed_occurrence_drive_scoped_area_state()
    {
        var (sectionId, actor, outsider, roomId) = await ArrangeAsync();
        var day = new DateOnly(2090, 2, 4);
        var nextDay = day.AddDays(1);
        var zone = TimeZoneInfo.CreateCustomTimeZone("EM test clock", TimeSpan.FromHours(2), "EM test clock", "EM test clock");
        var time = new FixedTimeProvider(new DateTimeOffset(2090, 3, 1, 12, 0, 0, TimeSpan.Zero));
        var clock = new LabClock(time, zone);
        int areaId;
        int occurrenceId;
        int readingId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var section = await arrange.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == sectionId);
            var scenarios = new ActionGuardScenarios(fixture);
            var testCode = $"EM-{Guid.NewGuid():N}";
            var test = new TestDefinition { Code = testCode, DisplayName = "EM test", SectionId = sectionId };
            var configuration = new RoomTestConfiguration { RoomId = roomId, TestCode = testCode, TestType = "Surface" };
            arrange.AddRange(test, configuration);
            await arrange.SaveChangesAsync();

            var inRange = await scenarios.UnderReviewAsync(section, analystId: actor, testCode: testCode);
            var outsideRange = await scenarios.UnderReviewAsync(section, analystId: actor, testCode: testCode);
            var needsReview = await scenarios.UnderReviewAsync(section, analystId: actor, testCode: testCode);
            var samples = await arrange.Samples.Where(s => s.Id == inRange.Sample.Id || s.Id == outsideRange.Sample.Id || s.Id == needsReview.Sample.Id)
                .ToDictionaryAsync(s => s.Id);
            foreach (var sample in samples.Values)
                sample.Category = SampleCategory.EnvironmentalMonitoring;
            samples[inRange.Sample.Id].SampledAt = TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue), zone);
            samples[outsideRange.Sample.Id].SampledAt = TimeZoneInfo.ConvertTimeToUtc(nextDay.ToDateTime(TimeOnly.MinValue), zone);
            samples[needsReview.Sample.Id].SampledAt = TimeZoneInfo.ConvertTimeToUtc(day.AddDays(-1).ToDateTime(TimeOnly.MinValue), zone);
            var within = new SampleLocation { SampleId = inRange.Sample.Id, TestOrderId = inRange.Orders[0].Id,
                LocationType = LocationType.Room, RoomTestConfigurationId = configuration.Id,
                Status = ResultStatus.WithinLimits, EnteredAt = time.GetUtcNow().UtcDateTime };
            arrange.SampleLocations.AddRange(
                within,
                new SampleLocation { SampleId = needsReview.Sample.Id, TestOrderId = needsReview.Orders[0].Id,
                    LocationType = LocationType.Room, RoomTestConfigurationId = configuration.Id, Status = ResultStatus.RequiresReview },
                new SampleLocation { SampleId = outsideRange.Sample.Id, TestOrderId = outsideRange.Orders[0].Id,
                    LocationType = LocationType.Room, RoomTestConfigurationId = configuration.Id, Status = ResultStatus.ActionLimitExceeded });

            var revision = new MonitoringPlanRevision
            {
                Year = day.Year, RevisionNumber = 1, Status = PlanRevisionStatus.Approved, EffectiveFrom = day.AddDays(-3),
                GeneratedAt = time.GetUtcNow().UtcDateTime, GeneratedByUserId = actor
            };
            var occurrence = new MonitoringOccurrence
            {
                CreatedByRevision = revision, Category = MonitoringCategory.EnvironmentalMonitoring, TargetType = MonitoringTargetType.Room,
                RoomId = roomId, PeriodKey = "EM-overlap", WindowStart = day.AddDays(-3), WindowEnd = nextDay,
                OriginalWindowEnd = nextDay,
                Items = [new MonitoringOccurrenceItem { RoomTestConfigurationId = configuration.Id, TestCode = testCode }]
            };
            arrange.MonitoringOccurrences.Add(occurrence);
            var area = new EmArea { SectionId = sectionId, Name = "Due plan" };
            arrange.EmAreas.Add(area);
            await arrange.SaveChangesAsync();
            areaId = area.Id;
            occurrenceId = occurrence.Id;
            readingId = within.Id;
            arrange.EmMarkers.Add(new EmMarker { AreaId = areaId, RoomId = roomId, X = .5m, Y = .5m });
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(act);
        var service = new EmStateService(act, Service(act, new DrawingStorage()), scope, clock, new OccurrenceStatusService(act, clock));
        var state = Assert.Single((await service.GetAreaStateAsync(areaId, day, day, actor)).Markers);
        Assert.Equal(EmMarkerState.Overdue, state.State);
        Assert.Equal(new EmStatusCount(ResultStatus.WithinLimits, 1), Assert.Single(state.Counts));
        Assert.Equal(TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue), zone), state.LastSampledAt);
        Assert.Equal(EmMarkerState.NeedsReview, Assert.Single((await service.GetAreaStateAsync(areaId, day.AddDays(-1), day, actor)).Markers).State);
        Assert.Equal(EmMarkerState.Action, Assert.Single((await service.GetAreaStateAsync(areaId, day.AddDays(-1), nextDay, actor)).Markers).State);
        Assert.Equal(EmMarkerState.NoData, Assert.Single((await service.GetAreaStateAsync(areaId, nextDay.AddDays(1), nextDay.AddDays(1), actor)).Markers).State);
        Assert.Equal(ResultStatus.WithinLimits, Assert.Single((await service.GetRoomPanelAsync(roomId, day, day, actor)).LatestResults).Status);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.GetAreaStateAsync(areaId, day, day, outsider));
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.GetRoomPanelAsync(roomId, day, day, outsider));

        var graceClock = new LabClock(new FixedTimeProvider(new DateTimeOffset(
            nextDay.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc))), zone);
        var graceService = new EmStateService(act, Service(act, new DrawingStorage()), scope, graceClock,
            new OccurrenceStatusService(act, graceClock));
        Assert.Equal(EmMarkerState.Overdue, Assert.Single((await graceService.GetAreaStateAsync(areaId, day, day, actor)).Markers).State);

        await using (var fulfill = fixture.CreateDbContext())
        {
            var reading = await fulfill.SampleLocations.SingleAsync(l => l.Id == readingId);
            reading.MonitoringOccurrenceId = occurrenceId;
            var order = await fulfill.TestOrders.SingleAsync(o => o.Id == reading.TestOrderId);
            order.Status = ApprovalStatus.Approved;
            fulfill.CurrentUserId = actor;
            await fulfill.SaveChangesAsync();
        }
        await using var fulfilled = fixture.CreateDbContext();
        var fulfilledService = new EmStateService(fulfilled, Service(fulfilled, new DrawingStorage()),
            new UserSectionScopeService(fulfilled), graceClock, new OccurrenceStatusService(fulfilled, graceClock));
        Assert.Equal(EmMarkerState.Within, Assert.Single((await fulfilledService.GetAreaStateAsync(areaId, day, day, actor)).Markers).State);
        var fulfilledAudit = await fulfilled.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(SampleLocation) && a.EntityId == readingId.ToString() && a.Action == "Update");
        Assert.Equal(actor, fulfilledAudit.UserId);
        Assert.NotEqual(fulfilledAudit.PreviousValue, fulfilledAudit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-003")]
    public async Task Every_stored_verdict_including_zero_and_unset_has_a_marker_state()
    {
        var (sectionId, actor, _, roomId) = await ArrangeAsync();
        var firstDay = new DateOnly(2090, 4, 1);
        var cases = new (ResultStatus? Status, EmMarkerState State)[]
        {
            (ResultStatus.Absent, EmMarkerState.Within),
            (ResultStatus.NotDetected, EmMarkerState.Within),
            (ResultStatus.AlertLimitExceeded, EmMarkerState.Alert),
            (ResultStatus.ActionLimitExceeded, EmMarkerState.Action),
            (ResultStatus.OutOfSpecification, EmMarkerState.Action),
            (ResultStatus.Detected, EmMarkerState.Action),
            (ResultStatus.RequiresReview, EmMarkerState.NeedsReview),
            (ResultStatus.PendingConfirmation, EmMarkerState.NeedsReview),
            (ResultStatus.Inconclusive, EmMarkerState.NeedsReview),
            (ResultStatus.LimitsNotConfigured, EmMarkerState.NeedsReview),
            (ResultStatus.NextStageRequired, EmMarkerState.NeedsReview),
            ((ResultStatus)0, EmMarkerState.NeedsReview),
            (ResultStatus.WithinLimits, EmMarkerState.Within),
            (null, EmMarkerState.NeedsReview),
        };

        int areaId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var section = await arrange.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == sectionId);
            var configuration = await arrange.RoomTestConfigurations.AsNoTracking().SingleAsync(c => c.RoomId == roomId);
            var scenarios = new ActionGuardScenarios(fixture);
            for (var index = 0; index < cases.Length; index++)
            {
                var (status, _) = cases[index];
                var day = firstDay.AddDays(index).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                var seed = await scenarios.UnderReviewAsync(section, analystId: actor, testCode: configuration.TestCode);
                var sample = await arrange.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
                sample.Category = SampleCategory.EnvironmentalMonitoring;
                sample.SampledAt = day;
                arrange.SampleLocations.Add(new SampleLocation
                {
                    SampleId = sample.Id, TestOrderId = seed.Orders[0].Id, LocationType = LocationType.Room,
                    RoomTestConfigurationId = configuration.Id, Status = status, EnteredAt = day
                });
            }
            var area = new EmArea { SectionId = sectionId, Name = "Stored verdict plan" };
            arrange.EmAreas.Add(area);
            await arrange.SaveChangesAsync();
            areaId = area.Id;
            arrange.EmMarkers.Add(new EmMarker { AreaId = areaId, RoomId = roomId, X = .5m, Y = .5m });
            await arrange.SaveChangesAsync();
        }

        await using var act = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(act);
        var time = new FixedTimeProvider(new DateTimeOffset(2090, 4, 30, 12, 0, 0, TimeSpan.Zero));
        var clock = new LabClock(time, TimeZoneInfo.Utc);
        var service = new EmStateService(act, Service(act, new DrawingStorage()), scope, clock, new OccurrenceStatusService(act, clock));
        var recordedNullDay = firstDay.AddDays(Array.FindIndex(cases, c => c.Status is null));
        var latest = Assert.Single((await service.GetRoomPanelAsync(roomId, recordedNullDay.AddDays(-1), recordedNullDay, actor)).LatestResults);
        Assert.Equal(recordedNullDay, DateOnly.FromDateTime(latest.SampledAt));
        Assert.Null(latest.Status);
        Assert.Equal(EmMarkerState.NeedsReview, latest.State);

        for (var index = 0; index < cases.Length; index++)
        {
            var (status, expected) = cases[index];
            var day = firstDay.AddDays(index);
            var marker = Assert.Single((await service.GetAreaStateAsync(areaId, day, day, actor)).Markers);
            Assert.Equal(expected, marker.State);
            Assert.Equal(new EmStatusCount(status.GetValueOrDefault(), 1), Assert.Single(marker.Counts));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-003")]
    public async Task Workflow_prepared_location_is_no_data_until_batch_recording()
    {
        var (sectionId, actor, _, roomId) = await ArrangeAsync();
        var day = new DateOnly(2025, 11, 14);
        var sampledAt = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var time = new FixedTimeProvider(new DateTimeOffset(sampledAt.AddDays(2)));
        var clock = new LabClock(time, TimeZoneInfo.Utc);
        int configId;
        int sampleId;
        int areaId;
        int lotId;
        const string stepName = "Count incubation";
        await using (var arrange = fixture.CreateDbContext())
        {
            var config = await arrange.RoomTestConfigurations.Include(c => c.Room).SingleAsync(c => c.RoomId == roomId);
            configId = config.Id;
            config.AlertLimit = "5";
            config.ActionLimit = "10";
            config.SpecLimit = "20";
            config.Unit = "CFU/m3";
            var definition = await arrange.TestDefinitions.SingleAsync(d => d.Code == config.TestCode);
            definition.WorkflowType = WorkflowType.CountTest;
            var step = new TestWorkflowStep { TestDefinitionId = definition.Id, StepOrder = 1, StepName = stepName, IsFinalStep = true };
            var product = new MediaProduct { Name = config.TestCode, Code = config.TestCode[^10..] };
            var material = new Material
            {
                MaterialName = product.Name, Code = product.Code, MediaProduct = product,
                MaterialType = MaterialType.DehydratedMedia, BatchNumber = config.TestCode,
                ReceivingDate = sampledAt.AddDays(-10), Unit = MaterialUnit.Gram, SectionId = sectionId
            };
            var lot = new Media
            {
                Material = material, LotNumber = config.TestCode, IsReleasedForUse = true,
                Status = MediaStatus.Active, ExpiryDate = sampledAt.AddDays(30)
            };
            var cause = await arrange.CausesOfTesting.FirstOrDefaultAsync();
            if (cause is null)
            {
                cause = new CauseOfTesting { Name = "EM workflow test", IsActive = true };
                arrange.CausesOfTesting.Add(cause);
            }
            var area = new EmArea { SectionId = sectionId, Name = "Workflow plan" };
            arrange.AddRange(step, lot, area);
            await arrange.SaveChangesAsync();
            areaId = area.Id;
            lotId = lot.Id;
            arrange.AddRange(
                new EmMarker { AreaId = areaId, RoomId = roomId, X = .5m, Y = .5m },
                new TestWorkflowStepMedia
                {
                    TestWorkflowStepId = step.Id, MediaProductId = product.Id,
                    IncubationMinHours = 24, IncubationMaxHours = 72, TempMin = 30, TempMax = 35
                });
            await arrange.SaveChangesAsync();
            var engine = new EMWorkflowEngine(arrange, new ReferenceNumberGenerator(arrange, time));
            var sample = await engine.ReceiveAsync(new(config.Room!.DepartmentId, cause.Id, "Sampler", config.TestCode, actor, sampledAt));
            sampleId = sample.Id;
        }

        await using (var prepare = fixture.CreateDbContext())
        {
            prepare.CurrentUserId = actor;
            var engine = new EMWorkflowEngine(prepare, new ReferenceNumberGenerator(prepare, time));
            await engine.PrepareAsync(sampleId, [configId], actor);
        }

        int orderId;
        int locationId;
        await using (var verifyPrepared = fixture.CreateDbContext())
        {
            var location = await verifyPrepared.SampleLocations.AsNoTracking().SingleAsync(l => l.SampleId == sampleId);
            orderId = location.TestOrderId;
            locationId = location.Id;
            Assert.Null(location.EnteredAt);
            Assert.Null(location.Status);
            var lookup = new EmStateService(verifyPrepared, Service(verifyPrepared, new DrawingStorage()),
                new UserSectionScopeService(verifyPrepared), clock, new OccurrenceStatusService(verifyPrepared, clock));
            Assert.Equal(EmMarkerState.NoData, Assert.Single((await lookup.GetAreaStateAsync(areaId, day, day, actor)).Markers).State);
            Assert.Empty((await lookup.GetRoomPanelAsync(roomId, day, day, actor)).LatestResults);
            Assert.True(await verifyPrepared.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(SampleLocation) && a.EntityId == locationId.ToString() &&
                a.Action == "Create" && a.UserId == actor));
        }

        await using (var setup = fixture.CreateDbContext())
        {
            var order = await setup.TestOrders.SingleAsync(o => o.Id == orderId);
            order.CurrentStep = WorkflowStep.Incubating;
            setup.Incubations.Add(new Incubation
            {
                TestOrderId = orderId, StepNumber = 1, StepName = stepName, MediaId = lotId,
                StartedAt = sampledAt, StartedByUserId = actor
            });
            await setup.SaveChangesAsync();
        }

        await using (var record = fixture.CreateDbContext(time))
        {
            record.CurrentUserId = actor;
            var engine = TestServiceFactory.TestWorkflow(record, clock: clock);
            await engine.RecordBatchResultsAsync(orderId, [new(locationId, [1m])], actor);
        }

        await using var verifyRecorded = fixture.CreateDbContext();
        var recorded = await verifyRecorded.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == locationId);
        Assert.Equal(ResultStatus.WithinLimits, recorded.Status);
        Assert.Equal(time.GetUtcNow().UtcDateTime, recorded.EnteredAt);
        Assert.Equal(actor, recorded.EnteredByUserId);
        var service = new EmStateService(verifyRecorded, Service(verifyRecorded, new DrawingStorage()),
            new UserSectionScopeService(verifyRecorded), clock, new OccurrenceStatusService(verifyRecorded, clock));
        var marker = Assert.Single((await service.GetAreaStateAsync(areaId, day, day, actor)).Markers);
        Assert.Equal(EmMarkerState.Within, marker.State);
        Assert.Equal(locationId, Assert.Single((await service.GetRoomPanelAsync(roomId, day, day, actor)).LatestResults).Id);
        var audit = await verifyRecorded.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(SampleLocation) && a.EntityId == locationId.ToString() && a.Action == "Update");
        Assert.Equal(actor, audit.UserId);
        Assert.NotEqual(audit.PreviousValue, audit.NewValue);
        using var previousDoc = System.Text.Json.JsonDocument.Parse(audit.PreviousValue!);
        using var newDoc = System.Text.Json.JsonDocument.Parse(audit.NewValue!);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, previousDoc.RootElement.GetProperty("Status").ValueKind);
        Assert.Equal((int)ResultStatus.WithinLimits, newDoc.RootElement.GetProperty("Status").GetInt32());
    }

    [PostgresFact]
    public async Task Targets_projection_is_section_scoped_and_returns_readable_names()
    {
        var (sectionA, actorA, outsiderB, roomA) = await ArrangeAsync();
        int roomB;
        int pointA;
        int pointB;
        int gradeId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var grade = new EmGrade { Name = $"Grade-{Guid.NewGuid():N}", Order = 1, IsActive = true };
            arrange.EmGrades.Add(grade);
            await arrange.SaveChangesAsync();
            gradeId = grade.Id;

            var aRoom = await arrange.Rooms.SingleAsync(r => r.Id == roomA);
            aRoom.GradeId = gradeId;

            var outsiderSections = await new UserSectionScopeService(arrange).GetMemberSectionIdsAsync(outsiderB);
            var sectionB = outsiderSections[0];
            var testCodeB = $"EMB-{Guid.NewGuid():N}";
            var deptB = new Department { Name = $"DeptB-{Guid.NewGuid():N}" };
            var bRoom = new Room { Name = $"RoomB-{Guid.NewGuid():N}", Department = deptB, GradeId = gradeId };
            arrange.TestDefinitions.Add(new TestDefinition { Code = testCodeB, DisplayName = "B test", SectionId = sectionB });
            arrange.RoomTestConfigurations.Add(new RoomTestConfiguration { Room = bRoom, TestCode = testCodeB, TestType = "PassiveAirSample" });

            var wpA = new WaterSamplingPoint { Code = $"WPA-{Guid.NewGuid():N}", Location = "Loop A" };
            var wpB = new WaterSamplingPoint { Code = $"WPB-{Guid.NewGuid():N}", Location = "Loop B" };
            arrange.WaterSamplingPoints.AddRange(wpA, wpB);
            arrange.WaterPointLabFrequencies.AddRange(
                new WaterPointLabFrequency { WaterSamplingPoint = wpA, SectionId = sectionA },
                new WaterPointLabFrequency { WaterSamplingPoint = wpB, SectionId = sectionB });
            await arrange.SaveChangesAsync();
            roomB = bRoom.Id;
            pointA = wpA.Id;
            pointB = wpB.Id;
        }

        await using var verify = fixture.CreateDbContext();
        var targetsA = await Service(verify, new DrawingStorage()).GetTargetsAsync(actorA);
        var projectedRoomA = Assert.Single(targetsA.Rooms, r => r.Id == roomA);
        Assert.Equal("Plan room", projectedRoomA.Name);
        Assert.Equal(gradeId, projectedRoomA.GradeId);
        Assert.NotNull(projectedRoomA.GradeName);
        Assert.Equal(new[] { sectionA }, projectedRoomA.SectionIds);
        Assert.DoesNotContain(targetsA.Rooms, r => r.Id == roomB);
        Assert.Contains(targetsA.WaterPoints, w => w.Id == pointA && w.Name.Contains("Loop A"));
        Assert.DoesNotContain(targetsA.WaterPoints, w => w.Id == pointB);
        Assert.Contains(targetsA.Sections, s => s.Id == sectionA);
        Assert.DoesNotContain(targetsA.Sections, s => s.Id != sectionA);
    }

    private async Task<(int Section, int Actor, int Outsider, int Room)> ArrangeAsync()
    {
        var scenarios = new ActionGuardScenarios(fixture);
        var section = await scenarios.SectionAsync();
        var actor = await scenarios.UserAsync(RoleType.SectionHead, [], section);
        var outsider = await scenarios.UserAsync(RoleType.SectionHead, [], await scenarios.SectionAsync());
        await using var arrange = fixture.CreateDbContext();
        var room = new Room { Name = "Plan room", Department = new Department { Name = $"EM {Guid.NewGuid():N}" } };
        var testCode = $"EM-{Guid.NewGuid():N}";
        arrange.TestDefinitions.Add(new TestDefinition { Code = testCode, DisplayName = "Floor-plan scope", SectionId = section.Id });
        arrange.RoomTestConfigurations.Add(new RoomTestConfiguration { Room = room, TestCode = testCode, TestType = "Active Air" });
        await arrange.SaveChangesAsync();
        return (section.Id, actor.Id, outsider.Id, room.Id);
    }

    private static EmAreaService Service(MicroLimsDbContext db, DrawingStorage storage) =>
        new(db, new UserSectionScopeService(db), storage, new EmDrawingImageReader(), TimeProvider.System, NullLogger<EmAreaService>.Instance);

    private sealed class DrawingStorage : IFileStorageService
    {
        public Dictionary<string, byte[]> Files { get; } = new();
        public Task<string> SaveAsync(string fileName, byte[] content)
        {
            Files.Add(fileName, content);
            return Task.FromResult(fileName);
        }

        public Task<byte[]> ReadAsync(string path) => Task.FromResult(Files[path]);
    }
}
