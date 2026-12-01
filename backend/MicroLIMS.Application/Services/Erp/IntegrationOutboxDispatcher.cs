using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

/// <summary>
/// Claims eligible <see cref="IntegrationOutboxMessage"/> rows using PostgreSQL <c>FOR UPDATE SKIP LOCKED</c>
/// with strict per-<see cref="IntegrationOutboxMessage.OrderingKey"/> FIFO ordering, executes external delivery
/// strictly outside any database transaction, and persists backoff/completion state in a second short transaction.
/// </summary>
public sealed class IntegrationOutboxDispatcher
{
    public const int DefaultMaxAttempts = 24;
    public const int MaxErrorLength = 2000;
    private const int DefaultSendLeaseMinutes = 5;
    private const int DefaultAgentPickupTimeoutMinutes = 15;
    private const int DefaultBatchSize = 50;

    private readonly IMicroLimsDbContext _db;
    private readonly IIntegrationChannelRouter _router;
    private readonly IFileStorageService _storage;
    private readonly IAuditEventService _audit;
    private readonly IConfiguration _configuration;
    private readonly ILabClock _clock;
    private readonly INotificationPublisher? _notifications;
    private readonly ILogger<IntegrationOutboxDispatcher>? _logger;

    public IntegrationOutboxDispatcher(
        IMicroLimsDbContext db,
        IIntegrationChannelRouter router,
        IFileStorageService storage,
        IAuditEventService audit,
        IConfiguration configuration,
        ILabClock? clock = null,
        INotificationPublisher? notifications = null,
        ILogger<IntegrationOutboxDispatcher>? logger = null)
    {
        _db = db ?? throw new ArgumentNullException(nameof(db));
        _router = router ?? throw new ArgumentNullException(nameof(router));
        _storage = storage ?? throw new ArgumentNullException(nameof(storage));
        _audit = audit ?? throw new ArgumentNullException(nameof(audit));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _clock = clock ?? LabClock.Default;
        _notifications = notifications;
        _logger = logger;
    }

    public static TimeSpan RetryDelayForAttempt(int attemptNumber) => attemptNumber switch
    {
        <= 1 => TimeSpan.FromMinutes(1),
        2 => TimeSpan.FromMinutes(5),
        3 => TimeSpan.FromMinutes(15),
        _ => TimeSpan.FromMinutes(60)
    };

    public async Task<int?> DispatchBatchAsync(int maxMessages = DefaultBatchSize, CancellationToken ct = default)
    {
        var limit = Math.Max(1, maxMessages);
        var processed = 0;
        while (processed < limit && !ct.IsCancellationRequested)
        {
            if (!await DispatchOnceAsync(ct))
                break;
            processed++;
        }

        return processed > 0 ? processed : null;
    }

    public async Task<bool> DispatchOnceAsync(CancellationToken ct = default)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var maxAttempts = Math.Max(1, GetIntConfig("Erp:MaxAttempts", DefaultMaxAttempts));
        var sendLease = TimeSpan.FromMinutes(Math.Max(1, GetIntConfig("Erp:Outbound:SendLeaseMinutes", DefaultSendLeaseMinutes)));
        var pickupTimeout = TimeSpan.FromMinutes(Math.Max(1, GetIntConfig("Erp:Outbound:AgentPickupTimeoutMinutes", DefaultAgentPickupTimeoutMinutes)));

        // 0. Recover expired Sending leases / timed-out agent pickups before claiming new work.
        await RecoverExpiredSendingAsync(now, maxAttempts, ct);

        // 1. Short transaction 1: claim the oldest eligible Pending row with FOR UPDATE SKIP LOCKED.
        var claimed = await ClaimNextEligibleAsync(now, now + sendLease, ct);
        if (claimed is null)
            return false;

        // 2. Transport step: strictly OUTSIDE any database transaction.
        var result = await ExecuteTransportAsync(claimed, ct);

        // 3. Short transaction 2: record delivery, deferral, retry schedule, or permanent failure.
        var (persisted, failedOutbox) = await CompleteDeliveryAsync(claimed.Id, result, maxAttempts, pickupTimeout, ct);

