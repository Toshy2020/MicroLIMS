using System.Text.Json;
using System.Security.Cryptography;
using System.Net;
using System.Data.Common;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.API.Controllers;
using MicroLIMS.Domain.Entities.Identification;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.API.BackgroundServices;
using MicroLIMS.Application.Services.Oos;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Migrations;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class EmTrendPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Now = ActionGuardScenarios.Now;
    private static readonly DateOnly Today = DateOnly.FromDateTime(Now);

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    public async Task Seasons_are_audited_and_require_the_current_version()
    {
        var section = await new ActionGuardScenarios(fixture).SectionAsync();
        var actor = (await new ActionGuardScenarios(fixture).HeadAsync(section)).Id;
        var name = $"Season {Guid.NewGuid():N}";
        EmSeasonDto created;
        await using (var act = fixture.CreateDbContext())
        {
            created = await new EmSeasonService(act, new UserSectionScopeService(act)).SaveAsync(null, new(name, 11, 2, section.Id), actor);
        }
        var controller = new EmAnalyticsController(null!, null!, null!, null!, null!, null!, null!)
        {
            ControllerContext = new() { HttpContext = new DefaultHttpContext() }
        };
        var noUpdateVersion = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.UpdateSeason(created.Id, new(name, 11, 2, section.Id)));
        Assert.Equal(MessageCodes.EmTrendVersionRequired, noUpdateVersion.Code);
        var noDeleteVersion = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.DeleteSeason(created.Id));
        Assert.Equal(MessageCodes.EmTrendVersionRequired, noDeleteVersion.Code);
        EmSeasonDto updated;
        await using (var act = fixture.CreateDbContext())
        {
            var service = new EmSeasonService(act, new UserSectionScopeService(act));
            var invalid = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SaveAsync(null, new(name, 0, 2, section.Id), actor));
            Assert.Equal(MessageCodes.EmSeasonInvalid, invalid.Code);
            var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SaveAsync(null, new(name, 11, 2, section.Id), actor));
            Assert.Equal(MessageCodes.EmSeasonDuplicate, duplicate.Code);
            updated = await service.SaveAsync(created.Id, new(name, 11, 3, section.Id), actor, created.Version);
        }
        await using (var verify = fixture.CreateDbContext())
        {
            var season = await verify.EmSeasons.AsNoTracking().SingleAsync(s => s.Id == created.Id);
            Assert.Equal((name, 11, 3, updated.Version), (season.Name, season.StartMonth, season.EndMonth, season.Version));
            Assert.NotEqual(created.Version, updated.Version);
        }
        await using (var act = fixture.CreateDbContext())
        {
            var service = new EmSeasonService(act, new UserSectionScopeService(act));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => service.DeleteAsync(created.Id, actor, created.Version));
            await service.DeleteAsync(created.Id, actor, updated.Version);
        }
        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.EmSeasons.AsNoTracking().AnyAsync(s => s.Id == created.Id));
        var audits = await assertDb.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(EmSeason) &&
            a.EntityId == created.Id.ToString()).OrderBy(a => a.Id).ToArrayAsync();
        Assert.Equal(new[] { "Create", "Update", "Delete" }, audits.Select(a => a.Action));
        Assert.All(audits, a => Assert.Equal(actor, a.UserId));
        using var original = JsonDocument.Parse(audits[0].NewValue!);
        using var previous = JsonDocument.Parse(audits[1].PreviousValue!);
        using var current = JsonDocument.Parse(audits[1].NewValue!);
        Assert.Equal(11, original.RootElement.GetProperty(nameof(EmSeason.StartMonth)).GetInt32());
        Assert.Equal(2, previous.RootElement.GetProperty(nameof(EmSeason.EndMonth)).GetInt32());
        Assert.Equal(11, previous.RootElement.GetProperty(nameof(EmSeason.StartMonth)).GetInt32());
        Assert.Equal(11, current.RootElement.GetProperty(nameof(EmSeason.StartMonth)).GetInt32());
        Assert.Equal(3, current.RootElement.GetProperty(nameof(EmSeason.EndMonth)).GetInt32());
        Assert.Contains(name, audits[2].PreviousValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    public async Task Trends_group_recorded_readings_by_lab_period_and_scope()
    {
        var data = await ArrangeAsync();
        var name = Guid.NewGuid().ToString("N");
        EmSeasonDto season;
        await using (var arrange = fixture.CreateDbContext())
        {
            season = await new EmSeasonService(arrange, new UserSectionScopeService(arrange)).SaveAsync(null, new(name, 11, 2, data.Section), data.Actor);
            var location = await arrange.SampleLocations.SingleAsync(l => l.Id == data.Second);
            var sample = await arrange.Samples.SingleAsync(s => s.Id == location.SampleId);
            // The UTC instant remains in December while the lab has entered January.
            sample.SampledAt = new DateTime(2026, 12, 31, 22, 30, 0, DateTimeKind.Utc);
            await arrange.SaveChangesAsync();
        }
        var clock = new FixedClock(TimeZoneInfo.CreateCustomTimeZone("TestPlusTwo", TimeSpan.FromHours(2), "Test", "Test"));
        await using (var act = fixture.CreateDbContext())
        {
            var scope = new UserSectionScopeService(act);
            var state = new EmStateService(act, null!, scope, clock, new OccurrenceStatusService(act, clock));
            var service = new EmTrendService(act, scope, clock, state, new EmSeasonService(act, new UserSectionScopeService(act)));
            var jan = new DateOnly(2027, 1, 1);
            var november = new DateOnly(2026, 11, 1);
            var months = await service.GetTrendAsync(new(EmTrendGroup.Room, EmTrendPeriod.Month, november, jan), data.Actor);
            Assert.Equal(new[] { 1, 0, 1 }, months.Select(r => r.SampleCount));
            Assert.Null(months[1].RecoveryRatePercent);
            Assert.Equal(100m, months[2].RecoveryRatePercent);
            var quarters = await service.GetTrendAsync(new(EmTrendGroup.Grade, EmTrendPeriod.Quarter, november, jan), data.Actor);
            Assert.All(quarters, r => Assert.Equal(data.Grade.ToString(), r.GroupKey));
            Assert.Equal(new[] { new DateOnly(2026, 10, 1), jan }, quarters.Select(r => r.PeriodStart));
            var wrapped = await service.GetTrendAsync(new(EmTrendGroup.TestType, EmTrendPeriod.Season, november, jan), data.Actor);
            var bucket = Assert.Single(wrapped, r => r.SeasonId == season.Id);
            Assert.Equal((november, 2, 2, 1, 2), (bucket.PeriodStart, bucket.SampleCount, bucket.AlertCount, bucket.ActionCount, bucket.GrowthCount));
            var flora = new EmFloraService(act, scope, state);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => flora.GetFloraAsync(data.Room, null, november, jan, data.Outsider));
            Assert.Empty(await service.GetTrendAsync(new(EmTrendGroup.Room, EmTrendPeriod.Month, november, jan), data.Outsider));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    public async Task Flora_uses_final_live_identities_and_exports_are_audited()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        var genus = Guid.NewGuid().ToString("N");
        var species = genus + " test";
        var seeded = new List<int>();
        await using (var arrange = fixture.CreateDbContext())
        {
            var order = await arrange.SampleLocations.AsNoTracking().Where(l => l.Id == data.First)
                .Select(l => l.TestOrderId).SingleAsync();
            var organism = new Organism { ScientificName = species, Genus = genus };
            arrange.Organisms.Add(organism);
            await arrange.SaveChangesAsync();
            for (var i = 0; i < 5; i++)
            {
                var isolate = new Isolate
                {
                    Number = $"ISO-test-{Guid.NewGuid():N}", TestOrderId = order, SampleLocationId = data.First,
                    ColonyDescription = "Test morphology", PickedByUserId = data.Actor, PickedAtUtc = Now
                };
                arrange.Set<Isolate>().Add(isolate);
                await arrange.SaveChangesAsync();
                if (i == 4) continue;
                var attempt = new IdentificationAttempt
                {
                    IsolateId = isolate.Id, RecordedByUserId = data.Actor, RecordedAtUtc = Now,
                    Method = IdentificationMethod.SimpleTests, Status = IdentificationStatus.Accepted,
                    OrganismId = i == 0 || i == 3 ? organism.Id : null,
                    GenusOnly = i == 1 ? genus : null
                };
                if (i == 2) attempt.SimpleTests.Add(new SimpleTestResult { TestType = PhenotypicTestType.Gram, Result = "Positive" });
                arrange.Set<IdentificationAttempt>().Add(attempt);
                await arrange.SaveChangesAsync();
                isolate.FinalAttemptId = attempt.Id;
                if (i == 3)
                {
                    isolate.VoidedAtUtc = Now;
                    isolate.VoidedByUserId = data.Actor;
                    isolate.VoidReason = "Excluded specimen";
                }
                else seeded.Add(isolate.Id);
                await arrange.SaveChangesAsync();
            }
        }
        await using (var act = fixture.CreateDbContext(clock))
        {
            var scope = new UserSectionScopeService(act);
            var state = new EmStateService(act, null!, scope, clock, new OccurrenceStatusService(act, clock));
            var season = new EmSeasonService(act, new UserSectionScopeService(act));
            var flora = new EmFloraService(act, scope, state);
            var report = await flora.GetFloraAsync(data.Room, data.Grade, Today, Today, data.Actor);
            Assert.Contains("Only identified plates", report.Note);
            Assert.Equal(new[] { ("Genus", genus), ("Gram", "Positive"), ("Organism", species) },
                report.Groups.Select(g => (g.Level, g.Name)));
            Assert.All(report.Groups, group =>
            {
                Assert.Equal(1, group.Count);
                Assert.Equal(data.FirstSample, Assert.Single(group.Links).SampleId);
            });
            Assert.Equal(seeded.Order(), report.Groups.SelectMany(g => g.Links).Select(l => l.IsolateId).Order());
            var controller = new EmAnalyticsController(new(act, clock), null!, state, season, new(act, scope, clock),
                new(act, scope, clock, state, season), flora)
            {
                ControllerContext = new() { HttpContext = new DefaultHttpContext() }
            };
            controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, data.Actor.ToString())], "Test"));
            var audit = new DataExportAuditService(act, clock);
            var csv = Assert.IsType<FileContentResult>(await controller.ExportFlora(data.Room, null, Today, Today, audit, clock));
            Assert.Contains("Only identified plates", System.Text.Encoding.UTF8.GetString(csv.FileContents));
            Assert.IsType<FileContentResult>(await controller.ExportTrends(new(EmTrendGroup.Room, EmTrendPeriod.Month, Today, Today), audit, clock));
        }
        await using var verify = fixture.CreateDbContext();
        var logs = await verify.DataExportLogs.AsNoTracking().Where(l => l.UserId == data.Actor)
            .OrderBy(l => l.Id).ToArrayAsync();
        Assert.Equal(new[] { "EmFloraCsv", "EmTrendsCsv" }, logs.Select(l => l.ExportType));
        Assert.Equal(new[] { 3, 1 }, logs.Select(l => l.RowCount));
        Assert.All(logs, log => Assert.Equal(Now, log.ExportedAt));
        using var floraFilter = JsonDocument.Parse(logs[0].FilterJson);
        Assert.Equal(data.Room, floraFilter.RootElement.GetProperty("roomId").GetInt32());
        Assert.Equal(JsonValueKind.Null, floraFilter.RootElement.GetProperty("gradeId").ValueKind);
        Assert.Equal(Today.ToString("yyyy-MM-dd"), floraFilter.RootElement.GetProperty("from").GetString());
        Assert.Equal(Today.ToString("yyyy-MM-dd"), floraFilter.RootElement.GetProperty("to").GetString());
        Assert.Equal(new EmTrendQuery(EmTrendGroup.Room, EmTrendPeriod.Month, Today, Today),
            JsonSerializer.Deserialize<EmTrendQuery>(logs[1].FilterJson));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    [Trait("Requirement", "FS-EMA-007")]
    public async Task Earlier_results_judged_by_version_at_sampled_date_and_one_firing_per_pattern()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock(TimeZoneInfo.CreateCustomTimeZone("Version boundary", TimeSpan.FromHours(2), "Test", "Test"));
        EmRuleDto created;
        int v1;
        int v2;
        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            created = await rules.CreateAsync(new(EmTrendRuleType.CountInWindow, data.Grade, data.Room, null, data.Section,
                true, new(Today, JsonSerializer.SerializeToElement(new { x = 1, windowDays = 1 }))), data.Actor);
        }
        EmRuleDto updated;
        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            v1 = Assert.Single(await rules.VersionsAsync(created.Id, data.Actor, 1, 100)).Id;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => rules.EditAsync(created.Id, new(false, null), data.Outsider, created.Version));
            Assert.Empty(await rules.ListAsync(data.Outsider, 1, 100));
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() => rules.VersionsAsync(created.Id, data.Outsider, 1, 100));
            foreach (var field in new[] { "type", "gradeId", "roomId", "testType", "sectionId" })
                Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<EmRuleEdit>($"{{\"{field}\":1}}",
                    new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            var nonForward = await Assert.ThrowsAsync<BusinessRuleException>(() => rules.EditAsync(created.Id,
                new(null, new(Today, JsonSerializer.SerializeToElement(new { x = 1, windowDays = 1 }))), data.Actor, created.Version));
            Assert.Equal(MessageCodes.EmRuleEffectiveDateInvalid, nonForward.Code);
            updated = await rules.EditAsync(created.Id,
                new(null, new(Today.AddDays(1), JsonSerializer.SerializeToElement(new { x = 1, windowDays = 1 }))),
                data.Actor, created.Version);
            v2 = (await rules.VersionsAsync(created.Id, data.Actor, 1, 100))[0].Id;
        }
        await using (var arrange = fixture.CreateDbContext())
        {
            var sample = await arrange.Samples.SingleAsync(s => s.Id == data.SecondSample);
            sample.SampledAt = Today.ToDateTime(new TimeOnly(22, 30), DateTimeKind.Utc);
            await arrange.SaveChangesAsync();
        }

        await using var notifications = NotificationServices(clock);
        clock.Now = Now.AddDays(2);
        await using (var act = fixture.CreateDbContext(clock))
        {
            var firing = Firing(act, clock, notifications);
            var evaluator = new EmTrendEvaluationService(act, clock, firing);
            Assert.Equal(1, await evaluator.EvaluateAsync(data.FirstSample));
            Assert.Equal(1, await evaluator.EvaluateAsync(data.SecondSample));
            await evaluator.EvaluateAsync(null);
        }
        await using (var verify = fixture.CreateDbContext())
        {
            var persisted = await verify.EmTrendRules.AsNoTracking().SingleAsync(r => r.Id == created.Id);
            Assert.Equal(updated.Version, persisted.Version);
            Assert.Equal(2, persisted.LatestVersionNo);
            var firing = await verify.EmTrendFirings.AsNoTracking().SingleAsync(f => f.RuleVersionId == v1);
            var flag = await verify.SampleLocationTrendFlags.AsNoTracking().SingleAsync(f => f.FiringId == firing.Id);
            Assert.Equal(data.First, flag.SampleLocationId);
            Assert.Equal(data.Second, await verify.SampleLocationTrendFlags.AsNoTracking()
                .Where(f => f.Firing.RuleVersionId == v2).Select(f => f.SampleLocationId).SingleAsync());
            var noteUsers = await verify.NotificationLogs.AsNoTracking().Where(n => n.Type == "EmAdverseTrend" && n.TargetId == firing.ExcursionReviewId)
                .Select(n => n.UserId).ToListAsync();
            Assert.Equal(new[] { data.Actor, data.Qa }.Order(), noteUsers.Order());
            var versionAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(EmTrendRuleVersion) && a.EntityId == v1.ToString());
            Assert.Equal("Create", versionAudit.Action);
            Assert.Equal(data.Actor, versionAudit.UserId);
            Assert.Null(versionAudit.PreviousValue);
            Assert.Contains(nameof(EmTrendRuleVersion.EffectiveFrom), versionAudit.NewValue);
            var flagAudit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(SampleLocationTrendFlag) && a.EntityId == flag.Id.ToString());
            Assert.Equal(ActorType.System, flagAudit.ActorType);
            Assert.Equal(EmTrendFiringService.ProcessName, flagAudit.SystemProcessName);
            Assert.Equal("Create", flagAudit.Action);
            Assert.Null(flagAudit.PreviousValue);
            Assert.Contains(nameof(SampleLocationTrendFlag.SampleLocationId), flagAudit.NewValue);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            var controller = new EmAnalyticsController(null!, null!, null!, null!, rules, null!, null!)
            {
                ControllerContext = new() { HttpContext = new DefaultHttpContext() }
            };
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, data.Actor.ToString())], "Test"));
            var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => controller.DeleteRule(created.Id));
            Assert.Equal(MessageCodes.EmTrendVersionRequired, missing.Code);
            controller.Request.Headers.IfMatch = $"\"{created.Version}\"";
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => controller.DeleteRule(created.Id));
            controller.Request.Headers.IfMatch = $"\"{updated.Version}\"";
            Assert.IsType<NoContentResult>(await controller.DeleteRule(created.Id));
        }
        int freshReading;
        await using (var arrange = fixture.CreateDbContext())
        {
            var reading = await arrange.SampleLocations.AsNoTracking().Include(l => l.RoomTestConfiguration)
                .SingleAsync(l => l.Id == data.Second);
            var newReading = new SampleLocation
            {
                SampleId = reading.SampleId, TestOrderId = reading.TestOrderId,
                RoomTestConfiguration = new RoomTestConfiguration
                {
                    RoomId = data.Room, TestCode = reading.RoomTestConfiguration!.TestCode, TestType = RoomTestTypes.ActiveAirSample
                },
                LocationType = LocationType.Room,
                Status = ResultStatus.AlertLimitExceeded, EnteredAt = Now, CalculatedResult = 1
            };
            arrange.SampleLocations.Add(newReading);
            await arrange.SaveChangesAsync();
            freshReading = newReading.Id;
        }
        await using (var act = fixture.CreateDbContext())
        {
            var evaluator = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
            await evaluator.EvaluateAsync(null);
        }
        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.EmTrendRules.AsNoTracking().Where(r => r.Id == created.Id).Select(r => r.IsActive).SingleAsync());
        Assert.Equal(2, await assertDb.EmTrendRuleVersions.AsNoTracking().CountAsync(v => v.RuleId == created.Id));
        Assert.Equal(2, await assertDb.EmTrendFirings.AsNoTracking().CountAsync(f => f.RuleVersionId == v1 || f.RuleVersionId == v2));
        Assert.False(await assertDb.SampleLocationTrendFlags.AsNoTracking().AnyAsync(f => f.SampleLocationId == freshReading));
        var retirementAudit = await assertDb.AuditLogs.AsNoTracking().Where(a =>
            a.EntityName == nameof(EmTrendRule) && a.EntityId == created.Id.ToString() && a.Action == "Update")
            .OrderByDescending(a => a.Id).FirstAsync();
        Assert.Equal(data.Actor, retirementAudit.UserId);
        using var previous = JsonDocument.Parse(retirementAudit.PreviousValue!);
        using var current = JsonDocument.Parse(retirementAudit.NewValue!);
        Assert.True(previous.RootElement.GetProperty(nameof(EmTrendRule.IsActive)).GetBoolean());
        Assert.False(current.RootElement.GetProperty(nameof(EmTrendRule.IsActive)).GetBoolean());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-007")]
    public async Task Corrected_reading_keeps_firing_history()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        await using var notifications = NotificationServices(clock);
        int version;
        await using (var arrange = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(arrange, new UserSectionScopeService(arrange), clock);
            var rule = await rules.CreateAsync(new(EmTrendRuleType.CountInWindow, data.Grade, data.Room, null, data.Section,
                true, new(Today, JsonSerializer.SerializeToElement(new { x = 1, windowDays = 1 }))), data.Actor);
            version = Assert.Single(await rules.VersionsAsync(rule.Id, data.Actor, 1, 100)).Id;
        }
        int areaId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var area = new EmArea { Name = Guid.NewGuid().ToString(), SectionId = data.Section };
            arrange.EmAreas.Add(area);
            await arrange.SaveChangesAsync();
            arrange.EmMarkers.Add(new EmMarker { AreaId = area.Id, RoomId = data.Room, X = 0.5m, Y = 0.5m });
            await arrange.SaveChangesAsync();
            areaId = area.Id;
        }
        var testType = RoomTestTypes.PassiveAirSample;
        await using (var act = fixture.CreateDbContext())
        {
            await Assert.ThrowsAsync<InjectedFiringFailure>(() => UnitOfWork.RunAsync(act, async () =>
            {
                Assert.True(await Firing(act, clock, notifications).FireAsync(version, data.Room, testType, new([data.First], "Trend")));
                throw new InjectedFiringFailure();
            }));
            await UnitOfWork.RunAsync(act, async () =>
            {
                var grade = await act.EmGrades.SingleAsync(g => g.Id == data.Grade);
                grade.Name += " verified";
                await act.SaveChangesAsync();
            });
        }
        await using (var verify = fixture.CreateDbContext())
        {
            Assert.False(await verify.EmTrendFirings.AsNoTracking().AnyAsync(f => f.RuleVersionId == version));
            Assert.False(await verify.SampleLocationTrendFlags.AsNoTracking().AnyAsync(f => f.SampleLocationId == data.First));
            Assert.False(await verify.EmTrendNotificationDeliveries.AsNoTracking().AnyAsync(d => d.SectionId == data.Section));
            Assert.False(await verify.OosInvestigations.AsNoTracking().AnyAsync(i => i.SourceRef == $"trend:{version}:{data.Room}"));
            Assert.False(await verify.NotificationLogs.AsNoTracking().AnyAsync(n => n.Type == "EmAdverseTrend" && n.SectionId == data.Section));
        }
        await using (var act = fixture.CreateDbContext())
        {
            var firing = Firing(act, clock, notifications);
            Assert.True(await firing.FireAsync(version, data.Room, testType, new([data.First], "Trend")));
            Assert.False(await firing.FireAsync(version, data.Room, testType, new([data.First], "Trend")));
            Assert.True(await firing.FireAsync(version, data.Room, testType, new([data.Second], "Trend")));
        }
        await using (var act = fixture.CreateDbContext())
        {
            var reading = await act.SampleLocations.SingleAsync(l => l.Id == data.First);
            reading.Status = ResultStatus.WithinLimits;
            await act.SaveChangesAsync();
        }

        await using var assertDb = fixture.CreateDbContext();
        var findings = await assertDb.EmTrendFirings.AsNoTracking().Where(f => f.RuleVersionId == version).ToArrayAsync();
        Assert.Equal(2, findings.Length);
        var roomReview = await assertDb.OosInvestigations.AsNoTracking().Include(i => i.Results)
            .SingleAsync(i => i.SourceRef == $"trend:{version}:{data.Room}");
        Assert.All(findings, f => Assert.Equal(roomReview.Id, f.ExcursionReviewId));
        Assert.Equal(new[] { data.First, data.Second }.Order(), roomReview.Results.Select(r => r.SampleLocationId.GetValueOrDefault()).Order());
        Assert.Contains(await new IdentificationRequirementService(assertDb).GetOpenAsync(data.FirstSample),
            i => i.SourceRef == data.First && i.RequiredCount == 1);
        Assert.Equal(2, await assertDb.SampleLocationTrendFlags.AsNoTracking().CountAsync(f => f.Firing.RuleVersionId == version));
        await using var stateDb = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(stateDb);
        var areaReader = new EmAreaService(stateDb, scope, null!, null!, clock, NullLogger<EmAreaService>.Instance);
        var state = new EmStateService(stateDb, areaReader, scope, clock, new OccurrenceStatusService(stateDb, clock));
        var marker = Assert.Single((await state.GetAreaStateAsync(areaId, Today, Today, data.Actor)).Markers);
        Assert.Equal(EmMarkerState.AdverseTrend, marker.State);
        Assert.Contains(marker.Counts, count => count.Status == ResultStatus.ActionLimitExceeded);

    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Append_only_triggers_refuse_update_delete_and_truncate()
    {
        // PostgreSQL requires referencing relations in the same TRUNCATE statement.
        // Listing them explicitly with the target first lets the error identify the target guard.
        var commands = new (string Table, string Event, string Sql)[]
        {
            ("EmTrendRuleVersions", "UPDATE", """UPDATE "EmTrendRuleVersions" SET "VersionNo" = "VersionNo" """),
            ("EmTrendRuleVersions", "DELETE", """DELETE FROM "EmTrendRuleVersions" """),
            ("EmTrendRuleVersions", "TRUNCATE", """TRUNCATE "EmTrendRuleVersions", "EmTrendFirings", "SampleLocationTrendFlags" """),
            ("EmTrendFirings", "UPDATE", """UPDATE "EmTrendFirings" SET "PatternKey" = "PatternKey" """),
            ("EmTrendFirings", "DELETE", """DELETE FROM "EmTrendFirings" """),
            ("EmTrendFirings", "TRUNCATE", """TRUNCATE "EmTrendFirings", "SampleLocationTrendFlags" """),
            ("SampleLocationTrendFlags", "UPDATE", """UPDATE "SampleLocationTrendFlags" SET "FlaggedAtUtc" = "FlaggedAtUtc" """),
            ("SampleLocationTrendFlags", "DELETE", """DELETE FROM "SampleLocationTrendFlags" """),
            ("SampleLocationTrendFlags", "TRUNCATE", """TRUNCATE "SampleLocationTrendFlags" """)
        };
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        int versionId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(arrange, new UserSectionScopeService(arrange), clock);
            var rule = await rules.CreateAsync(new(EmTrendRuleType.ConsecutiveAlert, data.Grade, data.Room, null, data.Section,
                true, new(Today, JsonSerializer.SerializeToElement(new { n = 1 }))), data.Actor);
            versionId = Assert.Single(await rules.VersionsAsync(rule.Id, data.Actor, 1, 100)).Id;
        }
        await using var notifications = NotificationServices(clock);
        await using (var arrange = fixture.CreateDbContext())
            Assert.True(await Firing(arrange, clock, notifications).FireAsync(versionId, data.Room,
                RoomTestTypes.PassiveAirSample, new([data.First], "Trigger coverage")));
        foreach (var (table, operation, sql) in commands)
        {
            await using var act = fixture.CreateDbContext();
            await using var tx = await act.Database.BeginTransactionAsync();
            var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(sql));
            Assert.Equal(PostgresErrorCodes.RaiseException, error.SqlState);
            Assert.Contains($"Table {table} is append-only", error.MessageText);
            Assert.Contains(operation, error.MessageText);
            await tx.RollbackAsync();
        }
        await using var verify = fixture.CreateDbContext();
        Assert.True(await verify.EmTrendRuleVersions.AsNoTracking().AnyAsync(v => v.Id == versionId));
        Assert.True(await verify.SampleLocationTrendFlags.AsNoTracking().AnyAsync(f => f.Firing.RuleVersionId == versionId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Down_refuses_populated_em_trend_data()
    {
        var data = await ArrangeAsync();
        EmSeasonDto row;
        await using (var arrange = fixture.CreateDbContext())
            row = await new EmSeasonService(arrange, new UserSectionScopeService(arrange)).SaveAsync(null, new(Guid.NewGuid().ToString(), 11, 2, data.Section), data.Actor);
        await using (var act = fixture.CreateDbContext())
        {
            var guard = Assert.IsType<SqlOperation>(new AddEmTrendRules().DownOperations[0]);
            var exception = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(guard.Sql));
            Assert.Contains("Cannot downgrade AddEmTrendRules", exception.MessageText);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.True(await verify.EmSeasons.AsNoTracking().AnyAsync(s => s.Id == row.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public Task Empty_downgrade_preserves_prior_append_only_protections() =>
        ScratchPostgresDatabase.RunAsync(async connection =>
        {
            const string previous = "20261205175545_AddEmGradesAndFloorPlans";
            const string current = "20261206191642_AddEmTrendRules";
            const string triggers = """
                SELECT pg_get_triggerdef(t.oid) AS "Value"
                FROM pg_trigger t
                JOIN pg_class c ON c.oid = t.tgrelid
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgenabled = 'O'
                ORDER BY 1
                """;
            string[] priorTriggers;
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                await arrange.GetService<IMigrator>().MigrateAsync(previous);
                priorTriggers = await arrange.Database.SqlQueryRaw<string>(triggers).ToArrayAsync();
                Assert.NotEmpty(priorTriggers);
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var migrator = act.GetService<IMigrator>();
                await migrator.MigrateAsync(current);
                await migrator.MigrateAsync(previous);
            }
            await using var verify = ScratchPostgresDatabase.NewContext(connection);
            Assert.DoesNotContain(current, await verify.Database.GetAppliedMigrationsAsync());
            Assert.Equal(priorTriggers, await verify.Database.SqlQueryRaw<string>(triggers).ToArrayAsync());
            var absent = await Assert.ThrowsAsync<PostgresException>(
                () => verify.Database.ExecuteSqlRawAsync("""SELECT * FROM "EmTrendNotificationDeliveries" """));
            Assert.Equal(PostgresErrorCodes.UndefinedTable, absent.SqlState);
            var guard = await Assert.ThrowsAsync<PostgresException>(
                () => verify.Database.ExecuteSqlRawAsync("""TRUNCATE TABLE "AuditLogs" CASCADE"""));
            Assert.Equal(PostgresErrorCodes.RaiseException, guard.SqlState);
            Assert.Contains("Table AuditLogs is append-only: TRUNCATE", guard.MessageText);
            var drawingGuard = await Assert.ThrowsAsync<PostgresException>(
                () => verify.Database.ExecuteSqlRawAsync("""TRUNCATE TABLE "EmAreaDrawings" """));
            Assert.Equal(PostgresErrorCodes.RaiseException, drawingGuard.SqlState);
            Assert.Contains("EmAreaDrawings", drawingGuard.MessageText);
        });

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Final_decision_queues_and_failed_evaluation_stops_after_five_attempts()
    {
        var data = await ArrangeAsync(underApproval: true);
        var clock = new FixedClock();
        await using var notifications = NotificationServices(clock);
        var notifier = new EmTrendNotifier(notifications.GetRequiredService<IServiceScopeFactory>());
        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            await rules.CreateAsync(new(EmTrendRuleType.ConsecutiveAlert, data.Grade, data.Room, null, data.Section,
                true, new(Today, JsonSerializer.SerializeToElement(new { n = 1 }))), data.Actor);
            var approval = Approval(act, clock);
            await Assert.ThrowsAsync<InjectedFiringFailure>(() => UnitOfWork.RunAsync(act, async () =>
            {
                await approval.DecideAsync(data.SecondSample, data.Actor, ActionGuardScenarios.Password,
                    ApprovalDecision.Approve, "Rollback EM approval", null);
                throw new InjectedFiringFailure();
            }));
            await approval.DecideAsync(data.FirstSample, data.Actor, ActionGuardScenarios.Password,
                ApprovalDecision.Approve, "EM approval", null);
        }
        var scenarios = new ActionGuardScenarios(fixture);
        var unrelatedSection = await scenarios.SectionAsync();
        var unrelatedHead = await scenarios.HeadAsync(unrelatedSection);
        await using (var arrange = fixture.CreateDbContext())
        {
            var approved = await arrange.Samples.AsNoTracking().SingleAsync(s => s.Id == data.FirstSample);
            await scenarios.AddSectionAsync(new(approved, []), unrelatedSection, ApprovalStatus.Pending, WorkflowStep.Waiting);
        }
        int requestId;
        await using (var verify = fixture.CreateDbContext())
        {
            var request = await verify.EmTrendEvaluationRequests.AsNoTracking().SingleAsync(r => r.SampleId == data.FirstSample);
            requestId = request.Id;
            var decision = await verify.ReviewWorkflowEvents.AsNoTracking().SingleAsync(e =>
                e.EntityType == "Sample" && e.EntityId == data.FirstSample && e.EventType == ReviewWorkflowEventType.ApprovalDecisionMade);
            Assert.Equal((ApprovalDecision.Approve, data.Actor, "EM approval"), (decision.Decision!.Value, decision.PerformedByUserId, decision.Comment));
            Assert.True(await verify.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(ReviewWorkflowEvent) && a.EntityId == decision.Id.ToString() &&
                a.Action == "Create" && a.UserId == data.Actor));
            Assert.False(await verify.ReviewWorkflowEvents.AsNoTracking().AnyAsync(e => e.EntityType == "Sample" && e.EntityId == data.SecondSample));
            Assert.False(await verify.EmTrendEvaluationRequests.AsNoTracking().AnyAsync(r => r.SampleId == data.SecondSample));
            Assert.Equal(SampleStatus.UnderApproval, await verify.Samples.AsNoTracking()
                .Where(s => s.Id == data.SecondSample).Select(s => s.Status).SingleAsync());
            Assert.Equal(Now, request.RequestedAtUtc);
            Assert.Equal(0, request.Attempts);
            Assert.Null(request.DoneAtUtc);
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(EmTrendEvaluationRequest) &&
                a.EntityId == requestId.ToString());
            Assert.Equal(data.Actor, audit.UserId);
            Assert.Equal("Create", audit.Action);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(nameof(EmTrendEvaluationRequest.SampleId), audit.NewValue);
        }
        for (var attempt = 1; attempt <= 6; attempt++)
        {
            await using var act = fixture.CreateDbContext(new RejectFiring());
            var evaluation = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
            var processor = new EmTrendRequestProcessor(act, clock, evaluation, notifier, NullLogger<EmTrendRequestProcessor>.Instance);
            Assert.False(await processor.ProcessAsync(requestId, default));
            await using var verify = fixture.CreateDbContext();
            Assert.Equal(Math.Min(attempt, 5), await verify.EmTrendEvaluationRequests.AsNoTracking()
                .Where(r => r.Id == requestId).Select(r => r.Attempts).SingleAsync());
            var notice = await verify.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "EmTrendEvaluationFailed" && n.SampleId == data.FirstSample).ToArrayAsync();
            Assert.DoesNotContain(notice, n => n.UserId == unrelatedHead.Id);
            if (attempt < 5) Assert.Empty(notice);
            else Assert.Equal(data.Actor, Assert.Single(notice).UserId);
        }
        await using var assertDb = fixture.CreateDbContext();
        Assert.Equal(SampleStatus.Approved, await assertDb.Samples.AsNoTracking().Where(s => s.Id == data.FirstSample)
            .Select(s => s.Status).SingleAsync());
        Assert.False(await assertDb.OosInvestigations.AsNoTracking().AnyAsync(i => i.RoomId == data.Room));
        var terminal = await assertDb.EmTrendEvaluationRequests.AsNoTracking().SingleAsync(r => r.Id == requestId);
        Assert.Equal(nameof(InjectedFiringFailure), terminal.LastError);
        Assert.Null(terminal.DoneAtUtc);
        Assert.Equal(5, await assertDb.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == nameof(EmTrendEvaluationRequest) &&
            a.EntityId == requestId.ToString() && a.SystemProcessName == EmTrendFiringService.ProcessName && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    [Trait("Requirement", "FS-EMA-007")]
    public async Task Closed_recovery_rate_keeps_rooms_and_sections_separate_and_flags_growth_only()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        var scenarios = new ActionGuardScenarios(fixture);
        var otherSection = await scenarios.SectionAsync();
        var outsider = await scenarios.AnalystAsync(otherSection);
        var otherCode = await scenarios.TestDefinitionAsync(otherSection, WorkflowType.CountTest);
        var foreign = await scenarios.UnderReviewAsync(otherSection, analystId: outsider.Id, testCode: otherCode);
        int version;
        clock.Now = new DateTime(Today.Year, Today.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        await using (var arrange = fixture.CreateDbContext())
        {
            var local = await arrange.SampleLocations.SingleAsync(l => l.Id == data.Second);
            local.CalculatedResult = 0;
            local.Status = ResultStatus.WithinLimits;
            var room = await arrange.Rooms.AsNoTracking().SingleAsync(r => r.Id == data.Room);
            var code = await arrange.TestOrders.AsNoTracking().Where(o => o.Id == local.TestOrderId).Select(o => o.TestCode).SingleAsync();
            var secondRoom = new Room { Name = Guid.NewGuid().ToString(), DepartmentId = room.DepartmentId, GradeId = data.Grade };
            var zeroConfig = new RoomTestConfiguration { Room = secondRoom, TestCode = code, TestType = RoomTestTypes.PassiveAirSample };
            var foreignConfig = new RoomTestConfiguration { Room = secondRoom, TestCode = otherCode, TestType = RoomTestTypes.ActiveAirSample };
            var foreignSample = await arrange.Samples.SingleAsync(s => s.Id == foreign.Sample.Id);
            foreignSample.Category = SampleCategory.EnvironmentalMonitoring;
            foreignSample.SampledAt = Now;
            foreignSample.Status = SampleStatus.Approved;
            arrange.SampleLocations.AddRange(
                new SampleLocation { SampleId = local.SampleId, TestOrderId = local.TestOrderId, LocationType = LocationType.Room,
                    RoomTestConfiguration = zeroConfig, Status = ResultStatus.WithinLimits, EnteredAt = Now, CalculatedResult = 0 },
                new SampleLocation { SampleId = foreignSample.Id, TestOrderId = foreign.Orders[0].Id, LocationType = LocationType.Room,
                    RoomTestConfiguration = foreignConfig, Status = ResultStatus.WithinLimits, EnteredAt = Now, CalculatedResult = 1 });
            await arrange.SaveChangesAsync();
        }
        var earlierGrowth = await SeedAdditionalReadingAsync(data, Now.AddDays(-1));
        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            var rule = await rules.CreateAsync(new(EmTrendRuleType.RecoveryRate, data.Grade, null, null, data.Section,
                true, new(new DateOnly(Today.Year, Today.Month, 1), JsonSerializer.SerializeToElement(new { maxPercent = 40, period = "Month" }))), data.Actor);
            version = Assert.Single(await rules.VersionsAsync(rule.Id, data.Actor, 1, 100)).Id;
        }
        clock.Now = Now;
        await using var notifications = NotificationServices(clock);
        await using (var act = fixture.CreateDbContext())
        {
            var evaluator = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
            await evaluator.EvaluateAsync(data.FirstSample);
            await evaluator.EvaluateAsync(null);
        }
        await using (var verify = fixture.CreateDbContext())
            Assert.False(await verify.EmTrendFirings.AsNoTracking().AnyAsync(f => f.RuleVersionId == version));
        clock.Now = Now.AddMonths(1);
        await using (var act = fixture.CreateDbContext(clock))
        {
            var evaluator = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
            await evaluator.EvaluateAsync(null);
        }
        await using var assertDb = fixture.CreateDbContext();
        var firing = await assertDb.EmTrendFirings.AsNoTracking().SingleAsync(f => f.RuleVersionId == version);
        Assert.Equal(data.Room, firing.RoomId);
        var expectedGrowth = new[] { data.First, earlierGrowth }.Order().ToArray();
        var encodedIds = expectedGrowth.SelectMany(id => BitConverter.GetBytes(IPAddress.HostToNetworkOrder(id))).ToArray();
        Assert.Equal(Convert.ToHexString(SHA256.HashData(encodedIds)), firing.PatternKey);
        Assert.Equal(clock.Now, firing.FiredAtUtc);
        Assert.Equal(expectedGrowth, await assertDb.SampleLocationTrendFlags.AsNoTracking().Where(f => f.FiringId == firing.Id)
            .OrderBy(f => f.SampleLocationId).Select(f => f.SampleLocationId).ToArrayAsync());
        Assert.Equal(expectedGrowth, await assertDb.OosInvestigationResults.AsNoTracking().Where(r => r.InvestigationId == firing.ExcursionReviewId)
            .OrderBy(r => r.SampleLocationId).Select(r => r.SampleLocationId!.Value).ToArrayAsync());
        await using (var correction = fixture.CreateDbContext())
        {
            var zero = await correction.SampleLocations.SingleAsync(l => l.Id == data.Second);
            zero.CalculatedResult = null;
            zero.CFUResult = 0;
            var sample = await correction.Samples.SingleAsync(s => s.Id == data.SecondSample);
            sample.SampledAt = Now.AddDays(1);
            await correction.SaveChangesAsync();
        }
        await using (var replay = fixture.CreateDbContext(clock))
        {
            var evaluator = new EmTrendEvaluationService(replay, clock, Firing(replay, clock, notifications));
            await evaluator.EvaluateAsync(null);
        }
        Assert.Equal(1, await assertDb.EmTrendFirings.AsNoTracking().CountAsync(f => f.RuleVersionId == version));
        var audit = await assertDb.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(EmTrendFiring) &&
            a.EntityId == firing.Id.ToString());
        Assert.Equal("Create", audit.Action);
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Null(audit.PreviousValue);
        Assert.Contains(nameof(EmTrendFiring.PatternKey), audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    public async Task Seasons_are_owned_by_the_readings_section()
    {
        var first = await ArrangeAsync();
        var second = await ArrangeAsync();
        var clock = new FixedClock();
        var name = Guid.NewGuid().ToString();
        var allSections = await new ActionGuardScenarios(fixture).OutsiderAsync(RoleType.Qa, []);
        await using (var arrange = fixture.CreateDbContext())
        {
            var config = await arrange.SampleLocations.Where(l => l.Id == second.First)
                .Select(l => l.RoomTestConfiguration!).SingleAsync();
            config.RoomId = first.Room;
            await arrange.SaveChangesAsync();
        }

        EmSeasonDto left;
        EmSeasonDto right;
        await using (var act = fixture.CreateDbContext())
        {
            var scope = new UserSectionScopeService(act);
            var seasons = new EmSeasonService(act, scope);
            left = await seasons.SaveAsync(null, new(name, 11, 11, first.Section), first.Actor);
            right = await seasons.SaveAsync(null, new(name, 10, 11, second.Section), second.Actor);
        }
        await using (var act = fixture.CreateDbContext())
        {
            var scope = new UserSectionScopeService(act);
            var seasons = new EmSeasonService(act, scope);
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
                seasons.SaveAsync(right.Id, new(name, 11, 11, second.Section), first.Actor, right.Version));
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() => seasons.DeleteAsync(left.Id, second.Actor, left.Version));
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
                seasons.SaveAsync(null, new(name + " foreign", 11, 11, second.Section), first.Actor));
        }
        await using var verify = fixture.CreateDbContext();
        var readable = new UserSectionScopeService(verify);
        var list = new EmSeasonService(verify, readable);
        Assert.Equal(left, Assert.Single(await list.ListAsync(first.Actor, 1, 100)));
        Assert.Equal(right, Assert.Single(await list.ListAsync(second.Actor, 1, 100)));
        var state = new EmStateService(verify, null!, readable, clock, new OccurrenceStatusService(verify, clock));
        var trends = new EmTrendService(verify, readable, clock, state, list);
        var query = new EmTrendQuery(EmTrendGroup.Room, EmTrendPeriod.Season, Today, Today);
        foreach (var (owner, season) in new[] { (first.Actor, left), (second.Actor, right) })
        {
            var bucket = Assert.Single(await trends.GetTrendAsync(query, owner));
            Assert.Equal((season.Id, 2), (bucket.SeasonId!.Value, bucket.SampleCount));
        }
        var sharedRoom = (await trends.GetTrendAsync(query, allSections.Id)).Where(b => b.GroupKey == first.Room.ToString()).ToArray();
        Assert.Equal(new[] { (left.Id, 2), (right.Id, 2) }.OrderBy(b => b.Id),
            sharedRoom.Select(b => (Id: b.SeasonId!.Value, b.SampleCount)).OrderBy(b => b.Id));
        var audits = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(EmSeason) &&
            (a.EntityId == left.Id.ToString() || a.EntityId == right.Id.ToString())).ToListAsync();
        Assert.Equal(2, audits.Count);
        Assert.All(audits, a => Assert.Equal("Create", a.Action));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Earlier_approval_completes_a_pattern_with_a_later_approved_reading()
    {
        var data = await ArrangeAsync(underApproval: true);
        var clock = new FixedClock { Now = Now.AddDays(1) };
        var scenarios = new ActionGuardScenarios(fixture);
        await scenarios.UpdateAsync<Sample>(data.SecondSample, s => s.SampledAt = Now.AddDays(1));
        var version = await CreateRuleAsync(data, new FixedClock(), EmTrendRuleType.ConsecutiveAlert, new { n = 2 }, gradeWide: true);
        await using var notifications = NotificationServices(clock);
        foreach (var sampleId in new[] { data.SecondSample, data.FirstSample })
        {
            await using (var act = fixture.CreateDbContext(clock))
                await Approval(act, clock).DecideAsync(sampleId, data.Actor, ActionGuardScenarios.Password,
                    ApprovalDecision.Approve, "EM approval", null);
            int requestId;
            await using (var verify = fixture.CreateDbContext())
            {
                requestId = await verify.EmTrendEvaluationRequests.AsNoTracking()
                    .Where(r => r.SampleId == sampleId && r.DoneAtUtc == null).Select(r => r.Id).SingleAsync();
            }
            var history = new CaptureHistoryRead(data.Room);
            await using (var act = fixture.CreateDbContext(history))
            {
                var evaluator = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
                var processor = new EmTrendRequestProcessor(act, clock, evaluator,
                    notifications.GetRequiredService<EmTrendNotifier>(), NullLogger<EmTrendRequestProcessor>.Instance);
                Assert.True(await processor.ProcessAsync(requestId, default));
                Assert.Equal(1, history.ScopedReads);
            }
            if (sampleId == data.SecondSample)
            {
                await using var verify = fixture.CreateDbContext();
                Assert.False(await verify.EmTrendFirings.AsNoTracking().AnyAsync(f => f.RuleVersionId == version));
            }
        }
        await AssertFiringEvidenceAsync(version, [data.First, data.Second]);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Recovery_rate_skips_both_kinds_of_split_period()
    {
        foreach (var initialBeforeSplit in new[] { false, true })
        {
            var data = await ArrangeAsync();
            var periodStart = new DateOnly(Today.Year, Today.Month, 1);
            var clock = new FixedClock { Now = periodStart.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) };
            var next = periodStart.AddMonths(1);
            if (initialBeforeSplit)
                await SeedAdditionalReadingAsync(data, periodStart.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
            await new ActionGuardScenarios(fixture).UpdateAsync<Sample>(data.SecondSample,
                s => s.SampledAt = next.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
            int ruleId;
            int version;
            await using (var act = fixture.CreateDbContext())
            {
                var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
                var parameters = JsonSerializer.SerializeToElement(new { maxPercent = 50, period = "Month" });
                var rule = await rules.CreateAsync(new(EmTrendRuleType.RecoveryRate, data.Grade, data.Room, null, data.Section,
                    true, new(initialBeforeSplit ? periodStart : Today.AddDays(-1), parameters)), data.Actor);
                if (initialBeforeSplit)
                    await rules.EditAsync(rule.Id, new(null, new(Today.AddDays(-1), parameters)), data.Actor, rule.Version);
                ruleId = rule.Id;
                version = (await rules.VersionsAsync(rule.Id, data.Actor, 1, 100))[0].Id;
            }
            await using var notifications = NotificationServices(clock);
            clock.Now = next.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            await using (var act = fixture.CreateDbContext(clock))
                await new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications)).EvaluateAsync(null);
            await using (var verify = fixture.CreateDbContext())
                Assert.False(await verify.EmTrendFirings.AsNoTracking().AnyAsync(f => verify.EmTrendRuleVersions
                    .Any(v => v.RuleId == ruleId && v.Id == f.RuleVersionId)));

            clock.Now = clock.Now.AddMonths(1);
            await using (var act = fixture.CreateDbContext(clock))
                await new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications)).EvaluateAsync(null);
            await AssertFiringEvidenceAsync(version, [data.Second]);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Unrestricted_repeat_organism_combines_test_types_in_one_room()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        await using (var arrange = fixture.CreateDbContext())
        {
            var reading = await arrange.SampleLocations.Include(l => l.RoomTestConfiguration).SingleAsync(l => l.Id == data.Second);
            reading.RoomTestConfiguration = new RoomTestConfiguration
            {
                RoomId = data.Room, TestCode = reading.RoomTestConfiguration!.TestCode, TestType = RoomTestTypes.ActiveAirSample
            };
            await arrange.SaveChangesAsync();
        }
        await SeedIdentitiesAsync(data, [data.First, data.Second]);
        var version = await CreateRuleAsync(data, clock, EmTrendRuleType.RepeatOrganism, new { k = 2, days = 2, level = "Species" });
        await using var notifications = NotificationServices(clock);
        await using (var act = fixture.CreateDbContext(clock))
            Assert.Equal(1, await new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications)).EvaluateAsync(data.SecondSample));
        await AssertFiringEvidenceAsync(version, [data.First, data.Second], null);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task Status_without_entry_timestamp_is_excluded_from_all_analytics()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        await new ActionGuardScenarios(fixture).UpdateAsync<SampleLocation>(data.First, l => l.EnteredAt = null);
        await SeedIdentitiesAsync(data, [data.First]);
        var version = await CreateRuleAsync(data, clock, EmTrendRuleType.ConsecutiveAlert, new { n = 1 });
        await using var notifications = NotificationServices(clock);
        await using (var act = fixture.CreateDbContext(clock))
        {
            var readable = new UserSectionScopeService(act);
            var state = new EmStateService(act, null!, readable, clock, new OccurrenceStatusService(act, clock));
            var trends = new EmTrendService(act, readable, clock, state, new(act, readable));
            var query = new EmTrendQuery(EmTrendGroup.Room, EmTrendPeriod.Month, Today, Today);
            Assert.Equal(1, Assert.Single(await trends.GetTrendAsync(query, data.Actor)).SampleCount);
            Assert.Empty((await new EmFloraService(act, readable, state).GetFloraAsync(data.Room, null, Today, Today, data.Actor)).Groups);
            Assert.Equal(0, await new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications)).EvaluateAsync(data.FirstSample));
        }
        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.EmTrendFirings.AsNoTracking().AnyAsync(f => f.RuleVersionId == version));
        Assert.False(await verify.SampleLocationTrendFlags.AsNoTracking().AnyAsync(f => f.SampleLocationId == data.First));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-007")]
    public async Task Worker_retries_a_failed_post_commit_delivery_without_repeating_the_firing()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        var version = await CreateRuleAsync(data, clock, EmTrendRuleType.ConsecutiveAlert, new { n = 1 });
        await using var notifications = NotificationServices(clock, new FailFirstPublish());
        await using (var act = fixture.CreateDbContext(clock))
        {
            var evaluator = new EmTrendEvaluationService(act, clock, Firing(act, clock, notifications));
            Assert.Equal(1, await evaluator.EvaluateAsync(data.FirstSample));
        }
        int deliveryId;
        await using (var verify = fixture.CreateDbContext())
        {
            var delivery = await verify.EmTrendNotificationDeliveries.AsNoTracking().SingleAsync(d => d.SectionId == data.Section);
            deliveryId = delivery.Id;
            Assert.Equal(1, delivery.Attempts);
            Assert.Equal(nameof(InjectedFiringFailure), delivery.LastError);
            Assert.Null(delivery.DeliveredAtUtc);
            Assert.False(await verify.NotificationLogs.AsNoTracking().AnyAsync(n => n.DedupeKey == delivery.DedupKey));
        }
        var worker = new EmTrendWorker(notifications.GetRequiredService<IServiceScopeFactory>(), clock, null!);
        await worker.RunPassAsync(default);
        await worker.RunPassAsync(default);
        await AssertFiringEvidenceAsync(version, [data.First]);
        await using var verified = fixture.CreateDbContext();
        var sent = await verified.EmTrendNotificationDeliveries.AsNoTracking().SingleAsync(d => d.Id == deliveryId);
        Assert.Equal(clock.Now, sent.DeliveredAtUtc);
        Assert.Equal(1, sent.Attempts);
        Assert.Null(sent.LastError);
        var notices = await verified.NotificationLogs.AsNoTracking().Where(n => n.DedupeKey == sent.DedupKey)
            .Select(n => n.UserId).ToArrayAsync();
        Assert.Equal(new[] { data.Actor, data.Qa }.Order(), notices.Order());
        Assert.Equal(3, await verified.AuditLogs.AsNoTracking().CountAsync(a =>
            a.EntityName == nameof(EmTrendNotificationDelivery) && a.EntityId == deliveryId.ToString() &&
            a.SystemProcessName == EmTrendFiringService.ProcessName));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-006")]
    public async Task A_grade_referenced_only_by_a_retired_rule_cannot_be_deleted()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        EmGrade grade;
        await using (var arrange = fixture.CreateDbContext())
        {
            grade = new EmGrade { Name = Guid.NewGuid().ToString(), IsActive = true };
            arrange.EmGrades.Add(grade);
            await arrange.SaveChangesAsync();
        }
        await using (var act = fixture.CreateDbContext())
        {
            var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
            var rule = await rules.CreateAsync(new(EmTrendRuleType.ConsecutiveAlert, grade.Id, null, null, data.Section, true,
                new(Today, JsonSerializer.SerializeToElement(new { n = 1 }))), data.Actor);
            await rules.EditAsync(rule.Id, new(false, null), data.Actor, rule.Version);
        }
        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => new EmGradeService(act, clock)
                .DeleteAsync(grade.Id, data.Actor, grade.Version));
            Assert.Equal(MessageCodes.EmGradeInUse, error.Code);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.True(await verify.EmGrades.AsNoTracking().AnyAsync(g => g.Id == grade.Id));
        Assert.False(await verify.EmTrendRules.AsNoTracking().Where(r => r.GradeId == grade.Id).Select(r => r.IsActive).SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-005")]
    public async Task Oversized_trend_export_is_refused_before_reading_the_full_projection()
    {
        var data = await ArrangeAsync();
        var clock = new FixedClock();
        await using (var act = fixture.CreateDbContext(clock))
        {
            var scope = new UserSectionScopeService(act);
            var state = new EmStateService(act, null!, scope, clock, new OccurrenceStatusService(act, clock));
            var seasons = new EmSeasonService(act, scope);
            var trends = new EmTrendService(act, scope, clock, state, seasons);
            var controller = new EmAnalyticsController(null!, null!, state, seasons, null!, trends, null!)
            {
                ControllerContext = new() { HttpContext = new DefaultHttpContext() }
            };
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, data.Actor.ToString())], "Test"));
            var query = new EmTrendQuery(EmTrendGroup.Room, EmTrendPeriod.Month, new DateOnly(1000, 1, 1), Today);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                controller.ExportTrends(query, new DataExportAuditService(act, clock), clock));
            Assert.Equal(MessageCodes.EmTrendExportTooLarge, error.Code);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.DataExportLogs.AsNoTracking().AnyAsync(l => l.UserId == data.Actor));
    }

    private static SampleApprovalService Approval(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db, FixedClock clock) =>
        new(db, TestServiceFactory.ReviewGate(db), TestServiceFactory.SampleSummary(db, clock),
            TestServiceFactory.Archive(db), TestServiceFactory.ResultProjection(db), new ReferenceNumberGenerator(db),
            new UserSectionScopeService(db), new SegregationOfDutiesGuard(db), new TestOrderOutcomeService(db),
            new OosGate(db, new OosOpeningRule(db)), clock, finalDecisionHooks: [new EmTrendFinalDecisionHook(db, clock)]);

    private async Task<int> CreateRuleAsync(Setup data, FixedClock clock, EmTrendRuleType type, object parameters, bool gradeWide = false)
    {
        await using var act = fixture.CreateDbContext(clock);
        var rules = new EmTrendRuleService(act, new UserSectionScopeService(act), clock);
        var rule = await rules.CreateAsync(new(type, data.Grade, gradeWide ? null : data.Room, null, data.Section, true,
            new(clock.LabToday, JsonSerializer.SerializeToElement(parameters))), data.Actor);
        return Assert.Single(await rules.VersionsAsync(rule.Id, data.Actor, 1, 100)).Id;
    }

    private async Task AssertFiringEvidenceAsync(int version, int[] expectedIds, string? testType = RoomTestTypes.PassiveAirSample)
    {
        await using var verify = fixture.CreateDbContext();
        var firing = await verify.EmTrendFirings.AsNoTracking().SingleAsync(f => f.RuleVersionId == version);
        Assert.Equal(testType, firing.TestType);
        var flags = await verify.SampleLocationTrendFlags.AsNoTracking().Where(f => f.FiringId == firing.Id).ToArrayAsync();
        Assert.Equal(expectedIds.Order(), flags.Select(f => f.SampleLocationId).Order());
        var links = await verify.OosInvestigationResults.AsNoTracking().Where(r => r.InvestigationId == firing.ExcursionReviewId)
            .Select(r => r.SampleLocationId!.Value).ToArrayAsync();
        Assert.Equal(expectedIds.Order(), links.Order());
        Assert.True(await verify.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(EmTrendFiring) &&
            a.EntityId == firing.Id.ToString() && a.Action == "Create" && a.SystemProcessName == EmTrendFiringService.ProcessName));
    }

    private async Task<int> SeedAdditionalReadingAsync(Setup data, DateTime sampledAt)
    {
        await using var arrange = fixture.CreateDbContext();
        var section = await arrange.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == data.Section);
        var config = await arrange.SampleLocations.AsNoTracking().Where(l => l.Id == data.First)
            .Select(l => l.RoomTestConfiguration!).SingleAsync();
        var scenarios = new ActionGuardScenarios(fixture);
        var sample = await scenarios.UnderReviewAsync(section, testCode: config.TestCode);
        await scenarios.UpdateAsync<Sample>(sample.Sample.Id, s =>
        {
            s.Category = SampleCategory.EnvironmentalMonitoring;
            s.Status = SampleStatus.Approved;
            s.SampledAt = sampledAt;
        });
        var reading = new SampleLocation
        {
            SampleId = sample.Sample.Id, TestOrderId = sample.Orders[0].Id, RoomTestConfigurationId = config.Id,
            LocationType = LocationType.Room, EnteredAt = sampledAt, Status = ResultStatus.AlertLimitExceeded, CalculatedResult = 1
        };
        arrange.SampleLocations.Add(reading);
        await arrange.SaveChangesAsync();
        return reading.Id;
    }

    private async Task SeedIdentitiesAsync(Setup data, int[] locationIds)
    {
        await using var arrange = fixture.CreateDbContext();
        var organism = new Organism { ScientificName = Guid.NewGuid().ToString(), Genus = Guid.NewGuid().ToString() };
        arrange.Organisms.Add(organism);
        await arrange.SaveChangesAsync();
        foreach (var id in locationIds)
        {
            var order = await arrange.SampleLocations.AsNoTracking().Where(l => l.Id == id).Select(l => l.TestOrderId).SingleAsync();
            var isolate = new Isolate
            {
                Number = $"ISO-test-{Guid.NewGuid():N}", TestOrderId = order, SampleLocationId = id,
                ColonyDescription = "Test morphology", PickedByUserId = data.Actor, PickedAtUtc = Now
            };
            arrange.Set<Isolate>().Add(isolate);
            await arrange.SaveChangesAsync();
            var attempt = new IdentificationAttempt
            {
                IsolateId = isolate.Id, RecordedByUserId = data.Actor, RecordedAtUtc = Now,
                Method = IdentificationMethod.SimpleTests, Status = IdentificationStatus.Accepted, OrganismId = organism.Id
            };
            arrange.Set<IdentificationAttempt>().Add(attempt);
            await arrange.SaveChangesAsync();
            isolate.FinalAttemptId = attempt.Id;
            await arrange.SaveChangesAsync();
        }
    }

    private sealed class FailFirstPublish
    {
        public bool Pending { get; set; } = true;
    }

    private sealed class InterceptedPublisher(NotificationPublisher inner, FailFirstPublish fail) : INotificationPublisher
    {
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
        {
            if (fail.Pending && request.Type == "EmAdverseTrend")
            {
                fail.Pending = false;
                throw new InjectedFiringFailure();
            }
            return inner.PublishAsync(request, ct);
        }

        public Task ResolveAsync(string key, CancellationToken ct = default) => inner.ResolveAsync(key, ct);
    }

    private sealed class CaptureHistoryRead(int roomId) : DbCommandInterceptor
    {
        public int ScopedReads { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("""AS "Date" """.TrimEnd(), StringComparison.Ordinal) &&
                command.CommandText.Contains("RoomTestConfigurations", StringComparison.Ordinal))
            {
                Assert.Null(command.Transaction);
                Assert.Contains(command.Parameters.Cast<DbParameter>(), p =>
                    p.ParameterName.Contains("roomId", StringComparison.OrdinalIgnoreCase) && Equals(p.Value, roomId));
                Assert.Contains("EXISTS", command.CommandText);
                Assert.Matches(@"""TestType""\s*=\s*\w+\.""TestType""", command.CommandText);
                ScopedReads++;
            }
            return ValueTask.FromResult(result);
        }
    }

    private sealed class InjectedFiringFailure : Exception;

    private sealed class RejectFiring : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (eventData.Context?.ChangeTracker.Entries<EmTrendFiring>().Any(e => e.State == EntityState.Added) == true)
                throw new InjectedFiringFailure();
            return ValueTask.FromResult(result);
        }
    }

    private sealed record Setup(int Room, int Grade, int Section, int Actor, int Qa, int Outsider,
        int First, int Second, int FirstSample, int SecondSample);

    private async Task<Setup> ArrangeAsync(bool underApproval = false)
    {
        var scenarios = new ActionGuardScenarios(fixture);
        var section = await scenarios.SectionAsync();
        var head = await scenarios.HeadAsync(section);
        var qa = await scenarios.UserAsync(RoleType.Qa, [], section);
        var outsider = await scenarios.HeadAsync();
        var analyst = await scenarios.AnalystAsync(section);
        var code = await scenarios.TestDefinitionAsync(section, WorkflowType.CountTest);
        var reviewer = await scenarios.ReviewerAsync(section);
        Task<ActionGuardScenarios.SampleSeed> SampleAsync() => underApproval
            ? scenarios.UnderApprovalAsync(section, reviewer.Id, analystId: analyst.Id, testCode: code)
            : scenarios.UnderReviewAsync(section, analystId: analyst.Id, testCode: code);
        var first = await SampleAsync();
        var second = await SampleAsync();
        await using var db = fixture.CreateDbContext();
        var department = new Department { Name = $"EM {Guid.NewGuid():N}" };
        var grade = new EmGrade { Name = Guid.NewGuid().ToString(), IsActive = true };
        var room = new Room { Name = Guid.NewGuid().ToString(), Department = department, Grade = grade };
        var config = new RoomTestConfiguration { Room = room, TestCode = code, TestType = RoomTestTypes.PassiveAirSample };
        var samples = await db.Samples.Where(s => s.Id == first.Sample.Id || s.Id == second.Sample.Id).ToDictionaryAsync(s => s.Id);
        foreach (var sample in samples.Values)
        {
            sample.Category = SampleCategory.EnvironmentalMonitoring;
            sample.Department = department;
            sample.SampledAt = Now;
            if (!underApproval) sample.Status = SampleStatus.Approved;
        }
        var early = new SampleLocation
        {
            SampleId = first.Sample.Id, TestOrderId = first.Orders[0].Id, LocationType = LocationType.Room,
            RoomTestConfiguration = config, Status = ResultStatus.AlertLimitExceeded, EnteredAt = Now, CalculatedResult = 1
        };
        var late = new SampleLocation
        {
            SampleId = second.Sample.Id, TestOrderId = second.Orders[0].Id, LocationType = LocationType.Room,
            RoomTestConfiguration = config, Status = underApproval ? ResultStatus.AlertLimitExceeded : ResultStatus.ActionLimitExceeded, EnteredAt = Now, CalculatedResult = 2
        };
        db.SampleLocations.AddRange(early, late);
        await db.SaveChangesAsync();
        return new(room.Id, grade.Id, section.Id, head.Id, qa.Id, outsider.Id, early.Id, late.Id, first.Sample.Id, second.Sample.Id);
    }

    private ServiceProvider NotificationServices(FixedClock clock, FailFirstPublish? fail = null) => new ServiceCollection()
        .AddScoped<IMicroLimsDbContext>(_ => fixture.CreateDbContext(clock))
        .AddSingleton<TimeProvider>(clock)
        .AddSingleton<ILabClock>(clock)
        .AddSingleton(fail ?? new FailFirstPublish { Pending = false })
        .AddScoped<SegregationOfDutiesGuard>()
        .AddScoped<NotificationRecipients>()
        .AddScoped<NotificationPublisher>()
        .AddScoped<INotificationPublisher, InterceptedPublisher>()
        .AddScoped<EmTrendNotifier>()
        .AddScoped<EmTrendEvaluationService>()
        .AddScoped<EmTrendRequestProcessor>()
        .AddLogging()
        .AddScoped(sp => new EmTrendFiringService(sp.GetRequiredService<IMicroLimsDbContext>(),
            TestServiceFactory.OosInvestigation((MicroLIMS.Persistence.DbContext.MicroLimsDbContext)sp.GetRequiredService<IMicroLimsDbContext>()),
            sp.GetRequiredService<EmTrendNotifier>(), clock))
        .BuildServiceProvider();

    private static EmTrendFiringService Firing(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db, FixedClock clock, IServiceProvider services) =>
        new(db, TestServiceFactory.OosInvestigation(db), new(services.GetRequiredService<IServiceScopeFactory>()), clock);

    private sealed class FixedClock(TimeZoneInfo? zone = null) : TimeProvider, ILabClock
    {
        public DateTime Now { get; set; } = EmTrendPostgresTests.Now;
        public override DateTimeOffset GetUtcNow() => new(Now);
        public DateTimeOffset UtcNow => GetUtcNow();
        public TimeZoneInfo LabTimeZone => zone ?? TimeZoneInfo.Utc;
        public DateTime ToLabLocal(DateTime utcDateTime) => TimeZoneInfo.ConvertTimeFromUtc(utcDateTime, LabTimeZone);
        public DateOnly LabToday => DateOnly.FromDateTime(ToLabLocal(Now));
    }
}
