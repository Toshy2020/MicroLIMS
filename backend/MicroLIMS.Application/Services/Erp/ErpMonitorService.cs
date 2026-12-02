using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.Erp;

public sealed record ErpMonitorFilter(
    string? Type, string? InspectionLotNumber, int? SampleId, DateTimeOffset? From, DateTimeOffset? To,
    int Page = 1, int PageSize = 25);

public sealed record ErpMonitorRow(
    long Id, string Type, string Status, string? InspectionLotNumber, int? SampleId, DateTime TimestampUtc,
    string? Detail, string? ExternalMessageId, int? Attempts);

public sealed record ErpMonitorPayload(string PayloadJson);

public sealed class ErpMonitorService(IMicroLimsDbContext db, IUserSectionScopeService scope)
{
    public async Task<IQueryable<int>> ReadableSampleIdsAsync(int userId, CancellationToken ct = default) =>
        ReadableSampleIds(await scope.GetReadableSectionIdsAsync(userId, ct));

    private IQueryable<int> ReadableSampleIds(IReadOnlyList<int>? sections)
    {
        var samples = db.Samples.AsNoTracking();
        if (sections is null)
            return samples.Select(s => s.Id);

        var ids = sections.ToArray();
        var pendingIds = db.Database.SqlQuery<int>($"""
            SELECT s."Id" AS "Value"
            FROM "Samples" s
            WHERE s."AwaitingTestSelection" AND EXISTS (
                SELECT 1 FROM unnest(string_to_array(s."PendingTargetSectionIds", ',')) AS section(value)
                WHERE btrim(section.value) = ANY({ids.Select(id => id.ToString()).ToArray()})
            )
            """);
        return samples.Where(s => (s.LabSectionId.HasValue && ids.Contains(s.LabSectionId.Value))
            || s.TestOrders.Any(o => !o.IsSuperseded && ids.Contains(o.SectionId))
            || pendingIds.Contains(s.Id)).Select(s => s.Id);
    }

    private async Task<IQueryable<IntegrationOutboxMessage>> OutboxAsync(int userId, CancellationToken ct)
    {
        var query = db.IntegrationOutboxMessages.AsNoTracking().Where(m => m.Channel == IntegrationOutboxChannel.Erp);
        var sections = await scope.GetReadableSectionIdsAsync(userId, ct);
        if (sections is null)
            return query;

        var samples = ReadableSampleIds(sections);
        return query.Where(m => m.SampleId.HasValue && samples.Contains(m.SampleId.Value));
    }

    // Incoming lots have no dedicated column. Use the same case-insensitive property name
    // accepted by the inbound handler and resolve a lot even when processing was refused.
    private async Task<IQueryable<InboxLot>> InboxAsync(int userId, CancellationToken ct)
    {
        var sections = await scope.GetReadableSectionIdsAsync(userId, ct);
        var sectionJson = JsonSerializer.Serialize(sections ?? []);
        var lots = db.Database.SqlQuery<InboxLot>($"""
            SELECT m."Id", linked."SampleId", COALESCE(linked."InspectionLotNumber", lot.number) AS "InspectionLotNumber"
            FROM "IntegrationInboxMessages" m
            LEFT JOIN LATERAL (
                SELECT CASE WHEN count(*) FILTER (WHERE lower(p.key) = 'inspectionlotnumber') = 1
                           THEN max(btrim(p.value)) FILTER (WHERE lower(p.key) = 'inspectionlotnumber') END AS number,
                       CASE WHEN count(*) FILTER (WHERE lower(p.key) = 'plant') = 1
                           THEN max(btrim(p.value)) FILTER (WHERE lower(p.key) = 'plant') END AS plant
                FROM jsonb_each_text(CASE WHEN jsonb_typeof(m."PayloadJson") = 'object'
                    THEN m."PayloadJson" ELSE jsonb_build_object() END) p
            ) lot ON m."Type" IN ('InspectionLot', 'InspectionLotCancelled')
            LEFT JOIN "ExpectedSamples" linked ON
                CASE WHEN m."ResultEntity" = 'ExpectedSample' THEN linked."Id" = m."ResultId"
                    ELSE linked."InspectionLotNumber" = lot.number END
            WHERE {sections == null} OR m."Type" = 'MaterialMaster' OR linked."SampleId" IS NOT NULL OR EXISTS (
                SELECT 1 FROM jsonb_array_elements(CAST({sectionJson} AS jsonb)) AS section(value)
                WHERE linked."SectionIdsJson" @> jsonb_build_array(section.value)
            ) OR (linked."Id" IS NULL AND m."Type" = 'InspectionLot' AND lot.number IS NOT NULL AND EXISTS (
                SELECT 1 FROM "ErpPlantMappings" plant
                JOIN "DocumentSections" section ON section."Id" = plant."SectionId"
                WHERE plant."IsActive" AND section."IsActive" AND lower(plant."Plant") = lower(lot.plant)
                    AND plant."SectionId" = ANY({sections?.ToArray() ?? []})
            ))
            """);
        var samples = ReadableSampleIds(sections);
        return sections is null ? lots : lots.Where(l => !l.SampleId.HasValue || samples.Contains(l.SampleId.Value));
    }

