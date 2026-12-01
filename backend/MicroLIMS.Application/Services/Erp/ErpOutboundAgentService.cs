using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

/// <summary>
/// Serves queued ERP outbound messages to the on-site edge agent when <c>Erp:Outbound:Transport</c> is <c>File</c>,
/// and confirms delivery once the agent writes the file to the site's outbound folder.
/// </summary>
public sealed class ErpOutboundAgentService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IntegrationOutboxDispatcher _dispatcher;
    private readonly IFileStorageService _storage;
    private readonly IConfiguration _configuration;
    private readonly ILabClock _clock;

    public ErpOutboundAgentService(
        IMicroLimsDbContext db,
        IntegrationOutboxDispatcher dispatcher,
        IFileStorageService storage,
        IConfiguration configuration,
        ILabClock? clock = null)
    {
        _db = db ?? throw new ArgumentNullException(nameof(db));
        _dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
        _storage = storage ?? throw new ArgumentNullException(nameof(storage));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _clock = clock ?? LabClock.Default;
    }

    public async Task<ErpOutboundAgentMessageDto?> GetNextAsync(CancellationToken ct = default)
    {
        var waiting = await FindNextAwaitingAgentAsync(ct);

        if (waiting is null && IsFileTransportActive())
        {
            await _dispatcher.DispatchOnceAsync(ct);
            waiting = await FindNextAwaitingAgentAsync(ct);
        }

        if (waiting is null)
            return null;

        string? attachmentBase64 = null;
        string? attachmentFileName = null;
        if (!string.IsNullOrWhiteSpace(waiting.AttachmentStorageKey))
        {
            var bytes = await _storage.ReadAsync(waiting.AttachmentStorageKey);
            attachmentBase64 = Convert.ToBase64String(bytes);
            var fileName = Path.GetFileName(waiting.AttachmentStorageKey);
            attachmentFileName = string.IsNullOrWhiteSpace(fileName)
                ? $"{waiting.MessageGuid:D}.pdf"
                : fileName;
        }

        return new ErpOutboundAgentMessageDto(
            waiting.Id,
            waiting.MessageGuid,
            waiting.Type,
            waiting.InspectionLotNumber,
            waiting.SampleId,
            waiting.PayloadJson,
            waiting.CreatedAtUtc,
            attachmentFileName,
            waiting.AttachmentSha256,
            attachmentBase64);
    }

    public async Task<ErpOutboundConfirmDto> ConfirmWrittenAsync(
        Guid messageGuid,
        string? agentCode,
        CancellationToken ct = default)
    {
        var now = _clock.UtcNow.UtcDateTime;

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            if (_db.CurrentUserId is null && string.IsNullOrEmpty(_db.CurrentAgentCode) && !string.IsNullOrWhiteSpace(agentCode))
                _db.CurrentAgentCode = agentCode;

            var tracked = await _db.IntegrationOutboxMessages
                .FirstOrDefaultAsync(m => m.MessageGuid == messageGuid, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {messageGuid:D} was not found.",
                    new Dictionary<string, string> { ["messageId"] = messageGuid.ToString("D", CultureInfo.InvariantCulture) });

            if (tracked.Status == IntegrationOutboxStatus.Delivered)
            {
                return new ErpOutboundConfirmDto(
                    tracked.MessageGuid,
                    tracked.Status,
                    tracked.DeliveredAtUtc ?? now);
            }

            if (tracked.Status != IntegrationOutboxStatus.Sending)
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxNotAwaitingAgent,
                    "Only outbox messages awaiting agent pickup can be confirmed as written.");
            }

            tracked.Status = IntegrationOutboxStatus.Delivered;
            tracked.DeliveredAtUtc = now;
            tracked.LastError = null;

            await _db.SaveChangesAsync(ct);

            return new ErpOutboundConfirmDto(
                tracked.MessageGuid,
                tracked.Status,
                now);
        }, ct);
    }

    private bool IsFileTransportActive()
    {
        var mode = _configuration["Erp:Outbound:Transport"]?.Trim();
        return string.Equals(mode, "File", StringComparison.OrdinalIgnoreCase)
            || string.Equals(mode, "AgentFile", StringComparison.OrdinalIgnoreCase);
    }

    private async Task<Domain.Entities.Erp.IntegrationOutboxMessage?> FindNextAwaitingAgentAsync(CancellationToken ct) =>
        await _db.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.Status == IntegrationOutboxStatus.Sending
                && !_db.IntegrationOutboxMessages.Any(prior =>
                    prior.OrderingKey == m.OrderingKey
                    && prior.Id < m.Id
                    && prior.Status != IntegrationOutboxStatus.Delivered))
            .OrderBy(m => m.Id)
            .FirstOrDefaultAsync(ct);
}
