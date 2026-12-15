using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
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
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// GET api/oos-tracking (FS-OOS-001): verifies the Oos.Manage authorization policy
// and that OosTrackingController forwards the caller's readable sections to OosTrackingService.
[Collection("PostgresDatabaseCollection")]
public sealed class OosTrackingControllerPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private readonly PostgresTestFixture _fixture;
    private readonly ActionGuardScenarios _seed;

    public OosTrackingControllerPostgresTests(PostgresTestFixture fixture)
    {
        _fixture = fixture;
        _seed = new ActionGuardScenarios(fixture);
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
            .AddApplicationPart(typeof(OosTrackingController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();

        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private static async Task<string> LoginAsync(HttpClient client, string username)
    {
        var login = await client.PostAsJsonAsync("/api/auth/login", new { username, password = ActionGuardScenarios.Password });
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        using var json = JsonDocument.Parse(await login.Content.ReadAsStringAsync());
        return json.RootElement.GetProperty("data").GetProperty("token").GetString()!;
    }

    private static async Task<HttpResponseMessage> GetOosTrackingAsync(HttpClient client, string? token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/oos-tracking");
        if (token is not null)
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await client.SendAsync(request);
    }

    private async Task<string> SeedLegacyGroupAsync(DocumentSection section)
    {
        var code = $"OOS-EP-{Guid.NewGuid():N}"[..16];
        var origin = await _seed.SampleAsync(section, SampleStatus.RetestRequested, ApprovalStatus.Approved, WorkflowStep.Approved);
        var retest = await _seed.SampleAsync(section, SampleStatus.InTesting, ApprovalStatus.Pending, WorkflowStep.Running);

        await using var db = _fixture.CreateDbContext();
        var originRow = await db.Samples.SingleAsync(s => s.Id == origin.Sample.Id);
        var retestRow = await db.Samples.SingleAsync(s => s.Id == retest.Sample.Id);
        originRow.OosGroupCode = code;
        retestRow.OriginSampleId = originRow.Id;
        retestRow.OosGroupCode = code;
        await db.SaveChangesAsync();

        return code;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-OOS-001")]
    public async Task Get_RefusesAnonymousWith401_AndCallerWithoutOosManageWith403()
    {
        var lab = await _seed.SectionAsync();
        var viewerOnly = await _seed.UserAsync(RoleType.Analyst, [PermissionConstants.OosView], lab);

        var (app, client) = await StartHostAsync();
        await using (app)
        {
            using var anon = await GetOosTrackingAsync(client, token: null);
            Assert.Equal(HttpStatusCode.Unauthorized, anon.StatusCode);

            var token = await LoginAsync(client, viewerOnly.Username);
            using var forbidden = await GetOosTrackingAsync(client, token);
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-OOS-001")]
    public async Task Get_ForwardsReadableSectionScope_HidesOtherSections_EmptyForNoMembership_AllForViewAll()
    {
        var labA = await _seed.SectionAsync();
        var labB = await _seed.SectionAsync();
        var groupA = await SeedLegacyGroupAsync(labA);
        var groupB = await SeedLegacyGroupAsync(labB);

        var headA = await _seed.UserAsync(RoleType.SectionHead, [PermissionConstants.OosManage], labA);
        var noSections = await _seed.UserAsync(RoleType.SectionHead, [PermissionConstants.OosManage]);
        var viewAll = await _seed.UserAsync(RoleType.Qa, [PermissionConstants.OosManage, PermissionConstants.SectionsViewAll]);

        static List<string> ExtractGroupCodes(string body)
        {
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.GetProperty("data").EnumerateArray()
                .Select(e => e.GetProperty("oosGroupCode").GetString()!)
                .ToList();
        }

        var (app, client) = await StartHostAsync();
        await using (app)
        {
            var tokenA = await LoginAsync(client, headA.Username);
            using (var resA = await GetOosTrackingAsync(client, tokenA))
            {
                Assert.Equal(HttpStatusCode.OK, resA.StatusCode);
                var codesA = ExtractGroupCodes(await resA.Content.ReadAsStringAsync());
                Assert.Contains(groupA, codesA);
                Assert.DoesNotContain(groupB, codesA);
            }

            var tokenNone = await LoginAsync(client, noSections.Username);
            using (var resNone = await GetOosTrackingAsync(client, tokenNone))
            {
                Assert.Equal(HttpStatusCode.OK, resNone.StatusCode);
                var codesNone = ExtractGroupCodes(await resNone.Content.ReadAsStringAsync());
                Assert.Empty(codesNone);
            }

            var tokenAll = await LoginAsync(client, viewAll.Username);
            using (var resAll = await GetOosTrackingAsync(client, tokenAll))
            {
                Assert.Equal(HttpStatusCode.OK, resAll.StatusCode);
                var codesAll = ExtractGroupCodes(await resAll.Content.ReadAsStringAsync());
                Assert.Contains(groupA, codesAll);
                Assert.Contains(groupB, codesAll);
            }
        }
    }
}
