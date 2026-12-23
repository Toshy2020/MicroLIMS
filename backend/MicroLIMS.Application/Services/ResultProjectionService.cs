using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

public record BackfillResult(int Created, int Updated, int Skipped, List<string> Errors);

// Builds and maintains the flattened ResultRecord read-model the Reports
// module queries, from the three source shapes results are actually
// recorded in (CountTestReading, PathogenObservation, SampleLocation).
// Every Upsert* method is idempotent - re-running it for the same source
// row (same SourceTable/SourceId/Round) updates the existing projection
// row in place rather than duplicating it, thanks to the unique index in
// ResultRecordConfiguration.
public class ResultProjectionService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ILogger<ResultProjectionService> _logger;
    private readonly TimeProvider _time;

    public ResultProjectionService(IMicroLimsDbContext db, ILogger<ResultProjectionService> logger, TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _logger = logger;
    }

    private async Task<ResultRecord> GetOrCreateAsync(string sourceTable, int sourceId, int round)
    {
        var existing = await _db.ResultRecords
            .FirstOrDefaultAsync(r => r.SourceTable == sourceTable && r.SourceId == sourceId && r.Round == round);
        if (existing is not null) return existing;

        var created = new ResultRecord { SourceTable = sourceTable, SourceId = sourceId, Round = round };
        _db.ResultRecords.Add(created);
        return created;
    }

    // A pathogen TestOrder has exactly one reportable outcome per round,
    // whichever step ended up concluding it - so its projection row is
    // identified by TestOrder+Round rather than by source row id.
    // Checks the change tracker before the database because a row staged
    // in the same unit of work is not yet visible to a LINQ query, and
    // missing it would add a duplicate.
    private async Task<ResultRecord> GetOrCreatePathogenRecordAsync(int testOrderId, int round)
    {
        var staged = _db.ResultRecords.Local
            .FirstOrDefault(r => r.SourceTable == "WorkflowStepResult" && r.TestOrderId == testOrderId && r.Round == round);
        if (staged is not null) return staged;

        var existing = await _db.ResultRecords
            .FirstOrDefaultAsync(r => r.SourceTable == "WorkflowStepResult" && r.TestOrderId == testOrderId && r.Round == round);
        if (existing is not null) return existing;

        var created = new ResultRecord { SourceTable = "WorkflowStepResult", TestOrderId = testOrderId, Round = round };
        _db.ResultRecords.Add(created);
        return created;
    }

    // A TestOrder's "round" is its 1-based ordinal position among every
    // TestOrder ever created for the same Sample+TestCode, oldest first -
    // round 1 is the original order, round 2 the one SampleApprovalService's
    // RetestRetainedSample decision creates to replace it, etc. Keeping
    // this derived from TestOrder creation order (rather than stored
    // anywhere) means it can never drift from IsSuperseded history.
    private async Task<int> ComputeRoundAsync(int sampleId, string testCode, int testOrderId)
    {
        var orderIds = await _db.TestOrders
            .Where(o => o.SampleId == sampleId && o.TestCode == testCode)
            .OrderBy(o => o.Id)
            .Select(o => o.Id)
            .ToListAsync();
        var index = orderIds.IndexOf(testOrderId);
        return index >= 0 ? index + 1 : 1;
    }

    // ReportedResult is either a plain whole number or "<n" (below the
    // detection limit) - see CountTestReading/SampleLocation's
    // ReportedResult comment. Imputation (substituting DetectionLimit/2
    // for trending) happens at trend-query time, never here.
    private static (bool isBelowDetectionLimit, decimal? detectionLimit) ParseDetectionLimit(string reportedResult)
    {
        if (string.IsNullOrWhiteSpace(reportedResult) || !reportedResult.TrimStart().StartsWith('<'))
            return (false, null);

        var afterLt = reportedResult.TrimStart()[1..].Trim();
        var numberPart = afterLt.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        return decimal.TryParse(numberPart, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var limit)
            ? (true, limit)
            : (true, null);
    }

    // Same Spec -> Action -> Alert precedence used by TestWorkflowEngine.Compare
    // - just mapping the already-decided status onto ResultLevel.
    private static ResultLevel MapResultLevel(ResultStatus? status) => status switch
    {
        ResultStatus.OutOfSpecification => ResultLevel.OutOfSpecification,
        ResultStatus.ActionLimitExceeded => ResultLevel.ActionLevel,
        ResultStatus.AlertLimitExceeded => ResultLevel.AlertLevel,
        ResultStatus.WithinLimits => ResultLevel.WithinLimit,
        ResultStatus.LimitsNotConfigured => ResultLevel.LimitsNotConfigured,
        _ => ResultLevel.NotApplicable
    };

    // Fallback when nothing is configured on Specification/SamplingConfiguration
    // - Item-based (Product/RM/PM) tests always have Specification.Unit by
    // this point (required as of the 2026-09 Preparation Configuration
    // simplification, enforced in IncubationStepRecorder.RecordCountTestAsync),
    // so in practice this only still matters for Water.
    private static string DeriveCountUnit(SampleCategory category) =>
        category == SampleCategory.Water ? "CFU/mL" : "CFU/g";

    public async Task UpsertFromCountTestReadingAsync(int countTestReadingId)
    {
        var reading = await _db.CountTestReadings
            .Include(r => r.TestOrder!).ThenInclude(o => o.Sample!).ThenInclude(s => s.Item)
            .Include(r => r.TestOrder!).ThenInclude(o => o.Sample!).ThenInclude(s => s.WaterSamplingPoint)
            .FirstOrDefaultAsync(r => r.Id == countTestReadingId)
            ?? throw new NotFoundException(
                MessageCodes.ResultCountTestReadingNotFound,
                $"CountTestReading {countTestReadingId} not found.",
                new Dictionary<string, string> { ["countTestReadingId"] = countTestReadingId.ToString(CultureInfo.InvariantCulture) });

        var order = reading.TestOrder ?? throw new BusinessRuleException(
            MessageCodes.ResultCountTestReadingMissingTestOrder,
            $"CountTestReading {countTestReadingId} has no TestOrder.",
            new Dictionary<string, string> { ["countTestReadingId"] = countTestReadingId.ToString(CultureInfo.InvariantCulture) });
        var sample = order.Sample ?? throw new BusinessRuleException(
            MessageCodes.ResultCountTestReadingMissingSample,
            $"TestOrder {order.Id} has no Sample - cannot project CountTestReading {countTestReadingId}.",
            new Dictionary<string, string>
            {
                ["testOrderId"] = order.Id.ToString(CultureInfo.InvariantCulture),
                ["countTestReadingId"] = countTestReadingId.ToString(CultureInfo.InvariantCulture)
            });

        var testDefinition = await _db.TestDefinitions.FirstOrDefaultAsync(t => t.Code == order.TestCode);
        var enteredBy = await _db.Users.FirstOrDefaultAsync(u => u.Id == reading.EnteredByUserId);
        var round = await ComputeRoundAsync(sample.Id, order.TestCode, order.Id);

        string? configuredUnit = null;
        if (sample.ItemId is not null)
        {
            var spec = await SpecificationLookup.PrimaryAsync(_db, sample.Id, sample.ItemId.Value, order.TestCode);
            configuredUnit = spec?.Unit;
        }
        else if (sample.WaterSamplingPointId is not null)
        {
            var config = await _db.SamplingConfigurations.FirstOrDefaultAsync(c => c.TestCode == order.TestCode && c.WaterSamplingPointId == sample.WaterSamplingPointId);
            configuredUnit = config?.Unit;
        }

        var (isBelowDetectionLimit, detectionLimit) = ParseDetectionLimit(reading.ReportedResult);

        var record = await GetOrCreateAsync("CountTestReading", reading.Id, round);
        record.SampleId = sample.Id;
        record.TestOrderId = order.Id;
        record.ReferenceNumber = sample.ReferenceNumber;
        record.Category = sample.Category;
        record.SubjectName = sample.Item?.Name ?? sample.WaterSamplingPoint?.Code ?? string.Empty;
        record.SubjectDetail = null;
        record.BatchNumber = sample.BatchNumber;
        record.ControlNumber = sample.ControlNumber;
        record.TestCode = order.TestCode;
        record.TestDisplayName = testDefinition?.DisplayName ?? order.TestCode;
        record.ResultKind = ResultKind.Quantitative;
        record.NumericValue = reading.CalculatedResult;
        record.ReportedValue = reading.ReportedResult;
        record.Unit = !string.IsNullOrWhiteSpace(configuredUnit)
            ? (configuredUnit.StartsWith("CFU/", StringComparison.OrdinalIgnoreCase) ? configuredUnit : $"CFU/{configuredUnit}")
            : DeriveCountUnit(sample.Category);
        record.IsBelowDetectionLimit = isBelowDetectionLimit;
        record.DetectionLimit = detectionLimit;
        record.AlertLimit = reading.AlertLimit;
        record.ActionLimit = reading.ActionLimit;
        record.SpecLimit = reading.SpecLimit;
        record.ResultLevel = MapResultLevel(reading.Status);
        record.ResultEnteredAt = reading.EnteredAt;
        record.ResultEnteredByUserId = reading.EnteredByUserId;
        record.ResultEnteredByName = enteredBy?.FullName ?? string.Empty;
        record.SampleStatus = sample.Status;
        record.UpdatedAt = _time.GetUtcNow().UtcDateTime;
    }

    public async Task UpsertFromParameterResultAsync(int parameterResultId)
    {
        var paramResult = await _db.ParameterResults
            .Include(r => r.TestAnalysis)
            .Include(r => r.TestOrder!).ThenInclude(o => o.Sample!).ThenInclude(s => s.Item)
            .FirstOrDefaultAsync(r => r.Id == parameterResultId)
            ?? throw new NotFoundException(
                MessageCodes.ResultParameterResultNotFound,
                $"ParameterResult {parameterResultId} not found.",
                new Dictionary<string, string> { ["parameterResultId"] = parameterResultId.ToString(CultureInfo.InvariantCulture) });

        var order = paramResult.TestOrder ?? throw new BusinessRuleException(
            MessageCodes.ResultParameterResultMissingTestOrder,
            $"ParameterResult {parameterResultId} has no TestOrder.",
            new Dictionary<string, string> { ["parameterResultId"] = parameterResultId.ToString(CultureInfo.InvariantCulture) });
        var sample = order.Sample ?? throw new BusinessRuleException(
            MessageCodes.ResultParameterResultMissingSample,
            $"TestOrder {order.Id} has no Sample - cannot project ParameterResult {parameterResultId}.",
            new Dictionary<string, string>
            {
                ["testOrderId"] = order.Id.ToString(CultureInfo.InvariantCulture),
                ["parameterResultId"] = parameterResultId.ToString(CultureInfo.InvariantCulture)
            });
        var analysis = paramResult.TestAnalysis ?? await _db.TestAnalyses.FirstOrDefaultAsync(e => e.Id == paramResult.TestAnalysisId)
            ?? throw new BusinessRuleException(
                MessageCodes.ResultParameterResultMissingTestAnalysis,
                $"ParameterResult {parameterResultId} has no TestAnalysis.",
                new Dictionary<string, string> { ["parameterResultId"] = parameterResultId.ToString(CultureInfo.InvariantCulture) });

        var testDefinition = await _db.TestDefinitions.FirstOrDefaultAsync(t => t.Code == order.TestCode);
        var enteredBy = await _db.Users.FirstOrDefaultAsync(u => u.Id == analysis.EnteredByUserId);
        var round = await ComputeRoundAsync(sample.Id, order.TestCode, order.Id);

        var record = await GetOrCreateAsync("ParameterResult", paramResult.Id, round);
        record.SampleId = sample.Id;
        record.TestOrderId = order.Id;
        record.ReferenceNumber = sample.ReferenceNumber;
        record.Category = sample.Category;
        record.SubjectName = sample.Item?.Name ?? string.Empty;
        record.SubjectDetail = null;
        record.BatchNumber = sample.BatchNumber;
        record.ControlNumber = sample.ControlNumber;
        record.TestCode = order.TestCode;
        record.TestDisplayName = testDefinition?.DisplayName ?? order.TestCode;
        record.ResultKind = ResultKind.Quantitative;
        record.NumericValue = paramResult.ReportedValue;
        record.ReportedValue = paramResult.ReportedDisplay;
        record.Unit = paramResult.Unit;
        record.IsBelowDetectionLimit = paramResult.BelowLoq;
        record.DetectionLimit = null;
        record.AlertLimit = null;
        record.ActionLimit = null;
        record.SpecLimit = paramResult.SpecLimit;
        record.ResultLevel = MapResultLevel(paramResult.ComparisonStatus);
        record.ResultEnteredAt = analysis.EnteredAt;
        record.ResultEnteredByUserId = analysis.EnteredByUserId;
        record.ResultEnteredByName = enteredBy?.FullName ?? string.Empty;
        record.SampleStatus = sample.Status;
        record.UpdatedAt = _time.GetUtcNow().UtcDateTime;
    }

    // Projects only the FINAL workflow step's outcome for a pathogen
    // TestOrder - intermediate stages (enrichment/selective/confirmatory
    // setup) are not independently reportable results, just chain
    // plumbing. Sourced from WorkflowStepResult rather than
    // PathogenObservation because a pathogen chain can now conclude on
    // any of several steps (a non-conforming/no-growth selective-plating
    // call ends the chain early; a confirmed detection ends it on
    // Confirmatory Plating or Biochemical Test) - the most recently
    // submitted WorkflowStepResult for this TestOrder IS whichever step
    // actually concluded it, not necessarily the template's IsFinalStep row.
    public async Task UpsertFromPathogenResultAsync(int testOrderId)
    {
        var order = await _db.TestOrders
            .Include(o => o.Sample!).ThenInclude(s => s.Item)
            .Include(o => o.Sample!).ThenInclude(s => s.WaterSamplingPoint)
            .FirstOrDefaultAsync(o => o.Id == testOrderId)
            ?? throw new NotFoundException(
                MessageCodes.ResultTestOrderNotFound,
                $"TestOrder {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });
        var sample = order.Sample ?? throw new BusinessRuleException(
            MessageCodes.ResultTestOrderMissingSample,
            $"TestOrder {testOrderId} has no Sample.",
            new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });

        var testDefinition = await _db.TestDefinitions.FirstOrDefaultAsync(t => t.Code == order.TestCode)
            ?? throw new BusinessRuleException(
                MessageCodes.ResultTestCodeMissingWorkflowTemplate,
                $"Test code \"{order.TestCode}\" has no workflow template configured.",
                new Dictionary<string, string> { ["testCode"] = order.TestCode });

        var finalResult = await _db.WorkflowStepResults
            .Where(r => r.TestOrderId == testOrderId)
            .OrderByDescending(r => r.Id)
            .FirstOrDefaultAsync()
            ?? throw new BusinessRuleException(
                MessageCodes.ResultTestOrderMissingWorkflowStepResult,
                $"TestOrder {testOrderId} has no workflow step result recorded yet.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });

        // A positive detection call is either SkippedBiochemical (see
        // AnalystDecision.SubmitAsDetected) or a biochemical result the
        // analyst answered with "organism detected". The answer decides,
        // never the free text (URS-PAT-012). Only a biochemical row from
        // before the answer was recorded has none: those were always
        // finalised as Detected. A step that ended the chain without
        // either (e.g. a no-growth selective-plating result) is negative.
        // A reviewer send-back (RequiresBiochemical) puts the order back
        // into testing: the detection call it carried is no longer a
        // reportable outcome, and reporting it as "Detected" would state
        // a result the reviewer explicitly refused to accept.
        var reportedValue = finalResult.RequiresBiochemical
            ? "Pending Confirmation"
            : finalResult.SkippedBiochemical
                    || (finalResult.BiochemicalOrganismDetected ?? finalResult.BiochemicalResultText is not null)
                ? nameof(ResultStatus.Detected)
                : "Not Detected";
        var enteredByUserId = finalResult.SubmittedByUserId;
        var enteredAt = finalResult.SubmittedAtUtc;

        var enteredBy = await _db.Users.FirstOrDefaultAsync(u => u.Id == enteredByUserId);
        var round = await ComputeRoundAsync(sample.Id, order.TestCode, order.Id);

        // Keyed on TestOrder+Round, NOT on the concluding
        // WorkflowStepResult's id: which step concludes a pathogen chain
        // can change (a send-back and a later biochemical submission both
        // move the concluding row), and keying on SourceId would leave
        // the superseded row standing as a second, contradictory
        // ResultRecord for the same test order. SourceId still records
        // which row the current projection came from.
        var record = await GetOrCreatePathogenRecordAsync(order.Id, round);
        record.SourceId = finalResult.Id;
        record.SampleId = sample.Id;
        record.TestOrderId = order.Id;
        record.ReferenceNumber = sample.ReferenceNumber;
        record.Category = sample.Category;
        record.SubjectName = sample.Item?.Name ?? sample.WaterSamplingPoint?.Code ?? string.Empty;
        record.SubjectDetail = null;
        record.BatchNumber = sample.BatchNumber;
        record.ControlNumber = sample.ControlNumber;
        record.TestCode = order.TestCode;
        record.TestDisplayName = testDefinition.DisplayName;
        record.ResultKind = ResultKind.Qualitative;
        record.NumericValue = null;
        record.ReportedValue = reportedValue;
        record.Unit = null;
        record.IsBelowDetectionLimit = false;
        record.DetectionLimit = null;
        record.AlertLimit = null;
        record.ActionLimit = null;
        record.SpecLimit = null;
        record.ResultLevel = ResultLevel.NotApplicable;
        record.ResultEnteredAt = enteredAt;
        record.ResultEnteredByUserId = enteredByUserId;
        record.ResultEnteredByName = enteredBy?.FullName ?? string.Empty;
        record.SampleStatus = sample.Status;
        record.UpdatedAt = _time.GetUtcNow().UtcDateTime;
    }

    // EM/After Cleaning batch results - one ResultRecord per location, the
    // point of the whole batch model (each room/part is separately
    // reportable). Handles both shapes SampleLocation can carry: a CFU
    // count (RecordBatchResultsAsync) or a Detected/Absent call
    // (RecordBatchPathogenResultsAsync) - distinguished by whether
    // CalculatedResult was ever set.
    public async Task UpsertFromSampleLocationAsync(int sampleLocationId)
    {
        var location = await _db.SampleLocations
            .Include(l => l.Sample!)
            .Include(l => l.TestOrder!)
            .Include(l => l.RoomTestConfiguration!).ThenInclude(c => c.Room)
            .Include(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart)
            .Include(l => l.WaterSamplingPoint)
            .FirstOrDefaultAsync(l => l.Id == sampleLocationId)
            ?? throw new NotFoundException(
                MessageCodes.ResultSampleLocationNotFound,
                $"SampleLocation {sampleLocationId} not found.",
                new Dictionary<string, string> { ["sampleLocationId"] = sampleLocationId.ToString(CultureInfo.InvariantCulture) });

        if (location.Status is null)
            throw new BusinessRuleException(
                MessageCodes.ResultSampleLocationMissingResult,
                $"SampleLocation {sampleLocationId} has no result recorded yet.",
                new Dictionary<string, string> { ["sampleLocationId"] = sampleLocationId.ToString(CultureInfo.InvariantCulture) });

        var sample = location.Sample ?? throw new BusinessRuleException(
            MessageCodes.ResultSampleLocationMissingSample,
            $"SampleLocation {sampleLocationId} has no Sample.",
            new Dictionary<string, string> { ["sampleLocationId"] = sampleLocationId.ToString(CultureInfo.InvariantCulture) });
        var order = location.TestOrder ?? throw new BusinessRuleException(
            MessageCodes.ResultSampleLocationMissingTestOrder,
            $"SampleLocation {sampleLocationId} has no TestOrder.",
            new Dictionary<string, string> { ["sampleLocationId"] = sampleLocationId.ToString(CultureInfo.InvariantCulture) });

        var testDefinition = await _db.TestDefinitions.FirstOrDefaultAsync(t => t.Code == order.TestCode);
        var enteredBy = location.EnteredByUserId is int enteredByUserId
            ? await _db.Users.FirstOrDefaultAsync(u => u.Id == enteredByUserId)
            : null;
        var round = await ComputeRoundAsync(sample.Id, order.TestCode, order.Id);

        var record = await GetOrCreateAsync("SampleLocation", location.Id, round);
        record.SampleId = sample.Id;
        record.TestOrderId = order.Id;
        record.ReferenceNumber = sample.ReferenceNumber;
        record.Category = sample.Category;
        record.SubjectName = location.RoomTestConfiguration?.Room?.Name ?? location.MachinePartConfiguration?.MachinePart?.Name ?? location.WaterSamplingPoint?.Code ?? string.Empty;
        record.SubjectDetail = location.RoomTestConfiguration?.Room?.GradeClassification;
        record.BatchNumber = sample.BatchNumber;
        record.ControlNumber = sample.ControlNumber;
        record.TestCode = order.TestCode;
        record.TestDisplayName = testDefinition?.DisplayName ?? order.TestCode;

        if (location.CalculatedResult.HasValue)
        {
            var (isBelowDetectionLimit, detectionLimit) = ParseDetectionLimit(location.ReportedResult ?? string.Empty);
            record.ResultKind = ResultKind.Quantitative;
            record.NumericValue = location.CalculatedResult;
            record.ReportedValue = location.ReportedResult ?? string.Empty;
            record.Unit = location.Unit; // set by IncubationStepRecorder.DeriveBatchLocationUnit at result-entry time
            record.IsBelowDetectionLimit = isBelowDetectionLimit;
            record.DetectionLimit = detectionLimit;
            record.AlertLimit = location.AlertLimit;
            record.ActionLimit = location.ActionLimit;
            record.SpecLimit = location.SpecLimit;
            record.ResultLevel = MapResultLevel(location.Status);
        }
        else
        {
            // Pathogen batch result (Detected/Absent) - no numeric limits.
            record.ResultKind = ResultKind.Qualitative;
            record.NumericValue = null;
            record.ReportedValue = location.ReportedResult ?? location.Status?.ToString() ?? string.Empty;
            record.Unit = null;
            record.IsBelowDetectionLimit = false;
            record.DetectionLimit = null;
            record.AlertLimit = null;
            record.ActionLimit = null;
            record.SpecLimit = null;
            record.ResultLevel = ResultLevel.NotApplicable;
        }

        record.ResultEnteredAt = location.EnteredAt ?? _time.GetUtcNow().UtcDateTime;
        record.ResultEnteredByUserId = location.EnteredByUserId ?? 0;
        record.ResultEnteredByName = enteredBy?.FullName ?? string.Empty;
        record.SampleStatus = sample.Status;
        record.UpdatedAt = _time.GetUtcNow().UtcDateTime;
    }

    // Called after a Sample-level approval decision - approval always
    // happens after every TestOrder's results are already projected, so
    // ApprovedBy/ApprovedAt/SampleStatus are filled in on a second pass
    // across every projection row belonging to the Sample.
    public async Task RefreshApprovalFieldsAsync(int sampleId)
    {
        var sample = await _db.Samples.FirstOrDefaultAsync(s => s.Id == sampleId)
            ?? throw new NotFoundException(
                MessageCodes.ResultSampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        var approvedBy = sample.ApprovedByUserId is int approvedByUserId
            ? await _db.Users.FirstOrDefaultAsync(u => u.Id == approvedByUserId)
            : null;

        var records = await _db.ResultRecords.Where(r => r.SampleId == sampleId).ToListAsync();
        foreach (var record in records)
        {
            record.ApprovedByUserId = sample.ApprovedByUserId;
            record.ApprovedByName = approvedBy?.FullName;
            record.ApprovedAt = sample.ApprovedAt;
            record.SampleStatus = sample.Status;
            record.UpdatedAt = _time.GetUtcNow().UtcDateTime;
        }

        await _db.SaveChangesAsync();
    }

    // One-time (but safely repeatable) sweep projecting every existing
    // source row - for standing up the projection against data that
    // predates this feature. Each source row is saved individually so one
    // bad row can't roll back the whole run.
    public async Task<BackfillResult> BackfillAsync()
    {
        var created = 0;
        var updated = 0;
        var skipped = 0;
        var errors = new List<string>();

        // G88: the projection of a voided sample is final (it is read only), so its source rows are left out.
        var countTestReadingIds = await _db.CountTestReadings
            .Where(r => _db.TestOrders.Any(o => o.Id == r.TestOrderId && !_db.Samples.Any(x => x.Id == o.SampleId && x.Status == SampleStatus.Voided)))
            .Select(r => r.Id).ToListAsync();
        _logger.LogInformation("ResultRecord backfill: projecting {Count} CountTestReading rows.", countTestReadingIds.Count);
        foreach (var id in countTestReadingIds)
        {
            var existedBefore = await _db.ResultRecords.AnyAsync(r => r.SourceTable == "CountTestReading" && r.SourceId == id);
            try
            {
                await UpsertFromCountTestReadingAsync(id);
                await _db.SaveChangesAsync();
                if (existedBefore) updated++; else created++;
            }
            catch (InvalidOperationException ex)
            {
                // The refused row would stay tracked and dirty and make every later save of the loop fail as well.
                _db.ChangeTracker.Clear();
                skipped++;
                errors.Add($"CountTestReading {id}: {ex.Message}");
            }
        }

        // Only TestOrders that have reached at least one WorkflowStepResult
        // are reportable - an in-progress or never-started pathogen chain
        // has nothing to project yet.
        var pathogenOrderIds = await _db.TestOrders
            .Where(o => !_db.Samples.Any(x => x.Id == o.SampleId && x.Status == SampleStatus.Voided) && _db.WorkflowStepResults.Any(r => r.TestOrderId == o.Id))
            .Select(o => o.Id)
            .Distinct()
            .ToListAsync();
        _logger.LogInformation("ResultRecord backfill: projecting {Count} pathogen TestOrder rows.", pathogenOrderIds.Count);
        foreach (var id in pathogenOrderIds)
        {
            var existedBefore = await _db.ResultRecords.AnyAsync(r => r.SourceTable == "WorkflowStepResult" && r.TestOrderId == id);
            try
            {
                await UpsertFromPathogenResultAsync(id);
                await _db.SaveChangesAsync();
                if (existedBefore) updated++; else created++;
            }
            catch (InvalidOperationException ex)
            {
                // The refused row would stay tracked and dirty and make every later save of the loop fail as well.
                _db.ChangeTracker.Clear();
                skipped++;
                errors.Add($"TestOrder {id} (pathogen): {ex.Message}");
            }
        }

        var sampleLocationIds = await _db.SampleLocations
            .Where(l => l.Status != null && !_db.Samples.Any(x => x.Id == l.SampleId && x.Status == SampleStatus.Voided)).Select(l => l.Id).ToListAsync();
        _logger.LogInformation("ResultRecord backfill: projecting {Count} SampleLocation rows.", sampleLocationIds.Count);
        foreach (var id in sampleLocationIds)
        {
            var existedBefore = await _db.ResultRecords.AnyAsync(r => r.SourceTable == "SampleLocation" && r.SourceId == id);
            try
            {
                await UpsertFromSampleLocationAsync(id);
                await _db.SaveChangesAsync();
                if (existedBefore) updated++; else created++;
            }
            catch (InvalidOperationException ex)
            {
                // The refused row would stay tracked and dirty and make every later save of the loop fail as well.
                _db.ChangeTracker.Clear();
                skipped++;
                errors.Add($"SampleLocation {id}: {ex.Message}");
            }
        }

        var parameterResultIds = await _db.ParameterResults
            .Where(r => _db.TestOrders.Any(o => o.Id == r.TestOrderId && !_db.Samples.Any(x => x.Id == o.SampleId && x.Status == SampleStatus.Voided)))
            .Select(r => r.Id).ToListAsync();
        _logger.LogInformation("ResultRecord backfill: projecting {Count} ParameterResult rows.", parameterResultIds.Count);
        foreach (var id in parameterResultIds)
        {
            var existedBefore = await _db.ResultRecords.AnyAsync(r => r.SourceTable == "ParameterResult" && r.SourceId == id);
            try
            {
                await UpsertFromParameterResultAsync(id);
                await _db.SaveChangesAsync();
                if (existedBefore) updated++; else created++;
            }
            catch (InvalidOperationException ex)
            {
                // The refused row would stay tracked and dirty and make every later save of the loop fail as well.
                _db.ChangeTracker.Clear();
                skipped++;
                errors.Add($"ParameterResult {id}: {ex.Message}");
            }
        }

        // Samples that were already Approved/Rejected before this feature
        // existed never went through SampleApprovalService.DecideAsync's
        // RefreshApprovalFieldsAsync call - without this, their freshly
        // backfilled rows above would carry the right SampleStatus but
        // null ApprovedBy/ApprovedAt.
        var decidedSampleIds = await _db.Samples
            .Where(s => s.Status == SampleStatus.Approved || s.Status == SampleStatus.Rejected)
            .Select(s => s.Id)
            .ToListAsync();
        _logger.LogInformation("ResultRecord backfill: refreshing approval fields for {Count} already-decided samples.", decidedSampleIds.Count);
        foreach (var sampleId in decidedSampleIds)
        {
            try
            {
                await RefreshApprovalFieldsAsync(sampleId);
            }
            catch (InvalidOperationException ex)
            {
                // A sample voided since the list was read: leave it, and keep the tracker clean for the next one.
                _db.ChangeTracker.Clear();
                skipped++;
                errors.Add($"Sample {sampleId} (approval fields): {ex.Message}");
            }
        }

        _logger.LogInformation("ResultRecord backfill complete: {Created} created, {Updated} updated, {Skipped} skipped.", created, updated, skipped);
        return new BackfillResult(created, updated, skipped, errors);
    }
}
