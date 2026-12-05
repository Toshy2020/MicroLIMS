using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MicroLIMS.API.Configuration;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Middleware;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-IDN-001")]
public sealed class OrganismListControlPostgresTests(PostgresTestFixture fixture)
{
    private const string Endpoint = "/api/masterdata/organisms";
    private const string Password = "OrganismList-Test-0123!";

    [PostgresFact]
    public Task Organism_create_requires_master_data_permission() => RefuseAsync(HttpMethod.Post);

    [PostgresFact]
    public Task Organism_update_requires_master_data_permission() => RefuseAsync(HttpMethod.Put);

    [PostgresFact]
    public Task Organism_delete_requires_master_data_permission() => RefuseAsync(HttpMethod.Delete);

    private async Task RefuseAsync(HttpMethod method)
    {
        var (actorId, username) = await SeedUserAsync(RoleType.Analyst);
        var name = $"Generated {Guid.NewGuid():N}";
        int id;
        await using (var arrange = fixture.CreateDbContext())
        {
            var existing = new Organism { ScientificName = name, Genus = "Original" };
            arrange.Organisms.Add(existing);
            await arrange.SaveChangesAsync();
            id = existing.Id;
        }
        await using var host = await StartAsync();
        using var client = host.GetTestClient();
        await AuthenticateAsync(client, username);
        var attempted = $"Changed {Guid.NewGuid():N}";
        using var request = new HttpRequestMessage(method, method == HttpMethod.Post ? Endpoint : $"{Endpoint}/{id}");
        if (method != HttpMethod.Delete)
            request.Content = JsonContent.Create(new { scientificName = attempted, genus = "Changed" });
        using var result = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, result.StatusCode);

        await using var check = fixture.CreateDbContext();
        var stored = await check.Organisms.AsNoTracking().SingleAsync(o => o.Id == id);
        Assert.Equal((name, "Original"), (stored.ScientificName, stored.Genus));
        Assert.False(await check.Organisms.AsNoTracking().AnyAsync(o => o.ScientificName == attempted));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Organism) && a.UserId == actorId));
    }

    [PostgresFact]
    public async Task Organism_genus_is_trimmed_projected_and_audited_on_create_and_update()
    {
        var (actorId, username) = await SeedUserAsync(RoleType.SectionHead);
        await using var host = await StartAsync();
        using var client = host.GetTestClient();
        await AuthenticateAsync(client, username);
        var name = $"Generated {Guid.NewGuid():N}";
        using var created = await client.PostAsJsonAsync(Endpoint, new { scientificName = name, genus = "  Generated genus  " });
        created.EnsureSuccessStatusCode();
        using var createJson = JsonDocument.Parse(await created.Content.ReadAsStringAsync());
        var data = createJson.RootElement.GetProperty("data");
        var id = data.GetProperty("id").GetInt32();
        using var update = new HttpRequestMessage(HttpMethod.Put, $"{Endpoint}/{id}")
        {
            Content = JsonContent.Create(new { scientificName = name, genus = "  Revised genus   " })
        };
        update.Headers.TryAddWithoutValidation("If-Match", data.GetProperty("version").GetUInt32().ToString());
        using var updated = await client.SendAsync(update);
        updated.EnsureSuccessStatusCode();
        using var list = await client.GetAsync(Endpoint);
        list.EnsureSuccessStatusCode();
        using var listJson = JsonDocument.Parse(await list.Content.ReadAsStringAsync());
        var row = listJson.RootElement.GetProperty("data").EnumerateArray().Single(o => o.GetProperty("id").GetInt32() == id);
        Assert.Equal("Revised genus", row.GetProperty("genus").GetString());

        using var tooLong = await client.PostAsJsonAsync(Endpoint, new { scientificName = $"Generated {Guid.NewGuid():N}", genus = new string('G', 201) });
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);

        await using var check = fixture.CreateDbContext();
        Assert.Equal("Revised genus", (await check.Organisms.AsNoTracking().SingleAsync(o => o.Id == id)).Genus);
        var addAudit = await IdentificationPostgresSetup.AuditAsync(check, nameof(Organism), id, actorId, "Create");
        var updateAudit = await IdentificationPostgresSetup.AuditAsync(check, nameof(Organism), id, actorId, "Update");
        Assert.Equal("Generated genus", ReadGenus(addAudit.NewValue!));
        Assert.Equal("Generated genus", ReadGenus(updateAudit.PreviousValue!));
        Assert.Equal("Revised genus", ReadGenus(updateAudit.NewValue!));
    }

    private static string? ReadGenus(string json)
    {
        using var values = JsonDocument.Parse(json);
        return values.RootElement.GetProperty("Genus").GetString();
    }

    private async Task<(int Id, string Username)> SeedUserAsync(RoleType type)
    {
        await using var db = fixture.CreateDbContext();
        var role = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == type);
        var user = new User
        {
            Username = $"organism_{Guid.NewGuid():N}", FullName = "Organism policy test",
            PasswordHash = TestPasswords.Hash(Password), RoleId = role.Id, IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return (user.Id, user.Username);
    }

    private static async Task AuthenticateAsync(HttpClient client, string username)
    {
        using var login = await client.PostAsJsonAsync("/api/auth/login", new { username, password = Password });
        login.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await login.Content.ReadAsStringAsync());
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            json.RootElement.GetProperty("data").GetProperty("token").GetString());
    }

    private async Task<WebApplication> StartAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "OrganismList-LocalTest-Key-ABCDEFGHIJKLMNOPQRSTUVWXYZ-123456",
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client"
        });
        var jwt = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwt);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(fixture.TestConnectionString));
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.AddMicroLimsJwtAuthentication(jwt);
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddMicroLimsRateLimiting(builder.Configuration);
        builder.Services.AddControllers(options => options.Filters.Add<MustChangePasswordFilter>())
            .AddApplicationPart(typeof(OrganismMasterDataController).Assembly);
        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.UseRateLimiter();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }
}
