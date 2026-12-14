using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class AgentFramePostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private readonly PostgresTestFixture _fixture;

    public AgentFramePostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _now;
        public MutableTimeProvider(DateTimeOffset initial) => _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void SetUtcNow(DateTimeOffset now) => _now = now;
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync(
        TimeProvider clock,
        params (string Key, string Value)[] extraConfig)
    {
        var cs = _fixture.TestConnectionString;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();

        var settings = new Dictionary<string, string?>
        {
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        };
        foreach (var (k, v) in extraConfig)
            settings[k] = v;

        builder.Configuration.AddInMemoryCollection(settings);

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);

        // Replace TimeProvider + ILabClock with deterministic test clock.
        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.Replace(ServiceDescriptor.Singleton<ILabClock>(
            _ => new LabClock(clock, TimeZoneInfo.Utc)));

        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAgentAuthentication();
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(InstrumentIngestController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseMicroLimsAgentPreAuthThrottle();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private async Task<int> SeedBalanceWithMtSicsAsync(int? sectionId = null)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var targetSectionId = sectionId ?? _fixture.SeededSectionId;

        await using var arrangeDb = _fixture.CreateDbContext();
        var format = new InstrumentFormat
        {
            Name = $"Fmt-agent-{uid}",
            Kind = InstrumentFormatKind.Frame,
            IsActive = true,
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        };
        format.Versions.Add(new InstrumentFormatVersion
        {
            VersionNo = 1,
            ParserKey = "mt-sics",
            ConfigJson = "{}",
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        });
        arrangeDb.InstrumentFormats.Add(format);
        await arrangeDb.SaveChangesAsync();

        var eq = new Equipment
        {
            Name = $"Balance {uid}",
            Code = $"BAL-{uid}",
            Type = EquipmentType.Balance,
            SectionId = targetSectionId,
            InstrumentFormatId = format.Id
        };
        arrangeDb.Equipment.Add(eq);
        await arrangeDb.SaveChangesAsync();
        return eq.Id;
    }

    private async Task<(int AgentId, string AgentCode, string PlainKey)> SeedAgentAsync(
        int primaryEquipmentId,
        int sectionId,
        DateTime createdAt,
        params int[] linkedEquipmentIds)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var code = $"AGT-{uid}";
        var plainKey = $"lims_agent_{code}_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        await using var arrangeDb = _fixture.CreateDbContext();
        var agent = new InstrumentAgent
        {
            Code = code,
            Name = $"Agent {uid}",
            EquipmentId = primaryEquipmentId,
            SectionId = sectionId,
            TimeZoneId = "UTC",
            KeyHash = InstrumentAgentService.HashKey(plainKey),
            KeyPrefix = "aaaaaaaa",
            IsActive = true,
            CreatedAt = createdAt,
            CreatedByUserId = _fixture.SeededUserId
        };
        arrangeDb.InstrumentAgents.Add(agent);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.InstrumentAgentEquipments.Add(new InstrumentAgentEquipment
        {
            InstrumentAgentId = agent.Id,
            EquipmentId = primaryEquipmentId,
            AddedAtUtc = createdAt,
            AddedByUserId = _fixture.SeededUserId
        });

        foreach (var eqId in linkedEquipmentIds)
        {
            arrangeDb.InstrumentAgentEquipments.Add(new InstrumentAgentEquipment
            {
                InstrumentAgentId = agent.Id,
                EquipmentId = eqId,
                AddedAtUtc = createdAt,
                AddedByUserId = _fixture.SeededUserId
            });
        }
        await arrangeDb.SaveChangesAsync();

        return (agent.Id, code, plainKey);
    }

    private async Task<int> SeedUserAsync(RoleType roleType, int departmentId, int sectionId)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var roleId = await arrangeDb.Roles.AsNoTracking()
            .Where(r => r.Type == roleType)
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            FullName = $"Test {roleType} {uid}",
            Username = $"agt_{roleType}_{uid}".ToLowerInvariant(),
            PasswordHash = TestPasswords.Hash("AgentHealthTest1!"),
            RoleId = roleId,
            IsActive = true
        };
        arrangeDb.Users.Add(user);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = user.Id,
            DepartmentId = departmentId,
            SectionId = sectionId
        });
        await arrangeDb.SaveChangesAsync();
        return user.Id;
    }

    [PostgresFact]
    public async Task Agent_frame_for_linked_secondary_equipment_succeeds_and_unlinked_equipment_is_refused()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 11, 28, 9, 0, 0, TimeSpan.Zero));
        var primaryEqId = await SeedBalanceWithMtSicsAsync();
        var secondaryEqId = await SeedBalanceWithMtSicsAsync();
        var unlinkedEqId = await SeedBalanceWithMtSicsAsync();
        var (agentId, agentCode, plainKey) = await SeedAgentAsync(primaryEqId, _fixture.SeededSectionId, clock.GetUtcNow().UtcDateTime, secondaryEqId);

        var (app, client) = await StartHostAsync(clock);
        await using var _ = app;

        var rawBytes = Encoding.ASCII.GetBytes("S S   14.2500 g\r\n");
        var expectedSha = Convert.ToHexString(SHA256.HashData(rawBytes)).ToLowerInvariant();

        // Linked secondary equipment succeeds via POST api/instrument-ingest/frame
        using (var req = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-ingest/frame")
        {
            Content = JsonContent.Create(new
            {
                equipmentId = secondaryEqId,
                frameBase64 = Convert.ToBase64String(rawBytes)
            })
        })
        {
            req.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, plainKey);
            var resp = await client.SendAsync(req);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

            using var json = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            var data = json.RootElement.GetProperty("data");
            Assert.Equal(secondaryEqId, data.GetProperty("equipmentId").GetInt32());
            Assert.Equal(14.2500m, data.GetProperty("value").GetDecimal());
            Assert.Equal(expectedSha, data.GetProperty("rawSha256").GetString());
        }

        // Unlinked equipment is refused
        using (var badReq = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-ingest/frame")
        {
            Content = JsonContent.Create(new
            {
                equipmentId = unlinkedEqId,
                frameText = "S S   1.0000 g\r\n"
            })
        })
        {
            badReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, plainKey);
            var badResp = await client.SendAsync(badReq);
            Assert.Equal(HttpStatusCode.BadRequest, badResp.StatusCode);
            var body = await badResp.Content.ReadAsStringAsync();
            Assert.Contains(MessageCodes.InstrumentReadingAgentEquipmentNotLinked, body);
        }

        // Human JWT on agent endpoints is refused (401)
        var humanToken = new JwtTokenService(JwtSigningKey, "MicroLIMS", "MicroLIMS.Client", TimeSpan.FromMinutes(15))
            .IssueToken(_fixture.SeededUserId.ToString(), "Analyst");
        using (var jwtReq = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-ingest/frame")
        {
            Content = JsonContent.Create(new { equipmentId = secondaryEqId, frameText = "S S 1.0 g\r\n" })
        })
        {
            jwtReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", humanToken);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(jwtReq)).StatusCode);
        }

        await using var assertDb = _fixture.CreateDbContext();
        var reading = await assertDb.InstrumentReadings.AsNoTracking()
            .SingleAsync(r => r.EquipmentId == secondaryEqId);
        Assert.Equal(InstrumentRoute.Agent, reading.Route);
        Assert.Equal(agentId, reading.AgentId);
        Assert.Null(reading.SubmittedByUserId);
        Assert.Equal(expectedSha, reading.RawSha256);

        Assert.False(await assertDb.InstrumentReadings.AsNoTracking().AnyAsync(r => r.EquipmentId == unlinkedEqId));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.ActionCode == "INSTRUMENT_READING_SUBMITTED" && a.EntityId == reading.Id.ToString());
        Assert.Equal(ActorType.System, audit.ActorType);
        Assert.Equal($"InstrumentAgent:{agentCode}", audit.SystemProcessName);
        Assert.Null(audit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Heartbeat_updates_last_seen_immediately_and_computes_online_late_offline_from_lab_clock()
    {
        var t0 = new DateTimeOffset(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);
        var clock = new MutableTimeProvider(t0);
        var eqId = await SeedBalanceWithMtSicsAsync();
        var (agentId, agentCode, plainKey) = await SeedAgentAsync(eqId, _fixture.SeededSectionId, t0.UtcDateTime);

        var (app, client) = await StartHostAsync(clock, ("Instruments:AgentLateThresholdMinutes", "5"));
        await using var _ = app;

        // First heartbeat at t0
        using (var hb1 = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-ingest/heartbeat"))
        {
            hb1.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, plainKey);
            var resp1 = await client.SendAsync(hb1);
            Assert.Equal(HttpStatusCode.OK, resp1.StatusCode);
            using var json1 = JsonDocument.Parse(await resp1.Content.ReadAsStringAsync());
            var data1 = json1.RootElement.GetProperty("data");
            Assert.Equal(agentCode, data1.GetProperty("agentCode").GetString());
            Assert.Equal("Online", data1.GetProperty("health").GetString());
        }

        // Second heartbeat 20 seconds later (within the 1-minute auth throttle!) still updates LastSeenAt immediately.
        var t20s = t0.AddSeconds(20);
        clock.SetUtcNow(t20s);
        using (var hb2 = new HttpRequestMessage(HttpMethod.Post, "/api/instrument-ingest/heartbeat"))
        {
            hb2.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, plainKey);
            var resp2 = await client.SendAsync(hb2);
            Assert.Equal(HttpStatusCode.OK, resp2.StatusCode);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var agent = await assertDb.InstrumentAgents.AsNoTracking().SingleAsync(a => a.Id == agentId);
            Assert.Equal(t20s.UtcDateTime, agent.LastSeenAt);
        }

        // Verify Online (<= 5 min), Late (> 5 min and <= 15 min), Offline (> 15 min) from ILabClock
        await using (var actDb = _fixture.CreateDbContext())
        {
            Assert.Equal(InstrumentAgentHealth.Online, InstrumentHealthService.ComputeHealth(true, t20s.UtcDateTime, t20s.AddMinutes(5).UtcDateTime, 5));
            Assert.Equal(InstrumentAgentHealth.Late, InstrumentHealthService.ComputeHealth(true, t20s.UtcDateTime, t20s.AddMinutes(6).UtcDateTime, 5));
            Assert.Equal(InstrumentAgentHealth.Late, InstrumentHealthService.ComputeHealth(true, t20s.UtcDateTime, t20s.AddMinutes(15).UtcDateTime, 5));
            Assert.Equal(InstrumentAgentHealth.Offline, InstrumentHealthService.ComputeHealth(true, t20s.UtcDateTime, t20s.AddMinutes(16).UtcDateTime, 5));
            Assert.Equal(InstrumentAgentHealth.NeverSeen, InstrumentHealthService.ComputeHealth(true, null, t20s.UtcDateTime, 5));
            Assert.Equal(InstrumentAgentHealth.Revoked, InstrumentHealthService.ComputeHealth(false, t20s.UtcDateTime, t20s.UtcDateTime, 5));
            Assert.NotNull(actDb);
        }
    }

    [PostgresFact]
    public async Task CheckAndNotifyAsync_notifies_section_head_and_admin_once_per_state_change()
    {
        var t0 = new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero);
        var clock = new MutableTimeProvider(t0);

        // Seed a second section with its own equipment linked to the same agent
        int otherDeptId;
        int otherSectionId;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var uid = Guid.NewGuid().ToString("N")[..8];
            var dept = new DocumentDepartment { Name = $"Agent Dept {uid}", Code = $"AD-{uid}".ToUpperInvariant(), IsActive = true };
            arrangeDb.DocumentDepartments.Add(dept);
            await arrangeDb.SaveChangesAsync();
            var sec = new DocumentSection { Name = $"Agent Sec {uid}", Code = $"AS-{uid}".ToUpperInvariant(), DepartmentId = dept.Id, IsActive = true };
            arrangeDb.DocumentSections.Add(sec);
            await arrangeDb.SaveChangesAsync();
            otherDeptId = dept.Id;
            otherSectionId = sec.Id;
        }

        var primaryEqId = await SeedBalanceWithMtSicsAsync(_fixture.SeededSectionId);
        var secondaryEqId = await SeedBalanceWithMtSicsAsync(otherSectionId);
        var (agentId, agentCode, _) = await SeedAgentAsync(primaryEqId, _fixture.SeededSectionId, t0.UtcDateTime, secondaryEqId);

        var adminId = await SeedUserAsync(RoleType.SystemAdministrator, _fixture.SeededDepartmentId, _fixture.SeededSectionId);
        var primaryHeadId = await SeedUserAsync(RoleType.SectionHead, _fixture.SeededDepartmentId, _fixture.SeededSectionId);
        var secondaryHeadId = await SeedUserAsync(RoleType.SectionHead, otherDeptId, otherSectionId);

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var agent = await arrangeDb.InstrumentAgents.SingleAsync(a => a.Id == agentId);
            agent.LastSeenAt = t0.UtcDateTime;
            await arrangeDb.SaveChangesAsync();
        }

        // Helper to invoke CheckAndNotifyAsync at the current clock instant
        async Task<int> SweepAsync()
        {
            await using var actDb = _fixture.CreateDbContext(clock);
            var labClock = new LabClock(clock, TimeZoneInfo.Utc);
            var publisher = new NotificationPublisher(actDb, clock, null, labClock);
            var recipients = new NotificationRecipients(actDb, new SegregationOfDutiesGuard(actDb));
            var svc = new InstrumentHealthService(actDb, labClock, notifications: publisher, recipients: recipients);
            return await svc.CheckAndNotifyAsync();
        }

        // At t0 + 4 min -> Online: 0 notifications for this agent
        clock.SetUtcNow(t0.AddMinutes(4));
        await SweepAsync();
        await using (var assertDb = _fixture.CreateDbContext())
        {
            Assert.Empty(await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.TargetType == "instrument-agent" && n.TargetId == agentId)
                .ToListAsync());
        }

        // At t0 + 6 min -> Late: notifies Admin + both Section Heads once
        clock.SetUtcNow(t0.AddMinutes(6));
        await SweepAsync();

        // Sweep again at t0 + 8 min (same outage, same LastSeenAt) -> NO duplicate notifications!
        clock.SetUtcNow(t0.AddMinutes(8));
        await SweepAsync();

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var lateNotes = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.TargetType == "instrument-agent" && n.TargetId == agentId && n.Type == "InstrumentAgentLate")
                .ToListAsync();
            Assert.Equal(1, lateNotes.Count(n => n.UserId == adminId));
            Assert.Equal(1, lateNotes.Count(n => n.UserId == primaryHeadId));
            Assert.Equal(1, lateNotes.Count(n => n.UserId == secondaryHeadId));
            Assert.All(lateNotes, n => Assert.Contains(agentCode, n.Message));
        }

        // New heartbeat at t0 + 20 min, then another Late outage at t0 + 26 min -> sends 2nd notification!
        var tHeartbeat = t0.AddMinutes(20);
        clock.SetUtcNow(tHeartbeat);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var labClock = new LabClock(clock, TimeZoneInfo.Utc);
            var svc = new InstrumentHealthService(actDb, labClock);
            await svc.RecordHeartbeatAsync(agentId);
        }

        clock.SetUtcNow(tHeartbeat.AddMinutes(6));
        await SweepAsync();

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var lateNotes = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.TargetType == "instrument-agent" && n.TargetId == agentId && n.Type == "InstrumentAgentLate")
                .ToListAsync();
            Assert.Equal(2, lateNotes.Count(n => n.UserId == adminId));
            Assert.Equal(2, lateNotes.Count(n => n.UserId == primaryHeadId));
            Assert.Equal(2, lateNotes.Count(n => n.UserId == secondaryHeadId));
        }
    }
}
