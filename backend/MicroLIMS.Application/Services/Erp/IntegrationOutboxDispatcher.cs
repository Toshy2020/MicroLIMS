using System.Globalization;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

/// <summary>
/// Claims eligible <see cref="IntegrationOutboxMessage"/> rows using PostgreSQL <c>FOR UPDATE SKIP LOCKED</c>
/// with strict per-<see cref="IntegrationOutboxMessage.OrderingKey"/> FIFO ordering, executes external delivery
/// strictly outside any database transaction, and persists backoff/completion state with a guarded update.
/// </summary>
public sealed class IntegrationOutboxDispatcher
{
    public const string SystemProcessName = "IntegrationOutboxWorker";
    public const int DefaultMaxAttempts = 24;
    public const int MaxErrorLength = 2000;
    private const int DefaultSendLeaseMinutes = 5;
    private const int DefaultOutboundTimeoutSeconds = 30;
    private const int SendLeaseMarginSeconds = 30;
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
    private readonly WebhookDeliveryState? _webhooks;

    /// <summary>
    /// Internal test hook invoked inside <see cref="ClaimNextEligibleAsync"/> after acquiring the
    /// <c>FOR UPDATE SKIP LOCKED</c> row lock and before committing the claim transaction.
    /// </summary>
    internal Func<CancellationToken, Task>? OnBeforeClaimCommitAsync { get; set; }

    public IntegrationOutboxDispatcher(
        IMicroLimsDbContext db,
        IIntegrationChannelRouter router,
        IFileStorageService storage,
        IAuditEventService audit,
        IConfiguration configuration,
        ILabClock? clock = null,
        INotificationPublisher? notifications = null,
        ILogger<IntegrationOutboxDispatcher>? logger = null,
        WebhookDeliveryState? webhooks = null)
    {
        _db = db ?? throw new ArgumentNullException(nameof(db));
        _router = router ?? throw new ArgumentNullException(nameof(router));
        _storage = storage ?? throw new ArgumentNullException(nameof(storage));
        _audit = audit ?? throw new ArgumentNullException(nameof(audit));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _clock = clock ?? LabClock.Default;
        _notifications = notifications;
        _logger = logger;
        _webhooks = webhooks;
    }

    public static TimeSpan RetryDelayForAttempt(int attemptNumber) => attemptNumber switch
    {
        <= 1 => TimeSpan.FromMinutes(1),
        2 => TimeSpan.FromMinutes(5),
        3 => TimeSpan.FromMinutes(15),
        _ => TimeSpan.FromMinutes(60)
    };

    public async Task<int?> DispatchBatchAsync(int maxMessages = DefaultBatchSize, CancellationToken ct = default,
        IntegrationOutboxChannel? channel = null)
    {
        var limit = Math.Max(1, maxMessages);
        var processed = 0;
        while (processed < limit && !ct.IsCancellationRequested)
        {
            if (!await DispatchOnceAsync(ct, channel))
                break;
            processed++;
        }

        return processed > 0 ? processed : null;
    }

    public async Task<bool> DispatchOnceAsync(CancellationToken ct = default, IntegrationOutboxChannel? channel = null)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var maxAttempts = Math.Max(1, GetIntConfig("Erp:MaxAttempts", DefaultMaxAttempts));
        var timeoutSeconds = Math.Max(1, GetIntConfig("Erp:Outbound:TimeoutSeconds", DefaultOutboundTimeoutSeconds));
        var configuredLease = TimeSpan.FromMinutes(Math.Max(1, GetIntConfig("Erp:Outbound:SendLeaseMinutes", DefaultSendLeaseMinutes)));
        var minLease = TimeSpan.FromSeconds(timeoutSeconds + SendLeaseMarginSeconds);
        var sendLease = configuredLease < minLease ? minLease : configuredLease;
        var pickupTimeout = TimeSpan.FromMinutes(Math.Max(1, GetIntConfig("Erp:Outbound:AgentPickupTimeoutMinutes", DefaultAgentPickupTimeoutMinutes)));

