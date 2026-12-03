using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Email;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Erp;
using MicroLIMS.Infrastructure.Security;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class WebhookPostgresTests(PostgresTestFixture fixture)
{
    private const string Root = "/api/public-api/webhooks";
    private const string PublicUrl = "https://93.184.215.14/webhooks";
    private static readonly DateTimeOffset Start = new(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

    private static ISecretProtector Protector() => new AesGcmSecretProtector(new MfaOptions
    {
        ActiveKeyId = "test",
        EncryptionKeys = new() { ["test"] = Convert.ToBase64String(new byte[32]) }
    });

    [PostgresFact]
    public async Task Event_not_queued_for_out_of_scope_subscription()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Start);
        int matching, wrongSection, otherCustomer, ownCustomer, decidedId, rolledBackId, undecidedId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var customer = new Customer { Code = Tag(), Name = "Owner" };
            var other = new Customer { Code = Tag(), Name = "Different owner" };
            var secondLab = new DocumentSection { DepartmentId = fixture.SeededDepartmentId, Code = Tag(), Name = Tag(), IsActive = true };
            arrange.Customers.AddRange(customer, other);
            arrange.DocumentSections.Add(secondLab);
            await arrange.SaveChangesAsync(ct);
            var causeId = await arrange.CausesOfTesting.AsNoTracking().Select(c => c.Id).FirstAsync(ct);
            Sample NewSample() => new()
            {
                ReferenceNumber = Tag(), ControlNumber = Tag(), Category = SampleCategory.FinishedProduct,
                LabSectionId = fixture.SeededSectionId, CustomerId = customer.Id, CauseOfTestingId = causeId,
                ReceivedByUserId = fixture.SeededUserId, ReceivedAt = Start.UtcDateTime
            };
            var decided = NewSample();
            var rolledBack = NewSample();
            var undecided = NewSample();
            arrange.Samples.AddRange(decided, rolledBack, undecided);
            var internalMatch = AddSubscription(arrange, fixture.SeededSectionId);
            var internalWrong = AddSubscription(arrange, secondLab.Id);
            var customerWrong = AddSubscription(arrange, fixture.SeededSectionId, other.Id);
            var customerMatch = AddSubscription(arrange, fixture.SeededSectionId, customer.Id);
            await arrange.SaveChangesAsync(ct);
            (decidedId, rolledBackId, undecidedId) = (decided.Id, rolledBack.Id, undecided.Id);
            (matching, wrongSection, otherCustomer, ownCustomer) =
                (internalMatch.Id, internalWrong.Id, customerWrong.Id, customerMatch.Id);
        }

        async Task DecideAsync(int id, bool commit)
        {
            await using var act = fixture.CreateDbContext(clock);
            await using var tx = await act.Database.BeginTransactionAsync(ct);
            var sample = await act.Samples.SingleAsync(s => s.Id == id, ct);
            sample.Status = SampleStatus.Approved;
            act.CurrentUserId = fixture.SeededUserId;
            await act.SaveChangesAsync(ct);
            await Writer(act, clock).OnFinalDecisionAsync(sample, null, ct);
            await act.SaveChangesAsync(ct);
            if (commit)
                await tx.CommitAsync(ct);
            else
                await tx.RollbackAsync(ct);
        }

        await DecideAsync(decidedId, commit: true);
        await DecideAsync(rolledBackId, commit: false);
        await using (var act = fixture.CreateDbContext(clock))
        {
            await using var tx = await act.Database.BeginTransactionAsync(ct);
            var undecided = await act.Samples.AsNoTracking().SingleAsync(s => s.Id == undecidedId, ct);
            var writer = Writer(act, clock);
            await writer.OnFinalDecisionAsync(undecided, null, ct);
            await writer.WriteAsync(WebhookEventWriter.DeviationOpened, nameof(MicroLIMS.Domain.Entities.Quality.QualityRecord),
                decidedId, "DEV-TEST", fixture.SeededSectionId, undecided.CustomerId, ct);
            await act.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }

        await using var assertDb = fixture.CreateDbContext(clock);
        var ids = new[] { matching, wrongSection, otherCustomer, ownCustomer };
        var deliveries = await assertDb.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.WebhookSubscriptionId != null && ids.Contains(m.WebhookSubscriptionId.Value))
            .ToListAsync(ct);
        Assert.Equal(new[] { matching, ownCustomer }.Order(), deliveries.Select(d => d.WebhookSubscriptionId!.Value).Order());
        foreach (var delivery in deliveries)
        {
            Assert.Equal(IntegrationOutboxChannel.Webhook, delivery.Channel);
            Assert.Equal(delivery.WebhookSubscriptionId!.Value.ToString(CultureInfo.InvariantCulture), delivery.OrderingKey);
            using var json = JsonDocument.Parse(delivery.PayloadJson);
            var fields = json.RootElement.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal);
            Assert.Equal(new[] { "deliveryId", "event", "occurredAtUtc", "recordId", "recordNumber", "recordType" }, fields);
            Assert.Equal(decidedId, json.RootElement.GetProperty("recordId").GetInt32());
            Assert.Equal(delivery.MessageGuid, json.RootElement.GetProperty("deliveryId").GetGuid());
        }
        var statuses = await assertDb.Samples.AsNoTracking().Where(s => s.Id == decidedId || s.Id == rolledBackId)
            .ToDictionaryAsync(s => s.Id, s => s.Status, ct);
        Assert.Equal(SampleStatus.Approved, statuses[decidedId]);
        Assert.NotEqual(SampleStatus.Approved, statuses[rolledBackId]);
        Assert.Contains(await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Sample) && a.EntityId == decidedId.ToString() && a.Action == "Update")
            .ToListAsync(ct), a => a.UserId == fixture.SeededUserId && a.NewValue != null && a.NewValue.Contains("Status"));
    }

    [PostgresFact]
    public async Task Api_manage_guards_creation_and_resend_and_secret_is_only_returned_once()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Start);
        var protector = Protector();
        var harness = new ErpClientAndSchemaPostgresTests(fixture);
        var (app, http) = await harness.StartHostAsync(clock,
            configureServices: services => services.Replace(ServiceDescriptor.Singleton(protector))).WaitAsync(ct);
        await using var host = app;
        using var client = http;
        var admin = await harness.IssueTokenForRoleAsync(app, RoleType.SystemAdministrator).WaitAsync(ct);
        var qa = await harness.IssueTokenForRoleAsync(app, RoleType.Qa).WaitAsync(ct);
        int accountId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var account = NewAccount(null);
            arrange.IntegrationClients.Add(account);
            await arrange.SaveChangesAsync(ct);
            accountId = account.Id;
        }

        var path = $"{Root}/accounts/{accountId}";
        var settings = new WebhookSettings(PublicUrl, [WebhookEventWriter.SampleApproved]);
        using var denied = await SendAsync(HttpMethod.Post, path, qa, settings);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        foreach (var url in new[] { "http://93.184.215.14", "https://127.0.0.1", "https://10.4.5.6" })
        {
            using var refused = await SendAsync(HttpMethod.Post, path, admin, settings with { Url = url });
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Contains(MessageCodes.WebhookEndpointRefused, await refused.Content.ReadAsStringAsync(ct));
        }

        using var created = await SendAsync(HttpMethod.Post, path, admin, settings);
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        Assert.True(created.Headers.CacheControl?.NoStore);
        using var body = JsonDocument.Parse(await created.Content.ReadAsStringAsync(ct));
        var data = body.RootElement.GetProperty("data");
        var secret = data.GetProperty("secret").GetString()!;
        var id = data.GetProperty("subscription").GetProperty("id").GetInt32();
        using var listed = await SendAsync(HttpMethod.Get, path, admin);
        Assert.Equal(HttpStatusCode.OK, listed.StatusCode);
        Assert.DoesNotContain(secret, await listed.Content.ReadAsStringAsync(ct));

        long messageId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var subscription = await arrange.WebhookSubscriptions.SingleAsync(s => s.Id == id, ct);
            subscription.PausedAtUtc = Start.UtcDateTime;
            subscription.ConsecutiveFailuresSinceUtc = Start.UtcDateTime.AddHours(-24);
            var delivered = NewDelivery(id, IntegrationOutboxStatus.Delivered);
            arrange.IntegrationOutboxMessages.Add(delivered);
            await arrange.SaveChangesAsync(ct);
            messageId = delivered.Id;
        }

        var resend = $"{Root}/deliveries/{messageId}/resend";
        using var resendDenied = await SendAsync(HttpMethod.Post, resend, qa);
        Assert.Equal(HttpStatusCode.Forbidden, resendDenied.StatusCode);
        using var paused = await SendAsync(HttpMethod.Post, resend, admin);
        Assert.Equal(HttpStatusCode.BadRequest, paused.StatusCode);
        var resume = $"{Root}/{id}/resume";
        using var resumeDenied = await SendAsync(HttpMethod.Post, resume, qa);
        Assert.Equal(HttpStatusCode.Forbidden, resumeDenied.StatusCode);
        using var resumed = await SendAsync(HttpMethod.Post, resume, admin);
        Assert.Equal(HttpStatusCode.OK, resumed.StatusCode);
        using var resent = await SendAsync(HttpMethod.Post, resend, admin);
        Assert.Equal(HttpStatusCode.NoContent, resent.StatusCode);
        using var duplicate = await SendAsync(HttpMethod.Post, resend, admin);
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);

        await using var assertDb = fixture.CreateDbContext(clock);
        var ciphertext = await assertDb.WebhookSubscriptions.AsNoTracking().Where(s => s.Id == id)
            .Select(s => s.SecretProtected).SingleAsync(ct);
        Assert.DoesNotContain(secret, ciphertext);
        Assert.Equal(secret, Encoding.UTF8.GetString(protector.Unprotect(ciphertext)));
        var log = await assertDb.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(WebhookSubscription)
            && a.EntityId == id.ToString() && a.Action == "Create", ct);
        Assert.Null(log.PreviousValue);
        Assert.NotNull(log.UserId);
        Assert.Contains("[REDACTED]", log.NewValue);
        Assert.DoesNotContain(secret, log.NewValue);
        Assert.DoesNotContain(ciphertext, log.NewValue);
        var resumedSubscription = await assertDb.WebhookSubscriptions.AsNoTracking().SingleAsync(s => s.Id == id, ct);
        Assert.Null(resumedSubscription.PausedAtUtc);
        Assert.Null(resumedSubscription.ConsecutiveFailuresSinceUtc);
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(WebhookSubscription)
            && a.EntityId == id.ToString() && a.Action == "Update" && a.Reason == "Webhook subscription resumed"
            && a.UserId != null, ct));
        var row = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == messageId, ct);
        Assert.Equal(IntegrationOutboxStatus.Pending, row.Status);
        Assert.Equal(0, row.Attempts);
        Assert.Null(row.DeliveredAtUtc);
        var resendAudit = await assertDb.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.Action == "WEBHOOK_RESEND" && a.EntityId == messageId.ToString(), ct);
        Assert.NotNull(resendAudit.UserId);
        Assert.Contains(resendAudit.Changes, c => c.FieldName == "Status" && c.PreviousValue == "Delivered" && c.NewValue == "Pending");

        Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, string token, object? request = null) =>
            ErpClientAndSchemaPostgresTests.SendAsync(client, method, url, bearer: token, body: request).WaitAsync(ct);
    }

    [PostgresFact]
    public async Task Transport_refuses_unsafe_stored_endpoints_and_signs_the_exact_body()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Start);
        var protector = Protector();
        const string secret = "example-receiver-secret";
        var ciphertext = protector.Protect(Encoding.UTF8.GetBytes(secret));
        var ids = new List<int>();
        int recordId;
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var sample = new Sample
            {
                ReferenceNumber = Tag(), ControlNumber = Tag(), Category = SampleCategory.FinishedProduct,
                LabSectionId = fixture.SeededSectionId, ReceivedByUserId = fixture.SeededUserId,
                CauseOfTestingId = await arrange.CausesOfTesting.AsNoTracking().Select(c => c.Id).FirstAsync(ct),
                ReceivedAt = Start.UtcDateTime, Status = SampleStatus.Approved
            };
            arrange.Samples.Add(sample);
            var targets = new[] { "https://127.0.0.1", "https://192.168.1.1", "http://93.184.215.14" }
                .Select(url => AddSubscription(arrange, fixture.SeededSectionId, url: url)).ToList();
            await arrange.SaveChangesAsync(ct);
            ids.AddRange(targets.Select(s => s.Id));
            recordId = sample.Id;
        }

        await using var act = fixture.CreateDbContext(clock);
        var transport = new WebhookTransport(act, protector, new WebhookEndpointValidator(), clock, Writer(act, clock));
        foreach (var id in ids)
        {
            var message = NewDelivery(id, IntegrationOutboxStatus.Sending);
            message.PayloadJson = JsonSerializer.Serialize(new { recordId });
            var result = await transport.SendAsync(message, null, ct);
            Assert.False(result.Succeeded);
            Assert.Equal(MessageCodes.WebhookEndpointRefused, result.ErrorMessage);
        }

        var delivery = NewDelivery(ids[0], IntegrationOutboxStatus.Sending);
        using var request = new HttpRequestMessage(HttpMethod.Post, PublicUrl);
        transport.AddSignature(request, delivery, ciphertext);
        var timestamp = Assert.Single(request.Headers.GetValues("X-MicroLIMS-Timestamp"));
        Assert.Equal(Start.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture), timestamp);
        Assert.Equal(delivery.Type, Assert.Single(request.Headers.GetValues("X-MicroLIMS-Event")));
        Assert.Equal(delivery.MessageGuid.ToString("D"), Assert.Single(request.Headers.GetValues("X-MicroLIMS-Delivery")));
        var hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes($"{timestamp}.{delivery.PayloadJson}"));
        Assert.Equal($"sha256={Convert.ToHexStringLower(hash)}", Assert.Single(request.Headers.GetValues("X-MicroLIMS-Signature")));
    }

    [PostgresFact]
    public async Task Webhook_pauses_at_twenty_four_hours_and_persists_notices_atomically()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = deadline.Token;
        var clock = new ErpClientAndSchemaPostgresTests.MutableTimeProvider(Start);
        long messageId;
        int id;
        var contact = $"{Tag()}@example.test";
        await using (var arrange = fixture.CreateDbContext(clock))
        {
            var subscription = AddSubscription(arrange, fixture.SeededSectionId);
            subscription.Account.Contact = contact;
            await arrange.SaveChangesAsync(ct);
            id = subscription.Id;
            var delivery = NewDelivery(id, IntegrationOutboxStatus.Sending);
            arrange.IntegrationOutboxMessages.Add(delivery);
            await arrange.SaveChangesAsync(ct);
            messageId = delivery.Id;
        }

        var beforePause = Start.AddHours(24).AddSeconds(-1);
        foreach (var now in new[] { Start, beforePause })
        {
            clock.SetUtcNow(now);
            await using var act = fixture.CreateDbContext(clock);
            act.CurrentSystemProcessName = "IntegrationOutboxWorker";
            var row = await PrepareAttemptAsync(act, messageId, incrementAttempt: now != Start, ct);
            var state = new WebhookDeliveryState(act, new NotificationPublisher(act, clock), clock);
            Assert.True(await state.CompleteAsync(row, new DeliveryResult(false, 503, "HTTP 503"), ct));
            await using var assertDb = fixture.CreateDbContext(clock);
            var subscription = await assertDb.WebhookSubscriptions.AsNoTracking().SingleAsync(s => s.Id == id, ct);
            Assert.Equal(Start.UtcDateTime, subscription.ConsecutiveFailuresSinceUtc);
            Assert.Null(subscription.PausedAtUtc);
            Assert.False(await assertDb.EmailOutbox.AsNoTracking().AnyAsync(e => e.ToAddress == contact, ct));
            Assert.False(await assertDb.NotificationLogs.AsNoTracking()
                .AnyAsync(n => n.Type == "WebhookPaused" && n.TargetId == id, ct));
        }

        var pauseAt = Start.AddHours(24);
        clock.SetUtcNow(pauseAt);

        // Rollback of the pause transaction must leave neither the pause nor any admin notification / pending email.
        await using (var actRollback = fixture.CreateDbContext(clock))
        {
            actRollback.CurrentSystemProcessName = "IntegrationOutboxWorker";
            var row = await PrepareAttemptAsync(actRollback, messageId, incrementAttempt: true, ct);
            var state = new WebhookDeliveryState(actRollback, new NotificationPublisher(actRollback, clock), clock)
            {
                OnBeforeCompleteCommitAsync = _ => throw new InvalidOperationException("Simulated crash before commit.")
            };
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                state.CompleteAsync(row, new DeliveryResult(false, 503, "HTTP 503"), ct));
        }

        await using (var assertRolledBack = fixture.CreateDbContext(clock))
        {
            var subscription = await assertRolledBack.WebhookSubscriptions.AsNoTracking().SingleAsync(s => s.Id == id, ct);
            Assert.Null(subscription.PausedAtUtc);
            Assert.False(await assertRolledBack.EmailOutbox.AsNoTracking().AnyAsync(e => e.ToAddress == contact, ct));
            Assert.False(await assertRolledBack.NotificationLogs.AsNoTracking()
                .AnyAsync(n => n.Type == "WebhookPaused" && n.TargetId == id, ct));
            Assert.Equal(IntegrationOutboxStatus.Sending, await assertRolledBack.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Id == messageId).Select(m => m.Status).SingleAsync(ct));
        }

        // Committed pause persists subscription pause, audit log, admin notifications, and pending EmailOutbox atomically.
        await using (var actCommit = fixture.CreateDbContext(clock))
        {
            actCommit.CurrentSystemProcessName = "IntegrationOutboxWorker";
            var row = await actCommit.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == messageId, ct);
            var publisher = new SameTransactionPublisher(actCommit, clock, id);
            var state = new WebhookDeliveryState(actCommit, publisher, clock);
            Assert.True(await state.CompleteAsync(row, new DeliveryResult(false, 503, "HTTP 503"), ct));
            Assert.True(publisher.ObservedActiveTransaction);
        }

        int emailOutboxId;
        await using (var assertCommitted = fixture.CreateDbContext(clock))
        {
            var subscription = await assertCommitted.WebhookSubscriptions.AsNoTracking().SingleAsync(s => s.Id == id, ct);
            Assert.Equal(Start.UtcDateTime, subscription.ConsecutiveFailuresSinceUtc);
            Assert.Equal(pauseAt.UtcDateTime, subscription.PausedAtUtc);
            var pendingEmail = Assert.Single(await assertCommitted.EmailOutbox.AsNoTracking()
                .Where(e => e.ToAddress == contact).ToListAsync(ct));
            Assert.Equal(EmailOutboxKind.System, pendingEmail.Kind);
            Assert.Null(pendingEmail.SentAt);
            Assert.Null(pendingEmail.FailedAt);
            emailOutboxId = pendingEmail.Id;
            var adminNotices = await assertCommitted.NotificationLogs.AsNoTracking()
                .Where(n => n.Type == "WebhookPaused" && n.TargetId == id).ToListAsync(ct);
            Assert.Contains(adminNotices, n => n.UserId == fixture.SeededUserId);
            Assert.Contains(await assertCommitted.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(WebhookSubscription)
                && a.EntityId == id.ToString() && a.Action == "Update").ToListAsync(ct), a => a.NewValue!.Contains("PausedAtUtc"));
            Assert.Equal(IntegrationOutboxStatus.Failed, await assertCommitted.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Id == messageId).Select(m => m.Status).SingleAsync(ct));
        }

        // Post-commit email delivery via EmailOutboxSender happens outside the pause transaction and is idempotent.
        var senderSpy = new RecordingEmailSender();
        await using (var sendDb1 = fixture.CreateDbContext(clock))
            await new EmailOutboxSender(sendDb1, senderSpy, clock).SendDueAsync(max: 500, ct);
        await using (var sendDb2 = fixture.CreateDbContext(clock))
            await new EmailOutboxSender(sendDb2, senderSpy, clock).SendDueAsync(max: 500, ct);

        Assert.Single(senderSpy.Sent, m => m.To == contact);
        await using (var assertSent = fixture.CreateDbContext(clock))
        {
            var emailRow = await assertSent.EmailOutbox.AsNoTracking().SingleAsync(e => e.Id == emailOutboxId, ct);
            Assert.NotNull(emailRow.SentAt);
            Assert.Null(emailRow.FailedAt);
        }
    }

    private static async Task<IntegrationOutboxMessage> PrepareAttemptAsync(
        MicroLimsDbContext act, long messageId, bool incrementAttempt, CancellationToken ct)
    {
        var row = await act.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == messageId, ct);
        if (incrementAttempt)
        {
            await act.IntegrationOutboxMessages.Where(m => m.Id == row.Id).ExecuteUpdateAsync(s => s
                .SetProperty(m => m.Status, IntegrationOutboxStatus.Sending).SetProperty(m => m.Attempts, row.Attempts + 1), ct);
            row.Attempts++;
        }
        return row;
    }

    private sealed class SameTransactionPublisher(MicroLimsDbContext act, TimeProvider clock, int id)
        : INotificationPublisher
    {
        public bool ObservedActiveTransaction { get; private set; }
        public async Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
        {
            ObservedActiveTransaction = act.Database.CurrentTransaction is not null;
            Assert.Equal("WebhookPaused", request.Type);
            Assert.Equal(id, request.TargetId);
            await new NotificationPublisher(act, clock).PublishAsync(request, ct);
        }

        public Task ResolveAsync(string dedupeKey, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class RecordingEmailSender : IEmailSender
    {
        public List<(string To, string Subject, string Body)> Sent { get; } = [];
        public Task SendAsync(string to, string subject, string body)
        {
            Sent.Add((to, subject, body));
            return Task.CompletedTask;
        }
    }

    private static WebhookEventWriter Writer(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, new PublicApiScope(db), clock);

    private IntegrationClient NewAccount(int? customerId) => new()
    {
        Kind = IntegrationClientKind.ServiceAccount, Code = Tag(), Name = "Webhook account",
        AccountType = customerId is null ? ServiceAccountType.Internal : ServiceAccountType.Customer,
        CustomerId = customerId, CreatedAtUtc = Start.UtcDateTime, CreatedByUserId = fixture.SeededUserId
    };

    private WebhookSubscription AddSubscription(MicroLimsDbContext db, int sectionId, int? customerId = null, string url = PublicUrl)
    {
        var account = NewAccount(customerId);
        // Even a legacy/customer row with a quality grant must stay unable to receive quality webhooks.
        if (customerId is not null)
            account.Scopes.Add(new ServiceAccountScope { Resource = PublicApiResource.Quality, SectionId = sectionId });
        account.Scopes.Add(new ServiceAccountScope { Resource = PublicApiResource.Samples, SectionId = sectionId });
        var row = new WebhookSubscription
        {
            Account = account, Url = url, SecretProtected = "unused",
            Events = [WebhookEventWriter.SampleApproved, WebhookEventWriter.DeviationOpened]
        };
        db.WebhookSubscriptions.Add(row);
        return row;
    }

    private static string Tag() => $"WH-{Guid.NewGuid():N}".ToUpperInvariant()[..18];

    private static IntegrationOutboxMessage NewDelivery(int id, IntegrationOutboxStatus status) => new()
    {
        WebhookSubscriptionId = id, Channel = IntegrationOutboxChannel.Webhook,
        OrderingKey = id.ToString(CultureInfo.InvariantCulture), Type = WebhookEventWriter.SampleApproved,
        MessageGuid = Guid.NewGuid(), PayloadJson = "{\"event\":\"sample.approved\"}", Status = status,
        CreatedAtUtc = Start.UtcDateTime, NextAttemptAtUtc = Start.UtcDateTime, Attempts = 1,
        DeliveredAtUtc = status == IntegrationOutboxStatus.Delivered ? Start.UtcDateTime : null
    };
}
