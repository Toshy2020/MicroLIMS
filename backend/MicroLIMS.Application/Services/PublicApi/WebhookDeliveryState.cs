using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class WebhookDeliveryState(IMicroLimsDbContext db,
    INotificationPublisher notifications, TimeProvider time)
{
    private const int MaxEmailAddressLength = 320;

    /// <summary>
    /// Internal test hook invoked inside the completion transaction after <c>SaveChangesAsync</c>
    /// and before commit, so integration tests can prove rollback atomicity.
    /// </summary>
    internal Func<CancellationToken, Task>? OnBeforeCompleteCommitAsync { get; set; }

    internal static IQueryable<WebhookSubscription> Eligible(IMicroLimsDbContext db) =>
        db.WebhookSubscriptions.Where(s => s.IsActive && s.PausedAtUtc == null && s.Account.IsActive
            && s.Account.Kind == IntegrationClientKind.ServiceAccount);

    internal async Task<bool> CompleteAsync(IntegrationOutboxMessage claimed, DeliveryResult result, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is not null)
            throw new InvalidOperationException("Webhook dispatch requires an independent completion transaction.");

        var now = time.GetUtcNow().UtcDateTime;
        var delay = Erp.IntegrationOutboxDispatcher.RetryDelayForAttempt(claimed.Attempts);
        var saved = await UnitOfWork.RunAsync(db, async () =>
        {
            var attempt = db.IntegrationOutboxMessages.Where(m => m.Id == claimed.Id
                && m.Status == IntegrationOutboxStatus.Sending && m.Attempts == claimed.Attempts);
            // Taking the outbox row lock first guards against lease recovery and stale completions.
            if (await attempt.Where(m => m.NextAttemptAtUtc == claimed.NextAttemptAtUtc)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.NextAttemptAtUtc, now + delay), ct) != 1)
                return false;

            var subscription = await Eligible(db).SingleOrDefaultAsync(s => s.Id == claimed.WebhookSubscriptionId
                && s.Events.Contains(claimed.Type), ct);
            var status = IntegrationOutboxStatus.Failed;
            var paused = false;
            if (subscription is not null)
            {
                if (result.Succeeded)
                {
                    subscription.ConsecutiveFailuresSinceUtc = null;
                    status = IntegrationOutboxStatus.Delivered;
                }
                else if (!result.IsPermanentFailure)
                {
                    subscription.ConsecutiveFailuresSinceUtc ??= now;
                    if (now - subscription.ConsecutiveFailuresSinceUtc.Value >= TimeSpan.FromHours(24))
                    {
                        subscription.PausedAtUtc = now;
                        db.SetNextAuditReason(subscription, "Webhook delivery failed continuously for 24 hours");
                        paused = true;
                    }
                    else
                    {
                        status = IntegrationOutboxStatus.Pending;
                    }
                }
            }

            var error = result.Succeeded ? null : result.ErrorMessage ?? MessageCodes.WebhookDeliveryFailed;
            if (error is { Length: > 100 })
                error = error[..100];

            if (!result.Succeeded && status == IntegrationOutboxStatus.Pending && subscription?.ConsecutiveFailuresSinceUtc is DateTime since)
                delay = TimeSpan.FromTicks(Math.Min(delay.Ticks, (since.AddHours(24) - now).Ticks));

            await attempt.ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, status)
                .SetProperty(m => m.LastError, error)
                .SetProperty(m => m.DeliveredAtUtc, result.Succeeded ? now : (DateTime?)null)
                .SetProperty(m => m.NextAttemptAtUtc, now + delay), ct);

            // Stage admin notifications and durable owner EmailOutbox record in the same transaction
            // as the pause (CLAUDE.md 5.4); actual SMTP delivery happens after commit via EmailOutboxSender.
            if (paused && subscription is not null)
                await StagePauseNoticesAsync(subscription.Id, now, ct);

            await db.SaveChangesAsync(ct);

            if (OnBeforeCompleteCommitAsync is not null)
                await OnBeforeCompleteCommitAsync(ct);

            return true;
        }, ct);

        db.ChangeTracker.Clear();
        return saved;
    }

    private async Task StagePauseNoticesAsync(int id, DateTime pausedAt, CancellationToken ct)
    {
        const string subject = "MicroLIMS webhook paused";
        var message = $"Webhook subscription {id} was paused after 24 hours of continuous delivery failures.";

        var contact = await db.WebhookSubscriptions.AsNoTracking().Where(s => s.Id == id)
            .Select(s => s.Account.Contact).SingleOrDefaultAsync(ct);
        if (System.Net.Mail.MailAddress.TryCreate(contact, out var address)
            && address.Address.Length <= MaxEmailAddressLength)
        {
            db.EmailOutbox.Add(new EmailOutbox
            {
                ToAddress = address.Address,
                Subject = subject,
                Body = message,
                Kind = EmailOutboxKind.System,
                CreatedAt = pausedAt,
                NextAttemptAt = pausedAt
            });
        }

        var administrators = await db.Users.AsNoTracking()
            .Where(u => u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.SystemAdministrator)
            .Select(u => u.Id).ToListAsync(ct);
        if (administrators.Count > 0)
        {
            await notifications.PublishAsync(new NotificationRequest(
                Type: "WebhookPaused", UserIds: administrators, Message: message,
                TargetType: nameof(WebhookSubscription), TargetId: id, SectionId: null,
                DedupeKey: $"webhook-paused:{id}:{pausedAt.Ticks}"), ct);
        }
    }
}
