using System.Globalization;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

/// <summary>
/// One reported result value inside a stability grid cell.
/// <see cref="ResultStatus"/> uses the <see cref="MicroLIMS.Domain.Enums.ResultStatus"/> enum vocabulary
/// (e.g. "WithinLimits", "AlertLimitExceeded", "ActionLimitExceeded", "OutOfSpecification",
/// "LimitsNotConfigured", "RequiresReview", "Absent", "Detected"), matching the per-value status shown
/// on the sample report (<see cref="SampleReportResultProjection"/> / <see cref="ReportDocumentMapper"/>).
/// Qualitative/bare result rows without an explicit <see cref="MicroLIMS.Domain.Enums.ResultStatus"/>
/// map <see cref="Helpers.ResultConformance"/> to the same vocabulary ("WithinLimits", "OutOfSpecification",
/// "LimitsNotConfigured", or <see langword="null"/> for <see cref="Helpers.ResultConformance.NoResult"/>).
/// </summary>
public sealed record StabilityReportedValue(string? Parameter, string? Value, string? Unit, string? LimitText,
    string? ResultStatus, decimal? NumericValue);

/// <summary>
/// One (test, time point) cell in a stability results grid.
/// <see cref="ResultStatus"/> uses the <see cref="MicroLIMS.Domain.Enums.ResultStatus"/> enum vocabulary
/// plus the cell-level OOS/retest lifecycle states (<see cref="StabilityResultsService.UnderInvestigation"/>
/// and <see cref="StabilityResultsService.RetestPending"/>):
/// <list type="bullet">
/// <item><description><c>OosUnderInvestigation</c> while an OOS investigation on the origin or reportable retest is open;</description></item>
/// <item><description><c>RetestPending</c> when the original result is invalidated/superseded and no approved reportable retest is available yet;</description></item>
/// <item><description><c>OutOfSpecification</c> when an OOS investigation concluded <c>Confirmed</c>;</description></item>
/// <item><description>the single value's <see cref="StabilityReportedValue.ResultStatus"/> when the cell has one reported value;</description></item>
/// <item><description><see cref="Helpers.TestOrderConformance.Overall"/> mapped to the <see cref="MicroLIMS.Domain.Enums.ResultStatus"/> vocabulary
/// ("WithinLimits", "OutOfSpecification", "LimitsNotConfigured", or <see langword="null"/>) when the cell has multiple values; or</description></item>
/// <item><description><see langword="null"/> when no approved result is available.</description></item>
/// </list>
/// </summary>
public sealed record StabilityResultCell(int TimePointId, int? PullId, StabilityPullStatus? PullStatus,
    int? SampleId, int? LimitSetId, string? ResultStatus, string? OosNumber, bool OosUnderInvestigation,
    IReadOnlyList<StabilityReportedValue> Values, StabilitySignature? ReportableRetestSignature)
{
    public int? OosId { get; init; }
    public OosConclusion? OosConclusion { get; init; }
}

public sealed record StabilityResultRow(string TestCode, string TestName, IReadOnlyList<StabilityResultCell> Cells);
public sealed record StabilityResultColumn(int TimePointId, int Months, int? PullId, StabilityPullStatus? PullStatus);
public sealed record StabilityResultGrid(int BatchId, string Batch, int StudyConditionId, string Condition,
    IReadOnlyList<StabilityResultColumn> Columns, IReadOnlyList<StabilityResultRow> Rows);
public sealed record StabilityTrendPoint(string Batch, string Condition, int Months, int? LimitSetId,
    string? Parameter, string? Unit, decimal Value, string? ResultStatus = null);
public sealed record StabilityTrendLimit(int LimitSetId, int Sequence, string Parameter, string? Unit,
    string LimitText, LimitType LimitType, decimal? Lower, decimal? Upper);
public sealed record StabilityTrend(IReadOnlyList<StabilityTrendPoint> Points, IReadOnlyList<StabilityTrendLimit> Limits);

