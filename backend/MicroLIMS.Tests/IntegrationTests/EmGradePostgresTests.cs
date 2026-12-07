using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.Migrations;
using Npgsql;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.EmAnalytics;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[CollectionDefinition(nameof(EmGradePostgresTests))]
public sealed class EmGradeDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EmGradePostgresTests))]
[Trait("Requirement", "FS-EMA-001")]
public sealed class EmGradePostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Grade_crud_is_audited_and_duplicate_names_are_refused()
    {
        var user = fixture.SeededUserId;
        var name = $"Grade {Guid.NewGuid():N}";
        EmGradeDto created;
        EmGradeDto updated;
        await using (var act = fixture.CreateDbContext())
        {
            var service = new EmGradeService(act, TimeProvider.System);
            created = await service.SaveAsync(null, new(name, 2, true), user);
            var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SaveAsync(null, new(name, 1, true), user));
            Assert.Equal(MessageCodes.EmGradeDuplicate, duplicate.Code);
        }
        await using (var writer = fixture.CreateDbContext())
            updated = await new EmGradeService(writer, TimeProvider.System)
                .SaveAsync(created.Id, new(name, 3, false), user, created.Version);

        await using (var staleEditor = fixture.CreateDbContext())
        {
            var service = new EmGradeService(staleEditor, TimeProvider.System);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                service.SaveAsync(created.Id, new(name, 4, true), user, created.Version));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                service.DeleteAsync(created.Id, user, created.Version));
        }

        await using (var verify = fixture.CreateDbContext())
        {
            var row = await verify.EmGrades.AsNoTracking().SingleAsync(g => g.Id == created.Id);
            Assert.Equal(name, row.Name);
            Assert.Equal(3, row.Order);
            Assert.False(row.IsActive);
            Assert.NotEqual(created.Version, row.Version);
            Assert.Equal(updated.Version, row.Version);
            var listed = await new EmGradeService(verify, TimeProvider.System).ListAsync(1, 100);
            Assert.Equal(updated, Assert.Single(listed, g => g.Id == created.Id));
        }

        await using (var act = fixture.CreateDbContext())
            await new EmGradeService(act, TimeProvider.System).DeleteAsync(created.Id, user, updated.Version);

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.EmGrades.AsNoTracking().AnyAsync(g => g.Id == created.Id));
        var events = await assertDb.AuditLogs.AsNoTracking().Where(a =>
            a.EntityName == nameof(EmGrade) && a.EntityId == created.Id.ToString()).OrderBy(a => a.Id).ToListAsync();
        Assert.Equal(new[] { "Create", "Update", "Delete" }, events.Select(e => e.Action));
        Assert.All(events, e => Assert.Equal(user, e.UserId));
        Assert.Null(events[0].PreviousValue);
        Assert.Contains(name, events[0].NewValue);
        Assert.NotEqual(events[1].PreviousValue, events[1].NewValue);
        Assert.Contains(name, events[2].PreviousValue);
        Assert.Null(events[2].NewValue);
    }

    [PostgresFact]
    public async Task Grade_mapping_is_complete_idempotent_and_enforces_active_grade_on_subsequent_room_saves()
    {
        var user = fixture.SeededUserId;
        int departmentId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var department = new Department { Name = $"Map {Guid.NewGuid():N}" };
            arrange.Departments.Add(department);
            await arrange.SaveChangesAsync();
            departmentId = department.Id;
        }

        int oldRoom;
        EmGradeDto active;
        EmGradeDto inactive;
        EmGradeMappingInput[] mapping;
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = user;
            var rooms = new EnvironmentalMonitoringMasterDataService(act);
            oldRoom = (await rooms.CreateRoomAsync(new("Legacy room", departmentId, "Legacy", GradeId: int.MaxValue))).Id;
            var grades = new EmGradeService(act, TimeProvider.System);
            active = await grades.SaveAsync(null, new($"Mapped {Guid.NewGuid():N}", 1, true), user);
            inactive = await grades.SaveAsync(null, new($"Inactive {Guid.NewGuid():N}", 2, false), user);
            var omitted = await Assert.ThrowsAsync<BusinessRuleException>(() => grades.MapGradesAsync([], user));
            Assert.Equal(MessageCodes.EmGradeMappingInvalid, omitted.Code);
        }

        await using (var arrange = fixture.CreateDbContext())
            mapping = (await arrange.Rooms.AsNoTracking().Select(r => r.GradeClassification).Distinct().ToListAsync())
                .Select(text => new EmGradeMappingInput(text, active.Id)).ToArray();

        await using (var act = fixture.CreateDbContext())
        {
            var grades = new EmGradeService(act, TimeProvider.System);
            await grades.MapGradesAsync(mapping, user);
            await grades.MapGradesAsync(mapping, user);
            var different = mapping.Select(m => m with { GradeId = inactive.Id }).ToArray();
            var refusedReplay = await Assert.ThrowsAsync<BusinessRuleException>(() => grades.MapGradesAsync(different, user));
            Assert.Equal(MessageCodes.EmGradeMappingComplete, refusedReplay.Code);
            var rooms = new EnvironmentalMonitoringMasterDataService(act);
            foreach (var grade in new int?[] { null, inactive.Id, int.MaxValue })
            {
                var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    rooms.CreateRoomAsync(new("Invalid grade", departmentId, "Legacy", GradeId: grade)));
                Assert.Equal(MessageCodes.EmGradeInvalid, refused.Code);
                var refusedUpdate = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    rooms.UpdateRoomAsync(oldRoom, new("Invalid edit", departmentId, "Legacy", GradeId: grade)));
                Assert.Equal(MessageCodes.EmGradeInvalid, refusedUpdate.Code);
            }
            await rooms.CreateRoomAsync(new("Valid grade", departmentId, "Legacy", GradeId: active.Id));
        }

        await using var verify = fixture.CreateDbContext();
        var row = await verify.Rooms.AsNoTracking().SingleAsync(r => r.Id == oldRoom);
        Assert.Equal(active.Id, row.GradeId);
        Assert.Equal("Legacy", row.GradeClassification);
        Assert.Equal("Legacy room", row.Name);
        Assert.Equal(mapping.Length, await verify.EmGradeMappings.AsNoTracking().CountAsync());
        Assert.Single(await verify.EmGradeMappingCompletions.AsNoTracking().ToListAsync());
        Assert.False(await verify.Rooms.AsNoTracking().AnyAsync(r => r.DepartmentId == departmentId && r.Name == "Invalid grade"));
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(Room) && a.EntityId == oldRoom.ToString() && a.Action == "Update");
        Assert.Equal(user, audit.UserId);
        Assert.Contains("Legacy", audit.PreviousValue);
        Assert.Contains("GradeId", audit.NewValue);
        Assert.NotEqual(audit.PreviousValue, audit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EMA-003")]
    public async Task Permission_migration_is_idempotent_and_grants_the_expected_system_roles()
    {
        var roles = new[] { RoleType.SectionHead, RoleType.Reviewer, RoleType.Analyst, RoleType.QcManager, RoleType.Qa };
        int[] ids;
        await using (var arrange = fixture.CreateDbContext())
        {
            var existing = await arrange.Roles.AsNoTracking().Where(r => r.IsSystemRole && roles.Contains(r.Type))
                .Select(r => r.Type).ToListAsync();
            arrange.Roles.AddRange(roles.Except(existing).Select(type => new Role
            {
                Type = type, IsSystemRole = true, IsActive = true, Name = $"EM grant test {type}"
            }));
            await arrange.SaveChangesAsync();
            ids = await arrange.Roles.AsNoTracking().Where(r => r.IsSystemRole && roles.Contains(r.Type))
                .Select(r => r.Id).ToArrayAsync();
            var seeded = await arrange.RolePermissions.Where(r => ids.Contains(r.RoleId) && r.Permission != null &&
                (r.Permission.Code == PermissionConstants.EmAnalyticsView || r.Permission.Code == PermissionConstants.EmAnalyticsConfigure))
                .ToListAsync();
            arrange.RolePermissions.RemoveRange(seeded);
            await arrange.SaveChangesAsync();
        }

        var migration = new AddEmGradesAndFloorPlans();
        var grantsSql = migration.UpOperations.OfType<SqlOperation>()
            .Where(o => o.Sql.Contains("EM analytics read grants") || o.Sql.Contains("EM analytics configuration grant"))
            .Select(o => o.Sql).ToArray();
        Assert.Equal(2, grantsSql.Length);
        for (var run = 0; run < 2; run++)
        {
            await using var act = fixture.CreateDbContext();
            foreach (var sql in grantsSql)
                await act.Database.ExecuteSqlRawAsync(sql);

            await using var check = fixture.CreateDbContext();
            Assert.Equal(6, await check.RolePermissions.AsNoTracking().CountAsync(r => ids.Contains(r.RoleId)
                && r.Permission != null && (r.Permission.Code == PermissionConstants.EmAnalyticsView ||
                    r.Permission.Code == PermissionConstants.EmAnalyticsConfigure)));
            Assert.Equal(6, await check.AuditLogs.AsNoTracking().CountAsync(a =>
                a.SystemProcessName == "Migration AddEmGradesAndFloorPlans" && a.Action == "ROLE_PERMISSIONS_UPDATED"));
        }

        await using var verify = fixture.CreateDbContext();
        var grants = await verify.RolePermissions.AsNoTracking()
            .Where(r => r.Role != null && r.Role.IsSystemRole && r.Permission != null &&
                (r.Permission.Code == PermissionConstants.EmAnalyticsView || r.Permission.Code == PermissionConstants.EmAnalyticsConfigure))
            .Select(r => new { r.Role!.Type, r.Permission!.Code }).ToListAsync();
        Assert.Equal(new[] { RoleType.SectionHead, RoleType.Reviewer, RoleType.Analyst, RoleType.QcManager, RoleType.Qa },
            grants.Where(g => g.Code == PermissionConstants.EmAnalyticsView).Select(g => g.Type).Order());
        Assert.Equal(RoleType.SectionHead, Assert.Single(grants, g => g.Code == PermissionConstants.EmAnalyticsConfigure).Type);
    }
}