    private sealed class InboxLot
    {
        public long Id { get; set; }
        public int? SampleId { get; set; }
        public string? InspectionLotNumber { get; set; }
    }

    public async Task<PagedResult<ErpMonitorRow>> ListInboxAsync(
        int userId, ErpMonitorFilter filter, IntegrationInboxStatus? status, CancellationToken ct = default)
    {
        var lots = await InboxAsync(userId, ct);
        var query = from m in db.IntegrationInboxMessages.AsNoTracking()
                    join lot in lots on m.Id equals lot.Id
                    select new { Message = m, Lot = lot };
        if (status.HasValue) query = query.Where(x => x.Message.Status == status);
        if (!string.IsNullOrWhiteSpace(filter.Type)) query = query.Where(x => x.Message.Type == filter.Type);
        if (!string.IsNullOrWhiteSpace(filter.InspectionLotNumber)) query = query.Where(x => x.Lot.InspectionLotNumber == filter.InspectionLotNumber);
        if (filter.SampleId.HasValue) query = query.Where(x => x.Lot.SampleId == filter.SampleId);
        if (filter.From is { } from) query = query.Where(x => x.Message.ReceivedAtUtc >= from.UtcDateTime);
        if (filter.To is { } to) query = query.Where(x => x.Message.ReceivedAtUtc <= to.UtcDateTime);

        return await ReadPageAsync(query.OrderByDescending(x => x.Message.ReceivedAtUtc).ThenByDescending(x => x.Message.Id)
            .Select(x => new ErpMonitorRow(x.Message.Id, x.Message.Type, x.Message.Status.ToString(),
                x.Lot.InspectionLotNumber, x.Lot.SampleId, x.Message.ReceivedAtUtc, x.Message.Reason, x.Message.ExternalMessageId, null)),
            filter, ct);
    }

    public async Task<PagedResult<ErpMonitorRow>> ListOutboxAsync(
        int userId, ErpMonitorFilter filter, IntegrationOutboxStatus? status, CancellationToken ct = default)
    {
        var query = await OutboxAsync(userId, ct);
        if (status.HasValue) query = query.Where(m => m.Status == status);
        if (!string.IsNullOrWhiteSpace(filter.Type)) query = query.Where(m => m.Type == filter.Type);
        if (!string.IsNullOrWhiteSpace(filter.InspectionLotNumber)) query = query.Where(m => m.InspectionLotNumber == filter.InspectionLotNumber);
        if (filter.SampleId.HasValue) query = query.Where(m => m.SampleId == filter.SampleId);
        if (filter.From is { } from) query = query.Where(m => m.CreatedAtUtc >= from.UtcDateTime);
        if (filter.To is { } to) query = query.Where(m => m.CreatedAtUtc <= to.UtcDateTime);

        return await ReadPageAsync(query.OrderByDescending(m => m.CreatedAtUtc).ThenByDescending(m => m.Id)
            .Select(m => new ErpMonitorRow(m.Id, m.Type, m.Status.ToString(), m.InspectionLotNumber, m.SampleId,
                m.CreatedAtUtc, m.HeldReason ?? m.LastError, null, m.Attempts)), filter, ct);
    }

