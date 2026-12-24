using System.Net;
using System.Text.Json;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs.PublicApi;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Attributes;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class PublicApiFoundationPostgresTests(PostgresTestFixture fixture)
{
    private const string Accounts = "/api/public-api/accounts";
    private const string Probe = "/api/public/v1/test-probe";
    private const string ScopeForbidProbe = "/api/public/v1/scope-forbid-probe";
    private const string ScopeExceptionProbe = "/api/public/v1/scope-exception-probe";
    private const string ErpProbe = "/api/test-client-probe/erp";
    private static readonly DateTimeOffset T0 = new(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);
    private static readonly JsonSerializerOptions Json = CreateJsonOptions();

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        MicroLIMS.API.Json.ApiJsonOptions.Configure(options);
        return options;
    }
    private readonly ErpClientAndSchemaPostgresTests _host = new(fixture);

    private sealed class FailingAccessLogWriter(IServiceScopeFactory scopeFactory) : ApiAccessLogWriter(scopeFactory)
    {
        public override Task WriteAsync(ApiAccessLogEntry entry, CancellationToken ct = default) =>
            throw new InvalidOperationException("Simulated access log write failure");
    }

    internal static void MapProbe(WebApplication app)
    {
        app.MapGet(Probe, (HttpContext context) =>
        {
            context.Items[ApiAccessLogKeys.ResultCount] = 2;
            return Results.Ok();
        }).RequireAuthorization(ClientKeyDefaults.ServiceAccountPolicy)
            .RequireRateLimiting(RateLimitingPolicies.PublicApi);

        app.MapGet(ScopeForbidProbe, async (HttpContext context, PublicApiScope scope, CancellationToken ct) =>
        {
            if (!context.User.TryGetPublicApiPrincipal(out var principal))
                return Results.Forbid(authenticationSchemes: [ClientKeyDefaults.Scheme]);
            var grants = await scope.LoadAsync(principal, ct);
            if (!grants.HasResource(PublicApiResource.Quality))
                return Results.Forbid(authenticationSchemes: [ClientKeyDefaults.Scheme]);
            return Results.Ok();
        }).RequireAuthorization(ClientKeyDefaults.ServiceAccountPolicy)
            .RequireRateLimiting(RateLimitingPolicies.PublicApi);

        app.MapGet(ScopeExceptionProbe, async (HttpContext context, PublicApiScope scope, CancellationToken ct) =>
        {
            if (!context.User.TryGetPublicApiPrincipal(out var principal)
                || !(await scope.LoadAsync(principal, ct)).HasResource(PublicApiResource.Quality))
            {
                throw new CodedAccessDeniedException(
                    MessageCodes.PublicApiScopeForbidden,
                    "This service account does not have the required scope for this endpoint.");
            }
            return Results.Ok();
        }).RequireAuthorization(ClientKeyDefaults.ServiceAccountPolicy)
            .RequireRateLimiting(RateLimitingPolicies.PublicApi);
    }

    private static ServiceAccountSettings Settings(int? rpm = null) =>
        new("Public API account", "Owner", "Reporting", "owner@example.test",
            ServiceAccountType.Internal, null, rpm, [new(PublicApiResource.Items, null)]);

    private static CreateServiceAccountRequest Request(ServiceAccountSettings? settings = null, DateTime? expires = null) =>
        new($"PUBLIC_{Guid.NewGuid():N}", settings ?? Settings(), expires);

    private static async Task<T> DataAsync<T>(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return json.RootElement.GetProperty("data").Deserialize<T>(Json) ?? throw new InvalidOperationException("Missing response data.");
    }

    private static Task<HttpResponseMessage> SendAsync(HttpClient http, HttpMethod method,
        string path, string? key = null, string? bearer = null, object? body = null, uint? version = null) =>
        ErpClientAndSchemaPostgresTests.SendAsync(http, method, path, key, bearer, body, version);

    private static async Task<IssuedServiceAccountKey> CreateAsync(HttpClient http, string token, CreateServiceAccountRequest request)
    {
        using var response = await SendAsync(http, HttpMethod.Post, Accounts, bearer: token, body: request);
        Assert.True(response.Headers.CacheControl?.NoStore);
        return await DataAsync<IssuedServiceAccountKey>(response);
    }

    private static int Actor(string token)
    {
        var jwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(token);
        var id = jwt.Claims.Single(c => c.Type is "nameid" or System.Security.Claims.ClaimTypes.NameIdentifier).Value;
        return int.Parse(id, System.Globalization.CultureInfo.InvariantCulture);
    }

    [PostgresFact]
    public async Task Access_log_csv_enforces_permission_filters_and_records_the_export()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var analyst = await _host.IssueTokenForRoleAsync(app, RoleType.Analyst);
        var issued = await CreateAsync(http, admin, Request());
        var other = await CreateAsync(http, admin, Request());
        const string formula = "=2+3";
        const string prefix = "hidden00";
        ApiAccessLogEntry Entry(IssuedServiceAccountKey key, string path) => new()
        {
            ClientId = key.Account.Id, KeyId = key.KeyId, KeyPrefix = prefix,
            Method = "GET", Path = path, OccurredAtUtc = T0.UtcDateTime, StatusCode = 200, CorrelationId = "header-value"
        };
        const int matchingCount = 30;
        long[] expectedIds;
        await using (var arrange = fixture.CreateDbContext())
        {
            var matching = Enumerable.Range(1, matchingCount - 1)
                .Select(i => Entry(issued, $"/matching-{i}")).ToList();
            var visible = Entry(issued, formula);
            visible.QueryParamsJson = JsonSerializer.Serialize(new { itemCode = issued.PlainKey });
            matching.Add(visible);
            arrange.ApiAccessLogEntries.AddRange(matching);
            arrange.ApiAccessLogEntries.Add(Entry(other, "/other-account"));
            await arrange.SaveChangesAsync();
            expectedIds = matching.Select(entry => entry.Id).OrderByDescending(id => id).ToArray();
        }

        var path = $"/api/public-api/access-log/export?clientId={issued.Account.Id}";
        using var denied = await SendAsync(http, HttpMethod.Get, path, bearer: analyst);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using var response = await SendAsync(http, HttpMethod.Get, path, bearer: admin);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var csv = await response.Content.ReadAsStringAsync();
        var lines = csv.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(matchingCount + 1, lines.Length);
        Assert.Equal(expectedIds, lines.Skip(1).Select(line =>
            long.Parse(line.AsSpan(0, line.IndexOf(',')), System.Globalization.CultureInfo.InvariantCulture)));
        Assert.DoesNotContain("/other-account", csv);
        Assert.Equal("ID,Client ID,Key ID,Method,Path,Query Parameters,Status Code,Result Count,Duration (ms),Occurred At UTC,Client IP", lines[0]);
        Assert.Contains($",{issued.Account.Id},{issued.KeyId},GET,'{formula},[redacted],200,", csv);
        Assert.DoesNotContain(prefix, csv);
        Assert.DoesNotContain("header-value", csv);
        Assert.DoesNotContain(issued.PlainKey, csv);

        await using var verify = fixture.CreateDbContext();
        var actor = Actor(admin);
        var log = await verify.DataExportLogs.AsNoTracking()
            .SingleAsync(l => l.UserId == actor && l.ExportType == "ApiAccessLogCsv");
        Assert.Equal(matchingCount, log.RowCount);
        Assert.Equal(JsonSerializer.Serialize(new { clientId = issued.Account.Id }), log.FilterJson);
        var deniedActor = Actor(analyst);
        Assert.False(await verify.DataExportLogs.AsNoTracking()
            .AnyAsync(l => l.UserId == deniedActor && l.ExportType == "ApiAccessLogCsv"));
    }

    [PostgresFact]
    public async Task One_time_key_and_account_scope_mutations_have_attributable_redacted_audit()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var qa = await _host.IssueTokenForRoleAsync(app, RoleType.Qa);
        var actor = Actor(admin);
        var request = Request();
        var issued = await CreateAsync(http, admin, request);
        var path = $"{Accounts}/{issued.Account.Id}";

        using var read = await SendAsync(http, HttpMethod.Get, path, bearer: admin);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        var body = await read.Content.ReadAsStringAsync();
        Assert.DoesNotContain(issued.PlainKey, body);
        Assert.DoesNotContain("plainKey", body);
        Assert.DoesNotContain("keyHash", body);

        var changed = request.Settings with { Name = "Updated account", RequestsPerMinute = 10, Scopes = [new(PublicApiResource.Results, null)] };
        using var forbidden = await SendAsync(http, HttpMethod.Put, path, bearer: qa, body: changed, version: issued.Account.Version);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var allowed = await SendAsync(http, HttpMethod.Put, path, bearer: admin, body: changed, version: issued.Account.Version);
        var updated = await DataAsync<ServiceAccountDto>(allowed);
        using var stale = await SendAsync(http, HttpMethod.Put, path, bearer: admin, body: request.Settings, version: issued.Account.Version);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using var qaLog = await SendAsync(http, HttpMethod.Get, "/api/public-api/access-log", bearer: qa);
        Assert.Equal(HttpStatusCode.OK, qaLog.StatusCode);

        await using var db = fixture.CreateDbContext();
        var row = await db.IntegrationClients.AsNoTracking().Include(c => c.Scopes).Include(c => c.Keys)
            .SingleAsync(c => c.Id == issued.Account.Id);
        Assert.Equal(updated.Version, row.Version);
        Assert.NotEqual(issued.Account.Version, row.Version);
        Assert.Equal(actor, row.CreatedByUserId);
        Assert.Equal(T0.UtcDateTime, row.CreatedAtUtc);
        Assert.Equal(IntegrationClientKind.ServiceAccount, row.Kind);
        Assert.Equal(changed.Name, row.Name);
        Assert.Equal(10, row.RequestsPerMinute);
        var scope = Assert.Single(row.Scopes);
        Assert.Equal(PublicApiResource.Results, scope.Resource);
        var key = Assert.Single(row.Keys);
        Assert.Equal(issued.KeyId, key.Id);
        Assert.Equal(IntegrationClientService.HashKey(issued.PlainKey), key.KeyHash);

        var accountAudits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(IntegrationClient) && a.EntityId == row.Id.ToString()).ToListAsync();
        var created = Assert.Single(accountAudits, a => a.Action == "Create");
        Assert.Equal(actor, created.UserId);
        Assert.Null(created.PreviousValue);
        Assert.Contains(request.Settings.Name, created.NewValue);
        var edit = Assert.Single(accountAudits, a => a.Action == "Update");
        Assert.Equal(actor, edit.UserId);
        Assert.Contains(request.Settings.Name, edit.PreviousValue);
        Assert.Contains(changed.Name, edit.NewValue);
        var keyAudit = await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationClientKey) && a.EntityId == key.Id.ToString() && a.Action == "Create");
        Assert.Equal(actor, keyAudit.UserId);
        Assert.Null(keyAudit.PreviousValue);
        Assert.Contains(AuditRedactedAttribute.RedactedValue, keyAudit.NewValue);
        Assert.DoesNotContain(key.KeyHash, keyAudit.NewValue);
        Assert.DoesNotContain(issued.PlainKey, keyAudit.NewValue);
        var scopeAudit = await db.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(ServiceAccountScope) && a.EntityId == scope.Id.ToString() && a.Action == "Create");
        Assert.Equal(actor, scopeAudit.UserId);
        Assert.Null(scopeAudit.PreviousValue);
        Assert.Contains("Resource", scopeAudit.NewValue);
        Assert.DoesNotContain(accountAudits, a => a.UserId == Actor(qa));
    }

    [PostgresFact]
    public async Task Old_key_stops_after_overlap()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var initial = await CreateAsync(http, admin, Request());
        var rotatePath = $"{Accounts}/{initial.Account.Id}/keys/{initial.KeyId}/rotate";

        await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, rotatePath, bearer: admin,
            body: new RotateServiceAccountKeyRequest(8, null)), MessageCodes.PublicApiInvalidOverlap);
        using var response = await SendAsync(http, HttpMethod.Post, rotatePath, bearer: admin,
            body: new RotateServiceAccountKeyRequest(2, null));
        var replacement = await DataAsync<IssuedServiceAccountKey>(response);
        clock.SetUtcNow(T0.AddDays(2).AddSeconds(-1));
        await StatusAsync(http, Probe, initial.PlainKey, HttpStatusCode.OK);
        await StatusAsync(http, Probe, replacement.PlainKey, HttpStatusCode.OK);
        clock.SetUtcNow(T0.AddDays(2));
        await StatusAsync(http, Probe, initial.PlainKey, HttpStatusCode.Unauthorized);
        await StatusAsync(http, Probe, replacement.PlainKey, HttpStatusCode.OK);

        await using var db = fixture.CreateDbContext();
        var old = await db.IntegrationClientKeys.AsNoTracking().SingleAsync(k => k.Id == initial.KeyId);
        Assert.Equal(T0.UtcDateTime, old.SupersededAtUtc);
        Assert.Equal(T0.AddDays(2).UtcDateTime, old.ValidUntilUtc);
        Assert.Null(old.RevokedAtUtc);
        var edit = await db.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(IntegrationClientKey) && a.EntityId == old.Id.ToString() && a.Action == "Update");
        Assert.Equal(Actor(admin), edit.UserId);
        Assert.Contains("ValidUntilUtc", edit.NewValue);
        await AssertAuthEventAsync(db, initial, "Client key overlap window has expired.");
    }

    [PostgresFact]
    public async Task Expired_revoked_and_wrong_kind_keys_are_refused_and_security_audited()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var expiring = await CreateAsync(http, admin, Request(expires: T0.AddMinutes(1).UtcDateTime));
        var revoked = await CreateAsync(http, admin, Request());
        using var revoke = await SendAsync(http, HttpMethod.Post, $"{Accounts}/{revoked.Account.Id}/keys/{revoked.KeyId}/revoke",
            bearer: admin, body: new RevokeServiceAccountRequest("Retired integration"));
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);

        var erpCode = $"ERP_{Guid.NewGuid():N}";
        using var erp = await SendAsync(http, HttpMethod.Post, "/api/integration-clients", bearer: admin,
            body: new { code = erpCode, name = "ERP", kind = IntegrationClientKind.Erp });
        var erpKey = (await DataAsync<MicroLIMS.Application.DTOs.Erp.IntegrationClientKeyResponse>(erp)).PlainKey;

        clock.SetUtcNow(T0.AddMinutes(1));
        await StatusAsync(http, Probe, expiring.PlainKey, HttpStatusCode.Unauthorized);
        await StatusAsync(http, Probe, revoked.PlainKey, HttpStatusCode.Unauthorized);
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Get, Probe, erpKey),
            MessageCodes.PublicApiClientKindForbidden, HttpStatusCode.Forbidden);
        await StatusAsync(http, ErpProbe, expiring.PlainKey, HttpStatusCode.Unauthorized);
        var active = await CreateAsync(http, admin, Request());
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Get, ErpProbe, active.PlainKey),
            MessageCodes.PublicApiClientKindForbidden, HttpStatusCode.Forbidden);
        await StatusAsync(http, ErpProbe, erpKey, HttpStatusCode.OK);
        await StatusAsync(http, Probe, null, HttpStatusCode.Unauthorized);

        // Legacy/unclassified service account (AccountType == null) must remain fail-closed (401).
        var legacyCode = $"LEG_{Guid.NewGuid():N}";
        var (legacyKey, legacyPrefix) = IntegrationClientService.NewKey(legacyCode);
        await using (var legacyDb = fixture.CreateDbContext())
        {
            var legacy = new IntegrationClient
            {
                Code = legacyCode, Name = "Legacy SA", Kind = IntegrationClientKind.ServiceAccount,
                AccountType = null, IsActive = true, CreatedAtUtc = T0.UtcDateTime, CreatedByUserId = fixture.SeededUserId
            };
            legacy.Keys.Add(new IntegrationClientKey
            {
                Client = legacy, KeyHash = IntegrationClientService.HashKey(legacyKey), KeyPrefix = legacyPrefix,
                CreatedAtUtc = T0.UtcDateTime, CreatedByUserId = fixture.SeededUserId
            });
            legacyDb.IntegrationClients.Add(legacy);
            await legacyDb.SaveChangesAsync();
        }
        await StatusAsync(http, Probe, legacyKey, HttpStatusCode.Unauthorized);

        await using var db = fixture.CreateDbContext();
        await AssertAuthEventAsync(db, expiring, "Client key has expired.", Probe);
        await AssertAuthEventAsync(db, revoked, "Client key has been revoked.");
        await AssertAuthEventAsync(db, active, "Client kind is not allowed for this endpoint.");
        var legacyEvents = await db.SecurityAuditEvents.AsNoTracking()
            .Where(e => e.EventCode == SecurityEventCodes.ClientAuthFailed
                && e.Reason == "Service account configuration is incomplete."
                && e.RequestPath == Probe).ToListAsync();
        Assert.Single(legacyEvents, e => e.Metadata?.Contains(legacyCode, StringComparison.Ordinal) == true);
        Assert.False(await db.ApiAccessLogEntries.AsNoTracking().AnyAsync(e =>
            e.ClientId == expiring.Account.Id || e.ClientId == revoked.Account.Id || e.ClientId == active.Account.Id));
    }

    [PostgresFact]
    public async Task Customers_Manage_is_enforced_and_duplicate_code_is_refused_case_insensitively()
    {
        const string customers = "/api/customers";
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var analyst = await _host.IssueTokenForRoleAsync(app, RoleType.Analyst);
        var administrator = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var head = await _host.IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var request = new SaveCustomerRequest($"cust-{Guid.NewGuid():N}", "Test customer");

        using (var denied = await SendAsync(http, HttpMethod.Post, customers, bearer: analyst, body: request))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using (var denied = await SendAsync(http, HttpMethod.Get, customers, bearer: analyst))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using (var created = await SendAsync(http, HttpMethod.Post, customers, bearer: administrator, body: request))
            Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        using (var listed = await SendAsync(http, HttpMethod.Get, customers, bearer: head))
            Assert.Equal(HttpStatusCode.OK, listed.StatusCode);

        var uppercase = request.Code.ToUpperInvariant();
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, customers, bearer: administrator,
            body: request with { Code = uppercase, Name = "Duplicate" }), MessageCodes.CustomerDuplicateCode);

        await using var verify = fixture.CreateDbContext();
        var persisted = await verify.Customers.AsNoTracking().SingleAsync(c => c.Code == uppercase);
        Assert.Equal(request.Name, persisted.Name);
        Assert.True(persisted.IsActive);
        var permission = await verify.Permissions.AsNoTracking().SingleAsync(p => p.Code == PermissionConstants.CustomersManage);
        Assert.True(permission.IsEnforced);
    }

    private async Task<int> ArrangeCustomerAsync()
    {
        await using var db = fixture.CreateDbContext();
        var customer = new Customer { Code = $"G96-{Guid.NewGuid():N}".ToUpperInvariant(), Name = $"Before {Guid.NewGuid():N}" };
        db.CurrentUserId = fixture.SeededUserId;
        db.Customers.Add(customer);
        await db.SaveChangesAsync();
        return customer.Id;
    }

    private async Task<Customer> ReadCustomerAsync(int id)
    {
        await using var db = fixture.CreateDbContext();
        return await db.Customers.AsNoTracking().SingleAsync(c => c.Id == id);
    }

    private async Task<List<AuditLog>> CustomerUpdateAuditsAsync(int id)
    {
        await using var db = fixture.CreateDbContext();
        var recordId = id.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Customer) && a.EntityId == recordId && a.Action == "Update")
            .OrderBy(a => a.Id).ToListAsync();
    }

    private static async Task<uint> CustomerVersionAsync(HttpClient http, string token, int id)
    {
        using var response = await SendAsync(http, HttpMethod.Get, $"/api/customers/{id}", bearer: token);
        return (await DataAsync<JsonElement>(response)).GetProperty("version").GetUInt32();
    }

    [PostgresFact]
    public async Task Customer_edit_deactivate_and_reactivate_persist_with_reason_in_the_audit_row()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var head = await _host.IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var id = await ArrangeCustomerAsync();
        var arranged = await ReadCustomerAsync(id);
        var code = arranged.Code;

        var steps = new[]
        {
            (Name: "After", Active: true, Reason: "Legal name changed"),
            (Name: "After", Active: false, Reason: "Contract ended"),
            (Name: "After", Active: true, Reason: "Contract renewed"),
        };
        var previousName = arranged.Name;
        var previousActive = true;
        foreach (var step in steps)
        {
            var version = await CustomerVersionAsync(http, head, id);
            using (var response = await SendAsync(http, HttpMethod.Put, $"/api/customers/{id}", bearer: head,
                body: new SaveCustomerRequest(code, step.Name, step.Active, $"  {step.Reason}  "), version: version))
            {
                var returned = await DataAsync<JsonElement>(response);
                Assert.NotEqual(version, returned.GetProperty("version").GetUInt32());
            }

            var persisted = await ReadCustomerAsync(id);
            Assert.Equal(step.Name, persisted.Name);
            Assert.Equal(step.Active, persisted.IsActive);
            var audit = (await CustomerUpdateAuditsAsync(id))[^1];
            Assert.Equal(Actor(head), audit.UserId);
            Assert.Equal("Update", audit.Action);
            Assert.Equal(id.ToString(System.Globalization.CultureInfo.InvariantCulture), audit.EntityId);
            Assert.Equal(step.Reason, audit.Reason);
            if (previousName != step.Name)
            {
                Assert.Contains($"\"Name\":\"{previousName}\"", audit.PreviousValue);
                Assert.Contains($"\"Name\":\"{step.Name}\"", audit.NewValue);
            }
            if (previousActive != step.Active)
            {
                Assert.Contains($"\"IsActive\":{(previousActive ? "true" : "false")}", audit.PreviousValue);
                Assert.Contains($"\"IsActive\":{(step.Active ? "true" : "false")}", audit.NewValue);
            }
            previousName = step.Name;
            previousActive = step.Active;
        }
        Assert.Equal(3, (await CustomerUpdateAuditsAsync(id)).Count);
    }

    [PostgresFact]
    public async Task Customer_update_without_a_usable_reason_is_refused_and_writes_nothing()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var head = await _host.IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var id = await ArrangeCustomerAsync();
        var url = $"/api/customers/{id}";
        var arranged = await ReadCustomerAsync(id);
        var code = arranged.Code;

        await AssertCodeAsync(await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new { code, name = "Refused", isActive = false }), "Customers.ReasonRequired");
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new SaveCustomerRequest(code, "Refused", false, "   ")), "Customers.ReasonRequired");
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new SaveCustomerRequest(code, "Refused", false, new string('r', 1001))), "Customers.ReasonTooLong");

        var persisted = await ReadCustomerAsync(id);
        Assert.Equal(arranged.Name, persisted.Name);
        Assert.True(persisted.IsActive);
        Assert.Empty(await CustomerUpdateAuditsAsync(id));

        using var accepted = await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new SaveCustomerRequest(code, "Accepted", true, new string('r', 1000)));
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        Assert.Equal(1000, Assert.Single(await CustomerUpdateAuditsAsync(id)).Reason?.Length);
    }

    [PostgresFact]
    public async Task Customer_update_from_a_stale_form_is_refused_and_writes_nothing()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var head = await _host.IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var id = await ArrangeCustomerAsync();
        var url = $"/api/customers/{id}";
        var code = (await ReadCustomerAsync(id)).Code;
        var version = await CustomerVersionAsync(http, head, id);
        using (var first = await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new SaveCustomerRequest(code, "First", true, "First edit"), version: version))
            Assert.Equal(HttpStatusCode.OK, first.StatusCode);

        using var stale = await SendAsync(http, HttpMethod.Put, url, bearer: head,
            body: new SaveCustomerRequest(code, "Second", false, "Second edit"), version: version);

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var persisted = await ReadCustomerAsync(id);
        Assert.Equal("First", persisted.Name);
        Assert.True(persisted.IsActive);
        Assert.Equal("First edit", Assert.Single(await CustomerUpdateAuditsAsync(id)).Reason);
    }

    [PostgresFact]
    public async Task Customer_saves_that_race_let_only_the_first_one_write()
    {
        var id = await ArrangeCustomerAsync();
        var code = (await ReadCustomerAsync(id)).Code;
        await using var loser = fixture.CreateDbContext();
        await loser.Customers.SingleAsync(c => c.Id == id); // read before the other save
        await using (var winner = fixture.CreateDbContext())
            await new CustomerService(winner).UpdateAsync(id, new(code, "Winner", true, "Winner edit"), fixture.SeededUserId);

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
            new CustomerService(loser).UpdateAsync(id, new(code, "Loser", false, "Loser edit"), fixture.SeededUserId));

        var persisted = await ReadCustomerAsync(id);
        Assert.Equal("Winner", persisted.Name);
        Assert.True(persisted.IsActive);
        Assert.Equal("Winner edit", Assert.Single(await CustomerUpdateAuditsAsync(id)).Reason);
    }

    [PostgresFact]
    public async Task Customer_update_is_refused_for_an_analyst()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var analyst = await _host.IssueTokenForRoleAsync(app, RoleType.Analyst);
        var id = await ArrangeCustomerAsync();
        var arranged = await ReadCustomerAsync(id);

        using var denied = await SendAsync(http, HttpMethod.Put, $"/api/customers/{id}", bearer: analyst,
            body: new SaveCustomerRequest(arranged.Code, "Denied", false, "Not allowed"));

        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal(arranged.Name, (await ReadCustomerAsync(id)).Name);
        Assert.Empty(await CustomerUpdateAuditsAsync(id));
    }

    [PostgresFact]
    public async Task Customer_scopes_and_rate_limit_are_validated_before_persistence()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        int customerId;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var customerRecord = new Customer
                { Code = $"C-{Guid.NewGuid():N}".ToUpperInvariant(), Name = "Scope test customer" };
            arrangeDb.Customers.Add(customerRecord);
            await arrangeDb.SaveChangesAsync();
            customerId = customerRecord.Id;
        }
        var customer = Request(Settings() with { AccountType = ServiceAccountType.Customer, CustomerId = customerId });

        foreach (var resource in new[] { PublicApiResource.Quality, PublicApiResource.Documents, PublicApiResource.Kpis })
            await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, Accounts, bearer: admin,
                body: customer with { Settings = customer.Settings with { Scopes = [new(resource, null)] } }),
                MessageCodes.PublicApiCustomerScopeForbidden);
        foreach (var rpm in new[] { 0, 6001 })
            await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, Accounts, bearer: admin,
                body: customer with { Settings = customer.Settings with { RequestsPerMinute = rpm } }),
                MessageCodes.PublicApiInvalidRate);
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, Accounts, bearer: admin,
            body: customer with { Settings = customer.Settings with { CustomerId = null } }), MessageCodes.PublicApiInvalidCustomer);
        await AssertCodeAsync(await SendAsync(http, HttpMethod.Post, Accounts, bearer: admin,
            body: customer with { Settings = customer.Settings with { Scopes = [new(PublicApiResource.Items, null), new(PublicApiResource.Items, null)] } }),
            MessageCodes.PublicApiInvalidScopes);
        await using (var assertDb = fixture.CreateDbContext())
            Assert.False(await assertDb.IntegrationClients.AsNoTracking().AnyAsync(c => c.Code == customer.Code));

        var allowed = await CreateAsync(http, admin, customer with
        {
            Settings = customer.Settings with { RequestsPerMinute = 6000, Scopes = [new(PublicApiResource.DocumentFiles, null)] }
        });
        await using var db = fixture.CreateDbContext();
        var scope = await db.ServiceAccountScopes.AsNoTracking().SingleAsync(s => s.ClientId == allowed.Account.Id);
        Assert.Equal(PublicApiResource.DocumentFiles, scope.Resource);
        // Test the database index independently of the service validation.
        await using var duplicateDb = fixture.CreateDbContext();
        duplicateDb.ServiceAccountScopes.Add(new ServiceAccountScope { ClientId = scope.ClientId, Resource = scope.Resource });
        var duplicate = await Assert.ThrowsAsync<DbUpdateException>(() => duplicateDb.SaveChangesAsync());
        Assert.Equal(PostgresErrorCodes.UniqueViolation, Assert.IsType<PostgresException>(duplicate.InnerException).SqlState);
    }

    [PostgresFact]
    public async Task Account_budget_is_shared_by_keys_and_each_authenticated_call_is_logged_without_secrets()
    {
        var (app, http) = await _host.StartHostAsync(new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0), MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var first = await CreateAsync(http, admin, Request(Settings(1)));
        var other = await CreateAsync(http, admin, Request(Settings(1)));
        using var issue = await SendAsync(http, HttpMethod.Post, $"{Accounts}/{first.Account.Id}/keys",
            bearer: admin, body: new IssueServiceAccountKeyRequest(null));
        var second = await DataAsync<IssuedServiceAccountKey>(issue);

        var url = $"{Probe}?pageSize=10&ignored=secret&code={first.PlainKey}";
        await StatusAsync(http, url, first.PlainKey, HttpStatusCode.OK);
        using var limited = await SendAsync(http, HttpMethod.Get, Probe, second.PlainKey);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.InRange(limited.Headers.RetryAfter?.Delta?.TotalSeconds ?? 0, 1, 60);
        Assert.Contains(MessageCodes.PublicApiRateLimited, await limited.Content.ReadAsStringAsync());
        await StatusAsync(http, Probe, other.PlainKey, HttpStatusCode.OK);

        await using var db = fixture.CreateDbContext();
        var entries = await db.ApiAccessLogEntries.AsNoTracking().Where(e => e.ClientId == first.Account.Id)
            .OrderBy(e => e.Id).ToListAsync();
        Assert.Equal(2, entries.Count);
        Assert.Equal(new[] { first.KeyId, second.KeyId }, entries.Select(e => e.KeyId));
        Assert.Equal(new[] { 200, 429 }, entries.Select(e => e.StatusCode));
        Assert.Equal(2, entries[0].ResultCount);
        Assert.Contains("pageSize", entries[0].QueryParamsJson);
        Assert.DoesNotContain("ignored", entries[0].QueryParamsJson);
        Assert.DoesNotContain(first.PlainKey, entries[0].QueryParamsJson);
        Assert.Equal(T0.UtcDateTime, entries[0].OccurredAtUtc);
        Assert.Equal(first.Account.Keys.Single().KeyPrefix, entries[0].KeyPrefix);
        var recordIds = entries.Select(e => e.Id.ToString()).ToArray();
        Assert.False(await db.AuditLogs.AsNoTracking()
            .AnyAsync(a => a.EntityName == nameof(ApiAccessLogEntry) && recordIds.Contains(a.EntityId)));
        var issueAudit = await db.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(IntegrationClientKey) && a.EntityId == second.KeyId.ToString() && a.Action == "Create");
        Assert.Equal(Actor(admin), issueAudit.UserId);
        Assert.Contains(AuditRedactedAttribute.RedactedValue, issueAudit.NewValue);
    }

    [PostgresFact]
    public async Task Access_log_write_failure_keeps_response_and_records_error_capture()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe,
            services => services.Replace(ServiceDescriptor.Scoped<ApiAccessLogWriter, FailingAccessLogWriter>()));
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var account = await CreateAsync(http, admin, Request());

        using var response = await SendAsync(http, HttpMethod.Get, Probe, account.PlainKey);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var correlationId = Assert.Single(response.Headers.GetValues(CorrelationIdMiddleware.HeaderName));

        await using var assertDb = fixture.CreateDbContext();
        var error = await assertDb.ErrorLogs.AsNoTracking()
            .SingleAsync(e => e.CorrelationId == correlationId);
        Assert.Equal(ErrorSource.Backend, error.Source);
        Assert.Equal(ErrorSeverity.Warning, error.Severity);
        Assert.Equal(200, error.StatusCode);
        Assert.Equal(Probe, error.RequestPath);
        Assert.Equal("Simulated access log write failure", error.Message);
        Assert.Contains(account.Account.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), error.RawContext);
        Assert.DoesNotContain(account.PlainKey, error.RawContext);
        Assert.False(await assertDb.ApiAccessLogEntries.AsNoTracking().AnyAsync(e => e.CorrelationId == correlationId));
    }

    [PostgresFact]
    public async Task Scope_denied_403_via_policy_and_exception_both_write_security_events()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var account = await CreateAsync(http, admin, Request()); // only Items scope, not Quality

        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Get, ScopeForbidProbe, account.PlainKey),
            MessageCodes.PublicApiScopeForbidden,
            HttpStatusCode.Forbidden);
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Get, ScopeExceptionProbe, account.PlainKey),
            MessageCodes.PublicApiScopeForbidden,
            HttpStatusCode.Forbidden);

        await using var assertDb = fixture.CreateDbContext();
        const string expectedReason = "This service account does not have the required scope for this endpoint.";
        await AssertAuthEventAsync(assertDb, account, expectedReason, ScopeForbidProbe);
        await AssertAuthEventAsync(assertDb, account, expectedReason, ScopeExceptionProbe);
        Assert.False(await assertDb.ApiAccessLogEntries.AsNoTracking().AnyAsync(e => e.ClientId == account.Account.Id));
    }

    [PostgresFact]
    public async Task Revoke_account_invalidates_all_keys_with_persisted_state_and_audit_triad()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var actor = Actor(admin);
        var first = await CreateAsync(http, admin, Request());
        using var issueResp = await SendAsync(http, HttpMethod.Post, $"{Accounts}/{first.Account.Id}/keys",
            bearer: admin, body: new IssueServiceAccountKeyRequest(null));
        var second = await DataAsync<IssuedServiceAccountKey>(issueResp);

        await StatusAsync(http, Probe, first.PlainKey, HttpStatusCode.OK);
        await StatusAsync(http, Probe, second.PlainKey, HttpStatusCode.OK);

        var revokePath = $"{Accounts}/{first.Account.Id}/revoke";
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Post, revokePath, bearer: admin, body: new RevokeServiceAccountRequest("   ")),
            MessageCodes.ErpClientRevokeReasonRequired);
        using var stale = await SendAsync(http, HttpMethod.Post, revokePath, bearer: admin,
            body: new RevokeServiceAccountRequest("Decommissioned partner"), version: first.Account.Version);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        using var revoked = await SendAsync(http, HttpMethod.Post, revokePath, bearer: admin,
            body: new RevokeServiceAccountRequest("Decommissioned partner"), version: second.Account.Version);
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);

        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Post, revokePath, bearer: admin,
                body: new RevokeServiceAccountRequest("Already revoked")),
            MessageCodes.ErpClientRevoked);

        await StatusAsync(http, Probe, first.PlainKey, HttpStatusCode.Unauthorized);
        await StatusAsync(http, Probe, second.PlainKey, HttpStatusCode.Unauthorized);

        await using var assertDb = fixture.CreateDbContext();
        var accountRow = await assertDb.IntegrationClients.AsNoTracking().Include(c => c.Keys)
            .SingleAsync(c => c.Id == first.Account.Id);
        Assert.False(accountRow.IsActive);
        Assert.Equal(T0.UtcDateTime, accountRow.RevokedAtUtc);
        Assert.Equal(actor, accountRow.RevokedByUserId);
        Assert.Equal("Decommissioned partner", accountRow.RevokeReason);
        Assert.NotEqual(second.Account.Version, accountRow.Version);
        Assert.Equal(2, accountRow.Keys.Count);
        Assert.All(accountRow.Keys, k =>
        {
            Assert.Equal(T0.UtcDateTime, k.RevokedAtUtc);
            Assert.Equal(actor, k.RevokedByUserId);
            Assert.Equal("Decommissioned partner", k.RevokeReason);
        });

        var clientAudit = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(IntegrationClient)
                && a.EntityId == accountRow.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)
                && a.Action == "Update")
            .OrderByDescending(a => a.Id)
            .FirstAsync();
        Assert.Equal(actor, clientAudit.UserId);
        Assert.Contains("\"IsActive\":true", clientAudit.PreviousValue);
        Assert.Contains("\"IsActive\":false", clientAudit.NewValue);
        Assert.Contains("Decommissioned partner", clientAudit.NewValue);
        Assert.Contains("Decommissioned partner", clientAudit.Reason);

        foreach (var key in accountRow.Keys)
        {
            var keyAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(IntegrationClientKey)
                    && a.EntityId == key.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)
                    && a.Action == "Update");
            Assert.Equal(actor, keyAudit.UserId);
            Assert.Contains("RevokedAtUtc", keyAudit.NewValue);
            Assert.DoesNotContain(first.PlainKey, keyAudit.NewValue);
            Assert.DoesNotContain(second.PlainKey, keyAudit.NewValue);
            Assert.DoesNotContain(key.KeyHash, keyAudit.NewValue);
        }

        var authEvents = await assertDb.SecurityAuditEvents.AsNoTracking()
            .Where(e => e.EventCode == SecurityEventCodes.ClientAuthFailed
                && e.Reason == "Integration client has been revoked."
                && e.RequestPath == Probe)
            .ToListAsync();
        Assert.Equal(2, authEvents.Count(e => e.Metadata?.Contains(first.Account.Code, StringComparison.Ordinal) == true));
    }

    [PostgresFact]
    public async Task Immediate_rotation_and_out_of_range_overlap_are_enforced_with_audit()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;
        var admin = await _host.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        var actor = Actor(admin);
        var initial = await CreateAsync(http, admin, Request());
        var rotatePath = $"{Accounts}/{initial.Account.Id}/keys/{initial.KeyId}/rotate";

        foreach (var invalidDays in new[] { -1, 8 })
        {
            await AssertCodeAsync(
                await SendAsync(http, HttpMethod.Post, rotatePath, bearer: admin,
                    body: new RotateServiceAccountKeyRequest(invalidDays, null)),
                MessageCodes.PublicApiInvalidOverlap);
        }

        using var rotatedResp = await SendAsync(http, HttpMethod.Post, rotatePath, bearer: admin,
            body: new RotateServiceAccountKeyRequest(0, null));
        var replacement = await DataAsync<IssuedServiceAccountKey>(rotatedResp);

        // Immediate rotation revokes the old key immediately (no overlap window).
        await StatusAsync(http, Probe, initial.PlainKey, HttpStatusCode.Unauthorized);
        await StatusAsync(http, Probe, replacement.PlainKey, HttpStatusCode.OK);

        // Rotating an already-superseded key is refused with a coded error.
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Post, rotatePath, bearer: admin,
                body: new RotateServiceAccountKeyRequest(0, null)),
            MessageCodes.PublicApiKeyNotRotatable);

        await using var assertDb = fixture.CreateDbContext();
        var oldKey = await assertDb.IntegrationClientKeys.AsNoTracking().SingleAsync(k => k.Id == initial.KeyId);
        Assert.Equal(T0.UtcDateTime, oldKey.SupersededAtUtc);
        Assert.Equal(T0.UtcDateTime, oldKey.RevokedAtUtc);
        Assert.Equal(actor, oldKey.RevokedByUserId);
        Assert.Equal("Immediate rotation", oldKey.RevokeReason);
        Assert.Null(oldKey.ValidUntilUtc);

        var keyAudit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(IntegrationClientKey)
                && a.EntityId == oldKey.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)
                && a.Action == "Update");
        Assert.Equal(actor, keyAudit.UserId);
        Assert.Contains("SupersededAtUtc", keyAudit.NewValue);
        Assert.Contains("RevokedAtUtc", keyAudit.NewValue);
        Assert.DoesNotContain(initial.PlainKey, keyAudit.NewValue);
        Assert.DoesNotContain(oldKey.KeyHash, keyAudit.NewValue);
    }

    [PostgresFact]
    public async Task Access_log_requires_permission_and_section_scope_denied_is_enforced()
    {
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(T0);
        var (app, http) = await _host.StartHostAsync(clock, MapProbe);
        await using var host = app;
        using var client = http;

        var sectionHead = await _host.IssueTokenForRoleAsync(app, RoleType.SectionHead);
        var analyst = await _host.IssueTokenForRoleAsync(app, RoleType.Analyst);
        using var shLog = await SendAsync(http, HttpMethod.Get, "/api/public-api/access-log", bearer: sectionHead);
        Assert.Equal(HttpStatusCode.Forbidden, shLog.StatusCode);
        using var analystLog = await SendAsync(http, HttpMethod.Get, "/api/public-api/access-log", bearer: analyst);
        Assert.Equal(HttpStatusCode.Forbidden, analystLog.StatusCode);

        var uid = Guid.NewGuid().ToString("N")[..8];
        int sectionAId;
        int sectionBId;
        string scopedToken;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var dept = new DocumentDepartment { Code = $"DPT_{uid}", Name = $"Dept {uid}", IsActive = true };
            var secA = new DocumentSection { Code = $"SA_{uid}", Name = $"Section A {uid}", Department = dept, IsActive = true };
            var secB = new DocumentSection { Code = $"SB_{uid}", Name = $"Section B {uid}", Department = dept, IsActive = true };
            arrangeDb.DocumentDepartments.Add(dept);
            arrangeDb.DocumentSections.AddRange(secA, secB);

            var role = new Role { Name = $"ScopedApiAdmin-{uid}", Type = RoleType.SystemAdministrator, IsSystemRole = false, IsActive = true };
            arrangeDb.Roles.Add(role);
            await arrangeDb.SaveChangesAsync();

            var apiManagePermId = await arrangeDb.Permissions.AsNoTracking()
                .Where(p => p.Code == PermissionConstants.ApiManage).Select(p => p.Id).SingleAsync();
            arrangeDb.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = apiManagePermId });

            var user = new User
            {
                FullName = $"Scoped Admin {uid}",
                Username = $"scoped_api_{uid}".ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash("ScopedTest123!"),
                RoleId = role.Id,
                IsActive = true
            };
            arrangeDb.Users.Add(user);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
            {
                UserId = user.Id, DepartmentId = dept.Id, SectionId = secA.Id, CreatedAt = T0.UtcDateTime
            });
            await arrangeDb.SaveChangesAsync();

            sectionAId = secA.Id;
            sectionBId = secB.Id;

            await using var scope = app.Services.CreateAsyncScope();
            var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(role.Id);
            scopedToken = scope.ServiceProvider.GetRequiredService<IJwtTokenService>()
                .IssueToken(user.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), role.Type.ToString(), perms, role.Id, role.PermissionVersion);
        }

        // All-sections scope (SectionId = null) and unassigned section B are both refused with SectionScopeDenied.
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Post, Accounts, bearer: scopedToken,
                body: Request(Settings() with { Scopes = [new(PublicApiResource.Items, null)] })),
            MessageCodes.PublicApiSectionScopeDenied,
            HttpStatusCode.Forbidden);
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Post, Accounts, bearer: scopedToken,
                body: Request(Settings() with { Scopes = [new(PublicApiResource.Items, sectionBId)] })),
            MessageCodes.PublicApiSectionScopeDenied,
            HttpStatusCode.Forbidden);

        // Creating an account strictly inside assigned section A succeeds.
        var created = await CreateAsync(http, scopedToken,
            Request(Settings() with { Scopes = [new(PublicApiResource.Items, sectionAId)] }));

        // Updating it to add unassigned section B is refused with SectionScopeDenied and leaves persisted scopes untouched.
        await AssertCodeAsync(
            await SendAsync(http, HttpMethod.Put, $"{Accounts}/{created.Account.Id}", bearer: scopedToken,
                body: Settings() with { Scopes = [new(PublicApiResource.Items, sectionAId), new(PublicApiResource.Items, sectionBId)] },
                version: created.Account.Version),
            MessageCodes.PublicApiSectionScopeDenied,
            HttpStatusCode.Forbidden);

        await using var assertDb = fixture.CreateDbContext();
        var scopes = await assertDb.ServiceAccountScopes.AsNoTracking()
            .Where(s => s.ClientId == created.Account.Id).ToListAsync();
        Assert.Equal(sectionAId, Assert.Single(scopes).SectionId);
    }

    private static async Task StatusAsync(HttpClient http, string path, string? key, HttpStatusCode expected)
    {
        using var response = await SendAsync(http, HttpMethod.Get, path, key);
        Assert.Equal(expected, response.StatusCode);
    }

    private static async Task AssertCodeAsync(HttpResponseMessage response, string code, HttpStatusCode expected = HttpStatusCode.BadRequest)
    {
        using (response)
        {
            Assert.Equal(expected, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Contains(json.RootElement.GetProperty("errorDetails").EnumerateArray(),
                error => error.GetProperty("code").GetString() == code);
        }
    }

    private static async Task AssertAuthEventAsync(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db,
        IssuedServiceAccountKey account, string reason, string? path = null)
    {
        var events = await db.SecurityAuditEvents.AsNoTracking().Where(e => e.EventCode == SecurityEventCodes.ClientAuthFailed
            && e.Reason == reason && (path == null || e.RequestPath == path)).ToListAsync();
        var refused = Assert.Single(events, e => e.Metadata?.Contains(account.Account.Code, StringComparison.Ordinal) == true);
        Assert.Equal(SecurityEventOutcome.Failure, refused.Outcome);
        Assert.DoesNotContain(account.PlainKey, JsonSerializer.Serialize(refused));
        Assert.DoesNotContain(IntegrationClientService.HashKey(account.PlainKey), JsonSerializer.Serialize(refused));
    }
}
