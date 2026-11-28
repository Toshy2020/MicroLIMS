using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments;

internal sealed record StoredResultProvenance(
    ValueProvenanceDto Provenance,
    int? IngestVersionId,
    string? ReportSha256,
    IReadOnlySet<int>? ReplicateNos);

internal static class InstrumentResultProvenanceHelper
{
    public const string ActionCode = "INSTRUMENT_RESULT_PROVENANCE";

    public static void AddAuditRecord(
        IMicroLimsDbContext db,
        string entityName,
        int runSampleId,
        int? sampleId,
        int testOrderId,
        int userId,
        DateTime timestampUtc,
        ValueSource source,
        int? equipmentId,
        InstrumentRoute? route,
        int? ingestVersionId,
        string? reportSha256,
        IReadOnlyCollection<int>? replicateNos,
        string reason)
    {
        var payload = JsonSerializer.Serialize(new
        {
            source,
            equipmentId,
            route,
            ingestVersionId,
            reportSha256,
            replicateNos = replicateNos is { Count: > 0 } ? replicateNos : null
        });

        var log = new AuditLog
        {
            EntityName = entityName,
            EntityId = runSampleId.ToString(CultureInfo.InvariantCulture),
            Action = source == ValueSource.InstrumentOcr ? "ICP_OCR_AUTOFILL" : "INSTRUMENT_ADOPTED",
            ActionCode = ActionCode,
            ActionCategory = AuditActionCategory.ImportExport,
            UserId = userId,
            Timestamp = timestampUtc,
            SampleId = sampleId,
            TestOrderId = testOrderId,
            Reason = reason,
            NewValue = payload
        };

        log.Changes.Add(new AuditEventChange
        {
            FieldName = "ResultSource",
            PreviousValue = null,
            NewValue = source.ToString()
        });
        if (ingestVersionId.HasValue)
        {
            log.Changes.Add(new AuditEventChange
            {
                FieldName = "IngestVersionId",
                PreviousValue = null,
                NewValue = ingestVersionId.Value.ToString(CultureInfo.InvariantCulture)
            });
        }
        if (!string.IsNullOrWhiteSpace(reportSha256))
        {
            log.Changes.Add(new AuditEventChange
            {
                FieldName = "ReportSha256",
                PreviousValue = null,
                NewValue = reportSha256
            });
        }

        db.AuditLogs.Add(log);
    }

    public static async Task<StoredResultProvenance?> ReadLatestAsync(
        IMicroLimsDbContext db,
        string entityName,
        int runSampleId,
        CancellationToken ct = default)
    {
        var entityId = runSampleId.ToString(CultureInfo.InvariantCulture);
        var entry = await db.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == entityName
                        && a.EntityId == entityId
                        && a.ActionCode == ActionCode)
            .OrderByDescending(a => a.Id)
            .Select(a => a.NewValue)
            .FirstOrDefaultAsync(ct);

        if (string.IsNullOrWhiteSpace(entry))
            return null;

        try
        {
            using var doc = JsonDocument.Parse(entry);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return null;

            if (!root.TryGetProperty("source", out var srcProp) || !srcProp.TryGetInt32(out var srcInt) ||
                !Enum.IsDefined(typeof(ValueSource), srcInt))
                return null;

            var source = (ValueSource)srcInt;
            if (source == ValueSource.Manual)
                return null;

            int? equipmentId = root.TryGetProperty("equipmentId", out var eqProp) &&
                               eqProp.ValueKind == JsonValueKind.Number &&
                               eqProp.TryGetInt32(out var eqId)
                ? eqId
                : null;
            InstrumentRoute? route = root.TryGetProperty("route", out var rProp) &&
                                     rProp.ValueKind == JsonValueKind.Number &&
                                     rProp.TryGetInt32(out var rInt) &&
                                     Enum.IsDefined(typeof(InstrumentRoute), rInt)
                ? (InstrumentRoute)rInt
                : null;
            int? ingestVersionId = root.TryGetProperty("ingestVersionId", out var ivProp) &&
                                   ivProp.ValueKind == JsonValueKind.Number &&
                                   ivProp.TryGetInt32(out var ivId)
                ? ivId
                : null;
            string? reportSha256 = root.TryGetProperty("reportSha256", out var shaProp) && shaProp.ValueKind == JsonValueKind.String
                ? shaProp.GetString()
                : null;

            HashSet<int>? replicateNos = null;
            if (root.TryGetProperty("replicateNos", out var repsProp) && repsProp.ValueKind == JsonValueKind.Array)
            {
                replicateNos = new HashSet<int>();
                foreach (var item in repsProp.EnumerateArray())
                {
                    if (item.TryGetInt32(out var repNo))
                        replicateNos.Add(repNo);
                }
            }

            return new StoredResultProvenance(
                new ValueProvenanceDto(source, null, equipmentId, route, null),
                ingestVersionId,
                reportSha256,
                replicateNos);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
