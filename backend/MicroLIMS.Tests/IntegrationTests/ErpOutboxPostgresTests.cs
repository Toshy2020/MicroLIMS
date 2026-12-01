using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using MicroLIMS.API.Authorization;
using MicroLIMS.API.Controllers.Erp;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Filters;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Authentication;
using MicroLIMS.Infrastructure.Erp;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ErpOutboxPostgresTests
{
    private const string JwtSigningKey =
        "MDEyMzQ1Njc4OUFCQ0RFRjAxMjM0NTY3ODlBQkNERUYwMTIzNDU2Nzg5QUJDREVGMDEyMzQ1Njc4OUFCQ0RFRg==";

    private static readonly DateTimeOffset T0 = new(2026, 11, 29, 8, 0, 0, TimeSpan.Zero);

    private readonly PostgresTestFixture _fixture;

    public ErpOutboxPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _now;
        public MutableTimeProvider(DateTimeOffset initial) => _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
        public void SetUtcNow(DateTimeOffset now) => _now = now;
    }

    private sealed class InMemoryFileStorage : IFileStorageService
    {
        private readonly ConcurrentDictionary<string, byte[]> _files = new();
        public Task<string> SaveAsync(byte[] content, string folder, string fileName)
        {
            var key = $"{folder}/{fileName}";
            _files[key] = content;
            return Task.FromResult(key);
        }
        public Task<string> SaveAsync(string storageKey, byte[] content)
        {
            _files[storageKey] = content;
            return Task.FromResult(storageKey);
        }
        public Task<byte[]> ReadAsync(string storageKey) =>
            Task.FromResult(_files.TryGetValue(storageKey, out var bytes) ? bytes : Array.Empty<byte>());
        public Task DeleteAsync(string storageKey)
        {
            _files.TryRemove(storageKey, out _);
            return Task.CompletedTask;
        }
    }

    private sealed class ListLogger<T> : ILogger<T>
    {
        public ConcurrentQueue<string> Messages { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            Messages.Enqueue(formatter(state, exception));
            if (exception is not null)
                Messages.Enqueue(exception.ToString());
        }
    }

    private sealed record RecordedRequest(
        string Method,
        string Path,
        string? IdempotencyKey,
        string? Authorization,
        string? MessageType,
        string Body);

    private sealed class LocalHttpTestServer : IAsyncDisposable
    {
        private readonly HttpListener _listener;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _loop;
        private readonly Func<HttpListenerRequest, string, (int StatusCode, string Body)> _responder;

        public string BaseUrl { get; }
        public ConcurrentQueue<RecordedRequest> Requests { get; } = new();

        public LocalHttpTestServer(Func<HttpListenerRequest, string, (int StatusCode, string Body)> responder)
        {
            _responder = responder;
            var port = FindFreePort();
            BaseUrl = $"http://127.0.0.1:{port}/erp/inbound";
            _listener = new HttpListener();
            _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            _listener.Start();
            _loop = Task.Run(ListenAsync);
        }

        private async Task ListenAsync()
        {
            while (!_cts.IsCancellationRequested)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = await _listener.GetContextAsync();
                }
                catch (HttpListenerException) when (_cts.IsCancellationRequested)
                {
                    break;
                }
                catch (ObjectDisposedException)
                {
                    break;
                }

                string body;
                using (var reader = new StreamReader(ctx.Request.InputStream, Encoding.UTF8))
                    body = await reader.ReadToEndAsync();

                Requests.Enqueue(new RecordedRequest(
                    ctx.Request.HttpMethod,
                    ctx.Request.RawUrl ?? "/",
                    ctx.Request.Headers["Idempotency-Key"],
                    ctx.Request.Headers["Authorization"],
                    ctx.Request.Headers["X-Message-Type"],
                    body));

                var (status, responseBody) = _responder(ctx.Request, body);
                ctx.Response.StatusCode = status;
                var bytes = Encoding.UTF8.GetBytes(responseBody);
                ctx.Response.ContentType = "application/json";
                ctx.Response.ContentLength64 = bytes.Length;
                await ctx.Response.OutputStream.WriteAsync(bytes);
                ctx.Response.Close();
            }
        }

        private static int FindFreePort()
        {
            using var socket = new TcpListener(IPAddress.Loopback, 0);
            socket.Start();
            return ((IPEndPoint)socket.LocalEndpoint).Port;
        }

        public async ValueTask DisposeAsync()
        {
            _cts.Cancel();
            _listener.Stop();
            _listener.Close();
            try { await _loop; } catch { }
            _cts.Dispose();
        }
    }

    private MicroLimsDbContext CreateDbContext(TimeProvider? clock = null) =>
        clock is null ? _fixture.CreateDbContext() : _fixture.CreateDbContext(clock);

    private async Task CleanOutboxAsync()
    {
        await using var db = CreateDbContext();
        await db.IntegrationOutboxMessages.ExecuteDeleteAsync();
    }

    private static IntegrationOutboxDispatcher NewDispatcher(
        MicroLimsDbContext db,
        IConfiguration config,
        TimeProvider clock,
        HttpClient? httpClient = null,
        IFileStorageService? storage = null,
        ILogger<RestErpTransport>? restLogger = null)
    {
        var labClock = new LabClock(clock, TimeZoneInfo.Utc);
        var audit = new AuditEventService(db, new DatabaseSequenceHelper(db), clock);
        var notifications = new NotificationPublisher(db, clock, config: null, clock: labClock);
        var rest = new RestErpTransport(httpClient ?? new HttpClient(), config, restLogger);
        var file = new AgentFileErpTransport();
        var router = new IntegrationChannelRouter(config, rest, file);
        return new IntegrationOutboxDispatcher(db, router, storage ?? new InMemoryFileStorage(), audit, config, labClock, notifications);
    }

    private static IConfiguration BuildConfig(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private static IntegrationOutboxMessage NewOutboxMessage(
        string orderingKey,
        string type = "UsageDecision",
        IntegrationOutboxStatus status = IntegrationOutboxStatus.Pending,
        DateTime? nextAttemptAtUtc = null,
        string? attachmentKey = null,
        string? attachmentSha = null) => new()
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = orderingKey,
            Type = type,
            InspectionLotNumber = orderingKey,
            PayloadJson = $"{{\"lot\":\"{orderingKey}\"}}",
            AttachmentStorageKey = attachmentKey,
            AttachmentSha256 = attachmentSha,
            MessageGuid = Guid.NewGuid(),
            Status = status,
            Attempts = 0,
            NextAttemptAtUtc = nextAttemptAtUtc ?? T0.UtcDateTime,
            CreatedAtUtc = T0.UtcDateTime
        };

    private async Task<(WebApplication App, HttpClient Client)> StartHostAsync(
        TimeProvider clock,
        Dictionary<string, string?> extraConfig,
        IFileStorageService? storage = null)
    {
        var cs = _fixture.TestConnectionString!;
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();

        var cfg = new Dictionary<string, string?>
        {
            ["Jwt:Key"] = JwtSigningKey,
            ["Jwt:Issuer"] = "MicroLIMS",
            ["Jwt:Audience"] = "MicroLIMS.Client",
            ["ConnectionStrings:DefaultConnection"] = cs
        };
        foreach (var (k, v) in extraConfig)
            cfg[k] = v;

        builder.Configuration.AddInMemoryCollection(cfg);

        var jwtSettings = JwtConfiguration.Resolve(builder.Configuration, builder.Environment);
        builder.Services.AddSingleton(jwtSettings);
        builder.Services.AddMicroLimsDbContext(opt => opt.UseNpgsql(cs));
        builder.Services.AddApplicationServices(builder.Configuration);

        builder.Services.Replace(ServiceDescriptor.Singleton(clock));
        builder.Services.Replace(ServiceDescriptor.Singleton<ILabClock>(_ => new LabClock(clock, TimeZoneInfo.Utc)));
        if (storage is not null)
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
        .AddApplicationPart(typeof(ErpOutboxController).Assembly)
        .AddJsonOptions(options => ApiJsonOptions.Configure(options.JsonSerializerOptions));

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

    private async Task<(string Token, int UserId)> IssueTokenForRoleAsync(WebApplication app, RoleType roleType)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        int roleId;
        int permVersion;
        int userId;
        string roleName;

        await using (var arrangeDb = CreateDbContext())
        {
            var role = new Role
            {
                Name = $"ERP-OUTBOX-{roleType}-{uid}",
                Type = roleType,
                IsSystemRole = false,
                IsActive = true
            };
            arrangeDb.Roles.Add(role);
            await arrangeDb.SaveChangesAsync();

            var codesToGrant = roleType switch
            {
                RoleType.SystemAdministrator => PermissionConstants.SystemAdministratorGrants,
                RoleType.SectionHead => [PermissionConstants.ErpMonitor],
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
                Username = $"erp_outbox_{roleType}_{uid}".ToLowerInvariant(),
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
        return (tokenService.IssueToken(userId.ToString(), roleName, perms, roleId, permVersion), userId);
    }

    [PostgresFact]
    public async Task Rest_delivery_succeeds_once_with_idempotency_header_and_does_not_resend()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (200, "{\"ok\":true}"));
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl
        });

        long msgId;
        Guid msgGuid;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-REST-01");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
            msgGuid = msg.MessageGuid;
        }

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock);
            Assert.True(await dispatcher.DispatchOnceAsync());
            Assert.False(await dispatcher.DispatchOnceAsync());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, persisted.Status);
            Assert.Equal(1, persisted.Attempts);
            Assert.Equal(T0.UtcDateTime, persisted.DeliveredAtUtc);
            Assert.Null(persisted.LastError);
        }

        Assert.Single(server.Requests);
        var req = server.Requests.First();
        Assert.Equal("POST", req.Method);
        Assert.Equal(msgGuid.ToString("D"), req.IdempotencyKey);
        Assert.Equal("UsageDecision", req.MessageType);
    }

    [PostgresFact]
    public async Task Concurrent_workers_claim_row_once()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) =>
        {
            Thread.Sleep(50);
            return (200, "{\"ok\":true}");
        });
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl
        });

        long msgId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-CONC-01");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        bool r1, r2;
        await using (var actDb1 = CreateDbContext(clock))
        await using (var actDb2 = CreateDbContext(clock))
        {
            var d1 = NewDispatcher(actDb1, config, clock);
            var d2 = NewDispatcher(actDb2, config, clock);

            var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var t1 = Task.Run(async () => { await gate.Task; return await d1.DispatchOnceAsync(); });
            var t2 = Task.Run(async () => { await gate.Task; return await d2.DispatchOnceAsync(); });
            gate.SetResult();

            var results = await Task.WhenAll(t1, t2);
            r1 = results[0];
            r2 = results[1];
        }

        Assert.Equal(1, (r1 ? 1 : 0) + (r2 ? 1 : 0));
        Assert.Single(server.Requests);

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, persisted.Status);
            Assert.Equal(1, persisted.Attempts);
        }
    }

    [PostgresFact]
    public async Task Retry_schedule_timestamps_exact_and_marks_failed_with_alert_after_max_attempts()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (500, "SAP unavailable"));
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl,
            ["Erp:MaxAttempts"] = "5"
        });

        long msgId;
        int adminId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            DbSeeder.Seed(arrangeDb);
            var admin = await arrangeDb.Users.AsNoTracking().FirstAsync(u => u.IsActive && u.Role!.Type == RoleType.SystemAdministrator);
            adminId = admin.Id;

            var msg = NewOutboxMessage("LOT-RETRY-01");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        var expectedDelays = new[]
        {
            TimeSpan.FromMinutes(1),
            TimeSpan.FromMinutes(5),
            TimeSpan.FromMinutes(15),
            TimeSpan.FromMinutes(60)
        };

        for (var attempt = 1; attempt <= 4; attempt++)
        {
            var attemptTime = clock.GetUtcNow().UtcDateTime;
            await using (var actDb = CreateDbContext(clock))
            {
                var dispatcher = NewDispatcher(actDb, config, clock);
                Assert.True(await dispatcher.DispatchOnceAsync());
                // Before backoff elapses, it must not be claimed again.
                Assert.False(await dispatcher.DispatchOnceAsync());
            }

            await using (var assertDb = CreateDbContext(clock))
            {
                var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
                Assert.Equal(IntegrationOutboxStatus.Pending, persisted.Status);
                Assert.Equal(attempt, persisted.Attempts);
                Assert.Equal(attemptTime + expectedDelays[attempt - 1], persisted.NextAttemptAtUtc);
            }

            clock.Advance(expectedDelays[attempt - 1]);
        }

        // 5th attempt hits MaxAttempts=5 -> Failed + notification alert.
        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock);
            Assert.True(await dispatcher.DispatchOnceAsync());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Failed, persisted.Status);
            Assert.Equal(5, persisted.Attempts);
            Assert.Contains("500", persisted.LastError);

            var alert = await assertDb.NotificationLogs.AsNoTracking()
                .FirstOrDefaultAsync(n => n.Type == "ErpOutboxDeliveryFailed"
                    && n.UserId == adminId
                    && n.TargetType == nameof(IntegrationOutboxMessage)
                    && n.TargetId == (int)msgId);
            Assert.NotNull(alert);
        }
    }

    [PostgresFact]
    public async Task Manual_retry_resets_to_pending_with_audit_and_enforces_erp_configure_permission()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);

        long failedId;
        long pendingId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            DbSeeder.Seed(arrangeDb);

            var failed = NewOutboxMessage("LOT-MAN-1", status: IntegrationOutboxStatus.Failed);
            failed.Attempts = 24;
            failed.LastError = "HTTP 503";
            var pending = NewOutboxMessage("LOT-MAN-2", status: IntegrationOutboxStatus.Pending);
            arrangeDb.IntegrationOutboxMessages.AddRange(failed, pending);
            await arrangeDb.SaveChangesAsync();
            failedId = failed.Id;
            pendingId = pending.Id;
        }

        var (app, client) = await StartHostAsync(clock, new Dictionary<string, string?>());
        await using var _ = app;

        // SectionHead (has Erp.Monitor, lacks Erp.Configure) -> 403 Forbidden.
        var (sectionHeadToken, _) = await IssueTokenForRoleAsync(app, RoleType.SectionHead);
        using (var forbiddenReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbox/{failedId}/retry"))
        {
            forbiddenReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", sectionHeadToken);
            var forbiddenResp = await client.SendAsync(forbiddenReq);
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenResp.StatusCode);
        }

        // SystemAdministrator (has Erp.Configure) -> 200 OK.
        var (adminToken, adminId) = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        clock.Advance(TimeSpan.FromMinutes(10));
        using (var okReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbox/{failedId}/retry"))
        {
            okReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", adminToken);
            var okResp = await client.SendAsync(okReq);
            Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
        }

        // Retrying a non-Failed message -> 400 with MessageCodes.ErpOutboxNotFailed.
        using (var badReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbox/{pendingId}/retry"))
        {
            badReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", adminToken);
            var badResp = await client.SendAsync(badReq);
            Assert.Equal(HttpStatusCode.BadRequest, badResp.StatusCode);
            var body = await badResp.Content.ReadAsStringAsync();
            Assert.Contains(MessageCodes.ErpOutboxNotFailed, body);
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == failedId);
            Assert.Equal(IntegrationOutboxStatus.Pending, persisted.Status);
            Assert.Equal(0, persisted.Attempts);
            Assert.Null(persisted.LastError);
            Assert.Equal(clock.GetUtcNow().UtcDateTime, persisted.NextAttemptAtUtc);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .Include(a => a.Changes)
                .FirstOrDefaultAsync(a => a.Action == "ERP_OUTBOX_MANUAL_RETRY" && a.EntityId == failedId.ToString());
            Assert.NotNull(audit);
            Assert.Equal(adminId, audit!.UserId);
            Assert.Contains(audit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Failed" && c.NewValue == "Pending");
        }
    }

    [PostgresFact]
    public async Task Per_ordering_key_ordering_blocks_later_messages_and_held_is_never_sent()
    {
        await CleanOutboxAsync();
        var failFirst = true;
        await using var server = new LocalHttpTestServer((_, _) =>
            failFirst ? (500, "temporary error") : (200, "{\"ok\":true}"));

        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl
        });

        long firstId;
        long secondId;
        long heldId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var first = NewOutboxMessage("LOT-ORD-1", type: "UsageDecision");
            var second = NewOutboxMessage("LOT-ORD-1", type: "Results");
            var held = NewOutboxMessage("LOT-HELD-1", type: "Certificate", status: IntegrationOutboxStatus.Held);
            arrangeDb.IntegrationOutboxMessages.AddRange(first, second, held);
            await arrangeDb.SaveChangesAsync();
            firstId = first.Id;
            secondId = second.Id;
            heldId = held.Id;
        }

        // First fails -> scheduled for +1 min. Second (same OrderingKey) must NOT be claimed! Held must NOT be claimed!
        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock);
            Assert.True(await dispatcher.DispatchOnceAsync());
            Assert.False(await dispatcher.DispatchOnceAsync());
        }

        Assert.Single(server.Requests);
        Assert.Equal("UsageDecision", server.Requests.First().MessageType);

        // Advance 1 min and let first succeed -> then second is claimed and delivered.
        clock.Advance(TimeSpan.FromMinutes(1));
        failFirst = false;

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock);
            Assert.True(await dispatcher.DispatchOnceAsync());
            Assert.True(await dispatcher.DispatchOnceAsync());
            Assert.False(await dispatcher.DispatchOnceAsync());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var m1 = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == firstId);
            var m2 = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == secondId);
            var mHeld = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == heldId);

            Assert.Equal(IntegrationOutboxStatus.Delivered, m1.Status);
            Assert.Equal(IntegrationOutboxStatus.Delivered, m2.Status);
            Assert.Equal(IntegrationOutboxStatus.Held, mHeld.Status);
        }
    }

    [PostgresFact]
    public async Task Agent_file_route_delivers_via_pickup_and_confirm_and_recovers_on_pickup_timeout()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);
        var storage = new InMemoryFileStorage();
        var pdfBytes = Encoding.UTF8.GetBytes("%PDF-1.4 test-certificate");
        var storageKey = await storage.SaveAsync(pdfBytes, "certificates", "coa-lot-1.pdf");

        var uid = Guid.NewGuid().ToString("N")[..8];
        var agentCode = $"AGT-{uid}";
        string agentKey = $"lims_agent_{agentCode}_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        long msgId;
        Guid msgGuid;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            DbSeeder.Seed(arrangeDb);
            var equip = new Equipment
            {
                Name = $"ERP Edge Bridge {uid}",
                Code = $"EEB-{uid}",
                Type = EquipmentType.Hplc,
                SectionId = _fixture.SeededSectionId
            };
            arrangeDb.Equipment.Add(equip);
            await arrangeDb.SaveChangesAsync();

            var agent = new InstrumentAgent
            {
                Code = agentCode,
                Name = $"ERP File Agent {uid}",
                EquipmentId = equip.Id,
                SectionId = _fixture.SeededSectionId,
                TimeZoneId = "UTC",
                KeyHash = InstrumentAgentService.HashKey(agentKey),
                KeyPrefix = "aaaaaaaa",
                IsActive = true,
                CreatedAt = T0.UtcDateTime,
                CreatedByUserId = _fixture.SeededUserId
            };
            arrangeDb.InstrumentAgents.Add(agent);

            var msg = NewOutboxMessage("LOT-FILE-01", type: "Certificate", attachmentKey: storageKey, attachmentSha: "abc123sha");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
            msgGuid = msg.MessageGuid;
        }

        var (app, client) = await StartHostAsync(clock, new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "AgentFile",
            ["Erp:Outbound:AgentPickupTimeoutMinutes"] = "15"
        }, storage);
        await using var _ = app;

        // Human JWT must not access agent endpoint.
        var (humanToken, _) = await IssueTokenForRoleAsync(app, RoleType.SystemAdministrator);
        using (var humanReq = new HttpRequestMessage(HttpMethod.Get, "/api/erp/outbound/next"))
        {
            humanReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", humanToken);
            var humanResp = await client.SendAsync(humanReq);
            Assert.Equal(HttpStatusCode.Unauthorized, humanResp.StatusCode);
        }

        // Agent picks up message -> moves to Sending with 15 min pickup timeout.
        using (var nextReq = new HttpRequestMessage(HttpMethod.Get, "/api/erp/outbound/next"))
        {
            nextReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agentKey);
            var nextResp = await client.SendAsync(nextReq);
            Assert.Equal(HttpStatusCode.OK, nextResp.StatusCode);
            using var doc = JsonDocument.Parse(await nextResp.Content.ReadAsStringAsync());
            var data = doc.RootElement.GetProperty("data");
            Assert.Equal(msgGuid, data.GetProperty("messageGuid").GetGuid());
            Assert.Equal("coa-lot-1.pdf", data.GetProperty("attachmentFileName").GetString());
            Assert.Equal(Convert.ToBase64String(pdfBytes), data.GetProperty("attachmentBase64").GetString());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var sending = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Sending, sending.Status);
            Assert.Equal(1, sending.Attempts);
            Assert.Equal(T0.UtcDateTime.AddMinutes(15), sending.NextAttemptAtUtc);
        }

        // Simulate agent crash before confirming: advance past 15 min pickup timeout and run dispatcher -> returns to Pending (+1 min).
        clock.Advance(TimeSpan.FromMinutes(16));
        await using (var actDb = CreateDbContext(clock))
        {
            var cfg = BuildConfig(new Dictionary<string, string?>
            {
                ["Erp:Outbound:Transport"] = "AgentFile",
                ["Erp:Outbound:AgentPickupTimeoutMinutes"] = "15"
            });
            var dispatcher = NewDispatcher(actDb, cfg, clock, storage: storage);
            // At T0+16m, RecoverExpiredSendingAsync moves it to Pending with NextAttemptAtUtc = T0+16m+1m, so not yet claimed.
            Assert.False(await dispatcher.DispatchOnceAsync());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var recovered = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, recovered.Status);
            Assert.Equal("Delivery lease or agent pickup timed out.", recovered.LastError);
            Assert.Equal(T0.UtcDateTime.AddMinutes(17), recovered.NextAttemptAtUtc);
        }

        // Advance past retry delay, agent picks up again and confirms written.
        clock.Advance(TimeSpan.FromMinutes(1));
        using (var nextReq2 = new HttpRequestMessage(HttpMethod.Get, "/api/erp/outbound/next"))
        {
            nextReq2.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agentKey);
            var nextResp2 = await client.SendAsync(nextReq2);
            Assert.Equal(HttpStatusCode.OK, nextResp2.StatusCode);
        }

        using (var confirmReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbound/{msgGuid:D}/written"))
        {
            confirmReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agentKey);
            var confirmResp = await client.SendAsync(confirmReq);
            Assert.Equal(HttpStatusCode.OK, confirmResp.StatusCode);
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var delivered = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, delivered.Status);
            Assert.Null(delivered.LastError);
            Assert.Equal(clock.GetUtcNow().UtcDateTime, delivered.DeliveredAtUtc);
        }
    }

    [PostgresFact]
    public async Task Credentials_are_redacted_from_db_errors_and_logs()
    {
        await CleanOutboxAsync();
        const string secretToken = "super-secret-erp-bearer-token-98765";
        await using var server = new LocalHttpTestServer((_, _) =>
            (502, $"Bad gateway echoing Bearer {secretToken}"));

        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl,
            ["Erp:Outbound:AuthType"] = "Bearer",
            ["Erp:Outbound:Token"] = secretToken
        });
        var logger = new ListLogger<RestErpTransport>();

        long msgId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-SEC-01");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock, restLogger: logger);
            Assert.True(await dispatcher.DispatchOnceAsync());
        }

        Assert.Single(server.Requests);
        Assert.Equal($"Bearer {secretToken}", server.Requests.First().Authorization);

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.NotNull(persisted.LastError);
            Assert.DoesNotContain(secretToken, persisted.LastError, StringComparison.Ordinal);
            Assert.DoesNotContain(secretToken, persisted.PayloadJson, StringComparison.Ordinal);
            Assert.Contains("[REDACTED]", persisted.LastError, StringComparison.Ordinal);
        }

        Assert.NotEmpty(logger.Messages);
        Assert.All(logger.Messages, m => Assert.DoesNotContain(secretToken, m, StringComparison.Ordinal));
    }
}