[CollectionDefinition(nameof(EmAnalyticsDownPostgresTests))]
public sealed class EmAnalyticsDownDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EmAnalyticsDownPostgresTests))]
[Trait("Requirement", "FS-EMA-001")]
public sealed class EmAnalyticsDownPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Down_refuses_mapped_site_without_drawings_and_preserves_grants_and_triggers()
    {
        int roomId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var room = new Room
            {
                Name = "Rollback room", Department = new Department { Name = "EM rollback" }, GradeClassification = "Rollback grade"
            };
            arrange.Rooms.Add(room);
            await arrange.SaveChangesAsync();
            roomId = room.Id;
        }
        int gradeId;
        await using (var act = fixture.CreateDbContext())
        {
            var service = new EmGradeService(act, TimeProvider.System);
            gradeId = (await service.SaveAsync(null, new("Rollback grade", 1, true), fixture.SeededUserId)).Id;
            var labels = await act.Rooms.AsNoTracking().Select(r => r.GradeClassification).Distinct().ToListAsync();
            await service.MapGradesAsync(labels.Select(label => new EmGradeMappingInput(label, gradeId)).ToArray(), fixture.SeededUserId);
        }

        await using var probe = fixture.CreateDbContext();
        Assert.False(await probe.EmAreaDrawings.AsNoTracking().AnyAsync());
        var grants = await ReadGrantIdsAsync(probe);
        Assert.NotEmpty(grants);
        var triggers = await ReadTriggersAsync(probe);
        var mappings = await probe.EmGradeMappings.AsNoTracking().OrderBy(m => m.Text)
            .Select(m => new EmGradeMappingInput(m.Text, m.GradeId)).ToListAsync();
        Assert.NotEmpty(mappings);
        Assert.NotEmpty(triggers);

        await using (var rollback = fixture.CreateDbContext())
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() =>
                rollback.GetService<IMigrator>().MigrateAsync("20261205070453_AddIdentificationAcceptance"));
            Assert.Contains("Cannot roll back EM analytics while lane data exists", refused.MessageText);
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(gradeId, await verify.Rooms.AsNoTracking().Where(r => r.Id == roomId).Select(r => r.GradeId).SingleAsync());
        Assert.Equal(mappings, await verify.EmGradeMappings.AsNoTracking().OrderBy(m => m.Text)
            .Select(m => new EmGradeMappingInput(m.Text, m.GradeId)).ToListAsync());
        Assert.True(await verify.EmGrades.AsNoTracking().AnyAsync(g => g.Id == gradeId));
        Assert.Single(await verify.EmGradeMappingCompletions.AsNoTracking().ToListAsync());
        Assert.Equal(grants, await ReadGrantIdsAsync(verify));
        Assert.Equal(triggers, await ReadTriggersAsync(verify));
    }

    [PostgresFact]
    public async Task Grade_update_and_delete_require_if_match_header_over_http()
    {
        var actor = await new ActionGuardScenarios(fixture)
            .UserAsync(RoleType.SectionHead, [PermissionConstants.EmAnalyticsConfigure]);
        var name = $"HttpGrade {Guid.NewGuid():N}";
        EmGradeDto created;
        await using (var arrange = fixture.CreateDbContext())
            created = await new EmGradeService(arrange, TimeProvider.System).SaveAsync(null, new(name, 1, true), actor.Id);

        var (app, client) = await EmGradeTestHost.StartAsync(fixture.TestConnectionString);
        await using var _ = app;
        using var __ = client;

        var token = await EmGradeTestHost.IssueTokenAsync(app, actor.Id, actor.RoleId, RoleType.SectionHead,
            [PermissionConstants.EmAnalyticsConfigure]);

        using (var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/em-analytics/grades/{created.Id}"))
        {
            putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            putReq.Content = JsonContent.Create(new EmGradeInput(name + " updated", 9, false));
            var putRes = await client.SendAsync(putReq);
            Assert.Equal(HttpStatusCode.BadRequest, putRes.StatusCode);
            var putBody = await putRes.Content.ReadAsStringAsync();
            Assert.Contains(MessageCodes.EmGradeVersionRequired, putBody);
        }

        using (var deleteReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/em-analytics/grades/{created.Id}"))
        {
            deleteReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var deleteRes = await client.SendAsync(deleteReq);
            Assert.Equal(HttpStatusCode.BadRequest, deleteRes.StatusCode);
            var deleteBody = await deleteRes.Content.ReadAsStringAsync();
            Assert.Contains(MessageCodes.EmGradeVersionRequired, deleteBody);
        }

        await using var verify = fixture.CreateDbContext();
        var row = await verify.EmGrades.AsNoTracking().SingleAsync(g => g.Id == created.Id);
        Assert.Equal(name, row.Name);
        Assert.Equal(1, row.Order);
        Assert.True(row.IsActive);
        Assert.Equal(created.Version, row.Version);
    }

    private static Task<List<string>> ReadGrantIdsAsync(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db) =>
        db.RolePermissions.AsNoTracking().Where(r => r.Permission != null &&
                (r.Permission.Code == PermissionConstants.EmAnalyticsView || r.Permission.Code == PermissionConstants.EmAnalyticsConfigure))
            .OrderBy(r => r.RoleId).ThenBy(r => r.PermissionId).Select(r => r.RoleId + ":" + r.PermissionId).ToListAsync();

    private static Task<List<string>> ReadTriggersAsync(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db) =>
        db.Database.SqlQueryRaw<string>("""
            SELECT pg_get_triggerdef(oid) || ':' || tgenabled::text AS "Value"
            FROM pg_trigger
            WHERE NOT tgisinternal AND tgrelid IN ('"EmAreaDrawings"'::regclass,
                '"OosInvestigations"'::regclass, '"OosInvestigationResults"'::regclass)
            ORDER BY tgname
            """).ToListAsync();
}

[CollectionDefinition(nameof(EmGradeMappingStatusPostgresTests))]
public sealed class EmGradeMappingStatusDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EmGradeMappingStatusPostgresTests))]
[Trait("Requirement", "FS-EMA-001")]
public sealed class EmGradeMappingStatusPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Grade_mapping_status_reports_unmapped_texts_and_completed_mappings()
    {
        var user = fixture.SeededUserId;
        var text = $"Unmapped-{Guid.NewGuid():N}";
        int gradeId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var dept = new Department { Name = $"MapStatus {Guid.NewGuid():N}" };
            arrange.Departments.Add(dept);
            arrange.Rooms.Add(new Room { Name = $"Room {Guid.NewGuid():N}", Department = dept, GradeClassification = text });
            await arrange.SaveChangesAsync();
            gradeId = (await new EmGradeService(arrange, TimeProvider.System)
                .SaveAsync(null, new($"Grade {Guid.NewGuid():N}", 1, true), user)).Id;
        }

        await using (var readBefore = fixture.CreateDbContext())
        {
            var status = await new EmGradeService(readBefore, TimeProvider.System).GetMappingStatusAsync();
            Assert.False(status.IsComplete);
            Assert.Contains(text, status.UnmappedTexts);
            Assert.Empty(status.Mappings);
        }

        await using (var act = fixture.CreateDbContext())
        {
            var service = new EmGradeService(act, TimeProvider.System);
            var status = await service.GetMappingStatusAsync();
            await service.MapGradesAsync(
                status.UnmappedTexts.Select(t => new EmGradeMappingInput(t, gradeId)).ToArray(), user);
        }

        await using var verify = fixture.CreateDbContext();
        var after = await new EmGradeService(verify, TimeProvider.System).GetMappingStatusAsync();
        Assert.True(after.IsComplete);
        Assert.Empty(after.UnmappedTexts);
        Assert.Contains(after.Mappings, m => m.Text == text && m.GradeId == gradeId);
    }
}

