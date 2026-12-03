using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

public sealed record ErpPayloadBuildResult(
    string PayloadJson,
    string? HoldCode,
    string? HoldReason,
    IReadOnlyDictionary<string, string>? HoldParameters = null);

// Builds UsageDecision and Results outbox payloads from the sample's recorded data
// through the active SAP QM mappings. Shared by ErpFinalDecisionHook (initial enqueue)
// and ErpCorrectionService (rebuild-on-release of configuration-held rows) so both
// paths stay identical and never recalculate recorded laboratory results.
public sealed class ErpDecisionPayloadBuilder(
    IMicroLimsDbContext db,
    SampleSummaryService summary,
    TimeProvider clock)
{
    internal static readonly JsonSerializerOptions PayloadOptions = new(JsonSerializerDefaults.Web);

    public async Task<ErpPayloadBuildResult> BuildUsageDecisionAsync(Sample sample, string lot, CancellationToken ct = default)
    {
        var decision = sample.Status.ToString();
        var code = await db.ErpDecisionMappings.AsNoTracking()
            .Where(m => m.Decision == decision && m.IsActive)
            .Select(m => m.SapCode)
            .SingleOrDefaultAsync(ct);

        var signoffStatus = sample.Status == SampleStatus.Approved
            ? SectionSignoffStatus.Approved
            : SectionSignoffStatus.Rejected;
        var meaning = sample.Status == SampleStatus.Approved
            ? SignatureMeaning.Approved
            : SignatureMeaning.Rejected;

        var signoff = await db.SampleSectionSignoffs.AsNoTracking()
            .Where(s => s.SampleId == sample.Id && s.Status == signoffStatus && s.ApprovedAt != null)
            .OrderByDescending(s => s.ApprovedAt).ThenByDescending(s => s.Id)
            .Select(s => new
            {
                s.ApprovedAt,
                s.ApprovedByUserId,
                Signature = s.ApprovalSignature != null && s.ApprovalSignature.MeaningOfSignature == meaning
                    ? s.ApprovalSignature : null
            })
            .FirstOrDefaultAsync(ct);

        var now = clock.GetUtcNow().UtcDateTime;
        var userId = signoff?.ApprovedByUserId ?? sample.ApprovedByUserId;
        var decidedBy = signoff?.Signature?.UserFullNameSnapshot ?? await db.Users.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => u.FullName)
            .SingleOrDefaultAsync(ct);
        var decidedAtUtc = signoff?.Signature?.SignedAt ?? signoff?.ApprovedAt ?? sample.ApprovedAt ?? now;

        var payloadJson = JsonSerializer.Serialize(new
        {
            InspectionLotNumber = lot,
            DecisionCode = code,
            DecidedBy = decidedBy,
            DecidedAtUtc = decidedAtUtc,
            SampleNumber = sample.ReferenceNumber
        }, PayloadOptions);

        if (code is null)
        {
            return new ErpPayloadBuildResult(
                payloadJson,
                MessageCodes.ErpDecisionMappingMissing,
                $"{MessageCodes.ErpDecisionMappingMissing}: No active ERP usage decision mapping for {decision}.",
                new Dictionary<string, string> { ["decision"] = decision });
        }

        return new ErpPayloadBuildResult(payloadJson, null, null);
    }

    public async Task<ErpPayloadBuildResult> BuildResultsAsync(int sampleId, string lot, CancellationToken ct = default)
    {
        var results = await ReadResultsAsync(sampleId, ct);
        var mappedResults = results.Where(r => r.Characteristic != null).ToList();
        var duplicateCharacteristics = mappedResults
            .GroupBy(r => r.Characteristic!, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1)
            .Select(g => g.First().Characteristic!)
            .OrderBy(c => c, StringComparer.OrdinalIgnoreCase)
            .ToList();

        string? holdCode = null;
        string? holdReason = null;
        Dictionary<string, string>? holdParameters = null;

        if (mappedResults.Count == 0)
        {
            holdCode = MessageCodes.ErpResultsNoMappedResults;
            holdReason = $"{MessageCodes.ErpResultsNoMappedResults}: No mapped effective results remain to send to ERP.";
        }
        else if (duplicateCharacteristics.Count > 0)
        {
            var names = string.Join(", ", duplicateCharacteristics);
            holdCode = MessageCodes.ErpResultsDuplicateCharacteristic;
            holdReason = $"{MessageCodes.ErpResultsDuplicateCharacteristic}: Multiple effective results map to the same SAP characteristic ({names}).";
            holdParameters = new Dictionary<string, string> { ["characteristic"] = names };
        }

        var payloadJson = JsonSerializer.Serialize(new
        {
            InspectionLotNumber = lot,
            Results = holdReason is null
                ? mappedResults.Select(r => new
                {
                    r.Characteristic,
                    r.Value,
                    r.Unit,
                    r.SpecLimit,
                    Conformance = r.ComparisonStatus.ToString()
                })
                : []
        }, PayloadOptions);

        return new ErpPayloadBuildResult(payloadJson, holdCode, holdReason, holdParameters);
    }

    public async Task<IReadOnlyList<UnmappedErpResult>> GetUnmappedResultsAsync(int sampleId, CancellationToken ct = default)
    {
        if (!await db.Samples.AsNoTracking().AnyAsync(s => s.Id == sampleId && s.ExpectedSampleId != null, ct))
            return [];

        return (await ReadResultsAsync(sampleId, ct))
            .Where(r => r.Characteristic is null)
            .Select(r => new UnmappedErpResult(r.TestOrderId, r.TestCode, r.ParameterName))
            .ToList();
    }

    private async Task<List<ReportableResult>> ReadResultsAsync(int sampleId, CancellationToken ct)
    {
        var sample = await summary.GetSummaryAsync(sampleId, ct: ct);
        if (sample is null)
            return [];

        var orders = sample.TestOrders
            .Where(o => !o.IsSuperseded && !o.IsOosInvalidated && o.Analysis != null)
            .ToList();
        var codes = orders.Select(o => o.TestCode).Distinct().ToArray();
        var mappings = await db.ErpCharacteristicMappings.AsNoTracking()
            .Where(m => m.IsActive && codes.Contains(m.TestCode))
            .Select(m => new { m.TestCode, m.ParameterName, m.Characteristic })
            .ToListAsync(ct);
        var byParameter = mappings.ToDictionary(m => (m.TestCode, m.ParameterName), m => m.Characteristic);

        return orders.SelectMany(o => (o.Analysis?.ParameterResults ?? []).Select(r =>
            new ReportableResult(
                o.TestOrderId,
                o.TestCode,
                r.ParameterName,
                byParameter.GetValueOrDefault((o.TestCode, r.ParameterName))
                    ?? byParameter.GetValueOrDefault((o.TestCode, null)),
                r.ReportedDisplay,
                r.Unit,
                r.SpecLimit,
                r.ComparisonStatus))).ToList();
    }

    private sealed record ReportableResult(
        int TestOrderId,
        string TestCode,
        string ParameterName,
        string? Characteristic,
        string Value,
        string? Unit,
        string? SpecLimit,
        ResultStatus ComparisonStatus);
}
