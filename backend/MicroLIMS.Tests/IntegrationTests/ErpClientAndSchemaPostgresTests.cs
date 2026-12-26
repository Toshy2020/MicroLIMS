using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Controllers.Erp;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Attributes;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Test-host only: probes for ClientKey policies ("ErpClient" and "ServiceAccountClient")
// and for AuditMiddleware system-process attribution on ClientKey writes.
[ApiController]
[Route("api/test-client-probe")]
public class TestClientProbeController : ControllerBase
{
    [HttpGet("erp")]
    [Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ErpPolicy)]
    public IActionResult Erp() => Ok(new
    {
        clientId = User.FindFirst(ClientKeyDefaults.ClientIdClaim)?.Value,
        clientCode = User.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value,
        clientKind = User.FindFirst(ClientKeyDefaults.ClientKindClaim)?.Value,
        hasNameIdentifier = User.FindFirst(ClaimTypes.NameIdentifier) is not null
    });

    [HttpGet("service")]
    [Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ServiceAccountPolicy)]
    public IActionResult Service() => Ok(new
    {
        clientId = User.FindFirst(ClientKeyDefaults.ClientIdClaim)?.Value,
        clientCode = User.FindFirst(ClientKeyDefaults.ClientCodeClaim)?.Value,
        clientKind = User.FindFirst(ClientKeyDefaults.ClientKindClaim)?.Value,
        hasNameIdentifier = User.FindFirst(ClaimTypes.NameIdentifier) is not null
    });

    [HttpPost("erp-write")]
    [Authorize(AuthenticationSchemes = ClientKeyDefaults.Scheme, Policy = ClientKeyDefaults.ErpPolicy)]
    public async Task<IActionResult> ErpWrite([FromServices] IMicroLimsDbContext db, [FromBody] string name, CancellationToken ct)
    {
        var dept = new Department { Name = name, IsActive = true };
        db.Departments.Add(dept);
        await db.SaveChangesAsync(ct);
        return Ok(new { dept.Id });
    }
}