public sealed class StabilityResultsService(IMicroLimsDbContext db, StabilityAccess access, DataExportAuditService exportAudit)
{
    public Task<IReadOnlyList<StabilityResultGrid>> GetResultsAsync(int protocolId, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
            return await ReadGridAsync(protocolId, ct);
        }, ct);

    public Task<StabilityTrend> GetTrendAsync(int protocolId, string testCode, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
            var grids = await ReadGridAsync(protocolId, ct, testCode);
            var points = TrendPoints(grids).Select(p => p.Point).ToList();
            var limits = await (from set in db.StabilityLimitSets.AsNoTracking()
                                join limit in db.Specifications.AllScopes().AsNoTracking() on (int?)set.Id equals limit.StabilityLimitSetId
                                where set.ProtocolId == protocolId && limit.TestCode == testCode
                                orderby set.Sequence, limit.DisplayOrder, limit.Id
                                select new
                                {
                                    set.Id, set.Sequence, limit.ParameterName, limit.Unit, limit.SpecLimit, limit.LimitType,
                                    limit.LowerLimit, limit.UpperLimit, limit.Target, limit.Tolerance, limit.ToleranceMode
                                }).ToListAsync(ct);
            return new StabilityTrend(points, limits.Select(l =>
            {
                var (lower, upper) = TrendBounds(l.LimitType, l.SpecLimit, l.LowerLimit, l.UpperLimit,
                    l.Target, l.Tolerance, l.ToleranceMode);
                return new StabilityTrendLimit(l.Id, l.Sequence, l.ParameterName, l.Unit, l.SpecLimit, l.LimitType, lower, upper);
            }).ToList());
        }, ct);

    internal static IEnumerable<(string TestCode, StabilityTrendPoint Point)> TrendPoints(IReadOnlyList<StabilityResultGrid> grids) =>
        from grid in grids
        from row in grid.Rows
        from cell in row.Cells
        from value in cell.Values
        where value.NumericValue.HasValue
        select (row.TestCode, new StabilityTrendPoint(grid.Batch, grid.Condition,
            grid.Columns.First(c => c.TimePointId == cell.TimePointId).Months, cell.LimitSetId,
            value.Parameter, value.Unit, value.NumericValue.GetValueOrDefault(), value.ResultStatus));

    public Task<byte[]> ExportCsvAsync(int protocolId, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
            var grids = await ReadGridAsync(protocolId, ct);
            var rows = CsvRows(grids).ToList();
            var bytes = CsvExport.Encode(
                ["Condition", "Batch", "Months", "Pull ID", "Pull status", "Test", "Sample ID", "Limit set",
                    "Parameter", "Reported value", "Unit", "Limit", "Parameter status", "Test status", "OOS number", "OOS under investigation",
                    "Reportable retest signer", "Signed at UTC", "Signature meaning"], rows);
            var oldUser = db.CurrentUserId;
            db.CurrentUserId = actor;
            try
            {
                await exportAudit.LogExportAsync(actor, JsonSerializer.Serialize(new { protocolId }), rows.Count, "StabilityResultsCsv", ct);
            }
            finally
            {
                db.CurrentUserId = oldUser;
            }
            return bytes;
        }, ct);

    internal static IEnumerable<object?[]> CsvRows(IEnumerable<StabilityResultGrid> grids)
    {
        foreach (var grid in grids)
        {
            var columns = grid.Columns.ToDictionary(c => c.TimePointId);
            foreach (var row in grid.Rows)
            foreach (var cell in row.Cells)
            foreach (var value in cell.Values.DefaultIfEmpty())
            {
                var signature = cell.ReportableRetestSignature;
                yield return [grid.Condition, grid.Batch, columns[cell.TimePointId].Months, cell.PullId,
                    cell.PullStatus?.ToString(), row.TestCode, cell.SampleId, cell.LimitSetId,
                    value?.Parameter, value?.Value, value?.Unit, value?.LimitText, value?.ResultStatus, cell.ResultStatus, cell.OosNumber,
                    cell.OosUnderInvestigation, signature?.Signer, signature?.SignedAtUtc,
                    signature is null ? null : ReportVocabulary.SignatureMeaning(signature.Meaning.ToString(), signature.EntityType)];
            }
        }
    }

    internal async Task<IReadOnlyList<StabilityResultGrid>> ReadGridAsync(int protocolId, CancellationToken ct, string? testCode = null)
    {
        var points = await (from study in db.StabilityStudyConditions.AsNoTracking()
                            join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                            join point in db.StabilityTimePoints.AsNoTracking() on study.Id equals point.StudyConditionId
                            where study.ProtocolId == protocolId
                            orderby study.Id, point.Months, point.Id
                            select new Point(point.Id, point.Months, study.Id, condition.Name, study.Pack, study.Orientation, point.IsRemoved))
            .ToListAsync(ct);
        var batches = await db.StabilityBatches.AsNoTracking().Where(b => b.ProtocolId == protocolId).OrderBy(b => b.Id)
            .Select(b => new { b.Id, b.BatchNumber }).ToListAsync(ct);
        var pullRows = await (from placement in db.StabilityPlacements.AsNoTracking()
                              join pull in db.StabilityPulls.AsNoTracking().Current(db.StabilityPulls) on placement.Id equals pull.PlacementId
                              where placement.ProtocolId == protocolId
                              select new PullRow(placement.BatchId, pull.Id, pull.TimePointId, pull.Status, pull.SampleId, pull.LimitSetId))
            .ToListAsync(ct);
        var pulls = pullRows.ToDictionary(p => (p.BatchId, p.PointId));
        var pointIds = points.Select(p => p.Id).ToArray();
        var tests = await (from test in db.StabilityTimePointTests.AsNoTracking()
                           join def in db.TestDefinitions.AsNoTracking() on test.TestCode equals def.Code
                           where pointIds.Contains(test.TimePointId) && (testCode == null || test.TestCode == testCode)
                           orderby test.TestCode
                           select new { test.TimePointId, test.TestCode, def.DisplayName }).ToListAsync(ct);
        var testsByPoint = tests.ToLookup(t => t.TimePointId);
        var sampleIds = pullRows.Where(p => p.SampleId.HasValue).Select(p => p.SampleId.GetValueOrDefault()).Distinct().ToArray();
        var testCodes = tests.Select(t => t.TestCode).Distinct().ToArray();
        var reported = await ReadSampleCellsAsync(sampleIds, testCodes, ct);
        // G89: before it is replaced, a voided sample is shown as voided: no values, no result status, no OOS number.
        var voidedSamples = sampleIds.Length == 0 ? new HashSet<int>()
            : await db.Samples.AsNoTracking().IgnoreQueryFilters().Where(s => sampleIds.Contains(s.Id) && s.Status == SampleStatus.Voided)
                .Select(s => s.Id).ToHashSetAsync(ct);
        var limitSets = pullRows.Select(p => p.LimitSetId).OfType<int>().Distinct().ToArray();
        var specRows = await db.Specifications.AllScopes().AsNoTracking()
            .Where(s => s.StabilityLimitSetId.HasValue && limitSets.Contains(s.StabilityLimitSetId.Value)
                && testCodes.Contains(s.TestCode))
            .OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id)
            .Select(s => new Specification
            {
                StabilityLimitSetId = s.StabilityLimitSetId, TestCode = s.TestCode,
                ParameterName = s.ParameterName, LimitType = s.LimitType, SpecLimit = s.SpecLimit,
                ExpectedResultText = s.ExpectedResultText, ExpectedState = s.ExpectedState,
                SampleQuantity = s.SampleQuantity, SampleQuantityUnit = s.SampleQuantityUnit, Unit = s.Unit,
                Stages = s.Stages.Select(stage => new SpecificationStage
                {
                    StageNumber = stage.StageNumber, StageLabel = stage.StageLabel, AcceptanceCriteriaText = stage.AcceptanceCriteriaText
                }).ToList()
            }).ToListAsync(ct);
        var specByTest = specRows.ToLookup(s => (s.StabilityLimitSetId, s.TestCode));

        var grids = new List<StabilityResultGrid>();
        foreach (var group in points.GroupBy(p => p.StudyConditionId))
        foreach (var batch in batches)
        {
            var included = group.Where(p => !p.IsRemoved || pulls.ContainsKey((batch.Id, p.Id))).ToArray();
            var columns = included.Select(p =>
            {
                var pull = pulls.GetValueOrDefault((batch.Id, p.Id));
                return new StabilityResultColumn(p.Id, p.Months, pull?.Id, pull?.Status);
            }).ToList();
            var rows = included.SelectMany(p => testsByPoint[p.Id]).GroupBy(t => t.TestCode).OrderBy(g => g.Key)
                .Select(g => new StabilityResultRow(g.Key, g.First().DisplayName, g.Select(test =>
                {
                    var pull = pulls.GetValueOrDefault((batch.Id, test.TimePointId));
                    if (pull?.SampleId is int voidedId && voidedSamples.Contains(voidedId))
                        return new StabilityResultCell(test.TimePointId, pull.Id, pull.Status, voidedId, pull.LimitSetId,
                            VoidedStatus, null, false, [], null);
                    var row = pull?.SampleId is int sampleId ? reported.GetValueOrDefault((sampleId, g.Key)) : null;
                    var specs = specByTest[(pull?.LimitSetId, g.Key)].ToList();
                    var values = row?.Values.Select(value => value.LimitText is not null ? value
                        : value with { LimitText = SampleSummaryService.FormatSpecificationsText(value.Parameter is null
                            ? specs : specs.Where(s => s.ParameterName == value.Parameter).ToList()) }).ToList();
                    return new StabilityResultCell(test.TimePointId, pull?.Id, pull?.Status,
                        row?.SampleId ?? pull?.SampleId, pull?.LimitSetId, row?.ResultStatus, row?.OosNumber, row?.IsOpen ?? false,
                        values ?? [], row?.Signature) { OosId = row?.Oos?.Id, OosConclusion = row?.Oos?.Conclusion };
                }).OrderBy(c => columns.FindIndex(p => p.TimePointId == c.TimePointId)).ToList())).ToList();
            var condition = group.First();
            grids.Add(new(batch.Id, batch.BatchNumber, group.Key,
                string.Join(" / ", new[] { condition.Name, condition.Pack, condition.Orientation }.Where(s => !string.IsNullOrWhiteSpace(s))),
                columns, rows));
        }
        return grids;
    }

    private async Task<Dictionary<(int SampleId, string TestCode), SampleCell>> ReadSampleCellsAsync(int[] sampleIds, string[] testCodes,
        CancellationToken ct)
    {
        if (sampleIds.Length == 0 || testCodes.Length == 0) return [];
        var origins = await db.Samples.AsNoTracking().Where(s => sampleIds.Contains(s.Id))
            .Select(EffectiveSampleTestOrders.Projection).ToListAsync(ct);

        var resolved = new List<(Sample Origin, List<TestOrder> Effective, Dictionary<int, ResolvedPlanRetest> Reportable)>(origins.Count);
        foreach (var sample in origins)
        {
            var (effective, _, reportable) = await EffectiveSampleTestOrders.ResolveAsync(db,
                id => db.Samples.AsNoTracking().Where(s => s.OriginSampleId == id).Select(EffectiveSampleTestOrders.Projection),
                sample, ct: ct);
            resolved.Add((sample, effective, reportable));
        }

        var allOrderIds = resolved.SelectMany(r => r.Effective).Select(o => o.Id).Distinct().ToArray();
        var oosRows = allOrderIds.Length == 0
            ? []
            : await (from link in db.OosInvestigationResults.AsNoTracking()
                     join investigation in db.OosInvestigations.AsNoTracking() on link.InvestigationId equals investigation.Id
                     where allOrderIds.Contains(link.TestOrderId) && investigation.Kind == OosInvestigationKind.Oos
                     orderby investigation.Id descending
                     select new OosRow(link.TestOrderId, investigation.Id, investigation.Number, investigation.Status,
                         investigation.Conclusion, link.IsInvalidated)).ToListAsync(ct);
        var oosByOrder = oosRows.ToLookup(r => r.OrderId);

        var approvedOrderIds = allOrderIds.Length == 0
            ? new HashSet<int>()
            : await db.TestOrders.AsNoTracking()
                .Where(o => allOrderIds.Contains(o.Id)
                    && !o.IsSuperseded
                    && !db.OosInvestigationResults.Any(r => r.TestOrderId == o.Id && r.IsInvalidated)
                    && o.Sample != null && o.Sample.Status != SampleStatus.Cancelled && o.Sample.Status != SampleStatus.Voided
                    && o.Status == ApprovalStatus.Approved
                    && (o.Sample.SectionSignoffs.Any(s => s.SectionId == o.SectionId && s.Status == SectionSignoffStatus.Approved)
                        || (o.Sample.Status == SampleStatus.Approved && !o.Sample.SectionSignoffs.Any())))
                .Select(o => o.Id)
                .ToHashSetAsync(ct);

        var retestSampleIds = resolved.SelectMany(r => r.Effective).Select(o => o.SampleId).Distinct().ToArray();
        var voidedRetests = await db.Samples.AsNoTracking().IgnoreQueryFilters()
            .Where(s => retestSampleIds.Contains(s.Id) && s.Status == SampleStatus.Voided).Select(s => s.Id).ToHashSetAsync(ct);
        var selections = new List<OrderSelection>();
        foreach (var (sample, effective, reportable) in resolved)
        {
            foreach (var order in sample.TestOrders.Where(o => testCodes.Contains(o.TestCode)))
            {
                var originOos = oosByOrder[order.Id].FirstOrDefault(r => r.IsOpen) ?? oosByOrder[order.Id].FirstOrDefault();
                if (!order.IsSuperseded && originOos?.IsInvalidated != true)
                {
                    if (originOos?.IsOpen == true)
                        selections.Add(new(sample.Id, order.TestCode, order.Id, sample.Id, originOos, null, true, UnderInvestigation));
                    else if (originOos?.Conclusion == OosConclusion.Confirmed)
                        selections.Add(new(sample.Id, order.TestCode, order.Id, sample.Id, originOos, null, false, nameof(ResultStatus.OutOfSpecification)));
                    else if (approvedOrderIds.Contains(order.Id))
                        selections.Add(new(sample.Id, order.TestCode, order.Id, sample.Id, null, null, false, null));
                    else
                        selections.Add(new(sample.Id, order.TestCode, null, sample.Id, null, null, false, null));
                    continue;
                }

                if (originOos?.IsOpen == true)
                {
                    selections.Add(new(sample.Id, order.TestCode, null, sample.Id, originOos, null, true, UnderInvestigation));
                    continue;
                }

                // G89: the same selection the "retest sample was voided" rule uses (StabilityRetests).
                var candidates = StabilityRetests.Candidates(order, originOos is not null, effective, reportable);

                if (candidates.Count == 0)
                {
                    selections.Add(new(sample.Id, order.TestCode, null, sample.Id, originOos, null, false, RetestPending));
                    continue;
                }

                foreach (var replacement in candidates)
                {
                    var plan = reportable.GetValueOrDefault(replacement.Id);
                    // M6: a voided retest is shown as voided, without its own investigation number.
                    if (voidedRetests.Contains(replacement.SampleId))
                    {
                        selections.Add(new(sample.Id, order.TestCode, null, replacement.SampleId, null, plan, false, VoidedStatus));
                        continue;
                    }
                    var repOos = oosByOrder[replacement.Id].FirstOrDefault(r => r.IsOpen) ?? oosByOrder[replacement.Id].FirstOrDefault();
                    if (repOos is not null)
                    {
                        if (repOos.IsInvalidated)
                            selections.Add(new(sample.Id, order.TestCode, null, replacement.SampleId, repOos, plan, repOos.IsOpen,
                                repOos.IsOpen ? UnderInvestigation : RetestPending));
                        else if (repOos.IsOpen)
                            selections.Add(new(sample.Id, order.TestCode, replacement.Id, replacement.SampleId, repOos, plan, true, UnderInvestigation));
                        else if (repOos.Conclusion == OosConclusion.Confirmed)
                            selections.Add(new(sample.Id, order.TestCode, replacement.Id, replacement.SampleId, repOos, plan, false, nameof(ResultStatus.OutOfSpecification)));
                        else
                            selections.Add(new(sample.Id, order.TestCode, null, replacement.SampleId, repOos, plan, false, RetestPending));
                    }
                    else if (approvedOrderIds.Contains(replacement.Id))
                    {
                        selections.Add(new(sample.Id, order.TestCode, replacement.Id, replacement.SampleId, originOos, plan, false, null));
                    }
                    else
                    {
                        selections.Add(new(sample.Id, order.TestCode, null, replacement.SampleId, originOos, plan, false, RetestPending));
                    }
                }
            }
        }

        var selectedOrderIds = selections.Select(s => s.OrderId).OfType<int>().Distinct().ToArray();
        var projected = selectedOrderIds.Length == 0
            ? new Dictionary<int, DTOs.TestOrderSummaryDetailDto>()
            : (await SampleReportResultProjection.ProjectReportOrders(db, db.TestOrders.AsNoTracking()
                    .Where(o => selectedOrderIds.Contains(o.Id)
                        && !o.IsSuperseded
                        && !db.OosInvestigationResults.Any(r => r.TestOrderId == o.Id && r.IsInvalidated)
                        && o.Sample != null && o.Sample.Status != SampleStatus.Cancelled && o.Sample.Status != SampleStatus.Voided))
                .ToListAsync(ct)).ToDictionary(o => o.OrderId, o => o.ToReportOrder());
        var signatureIds = selections.Select(s => s.Plan?.SignatureId).OfType<int>().Distinct().ToArray();
        var signatures = signatureIds.Length == 0
            ? new Dictionary<int, StabilitySignature>()
            : await db.ElectronicSignatures.AsNoTracking().Where(s => signatureIds.Contains(s.Id))
                .Select(s => new StabilitySignature(s.Id, s.EntityType, s.EntityId, s.UserFullNameSnapshot, s.SignedAt,
                    s.MeaningOfSignature, s.Comment)).ToDictionaryAsync(s => s.Id, ct);

        return selections.GroupBy(s => (s.OriginId, s.TestCode)).ToDictionary(g => g.Key, g =>
        {
            var selection = g.Select(s => (Selection: s, Order: s.OrderId is int id ? projected.GetValueOrDefault(id) : null))
                .OrderByDescending(x => x.Order is not null && TestOrderConformance.Overall(x.Order) != ResultConformance.Conforms)
                .ThenByDescending(x => x.Order is not null)
                .First();
            var values = selection.Order is null ? [] : Values(selection.Order);
            var status = CellResultStatus(selection.Order, values, selection.Selection.ForceStatus);
            return new SampleCell(selection.Selection.SampleId, status, selection.Selection.Oos?.Number, selection.Selection.IsOpen,
                values, selection.Selection.Plan?.SignatureId is int sig ? signatures.GetValueOrDefault(sig) : null, selection.Selection.Oos);
        });
    }

    internal const string VoidedStatus = "Voided";
    internal const string UnderInvestigation = "OosUnderInvestigation";
    internal const string RetestPending = "RetestPending";

    internal static string? ConformanceStatus(ResultConformance conformance) => conformance switch
    {
        ResultConformance.Conforms => nameof(ResultStatus.WithinLimits),
        ResultConformance.DoesNotConform => nameof(ResultStatus.OutOfSpecification),
        ResultConformance.LimitsNotConfigured => nameof(ResultStatus.LimitsNotConfigured),
        ResultConformance.NoResult => null,
        _ => null
    };

    internal static string? CellResultStatus(DTOs.TestOrderSummaryDetailDto? order,
        IReadOnlyList<StabilityReportedValue> values, string? forceStatus) =>
        forceStatus
        ?? (values.Count == 1 ? values[0].ResultStatus
            : order is not null && values.Count > 1 ? ConformanceStatus(TestOrderConformance.Overall(order)) : null);

    internal static IReadOnlyList<StabilityReportedValue> Values(DTOs.TestOrderSummaryDetailDto dto)
    {
        var parameterResults = dto.Analysis?.ParameterResults;
        var usesParameters = parameterResults is not null && !TestOrderConformance.UsesLocationResults(dto.Locations.Count, parameterResults.Count > 0);
        var isDetectionTest = dto.BiochemicalResults.Any(b => b.OrganismDetected is not null) || dto.PathogenObservations.Count > 0;
        var index = 0;
        return TestOrderConformance.Outcomes(dto, (status, value, unit, limit) =>
        {
            var parameter = usesParameters ? parameterResults?.ElementAtOrDefault(index++) : null;
            return new StabilityReportedValue(parameter?.ParameterName, value, unit, limit,
                status?.ToString(), ParseNumber(value, unit));
        }, (outcome, value) => new StabilityReportedValue(null, value, null, null,
            isDetectionTest
                ? (outcome == ResultConformance.DoesNotConform ? nameof(ResultStatus.Detected) : nameof(ResultStatus.Absent))
                : ConformanceStatus(outcome),
            ParseNumber(value))).Where(v => !string.IsNullOrWhiteSpace(v.Value)).ToList();
    }

    private static decimal? ParseNumber(string? value, string? unit = null)
    {
        if (!string.IsNullOrWhiteSpace(unit) && value?.EndsWith(unit, StringComparison.Ordinal) == true)
            value = value[..^unit.Length];
        return decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) ? number : null;
    }

    internal static (decimal? Lower, decimal? Upper) TrendBounds(LimitType type, string? text, decimal? lower,
        decimal? upper, decimal? target, decimal? tolerance, ToleranceMode? toleranceMode)
    {
        if (type == LimitType.TargetWithTolerance && target is decimal value && tolerance is decimal allowance)
            return SpecificationEvaluator.TargetBounds(value, allowance, toleranceMode);
        if (type == LimitType.CountTiered)
        {
            var parsed = SpecLimitParser.Parse(text);
            return (parsed.Min, parsed.Max);
        }
        return (lower, upper);
    }

    private sealed record Point(int Id, int Months, int StudyConditionId, string Name, string Pack, string? Orientation, bool IsRemoved);
    private sealed record PullRow(int BatchId, int Id, int PointId, StabilityPullStatus Status, int? SampleId, int? LimitSetId);
    private sealed record OosRow(int OrderId, int Id, string Number, OosInvestigationStatus Status, OosConclusion? Conclusion, bool IsInvalidated)
    {
        public bool IsOpen => Status != OosInvestigationStatus.Concluded;
    }
    private sealed record OrderSelection(int OriginId, string TestCode, int? OrderId, int SampleId, OosRow? Oos,
        ResolvedPlanRetest? Plan, bool IsOpen, string? ForceStatus);
    private sealed record SampleCell(int SampleId, string? ResultStatus, string? OosNumber, bool IsOpen, IReadOnlyList<StabilityReportedValue> Values,
        StabilitySignature? Signature, OosRow? Oos);
}
