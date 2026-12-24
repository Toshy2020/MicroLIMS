using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 at the HTTP boundary: the real controllers, the real exception middleware and a real database. The test host
// replaces only sign-in (a header names the user) and the permission lookup; section scope is the real one.
[Collection("PostgresDatabaseCollection")]
public class IncubationStartHttpPostgresTests(PostgresTestFixture fixture)
{
    private sealed class HeaderAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var id)) return Task.FromResult(AuthenticateResult.NoResult());
            var identity = new ClaimsIdentity(
                [new Claim(ClaimTypes.NameIdentifier, id.ToString()), new Claim(ClaimTypes.Role, RoleType.SectionHead.ToString())], "Test");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Test")));
        }
    }

    private sealed class AllowAllPolicies : IAuthorizationPolicyProvider
    {
        private static readonly AuthorizationPolicy Allow = new AuthorizationPolicyBuilder("Test").RequireAuthenticatedUser().Build();
        public Task<AuthorizationPolicy> GetDefaultPolicyAsync() => Task.FromResult(Allow);
        public Task<AuthorizationPolicy?> GetFallbackPolicyAsync() => Task.FromResult<AuthorizationPolicy?>(Allow);
        public Task<AuthorizationPolicy?> GetPolicyAsync(string policyName) => Task.FromResult<AuthorizationPolicy?>(Allow);
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync(params IInterceptor[] interceptors)
    {
        var cs = fixture.TestConnectionString;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = cs });
        builder.Services.AddMicroLimsDbContext(opt => { opt.UseNpgsql(cs); if (interceptors.Length > 0) opt.AddInterceptors(interceptors); });
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, HeaderAuthHandler>("Test", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddSingleton<IAuthorizationPolicyProvider, AllowAllPolicies>();
        builder.Services.AddControllers(options => options.Filters.Add<ValidationFilter>())
            .AddApplicationPart(typeof(TestWorkflowController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.MapControllers();
        // A request that adds a second open incubation straight to the context: no check in front of it, so the
        // unique index is all that stands between it and a duplicate.
        app.MapPost("/test/duplicate-open-incubation/{orderId:int}", async (int orderId, MicroLimsDbContext db) =>
        {
            db.Incubations.Add(new Incubation { TestOrderId = orderId, StepName = "Selective Broth", StepNumber = 2, StageNumber = 1, StartedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
            return Results.Ok();
        }).AllowAnonymous();
        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private static HttpRequestMessage Post(string url, int userId, object body)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        request.Headers.Add("X-Test-User", userId.ToString());
        return request;
    }

    // The order sits at the second broth step with the first one read out, as in the race tests.
    private Task<IncubationStartRacePostgresTests.Chain> SeedAsync(IncubationStartRacePostgresTests.Done done = IncubationStartRacePostgresTests.Done.BrothEnrichment) =>
        new IncubationStartRacePostgresTests(fixture, new Xunit.Sdk.TestOutputHelper()).SeedChainAsync(done);

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task The_request_that_loses_the_race_gets_the_coded_refusal_and_the_winner_succeeds()
    {
        var chain = await SeedAsync();
        var (orderId, lotId, incubatorId) = (chain.OrderIds[0], chain.SelectiveLotId, chain.IncubatorId);
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        // Both requests reach the server while the order is locked by someone else; when the lock is released the
        // first to take it starts the incubation and the other is refused.
        await using var holder = new NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var lockCmd = new NpgsqlCommand("SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR UPDATE", holder, tx))
        {
            lockCmd.Parameters.AddWithValue("id", orderId);
            await lockCmd.ExecuteScalarAsync();
        }

        var body = new { stepName = "Selective Broth", mediaLotId = lotId, incubatorId };
        var url = $"/api/test-workflow/{orderId}/select-media";
        var one = client.SendAsync(Post(url, fixture.SeededUserId, body));
        var two = client.SendAsync(Post(url, fixture.SeededUserId, body));

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (await WaitingBackendsAsync() < 2)
        {
            Assert.True(DateTime.UtcNow < deadline, "Both requests never waited on the order lock.");
            await Task.Delay(20);
        }
        await tx.CommitAsync();

        var responses = await Task.WhenAll(one, two);
        var ok = responses.Where(r => r.StatusCode == HttpStatusCode.OK).ToList();
        var refused = responses.Where(r => r.StatusCode == HttpStatusCode.BadRequest).ToList();
        Assert.Single(ok);
        var refusal = Assert.Single(refused);
        var text = await refusal.Content.ReadAsStringAsync();
        Assert.Contains("Incubation.MediaAlreadySelected", text);
        Assert.Contains("Selective Broth", text);

        await using var assert = fixture.CreateDbContext();
        var rows = await assert.Incubations.AsNoTracking().Where(i => i.TestOrderId == orderId && i.StepName == "Selective Broth").ToListAsync();
        Assert.Single(rows);
        Assert.Null(rows[0].CompletedAt);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task A_violation_of_the_open_incubation_index_is_a_409_with_the_coded_message()
    {
        var orderId = (await SeedAsync()).OrderIds[0];
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Incubations.Add(new Incubation { TestOrderId = orderId, StepName = "Selective Broth", StepNumber = 2, StageNumber = 1, StartedAt = DateTime.UtcNow });
            await arrange.SaveChangesAsync();
        }
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var response = await client.PostAsync($"/test/duplicate-open-incubation/{orderId}", null);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.Contains("Incubation.StartedByAnotherRequest", text);
        Assert.DoesNotContain("duplicate key", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("IX_Incubations", text, StringComparison.Ordinal);
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(1, await assert.Incubations.AsNoTracking().CountAsync(i => i.TestOrderId == orderId && i.StepName == "Selective Broth"));
    }

    // A database failure while saving a start is the exception middleware's to report. The controller used to turn
    // every exception but the concurrency one into a 400 carrying the raw EF text.
    private sealed class FailingSave : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default) =>
            throw new DbUpdateException("raw Entity Framework text that must not reach the analyst");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_database_update_failure_in_the_session_start_does_not_reach_the_client_as_a_bad_request_with_raw_text()
    {
        var chain = await SeedAsync(IncubationStartRacePostgresTests.Done.Nothing);
        var (app, client) = await StartHostAsync(new FailingSave());
        await using var _ = app;

        var response = await client.SendAsync(Post($"/api/pathogen-session/{chain.SampleId}/start-tsb", fixture.SeededUserId,
            new { mediaLotId = chain.BrothLotId, incubatorEquipmentId = chain.IncubatorId, incubationStartUtc = DateTime.UtcNow }));

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("raw Entity Framework text", text, StringComparison.Ordinal);
        Assert.Contains("An unexpected error occurred.", text, StringComparison.Ordinal);
    }

    // A lost connection or a deadlock is a DbException (not a DbUpdateException): the controller's catch-all must let
    // it through so the middleware answers, on every session action.
    private sealed class FailingConnection : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default) =>
            throw new NpgsqlException("connection lost: raw database text that must not reach the analyst");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_lost_database_connection_in_the_session_start_is_a_500_without_the_raw_text()
    {
        var chain = await SeedAsync(IncubationStartRacePostgresTests.Done.Nothing);
        var (app, client) = await StartHostAsync(new FailingConnection());
        await using var _ = app;

        var response = await client.SendAsync(Post($"/api/pathogen-session/{chain.SampleId}/start-tsb", fixture.SeededUserId,
            new { mediaLotId = chain.BrothLotId, incubatorEquipmentId = chain.IncubatorId, incubationStartUtc = DateTime.UtcNow }));

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("raw database text", text, StringComparison.Ordinal);
        Assert.Contains("An unexpected error occurred.", text, StringComparison.Ordinal);
    }

    // EF Core wraps a transient connection failure in a plain InvalidOperationException: the controller must not turn
    // it into a 400 with its text either.
    private sealed class WrappedFailure : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("An exception has been raised that is likely due to a transient failure. raw wrapped text",
                new NpgsqlException("connection lost"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-001")]
    public async Task A_database_failure_wrapped_by_EF_in_an_InvalidOperationException_is_a_500_without_its_text()
    {
        var chain = await SeedAsync(IncubationStartRacePostgresTests.Done.Nothing);
        var (app, client) = await StartHostAsync(new WrappedFailure());
        await using var _ = app;

        var response = await client.SendAsync(Post($"/api/pathogen-session/{chain.SampleId}/start-tsb", fixture.SeededUserId,
            new { mediaLotId = chain.BrothLotId, incubatorEquipmentId = chain.IncubatorId, incubationStartUtc = DateTime.UtcNow }));

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("raw wrapped text", text, StringComparison.Ordinal);
        Assert.Contains("An unexpected error occurred.", text, StringComparison.Ordinal);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_reading_for_a_location_no_start_covers_is_a_400_with_the_coded_message_and_nothing_is_saved()
    {
        var locations = new ConfirmatoryLocationsPostgresTests(fixture, new Xunit.Sdk.TestOutputHelper());
        var scene = await locations.SeedAsync();
        await locations.StartAsync(scene, [scene.Locations[0], scene.Locations[1]]);
        var (app, client) = await StartHostAsync();
        await using var _ = app;

        var response = await client.SendAsync(Post($"/api/pathogen-session/{scene.SampleId}/save-confirmatory-readings", fixture.SeededUserId,
            new { readings = new[] { new { locationPathogenObservationId = scene.Observations[2], mediumIndex = 0, materialId = scene.MaterialId, observation = "GrowthConforming" } } }));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.Contains("Pathogen.ConfirmatoryLocationNotCovered", text);
        // A business refusal keeps its own sentence.
        Assert.Contains("No confirmatory incubation covers", text);
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(0, await assert.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => p.LocationPathogenObservationId == scene.Observations[2]));
    }

    private async Task<long> WaitingBackendsAsync()
    {
        await using var db = fixture.CreateDbContext();
        return await db.Database.SqlQuery<long>(
            $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").SingleAsync();
    }
}
