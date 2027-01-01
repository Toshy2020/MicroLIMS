using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Real HTTP requests against AuditTrailReviewsController through TestServer,
// ExceptionMiddleware, ValidationFilter, the real permission policies
// (PermissionPolicyProvider + PermissionAuthorizationHandler), the audit
// pipeline, and PostgreSQL. Only sign-in is replaced by the X-Test-User header,
// which loads that user's real role and permissions from the database.
[Collection("PostgresDatabaseCollection")]
public class AuditTrailReviewHttpPostgresTests(PostgresTestFixture fixture)
{
    private const string TestPassword = "AuditReview!9xPass";

    private static readonly JsonSerializerOptions JsonOptions = CreateJsonOptions();

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        ApiJsonOptions.Configure(options);
        return options;
    }

    private sealed class HeaderAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var rawId) ||
                !int.TryParse(rawId.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var userId))
            {
                return AuthenticateResult.NoResult();
            }

            var db = Context.RequestServices.GetRequiredService<MicroLimsDbContext>();
            var user = await db.Users
                .AsNoTracking()
                .Where(u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive)
                .Select(u => new
                {
                    u.Id,
                    u.Username,
                    u.RoleId,
                    RoleType = u.Role!.Type
                })
                .FirstOrDefaultAsync();

            if (user is null)
                return AuthenticateResult.Fail("Unknown test user.");

            var permissions = await db.RolePermissions
                .AsNoTracking()
                .Where(rp => rp.RoleId == user.RoleId && rp.Permission != null)
                .Select(rp => rp.Permission!.Code)
                .ToListAsync();

            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, user.Id.ToString(CultureInfo.InvariantCulture)),
                new(ClaimTypes.Name, user.Username),
                new(ClaimTypes.Role, user.RoleType.ToString())
            };
            foreach (var code in permissions)
                claims.Add(new Claim("permission", code));

            var identity = new ClaimsIdentity(claims, "Test");
            return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "Test"));
        }
    }

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync(TimeProvider clock)
    {
        var cs = fixture.TestConnectionString;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = cs
        });
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);
        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.AddAuthentication("Test")
            .AddScheme<AuthenticationSchemeOptions, HeaderAuthHandler>("Test", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddSingleton<IAuthorizationPolicyProvider, PermissionPolicyProvider>();
        builder.Services.AddSingleton<IAuthorizationHandler, PermissionAuthorizationHandler>();
        builder.Services.AddControllers(options => options.Filters.Add<ValidationFilter>())
            .AddApplicationPart(typeof(AuditTrailReviewsController).Assembly)
            .AddJsonOptions(o => ApiJsonOptions.Configure(o.JsonSerializerOptions));

        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMicroLimsAuditPipeline();
        app.MapControllers();
        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private static HttpRequestMessage CreateRequest(
        HttpMethod method,
        string url,
        int userId,
        object? body = null,
        string? ifMatch = null)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Add("X-Test-User", userId.ToString(CultureInfo.InvariantCulture));
        if (ifMatch is not null)
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        if (body is not null)
            request.Content = JsonContent.Create(body, options: JsonOptions);
        return request;
    }

    private static async Task<T> UnwrapOkAsync<T>(HttpResponseMessage response)
    {
        var raw = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200 OK, got {(int)response.StatusCode} {response.StatusCode}: {raw}");
        var payload = JsonSerializer.Deserialize<ApiResponse<T>>(raw, JsonOptions);
        Assert.NotNull(payload);
        Assert.True(payload!.Success, $"Expected success=true, got: {raw}");
        Assert.NotNull(payload.Data);
        return payload.Data!;
    }

    private static async Task<(int UserId, string FullName)> CreateUserWithPermissionsAsync(
        MicroLimsDbContext db,
        RoleType roleType,
        string prefix,
        params string[] permissionCodes)
    {
        var role = new Role
        {
            Name = TestData.Unique($"{prefix}_role_"),
            Type = roleType,
            IsSystemRole = false,
            IsActive = true
        };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        if (permissionCodes.Length > 0)
        {
            var permIds = await db.Permissions
                .AsNoTracking()
                .Where(p => permissionCodes.Contains(p.Code))
                .Select(p => p.Id)
                .ToListAsync();
            foreach (var permId in permIds)
                db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permId });
            await db.SaveChangesAsync();
        }

        var fullName = TestData.Unique($"HTTP {prefix} ");
        var user = new User
        {
            FullName = fullName,
            Username = TestData.Unique($"{prefix}_"),
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(TestPassword, 4),
            RoleId = role.Id,
            IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return (user.Id, fullName);
    }

    private static async Task<int> SeedAuditEntryAsync(
        MicroLimsDbContext db,
        int userId,
        DateTime timestampUtc,
        string entityName,
        string recordId)
    {
        var entry = new AuditLog
        {
            EntityName = entityName,
            EntityId = recordId,
            Action = "Update",
            NewValue = JsonSerializer.Serialize(new { Note = TestData.Unique("val_") }),
            UserId = userId,
            Timestamp = timestampUtc
        };
        db.AuditLogs.Add(entry);
        await db.SaveChangesAsync();
        return entry.Id;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-AUD-011")]
    [Trait("Requirement", "FS-AUD-012")]
    public async Task Full_review_flow_over_http_persists_state_signature_and_audit_entries()
    {
        var t0 = new DateTimeOffset(2026, 6, 15, 10, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(t0);
        var entityName = TestData.Unique("AtrHttpSample_");
        var recordId = TestData.Unique("REC-HTTP-");
        var title = TestData.Unique("HTTP Flow Review ");
        var note = TestData.Unique("Observed entry ");
        var conclusion = TestData.Unique("Review signed after check ");
        var closeComment = TestData.Unique("CAPA verified ");

        int qaUserId;
        string qaFullName;
        int entryId;
        await using (var arrangeDb = fixture.CreateDbContext(clock))
        {
            (qaUserId, qaFullName) = await CreateUserWithPermissionsAsync(
                arrangeDb,
                RoleType.Qa,
                "qa_http_flow",
                PermissionConstants.AuditView,
                PermissionConstants.AuditReview);
            entryId = await SeedAuditEntryAsync(arrangeDb, qaUserId, t0.UtcDateTime.AddMinutes(-30), entityName, recordId);
        }

        var (app, client) = await StartHostAsync(clock);
        await using var host = app;

        // 1. Start review
        var started = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                title,
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.Record,
                entityName,
                recordId))));

        Assert.Equal(AuditTrailReviewStatus.InProgress, started.Status);
        Assert.Equal(1, started.EntryCount);
        var reviewId = started.Id;

        // 2. Add finding (open findings do not block signing; advances review row version)
        var finding = await UnwrapOkAsync<AuditTrailReviewFindingDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{reviewId}/findings",
            qaUserId,
            new AddAuditTrailReviewFindingRequest(entryId, note))));

        Assert.Equal(AuditFindingStatus.Open, finding.Status);
        Assert.Equal(entryId, finding.AuditLogId);

        // Reload review to pick up the version bumped by adding the finding.
        var reloaded = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Get,
            $"/api/audit-trail-reviews/{reviewId}",
            qaUserId)));

        // 3. Sign with If-Match and the correct password
        var signed = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{reviewId}/sign",
            qaUserId,
            new SignAuditTrailReviewRequest(TestPassword, conclusion),
            ifMatch: $"\"{reloaded.Version}\"")));

        Assert.Equal(AuditTrailReviewStatus.Signed, signed.Status);
        Assert.Equal(AuditTrailReviewOutcome.FindingsRecorded, signed.Outcome);
        Assert.Equal(qaFullName, signed.SignerFullName);
        Assert.Equal(t0.UtcDateTime, signed.SignedAtUtc);

        // 4. Close finding after signing (allowed by AuditTrailReviewService; leaves signed review unchanged)
        var closed = await UnwrapOkAsync<AuditTrailReviewFindingDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/findings/{finding.Id}/close",
            qaUserId,
            new CloseAuditTrailReviewFindingRequest(closeComment))));

        Assert.Equal(AuditFindingStatus.Closed, closed.Status);

        // Verify persisted state and audit trail from a fresh DbContext with AsNoTracking (Rules 4.1 & 4.4).
        await using var assertDb = fixture.CreateDbContext(clock);

        var persistedReview = await assertDb.AuditTrailReviews
            .AsNoTracking()
            .SingleAsync(r => r.Id == reviewId);
        Assert.Equal(title, persistedReview.Title);
        Assert.Equal(AuditReviewScopeKind.Record, persistedReview.ScopeKind);
        Assert.Equal(entityName, persistedReview.ScopeEntityName);
        Assert.Equal(recordId, persistedReview.ScopeRecordId);
        Assert.Equal(1, persistedReview.EntryCount);
        Assert.True(persistedReview.CutoffAuditLogId >= entryId);
        Assert.Equal(qaUserId, persistedReview.StartedByUserId);
        Assert.Equal(t0.UtcDateTime, persistedReview.StartedAtUtc);
        Assert.Equal(AuditTrailReviewStatus.Signed, persistedReview.Status);
        Assert.Equal(AuditTrailReviewOutcome.FindingsRecorded, persistedReview.Outcome);
        Assert.Equal(conclusion, persistedReview.Conclusion);
        Assert.Equal(t0.UtcDateTime, persistedReview.SignedAtUtc);
        Assert.NotNull(persistedReview.ElectronicSignatureId);

        var persistedSignature = await assertDb.ElectronicSignatures
            .AsNoTracking()
            .SingleAsync(s => s.Id == persistedReview.ElectronicSignatureId);
        Assert.Equal(qaUserId, persistedSignature.UserId);
        Assert.Equal(qaFullName, persistedSignature.UserFullNameSnapshot);
        Assert.Equal(SignatureMeaning.AuditTrailReviewed, persistedSignature.MeaningOfSignature);
        Assert.Equal("AuditTrailReview", persistedSignature.EntityType);
        Assert.Equal(reviewId, persistedSignature.EntityId);
        Assert.Equal(t0.UtcDateTime, persistedSignature.SignedAt);
        Assert.Equal(conclusion, persistedSignature.Comment);

        var persistedFinding = await assertDb.AuditTrailReviewFindings
            .AsNoTracking()
            .SingleAsync(f => f.Id == finding.Id);
        Assert.Equal(reviewId, persistedFinding.ReviewId);
        Assert.Equal(entryId, persistedFinding.AuditLogId);
        Assert.Equal(note, persistedFinding.Note);
        Assert.Equal(AuditFindingStatus.Closed, persistedFinding.Status);
        Assert.Equal(qaUserId, persistedFinding.RecordedByUserId);
        Assert.Equal(t0.UtcDateTime, persistedFinding.RecordedAtUtc);
        Assert.Equal(closeComment, persistedFinding.ClosedComment);
        Assert.Equal(qaUserId, persistedFinding.ClosedByUserId);
        Assert.Equal(t0.UtcDateTime, persistedFinding.ClosedAtUtc);

        var reviewAudit = await assertDb.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == nameof(AuditTrailReview) && a.EntityId == reviewId.ToString(CultureInfo.InvariantCulture))
            .ToListAsync();
        Assert.Contains(reviewAudit, a => a.Action == "Create" && a.UserId == qaUserId && !string.IsNullOrEmpty(a.NewValue));
        Assert.Contains(reviewAudit, a => a.Action == "Update" && a.UserId == qaUserId && !string.IsNullOrEmpty(a.PreviousValue) && !string.IsNullOrEmpty(a.NewValue));

        var findingAudit = await assertDb.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == nameof(AuditTrailReviewFinding) && a.EntityId == finding.Id.ToString(CultureInfo.InvariantCulture))
            .ToListAsync();
        Assert.Contains(findingAudit, a => a.Action == "Create" && a.UserId == qaUserId && !string.IsNullOrEmpty(a.NewValue));
        Assert.Contains(findingAudit, a => a.Action == "Update" && a.UserId == qaUserId && !string.IsNullOrEmpty(a.PreviousValue) && !string.IsNullOrEmpty(a.NewValue));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-AUD-011")]
    public async Task Validation_refusals_return_400_and_save_nothing()
    {
        var t0 = new DateTimeOffset(2026, 6, 15, 11, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(t0);
        var entityName = TestData.Unique("AtrHttpVal_");
        var recordId = TestData.Unique("REC-VAL-");

        int qaUserId;
        int entryId;
        await using (var arrangeDb = fixture.CreateDbContext(clock))
        {
            (qaUserId, _) = await CreateUserWithPermissionsAsync(
                arrangeDb,
                RoleType.Qa,
                "qa_http_val",
                PermissionConstants.AuditView,
                PermissionConstants.AuditReview);
            entryId = await SeedAuditEntryAsync(arrangeDb, qaUserId, t0.UtcDateTime.AddMinutes(-20), entityName, recordId);
        }

        var (app, client) = await StartHostAsync(clock);
        await using var host = app;

        // Empty title -> 400
        var emptyTitleResp = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                "",
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.Record,
                entityName,
                recordId)));
        Assert.Equal(HttpStatusCode.BadRequest, emptyTitleResp.StatusCode);

        // Title over 200 characters -> 400
        var longTitleResp = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                new string('T', 201),
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.Record,
                entityName,
                recordId)));
        Assert.Equal(HttpStatusCode.BadRequest, longTitleResp.StatusCode);

        // Start one valid review to exercise finding and conclusion refusals
        var started = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                TestData.Unique("Valid Review "),
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.Record,
                entityName,
                recordId))));

        // Empty finding note -> 400
        var emptyNoteResp = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{started.Id}/findings",
            qaUserId,
            new AddAuditTrailReviewFindingRequest(entryId, "")));
        Assert.Equal(HttpStatusCode.BadRequest, emptyNoteResp.StatusCode);

        // Empty conclusion -> 400
        var emptyConclusionResp = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{started.Id}/sign",
            qaUserId,
            new SignAuditTrailReviewRequest(TestPassword, ""),
            ifMatch: $"\"{started.Version}\""));
        Assert.Equal(HttpStatusCode.BadRequest, emptyConclusionResp.StatusCode);

        await using var assertDb = fixture.CreateDbContext(clock);
        var reviewsForUser = await assertDb.AuditTrailReviews
            .AsNoTracking()
            .Where(r => r.StartedByUserId == qaUserId)
            .ToListAsync();
        var onlyReview = Assert.Single(reviewsForUser);
        Assert.Equal(started.Id, onlyReview.Id);
        Assert.Equal(AuditTrailReviewStatus.InProgress, onlyReview.Status);
        Assert.Null(onlyReview.ElectronicSignatureId);
        Assert.Null(onlyReview.Conclusion);

        Assert.False(await assertDb.AuditTrailReviewFindings
            .AsNoTracking()
            .AnyAsync(f => f.ReviewId == started.Id));
        Assert.False(await assertDb.ElectronicSignatures
            .AsNoTracking()
            .AnyAsync(s => s.EntityType == "AuditTrailReview" && s.EntityId == started.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-AUD-011")]
    public async Task Sign_with_wrong_password_is_refused_and_not_signed()
    {
        var t0 = new DateTimeOffset(2026, 6, 15, 12, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(t0);

        int qaUserId;
        await using (var arrangeDb = fixture.CreateDbContext(clock))
        {
            (qaUserId, _) = await CreateUserWithPermissionsAsync(
                arrangeDb,
                RoleType.Qa,
                "qa_http_badpw",
                PermissionConstants.AuditView,
                PermissionConstants.AuditReview);
        }

        var (app, client) = await StartHostAsync(clock);
        await using var host = app;

        var started = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                TestData.Unique("Wrong Password Review "),
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.All))));

        var response = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{started.Id}/sign",
            qaUserId,
            new SignAuditTrailReviewRequest("WrongPassword!123", TestData.Unique("Attempted conclusion ")),
            ifMatch: $"\"{started.Version}\""));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        await using var assertDb = fixture.CreateDbContext(clock);
        var persisted = await assertDb.AuditTrailReviews
            .AsNoTracking()
            .SingleAsync(r => r.Id == started.Id);
        Assert.Equal(AuditTrailReviewStatus.InProgress, persisted.Status);
        Assert.Null(persisted.ElectronicSignatureId);
        Assert.Null(persisted.SignedAtUtc);
        Assert.Null(persisted.Conclusion);

        Assert.False(await assertDb.ElectronicSignatures
            .AsNoTracking()
            .AnyAsync(s => s.EntityType == "AuditTrailReview" && s.EntityId == started.Id));
        Assert.True(await assertDb.AuditLogs
            .AsNoTracking()
            .AnyAsync(a => a.EntityName == "ElectronicSignature"
                && a.Action == "SignatureFailed"
                && a.EntityId == $"AuditTrailReview:{started.Id}"
                && a.UserId == qaUserId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-AUD-011")]
    public async Task Sign_with_stale_if_match_is_refused_and_not_signed()
    {
        var t0 = new DateTimeOffset(2026, 6, 15, 13, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(t0);
        var entityName = TestData.Unique("AtrHttpStale_");
        var recordId = TestData.Unique("REC-STALE-");

        int qaUserId;
        int entryId;
        await using (var arrangeDb = fixture.CreateDbContext(clock))
        {
            (qaUserId, _) = await CreateUserWithPermissionsAsync(
                arrangeDb,
                RoleType.Qa,
                "qa_http_stale",
                PermissionConstants.AuditView,
                PermissionConstants.AuditReview);
            entryId = await SeedAuditEntryAsync(arrangeDb, qaUserId, t0.UtcDateTime.AddMinutes(-15), entityName, recordId);
        }

        var (app, client) = await StartHostAsync(clock);
        await using var host = app;

        var started = await UnwrapOkAsync<AuditTrailReviewDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            qaUserId,
            new StartAuditTrailReviewRequest(
                TestData.Unique("Stale Version Review "),
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.Record,
                entityName,
                recordId))));

        var staleVersion = started.Version;

        // Adding a finding advances the review's row version (xmin).
        await UnwrapOkAsync<AuditTrailReviewFindingDto>(await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{started.Id}/findings",
            qaUserId,
            new AddAuditTrailReviewFindingRequest(entryId, TestData.Unique("Note bumping version ")))));

        var response = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            $"/api/audit-trail-reviews/{started.Id}/sign",
            qaUserId,
            new SignAuditTrailReviewRequest(TestPassword, TestData.Unique("Stale sign attempt ")),
            ifMatch: $"\"{staleVersion}\""));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

        await using var assertDb = fixture.CreateDbContext(clock);
        var persisted = await assertDb.AuditTrailReviews
            .AsNoTracking()
            .SingleAsync(r => r.Id == started.Id);
        Assert.Equal(AuditTrailReviewStatus.InProgress, persisted.Status);
        Assert.Null(persisted.ElectronicSignatureId);
        Assert.Null(persisted.SignedAtUtc);
        Assert.Null(persisted.Conclusion);

        Assert.False(await assertDb.ElectronicSignatures
            .AsNoTracking()
            .AnyAsync(s => s.EntityType == "AuditTrailReview" && s.EntityId == started.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-AUD-011")]
    public async Task User_without_audit_review_permission_gets_403_over_http()
    {
        var t0 = new DateTimeOffset(2026, 6, 15, 14, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(t0);

        int viewOnlyUserId;
        await using (var arrangeDb = fixture.CreateDbContext(clock))
        {
            (viewOnlyUserId, _) = await CreateUserWithPermissionsAsync(
                arrangeDb,
                RoleType.SectionHead,
                "sh_http_viewonly",
                PermissionConstants.AuditView);
        }

        var (app, client) = await StartHostAsync(clock);
        await using var host = app;

        var response = await client.SendAsync(CreateRequest(
            HttpMethod.Post,
            "/api/audit-trail-reviews",
            viewOnlyUserId,
            new StartAuditTrailReviewRequest(
                TestData.Unique("Forbidden Start "),
                t0.UtcDateTime.AddHours(-1),
                t0.UtcDateTime,
                AuditReviewScopeKind.All)));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);

        await using var assertDb = fixture.CreateDbContext(clock);
        Assert.False(await assertDb.AuditTrailReviews
            .AsNoTracking()
            .AnyAsync(r => r.StartedByUserId == viewOnlyUserId));
    }
}
