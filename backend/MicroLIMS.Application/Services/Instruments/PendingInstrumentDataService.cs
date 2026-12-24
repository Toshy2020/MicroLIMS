using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Instruments.ExportParsers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Lists parsed pending instrument export files, proposes candidate test orders on an open HPLC/ICP run,
/// and adopts analyst-confirmed rows onto the run with electronic signature, provenance, and audit trail.
/// </summary>
public class PendingInstrumentDataService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IElectronicSignatureService _signatures;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;
    private readonly HplcRunService _hplcRuns;
    private readonly IcpRunService _icpRuns;

    public PendingInstrumentDataService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        IElectronicSignatureService signatures,
        IAuditEventService audit,
        ILabClock clock,
        HplcRunService hplcRuns,
        IcpRunService icpRuns)
    {
        _db = db;
        _scope = scope;
        _signatures = signatures;
        _audit = audit;
        _clock = clock;
        _hplcRuns = hplcRuns;
        _icpRuns = icpRuns;
    }

    public async Task<IReadOnlyList<PendingIngestItemDto>> ListPendingAsync(
        int equipmentId,
        int userId,
        CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Read);

        var candidates = await _db.InstrumentIngestVersions
            .AsNoTracking()
            .Where(v => v.InstrumentIngest!.EquipmentId == equipmentId
                        && v.Status == InstrumentIngestStatus.PendingReview)
            .OrderByDescending(v => v.ReceivedAt)
            .ThenByDescending(v => v.Id)
            .Select(v => new
            {
                v.Id,
                v.InstrumentIngestId,
                v.InstrumentIngest!.EquipmentId,
                EquipmentCode = v.InstrumentIngest.Equipment != null ? v.InstrumentIngest.Equipment.Code : string.Empty,
                v.InstrumentIngest.SequenceName,
                v.InstrumentIngest.InjectionNumber,
                v.ReportFileName,
                v.ReportSha256,
                v.ReceivedAt,
                v.AcquiredAtLocalText,
                v.Status,
                LatestPayload = v.Payloads
                    .OrderByDescending(p => p.Id)
                    .Select(p => new { p.ParserVersion, p.ParsedJson })
                    .FirstOrDefault()
            })
            .ToListAsync(ct);

        var items = new List<PendingIngestItemDto>();
        foreach (var item in candidates)
        {
            if (item.LatestPayload is null)
                continue;

            var rows = ParseRows(item.LatestPayload.ParsedJson);
            if (rows.Count == 0)
                continue;

            items.Add(new PendingIngestItemDto(
                item.Id,
                item.InstrumentIngestId,
                item.EquipmentId,
                item.EquipmentCode,
                item.SequenceName,
                item.InjectionNumber,
                item.ReportFileName,
                item.ReportSha256,
                item.ReceivedAt,
                item.AcquiredAtLocalText,
                item.LatestPayload.ParserVersion,
                rows.Count,
                item.Status));
        }

        return items;
    }

    public async Task<IReadOnlyList<ProposedExportRowDto>> ProposeForHplcRunAsync(
        int ingestVersionId,
        int runId,
        int userId,
        CancellationToken ct = default)
    {
        var run = await LoadHplcRunAsync(runId, ct);
        await _scope.EnsureSectionsAccessAsync(userId, [run.SectionId], ct, SectionAccess.Read);

        if (run.Status != HplcRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.HplcRunClosed, "The run is closed.");

        var (version, rows) = await LoadPendingIngestForRunAsync(
            ingestVersionId, run.EquipmentId, run.Equipment?.Code ?? run.EquipmentId.ToString(CultureInfo.InvariantCulture), ct);

        var candidates = run.Samples
            .Where(s => s.Status == HplcRunSampleStatus.Assigned && s.TestOrderId.HasValue && s.TestOrder?.Sample is not null)
            .OrderBy(s => s.Id)
            .Select(s => new ExportMatchCandidateInput(
                s.TestOrderId!.Value,
                s.Id,
                s.TestOrder!.Sample!.ReferenceNumber,
                s.TestOrder.Sample.BatchNumber,
                s.TestOrderId.Value.ToString(CultureInfo.InvariantCulture),
                s.TestOrder.TestCode))
            .ToList();

        return InjectionMatcher.Match(rows, candidates);
    }

    public async Task<IReadOnlyList<ProposedExportRowDto>> ProposeForIcpRunAsync(
        int ingestVersionId,
        int runId,
        int userId,
        CancellationToken ct = default)
    {
        var run = await LoadIcpRunAsync(runId, ct);
        await _scope.EnsureSectionsAccessAsync(userId, [run.SectionId], ct, SectionAccess.Read);

        if (run.Status != IcpRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.IcpRunClosed, "The run is closed.");

        var (_, rows) = await LoadPendingIngestForRunAsync(
            ingestVersionId, run.EquipmentId, run.Equipment?.Code ?? run.EquipmentId.ToString(CultureInfo.InvariantCulture), ct);

        var candidates = run.Samples
            .Where(s => s.Status == IcpRunSampleStatus.Assigned && s.TestOrder?.Sample is not null)
            .OrderBy(s => s.Id)
            .Select(s => new ExportMatchCandidateInput(
                s.TestOrderId,
                s.Id,
                s.TestOrder!.Sample!.ReferenceNumber,
                s.TestOrder.Sample.BatchNumber,
                s.TestOrderId.ToString(CultureInfo.InvariantCulture),
                s.TestOrder.TestCode))
            .ToList();

        return InjectionMatcher.Match(rows, candidates);
    }

    public async Task<AdoptExportResultDto> AdoptToHplcRunAsync(
        int runId,
        int ingestVersionId,
        AdoptExportRequest request,
        int userId,
        string? ipAddress,
        CancellationToken ct = default)
    {
        var confirmations = ValidateConfirmations(request);
        var run = await LoadHplcRunAsync(runId, ct);
        await _scope.EnsureSectionsAccessAsync(userId, [run.SectionId], ct, SectionAccess.Write);

        if (run.Status != HplcRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.HplcRunClosed, "The run is closed.");

        var (version, rows) = await LoadPendingIngestForRunAsync(
            ingestVersionId, run.EquipmentId, run.Equipment?.Code ?? run.EquipmentId.ToString(CultureInfo.InvariantCulture), ct);

        var rowByIndex = rows.ToDictionary(r => r.RowIndex);
        var snapshot = JsonSerializer.Deserialize<HplcMethodResponse>(run.MethodSnapshotJson, SnapshotJson.Options)
            ?? throw new BusinessRuleException(MessageCodes.HplcMethodSnapshotUnreadable, "The run's method snapshot could not be read.");

        var samplesByOrderId = run.Samples
            .Where(s => s.Status == HplcRunSampleStatus.Assigned && s.TestOrderId.HasValue)
            .ToDictionary(s => s.TestOrderId!.Value);

        var plannedBySample = new Dictionary<int, List<(int ReplicateNo, int AnalyteId, decimal Response)>>();
        foreach (var conf in confirmations)
        {
            if (conf.ReplicateNo < 1)
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptReplicatePositive,
                    $"Replicate number for row {conf.RowIndex} must be at least 1.",
                    new Dictionary<string, string> { ["rowIndex"] = conf.RowIndex.ToString(CultureInfo.InvariantCulture) });

            var row = ResolveConfirmedRow(rowByIndex, conf.RowIndex);
            if (!samplesByOrderId.TryGetValue(conf.TestOrderId, out var runSample))
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptTestOrderNotOnRun,
                    $"Test order {conf.TestOrderId} is not assigned to this run.",
                    new Dictionary<string, string> { ["testOrderId"] = conf.TestOrderId.ToString(CultureInfo.InvariantCulture) });

            var analyte = MatchHplcAnalyte(snapshot, row);
            if (!plannedBySample.TryGetValue(runSample.Id, out var list))
            {
                list = new List<(int, int, decimal)>();
                plannedBySample[runSample.Id] = list;
            }
            list.Add((conf.ReplicateNo, analyte.Id, row.Result!.Value));
        }

        // G88: a voided sample is read only. After the section check and the match with the run's tests (so nobody
        // outside the section learns that a sample is voided), and before the password is asked for.
        await ClosedSampleGuard.EnsureOrdersNotVoidedAsync(_db, confirmations.Select(c => c.TestOrderId), ct);

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var statusReason = $"Adopted to HPLC run {run.Code}";
            await _signatures.SignAsync(
                userId,
                request.Password ?? string.Empty,
                SignatureMeaning.ResultRecorded,
                nameof(InstrumentIngestVersion),
                version.Id,
                statusReason,
                ipAddress,
                ct);

            var nowUtc = _clock.UtcNow.UtcDateTime;
            foreach (var (runSampleId, entries) in plannedBySample)
            {
                await _hplcRuns.AdoptExportResponsesAsync(runSampleId, entries, userId, ct);

                var runSample = run.Samples.First(s => s.Id == runSampleId);
                InstrumentResultProvenanceHelper.AddAuditRecord(
                    _db,
                    nameof(HplcRunSample),
                    runSampleId,
                    runSample.TestOrder?.SampleId,
                    runSample.TestOrderId!.Value,
                    userId,
                    nowUtc,
                    ValueSource.Instrument,
                    run.EquipmentId,
                    InstrumentRoute.Agent,
                    version.Id,
                    version.ReportSha256,
                    entries.Select(e => e.ReplicateNo).Distinct().ToList(),
                    statusReason);
            }

            return await FinalizeAdoptionAsync(version, run.Id, run.Code, run.EquipmentId, "HPLC", confirmations.Count, userId, nowUtc, statusReason, ct);
        }, ct);
    }

    public async Task<AdoptExportResultDto> AdoptToIcpRunAsync(
        int runId,
        int ingestVersionId,
        AdoptExportRequest request,
        int userId,
        string? ipAddress,
        CancellationToken ct = default)
    {
        var confirmations = ValidateConfirmations(request);
        var run = await LoadIcpRunAsync(runId, ct);
        await _scope.EnsureSectionsAccessAsync(userId, [run.SectionId], ct, SectionAccess.Write);

        if (run.Status != IcpRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.IcpRunClosed, "The run is closed.");

        var (version, rows) = await LoadPendingIngestForRunAsync(
            ingestVersionId, run.EquipmentId, run.Equipment?.Code ?? run.EquipmentId.ToString(CultureInfo.InvariantCulture), ct);

        var rowByIndex = rows.ToDictionary(r => r.RowIndex);
        var samplesByOrderId = run.Samples
            .Where(s => s.Status == IcpRunSampleStatus.Assigned)
            .ToDictionary(s => s.TestOrderId);

        var testCodes = samplesByOrderId.Values
            .Where(s => s.TestOrder is not null)
            .Select(s => s.TestOrder!.TestCode)
            .Distinct()
            .ToList();

        var definitions = await _db.TestDefinitions
            .AsNoTracking()
            .Include(t => t.IcpElements)
            .Where(t => testCodes.Contains(t.Code))
            .ToDictionaryAsync(t => t.Code, ct);

        var plannedBySample = new Dictionary<int, List<(int ElementId, decimal ResultPpm)>>();
        foreach (var conf in confirmations)
        {
            if (conf.ReplicateNo < 1)
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptReplicatePositive,
                    $"Replicate number for row {conf.RowIndex} must be at least 1.",
                    new Dictionary<string, string> { ["rowIndex"] = conf.RowIndex.ToString(CultureInfo.InvariantCulture) });

            var row = ResolveConfirmedRow(rowByIndex, conf.RowIndex);
            if (!samplesByOrderId.TryGetValue(conf.TestOrderId, out var runSample) || runSample.TestOrder is null)
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptTestOrderNotOnRun,
                    $"Test order {conf.TestOrderId} is not assigned to this run.",
                    new Dictionary<string, string> { ["testOrderId"] = conf.TestOrderId.ToString(CultureInfo.InvariantCulture) });

            var def = definitions[runSample.TestOrder.TestCode];
            var element = MatchIcpElement(def, row);
            if (!plannedBySample.TryGetValue(runSample.Id, out var list))
            {
                list = new List<(int, decimal)>();
                plannedBySample[runSample.Id] = list;
            }
            list.Add((element.Id, row.Result!.Value));
        }

        // G88: a voided sample is read only. After the section check and the match with the run's tests (so nobody
        // outside the section learns that a sample is voided), and before the password is asked for.
        await ClosedSampleGuard.EnsureOrdersNotVoidedAsync(_db, confirmations.Select(c => c.TestOrderId), ct);

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var statusReason = $"Adopted to ICP run {run.Code}";
            await _signatures.SignAsync(
                userId,
                request.Password ?? string.Empty,
                SignatureMeaning.ResultRecorded,
                nameof(InstrumentIngestVersion),
                version.Id,
                statusReason,
                ipAddress,
                ct);

            var nowUtc = _clock.UtcNow.UtcDateTime;
            foreach (var (runSampleId, entries) in plannedBySample)
            {
                await _icpRuns.AdoptExportConcentrationsAsync(runSampleId, entries, userId, ct);

                var runSample = run.Samples.First(s => s.Id == runSampleId);
                InstrumentResultProvenanceHelper.AddAuditRecord(
                    _db,
                    nameof(IcpRunSample),
                    runSampleId,
                    runSample.TestOrder?.SampleId,
                    runSample.TestOrderId,
                    userId,
                    nowUtc,
                    ValueSource.Instrument,
                    run.EquipmentId,
                    InstrumentRoute.Agent,
                    version.Id,
                    version.ReportSha256,
                    null,
                    statusReason);
            }

            return await FinalizeAdoptionAsync(version, run.Id, run.Code, run.EquipmentId, "ICP", confirmations.Count, userId, nowUtc, statusReason, ct);
        }, ct);
    }

    private async Task<AdoptExportResultDto> FinalizeAdoptionAsync(
        InstrumentIngestVersion version,
        int runId,
        string runCode,
        int equipmentId,
        string targetType,
        int adoptedCount,
        int userId,
        DateTime nowUtc,
        string statusReason,
        CancellationToken ct)
    {
        var previousStatus = version.Status;
        version.Status = InstrumentIngestStatus.Adopted;
        version.ResolvedByUserId = userId;
        version.ResolvedAt = nowUtc;
        version.StatusReason = statusReason;

        await _db.SaveChangesAsync(ct);

        await _audit.RecordUserEventAsync(
            "INSTRUMENT_DATA_ADOPTED",
            AuditActionCategory.ImportExport,
            nameof(InstrumentIngestVersion),
            reason: statusReason,
            sourceContext: $"{runCode} / {version.ReportFileName}",
            changes:
            [
                new AuditFieldChange("Status", previousStatus.ToString(), InstrumentIngestStatus.Adopted.ToString()),
                new AuditFieldChange("TargetType", null, targetType),
                new AuditFieldChange("RunId", null, runId.ToString(CultureInfo.InvariantCulture)),
                new AuditFieldChange("RunCode", null, runCode),
                new AuditFieldChange("EquipmentId", null, equipmentId.ToString(CultureInfo.InvariantCulture)),
                new AuditFieldChange("ReportSha256", null, version.ReportSha256),
                new AuditFieldChange("AdoptedRowCount", null, adoptedCount.ToString(CultureInfo.InvariantCulture))
            ],
            entityId: version.Id.ToString(CultureInfo.InvariantCulture),
            cancellationToken: ct);

        return new AdoptExportResultDto(version.Id, adoptedCount, version.Status, statusReason);
    }

    private async Task<HplcRun> LoadHplcRunAsync(int runId, CancellationToken ct) =>
        await _db.HplcRuns
            .Include(r => r.Equipment)
            .Include(r => r.Samples).ThenInclude(s => s.TestOrder).ThenInclude(o => o!.Sample)
            .FirstOrDefaultAsync(r => r.Id == runId, ct)
        ?? throw new NotFoundException(
            MessageCodes.HplcRunNotFound,
            $"HPLC run {runId} not found.",
            new Dictionary<string, string> { ["runId"] = runId.ToString(CultureInfo.InvariantCulture) });

    private async Task<IcpRun> LoadIcpRunAsync(int runId, CancellationToken ct) =>
        await _db.IcpRuns
            .Include(r => r.Equipment)
            .Include(r => r.Samples).ThenInclude(s => s.TestOrder).ThenInclude(o => o!.Sample)
            .FirstOrDefaultAsync(r => r.Id == runId, ct)
        ?? throw new NotFoundException(
            MessageCodes.IcpRunNotFound,
            $"ICP run {runId} not found.",
            new Dictionary<string, string> { ["runId"] = runId.ToString(CultureInfo.InvariantCulture) });

    private async Task<(InstrumentIngestVersion Version, IReadOnlyList<ExportParseRow> Rows)> LoadPendingIngestForRunAsync(
        int ingestVersionId,
        int runEquipmentId,
        string runEquipmentCode,
        CancellationToken ct)
    {
        var version = await _db.InstrumentIngestVersions
            .Include(v => v.InstrumentIngest).ThenInclude(i => i!.Equipment)
            .Include(v => v.Payloads)
            .FirstOrDefaultAsync(v => v.Id == ingestVersionId, ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentIngestVersionNotFound,
                $"Instrument ingest version {ingestVersionId} was not found.",
                new Dictionary<string, string> { ["ingestVersionId"] = ingestVersionId.ToString(CultureInfo.InvariantCulture) });

        if (version.Status != InstrumentIngestStatus.PendingReview)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentIngestNotPendingReview,
                $"Instrument ingest version {ingestVersionId} is {version.Status} and cannot be proposed or adopted.",
                new Dictionary<string, string>
                {
                    ["ingestVersionId"] = ingestVersionId.ToString(CultureInfo.InvariantCulture),
                    ["status"] = version.Status.ToString()
                });
        }

        var ingest = version.InstrumentIngest!;
        if (ingest.EquipmentId != runEquipmentId)
        {
            var ingestEquipmentCode = ingest.Equipment?.Code ?? ingest.EquipmentId.ToString(CultureInfo.InvariantCulture);
            throw new BusinessRuleException(
                MessageCodes.InstrumentIngestEquipmentMismatch,
                $"This export file belongs to instrument {ingestEquipmentCode}, not run instrument {runEquipmentCode}.",
                new Dictionary<string, string>
                {
                    ["ingestEquipment"] = ingestEquipmentCode,
                    ["runEquipment"] = runEquipmentCode
                });
        }

        var latestPayload = version.Payloads.OrderByDescending(p => p.Id).FirstOrDefault();
        var rows = latestPayload is null ? Array.Empty<ExportParseRow>() : ParseRows(latestPayload.ParsedJson);
        if (rows.Count == 0)
            throw new BusinessRuleException(MessageCodes.InstrumentIngestNoParsedRows, "This export file has no parsed rows.");

        return (version, rows);
    }

    private static IReadOnlyList<AdoptExportRowConfirmation> ValidateConfirmations(AdoptExportRequest? request)
    {
        var confirmations = request?.Confirmations;
        if (confirmations is null || confirmations.Count == 0)
            throw new BusinessRuleException(MessageCodes.InstrumentAdoptConfirmationsRequired, "Select at least one row to adopt.");

        var seenRows = new HashSet<int>();
        var seenTargets = new HashSet<(int TestOrderId, int ReplicateNo)>();
        foreach (var conf in confirmations)
        {
            if (!seenRows.Add(conf.RowIndex))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptDuplicateRow,
                    $"Export row {conf.RowIndex} was confirmed more than once.",
                    new Dictionary<string, string> { ["rowIndex"] = conf.RowIndex.ToString(CultureInfo.InvariantCulture) });
            }

            if (!seenTargets.Add((conf.TestOrderId, conf.ReplicateNo)))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAdoptDuplicateTarget,
                    $"Test order {conf.TestOrderId} replicate {conf.ReplicateNo} was targeted more than once.",
                    new Dictionary<string, string>
                    {
                        ["testOrderId"] = conf.TestOrderId.ToString(CultureInfo.InvariantCulture),
                        ["replicateNo"] = conf.ReplicateNo.ToString(CultureInfo.InvariantCulture)
                    });
            }
        }

        return confirmations;
    }

    private static ExportParseRow ResolveConfirmedRow(IReadOnlyDictionary<int, ExportParseRow> rowByIndex, int rowIndex)
    {
        if (!rowByIndex.TryGetValue(rowIndex, out var row))
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentAdoptRowNotFound,
                $"Export row {rowIndex} was not found in this file.",
                new Dictionary<string, string> { ["rowIndex"] = rowIndex.ToString(CultureInfo.InvariantCulture) });
        }

        if (!row.Result.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentAdoptRowMissingNumericResult,
                $"Export row {rowIndex} does not have a valid numeric result.",
                new Dictionary<string, string> { ["rowIndex"] = rowIndex.ToString(CultureInfo.InvariantCulture) });
        }

        return row;
    }

    private static HplcMethodAnalyteResponse MatchHplcAnalyte(HplcMethodResponse snapshot, ExportParseRow row)
    {
        var analyteName = row.Analyte?.Trim();
        if (!string.IsNullOrEmpty(analyteName))
        {
            var exact = snapshot.Analytes.FirstOrDefault(a =>
                string.Equals(a.Name.Trim(), analyteName, StringComparison.OrdinalIgnoreCase));
            if (exact is not null)
                return exact;
        }
        else if (snapshot.Analytes.Count == 1)
        {
            return snapshot.Analytes[0];
        }

        throw new BusinessRuleException(
            MessageCodes.InstrumentAdoptAnalyteNotMatched,
            $"Export row {row.RowIndex} analyte '{row.Analyte}' does not match this test.",
            new Dictionary<string, string>
            {
                ["rowIndex"] = row.RowIndex.ToString(CultureInfo.InvariantCulture),
                ["analyte"] = row.Analyte ?? string.Empty
            });
    }

    private static TestDefinitionIcpElement MatchIcpElement(TestDefinition def, ExportParseRow row)
    {
        var analyteName = row.Analyte?.Trim();
        if (!string.IsNullOrEmpty(analyteName))
        {
            var matched = def.IcpElements.FirstOrDefault(e =>
                string.Equals(e.Symbol.Trim(), analyteName, StringComparison.OrdinalIgnoreCase));
            if (matched is not null)
                return matched;
        }

        throw new BusinessRuleException(
            MessageCodes.InstrumentAdoptAnalyteNotMatched,
            $"Export row {row.RowIndex} analyte '{row.Analyte}' does not match this test.",
            new Dictionary<string, string>
            {
                ["rowIndex"] = row.RowIndex.ToString(CultureInfo.InvariantCulture),
                ["analyte"] = row.Analyte ?? string.Empty
            });
    }

    private static IReadOnlyList<ExportParseRow> ParseRows(string? parsedJson)
    {
        if (string.IsNullOrWhiteSpace(parsedJson))
            return Array.Empty<ExportParseRow>();

        try
        {
            using var doc = JsonDocument.Parse(parsedJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
                return Array.Empty<ExportParseRow>();

            return JsonSerializer.Deserialize<List<ExportParseRow>>(parsedJson) ?? new List<ExportParseRow>();
        }
        catch (JsonException)
        {
            return Array.Empty<ExportParseRow>();
        }
    }
}