        if (failedOutbox is not null)
            await NotifyDeliveryFailedAsync(failedOutbox, ct);

        return persisted;
    }

    public async Task<ErpOutboxRetryDto> ManualRetryAsync(long outboxMessageId, int userId, CancellationToken ct = default)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var message = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var tracked = await _db.IntegrationOutboxMessages
                .FirstOrDefaultAsync(m => m.Id == outboxMessageId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {outboxMessageId} was not found.",
                    new Dictionary<string, string> { ["messageId"] = outboxMessageId.ToString(CultureInfo.InvariantCulture) });

            if (tracked.Status != IntegrationOutboxStatus.Failed)
                throw new BusinessRuleException(MessageCodes.ErpOutboxNotFailed, "Only failed outbox messages can be retried.");

            var prevAttempts = tracked.Attempts;
            tracked.Status = IntegrationOutboxStatus.Pending;
            tracked.Attempts = 0;
            tracked.NextAttemptAtUtc = now;
            tracked.LastError = null;

            await _db.SaveChangesAsync(ct);

            await _audit.RecordUserEventAsync(
                "ERP_OUTBOX_MANUAL_RETRY",
                AuditActionCategory.ImportExport,
                nameof(IntegrationOutboxMessage),
                reason: "Manual retry requested",
                entityId: tracked.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{tracked.Channel}:{tracked.Type} ({tracked.MessageGuid:D})",
                changes:
                [
                    new AuditFieldChange("Status", IntegrationOutboxStatus.Failed.ToString(), IntegrationOutboxStatus.Pending.ToString()),
                    new AuditFieldChange("Attempts", prevAttempts.ToString(CultureInfo.InvariantCulture), "0")
                ],
                cancellationToken: ct,
                sampleId: tracked.SampleId);

            return tracked;
        }, ct);

        return new ErpOutboxRetryDto(message.Id, message.MessageGuid, message.Status, message.Attempts, message.NextAttemptAtUtc);
    }

    private async Task RecoverExpiredSendingAsync(DateTime now, int maxAttempts, CancellationToken ct)
    {
        List<IntegrationOutboxMessage> failedNotifications = new();

        if (_db.Database.IsRelational())
        {
            var ownsTx = _db.Database.CurrentTransaction is null;
            await using var tx = ownsTx ? await _db.Database.BeginTransactionAsync(ct) : null;
            var expiredIds = await _db.Database.SqlQueryRaw<long>(
                """
                SELECT candidate."Id" AS "Value"
                FROM "IntegrationOutboxMessages" AS candidate
                WHERE candidate."Status" = {0}
                  AND candidate."NextAttemptAtUtc" <= {1}
                ORDER BY candidate."Id"
                FOR UPDATE OF candidate SKIP LOCKED
                """,
                (int)IntegrationOutboxStatus.Sending,
                now)
                .ToListAsync(ct);

            if (expiredIds.Count == 0)
            {
                if (tx is not null)
                    await tx.CommitAsync(ct);
                return;
            }

            var expired = await _db.IntegrationOutboxMessages
                .Where(m => expiredIds.Contains(m.Id))
                .ToListAsync(ct);

            foreach (var row in expired)
            {
                row.LastError = "Delivery lease or agent pickup timed out.";
                if (row.Attempts >= maxAttempts)
                {
                    row.Status = IntegrationOutboxStatus.Failed;
                    failedNotifications.Add(row);
                }
                else
                {
                    row.Status = IntegrationOutboxStatus.Pending;
                    row.NextAttemptAtUtc = now + RetryDelayForAttempt(row.Attempts);
                }
            }

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
                await tx.CommitAsync(ct);
        }
        else
        {
            var expired = await _db.IntegrationOutboxMessages
                .Where(m => m.Status == IntegrationOutboxStatus.Sending && m.NextAttemptAtUtc <= now)
                .OrderBy(m => m.Id)
                .ToListAsync(ct);

            if (expired.Count == 0)
                return;

            foreach (var row in expired)
            {
                row.LastError = "Delivery lease or agent pickup timed out.";
                if (row.Attempts >= maxAttempts)
                {
                    row.Status = IntegrationOutboxStatus.Failed;
                    failedNotifications.Add(row);
                }
                else
                {
                    row.Status = IntegrationOutboxStatus.Pending;
                    row.NextAttemptAtUtc = now + RetryDelayForAttempt(row.Attempts);
                }
            }

            await _db.SaveChangesAsync(ct);
        }

        foreach (var failed in failedNotifications)
            await NotifyDeliveryFailedAsync(failed, ct);
    }

    private async Task<IntegrationOutboxMessage?> ClaimNextEligibleAsync(DateTime now, DateTime leaseUntil, CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
        {
            var candidate = await _db.IntegrationOutboxMessages
                .Where(m => m.Status == IntegrationOutboxStatus.Pending
                    && m.NextAttemptAtUtc <= now
                    && !_db.IntegrationOutboxMessages.Any(prior =>
                        prior.OrderingKey == m.OrderingKey
                        && prior.Id < m.Id
                        && prior.Status != IntegrationOutboxStatus.Delivered))
                .OrderBy(m => m.Id)
                .FirstOrDefaultAsync(ct);

            if (candidate is null)
                return null;

            candidate.Status = IntegrationOutboxStatus.Sending;
            candidate.Attempts += 1;
            candidate.NextAttemptAtUtc = leaseUntil;
            await _db.SaveChangesAsync(ct);
            _db.Entry(candidate).State = EntityState.Detached;
            return candidate;
        }

        var ownsTx = _db.Database.CurrentTransaction is null;
        await using var tx = ownsTx ? await _db.Database.BeginTransactionAsync(ct) : null;
        var claimedIds = await _db.Database.SqlQueryRaw<long>(
            """
            SELECT candidate."Id" AS "Value"
            FROM "IntegrationOutboxMessages" AS candidate
            WHERE candidate."Status" = {0}
              AND candidate."NextAttemptAtUtc" <= {1}
              AND NOT EXISTS (
                  SELECT 1
                  FROM "IntegrationOutboxMessages" AS prior
                  WHERE prior."OrderingKey" = candidate."OrderingKey"
                    AND prior."Id" < candidate."Id"
                    AND prior."Status" <> {2}
              )
            ORDER BY candidate."Id"
            LIMIT 1
            FOR UPDATE OF candidate SKIP LOCKED
            """,
            (int)IntegrationOutboxStatus.Pending,
            now,
            (int)IntegrationOutboxStatus.Delivered)
            .ToListAsync(ct);

        if (claimedIds.Count == 0)
        {
            if (tx is not null)
                await tx.CommitAsync(ct);
            return null;
        }

        var claimedId = claimedIds[0];
        var updated = await _db.IntegrationOutboxMessages
            .Where(m => m.Id == claimedId && m.Status == IntegrationOutboxStatus.Pending)
            .ExecuteUpdateAsync(s => s
                .SetProperty(m => m.Status, IntegrationOutboxStatus.Sending)
                .SetProperty(m => m.Attempts, m => m.Attempts + 1)
                .SetProperty(m => m.NextAttemptAtUtc, leaseUntil), ct);

        if (updated == 0)
        {
            if (tx is not null)
                await tx.CommitAsync(ct);
            return null;
        }

        var claimed = await _db.IntegrationOutboxMessages.AsNoTracking()
            .SingleAsync(m => m.Id == claimedId, ct);

        if (tx is not null)
            await tx.CommitAsync(ct);
        return claimed;
    }

    private async Task<DeliveryResult> ExecuteTransportAsync(IntegrationOutboxMessage claimed, CancellationToken ct)
    {
        var transport = _router.Resolve(claimed.Channel);
        if (transport is null)
        {
            return new DeliveryResult(
                Succeeded: false,
                ErrorMessage: $"No transport is configured for outbox channel '{claimed.Channel}'.",
                IsPermanentFailure: true);
        }

        MemoryStream? attachmentStream = null;
        try
        {
            if (!string.IsNullOrWhiteSpace(claimed.AttachmentStorageKey) && transport is not IDeferredAgentOutboxTransport)
            {
                var bytes = await _storage.ReadAsync(claimed.AttachmentStorageKey);
                attachmentStream = new MemoryStream(bytes, writable: false);
            }

            return await transport.SendAsync(claimed, attachmentStream, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(
                ex,
                "Outbox dispatch threw {ExceptionType} for message {MessageId} ({MessageGuid}).",
                ex.GetType().Name, claimed.Id, claimed.MessageGuid);
            return new DeliveryResult(Succeeded: false, ErrorMessage: $"{ex.GetType().Name}: {ex.Message}");
        }
        finally
        {
            if (attachmentStream is not null)
                await attachmentStream.DisposeAsync();
        }
    }

    private async Task<(bool Persisted, IntegrationOutboxMessage? FailedOutbox)> CompleteDeliveryAsync(
        long messageId,
        DeliveryResult result,
        int maxAttempts,
        TimeSpan pickupTimeout,
        CancellationToken ct)
    {
        var completionNow = _clock.UtcNow.UtcDateTime;

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.ChangeTracker.Clear();
            var tracked = await _db.IntegrationOutboxMessages.FirstOrDefaultAsync(m => m.Id == messageId, ct);
            if (tracked is null)
                return (false, (IntegrationOutboxMessage?)null);

            IntegrationOutboxMessage? failed = null;
            if (result.DeferredToAgentPickup)
            {
                tracked.Status = IntegrationOutboxStatus.Sending;
                tracked.NextAttemptAtUtc = completionNow + pickupTimeout;
                tracked.LastError = null;
            }
            else if (result.Succeeded)
            {
                tracked.Status = IntegrationOutboxStatus.Delivered;
                tracked.DeliveredAtUtc = completionNow;
                tracked.LastError = null;
            }
            else
            {
                var rawError = string.IsNullOrWhiteSpace(result.ErrorMessage) ? "Outbox delivery failed." : result.ErrorMessage;
                tracked.LastError = rawError.Length > MaxErrorLength ? rawError[..MaxErrorLength] : rawError;

                if (result.IsPermanentFailure || tracked.Attempts >= maxAttempts)
                {
                    tracked.Status = IntegrationOutboxStatus.Failed;
                    failed = tracked;
                }
                else
                {
                    tracked.Status = IntegrationOutboxStatus.Pending;
                    tracked.NextAttemptAtUtc = completionNow + RetryDelayForAttempt(tracked.Attempts);
                }
            }

            await _db.SaveChangesAsync(ct);
            return (true, failed);
        }, ct);
    }

    private async Task NotifyDeliveryFailedAsync(IntegrationOutboxMessage message, CancellationToken ct)
    {
        if (_notifications is null)
            return;

        var recipientIds = await _db.Users.AsNoTracking()
            .Where(u => u.IsActive
                && u.Role != null
                && u.Role.IsActive
                && (u.Role.Type == RoleType.SystemAdministrator || u.Role.Type == RoleType.Qa))
            .Select(u => u.Id)
            .Distinct()
            .ToListAsync(ct);

        if (recipientIds.Count == 0)
            return;

        var lotLabel = string.IsNullOrWhiteSpace(message.InspectionLotNumber)
            ? message.OrderingKey
            : message.InspectionLotNumber;
        var text = $"Outbound {message.Channel} message '{message.Type}' for '{lotLabel}' failed after {message.Attempts} attempt(s).";

        await _notifications.PublishAsync(new NotificationRequest(
            Type: "ErpOutboxDeliveryFailed",
            UserIds: recipientIds,
            Message: text,
            TargetType: nameof(IntegrationOutboxMessage),
            TargetId: message.Id <= int.MaxValue ? (int)message.Id : null,
            SectionId: null,
            DedupeKey: $"erp-outbox-failed:{message.Id}:{message.Attempts}:{_clock.UtcNow.UtcDateTime.Ticks}",
            SampleId: message.SampleId), ct);

        await _db.SaveChangesAsync(ct);
    }

    private int GetIntConfig(string key, int defaultValue) =>
        int.TryParse(_configuration[key], NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : defaultValue;
}
