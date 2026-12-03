using System.Globalization;
using System.Linq.Expressions;
using System.Security.Cryptography;
using System.Text;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Security;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record WebhookSettings(string Url, string[] Events, bool IsActive = true);
public sealed record WebhookSubscriptionDto(int Id, int AccountId, string Url, string[] Events,
    bool IsActive, DateTime? PausedAtUtc, DateTime? ConsecutiveFailuresSinceUtc);
public sealed record CreatedWebhook(WebhookSubscriptionDto Subscription, string Secret)
{
    public override string ToString() => $"Webhook subscription {Subscription.Id}";
}

public sealed record WebhookDeliveryDto(long Id, Guid DeliveryId, string Event, IntegrationOutboxStatus Status,
    int Attempts, DateTime CreatedAtUtc, DateTime? DeliveredAtUtc, string? LastError);

public sealed class WebhookService(IMicroLimsDbContext db, ISecretProtector protector, IWebhookEndpointValidator endpoints,
    IUserSectionScopeService sections, IAuditEventService audit, TimeProvider time)
{
    private static readonly Expression<Func<WebhookSubscription, WebhookSubscriptionDto>> Project =
        s => new(s.Id, s.AccountId, s.Url, s.Events, s.IsActive, s.PausedAtUtc, s.ConsecutiveFailuresSinceUtc);

    private static readonly Func<WebhookSubscription, WebhookSubscriptionDto> Map = Project.Compile();

    public async Task<IReadOnlyList<WebhookSubscriptionDto>> ListAsync(int accountId, int userId, int afterId,
        int pageSize, CancellationToken ct = default)
    {
        if (!await (await VisibleAccountsAsync(userId, ct)).AnyAsync(a => a.Id == accountId, ct))
            throw Missing();
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 50);
        return await db.WebhookSubscriptions.AsNoTracking().Where(s => s.AccountId == accountId && s.Id > afterId)
            .OrderBy(s => s.Id).Take(size).Select(Project).ToListAsync(ct);
    }

    public async Task<CreatedWebhook> CreateAsync(int accountId, WebhookSettings settings, int userId, CancellationToken ct = default)
    {
        if (!await (await VisibleAccountsAsync(userId, ct)).AnyAsync(a => a.Id == accountId && a.IsActive, ct))
            throw Missing();

        var subscription = new WebhookSubscription { AccountId = accountId };
        await ApplySettingsAsync(subscription, settings, ct);
        if (!protector.IsConfigured)
            throw new BusinessRuleException(MessageCodes.WebhookSecretUnavailable, "Webhook secret protection is unavailable.");

        var secret = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        var bytes = Encoding.UTF8.GetBytes(secret);
        try
        {
            subscription.SecretProtected = protector.Protect(bytes);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(bytes);
        }

        db.CurrentUserId = userId;
        db.WebhookSubscriptions.Add(subscription);
        await db.SaveChangesAsync(ct);
        return new(Map(subscription), secret);
    }

    public async Task<WebhookSubscriptionDto> UpdateAsync(int id, WebhookSettings settings, int userId, CancellationToken ct = default)
    {
        var subscription = await LoadAsync(id, userId, ct);
        await ApplySettingsAsync(subscription, settings, ct);
        db.CurrentUserId = userId;
        await db.SaveChangesAsync(ct);
        return Map(subscription);
    }

    public async Task<WebhookSubscriptionDto> ResumeAsync(int id, int userId, CancellationToken ct = default)
    {
        var subscription = await LoadAsync(id, userId, ct);
        if (subscription.PausedAtUtc is null || !subscription.IsActive)
            throw new BusinessRuleException(MessageCodes.WebhookNotPaused, "Only an active, paused subscription can be resumed.");
        await ValidateUrlAsync(subscription.Url, ct);
        db.CurrentUserId = userId;
        db.SetNextAuditReason(subscription, "Webhook subscription resumed");
        subscription.PausedAtUtc = null;
        subscription.ConsecutiveFailuresSinceUtc = null;
        await db.SaveChangesAsync(ct);
        return Map(subscription);
    }

    public async Task<IReadOnlyList<WebhookDeliveryDto>> ListDeliveriesAsync(int userId, long beforeId, int pageSize,
        CancellationToken ct = default)
    {
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 50);
        var visible = await VisibleDeliveriesAsync(userId, ct);
        return await visible.Where(m => beforeId <= 0 || m.Id < beforeId).OrderByDescending(m => m.Id)
            .Take(size).Select(m => new WebhookDeliveryDto(m.Id, m.MessageGuid, m.Type, m.Status, m.Attempts,
                m.CreatedAtUtc, m.DeliveredAtUtc, m.LastError)).ToListAsync(ct);
    }

    public Task ResendAsync(long messageId, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var visible = await VisibleDeliveriesAsync(userId, ct);
            var message = await visible.Where(m => m.Id == messageId)
                .Select(m => new { m.Id, m.Status, m.Attempts, m.MessageGuid, m.DeliveredAtUtc, m.NextAttemptAtUtc })
                .SingleOrDefaultAsync(ct) ?? throw Missing();
            if (message.Status is not (IntegrationOutboxStatus.Delivered or IntegrationOutboxStatus.Failed))
                throw CannotResend();

            var eligible = WebhookDeliveryState.Eligible(db);
            var now = time.GetUtcNow().UtcDateTime;
            var affected = await db.IntegrationOutboxMessages
                .Where(m => m.Id == message.Id && m.Status == message.Status && m.Attempts == message.Attempts
                    && m.DeliveredAtUtc == message.DeliveredAtUtc && m.NextAttemptAtUtc == message.NextAttemptAtUtc
                    && eligible.Any(s => s.Id == m.WebhookSubscriptionId && s.Events.Contains(m.Type)))
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, IntegrationOutboxStatus.Pending)
                    .SetProperty(m => m.Attempts, 0)
                    .SetProperty(m => m.LastError, (string?)null)
                    .SetProperty(m => m.DeliveredAtUtc, (DateTime?)null)
                    .SetProperty(m => m.NextAttemptAtUtc, now), ct);
            if (affected != 1)
                throw CannotResend();

            db.CurrentUserId = userId;
            await audit.RecordUserEventAsync("WEBHOOK_RESEND", AuditActionCategory.ImportExport,
                nameof(IntegrationOutboxMessage), reason: "Manual webhook resend requested",
                entityId: message.Id.ToString(CultureInfo.InvariantCulture), sourceContext: message.MessageGuid.ToString("D"),
                changes: [new AuditFieldChange("Status", message.Status.ToString(), IntegrationOutboxStatus.Pending.ToString())],
                cancellationToken: ct);
        }, ct);

    private async Task<IQueryable<IntegrationClient>> VisibleAccountsAsync(int userId, CancellationToken ct)
    {
        var allowed = await sections.GetReadableSectionIdsAsync(userId, ct);
        var accounts = db.IntegrationClients.Where(a => a.Kind == IntegrationClientKind.ServiceAccount);
        return allowed is null ? accounts : accounts
            .Where(a => !a.Scopes.Any(s => s.SectionId == null || !allowed.Contains(s.SectionId.Value)));
    }

    private async Task<IQueryable<IntegrationOutboxMessage>> VisibleDeliveriesAsync(int userId, CancellationToken ct)
    {
        var accounts = await VisibleAccountsAsync(userId, ct);
        return db.IntegrationOutboxMessages.AsNoTracking().Where(m => m.Channel == IntegrationOutboxChannel.Webhook
            && db.WebhookSubscriptions.Any(s => s.Id == m.WebhookSubscriptionId && accounts.Any(a => a.Id == s.AccountId)));
    }

    private async Task<WebhookSubscription> LoadAsync(int id, int userId, CancellationToken ct)
    {
        var accounts = await VisibleAccountsAsync(userId, ct);
        return await db.WebhookSubscriptions.AsTracking().SingleOrDefaultAsync(s => s.Id == id && accounts.Any(a => a.Id == s.AccountId), ct)
            ?? throw Missing();
    }

    private async Task ApplySettingsAsync(WebhookSubscription subscription, WebhookSettings settings, CancellationToken ct)
    {
        if (settings.Events is not { Length: > 0 and <= 9 } || settings.Events.Any(e => !WebhookEventWriter.IsSupported(e)))
            throw new BusinessRuleException(MessageCodes.WebhookEventsInvalid, "Select supported webhook events.");
        subscription.Url = (await ValidateUrlAsync(settings.Url, ct)).AbsoluteUri;
        subscription.Events = settings.Events.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        subscription.IsActive = settings.IsActive;
    }

    private async Task<Uri> ValidateUrlAsync(string url, CancellationToken ct)
    {
        var endpoint = url is { Length: > 0 and <= 2048 } ? await endpoints.ValidateAsync(url, ct) : null;
        return endpoint is not null && endpoint.AbsoluteUri.Length <= 2048
            ? endpoint
            : throw new BusinessRuleException(MessageCodes.WebhookEndpointRefused, "Use an HTTPS endpoint that resolves only to public addresses.");
    }

    private static NotFoundException Missing() => new(MessageCodes.WebhookNotFound, "The webhook resource was not found.");
    private static BusinessRuleException CannotResend() =>
        new(MessageCodes.WebhookCannotResend, "Only delivered or failed messages for an active, unpaused subscription can be resent.");
}
