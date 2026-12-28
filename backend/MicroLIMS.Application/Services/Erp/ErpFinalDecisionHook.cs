using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

public sealed record UnmappedErpResult(int TestOrderId, string TestCode, string ParameterName);

public sealed class ErpFinalDecisionHook(
    IMicroLimsDbContext db,
    SampleSummaryService summary,
    INotificationPublisher notifications,
    TimeProvider clock,
    ILogger<ErpFinalDecisionHook>? logger = null,
    ErpDecisionPayloadBuilder? payloadBuilder = null)
    : IFinalDecisionHook
{
    private readonly ILogger<ErpFinalDecisionHook> _logger = logger ?? NullLogger<ErpFinalDecisionHook>.Instance;
    private readonly ErpDecisionPayloadBuilder _payloadBuilder = payloadBuilder ?? new ErpDecisionPayloadBuilder(db, summary, clock);

    public async Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct)
    {
        if (sample.ExpectedSampleId is null)
            return;

        // Every ERP message of a sample is created under its decision lock, which a signature request holds
        // while it stops the sample's messages: none can appear between that stop and the request's commit.
        await OosGate.LockSampleDecisionAsync(db, sample.Id, ct);

        var alreadyQueued = await db.IntegrationOutboxMessages.AsNoTracking()
            .AnyAsync(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.SampleId == sample.Id
                && m.Type == "UsageDecision", ct);
        if (alreadyQueued)
        {
            _logger.LogWarning(
                "Skipping ERP decision outbox enqueue for sample {SampleId} (lot {InspectionLotNumber}): a UsageDecision outbox message already exists.",
                sample.Id, sample.InspectionLotNumber);
            return;
        }

        var lot = sample.InspectionLotNumber
            ?? throw new BusinessRuleException(MessageCodes.ErpLinkedSampleLotNumberRequired,
                "An ERP-linked sample requires an inspection lot number.");

        var now = clock.GetUtcNow().UtcDateTime;
        var decisionResult = await _payloadBuilder.BuildUsageDecisionAsync(sample, lot, ct);
        var resultsResult = await _payloadBuilder.BuildResultsAsync(sample.Id, lot, ct);
        var certificateReason = certificate is null ? "The signed certificate could not be archived." : null;
        var certificatePayloadJson = JsonSerializer.Serialize(new
        {
            InspectionLotNumber = lot,
            FileName = certificate?.FileName,
            Sha256 = certificate?.ContentSha256
        }, ErpDecisionPayloadBuilder.PayloadOptions);

        var usageDecision = NewMessage("UsageDecision", decisionResult.PayloadJson, decisionResult.HoldReason);
        var resultMessage = NewMessage("Results", resultsResult.PayloadJson, resultsResult.HoldReason);
        var certificateMessage = NewMessage("Certificate", certificatePayloadJson, certificateReason);
        certificateMessage.AttachmentStorageKey = certificate?.StoragePath;
        certificateMessage.AttachmentSha256 = certificate?.ContentSha256;

        db.IntegrationOutboxMessages.AddRange(usageDecision, resultMessage, certificateMessage);

        var heldMessages = new[] { usageDecision, resultMessage, certificateMessage }
            .Where(m => m.HeldReason != null)
            .ToList();
        if (heldMessages.Count > 0)
        {
            var recipients = await db.Users.AsNoTracking()
                .Where(u => u.IsActive && u.Role != null && u.Role.IsActive
                    && (u.Role.Type == RoleType.Qa || u.Role.Type == RoleType.SystemAdministrator))
                .Select(u => u.Id).ToListAsync(ct);
            if (recipients.Count == 0)
            {
                _logger.LogWarning(
                    "ERP decision outbox message(s) held for sample {SampleId} (lot {InspectionLotNumber}), but no active QA or SystemAdministrator recipient exists.",
                    sample.Id, lot);
            }
            else
            {
                foreach (var message in heldMessages)
                {
                    await notifications.PublishAsync(new NotificationRequest(
                        Type: "ErpDecisionMessageHeld", UserIds: recipients,
                        Message: $"ERP inspection lot {lot}: {message.HeldReason}",
                        TargetType: nameof(Sample), TargetId: sample.Id, SectionId: null,
                        DedupeKey: $"ErpDecisionMessageHeld:{message.MessageGuid}", SampleId: sample.Id), ct);
                }
            }
        }

        IntegrationOutboxMessage NewMessage(string type, string payloadJson, string? heldReason = null) => new()
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = lot,
            InspectionLotNumber = lot,
            SampleId = sample.Id,
            Type = type,
            PayloadJson = payloadJson,
            MessageGuid = Guid.NewGuid(),
            Status = heldReason is null ? IntegrationOutboxStatus.Pending : IntegrationOutboxStatus.Held,
            HeldReason = heldReason,
            CreatedAtUtc = now,
            NextAttemptAtUtc = now
        };
    }

    public Task<IReadOnlyList<UnmappedErpResult>> GetUnmappedResultsAsync(int sampleId, CancellationToken ct = default) =>
        _payloadBuilder.GetUnmappedResultsAsync(sampleId, ct);
}