        // 0. Recover expired Sending leases / timed-out agent pickups before claiming new work.
        await RecoverExpiredSendingAsync(now, maxAttempts, channel, ct);

        // 1. Short transaction 1: claim the oldest eligible Pending row with FOR UPDATE SKIP LOCKED.
        var claimed = await ClaimNextEligibleAsync(now, now + sendLease, channel, ct);
        if (claimed is null)
            return false;

        // 2. Transport step: strictly OUTSIDE any database transaction.
        var result = await ExecuteTransportAsync(claimed, timeoutSeconds, ct);
        if (claimed.Channel == IntegrationOutboxChannel.Webhook && _webhooks is not null)
            return await _webhooks.CompleteAsync(claimed, result, ct);

        // 3. Short transaction 2: guarded completion (never overwrites Delivered or a newer attempt).
        var (persisted, failedOutbox) = await CompleteDeliveryAsync(claimed, result, maxAttempts, pickupTimeout, ct);

        if (failedOutbox is not null)
            await NotifyDeliveryFailedSafeAsync(failedOutbox, ct);

        return persisted;
    }

    public async Task<ErpOutboxRetryDto> ManualRetryAsync(long outboxMessageId, int userId, CancellationToken ct = default)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var message = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var tracked = await _db.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Id == outboxMessageId && m.Channel == IntegrationOutboxChannel.Erp)
                .Select(m => new { m.Id, m.Status, m.Attempts, m.Channel, m.Type, m.MessageGuid, m.SampleId })
                .FirstOrDefaultAsync(ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {outboxMessageId} was not found.",
                    new Dictionary<string, string> { ["messageId"] = outboxMessageId.ToString(CultureInfo.InvariantCulture) });

            if (tracked.Status != IntegrationOutboxStatus.Failed)
                throw new BusinessRuleException(MessageCodes.ErpOutboxNotFailed, "Only failed outbox messages can be retried.");

            var prevAttempts = tracked.Attempts;
            var affected = await _db.IntegrationOutboxMessages
                .Where(m => m.Id == tracked.Id && m.Channel == IntegrationOutboxChannel.Erp
                    && m.Status == IntegrationOutboxStatus.Failed && m.Attempts == prevAttempts)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(m => m.Status, IntegrationOutboxStatus.Pending)
                    .SetProperty(m => m.Attempts, 0)
                    .SetProperty(m => m.NextAttemptAtUtc, now)
                    .SetProperty(m => m.LastError, (string?)null)
                    .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                    .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);
            if (affected != 1)
                throw new BusinessRuleException(MessageCodes.ErpOutboxNotFailed, "Only failed outbox messages can be retried.");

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

        return new ErpOutboxRetryDto(message.Id, message.MessageGuid, IntegrationOutboxStatus.Pending, 0, now);
    }

    private async Task RecoverExpiredSendingAsync(DateTime now, int maxAttempts, IntegrationOutboxChannel? channel, CancellationToken ct)
    {
        List<IntegrationOutboxMessage> failedNotifications = new();
        const string timeoutReason = "Delivery lease or agent pickup timed out.";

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
                  AND ({2} = 0 OR candidate."Channel" = {2})
                ORDER BY candidate."Id"
                FOR UPDATE OF candidate SKIP LOCKED
                """,
                (int)IntegrationOutboxStatus.Sending,
                now,
                (int?)channel ?? 0)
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
                row.LastError = timeoutReason;
                row.PickedUpByAgentCode = null;
                row.PickedUpAtUtc = null;
                if (row.Channel == IntegrationOutboxChannel.Erp && row.Attempts >= maxAttempts)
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

            foreach (var failed in failedNotifications)
                await RecordDeliveryFailedAuditAsync(failed, timeoutReason, ct);

            if (tx is not null)
                await tx.CommitAsync(ct);
        }
        else
        {
            var expired = await _db.IntegrationOutboxMessages
                .Where(m => m.Status == IntegrationOutboxStatus.Sending && m.NextAttemptAtUtc <= now
                    && (channel == null || m.Channel == channel))
                .OrderBy(m => m.Id)
                .ToListAsync(ct);

            if (expired.Count == 0)
                return;

            foreach (var row in expired)
            {
                row.LastError = timeoutReason;
                row.PickedUpByAgentCode = null;
                row.PickedUpAtUtc = null;
                if (row.Channel == IntegrationOutboxChannel.Erp && row.Attempts >= maxAttempts)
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

            foreach (var failed in failedNotifications)
                await RecordDeliveryFailedAuditAsync(failed, timeoutReason, ct);
        }

        foreach (var failed in failedNotifications)
            await NotifyDeliveryFailedSafeAsync(failed, ct);
    }

    private async Task<IntegrationOutboxMessage?> ClaimNextEligibleAsync(DateTime now, DateTime leaseUntil,
        IntegrationOutboxChannel? channel, CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
        {
            var candidate = await _db.IntegrationOutboxMessages
                .Where(m => m.Status == IntegrationOutboxStatus.Pending
                    && m.NextAttemptAtUtc <= now
                    && (channel == null || m.Channel == channel)
                    && (m.Channel != IntegrationOutboxChannel.Erp || m.SampleId == null || !_db.SignatureRequests.Any(sr =>
                        sr.SampleId == m.SampleId && sr.Status == SignatureRequestStatus.Waiting))
                    && (m.Channel != IntegrationOutboxChannel.Webhook || WebhookDeliveryState.Eligible(_db)
                        .Any(s => s.Id == m.WebhookSubscriptionId))
                    && !_db.IntegrationOutboxMessages.Any(prior =>
                        prior.Channel == m.Channel && prior.OrderingKey == m.OrderingKey
                        && (prior.Id < m.Id || (m.Channel == IntegrationOutboxChannel.Webhook
                            && prior.Status == IntegrationOutboxStatus.Sending))
                        && prior.Status != IntegrationOutboxStatus.Delivered
                        && (m.Channel != IntegrationOutboxChannel.Webhook || prior.Status != IntegrationOutboxStatus.Failed)))
                .OrderBy(m => m.Id)
                .FirstOrDefaultAsync(ct);

            if (candidate is null)
                return null;

            candidate.Status = IntegrationOutboxStatus.Sending;
            candidate.Attempts += 1;
            candidate.NextAttemptAtUtc = leaseUntil;
            candidate.PickedUpByAgentCode = null;
            candidate.PickedUpAtUtc = null;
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
              AND ({7} = 0 OR candidate."Channel" = {7})
              AND (candidate."Channel" <> {10} OR (
                  NOT EXISTS (
                      SELECT 1 FROM "SignatureRequests" AS sr
                      WHERE sr."SampleId" = candidate."SampleId" AND sr."Status" = {8}
                  )
                  AND (candidate."SampleId" IS NULL OR pg_try_advisory_xact_lock_shared({9}, candidate."SampleId"))
              ))
              AND (candidate."Channel" <> {3} OR EXISTS (
                  SELECT 1 FROM "WebhookSubscriptions" AS subscription
                  JOIN "IntegrationClients" AS account ON account."Id" = subscription."AccountId"
                  WHERE subscription."Id" = candidate."WebhookSubscriptionId"
                    AND subscription."IsActive" AND subscription."PausedAtUtc" IS NULL
                    AND account."IsActive" AND account."Kind" = {4}
              ))
              AND NOT EXISTS (
                  SELECT 1
                  FROM "IntegrationOutboxMessages" AS prior
                  WHERE prior."Channel" = candidate."Channel"
                    AND prior."OrderingKey" = candidate."OrderingKey"
                    AND (prior."Id" < candidate."Id" OR (candidate."Channel" = {3} AND prior."Status" = {6}))
                    AND prior."Status" <> {2}
                    AND (candidate."Channel" <> {3} OR prior."Status" <> {5})
              )
            ORDER BY candidate."Id"
            LIMIT 1
            FOR UPDATE OF candidate SKIP LOCKED
            """,
            (int)IntegrationOutboxStatus.Pending,
            now,
            (int)IntegrationOutboxStatus.Delivered,
            (int)IntegrationOutboxChannel.Webhook,
            (int)IntegrationClientKind.ServiceAccount,
            (int)IntegrationOutboxStatus.Failed,
            (int)IntegrationOutboxStatus.Sending,
            (int?)channel ?? 0,
            (int)SignatureRequestStatus.Waiting,
            AdvisoryLockKeys.SignatureRequestOutboxClass,
            (int)IntegrationOutboxChannel.Erp)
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
                .SetProperty(m => m.NextAttemptAtUtc, leaseUntil)
                .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);

        if (updated == 0)
        {
            if (tx is not null)
                await tx.CommitAsync(ct);
            return null;
        }

        var claimed = await _db.IntegrationOutboxMessages.AsNoTracking()
            .SingleAsync(m => m.Id == claimedId, ct);

        if (OnBeforeClaimCommitAsync is not null)
            await OnBeforeClaimCommitAsync(ct);

        if (tx is not null)
            await tx.CommitAsync(ct);
        return claimed;
    }

    private async Task<DeliveryResult> ExecuteTransportAsync(
        IntegrationOutboxMessage claimed,
        int timeoutSeconds,
        CancellationToken ct)
    {
        var transport = _router.Resolve(claimed.Channel);
        if (transport is null)
        {
            return new DeliveryResult(
                Succeeded: false,
                ErrorMessage: $"No transport is configured for outbox channel '{claimed.Channel}'.",
                IsPermanentFailure: true);
        }

        using var timedCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timedCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        MemoryStream? attachmentStream = null;
        try
        {
            var isCertificate = string.Equals(claimed.Type, "Certificate", StringComparison.OrdinalIgnoreCase);
            var needsAttachmentRead = !string.IsNullOrWhiteSpace(claimed.AttachmentStorageKey)
                && (transport is not IDeferredAgentOutboxTransport || isCertificate);

            if (needsAttachmentRead)
            {
                var bytes = await _storage.ReadAsync(claimed.AttachmentStorageKey!).WaitAsync(timedCts.Token);
                if (!string.IsNullOrWhiteSpace(claimed.AttachmentSha256))
                {
                    var actualSha = ComputeSha256Hex(bytes);
                    if (!string.Equals(actualSha, claimed.AttachmentSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                    {
                        var reason = $"{MessageCodes.ErpOutboxAttachmentHashMismatch}: Certificate attachment integrity check failed (SHA-256 mismatch).";
                        _logger?.LogError(
                            "Outbox message {MessageId} ({MessageGuid}) failed attachment SHA-256 verification and will not be sent.",
                            claimed.Id, claimed.MessageGuid);
                        return new DeliveryResult(Succeeded: false, ErrorMessage: reason, IsPermanentFailure: true);
                    }
                }

                if (transport is not IDeferredAgentOutboxTransport)
                    attachmentStream = new MemoryStream(bytes, writable: false);
            }

            return await transport.SendAsync(claimed, attachmentStream, timedCts.Token);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (OperationCanceledException)
        {
            _logger?.LogWarning(
                "Outbox dispatch timed out after {TimeoutSeconds}s for message {MessageId} ({MessageGuid}).",
                timeoutSeconds, claimed.Id, claimed.MessageGuid);
            return new DeliveryResult(Succeeded: false, ErrorMessage: claimed.Channel == IntegrationOutboxChannel.Webhook
                ? MessageCodes.WebhookTimeout : $"Outbox dispatch timed out after {timeoutSeconds}s.");
        }
        catch (Exception) when (claimed.Channel == IntegrationOutboxChannel.Webhook)
        {
            return new DeliveryResult(Succeeded: false, ErrorMessage: MessageCodes.WebhookDeliveryFailed);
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
        IntegrationOutboxMessage claimed,
        DeliveryResult result,
        int maxAttempts,
        TimeSpan pickupTimeout,
        CancellationToken ct)
    {
        var completionNow = _clock.UtcNow.UtcDateTime;

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.ChangeTracker.Clear();

            if (!_db.Database.IsRelational())
            {
                var tracked = await _db.IntegrationOutboxMessages.FirstOrDefaultAsync(
                    m => m.Id == claimed.Id
                        && m.Status == IntegrationOutboxStatus.Sending
                        && m.Attempts == claimed.Attempts, ct);
                if (tracked is null)
                {
                    _logger?.LogWarning(
                        "Outbox completion skipped for message {MessageId} (attempt {Attempt}) because its state changed concurrently.",
                        claimed.Id, claimed.Attempts);
                    return (false, (IntegrationOutboxMessage?)null);
                }

                IntegrationOutboxMessage? failedNonRel = null;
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
                    var sanitizedError = TruncateError(result.ErrorMessage);
                    tracked.LastError = sanitizedError;
                    tracked.PickedUpByAgentCode = null;
                    tracked.PickedUpAtUtc = null;

                    if (result.IsPermanentFailure || tracked.Attempts >= maxAttempts)
                    {
                        tracked.Status = IntegrationOutboxStatus.Failed;
                        failedNonRel = tracked;
                    }
                    else
                    {
                        tracked.Status = IntegrationOutboxStatus.Pending;
                        tracked.NextAttemptAtUtc = completionNow + RetryDelayForAttempt(tracked.Attempts);
                    }
                }

                await _db.SaveChangesAsync(ct);
                if (failedNonRel is not null)
                    await RecordDeliveryFailedAuditAsync(failedNonRel, failedNonRel.LastError ?? "Outbox delivery failed.", ct);

                return (true, failedNonRel);
            }

            // Guarded atomic update on PostgreSQL: only succeeds if the row is still in Sending for the exact claimed attempt.
            // Never overwrites a Delivered row or a row re-claimed by another worker.
            int updated;
            IntegrationOutboxMessage? failed = null;
            string? failedReason = null;

            if (result.DeferredToAgentPickup)
            {
                var nextAt = completionNow + pickupTimeout;
                updated = await _db.IntegrationOutboxMessages
                    .Where(m => m.Id == claimed.Id
                        && m.Status == IntegrationOutboxStatus.Sending
                        && m.Attempts == claimed.Attempts)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(m => m.Status, IntegrationOutboxStatus.Sending)
                        .SetProperty(m => m.NextAttemptAtUtc, nextAt)
                        .SetProperty(m => m.LastError, (string?)null), ct);
            }
            else if (result.Succeeded)
            {
                updated = await _db.IntegrationOutboxMessages
                    .Where(m => m.Id == claimed.Id
                        && m.Status == IntegrationOutboxStatus.Sending
                        && m.Attempts == claimed.Attempts)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(m => m.Status, IntegrationOutboxStatus.Delivered)
                        .SetProperty(m => m.DeliveredAtUtc, completionNow)
                        .SetProperty(m => m.LastError, (string?)null), ct);
            }
            else
            {
                var sanitizedError = TruncateError(result.ErrorMessage);
                if (result.IsPermanentFailure || claimed.Attempts >= maxAttempts)
                {
                    updated = await _db.IntegrationOutboxMessages
                        .Where(m => m.Id == claimed.Id
                            && m.Status == IntegrationOutboxStatus.Sending
                            && m.Attempts == claimed.Attempts)
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(m => m.Status, IntegrationOutboxStatus.Failed)
                            .SetProperty(m => m.LastError, sanitizedError)
                            .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                            .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);

                    if (updated > 0)
                    {
                        claimed.Status = IntegrationOutboxStatus.Failed;
                        claimed.LastError = sanitizedError;
                        failed = claimed;
                        failedReason = sanitizedError;
                    }
                }
                else
                {
                    var nextAt = completionNow + RetryDelayForAttempt(claimed.Attempts);
                    updated = await _db.IntegrationOutboxMessages
                        .Where(m => m.Id == claimed.Id
                            && m.Status == IntegrationOutboxStatus.Sending
                            && m.Attempts == claimed.Attempts)
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(m => m.Status, IntegrationOutboxStatus.Pending)
                            .SetProperty(m => m.NextAttemptAtUtc, nextAt)
                            .SetProperty(m => m.LastError, sanitizedError)
                            .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                            .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);
                }
            }

            if (updated == 0)
            {
                _logger?.LogWarning(
                    "Outbox completion skipped for message {MessageId} (attempt {Attempt}) because its state changed concurrently.",
                    claimed.Id, claimed.Attempts);
                return (false, (IntegrationOutboxMessage?)null);
            }

            if (failed is not null)
                await RecordDeliveryFailedAuditAsync(failed, failedReason ?? "Outbox delivery failed.", ct);

            return (true, failed);
        }, ct);
    }

    internal async Task RecordDeliveryFailedAuditAsync(IntegrationOutboxMessage message, string reason, CancellationToken ct)
    {
        var processName = string.IsNullOrWhiteSpace(_db.CurrentSystemProcessName)
            ? SystemProcessName
            : _db.CurrentSystemProcessName;

        await _audit.RecordSystemEventAsync(
            systemProcessName: processName,
            actionCode: "ERP_OUTBOX_DELIVERY_FAILED",
            actionCategory: AuditActionCategory.ImportExport,
            recordType: nameof(IntegrationOutboxMessage),
            reason: TruncateError(reason),
            entityId: message.Id.ToString(CultureInfo.InvariantCulture),
            sourceContext: $"{message.Channel}:{message.Type} ({message.MessageGuid:D})",
            changes:
            [
                new AuditFieldChange("Status", IntegrationOutboxStatus.Sending.ToString(), IntegrationOutboxStatus.Failed.ToString()),
                new AuditFieldChange("Attempts", message.Attempts.ToString(CultureInfo.InvariantCulture), message.Attempts.ToString(CultureInfo.InvariantCulture))
            ],
            cancellationToken: ct);
    }

    internal async Task NotifyDeliveryFailedSafeAsync(IntegrationOutboxMessage message, CancellationToken ct)
    {
        if (_notifications is null)
            return;

        try
        {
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
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger?.LogError(
                ex,
                "Post-commit failure notification failed for outbox message {MessageId} ({MessageGuid}).",
                message.Id, message.MessageGuid);

            try
            {
                _db.ChangeTracker.Clear();
                var processName = string.IsNullOrWhiteSpace(_db.CurrentSystemProcessName)
                    ? SystemProcessName
                    : _db.CurrentSystemProcessName;

                await _audit.RecordSystemEventAsync(
                    systemProcessName: processName,
                    actionCode: "ERP_POST_COMMIT_NOTIFICATION_FAILED",
                    actionCategory: AuditActionCategory.ImportExport,
                    recordType: nameof(IntegrationOutboxMessage),
                    reason: TruncateError($"{MessageCodes.ErpPostCommitNotificationFailed}: {ex.Message}"),
                    entityId: message.Id.ToString(CultureInfo.InvariantCulture),
                    sourceContext: $"{message.Channel}:{message.Type} ({message.MessageGuid:D}) -> ErpOutboxDeliveryFailed",
                    cancellationToken: ct);
            }
            catch (Exception auditEx) when (auditEx is not OperationCanceledException)
            {
                _logger?.LogError(
                    auditEx,
                    "Failed to record audit event for post-commit notification failure on outbox message {MessageId}.",
                    message.Id);
            }
        }
    }

    internal static string ComputeSha256Hex(byte[] bytes) =>
        Convert.ToHexStringLower(SHA256.HashData(bytes));

    private static string TruncateError(string? rawError)
    {
        var text = string.IsNullOrWhiteSpace(rawError) ? "Outbox delivery failed." : rawError;
        return text.Length > MaxErrorLength ? text[..MaxErrorLength] : text;
    }

    private int GetIntConfig(string key, int defaultValue) =>
        int.TryParse(_configuration[key], NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : defaultValue;
}