[CollectionDefinition(nameof(EmGradeOptionsHttpPostgresTests))]
public sealed class EmGradeOptionsHttpDatabaseCollection : ICollectionFixture<PostgresTestFixture>;

[Collection(nameof(EmGradeOptionsHttpPostgresTests))]
[Trait("Requirement", "FS-EMA-001")]
public sealed class EmGradeOptionsHttpPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task System_administrator_reads_em_grade_options_before_and_after_mapping_without_em_analytics_view()
    {
        var admin = await new ActionGuardScenarios(fixture)
            .UserAsync(RoleType.SystemAdministrator, [.. PermissionConstants.SystemAdministratorGrants]);

        EmGradeDto inactive;
        EmGradeDto gradeB;
        EmGradeDto gradeA;
        EmGradeDto gradeA2;
        await using (var arrange = fixture.CreateDbContext())
        {
            var dept = new Department { Name = $"OptionsDept {Guid.NewGuid():N}" };
            arrange.Departments.Add(dept);
            arrange.Rooms.Add(new Room
            {
                Name = $"OptionsRoom {Guid.NewGuid():N}",
                Department = dept,
                GradeClassification = $"Legacy-{Guid.NewGuid():N}"
            });
            await arrange.SaveChangesAsync();

            var grades = new EmGradeService(arrange, TimeProvider.System);
            inactive = await grades.SaveAsync(null, new($"Inactive {Guid.NewGuid():N}", 0, false), fixture.SeededUserId);
            gradeB = await grades.SaveAsync(null, new($"Grade B {Guid.NewGuid():N}", 2, true), fixture.SeededUserId);
            gradeA = await grades.SaveAsync(null, new($"Grade A {Guid.NewGuid():N}", 1, true), fixture.SeededUserId);
            gradeA2 = await grades.SaveAsync(null, new($"Grade A2 {Guid.NewGuid():N}", 1, true), fixture.SeededUserId);
        }

        var (app, client) = await EmGradeTestHost.StartAsync(fixture.TestConnectionString);
        await using var _ = app;
        using var __ = client;

        var token = await EmGradeTestHost.IssueTokenAsync(app, admin.Id, admin.RoleId, RoleType.SystemAdministrator,
            PermissionConstants.SystemAdministratorGrants);

        using (var forbiddenReq = new HttpRequestMessage(HttpMethod.Get, "/api/em-analytics/grades"))
        {
            forbiddenReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var forbiddenRes = await client.SendAsync(forbiddenReq);
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenRes.StatusCode);
        }

        using (var beforeReq = new HttpRequestMessage(HttpMethod.Get, "/api/masterdata/em-grade-options"))
        {
            beforeReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var beforeRes = await client.SendAsync(beforeReq);
            Assert.Equal(HttpStatusCode.OK, beforeRes.StatusCode);
            var envelope = await beforeRes.Content.ReadFromJsonAsync<ApiResponse<EmGradeOptionsResponse>>();
            Assert.NotNull(envelope?.Data);
            Assert.True(envelope!.Success);
            Assert.False(envelope.Data!.IsMappingComplete);
            Assert.DoesNotContain(envelope.Data.Grades, g => g.Id == inactive.Id);
            Assert.Equal(new[] { gradeA.Id, gradeA2.Id, gradeB.Id }, envelope.Data.Grades.Select(g => g.Id));
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            var distinctTexts = await actDb.Rooms.AsNoTracking().Select(r => r.GradeClassification).Distinct().ToListAsync();
            await new EmGradeService(actDb, TimeProvider.System).MapGradesAsync(
                distinctTexts.Select(t => new EmGradeMappingInput(t, gradeA.Id)).ToArray(),
                fixture.SeededUserId);
        }

        using (var forbiddenAfterReq = new HttpRequestMessage(HttpMethod.Get, "/api/em-analytics/grades"))
        {
            forbiddenAfterReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var forbiddenAfterRes = await client.SendAsync(forbiddenAfterReq);
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenAfterRes.StatusCode);
        }

        using (var afterReq = new HttpRequestMessage(HttpMethod.Get, "/api/masterdata/em-grade-options"))
        {
            afterReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var afterRes = await client.SendAsync(afterReq);
            Assert.Equal(HttpStatusCode.OK, afterRes.StatusCode);
            var envelope = await afterRes.Content.ReadFromJsonAsync<ApiResponse<EmGradeOptionsResponse>>();
            Assert.NotNull(envelope?.Data);
            Assert.True(envelope!.Success);
            Assert.True(envelope.Data!.IsMappingComplete);
            Assert.DoesNotContain(envelope.Data.Grades, g => g.Id == inactive.Id);
            Assert.Equal(new[] { gradeA.Id, gradeA2.Id, gradeB.Id }, envelope.Data.Grades.Select(g => g.Id));
        }
    }
}

internal static class EmGradeTestHost
{
    public static async Task<(WebApplication App, HttpClient Client)> StartAsync(string? connectionString)
    {
        ArgumentException.ThrowIfNullOrEmpty(connectionString);
        const string jwtSigningKey =
            "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = jwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = connectionString
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(connectionString));
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(EmAnalyticsController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    public static async Task<string> IssueTokenAsync(
        WebApplication app,
        int userId,
        int roleId,
        RoleType roleType,
        IEnumerable<string> permissions)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var permVersion = await scope.ServiceProvider.GetRequiredService<MicroLIMS.Persistence.DbContext.MicroLimsDbContext>()
            .Roles.AsNoTracking().Where(r => r.Id == roleId).Select(r => r.PermissionVersion).SingleAsync();
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return tokenService.IssueToken(userId.ToString(), roleType.ToString(), permissions, roleId, permVersion);
    }
}