[Collection("PostgresDatabaseCollection")]
public class ErpClientAndSchemaPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private static readonly DateTimeOffset T0 = new(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);

    private readonly PostgresTestFixture _fixture;

    public ErpClientAndSchemaPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    internal sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _now;
        public MutableTimeProvider(DateTimeOffset initial) => _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void SetUtcNow(DateTimeOffset now) => _now = now;
    }

    private static IntegrationClientService NewClientService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, new AuditEventService(db, new DatabaseSequenceHelper(db), clock), new LabClock(clock, TimeZoneInfo.Utc));

    internal async Task<(WebApplication App, HttpClient Client)> StartHostAsync(
        TimeProvider clock,
        Action<WebApplication>? configure = null,
        Action<IServiceCollection>? configureServices = null)
    {
        var cs = _fixture.TestConnectionString!;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Logging:EventLog:LogLevel:Default"] = "None",
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs,
            // Off: the background sender would pick up the messages these tests queue and inspect.
            ["Webhooks:Enabled"] = "false"
        });

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);

        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.Replace(ServiceDescriptor.Singleton<ILabClock>(_ => new LabClock(clock, TimeZoneInfo.Utc)));

        builder.Services.AddMicroLimsJwtAuthentication(jwtSettings);
        builder.Services.AddMicroLimsAgentAuthentication();
        builder.Services.AddMicroLimsClientAuthentication();
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options =>
            {
                options.Filters.Add<ValidationFilter>();
                options.Filters.Add<MustChangePasswordFilter>();
            })
            .AddApplicationPart(typeof(IntegrationClientsController).Assembly)
            .AddApplicationPart(typeof(TestClientProbeController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));
        configureServices?.Invoke(builder.Services);

        var app = builder.Build();
        app.UseMicroLimsEarlyPipeline();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();
        configure?.Invoke(app);

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    internal async Task<string> IssueTokenForRoleAsync(WebApplication app, RoleType roleType)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int roleId;
        int permVersion;
        int userId;
        string roleName;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            // Never mutate or attach test users to shared seeded system roles; create an isolated role per test.
            var role = new Role
            {
                Name = $"ERP-{roleType}-{uid}",
                Type = roleType,
                IsSystemRole = false,
                IsActive = true
            };
            arrangeDb.Roles.Add(role);
            await arrangeDb.SaveChangesAsync();

            var codesToGrant = roleType switch
            {
                RoleType.SystemAdministrator => PermissionConstants.SystemAdministratorGrants,
                RoleType.SectionHead => [PermissionConstants.CustomersManage],
                RoleType.Qa => PermissionConstants.QaGrants.Where(c => c != PermissionConstants.AccessReviewSign),
                _ => Array.Empty<string>()
            };
            if (codesToGrant.Any())
            {
                var permIds = await arrangeDb.Permissions
                    .Where(p => codesToGrant.Contains(p.Code))
                    .Select(p => p.Id)
                    .ToListAsync();
                foreach (var permId in permIds)
                    arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
                await arrangeDb.SaveChangesAsync();
            }

            roleId = role.Id;
            roleName = role.Type.ToString();
            permVersion = role.PermissionVersion;

            var user = new User
            {
                FullName = $"Test {roleType} {uid}",
                Username = $"erp_{roleType}_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("ErpTest123!"),
                RoleId = roleId,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();
            userId = user.Id;
        }

        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(roleId);
        var tokenService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return tokenService.IssueToken(userId.ToString(), roleName, perms, roleId, permVersion);
    }

    internal static async Task<HttpResponseMessage> SendAsync(
        HttpClient client, HttpMethod method, string path, string? apiKey = null, string? bearer = null, object? body = null, uint? ifMatch = null)
    {
        using var req = new HttpRequestMessage(method, path);
        if (apiKey is not null) req.Headers.TryAddWithoutValidation(ClientKeyDefaults.HeaderName, apiKey);
        if (bearer is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        if (ifMatch is uint version) req.Headers.IfMatch.Add(new EntityTagHeaderValue($"\"{version}\""));
        if (body is not null) req.Content = JsonContent.Create(body);
        return await client.SendAsync(req);
    }

    [PostgresFact]
    public async Task Register_returns_key_once_persists_hash_only_and_redacts_audit()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var code = $"SAP_REG_{uid}";
        var clock = new MutableTimeProvider(T0);

        IntegrationClientDto dto;
        string plainKey;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var service = NewClientService(actDb, clock);
            (dto, plainKey) = await service.RegisterAsync(code, "SAP PI Production", IntegrationClientKind.Erp, _fixture.SeededUserId);

            // Duplicate code must be rejected.
            var dup = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RegisterAsync(code.ToLowerInvariant(), "Duplicate", IntegrationClientKind.Erp, _fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpClientDuplicateCode, dup.Code);
        }

        Assert.StartsWith($"lims_client_{code}_", plainKey, StringComparison.Ordinal);
        Assert.Null(typeof(IntegrationClient).GetProperty("KeyHash"));
        Assert.Null(typeof(IntegrationClient).GetProperty("KeyPrefix"));

        await using var assertDb = _fixture.CreateDbContext();
        var client = await assertDb.IntegrationClients.AsNoTracking()
            .Include(c => c.Keys)
            .SingleAsync(c => c.Id == dto.Id);
        Assert.Equal(code, client.Code);
        Assert.Equal(IntegrationClientKind.Erp, client.Kind);
        Assert.True(client.IsActive);
        Assert.Equal(T0.UtcDateTime, client.CreatedAtUtc);

        var keyRow = Assert.Single(client.Keys);
        var expectedHash = IntegrationClientService.HashKey(plainKey);
        Assert.Equal(expectedHash, keyRow.KeyHash);
        Assert.DoesNotContain(plainKey, keyRow.KeyHash, StringComparison.Ordinal);
        Assert.DoesNotContain(plainKey, keyRow.KeyPrefix, StringComparison.Ordinal);

        // GMP triad: automatic Create audit + explicit Security event, with KeyHash redacted.
        var keyCreateAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationClientKey)
                           && a.EntityId == keyRow.Id.ToString()
                           && a.Action == "Create");
        Assert.Equal(_fixture.SeededUserId, keyCreateAudit.UserId);
        Assert.Contains($"\"KeyHash\":\"{AuditRedactedAttribute.RedactedValue}\"", keyCreateAudit.NewValue);
        Assert.DoesNotContain(expectedHash, keyCreateAudit.NewValue);
        Assert.DoesNotContain(plainKey, keyCreateAudit.NewValue);

        var explicitAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationClient)
                           && a.EntityId == client.Id.ToString()
                           && a.Action == "INTEGRATION_CLIENT_REGISTERED");
        Assert.Equal(AuditActionCategory.Security, explicitAudit.ActionCategory);
        Assert.Equal(_fixture.SeededUserId, explicitAudit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-001")]
    public async Task Rotate_with_overlap_keeps_old_key_until_ValidUntilUtc_and_zero_overlap_revokes_immediately()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);

        int clientId;
        string key1;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var (client, plain) = await NewClientService(arrangeDb, clock)
                .RegisterAsync($"SAP_ROT_{uid}", "SAP Rotate", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            key1 = plain;
        }

        string key2;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var service = NewClientService(actDb, clock);
            // Stale ExpectedVersion must throw concurrency exception.
            actDb.ExpectedVersion = 0;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                service.RotateKeyAsync(clientId, 30, _fixture.SeededUserId));
            actDb.ExpectedVersion = null;

            (_, key2) = await service.RotateKeyAsync(clientId, overlapMinutes: 30, _fixture.SeededUserId);
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;

        // Before overlap expires (+29 min): both old and new keys work.
        clock.SetUtcNow(T0.AddMinutes(29));
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key1)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key2)).StatusCode);

        // Once ValidUntilUtc is reached (+30 min): old key returns 401; new key still works.
        clock.SetUtcNow(T0.AddMinutes(30));
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key1)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key2)).StatusCode);

        // Rotate with 0 overlap: key2 is immediately revoked and key3 works.
        string key3;
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            (_, key3) = await NewClientService(actDb2, clock).RotateKeyAsync(clientId, overlapMinutes: 0, _fixture.SeededUserId);
        }

        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key2)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key3)).StatusCode);

        await using var assertDb = _fixture.CreateDbContext();
        var keys = await assertDb.IntegrationClientKeys.AsNoTracking()
            .Where(k => k.ClientId == clientId)
            .OrderBy(k => k.Id)
            .ToListAsync();
        Assert.Equal(3, keys.Count);
        Assert.Equal(T0.AddMinutes(30).UtcDateTime, keys[0].ValidUntilUtc);
        Assert.NotNull(keys[1].RevokedAtUtc);
        Assert.Null(keys[2].RevokedAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-001")]
    public async Task Revoked_key_and_revoked_client_return_401_and_record_security_event_without_secret()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);

        int clientId;
        int key1Id;
        string key1;
        string key2;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var service = NewClientService(arrangeDb, clock);
            var (client, p1) = await service.RegisterAsync($"SAP_REV_{uid}", "SAP Revoke", IntegrationClientKind.Erp, _fixture.SeededUserId);
            clientId = client.Id;
            key1Id = client.Keys.Single().Id;
            key1 = p1;
            (_, key2) = await service.RotateKeyAsync(clientId, overlapMinutes: 60, _fixture.SeededUserId);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var service = NewClientService(actDb, clock);
            var blank = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RevokeKeyAsync(clientId, key1Id, "   ", _fixture.SeededUserId));
            Assert.Equal(MessageCodes.ErpClientRevokeReasonRequired, blank.Code);

            await service.RevokeKeyAsync(clientId, key1Id, "Key compromised", _fixture.SeededUserId);
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;

        long maxSecurityIdBefore;
        await using (var preAssertDb = _fixture.CreateDbContext())
        {
            maxSecurityIdBefore = await preAssertDb.SecurityAuditEvents.AsNoTracking().MaxAsync(e => (long?)e.Id) ?? 0;
        }

        // Revoked key1 fails with 401; key2 still works.
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key1)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key2)).StatusCode);

        // Revoking client immediately invalidates remaining key2.
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            await NewClientService(actDb2, clock).RevokeClientAsync(clientId, "Decommissioned interface", _fixture.SeededUserId);
        }

        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", key2)).StatusCode);

        await using var assertDb = _fixture.CreateDbContext();
        var events = await assertDb.SecurityAuditEvents.AsNoTracking()
            .Where(e => e.Id > maxSecurityIdBefore && e.EventCode == SecurityEventCodes.ClientAuthFailed)
            .OrderBy(e => e.Id)
            .ToListAsync();
        Assert.Equal(2, events.Count);
        Assert.All(events, e =>
        {
            Assert.Equal(SecurityEventOutcome.Failure, e.Outcome);
            Assert.Contains($"SAP_REV_{uid}", e.Metadata);
            var combined = string.Join('|', e.Reason, e.Metadata, e.RequestPath, e.UserAgent);
            Assert.DoesNotContain(key1, combined);
            Assert.DoesNotContain(key2, combined);
            Assert.DoesNotContain(IntegrationClientService.HashKey(key1), combined);
            Assert.DoesNotContain(IntegrationClientService.HashKey(key2), combined);
        });

        var clientRow = await assertDb.IntegrationClients.AsNoTracking().Include(c => c.Keys).SingleAsync(c => c.Id == clientId);
        Assert.False(clientRow.IsActive);
        Assert.Equal("Decommissioned interface", clientRow.RevokeReason);
        Assert.All(clientRow.Keys, k => Assert.NotNull(k.RevokedAtUtc));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-001")]
    public async Task Client_policies_isolate_Erp_ServiceAccount_and_JWT_and_audit_middleware_attributes_client()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);

        int erpId;
        string erpCode = $"ERP_POL_{uid}";
        string erpKey;
        string svcKey;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var service = NewClientService(arrangeDb, clock);
            var (erp, pErp) = await service.RegisterAsync(erpCode, "ERP Client", IntegrationClientKind.Erp, _fixture.SeededUserId);
            var svcAccount = new IntegrationClient
            {
                Code = $"SVC_POL_{uid}",
                Name = "Service Client",
                Kind = IntegrationClientKind.ServiceAccount,
                AccountType = ServiceAccountType.Internal,
                IsActive = true,
                CreatedAtUtc = T0.UtcDateTime,
                CreatedByUserId = _fixture.SeededUserId
            };
            var (pSvc, svcPrefix) = IntegrationClientService.NewKey(svcAccount.Code);
            svcAccount.Keys.Add(new IntegrationClientKey
            {
                Client = svcAccount,
                KeyHash = IntegrationClientService.HashKey(pSvc),
                KeyPrefix = svcPrefix,
                CreatedAtUtc = T0.UtcDateTime,
                CreatedByUserId = _fixture.SeededUserId
            });
            arrangeDb.IntegrationClients.Add(svcAccount);
            await arrangeDb.SaveChangesAsync();
            erpId = erp.Id;
            erpKey = pErp;
            svcKey = pSvc;
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;
        var adminJwt = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);

        // Erp key passes ErpClient (200) and gets 403 on ServiceAccountClient.
        var erpResp = await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", apiKey: erpKey);
        Assert.Equal(HttpStatusCode.OK, erpResp.StatusCode);
        var erpBody = await erpResp.Content.ReadAsStringAsync();
        Assert.Contains($"\"clientCode\":\"{erpCode}\"", erpBody);
        Assert.Contains("\"clientKind\":\"Erp\"", erpBody);
        Assert.Contains("\"hasNameIdentifier\":false", erpBody);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/service", apiKey: erpKey)).StatusCode);

        // ServiceAccount key passes ServiceAccountClient (200) and gets 403 on ErpClient.
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/service", apiKey: svcKey)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", apiKey: svcKey)).StatusCode);

        // Human JWT fails both ClientKey policies (401/403); ClientKey fails JWT endpoint (401).
        var jwtOnErp = await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", bearer: adminJwt);
        Assert.True(jwtOnErp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden, $"was {jwtOnErp.StatusCode}");
        var jwtOnSvc = await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/service", bearer: adminJwt);
        Assert.True(jwtOnSvc.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden, $"was {jwtOnSvc.StatusCode}");
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/integration-clients", apiKey: erpKey)).StatusCode);

        // LastSeenAtUtc throttled to once per minute without GxP audit row; write attributed to IntegrationClient:{code}.
        int clientAuditCountBefore;
        await using (var preWriteDb = _fixture.CreateDbContext())
        {
            clientAuditCountBefore = await preWriteDb.AuditLogs.AsNoTracking()
                .CountAsync(a => a.EntityName == nameof(IntegrationClient) && a.EntityId == erpId.ToString());
        }

        clock.SetUtcNow(T0.AddSeconds(30));
        var deptName = $"ERP-Dept-{uid}";
        var writeResp = await SendAsync(http, HttpMethod.Post, "/api/test-client-probe/erp-write", apiKey: erpKey, body: deptName);
        Assert.Equal(HttpStatusCode.OK, writeResp.StatusCode);

        uint clientVersionBeforeTouch;
        await using (var midDb = _fixture.CreateDbContext())
        {
            var midClient = await midDb.IntegrationClients.AsNoTracking().SingleAsync(c => c.Id == erpId);
            clientVersionBeforeTouch = midClient.Version;
            var midKey = await midDb.IntegrationClientKeys.AsNoTracking().SingleAsync(k => k.ClientId == erpId);
            Assert.Equal(T0.UtcDateTime, midKey.LastSeenAtUtc); // 30s later did not update LastSeenAtUtc
        }

        // After 61 seconds, LastSeenAtUtc updates on IntegrationClientKey without bumping IntegrationClient.Version or writing a GxP audit row.
        clock.SetUtcNow(T0.AddSeconds(61));
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", apiKey: erpKey)).StatusCode);

        await using (var afterTouchDb = _fixture.CreateDbContext())
        {
            var erpRow = await afterTouchDb.IntegrationClients.AsNoTracking().SingleAsync(c => c.Id == erpId);
            Assert.Equal(clientVersionBeforeTouch, erpRow.Version);
            var erpKeyRow = await afterTouchDb.IntegrationClientKeys.AsNoTracking().SingleAsync(k => k.ClientId == erpId);
            Assert.Equal(T0.AddSeconds(61).UtcDateTime, erpKeyRow.LastSeenAtUtc);
            var clientAuditCountAfter = await afterTouchDb.AuditLogs.AsNoTracking()
                .CountAsync(a => a.EntityName == nameof(IntegrationClient) && a.EntityId == erpId.ToString());
            Assert.Equal(clientAuditCountBefore, clientAuditCountAfter);
        }

        // Admin rotate with the pre-touch If-Match version succeeds (not 409); stale version still gets 409.
        var staleRotateResp = await SendAsync(
            http, HttpMethod.Post, $"/api/integration-clients/{erpId}/rotate-key",
            bearer: adminJwt, body: new RotateIntegrationClientKeyRequest(5), ifMatch: clientVersionBeforeTouch + 99);
        Assert.Equal(HttpStatusCode.Conflict, staleRotateResp.StatusCode);

        var rotateResp = await SendAsync(
            http, HttpMethod.Post, $"/api/integration-clients/{erpId}/rotate-key",
            bearer: adminJwt, body: new RotateIntegrationClientKeyRequest(5), ifMatch: clientVersionBeforeTouch);
        Assert.Equal(HttpStatusCode.OK, rotateResp.StatusCode);

        await using var assertDb = _fixture.CreateDbContext();

        var dept = await assertDb.Departments.AsNoTracking().SingleAsync(d => d.Name == deptName);
        var deptAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Department) && a.EntityId == dept.Id.ToString() && a.Action == "Create");
        Assert.Null(deptAudit.UserId);
        Assert.Equal(ActorType.System, deptAudit.ActorType);
        Assert.Equal($"IntegrationClient:{erpCode}", deptAudit.SystemProcessName);
    }

    [PostgresFact]
    public async Task Inbox_and_outbox_unique_constraints_enforce_idempotency_at_database_level()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int clientAId;
        int clientBId;

        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var clientA = new IntegrationClient
            {
                Code = $"INB_A_{uid}", Name = "Client A", Kind = IntegrationClientKind.Erp,
                CreatedAtUtc = T0.UtcDateTime, CreatedByUserId = _fixture.SeededUserId
            };
            var clientB = new IntegrationClient
            {
                Code = $"INB_B_{uid}", Name = "Client B", Kind = IntegrationClientKind.Erp,
                CreatedAtUtc = T0.UtcDateTime, CreatedByUserId = _fixture.SeededUserId
            };
            arrangeDb.IntegrationClients.AddRange(clientA, clientB);
            await arrangeDb.SaveChangesAsync();
            clientAId = clientA.Id;
            clientBId = clientB.Id;

            arrangeDb.IntegrationInboxMessages.Add(new IntegrationInboxMessage
            {
                ClientId = clientAId,
                Transport = IntegrationTransport.Rest,
                ExternalMessageId = $"EXT-{uid}",
                Type = "InspectionLot",
                PayloadJson = "{}",
                ReceivedAtUtc = T0.UtcDateTime,
                Status = IntegrationInboxStatus.Received
            });
            await arrangeDb.SaveChangesAsync();
        }

        // Duplicate (ClientId, ExternalMessageId) fails at PostgreSQL unique index.
        await using (var actDb1 = _fixture.CreateDbContext())
        {
            actDb1.IntegrationInboxMessages.Add(new IntegrationInboxMessage
            {
                ClientId = clientAId,
                Transport = IntegrationTransport.Rest,
                ExternalMessageId = $"EXT-{uid}",
                Type = "InspectionLot",
                PayloadJson = "{}",
                ReceivedAtUtc = T0.UtcDateTime,
                Status = IntegrationInboxStatus.Received
            });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => actDb1.SaveChangesAsync());
            var pg = Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal("23505", pg.SqlState);
        }

        // Different client with same ExternalMessageId succeeds; null ClientId rows also allowed.
        await using (var actDb2 = _fixture.CreateDbContext())
        {
            actDb2.IntegrationInboxMessages.AddRange(
                new IntegrationInboxMessage
                {
                    ClientId = clientBId,
                    Transport = IntegrationTransport.Rest,
                    ExternalMessageId = $"EXT-{uid}",
                    Type = "InspectionLot",
                    PayloadJson = "{}",
                    ReceivedAtUtc = T0.UtcDateTime,
                    Status = IntegrationInboxStatus.Received
                },
                new IntegrationInboxMessage
                {
                    ClientId = null,
                    Transport = IntegrationTransport.File,
                    ExternalMessageId = $"FILE-{uid}",
                    Type = "MaterialMaster",
                    PayloadJson = "{}",
                    ReceivedAtUtc = T0.UtcDateTime,
                    Status = IntegrationInboxStatus.Received
                },
                new IntegrationInboxMessage
                {
                    ClientId = null,
                    Transport = IntegrationTransport.File,
                    ExternalMessageId = $"FILE-{uid}",
                    Type = "MaterialMaster",
                    PayloadJson = "{}",
                    ReceivedAtUtc = T0.UtcDateTime,
                    Status = IntegrationInboxStatus.Received
                });
            await actDb2.SaveChangesAsync();
        }

        // Outbox rejects duplicate MessageGuid at DB constraint level.
        var sharedGuid = Guid.NewGuid();
        await using (var actDb3 = _fixture.CreateDbContext())
        {
            actDb3.IntegrationOutboxMessages.Add(new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp,
                OrderingKey = $"LOT-{uid}",
                Type = "UsageDecision",
                InspectionLotNumber = $"LOT-{uid}",
                PayloadJson = "{}",
                MessageGuid = sharedGuid,
                Status = IntegrationOutboxStatus.Pending,
                NextAttemptAtUtc = T0.UtcDateTime,
                CreatedAtUtc = T0.UtcDateTime
            });
            await actDb3.SaveChangesAsync();
        }

        await using (var actDb4 = _fixture.CreateDbContext())
        {
            actDb4.IntegrationOutboxMessages.Add(new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Webhook,
                OrderingKey = $"SUB-{uid}",
                Type = "SampleApproved",
                PayloadJson = "{}",
                MessageGuid = sharedGuid,
                Status = IntegrationOutboxStatus.Pending,
                NextAttemptAtUtc = T0.UtcDateTime,
                CreatedAtUtc = T0.UtcDateTime
            });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => actDb4.SaveChangesAsync());
            var pg = Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal("23505", pg.SqlState);
        }
    }

    [PostgresFact]
    public async Task Erp_permissions_are_granted_to_expected_roles_and_controller_rejects_non_admins()
    {
        // Verify the real AddIntegrationMessaging migration grants on an upgraded database
        // that already has the built-in system roles before the migration runs.
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            await using (var preDb = ScratchPostgresDatabase.NewContext(cs))
            {
                await preDb.Database.MigrateAsync("20261128112833_AddInstrumentFormats");
                if (!await preDb.Roles.AnyAsync())
                {
                    preDb.Roles.AddRange(
                        new Role { Type = RoleType.SystemAdministrator, Name = "System Administrator", IsSystemRole = true, IsActive = true },
                        new Role { Type = RoleType.SectionHead, Name = "Section Head", IsSystemRole = true, IsActive = true },
                        new Role { Type = RoleType.Reviewer, Name = "Reviewer", IsSystemRole = true, IsActive = true },
                        new Role { Type = RoleType.Analyst, Name = "Analyst", IsSystemRole = true, IsActive = true },
                        new Role { Type = RoleType.QcManager, Name = "QC Manager", IsSystemRole = true, IsActive = true },
                        new Role { Type = RoleType.Qa, Name = "QA", IsSystemRole = true, IsActive = true });
                    await preDb.SaveChangesAsync();
                }
            }

            await using (var migrateDb = ScratchPostgresDatabase.NewContext(cs))
            {
                await migrateDb.Database.MigrateAsync();
            }

            await using var assertDb = ScratchPostgresDatabase.NewContext(cs);
            var perms = await assertDb.Permissions.AsNoTracking()
                .Where(p => p.Code == PermissionConstants.ErpConfigure
                         || p.Code == PermissionConstants.ErpMonitor
                         || p.Code == PermissionConstants.ErpApproveCorrection)
                .ToDictionaryAsync(p => p.Code);

            Assert.Equal(3, perms.Count);
            Assert.True(perms[PermissionConstants.ErpConfigure].IsEnforced);
            Assert.True(perms[PermissionConstants.ErpMonitor].IsEnforced);
            Assert.True(perms[PermissionConstants.ErpApproveCorrection].IsEnforced);

            async Task<List<string>> CodesForSystemRoleAsync(RoleType type) =>
                await assertDb.RolePermissions.AsNoTracking()
                    .Where(rp => rp.Role!.Type == type && rp.Role.IsSystemRole)
                    .Select(rp => rp.Permission!.Code)
                    .ToListAsync();

            var adminCodes = await CodesForSystemRoleAsync(RoleType.SystemAdministrator);
            Assert.Contains(PermissionConstants.ErpConfigure, adminCodes);
            Assert.Contains(PermissionConstants.ErpMonitor, adminCodes);
            Assert.DoesNotContain(PermissionConstants.ErpApproveCorrection, adminCodes);

            var qaCodes = await CodesForSystemRoleAsync(RoleType.Qa);
            Assert.Contains(PermissionConstants.ErpMonitor, qaCodes);
            Assert.Contains(PermissionConstants.ErpApproveCorrection, qaCodes);
            Assert.DoesNotContain(PermissionConstants.ErpConfigure, qaCodes);

            var sectionHeadCodes = await CodesForSystemRoleAsync(RoleType.SectionHead);
            Assert.Contains(PermissionConstants.ErpMonitor, sectionHeadCodes);
            Assert.DoesNotContain(PermissionConstants.ErpConfigure, sectionHeadCodes);
            Assert.DoesNotContain(PermissionConstants.ErpApproveCorrection, sectionHeadCodes);
        });

        var (app, http) = await StartHostAsync(new MutableTimeProvider(T0));
        await using var appHandle = app;

        var adminJwt = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var sectionHeadJwt = await IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var analystJwt = await IssueTokenForRoleAsync(app, RoleType.Analyst);
        var qaJwt = await IssueTokenForRoleAsync(app, RoleType.Qa);

        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/integration-clients", bearer: adminJwt)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/integration-clients", bearer: sectionHeadJwt)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/integration-clients", bearer: analystJwt)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(http, HttpMethod.Get, "/api/integration-clients", bearer: qaJwt)).StatusCode);

        var uid = Guid.NewGuid().ToString("N")[..8];
        var registerResp = await SendAsync(http, HttpMethod.Post, "/api/integration-clients", bearer: adminJwt,
            body: new RegisterIntegrationClientRequest($"CTRL_{uid}", "Controller Client", IntegrationClientKind.Erp));
        Assert.Equal(HttpStatusCode.OK, registerResp.StatusCode);

        var serviceAccountRefusal = await SendAsync(http, HttpMethod.Post, "/api/integration-clients", bearer: adminJwt,
            body: new RegisterIntegrationClientRequest($"CTRL_SA_{uid}", "Unclassified SA", IntegrationClientKind.ServiceAccount));
        Assert.Equal(HttpStatusCode.BadRequest, serviceAccountRefusal.StatusCode);
        var refusalBody = await serviceAccountRefusal.Content.ReadAsStringAsync();
        Assert.Contains(MessageCodes.PublicApiServiceAccountRequiresDedicatedEndpoint, refusalBody);

        var forbidPost = await SendAsync(http, HttpMethod.Post, "/api/integration-clients", bearer: qaJwt,
            body: new RegisterIntegrationClientRequest($"CTRL_NO_{uid}", "Blocked", IntegrationClientKind.Erp));
        Assert.Equal(HttpStatusCode.Forbidden, forbidPost.StatusCode);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-001")]
    public async Task Key_with_ExpiresAtUtc_succeeds_before_expiry_and_returns_401_at_expiry()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var clock = new MutableTimeProvider(T0);

        string expiringKey;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            (_, expiringKey) = await NewClientService(arrangeDb, clock).RegisterAsync(
                $"EXP_{uid}", "Expiring Client", IntegrationClientKind.Erp, _fixture.SeededUserId, expiresAtUtc: T0.AddHours(1).UtcDateTime);
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;

        clock.SetUtcNow(T0.AddMinutes(59));
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", apiKey: expiringKey)).StatusCode);

        clock.SetUtcNow(T0.AddHours(1));
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(http, HttpMethod.Get, "/api/test-client-probe/erp", apiKey: expiringKey)).StatusCode);
    }

    [PostgresFact]
    public async Task Mapping_deactivate_and_reactivate_check_permission_version_section_and_write_audit()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        var scenarios = new ActionGuardScenarios(_fixture);
        var sectionId = (await scenarios.SectionAsync()).Id;
        var clock = new MutableTimeProvider(T0);

        var targets = new List<(string Kind, int Id, string Entity, string Audit)>();
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var plant = new ErpPlantMapping { Plant = $"P{uid}", SectionId = sectionId, IsActive = true };
            var category = new ErpCategoryMapping { SapCategory = $"C{uid}", SampleCategory = SampleCategory.RawMaterial, IsActive = true };
            var decision = await arrangeDb.ErpDecisionMappings.FirstOrDefaultAsync(m => m.Decision == "Rejected")
                ?? arrangeDb.ErpDecisionMappings.Add(new ErpDecisionMapping { Decision = "Rejected", SapCode = $"R{uid}" }).Entity;
            decision.IsActive = true;
            var characteristic = new ErpCharacteristicMapping { TestCode = $"T{uid}", Characteristic = $"X{uid}", IsActive = true };
            arrangeDb.AddRange(plant, category, characteristic);
            await arrangeDb.SaveChangesAsync();
            targets.Add(("plants", plant.Id, nameof(ErpPlantMapping), "PLANT"));
            targets.Add(("categories", category.Id, nameof(ErpCategoryMapping), "CATEGORY"));
            targets.Add(("decisions", decision.Id, nameof(ErpDecisionMapping), "DECISION"));
            targets.Add(("characteristics", characteristic.Id, nameof(ErpCharacteristicMapping), "CHARACTERISTIC"));
        }

        async Task<(uint Version, bool IsActive)> ReadAsync(string kind, int id)
        {
            await using var db = _fixture.CreateDbContext();
            var row = kind switch
            {
                "plants" => await db.ErpPlantMappings.AsNoTracking().Where(m => m.Id == id).Select(m => new { m.Version, m.IsActive }).SingleAsync(),
                "categories" => await db.ErpCategoryMappings.AsNoTracking().Where(m => m.Id == id).Select(m => new { m.Version, m.IsActive }).SingleAsync(),
                "decisions" => await db.ErpDecisionMappings.AsNoTracking().Where(m => m.Id == id).Select(m => new { m.Version, m.IsActive }).SingleAsync(),
                _ => await db.ErpCharacteristicMappings.AsNoTracking().Where(m => m.Id == id).Select(m => new { m.Version, m.IsActive }).SingleAsync()
            };
            return (row.Version, row.IsActive);
        }

        var (app, http) = await StartHostAsync(clock);
        await using var appHandle = app;
        var admin = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var qa = await IssueTokenForRoleAsync(app, RoleType.Qa);

        foreach (var (kind, id, entity, audit) in targets)
        {
            var path = $"/api/erp/mappings/{kind}/{id}";
            var loaded = await ReadAsync(kind, id);

            Assert.Equal(HttpStatusCode.Forbidden,
                (await SendAsync(http, HttpMethod.Post, $"{path}/deactivate", bearer: qa, ifMatch: loaded.Version)).StatusCode);
            Assert.True((await ReadAsync(kind, id)).IsActive);

            var off = await SendAsync(http, HttpMethod.Post, $"{path}/deactivate", bearer: admin, ifMatch: loaded.Version);
            Assert.True(off.IsSuccessStatusCode, $"{kind}: {await off.Content.ReadAsStringAsync()}");
            var inactive = await ReadAsync(kind, id);
            Assert.False(inactive.IsActive);
            Assert.NotEqual(loaded.Version, inactive.Version);

            Assert.Equal(HttpStatusCode.Conflict,
                (await SendAsync(http, HttpMethod.Post, $"{path}/reactivate", bearer: admin, ifMatch: loaded.Version)).StatusCode);
            Assert.False((await ReadAsync(kind, id)).IsActive);

            var on = await SendAsync(http, HttpMethod.Post, $"{path}/reactivate", bearer: admin, ifMatch: inactive.Version);
            Assert.True(on.IsSuccessStatusCode, $"{kind}: {await on.Content.ReadAsStringAsync()}");
            Assert.True((await ReadAsync(kind, id)).IsActive);

            await using var assertDb = _fixture.CreateDbContext();
            foreach (var action in new[] { $"ERP_{audit}_MAPPING_DEACTIVATED", $"ERP_{audit}_MAPPING_REACTIVATED" })
            {
                var row = await assertDb.AuditLogs.AsNoTracking()
                    .SingleAsync(a => a.EntityName == entity && a.EntityId == id.ToString() && a.ActionCode == action);
                Assert.NotEqual(0, row.UserId);
            }
        }

        // A plant mapping cannot be reactivated onto an inactive laboratory section.
        var (plantKind, plantId, _, _) = targets[0];
        var before = await ReadAsync(plantKind, plantId);
        var deactivated = await SendAsync(http, HttpMethod.Post, $"/api/erp/mappings/plants/{plantId}/deactivate", bearer: admin, ifMatch: before.Version);
        Assert.True(deactivated.IsSuccessStatusCode);
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            (await arrangeDb.DocumentSections.SingleAsync(x => x.Id == sectionId)).IsActive = false;
            await arrangeDb.SaveChangesAsync();
        }
        var refused = await SendAsync(http, HttpMethod.Post, $"/api/erp/mappings/plants/{plantId}/reactivate", bearer: admin,
            ifMatch: (await ReadAsync(plantKind, plantId)).Version);
        Assert.False(refused.IsSuccessStatusCode);
        Assert.Contains(MessageCodes.ErpSectionInactive, await refused.Content.ReadAsStringAsync());
        Assert.False((await ReadAsync(plantKind, plantId)).IsActive);
    }
}
