using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G47 round 1: an archived copy made by the real approval path (two laboratories, each decided by
// its own Section Head) is read through the real HTTP pipeline (authentication, exception
// middleware, JSON options), not only through the controller object.
[Collection("PostgresDatabaseCollection")]
public class ArchivedRecordsRealArchiveHttpPostgresTests(PostgresTestFixture fixture)
{
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    [PostgresFact]
    public async Task RealTwoLaboratoryApproval_ArchiveFollowsScopeOverHttp()
    {
        var storage = new MemoryStorage();
        var section = await _scenarios.SectionAsync();
        var second = await _scenarios.SectionAsync();
        var reviewer = await _scenarios.ReviewerAsync(section, second);
        var headA = await _scenarios.HeadAsync(section);
        var headB = await _scenarios.HeadAsync(second);
        var analyst = await _scenarios.AnalystAsync(section);
        var both = await _scenarios.ReviewerAsync(section, second);
        var neither = await _scenarios.ReviewerAsync();

        var origin = await _scenarios.UnderApprovalAsync(section, reviewer.Id, analystId: analyst.Id);
        await _scenarios.AddSectionAsync(origin, second, ApprovalStatus.Reviewed, WorkflowStep.Reviewed,
            SectionSignoffStatus.UnderApproval, reviewer.Id);
        await AddLocationAndProjectionAsync(origin, analyst);
        await DecideAsync(storage, origin.Sample.Id, headA.Id, section.Id);
        await using (var verify = fixture.CreateDbContext())
            Assert.False(await verify.ArchivedRecords.AsNoTracking().AnyAsync(r => r.EntityId == origin.Sample.Id));
        await DecideAsync(storage, origin.Sample.Id, headB.Id, second.Id);

        ArchivedRecord archive;
        await using (var verify = fixture.CreateDbContext())
            archive = await verify.ArchivedRecords.AsNoTracking().SingleAsync(r => r.EntityType == "Sample" && r.EntityId == origin.Sample.Id);
        Assert.True(archive.SizeBytes > 0);

        await using var host = await StartHostAsync(storage);
        var url = $"/api/archived-records?entityType=Sample&entityId={origin.Sample.Id}";

        // Head of one laboratory: the row is listed without detail; the download is refused with its code.
        var partialToken = await TokenAsync(host.App, headA.Id);
        using (var list = await GetAsync(host.Client, url, partialToken))
        {
            Assert.Equal(HttpStatusCode.OK, list.StatusCode);
            var body = await list.Content.ReadAsStringAsync();
            using var json = JsonDocument.Parse(body);
            var row = Assert.Single(json.RootElement.GetProperty("data").EnumerateArray());
            Assert.Equal(["canDownload", "entityId", "entityType", "generatedAt", "id"],
                row.EnumerateObject().Select(p => p.Name).OrderBy(n => n).ToArray());
            Assert.False(row.GetProperty("canDownload").GetBoolean());
            foreach (var hidden in new[] { archive.Reason, archive.GeneratedByNameSnapshot, archive.FileName, archive.DocumentId, archive.ContentSha256, archive.StoragePath })
                Assert.DoesNotContain(hidden, body, StringComparison.OrdinalIgnoreCase);
        }
        using (var denied = await GetAsync(host.Client, $"/api/archived-records/{archive.Id}/download", partialToken))
        {
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
            var body = await denied.Content.ReadAsStringAsync();
            Assert.Contains(MessageCodes.ReportArchiveNeedsAllLaboratories, body);
            Assert.DoesNotContain(archive.FileName, body);
            Assert.DoesNotContain(archive.StoragePath, body);
        }
        Assert.Equal(0, storage.Reads);

        // Viewer of neither: empty list, 404 with the same body as an unknown id.
        var noneToken = await TokenAsync(host.App, neither.Id);
        using (var list = await GetAsync(host.Client, url, noneToken))
            Assert.Empty(JsonDocument.Parse(await list.Content.ReadAsStringAsync()).RootElement.GetProperty("data").EnumerateArray());
        using var noAccess = await GetAsync(host.Client, $"/api/archived-records/{archive.Id}/download", noneToken);
        var unknownId = archive.Id + 500000;
        using var unknown = await GetAsync(host.Client, $"/api/archived-records/{unknownId}/download", noneToken);
        Assert.Equal(HttpStatusCode.NotFound, noAccess.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal((await unknown.Content.ReadAsStringAsync()).Replace(unknownId.ToString(), "{id}"),
            (await noAccess.Content.ReadAsStringAsync()).Replace(archive.Id.ToString(), "{id}"));

        // Viewer of both: the real PDF, integrity verified.
        var fullToken = await TokenAsync(host.App, both.Id);
        using var ok = await GetAsync(host.Client, $"/api/archived-records/{archive.Id}/download", fullToken);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("application/pdf", ok.Content.Headers.ContentType?.MediaType);
        Assert.Equal("verified", ok.Headers.GetValues("X-Archive-Integrity").Single());
        var bytes = await ok.Content.ReadAsByteArrayAsync();
        Assert.Equal(archive.ContentSha256, Convert.ToHexString(SHA256.HashData(bytes)));
        Assert.StartsWith("%PDF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
    }

    private async Task DecideAsync(IFileStorageService storage, int sampleId, int actorId, int sectionId)
    {
        await using var act = fixture.CreateDbContext();
        act.CurrentUserId = actorId;
        await TestServiceFactory.SampleApproval(act, storage).DecideAsync(sampleId, actorId, ActionGuardScenarios.Password,
            ApprovalDecision.Approve, null, null, sectionId: sectionId);
    }

    private async Task AddLocationAndProjectionAsync(ActionGuardScenarios.SampleSeed seed, User analyst)
    {
        await using var arrange = fixture.CreateDbContext();
        var order = seed.Orders[0];
        var location = new SampleLocation
        {
            SampleId = seed.Sample.Id, TestOrderId = order.Id, LocationType = LocationType.WaterSamplingPoint,
            Status = ResultStatus.WithinLimits, ReportedResult = "12", EnteredByUserId = analyst.Id, EnteredAt = ActionGuardScenarios.Now
        };
        arrange.SampleLocations.Add(location);
        await arrange.SaveChangesAsync();
        arrange.ResultRecords.Add(new ResultRecord
        {
            SampleId = seed.Sample.Id, TestOrderId = order.Id, TestCode = order.TestCode, SourceTable = nameof(SampleLocation),
            SourceId = location.Id, SampleStatus = SampleStatus.UnderApproval, ResultEnteredByUserId = analyst.Id,
            ResultEnteredAt = ActionGuardScenarios.Now, UpdatedAt = ActionGuardScenarios.Now
        });
        await arrange.SaveChangesAsync();
    }

    private sealed class MemoryStorage : IFileStorageService
    {
        private readonly Dictionary<string, byte[]> _files = new();
        public int Reads { get; private set; }
        public Task<string> SaveAsync(string fileName, byte[] content) { _files[fileName] = content; return Task.FromResult(fileName); }
        public Task<byte[]> ReadAsync(string path)
        {
            Reads++;
            return _files.TryGetValue(path, out var c) ? Task.FromResult(c) : Task.FromException<byte[]>(new StoredFileNotFoundException(path));
        }
    }

    private sealed class TestApiHost(WebApplication app, HttpClient client) : IAsyncDisposable
    {
        public WebApplication App { get; } = app;
        public HttpClient Client { get; } = client;
        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await App.StopAsync();
            await App.DisposeAsync();
        }
    }

    private async Task<TestApiHost> StartHostAsync(IFileStorageService storage)
    {
        var cs = fixture.TestConnectionString!;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)),
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        });
        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));

        var frameworkHostedServices = builder.Services.Where(d => d.ServiceType == typeof(IHostedService)).ToHashSet();
        builder.Services.AddApplicationServices(builder.Configuration);
        for (var i = builder.Services.Count - 1; i >= 0; i--)
        {
            var d = builder.Services[i];
            if (d.ServiceType == typeof(IHostedService) && !frameworkHostedServices.Contains(d))
                builder.Services.RemoveAt(i);
        }
        builder.Services.Replace(ServiceDescriptor.Singleton(storage));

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
        .AddApplicationPart(typeof(ArchivedRecordsController).Assembly)
        .AddJsonOptions(options => ApiJsonOptions.Configure(options.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.MapControllers();
        await app.StartAsync();
        return new TestApiHost(app, app.GetTestClient());
    }

    private async Task<string> TokenAsync(WebApplication app, int userId)
    {
        await using var db = fixture.CreateDbContext();
        var info = await db.Users.AsNoTracking().Where(u => u.Id == userId)
            .Select(u => new { u.RoleId, RoleType = u.Role.Type, u.Role.PermissionVersion }).SingleAsync();
        await using var scope = app.Services.CreateAsyncScope();
        var perms = await scope.ServiceProvider.GetRequiredService<PermissionService>().GetPermissionCodesForRoleAsync(info.RoleId);
        return scope.ServiceProvider.GetRequiredService<IJwtTokenService>()
            .IssueToken(userId.ToString(), info.RoleType.ToString(), perms, info.RoleId, info.PermissionVersion);
    }

    private static async Task<HttpResponseMessage> GetAsync(HttpClient client, string url, string token)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await client.SendAsync(req);
    }
}