    private static async Task<PagedResult<ErpMonitorRow>> ReadPageAsync(
        IQueryable<ErpMonitorRow> rows, ErpMonitorFilter filter, CancellationToken ct)
    {
        var (page, size) = Paging.Normalize(filter.Page, filter.PageSize, 25);
        var count = await rows.CountAsync(ct);
        var offset = (int)Math.Min((long)(page - 1) * size, int.MaxValue);
        return new PagedResult<ErpMonitorRow>
        {
            Page = page, PageSize = size, TotalCount = count,
            Items = await rows.Skip(offset).Take(size).ToListAsync(ct)
        };
    }

    private async Task<IQueryable<IntegrationInboxMessage>> ReadableInboxAsync(int userId, CancellationToken ct)
    {
        var lots = await InboxAsync(userId, ct);
        return db.IntegrationInboxMessages.AsNoTracking().Where(m => lots.Any(l => l.Id == m.Id));
    }

    public async Task RequireInboxAccessAsync(long id, int userId, CancellationToken ct = default)
    {
        var query = await ReadableInboxAsync(userId, ct);
        if (!await query.AnyAsync(m => m.Id == id, ct))
            throw new NotFoundException(MessageCodes.ErpInboxMessageNotFound, "Inbox message was not found.",
                new Dictionary<string, string> { ["inboxMessageId"] = id.ToString(CultureInfo.InvariantCulture) });
    }

    public async Task RequireOutboxAccessAsync(long id, int userId, CancellationToken ct = default)
    {
        var query = await OutboxAsync(userId, ct);
        if (!await query.AnyAsync(m => m.Id == id, ct))
            throw new NotFoundException(MessageCodes.ErpOutboxMessageNotFound, "Outbox message was not found.",
                new Dictionary<string, string> { ["messageId"] = id.ToString(CultureInfo.InvariantCulture) });
    }

    public async Task RequireTaskAccessAsync(int id, int userId, CancellationToken ct = default)
    {
        var sampleIds = await ReadableSampleIdsAsync(userId, ct);
        if (!await db.ErpManualCorrectionTasks.AsNoTracking().AnyAsync(t => t.Id == id && sampleIds.Contains(t.SampleId), ct))
            throw new NotFoundException(MessageCodes.ErpManualTaskNotFound, "Manual SAP correction task was not found.",
                new Dictionary<string, string> { ["taskId"] = id.ToString(CultureInfo.InvariantCulture) });
    }

    public async Task<ErpMonitorPayload> GetPayloadAsync(
        bool inbox, long id, int userId, CancellationToken ct = default)
    {
        var payload = inbox
            ? await (await ReadableInboxAsync(userId, ct)).Where(m => m.Id == id)
                .Select(m => new { m.Type, m.PayloadJson }).SingleOrDefaultAsync(ct)
            : await (await OutboxAsync(userId, ct)).Where(m => m.Id == id)
                .Select(m => new { m.Type, m.PayloadJson }).SingleOrDefaultAsync(ct);

        if (payload is null)
        {
            var code = inbox ? MessageCodes.ErpInboxMessageNotFound : MessageCodes.ErpOutboxMessageNotFound;
            throw new NotFoundException(code, "ERP message was not found.", new Dictionary<string, string>
            { [inbox ? "inboxMessageId" : "messageId"] = id.ToString(CultureInfo.InvariantCulture) });
        }

        return new ErpMonitorPayload(ErpMonitorPayloadView.Filter(payload.Type, payload.PayloadJson));
    }
}

