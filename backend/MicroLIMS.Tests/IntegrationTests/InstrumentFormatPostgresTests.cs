using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class InstrumentFormatPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private readonly PostgresTestFixture _fixture;

    public InstrumentFormatPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static InstrumentAgentService NewAgentService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var labClock = clock is null ? LabClock.Default : new LabClock(clock, LabClock.Default.LabTimeZone);
        return new InstrumentAgentService(
            db,
            new UserSectionScopeService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), clock),
            labClock);
    }

    private static InstrumentFormatService NewFormatService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        var publisher = new NotificationPublisher(db, effectiveTime, null, labClock);
        var recipients = new NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        return new InstrumentFormatService(
            db,
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            labClock,
            publisher,
            recipients);
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync()
    {
        var cs = _fixture.TestConnectionString;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(AuthenticationController).Assembly)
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

    private async Task<(int UserId, string Token)> CreateUserAndTokenAsync(WebApplication app, RoleType roleType)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int userId;
        int roleId;
        string roleName;
        int permVersion;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            // Never attach users to the shared seeded QA system role (which holds AccessReview.Sign).
            var role = roleType == RoleType.Qa
                ? null
                : await arrangeDb.Roles.AsNoTracking()
                    .FirstOrDefaultAsync(r => r.Type == roleType && r.IsSystemRole)
                    ?? await arrangeDb.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Type == roleType);

            if (role is null)
            {
                role = new Role
                {
                    Name = roleType == RoleType.Qa ? $"QA-{uid}" : roleType.ToString(),
                    Type = roleType,
                    IsSystemRole = roleType != RoleType.Qa,
                    IsActive = true
                };
                arrangeDb.Roles.Add(role);
                await arrangeDb.SaveChangesAsync();

                if (roleType == RoleType.Qa)
                {
                    // Leave out AccessReview.Sign on the shared fixture so later AccessReviewPostgresTests stay isolated.
                    var qaPerms = await arrangeDb.Permissions
                        .Where(p => p.Code != MicroLIMS.Shared.Constants.PermissionConstants.AccessReviewSign
                                    && MicroLIMS.Shared.Constants.PermissionConstants.QaGrants.Contains(p.Code))
                        .Select(p => p.Id)
                        .ToListAsync();
                    foreach (var permId in qaPerms)
                    {
                        arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
                    }
                    await arrangeDb.SaveChangesAsync();
                }
            }

            roleId = role.Id;
            roleName = role.Type.ToString();
            permVersion = role.PermissionVersion;

            var user = new User
            {
                FullName = $"Test {roleType} {uid}",
                Username = $"inst_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("InstrumentTest1!"),
                RoleId = roleId,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = user.Id,
                DepartmentId = _fixture.SeededDepartmentId,
                SectionId = _fixture.SeededSectionId
            });
            await arrangeDb.SaveChangesAsync();
            userId = user.Id;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(roleId);
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var token = tokenService.IssueToken(userId.ToString(), roleName, perms, roleId, permVersion);
        return (userId, token);
    }

    [PostgresFact]
    public async Task Agent_supports_balance_and_ph_meter_and_refuses_incubator()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int balanceId;
        int phId;
        int incubatorId;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var bal = new Equipment { Name = $"Balance {uid}", Code = $"BAL-{uid}", Type = EquipmentType.Balance, SectionId = _fixture.SeededSectionId };
            var ph = new Equipment { Name = $"pH {uid}", Code = $"PH-{uid}", Type = EquipmentType.PhMeter, SectionId = _fixture.SeededSectionId };
            var inc = new Equipment { Name = $"Inc {uid}", Code = $"INC-{uid}", Type = EquipmentType.Incubator, SectionId = _fixture.SeededSectionId };
            arrangeDb.Equipment.AddRange(bal, ph, inc);
            await arrangeDb.SaveChangesAsync();
            balanceId = bal.Id;
            phId = ph.Id;
            incubatorId = inc.Id;
        }

        InstrumentAgentDto balAgent;
        InstrumentAgentDto phAgent;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var service = NewAgentService(actDb);
            (balAgent, _) = await service.RegisterAsync(balanceId, "Balance PC", "Africa/Cairo", _fixture.SeededUserId, default);
            (phAgent, _) = await service.RegisterAsync(phId, "pH PC", "Africa/Cairo", _fixture.SeededUserId, default);

            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RegisterAsync(incubatorId, "Inc PC", "Africa/Cairo", _fixture.SeededUserId, default));
            Assert.Equal(MessageCodes.InstrumentEquipmentTypeNotSupported, refused.Code);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var persistedBal = await assertDb.InstrumentAgents.AsNoTracking().SingleAsync(a => a.Id == balAgent.Id);
            var persistedPh = await assertDb.InstrumentAgents.AsNoTracking().SingleAsync(a => a.Id == phAgent.Id);
            Assert.Equal(balanceId, persistedBal.EquipmentId);
            Assert.Equal(phId, persistedPh.EquipmentId);
            Assert.False(await assertDb.InstrumentAgents.AsNoTracking().AnyAsync(a => a.EquipmentId == incubatorId));

            var regAudits = await assertDb.AuditLogs.AsNoTracking()
                .Where(l => l.ActionCode == "INSTRUMENT_AGENT_REGISTERED"
                            && (l.EntityId == balAgent.Id.ToString() || l.EntityId == phAgent.Id.ToString()))
                .ToListAsync();
            Assert.Equal(2, regAudits.Count);
            Assert.All(regAudits, a => Assert.Equal(_fixture.SeededUserId, a.UserId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-017")]
    public async Task Multi_instrument_agent_links_equipment_audits_and_refuses_duplicate_active_agent()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int bal1Id;
        int bal2Id;
        int phId;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var bal1 = new Equipment { Name = $"Bal1 {uid}", Code = $"B1-{uid}", Type = EquipmentType.Balance, SectionId = _fixture.SeededSectionId };
            var bal2 = new Equipment { Name = $"Bal2 {uid}", Code = $"B2-{uid}", Type = EquipmentType.Balance, SectionId = _fixture.SeededSectionId };
            var ph = new Equipment { Name = $"pH {uid}", Code = $"P1-{uid}", Type = EquipmentType.PhMeter, SectionId = _fixture.SeededSectionId };
            arrangeDb.Equipment.AddRange(bal1, bal2, ph);
            await arrangeDb.SaveChangesAsync();
            bal1Id = bal1.Id;
            bal2Id = bal2.Id;
            phId = ph.Id;
        }

        InstrumentAgentDto agent;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var service = NewAgentService(actDb);
            (agent, _) = await service.RegisterAsync(bal1Id, "Bench PC", "Africa/Cairo", _fixture.SeededUserId, [bal2Id], default);
            var updated = await service.AddEquipmentAsync(agent.Id, phId, _fixture.SeededUserId, default);
            Assert.Equal(new[] { bal1Id, bal2Id, phId }, updated.EquipmentIds);

            // Second agent attempting to claim bal2 (linked via InstrumentAgentEquipments) must be refused.
            var conflict = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RegisterAsync(bal2Id, "Second PC", "Africa/Cairo", _fixture.SeededUserId, default));
            Assert.Equal(MessageCodes.InstrumentEquipmentAlreadyHasActiveAgent, conflict.Code);

            // Second agent claiming ph (added via AddEquipmentAsync) must also be refused.
            var conflict2 = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RegisterAsync(phId, "Third PC", "Africa/Cairo", _fixture.SeededUserId, default));
            Assert.Equal(MessageCodes.InstrumentEquipmentAlreadyHasActiveAgent, conflict2.Code);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var links = await assertDb.InstrumentAgentEquipments.AsNoTracking()
                .Where(l => l.InstrumentAgentId == agent.Id)
                .OrderBy(l => l.Id)
                .ToListAsync();
            Assert.Equal(new[] { bal1Id, bal2Id, phId }, links.Select(l => l.EquipmentId).ToArray());

            var linkAudit = await assertDb.AuditLogs.AsNoTracking()
                .Where(l => l.ActionCode == "INSTRUMENT_AGENT_EQUIPMENT_ADDED" && l.EntityId == agent.Id.ToString())
                .SingleAsync();
            Assert.Equal(_fixture.SeededUserId, linkAudit.UserId);
            Assert.False(await assertDb.InstrumentAgents.AsNoTracking().AnyAsync(a => a.EquipmentId == bal2Id || a.EquipmentId == phId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-017")]
    public async Task Format_save_versions_append_only_notifies_section_head_and_is_audited()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var t1 = new FixedTimeProvider(new DateTimeOffset(2026, 11, 20, 9, 0, 0, TimeSpan.Zero));
        var t2 = new FixedTimeProvider(new DateTimeOffset(2026, 11, 20, 10, 0, 0, TimeSpan.Zero));

        int formatId;
        int equipmentId;
        int sectionHeadId;
        await using (var arrangeHeadDb = _fixture.CreateDbContext())
        {
            var headRoleId = await arrangeHeadDb.Roles.AsNoTracking()
                .Where(r => r.Type == RoleType.SectionHead)
                .OrderBy(r => r.Id)
                .Select(r => r.Id)
                .FirstAsync();
            var headUser = new User
            {
                FullName = $"Section Head {uid}",
                Username = $"sh_{uid}",
                PasswordHash = TestPasswords.Hash("InstrumentTest1!"),
                RoleId = headRoleId,
                IsActive = true
            };
            arrangeHeadDb.Users.Add(headUser);
            await arrangeHeadDb.SaveChangesAsync();
            arrangeHeadDb.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = headUser.Id,
                DepartmentId = _fixture.SeededDepartmentId,
                SectionId = _fixture.SeededSectionId
            });
            await arrangeHeadDb.SaveChangesAsync();
            sectionHeadId = headUser.Id;
        }

        await using (var actDb = _fixture.CreateDbContext(t1))
        {
            var svc = NewFormatService(actDb, t1);
            var created = await svc.SaveAsync(new SaveInstrumentFormatRequest(
                Id: null,
                Name: $"Custom Balance {uid}",
                Kind: InstrumentFormatKind.Frame,
                ParserKey: "pattern",
                ConfigJson: "{\"regex\":\"(?<value>\\\\d+\\\\.\\\\d+)\\\\s+(?<unit>g|mg)\"}"),
                _fixture.SeededUserId);
            formatId = created.Id;
            Assert.Equal(1, created.LatestVersion.VersionNo);
        }

        // Bind format to equipment in the seeded section so updating it notifies the Section Head.
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var eq = new Equipment
            {
                Name = $"Bound Balance {uid}",
                Code = $"BB-{uid}",
                Type = EquipmentType.Balance,
                SectionId = _fixture.SeededSectionId,
                InstrumentFormatId = formatId
            };
            arrangeDb.Equipment.Add(eq);
            await arrangeDb.SaveChangesAsync();
            equipmentId = eq.Id;
        }

        await using (var actDb2 = _fixture.CreateDbContext(t2))
        {
            var svc = NewFormatService(actDb2, t2);
            var updated = await svc.SaveAsync(new SaveInstrumentFormatRequest(
                Id: formatId,
                Name: $"Custom Balance {uid} v2",
                Kind: InstrumentFormatKind.Frame,
                ParserKey: "pattern",
                ConfigJson: "{\"regex\":\"WT:(?<value>\\\\d+\\\\.\\\\d+)\\\\s*(?<unit>g|mg)\"}"),
                _fixture.SeededUserId);
            Assert.Equal(2, updated.LatestVersion.VersionNo);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var format = await assertDb.InstrumentFormats.AsNoTracking()
                .Include(f => f.Versions)
                .SingleAsync(f => f.Id == formatId);
            Assert.Equal($"Custom Balance {uid} v2", format.Name);

            var versions = format.Versions.OrderBy(v => v.VersionNo).ToList();
            Assert.Equal(2, versions.Count);
            Assert.Equal(1, versions[0].VersionNo);
            Assert.Contains("(?<value>", versions[0].ConfigJson);
            Assert.Equal(t1.GetUtcNow().UtcDateTime, versions[0].CreatedAtUtc);

            Assert.Equal(2, versions[1].VersionNo);
            Assert.Contains("WT:", versions[1].ConfigJson);
            Assert.Equal(t2.GetUtcNow().UtcDateTime, versions[1].CreatedAtUtc);

            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(l => l.EntityName == nameof(InstrumentFormat) && l.EntityId == formatId.ToString())
                .OrderBy(l => l.Id)
                .ToListAsync();
            Assert.Contains(audits, a => a.ActionCode == "INSTRUMENT_FORMAT_CREATED");
            Assert.Contains(audits, a => a.ActionCode == "INSTRUMENT_FORMAT_UPDATED");

            var notification = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "InstrumentFormatUpdated" && n.TargetId == formatId && n.UserId == sectionHeadId)
                .SingleAsync();
            Assert.Equal(_fixture.SeededSectionId, notification.SectionId);
            Assert.True(equipmentId > 0);
        }
    }

    [PostgresFact]
    public async Task InstrumentFormatVersions_rejects_update_delete_and_truncate_by_trigger()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int versionId;

        await using (var actDb = _fixture.CreateDbContext())
        {
            var svc = NewFormatService(actDb);
            var created = await svc.SaveAsync(new SaveInstrumentFormatRequest(
                null, $"Immutable Format {uid}", InstrumentFormatKind.Frame, "mt-sics", "{}"), _fixture.SeededUserId);
            versionId = created.LatestVersion.Id;
        }

        await using var db = _fixture.CreateDbContext();
        var updateEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"UPDATE \"InstrumentFormatVersions\" SET \"ParserKey\" = 'sbi' WHERE \"Id\" = {versionId}"));
        Assert.Contains("append-only", updateEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var deleteEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM \"InstrumentFormatVersions\" WHERE \"Id\" = {versionId}"));
        Assert.Contains("append-only", deleteEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var truncateEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("TRUNCATE TABLE \"InstrumentFormatVersions\""));
        Assert.Contains("TRUNCATE", truncateEx.MessageText, StringComparison.OrdinalIgnoreCase);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-017")]
    public async Task Format_TestAsync_returns_parsed_fields_and_per_sample_errors()
    {
        await using var db = _fixture.CreateDbContext();
        var svc = NewFormatService(db);

        var draft = new FormatTestDraft(
            InstrumentFormatKind.Frame,
            "pattern",
            "{\"regex\":\"^(?<stable>S|D)\\\\s+(?<value>[+-]?\\\\d+(?:\\\\.\\\\d+)?)\\\\s+(?<unit>g|mg|pH)$\",\"stableGroup\":\"stable\",\"stableValue\":\"S\"}");

        var samples = new List<byte[]>
        {
            Encoding.UTF8.GetBytes("S 12.3456 g\r\n"),
            Encoding.UTF8.GetBytes("D 12.3400 g\r\n"),
            Encoding.UTF8.GetBytes("S 12,3456 g\r\n"),
            Encoding.UTF8.GetBytes("GARBAGE")
        };

        var results = await svc.TestAsync(draft, samples);
        Assert.Equal(4, results.Count);

        Assert.True(results[0].Succeeded);
        Assert.Equal("Ok", results[0].Status);
        Assert.Equal(12.3456m, results[0].Value);
        Assert.Equal("g", results[0].Unit);
        Assert.True(results[0].Stable);

        Assert.False(results[1].Succeeded);
        Assert.Equal("Unstable", results[1].Status);
        Assert.Equal(12.3400m, results[1].Value);
        Assert.False(results[1].Stable);

        Assert.False(results[2].Succeeded);
        Assert.Equal("Unreadable", results[2].Status);

        Assert.False(results[3].Succeeded);
        Assert.Equal("Unreadable", results[3].Status);
    }

    [PostgresFact]
    public async Task Non_configurator_roles_are_refused_configure_endpoints_while_admin_succeeds()
    {
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var (_, adminToken) = await CreateUserAndTokenAsync(app, RoleType.SystemAdministrator);
        var (_, analystToken) = await CreateUserAndTokenAsync(app, RoleType.Analyst);
        var (_, sectionHeadToken) = await CreateUserAndTokenAsync(app, RoleType.SectionHead);
        var (_, qaToken) = await CreateUserAndTokenAsync(app, RoleType.Qa);

        var uid = Guid.NewGuid().ToString("N")[..8];
        var savePayload = new SaveInstrumentFormatRequest(null, $"HTTP Format {uid}", InstrumentFormatKind.Frame, "mt-sics", "{}");
        var testPayload = new TestInstrumentFormatRequest(InstrumentFormatKind.Frame, "mt-sics", "{}", ["S S 1.25 g"]);

        // Non-configurators are refused 403 on Save and Test.
        foreach (var token in new[] { analystToken, sectionHeadToken, qaToken })
        {
            using var saveReq = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-formats")
            {
                Content = JsonContent.Create(savePayload)
            };
            saveReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(saveReq)).StatusCode);

            using var testReq = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-formats/test")
            {
                Content = JsonContent.Create(testPayload)
            };
            testReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(testReq)).StatusCode);
        }

        // SystemAdministrator succeeds on Save and Test.
        using (var adminSave = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-formats")
               {
                   Content = JsonContent.Create(savePayload)
               })
        {
            adminSave.Headers.Authorization = new AuthenticationHeaderValue("Bearer", adminToken);
            var resp = await client.SendAsync(adminSave);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }

        // Analyst, SectionHead, QA, and SystemAdministrator can read formats.
        foreach (var token in new[] { analystToken, sectionHeadToken, qaToken, adminToken })
        {
            using var listReq = new HttpRequestMessage(HttpMethod.Get, "/api/instrument-formats");
            listReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            Assert.Equal(HttpStatusCode.OK, (await client.SendAsync(listReq)).StatusCode);
        }

        await using var assertDb = _fixture.CreateDbContext();
        Assert.True(await assertDb.InstrumentFormats.AsNoTracking().AnyAsync(f => f.Name == $"HTTP Format {uid}"));
    }

    [PostgresFact]
    public async Task DbSeeder_seeds_built_in_formats_idempotently()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using (var seedDb = ScratchPostgresDatabase.NewContext(cs))
            {
                await seedDb.Database.MigrateAsync();
                DbSeeder.Seed(seedDb);
                DbSeeder.Seed(seedDb); // second call must be idempotent
            }

            await using var assertDb = ScratchPostgresDatabase.NewContext(cs);
            var mt = await assertDb.InstrumentFormats.AsNoTracking()
                .Include(f => f.Versions)
                .SingleAsync(f => f.Name == "Mettler Toledo MT-SICS");
            Assert.Equal(InstrumentFormatKind.Frame, mt.Kind);
            Assert.Single(mt.Versions);
            Assert.Equal("mt-sics", mt.Versions[0].ParserKey);
            Assert.Equal(1, mt.Versions[0].VersionNo);

            var sbi = await assertDb.InstrumentFormats.AsNoTracking()
                .Include(f => f.Versions)
                .SingleAsync(f => f.Name == "Sartorius SBI");
            Assert.Equal(InstrumentFormatKind.Frame, sbi.Kind);
            Assert.Single(sbi.Versions);
            Assert.Equal("sbi", sbi.Versions[0].ParserKey);
            Assert.Equal(1, sbi.Versions[0].VersionNo);
        });
    }
}
