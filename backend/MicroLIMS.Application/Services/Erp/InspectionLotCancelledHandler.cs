using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Erp;

public sealed class InspectionLotCancelledHandler
{
    public const int MaxLotNumberLength = 100;
    public const int MaxReasonLength = 500;

    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;

    public InspectionLotCancelledHandler(IMicroLimsDbContext db, ILabClock clock)
    {
        _db = db;
        _clock = clock;
    }

    public async Task<ErpInboundOutcome> HandleAsync(JsonElement payloadElement, CancellationToken ct)
    {
        if (!ErpInboundPayloadHelper.TryDeserialize<InspectionLotCancelledPayload>(payloadElement, out var payload, out var parseError) || payload is null)
            return ErpInboundPayloadHelper.Refused(parseError!);

        var errors = new List<string>();
        var lotNumber = ErpInboundPayloadHelper.ValidateRequiredText(payload.InspectionLotNumber, MaxLotNumberLength, "InspectionLotNumber", errors);
        var reason = ErpInboundPayloadHelper.ValidateOptionalText(payload.Reason, MaxReasonLength, "Reason", errors);
        if (errors.Count > 0)
            return ErpInboundPayloadHelper.RefusedList(errors);

        var expected = await _db.ExpectedSamples
            .FirstOrDefaultAsync(e => e.InspectionLotNumber == lotNumber, ct);
        if (expected is null)
            return ErpInboundPayloadHelper.Refused($"Inspection lot '{lotNumber}' was not found.");

        if (expected.Status == ExpectedSampleStatus.Cancelled)
        {
            return new ErpInboundOutcome(
                true,
                new[] { $"Inspection lot '{lotNumber}' is already cancelled." },
                nameof(ExpectedSample),
                expected.Id,
                Array.Empty<PostCommitErpNotification>());
        }

        if (expected.Status == ExpectedSampleStatus.Received)
        {
            // Never alter an already received sample or expected-sample link; alert Section Heads after commit.
            var sectionIds = ErpInboundPayloadHelper.ParseSectionIds(expected.SectionIdsJson);
            var targetType = expected.SampleId.HasValue ? "Sample" : nameof(ExpectedSample);
            var targetId = expected.SampleId ?? expected.Id;
            var notifications = sectionIds
                .Select(sectionId => new PostCommitErpNotification(
                    "ErpLotCancelledAfterReceipt",
                    sectionId,
                    targetType,
                    targetId,
                    expected.SampleId,
                    $"erp-lot-cancelled:{expected.Id}:sec:{sectionId}",
                    $"ERP inspection lot '{expected.InspectionLotNumber}' was cancelled after sample receipt" +
                    (string.IsNullOrEmpty(reason) ? "." : $" ({reason}).") +
                    " The received sample was left unchanged."))
                .ToList();

            return new ErpInboundOutcome(
                true,
                new[] { "Cancelled after sample receipt; sample unchanged and Section Head alerted" },
                nameof(ExpectedSample),
                expected.Id,
                notifications);
        }

        expected.Status = ExpectedSampleStatus.Cancelled;
        expected.CancelledAtUtc = _clock.UtcNow.UtcDateTime;
        expected.CancelReason = reason;
        await _db.SaveChangesAsync(ct);

        return new ErpInboundOutcome(
            true,
            Array.Empty<string>(),
            nameof(ExpectedSample),
            expected.Id,
            Array.Empty<PostCommitErpNotification>());
    }
}
