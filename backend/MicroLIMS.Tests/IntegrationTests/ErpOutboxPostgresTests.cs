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
using Microsoft.Extensions.Hosting;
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
        ILogger<RestErpTransport>? restLogger = null,
        ILogger<IntegrationOutboxDispatcher>? dispatcherLogger = null,
        INotificationPublisher? notificationsOverride = null,
        IIntegrationChannelRouter? routerOverride = null)
    {
        var labClock = new LabClock(clock, TimeZoneInfo.Utc);
        var audit = new AuditEventService(db, new DatabaseSequenceHelper(db), clock);
        var notifications = notificationsOverride ?? new NotificationPublisher(db, clock, config: null, clock: labClock);
        var router = routerOverride ?? new IntegrationChannelRouter(
            config,
            new RestErpTransport(httpClient ?? new HttpClient(), config, restLogger),
            new AgentFileErpTransport());
        return new IntegrationOutboxDispatcher(db, router, storage ?? new InMemoryFileStorage(), audit, config, labClock, notifications, dispatcherLogger);
    }

    private sealed class DelegateTransport(Func<IntegrationOutboxMessage, Stream?, CancellationToken, Task<DeliveryResult>> handler)
        : IIntegrationOutboxTransport
    {
        public Task<DeliveryResult> SendAsync(IntegrationOutboxMessage message, Stream? attachment, CancellationToken ct = default) =>
            handler(message, attachment, ct);
    }

    private sealed class SingleTransportRouter(IIntegrationOutboxTransport transport) : IIntegrationChannelRouter
    {
        public IIntegrationOutboxTransport? Resolve(IntegrationOutboxChannel channel) => transport;
    }

    private sealed class ThrowingNotificationPublisher : INotificationPublisher
    {
        public Task PublishAsync(NotificationRequest request, CancellationToken ct = default) =>
            throw new InvalidOperationException("Simulated notification bus outage");

        public Task ResolveAsync(string dedupeKey, CancellationToken ct = default) =>
            Task.CompletedTask;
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

    private async Task<TestApiHost> StartHostAsync(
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

        // Remove all application background workers registered by AddApplicationServices while
        // preserving ASP.NET Core's framework hosted services (e.g. GenericWebHostService for TestServer).
        var frameworkHostedServices = builder.Services
            .Where(d => d.ServiceType == typeof(IHostedService))
            .ToHashSet();
        builder.Services.AddApplicationServices(builder.Configuration);
        for (var i = builder.Services.Count - 1; i >= 0; i--)
        {
            var descriptor = builder.Services[i];
            if (descriptor.ServiceType == typeof(IHostedService) && !frameworkHostedServices.Contains(descriptor))
                builder.Services.RemoveAt(i);
        }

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

        return new TestApiHost(app, app.GetTestClient());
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
    [Trait("Requirement", "FS-ERP-005")]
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
        await using var server = new LocalHttpTestServer((_, _) => (200, "{\"ok\":true}"));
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

        // Proves FOR UPDATE SKIP LOCKED: hold connection 1's claim transaction open while connection 2
        // runs its claim. Connection 2 must return false immediately without blocking on connection 1's lock.
        var d1HoldingLock = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseD1Lock = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        bool r1, r2;
        await using (var actDb1 = CreateDbContext(clock))
        await using (var actDb2 = CreateDbContext(clock))
        {
            var d1 = NewDispatcher(actDb1, config, clock);
            d1.OnBeforeClaimCommitAsync = async ct =>
            {
                d1HoldingLock.TrySetResult();
                await releaseD1Lock.Task.WaitAsync(ct);
            };
            var d2 = NewDispatcher(actDb2, config, clock);

            var t1 = Task.Run(() => d1.DispatchOnceAsync());
            await d1HoldingLock.Task.WaitAsync(TimeSpan.FromSeconds(5));

            try
            {
                using var d2Timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                r2 = await d2.DispatchOnceAsync(d2Timeout.Token);
            }
            finally
            {
                releaseD1Lock.TrySetResult();
            }

            r1 = await t1;
        }

        Assert.True(r1);
        Assert.False(r2);
        Assert.Single(server.Requests);

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, persisted.Status);
            Assert.Equal(1, persisted.Attempts);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-005")]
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

            var failedAudit = await assertDb.AuditLogs.AsNoTracking()
                .Include(a => a.Changes)
                .FirstOrDefaultAsync(a => a.Action == "ERP_OUTBOX_DELIVERY_FAILED" && a.EntityId == msgId.ToString());
            Assert.NotNull(failedAudit);
            Assert.Equal(IntegrationOutboxDispatcher.SystemProcessName, failedAudit!.SystemProcessName);
            Assert.Contains(failedAudit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Sending" && c.NewValue == "Failed");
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
            var failed = NewOutboxMessage("LOT-MAN-1", status: IntegrationOutboxStatus.Failed);
            failed.Attempts = 24;
            failed.LastError = "HTTP 503";
            var pending = NewOutboxMessage("LOT-MAN-2", status: IntegrationOutboxStatus.Pending);
            arrangeDb.IntegrationOutboxMessages.AddRange(failed, pending);
            await arrangeDb.SaveChangesAsync();
            failedId = failed.Id;
            pendingId = pending.Id;
        }

        await using var host = await StartHostAsync(clock, new Dictionary<string, string?>());
        var app = host.App;
        var client = host.Client;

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
    [Trait("Requirement", "FS-ERP-005")]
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
    [Trait("Requirement", "FS-ERP-005")]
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

            var msg = NewOutboxMessage(
                "LOT-FILE-01",
                type: "Certificate",
                attachmentKey: storageKey,
                attachmentSha: IntegrationOutboxDispatcher.ComputeSha256Hex(pdfBytes));
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
            msgGuid = msg.MessageGuid;
        }

        await using var host = await StartHostAsync(clock, new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "AgentFile",
            ["Erp:Outbound:AgentPickupTimeoutMinutes"] = "15"
        }, storage);
        var app = host.App;
        var client = host.Client;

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
            Assert.Equal(agentCode, sending.PickedUpByAgentCode);
            Assert.Equal(T0.UtcDateTime, sending.PickedUpAtUtc);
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

            var agentAudit = await assertDb.AuditLogs.AsNoTracking()
                .Include(a => a.Changes)
                .FirstOrDefaultAsync(a => a.Action == "ERP_OUTBOX_AGENT_CONFIRMED" && a.EntityId == msgId.ToString());
            Assert.NotNull(agentAudit);
            Assert.Equal($"InstrumentAgent:{agentCode}", agentAudit!.SystemProcessName);
            Assert.Contains(agentAudit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Sending" && c.NewValue == "Delivered");
        }
    }

    [PostgresFact]
    public async Task Credentials_are_redacted_from_db_errors_logs_notifications_and_audit_for_all_auth_variants()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);

        var basicEncoded = Convert.ToBase64String(Encoding.UTF8.GetBytes("sap_user:super-secret-basic-pass-4321"));
        var variants = new (string Name, Dictionary<string, string?> AuthConfig, string SecretToEcho, string[] MustNotAppear)[]
        {
            (
                "Bearer",
                new Dictionary<string, string?>
                {
                    ["Erp:Outbound:AuthType"] = "Bearer",
                    ["Erp:Outbound:Token"] = "super-secret-erp-bearer-token-98765"
                },
                "Bearer super-secret-erp-bearer-token-98765",
                ["super-secret-erp-bearer-token-98765"]
            ),
            (
                "Basic",
                new Dictionary<string, string?>
                {
                    ["Erp:Outbound:AuthType"] = "Basic",
                    ["Erp:Outbound:Username"] = "sap_user",
                    ["Erp:Outbound:Password"] = "super-secret-basic-pass-4321"
                },
                $"Basic {basicEncoded} / super-secret-basic-pass-4321",
                ["super-secret-basic-pass-4321", basicEncoded]
            ),
            (
                "ApiKey",
                new Dictionary<string, string?>
                {
                    ["Erp:Outbound:AuthType"] = "ApiKey",
                    ["Erp:Outbound:ApiKeyHeaderName"] = "X-SAP-Secret",
                    ["Erp:Outbound:ApiKeyValue"] = "super-secret-apikey-value-55555"
                },
                "Rejected X-SAP-Secret=super-secret-apikey-value-55555",
                ["super-secret-apikey-value-55555"]
            )
        };

        foreach (var (name, authConfig, echoed, mustNotAppear) in variants)
        {
            await CleanOutboxAsync();
            await using var server = new LocalHttpTestServer((_, _) => (502, $"Bad gateway echoing {echoed}"));
            var cfgDict = new Dictionary<string, string?>(authConfig)
            {
                ["Erp:Outbound:Transport"] = "Rest",
                ["Erp:Outbound:BaseUrl"] = server.BaseUrl,
                ["Erp:MaxAttempts"] = "1"
            };
            var config = BuildConfig(cfgDict);
            var restLogger = new ListLogger<RestErpTransport>();
            var dispatcherLogger = new ListLogger<IntegrationOutboxDispatcher>();

            long msgId;
            await using (var arrangeDb = CreateDbContext(clock))
            {
                var msg = NewOutboxMessage($"LOT-SEC-{name}");
                arrangeDb.IntegrationOutboxMessages.Add(msg);
                await arrangeDb.SaveChangesAsync();
                msgId = msg.Id;
            }

            await using (var actDb = CreateDbContext(clock))
            {
                var dispatcher = NewDispatcher(actDb, config, clock, restLogger: restLogger, dispatcherLogger: dispatcherLogger);
                Assert.True(await dispatcher.DispatchOnceAsync());
            }

            await using (var assertDb = CreateDbContext(clock))
            {
                var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
                Assert.Equal(IntegrationOutboxStatus.Failed, persisted.Status);
                Assert.NotNull(persisted.LastError);
                Assert.Contains("[REDACTED]", persisted.LastError, StringComparison.Ordinal);

                var audits = await assertDb.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityId == msgId.ToString())
                    .ToListAsync();
                Assert.NotEmpty(audits);

                var notifs = await assertDb.NotificationLogs.AsNoTracking()
                    .Where(n => n.TargetType == nameof(IntegrationOutboxMessage) && n.TargetId == (int)msgId)
                    .ToListAsync();
                Assert.NotEmpty(notifs);

                foreach (var secret in mustNotAppear)
                {
                    Assert.DoesNotContain(secret, persisted.LastError, StringComparison.Ordinal);
                    Assert.DoesNotContain(secret, persisted.PayloadJson, StringComparison.Ordinal);
                    Assert.All(audits, a =>
                    {
                        Assert.DoesNotContain(secret, a.Reason ?? string.Empty, StringComparison.Ordinal);
                        Assert.DoesNotContain(secret, a.SourceContext ?? string.Empty, StringComparison.Ordinal);
                    });
                    Assert.All(notifs, n => Assert.DoesNotContain(secret, n.Message, StringComparison.Ordinal));
                    Assert.All(restLogger.Messages, m => Assert.DoesNotContain(secret, m, StringComparison.Ordinal));
                    Assert.All(dispatcherLogger.Messages, m => Assert.DoesNotContain(secret, m, StringComparison.Ordinal));
                }
            }
        }
    }

    [PostgresFact]
    public async Task Lease_expiry_race_never_regresses_delivered_and_clamps_send_lease_to_timeout_plus_margin()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);
        // SendLeaseMinutes=1 (60s) is shorter than TimeoutSeconds=90 + 30s margin = 120s -> must clamp to 120s.
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:SendLeaseMinutes"] = "1",
            ["Erp:Outbound:TimeoutSeconds"] = "90",
            ["Erp:MaxAttempts"] = "5"
        });

        long msgId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-LEASE-RACE");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        var workerAInSend = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseWorkerA = new TaskCompletionSource<DeliveryResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var workerALogger = new ListLogger<IntegrationOutboxDispatcher>();

        var workerATransport = new DelegateTransport(async (_, _, _) =>
        {
            workerAInSend.TrySetResult();
            return await releaseWorkerA.Task;
        });

        await using var dbA = CreateDbContext(clock);
        var dispatcherA = NewDispatcher(
            dbA,
            config,
            clock,
            dispatcherLogger: workerALogger,
            routerOverride: new SingleTransportRouter(workerATransport));

        var taskA = Task.Run(() => dispatcherA.DispatchOnceAsync());
        await workerAInSend.Task.WaitAsync(TimeSpan.FromSeconds(5));

        // Verify clamped lease timestamp (T0 + 120s, NOT T0 + 60s).
        await using (var checkDb = CreateDbContext(clock))
        {
            var sending = await checkDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Sending, sending.Status);
            Assert.Equal(1, sending.Attempts);
            Assert.Equal(T0.UtcDateTime.AddSeconds(120), sending.NextAttemptAtUtc);
        }

        // Advance past the 120s lease; Worker B recovers it to Pending (+1m), then after 1m claims attempt 2 and delivers.
        clock.Advance(TimeSpan.FromSeconds(121));
        await using (var dbB1 = CreateDbContext(clock))
        {
            var dB1 = NewDispatcher(dbB1, config, clock, routerOverride: new SingleTransportRouter(
                new DelegateTransport((_, _, _) => Task.FromResult(new DeliveryResult(true, 200)))));
            Assert.False(await dB1.DispatchOnceAsync());
        }

        clock.Advance(TimeSpan.FromMinutes(1));
        await using (var dbB2 = CreateDbContext(clock))
        {
            var dB2 = NewDispatcher(dbB2, config, clock, routerOverride: new SingleTransportRouter(
                new DelegateTransport((_, _, _) => Task.FromResult(new DeliveryResult(true, 200)))));
            Assert.True(await dB2.DispatchOnceAsync());
        }

        // Now Worker A wakes up late and tries to record a failure for attempt 1 -> must NOT regress Delivered!
        releaseWorkerA.TrySetResult(new DeliveryResult(false, 500, "Late failure from stale worker A"));
        var workerAPersisted = await taskA;
        Assert.False(workerAPersisted);
        Assert.Contains(workerALogger.Messages, m => m.Contains("skipped", StringComparison.OrdinalIgnoreCase));

        await using (var assertDb = CreateDbContext(clock))
        {
            var final = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, final.Status);
            Assert.Equal(2, final.Attempts);
            Assert.Null(final.LastError);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-005")]
    public async Task Second_agent_confirm_refused_double_confirm_idempotent_and_rest_row_never_handed_to_agent()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);

        var uid = Guid.NewGuid().ToString("N")[..6];
        var agent1Code = $"AG1-{uid}";
        var agent2Code = $"AG2-{uid}";
        var agent1Key = $"lims_agent_{agent1Code}_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var agent2Key = $"lims_agent_{agent2Code}_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

        long fileMsgId;
        Guid fileMsgGuid;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var eq1 = new Equipment { Name = $"Bridge 1 {uid}", Code = $"B1-{uid}", Type = EquipmentType.Hplc, SectionId = _fixture.SeededSectionId };
            var eq2 = new Equipment { Name = $"Bridge 2 {uid}", Code = $"B2-{uid}", Type = EquipmentType.Hplc, SectionId = _fixture.SeededSectionId };
            arrangeDb.Equipment.AddRange(eq1, eq2);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.InstrumentAgents.AddRange(
                new InstrumentAgent
                {
                    Code = agent1Code, Name = "Agent 1", EquipmentId = eq1.Id, SectionId = _fixture.SeededSectionId,
                    TimeZoneId = "UTC", KeyHash = InstrumentAgentService.HashKey(agent1Key), KeyPrefix = "aaaaaaaa",
                    IsActive = true, CreatedAt = T0.UtcDateTime, CreatedByUserId = _fixture.SeededUserId
                },
                new InstrumentAgent
                {
                    Code = agent2Code, Name = "Agent 2", EquipmentId = eq2.Id, SectionId = _fixture.SeededSectionId,
                    TimeZoneId = "UTC", KeyHash = InstrumentAgentService.HashKey(agent2Key), KeyPrefix = "bbbbbbbb",
                    IsActive = true, CreatedAt = T0.UtcDateTime, CreatedByUserId = _fixture.SeededUserId
                });

            // 1. Seed a Sending REST row and verify agent GetNext returns null when Transport=Rest.
            var restSending = NewOutboxMessage("LOT-REST-INFLIGHT", status: IntegrationOutboxStatus.Sending, nextAttemptAtUtc: T0.UtcDateTime.AddMinutes(5));
            arrangeDb.IntegrationOutboxMessages.Add(restSending);
            await arrangeDb.SaveChangesAsync();
        }

        // Under Transport=Rest, GetNext must NEVER return the Sending REST row.
        await using (var restHost = await StartHostAsync(clock, new Dictionary<string, string?> { ["Erp:Outbound:Transport"] = "Rest" }))
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, "/api/erp/outbound/next");
            req.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent1Key);
            var resp = await restHost.Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("data").ValueKind);
        }

        // Now clean and test AgentFile pickup ownership & idempotency.
        await CleanOutboxAsync();
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-AGENT-OWN");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            fileMsgId = msg.Id;
            fileMsgGuid = msg.MessageGuid;
        }

        await using var fileHost = await StartHostAsync(clock, new Dictionary<string, string?> { ["Erp:Outbound:Transport"] = "AgentFile" });
        var fileClient = fileHost.Client;

        // Agent 1 picks up the row.
        using (var pickReq = new HttpRequestMessage(HttpMethod.Get, "/api/erp/outbound/next"))
        {
            pickReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent1Key);
            var pickResp = await fileClient.SendAsync(pickReq);
            Assert.Equal(HttpStatusCode.OK, pickResp.StatusCode);
            using var doc = JsonDocument.Parse(await pickResp.Content.ReadAsStringAsync());
            Assert.Equal(fileMsgGuid, doc.RootElement.GetProperty("data").GetProperty("messageGuid").GetGuid());
        }

        // Agent 2 tries to confirm -> 400 BadRequest with MessageCodes.ErpOutboxAgentMismatch.
        using (var wrongReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbound/{fileMsgGuid:D}/written"))
        {
            wrongReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent2Key);
            var wrongResp = await fileClient.SendAsync(wrongReq);
            Assert.Equal(HttpStatusCode.BadRequest, wrongResp.StatusCode);
            Assert.Contains(MessageCodes.ErpOutboxAgentMismatch, await wrongResp.Content.ReadAsStringAsync());
        }

        // Agent 1 confirms -> 200 OK.
        using (var okReq1 = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbound/{fileMsgGuid:D}/written"))
        {
            okReq1.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent1Key);
            Assert.Equal(HttpStatusCode.OK, (await fileClient.SendAsync(okReq1)).StatusCode);
        }

        // Agent 1 confirms a second time -> 200 OK idempotent.
        using (var okReq2 = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbound/{fileMsgGuid:D}/written"))
        {
            okReq2.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent1Key);
            Assert.Equal(HttpStatusCode.OK, (await fileClient.SendAsync(okReq2)).StatusCode);
        }

        // Agent 2 confirms after delivery -> still refused with ErpOutboxAgentMismatch.
        using (var wrongAfterReq = new HttpRequestMessage(HttpMethod.Post, $"/api/erp/outbound/{fileMsgGuid:D}/written"))
        {
            wrongAfterReq.Headers.TryAddWithoutValidation(AgentKeyDefaults.HeaderName, agent2Key);
            var wrongAfterResp = await fileClient.SendAsync(wrongAfterReq);
            Assert.Equal(HttpStatusCode.BadRequest, wrongAfterResp.StatusCode);
            Assert.Contains(MessageCodes.ErpOutboxAgentMismatch, await wrongAfterResp.Content.ReadAsStringAsync());
        }

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == fileMsgId);
            Assert.Equal(IntegrationOutboxStatus.Delivered, persisted.Status);
            Assert.Equal(agent1Code, persisted.PickedUpByAgentCode);

            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.Action == "ERP_OUTBOX_AGENT_CONFIRMED" && a.EntityId == fileMsgId.ToString())
                .ToListAsync();
            Assert.Single(audits);
            Assert.Equal($"InstrumentAgent:{agent1Code}", audits[0].SystemProcessName);
        }
    }

    [PostgresFact]
    public async Task Two_agents_polling_concurrently_never_get_duplicate_rows()
    {
        await CleanOutboxAsync();
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?> { ["Erp:Outbound:Transport"] = "AgentFile" });
        var storage = new InMemoryFileStorage();

        // Seed 2 Pending rows with different OrderingKeys and pre-move them to Sending (awaiting agent pickup).
        await using (var arrangeDb = CreateDbContext(clock))
        {
            arrangeDb.IntegrationOutboxMessages.AddRange(
                NewOutboxMessage("LOT-POLL-A"),
                NewOutboxMessage("LOT-POLL-B"));
            await arrangeDb.SaveChangesAsync();
        }

        await using (var prepDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(prepDb, config, clock, storage: storage);
            Assert.True(await dispatcher.DispatchOnceAsync());
            Assert.True(await dispatcher.DispatchOnceAsync());
        }

        ErpOutboundAgentMessageDto? m1, m2;
        await using (var db1 = CreateDbContext(clock))
        await using (var db2 = CreateDbContext(clock))
        {
            var labClock = new LabClock(clock, TimeZoneInfo.Utc);
            var svc1 = new ErpOutboundAgentService(
                db1, NewDispatcher(db1, config, clock, storage: storage), storage,
                new AuditEventService(db1, new DatabaseSequenceHelper(db1), clock), config, labClock);
            var svc2 = new ErpOutboundAgentService(
                db2, NewDispatcher(db2, config, clock, storage: storage), storage,
                new AuditEventService(db2, new DatabaseSequenceHelper(db2), clock), config, labClock);

            var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var t1 = Task.Run(async () => { await gate.Task; return await svc1.GetNextAsync("AGENT-ONE"); });
            var t2 = Task.Run(async () => { await gate.Task; return await svc2.GetNextAsync("AGENT-TWO"); });
            gate.SetResult();

            var results = await Task.WhenAll(t1, t2);
            m1 = results[0];
            m2 = results[1];
        }

        Assert.NotNull(m1);
        Assert.NotNull(m2);
        Assert.NotEqual(m1!.MessageGuid, m2!.MessageGuid);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-ERP-004")]
    public async Task Tampered_certificate_attachment_is_not_sent_marked_permanent_failed_with_audit_and_alert()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (200, "{\"ok\":true}"));
        var clock = new MutableTimeProvider(T0);
        var storage = new InMemoryFileStorage();
        var originalBytes = Encoding.UTF8.GetBytes("%PDF-1.4 genuine-coa-bytes");
        var expectedSha = IntegrationOutboxDispatcher.ComputeSha256Hex(originalBytes);
        var storageKey = await storage.SaveAsync(originalBytes, "certificates", "tamper-test.pdf");
        // Tamper with stored file after archiving.
        await storage.SaveAsync(storageKey, Encoding.UTF8.GetBytes("%PDF-1.4 TAMPERED-coa-bytes"));

        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl,
            ["Erp:MaxAttempts"] = "24"
        });

        long msgId;
        int adminId;
        int qaId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            adminId = (await arrangeDb.Users.AsNoTracking().FirstAsync(u => u.IsActive && u.Role!.Type == RoleType.SystemAdministrator)).Id;
            var qaRole = new Role
            {
                Name = $"QA-Alert-{Guid.NewGuid():N}"[..16],
                Type = RoleType.Qa,
                IsSystemRole = false,
                IsActive = true
            };
            arrangeDb.Roles.Add(qaRole);
            await arrangeDb.SaveChangesAsync();
            var qaUser = new User
            {
                FullName = "QA Alert Reviewer",
                Username = $"qa_alert_{Guid.NewGuid():N}"[..16],
                PasswordHash = TestPasswords.Hash("QaAlert123!"),
                RoleId = qaRole.Id,
                IsActive = true
            };
            arrangeDb.Users.Add(qaUser);
            await arrangeDb.SaveChangesAsync();
            qaId = qaUser.Id;

            var msg = NewOutboxMessage("LOT-TAMPER-01", type: "Certificate", attachmentKey: storageKey, attachmentSha: expectedSha);
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock, storage: storage);
            Assert.True(await dispatcher.DispatchOnceAsync());
        }

        // Must NEVER be transmitted to SAP.
        Assert.Empty(server.Requests);

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Failed, persisted.Status);
            Assert.Equal(1, persisted.Attempts);
            Assert.Contains(MessageCodes.ErpOutboxAttachmentHashMismatch, persisted.LastError);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .FirstOrDefaultAsync(a => a.Action == "ERP_OUTBOX_DELIVERY_FAILED" && a.EntityId == msgId.ToString());
            Assert.NotNull(audit);
            Assert.Equal(IntegrationOutboxDispatcher.SystemProcessName, audit!.SystemProcessName);

            var notifUserIds = await assertDb.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "ErpOutboxDeliveryFailed"
                    && n.TargetType == nameof(IntegrationOutboxMessage)
                    && n.TargetId == (int)msgId)
                .Select(n => n.UserId)
                .ToListAsync();
            Assert.Contains(adminId, notifUserIds);
            Assert.Contains(qaId, notifUserIds);
        }
    }

    [PostgresFact]
    public async Task Notification_failure_after_failed_commit_is_logged_and_audited_without_throwing()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (500, "SAP down"));
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl,
            ["Erp:MaxAttempts"] = "1"
        });
        var logger = new ListLogger<IntegrationOutboxDispatcher>();

        long msgId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-NOTIF-FAIL");
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(
                actDb, config, clock,
                dispatcherLogger: logger,
                notificationsOverride: new ThrowingNotificationPublisher());
            Assert.True(await dispatcher.DispatchOnceAsync());
        }

        Assert.Contains(logger.Messages, m => m.Contains("Post-commit failure notification failed", StringComparison.Ordinal));

        await using (var assertDb = CreateDbContext(clock))
        {
            var persisted = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Failed, persisted.Status);

            var audit = await assertDb.AuditLogs.AsNoTracking()
                .FirstOrDefaultAsync(a => a.Action == "ERP_POST_COMMIT_NOTIFICATION_FAILED" && a.EntityId == msgId.ToString());
            Assert.NotNull(audit);
            Assert.Equal(IntegrationOutboxDispatcher.SystemProcessName, audit!.SystemProcessName);
            Assert.Contains(MessageCodes.ErpPostCommitNotificationFailed, audit.Reason);
        }
    }

    [PostgresFact]
    public async Task Ordering_blocks_later_message_when_predecessor_is_held_or_failed()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (200, "{\"ok\":true}"));
        var clock = new MutableTimeProvider(T0);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl
        });

        long afterHeldId;
        long afterFailedId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var heldPred = NewOutboxMessage("LOT-BLOCK-HELD", type: "UsageDecision", status: IntegrationOutboxStatus.Held);
            var afterHeld = NewOutboxMessage("LOT-BLOCK-HELD", type: "Results", status: IntegrationOutboxStatus.Pending);

            var failedPred = NewOutboxMessage("LOT-BLOCK-FAIL", type: "UsageDecision", status: IntegrationOutboxStatus.Failed);
            var afterFailed = NewOutboxMessage("LOT-BLOCK-FAIL", type: "Results", status: IntegrationOutboxStatus.Pending);

            arrangeDb.IntegrationOutboxMessages.AddRange(heldPred, afterHeld, failedPred, afterFailed);
            await arrangeDb.SaveChangesAsync();
            afterHeldId = afterHeld.Id;
            afterFailedId = afterFailed.Id;
        }

        await using (var actDb = CreateDbContext(clock))
        {
            var dispatcher = NewDispatcher(actDb, config, clock);
            Assert.False(await dispatcher.DispatchOnceAsync());
        }

        Assert.Empty(server.Requests);

        await using (var assertDb = CreateDbContext(clock))
        {
            Assert.Equal(IntegrationOutboxStatus.Pending, (await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == afterHeldId)).Status);
            Assert.Equal(IntegrationOutboxStatus.Pending, (await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == afterFailedId)).Status);
        }
    }

    [PostgresFact]
    public async Task Default_max_attempts_is_24_when_unset()
    {
        await CleanOutboxAsync();
        await using var server = new LocalHttpTestServer((_, _) => (500, "SAP down"));
        var clock = new MutableTimeProvider(T0);
        // Deliberately omit Erp:MaxAttempts from config.
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Erp:Outbound:Transport"] = "Rest",
            ["Erp:Outbound:BaseUrl"] = server.BaseUrl
        });

        long msgId;
        await using (var arrangeDb = CreateDbContext(clock))
        {
            var msg = NewOutboxMessage("LOT-MAX24");
            msg.Attempts = 22;
            arrangeDb.IntegrationOutboxMessages.Add(msg);
            await arrangeDb.SaveChangesAsync();
            msgId = msg.Id;
        }

        // Attempt 23 -> still Pending (+60 min).
        await using (var actDb = CreateDbContext(clock))
            Assert.True(await NewDispatcher(actDb, config, clock).DispatchOnceAsync());

        await using (var assertDb = CreateDbContext(clock))
        {
            var after23 = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Pending, after23.Status);
            Assert.Equal(23, after23.Attempts);
        }

        // Attempt 24 -> transitions to Failed (default MaxAttempts = 24).
        clock.Advance(TimeSpan.FromMinutes(60));
        await using (var actDb = CreateDbContext(clock))
            Assert.True(await NewDispatcher(actDb, config, clock).DispatchOnceAsync());

        await using (var assertDb = CreateDbContext(clock))
        {
            var after24 = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
            Assert.Equal(IntegrationOutboxStatus.Failed, after24.Status);
            Assert.Equal(24, after24.Attempts);
        }
    }
}
