using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

public sealed record UnmappedErpResult(int TestOrderId, string TestCode, string ParameterName);

public sealed class ErpFinalDecisionHook(
    IMicroLimsDbContext db, SampleSummaryService summary, INotificationPublisher notifications, TimeProvider clock,
    ILogger<ErpFinalDecisionHook>? logger = null)
    : IFinalDecisionHook
{
    private static readonly JsonSerializerOptions PayloadOptions = new(JsonSerializerDefaults.Web);
    private readonly ILogger<ErpFinalDecisionHook> _logger = logger ?? NullLogger<ErpFinalDecisionHook>.Instance;

    public async Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct)
    {
        if (sample.ExpectedSampleId is null)
            return;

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
        var decision = sample.Status.ToString();
        var code = await db.ErpDecisionMappings.AsNoTracking()
            .Where(m => m.Decision == decision && m.IsActive)
            .Select(m => m.SapCode).SingleOrDefaultAsync(ct);
        var signoffStatus = sample.Status == SampleStatus.Approved ? SectionSignoffStatus.Approved : SectionSignoffStatus.Rejected;
        var meaning = sample.Status == SampleStatus.Approved ? SignatureMeaning.Approved : SignatureMeaning.Rejected;
        var signoff = await db.SampleSectionSignoffs.AsNoTracking()
            .Where(s => s.SampleId == sample.Id && s.Status == signoffStatus && s.ApprovedAt != null)
            .OrderByDescending(s => s.ApprovedAt).ThenByDescending(s => s.Id)
            .Select(s => new
            {
                s.ApprovedAt,
                s.ApprovedByUserId,
                Signature = s.ApprovalSignature != null && s.ApprovalSignature.MeaningOfSignature == meaning
                    ? s.ApprovalSignature : null
            }).FirstOrDefaultAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var userId = signoff?.ApprovedByUserId ?? sample.ApprovedByUserId;
        var decidedBy = signoff?.Signature?.UserFullNameSnapshot ?? await db.Users.AsNoTracking()
            .Where(u => u.Id == userId).Select(u => u.FullName).SingleOrDefaultAsync(ct);
        var decidedAtUtc = signoff?.Signature?.SignedAt ?? signoff?.ApprovedAt ?? sample.ApprovedAt ?? now;

        var decisionReason = code is null ? $"No active ERP usage decision mapping for {decision}." : null;
        var certificateReason = certificate is null ? "The signed certificate could not be archived." : null;
        var results = await ReadResultsAsync(sample.Id, ct);
        var mappedResults = results.Where(r => r.Characteristic != null).ToList();
        var duplicateCharacteristics = mappedResults
            .GroupBy(r => r.Characteristic!, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1)
            .Select(g => g.First().Characteristic!)
            .OrderBy(c => c, StringComparer.OrdinalIgnoreCase)
            .ToList();

        string? resultsReason = null;
        if (mappedResults.Count == 0)
        {
            resultsReason = $"{MessageCodes.ErpResultsNoMappedResults}: No mapped effective results remain to send to ERP.";
        }
        else if (duplicateCharacteristics.Count > 0)
        {
            var names = string.Join(", ", duplicateCharacteristics);
            resultsReason = $"{MessageCodes.ErpResultsDuplicateCharacteristic}: Multiple effective results map to the same SAP characteristic ({names}).";
        }

        var usageDecision = NewMessage("UsageDecision", new
        {
            InspectionLotNumber = lot,
            DecisionCode = code,
            DecidedBy = decidedBy,
            DecidedAtUtc = decidedAtUtc,
            SampleNumber = sample.ReferenceNumber
        }, decisionReason);
        var resultMessage = NewMessage("Results", new
        {
            InspectionLotNumber = lot,
            Results = resultsReason is null
                ? mappedResults.Select(r => new
                {
                    r.Characteristic, r.Value, r.Unit, r.SpecLimit, Conformance = r.ComparisonStatus.ToString()
                })
                : []
        }, resultsReason);
        var certificateMessage = NewMessage("Certificate", new
        {
            InspectionLotNumber = lot,
            FileName = certificate?.FileName,
            Sha256 = certificate?.ContentSha256
        }, certificateReason);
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

        IntegrationOutboxMessage NewMessage(string type, object payload, string? heldReason = null) => new()
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = lot,
            InspectionLotNumber = lot,
            SampleId = sample.Id,
            Type = type,
            PayloadJson = JsonSerializer.Serialize(payload, PayloadOptions),
            MessageGuid = Guid.NewGuid(),
            Status = heldReason is null ? IntegrationOutboxStatus.Pending : IntegrationOutboxStatus.Held,
            HeldReason = heldReason,
            CreatedAtUtc = now,
            NextAttemptAtUtc = now
        };
    }

    public async Task<IReadOnlyList<UnmappedErpResult>> GetUnmappedResultsAsync(int sampleId, CancellationToken ct = default)
    {
        if (!await db.Samples.AsNoTracking().AnyAsync(s => s.Id == sampleId && s.ExpectedSampleId != null, ct))
            return [];

        return (await ReadResultsAsync(sampleId, ct)).Where(r => r.Characteristic is null)
            .Select(r => new UnmappedErpResult(r.TestOrderId, r.TestCode, r.ParameterName)).ToList();
    }

    private async Task<List<ReportableResult>> ReadResultsAsync(int sampleId, CancellationToken ct)
    {
        var sample = await summary.GetSummaryAsync(sampleId, ct: ct);
        if (sample is null)
            return [];

        var orders = sample.TestOrders.Where(o => !o.IsSuperseded && !o.IsOosInvalidated && o.Analysis != null).ToList();
        var codes = orders.Select(o => o.TestCode).Distinct().ToArray();
        var mappings = await db.ErpCharacteristicMappings.AsNoTracking()
            .Where(m => m.IsActive && codes.Contains(m.TestCode)).ToListAsync(ct);
        var byParameter = mappings.ToDictionary(m => (m.TestCode, m.ParameterName), m => m.Characteristic);
        return orders.SelectMany(o => (o.Analysis?.ParameterResults ?? []).Select(r =>
            new ReportableResult(o.TestOrderId, o.TestCode, r.ParameterName,
                byParameter.GetValueOrDefault((o.TestCode, r.ParameterName)) ?? byParameter.GetValueOrDefault((o.TestCode, null)),
                r.ReportedDisplay, r.Unit, r.SpecLimit, r.ComparisonStatus))).ToList();
    }

    private sealed record ReportableResult(int TestOrderId, string TestCode, string ParameterName,
        string? Characteristic, string Value, string? Unit, string? SpecLimit, ResultStatus ComparisonStatus);
}
