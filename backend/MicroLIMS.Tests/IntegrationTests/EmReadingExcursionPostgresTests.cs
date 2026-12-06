using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using Npgsql;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-EMA-004")]
public sealed class EmReadingExcursionPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Opens_with_latest_origin_and_system_audit_joins_and_replays_without_duplicate_links()
    {
        var (roomId, first, second, third, foreign, section) = await ArrangeAsync();
        var source = $"trend:{Guid.NewGuid():N}";
        var opened = await OpenAsync(roomId, [second.Id, first.Id], source);
        var joined = await OpenAsync(roomId, [third.Id, second.Id], source);
        Assert.Equal(opened.Id, joined.Id);
        Assert.NotEqual(opened.Version, joined.Version);
        Assert.Equal(joined, await OpenAsync(roomId, [third.Id, first.Id], source));
        var other = await OpenAsync(roomId, [first.Id, second.Id], source + ":other");
        Assert.NotEqual(opened.Id, other.Id);

        int newerLowIdReading;
        int newerLowIdSample;
        int olderHighIdReading;
        await using (var primaryArrange = fixture.CreateDbContext())
        {
            var scenarios = new ActionGuardScenarios(fixture);
            var analyst = await scenarios.UserAsync(RoleType.Analyst, [], section);
            var testCode = await primaryArrange.TestOrders.AsNoTracking().Where(o => o.Id == first.TestOrderId)
                .Select(o => o.TestCode).SingleAsync();
            var newerOrder = await scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: testCode);
            var olderOrder = await scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: testCode);
            var deptId = await primaryArrange.Rooms.AsNoTracking().Where(r => r.Id == roomId).Select(r => r.DepartmentId).SingleAsync();
            var samples = await primaryArrange.Samples.Where(s => s.Id == newerOrder.Sample.Id || s.Id == olderOrder.Sample.Id)
                .ToDictionaryAsync(s => s.Id);
            foreach (var sample in samples.Values)
            {
                sample.Category = SampleCategory.EnvironmentalMonitoring;
                sample.DepartmentId = deptId;
            }
            samples[newerOrder.Sample.Id].SampledAt = ActionGuardScenarios.Now.AddDays(5);
            samples[olderOrder.Sample.Id].SampledAt = ActionGuardScenarios.Now.AddDays(1);
            var configId = await primaryArrange.SampleLocations.AsNoTracking().Where(l => l.Id == first.Id)
                .Select(l => l.RoomTestConfigurationId).SingleAsync();
            var newerLoc = new SampleLocation
            {
                SampleId = newerOrder.Sample.Id, TestOrderId = newerOrder.Orders[0].Id, LocationType = LocationType.Room,
                RoomTestConfigurationId = configId, Status = ResultStatus.AlertLimitExceeded, EnteredAt = ActionGuardScenarios.Now
            };
            var olderLoc = new SampleLocation
            {
                SampleId = olderOrder.Sample.Id, TestOrderId = olderOrder.Orders[0].Id, LocationType = LocationType.Room,
                RoomTestConfigurationId = configId, Status = ResultStatus.AlertLimitExceeded, EnteredAt = ActionGuardScenarios.Now
            };
            primaryArrange.SampleLocations.Add(newerLoc);
            await primaryArrange.SaveChangesAsync();
            primaryArrange.SampleLocations.Add(olderLoc);
            await primaryArrange.SaveChangesAsync();
            Assert.True(newerLoc.Id < olderLoc.Id);
            newerLowIdReading = newerLoc.Id;
            newerLowIdSample = newerOrder.Sample.Id;
            olderHighIdReading = olderLoc.Id;
        }
        var primaryOpened = await OpenAsync(roomId, [olderHighIdReading, newerLowIdReading], source + ":primary-sort");

        var failure = await Assert.ThrowsAsync<BusinessRuleException>(() => OpenAsync(roomId, [foreign.Id], source));
        Assert.Equal(MessageCodes.EmExcursionReadingInvalid, failure.Code);

        await using var verify = fixture.CreateDbContext();
        var expectedTieSampleId = first.Id > second.Id ? first.SampleId : second.SampleId;
        var otherOrigin = await verify.OosInvestigations.AsNoTracking().Where(i => i.Id == other.Id)
            .Select(i => i.SampleId).SingleAsync();
        Assert.Equal(expectedTieSampleId, otherOrigin);
        var primaryOrigin = await verify.OosInvestigations.AsNoTracking().Where(i => i.Id == primaryOpened.Id)
            .Select(i => i.SampleId).SingleAsync();
        Assert.Equal(newerLowIdSample, primaryOrigin);
        var review = await verify.OosInvestigations.AsNoTracking().Include(i => i.Results).SingleAsync(i => i.Id == opened.Id);
        Assert.Equal(expectedTieSampleId, review.SampleId);
        Assert.Equal(roomId, review.RoomId);
        Assert.Equal(source, review.SourceRef);
        Assert.Equal(OosInvestigationKind.Excursion, review.Kind);
        Assert.Equal(OosInvestigationStatus.PhaseOne, review.Status);
        Assert.Equal(joined.Version, review.Version);
        Assert.Null(review.OpenedByUserId);
        Assert.Equal(new[] { first.Id, second.Id, third.Id }.Order(),
            review.Results.Select(r => r.SampleLocationId.GetValueOrDefault()).Order());
        Assert.All(review.Results, r =>
        {
            Assert.False(r.IsInvalidated);
            Assert.Equal(OosOutcomeClass.AlertLimitExceeded, r.OutcomeAtOpening);
            Assert.Equal(ResultStatus.AlertLimitExceeded, r.ReadingStatusAtOpening);
            Assert.True(r.AddedAtUtc >= review.OpenedAtUtc);
        });

        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(OosInvestigation) && a.EntityId == opened.Id.ToString() && a.Action == "Create");
        Assert.Null(audit.UserId);
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal(nameof(OosInvestigationService.OpenExcursionForReadingsAsync), audit.SystemProcessName);
        Assert.Equal("Create", audit.Action);
        Assert.Null(audit.PreviousValue);
        Assert.Contains(source, audit.NewValue);
        foreach (var link in review.Results)
        {
            var linkAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(OosInvestigationResult) && a.EntityId == link.Id.ToString());
            Assert.Equal(ActorType.System, linkAudit.ActorType);
            Assert.Null(linkAudit.UserId);
            Assert.Null(linkAudit.PreviousValue);
            Assert.Contains(nameof(OosInvestigationResult.SampleLocationId), linkAudit.NewValue);
        }
    }

    [PostgresFact]
    public async Task Concurrent_calls_open_one_review_and_link_both_readings()
    {
        await PostgresCases.RunAsync(new[] { false, true }, async reverse =>
        {
            var (roomId, first, second, _, _, _) = await ArrangeAsync();
            var (lead, follow) = reverse ? (second, first) : (first, second);
            var source = $"trend:{Guid.NewGuid():N}";
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            var ct = timeout.Token;
            await using var leader = fixture.CreateDbContext();
            await using var follower = fixture.CreateDbContext();
            await using var tx = await leader.Database.BeginTransactionAsync(ct);
            var opening = await TestServiceFactory.OosInvestigation(leader)
                .OpenExcursionForReadingsAsync(roomId, [lead.Id], source, null, ct);
            await follower.Database.OpenConnectionAsync(ct);
            var joining = TestServiceFactory.OosInvestigation(follower)
                .OpenExcursionForReadingsAsync(roomId, [follow.Id], source, null, ct);
            await WaitForLockAsync(follower, "pg_advisory_xact_lock", ct);
            await tx.CommitAsync(ct);
            var joined = await joining;
            Assert.Equal(opening.Id, joined.Id);
            Assert.NotEqual(opening.Version, joined.Version);

            await using var verify = fixture.CreateDbContext();
            var row = await verify.OosInvestigations.AsNoTracking().Include(i => i.Results)
                .SingleAsync(i => i.RoomId == roomId && i.SourceRef == source);
            Assert.Equal(opening.Id, row.Id);
            Assert.Equal(lead.SampleId, row.SampleId);
            Assert.Equal(joined.Version, row.Version);
            Assert.Null(row.OpenedByUserId);
            Assert.Equal(OosInvestigationStatus.PhaseOne, row.Status);
            Assert.Equal(new[] { first.Id, second.Id }.Order(), row.Results.Select(x => x.SampleLocationId.GetValueOrDefault()).Order());
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(OosInvestigation) && a.EntityId == row.Id.ToString() && a.Action == "Create");
            Assert.Equal(ActorType.System, audit.ActorType);
            Assert.Null(audit.UserId);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(source, audit.NewValue);
        });
    }

    [PostgresFact]
    public async Task Prepared_reading_is_refused_and_unresolved_recorded_verdicts_are_preserved_on_one_order()
    {
        var (roomId, first, _, _, _, section) = await ArrangeAsync();
        int unresolved;
        int unset;
        int prepared;
        int unrecordedWithStatus;
        await using (var arrange = fixture.CreateDbContext())
        {
            var testCode = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == first.TestOrderId)
                .Select(o => o.TestCode).SingleAsync();
            SampleLocation Reading(string testType, ResultStatus? status, DateTime? entered) => new()
            {
                SampleId = first.SampleId, TestOrderId = first.TestOrderId,
                RoomTestConfiguration = new() { RoomId = roomId, TestCode = testCode, TestType = testType },
                LocationType = LocationType.Room, Status = status, EnteredAt = entered
            };
            var review = Reading("Active Air", ResultStatus.RequiresReview, ActionGuardScenarios.Now);
            var nullVerdict = Reading("Passive Air", null, ActionGuardScenarios.Now);
            var empty = Reading("Personnel", null, null);
            var statusOnly = Reading("Contact Plate", ResultStatus.AlertLimitExceeded, null);
            arrange.SampleLocations.AddRange(review, nullVerdict, empty, statusOnly);
            await arrange.SaveChangesAsync();
            (unresolved, unset, prepared, unrecordedWithStatus) = (review.Id, nullVerdict.Id, empty.Id, statusOnly.Id);
        }

        var source = $"trend:{Guid.NewGuid():N}";
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => OpenAsync(roomId, [unresolved, prepared], source));
        Assert.Equal(MessageCodes.EmExcursionReadingUnrecorded, refused.Code);
        var refusedStatusOnly = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            OpenAsync(roomId, [unresolved, unrecordedWithStatus], source));
        Assert.Equal(MessageCodes.EmExcursionReadingUnrecorded, refusedStatusOnly.Code);
        await using (var verifyRefusal = fixture.CreateDbContext())
            Assert.False(await verifyRefusal.OosInvestigations.AsNoTracking().AnyAsync(i => i.SourceRef == source));

        var opened = await OpenAsync(roomId, [unresolved, unset], source);
        var reader = await new ActionGuardScenarios(fixture).UserAsync(RoleType.SectionHead,
            [PermissionConstants.OosView, PermissionConstants.OosManage], section);
        await using var read = fixture.CreateDbContext();
        var detail = await TestServiceFactory.OosInvestigation(read, actor: reader.Id).GetByIdAsync(opened.Id);
        Assert.Null(detail.OpenedByUserId);
        Assert.Equal(new[] { unresolved, unset }.Order(), detail.Results.Select(r => r.SampleLocationId.GetValueOrDefault()).Order());
        Assert.All(detail.Results, result =>
        {
            Assert.Equal(first.TestOrderId, result.TestOrderId);
            Assert.Equal(OosOutcomeClass.Unresolved, result.OutcomeAtOpening);
            Assert.Equal(result.SampleLocationId == unresolved ? ResultStatus.RequiresReview : (ResultStatus?)null,
                result.ReadingStatusAtOpening);
        });
        var resultIds = detail.Results.Select(r => r.Id.ToString()).ToArray();
        Assert.Equal(2, await read.AuditLogs.AsNoTracking().CountAsync(a =>
            a.EntityName == nameof(OosInvestigationResult) && a.Action == "Create" && a.UserId == null &&
            a.ActorType == ActorType.System && a.NewValue != null &&
            resultIds.Contains(a.EntityId)));
    }

    [PostgresFact]
    public async Task Closure_and_join_are_serialized_in_both_lock_orders()
    {
        await PostgresCases.RunAsync(new[] { true, false }, async joinFirst =>
        {
            var (roomId, first, next, prior, _, section) = await ArrangeAsync();
            var head = await new ActionGuardScenarios(fixture).UserAsync(RoleType.SectionHead,
                [PermissionConstants.OosContribute, PermissionConstants.OosManage], section);
            int categoryId;
            string key;
            await using (var arrange = fixture.CreateDbContext())
            {
                var template = await new OosTemplateService(arrange, new UserSectionScopeService(arrange),
                    new PermissionService(arrange)).SaveAsync(section.Id, OosInvestigationKind.Excursion,
                    new SaveOosTemplateRequest(null, null, false, [new OosTemplateItem(null, 1, 1, "Check sampling", true)]),
                    expectedVersion: 0, head.Id);
                key = Assert.Single(template.Items).Key!;
                categoryId = await arrange.OosCauseCategories.AsNoTracking().Where(c => c.IsActive).Select(c => c.Id).FirstAsync();
            }
            var source = $"trend:{Guid.NewGuid():N}";
            var opening = await OpenAsync(roomId, [first.Id], source);
            await using (var answer = fixture.CreateDbContext())
            {
                answer.ExpectedVersion = opening.Version;
                await TestServiceFactory.OosInvestigation(answer).AnswerChecklistAsync(
                    opening.Id, 1, key, OosChecklistAnswer.Yes, "Checked", head.Id);
            }

            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            var ct = timeout.Token;
            await using var joinDb = fixture.CreateDbContext();
            await using var closeDb = fixture.CreateDbContext();
            await using var versionDb = fixture.CreateDbContext();
            var version = await versionDb.OosInvestigations.AsNoTracking().Where(i => i.Id == opening.Id)
                .Select(i => i.Version).SingleAsync(ct);
            Task CloseAsync() => TestServiceFactory.OosInvestigation(closeDb).CloseExcursionAsync(opening.Id,
                new(categoryId, "Observed drift", "Reviewed sampling", ActionGuardScenarios.Password), version, head.Id, null, ct);
            Task<OosManualOpeningDto> JoinAsync() => TestServiceFactory.OosInvestigation(joinDb)
                .OpenExcursionForReadingsAsync(roomId, [next.Id], source, null, ct);

            if (joinFirst)
            {
                await using var tx = await joinDb.Database.BeginTransactionAsync(ct);
                var joined = await JoinAsync();
                await closeDb.Database.OpenConnectionAsync(ct);
                var closing = CloseAsync();
                await WaitForLockAsync(closeDb, "FOR UPDATE", ct);
                await tx.CommitAsync(ct);
                var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => closing);
                Assert.Equal(MessageCodes.OosVersionConflict, refused.Code);
                Assert.Equal(opening.Id, joined.Id);
            }
            else
            {
                // Expand the reading set after the reviewer reads it. Hold the lock
                // from the refused close while a further join attempts to acquire it.
                await OpenAsync(roomId, [prior.Id], source);
                await using var tx = await closeDb.Database.BeginTransactionAsync(ct);
                var refused = await Assert.ThrowsAsync<BusinessRuleException>(CloseAsync);
                Assert.Equal(MessageCodes.OosVersionConflict, refused.Code);
                await joinDb.Database.OpenConnectionAsync(ct);
                var joining = JoinAsync();
                await WaitForLockAsync(joinDb, "FOR UPDATE", ct);
                await tx.CommitAsync(ct);
                Assert.Equal(opening.Id, (await joining).Id);
            }

            await using var verify = fixture.CreateDbContext();
            var original = await verify.OosInvestigations.AsNoTracking().Include(i => i.Results).SingleAsync(i => i.Id == opening.Id, ct);
            Assert.Equal(OosInvestigationStatus.PhaseOne, original.Status);
            Assert.Null(original.ConcludedAtUtc);
            Assert.Null(original.ConcludedByUserId);
            Assert.Null(original.ConclusionSignatureId);
            Assert.Equal(first.SampleId, original.SampleId);
            var expectedLinks = joinFirst ? new[] { first.Id, next.Id } : [first.Id, next.Id, prior.Id];
            Assert.Equal(expectedLinks.Order(), original.Results.Select(r => r.SampleLocationId.GetValueOrDefault()).Order());
            Assert.NotEqual(version, original.Version);
            var signatures = await verify.ElectronicSignatures.AsNoTracking().Where(s =>
                s.EntityType == nameof(OosInvestigation) && s.EntityId == opening.Id).ToListAsync(ct);
            Assert.Empty(signatures);
            var linkedIds = original.Results.Select(r => r.Id.ToString()).ToArray();
            var audits = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(OosInvestigationResult) &&
                linkedIds.Contains(a.EntityId)).ToListAsync(ct);
            Assert.Equal(linkedIds.Length, audits.Count);
            Assert.All(audits, audit =>
            {
                Assert.Equal("Create", audit.Action);
                Assert.Equal(ActorType.System, audit.ActorType);
                Assert.Null(audit.UserId);
                Assert.Null(audit.PreviousValue);
                Assert.Contains(nameof(OosInvestigationResult.SampleLocationId), audit.NewValue);
            });
        });
    }

    private async Task WaitForLockAsync(MicroLimsDbContext blocked, string command, CancellationToken ct)
    {
        var pid = ((NpgsqlConnection)blocked.Database.GetDbConnection()).ProcessID;
        await using var monitor = fixture.CreateDbContext();
        while (!await monitor.Database.SqlQuery<bool>($"""
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = {pid}
                AND cardinality(pg_blocking_pids(pid)) > 0 AND query LIKE {'%' + command + '%'}) AS "Value"
            """).SingleAsync(ct))
            await Task.Delay(20, ct);
    }

    private async Task<OosManualOpeningDto> OpenAsync(int roomId, int[] readings, string source)
    {
        await using var act = fixture.CreateDbContext();
        return await TestServiceFactory.OosInvestigation(act).OpenExcursionForReadingsAsync(roomId, readings, source, null);
    }

    private async Task<(int RoomId, SampleLocation First, SampleLocation Second, SampleLocation Third, SampleLocation Foreign, DocumentSection Section)> ArrangeAsync()
    {
        var scenarios = new ActionGuardScenarios(fixture);
        var section = await scenarios.SectionAsync();
        var analyst = await scenarios.UserAsync(RoleType.Analyst, [], section);
        var code = await scenarios.TestDefinitionAsync(section, WorkflowType.CountTest);
        var older = await scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: code);
        var latest = await scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: code);
        var later = await scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: code);
        await using var arrange = fixture.CreateDbContext();
        var dept = new Department { Name = $"Department {Guid.NewGuid():N}" };
        var room = new Room { Name = "Room A", Department = dept };
        var foreign = new Room { Name = "Room B", Department = dept };
        var config = new RoomTestConfiguration { Room = room, TestCode = older.Orders[0].TestCode, TestType = "Surface" };
        var foreignConfig = new RoomTestConfiguration { Room = foreign, TestCode = older.Orders[0].TestCode, TestType = "Surface" };

        var samples = await arrange.Samples.Where(s => s.Id == older.Sample.Id || s.Id == latest.Sample.Id || s.Id == later.Sample.Id)
            .ToDictionaryAsync(s => s.Id);
        foreach (var sample in samples.Values)
        {
            sample.Category = SampleCategory.EnvironmentalMonitoring;
            sample.Department = dept;
        }
        samples[older.Sample.Id].SampledAt = ActionGuardScenarios.Now;
        samples[latest.Sample.Id].SampledAt = ActionGuardScenarios.Now;
        samples[later.Sample.Id].SampledAt = ActionGuardScenarios.Now.AddDays(2);

        SampleLocation Reading(int sampleId, int orderId, RoomTestConfiguration location) => new()
        {
            SampleId = sampleId, TestOrderId = orderId, LocationType = LocationType.Room,
            RoomTestConfiguration = location, Status = ResultStatus.AlertLimitExceeded, EnteredAt = ActionGuardScenarios.Now
        };
        var first = Reading(older.Sample.Id, older.Orders[0].Id, config);
        var second = Reading(latest.Sample.Id, latest.Orders[0].Id, config);
        var third = Reading(later.Sample.Id, later.Orders[0].Id, config);
        var outsider = Reading(older.Sample.Id, older.Orders[0].Id, foreignConfig);
        arrange.SampleLocations.AddRange(first, second, third, outsider);
        await arrange.SaveChangesAsync();
        return (room.Id, first, second, third, outsider, section);
    }
}
