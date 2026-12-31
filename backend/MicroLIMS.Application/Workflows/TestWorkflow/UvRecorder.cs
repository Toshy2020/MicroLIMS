using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Application.Workflows;

// UV spectrophotometry (raw-material STMs): a signed absorbance result stored as TestAnalysis +
// ParameterResult, like titration and gravimetric. The method constants (A1%, total volume, standard
// volume) come from the Test Master and are copied into each result's CalculationJson, so later edits
// never change a signed result. Dried / anhydrous basis reads the sample's own LOD / water result.
public sealed class UvRecorder : TestWorkflowSupport
{
    public const string EngineVersion = "uv-1";

    public const decimal MinWavelengthNm = 190m;
    public const decimal MaxWavelengthNm = 1100m;
    public const decimal MaxAbsorbance = 5m;

    private static readonly ResultBasis?[] AllowedBases =
        { null, ResultBasis.PercentAsIs, ResultBasis.PercentDriedBasis, ResultBasis.PercentAnhydrousBasis };

    public UvRecorder(TestWorkflowDependencies deps) : base(deps) { }

    public Task<TestWorkflowResult> RecordUvResultAsync(
        int testOrderId, UvPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => RecordCoreAsync(testOrderId, payload, userId, ipAddress, cancellationToken));

    private async Task<TestWorkflowResult> RecordCoreAsync(int testOrderId, UvPayload p, int userId, string? ipAddress, CancellationToken cancellationToken)
    {
        var parameters = p.Parameters ?? new List<UvParameterInput>();
        // checked before anything is loaded: a request that omits the id arrives as 0
        if (!(p.EquipmentId > 0))
            throw new BusinessRuleException(MessageCodes.UvEquipmentRequired, "Select the spectrophotometer used.");
        var (order, t, specById, analysedAtUtc) = await ValidateTestAnalysisOrderAsync(
            testOrderId, p.AnalysedAt, p.EquipmentId, parameters.Select(x => x.SpecificationId).ToList(),
            p.Password, WorkflowType.UvSpectrophotometry, userId, cancellationToken: cancellationToken);
        using var recording = await RequireCompetentAsync(userId, order.Id, cancellationToken);
        await CaptureSopRevisionAsync(order, userId, cancellationToken);

        // ---- test constants (old rows are read defensively; the Test Master refuses these on save) ----
        if (t.EquationType != EquationType.UvSpectrophotometry)
            throw new BusinessRuleException(MessageCodes.UvInvalidEquationType, "Test definition equation type must be UvSpectrophotometry.");
        var mode = t.UvCalculationMode ?? throw new BusinessRuleException(MessageCodes.UvCalculationModeRequired, "A UV test needs a calculation mode.");
        if (!t.ReplicateCount.HasValue || t.ReplicateCount.Value < 1 || t.ReplicateCount.Value > 30)
            throw new BusinessRuleException(MessageCodes.UvInvalidReplicateCount, "Test definition does not have a valid replicate count (1-30).");
        int replicateCount = t.ReplicateCount.Value;

        bool limitMode = mode == UvCalculationMode.AbsorbanceLimit;
        bool standardMode = mode == UvCalculationMode.StandardComparison;
        decimal? a1 = null, volume = null, stdVolume = null;
        if (mode == UvCalculationMode.SpecificAbsorbanceAssay)
        {
            if (!(t.UvSpecificAbsorbance > 0m)) throw new BusinessRuleException(MessageCodes.UvSpecificAbsorbanceRequired, "This UV mode needs a specific absorbance above 0.");
            a1 = t.UvSpecificAbsorbance;
        }
        if (!limitMode)
        {
            if (!(t.UvTotalVolumeMl > 0m)) throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
            volume = t.UvTotalVolumeMl;
        }
        if (standardMode)
        {
            if (!(t.UvStandardVolumeMl > 0m)) throw new BusinessRuleException(MessageCodes.UvStandardVolumeRequired, "A UV test against a standard needs a standard volume above 0.");
            stdVolume = t.UvStandardVolumeMl;
            if (!t.UvStandardEntryId.HasValue) throw new BusinessRuleException(MessageCodes.UvStandardMaterialNotConfigured, "A UV assay against standard needs its standard material set in Test Master.");
        }

        // ---- request shape ----
        var equipmentType = await _db.Equipment.Where(e => e.Id == p.EquipmentId.Value).Select(e => e.Type).FirstAsync();
        if (equipmentType is not (EquipmentType.UvVis or EquipmentType.Other))
            throw new BusinessRuleException(MessageCodes.UvEquipmentNotSpectrophotometer, "The selected equipment is not a UV spectrophotometer.");

        if (standardMode && parameters.Count > 1)
            throw new BusinessRuleException(MessageCodes.UvStandardModeSingleParameter, "A UV test against a standard takes one parameter.");

        var usedReadingIds = new HashSet<int>();
        var pendingUses = new List<(int ReadingId, string TargetEntity, int TargetId, string FieldKey)>();
        var resolvedRepWeights = new Dictionary<(int ParamIndex, int RepIndex), (decimal WeightG, ValueProvenance? Provenance)>();

        for (int pIdx = 0; pIdx < parameters.Count; pIdx++)
        {
            var param = parameters[pIdx];
            if (param.WavelengthNm < MinWavelengthNm || param.WavelengthNm > MaxWavelengthNm)
                throw new BusinessRuleException(
                    MessageCodes.UvWavelengthOutOfRange,
                    $"Wavelength must be between {MinWavelengthNm:0} and {MaxWavelengthNm:0} nm.",
                    new Dictionary<string, string>
                    {
                        ["min"] = MinWavelengthNm.ToString("0", CultureInfo.InvariantCulture),
                        ["max"] = MaxWavelengthNm.ToString("0", CultureInfo.InvariantCulture),
                    });
            if (param.Replicates == null || param.Replicates.Count != replicateCount)
                throw new BusinessRuleException(
                    MessageCodes.UvReplicateCountMismatch,
                    $"Each parameter must have exactly {replicateCount} replicate(s).",
                    new Dictionary<string, string> { ["count"] = replicateCount.ToString(CultureInfo.InvariantCulture) });

            for (int i = 0; i < param.Replicates.Count; i++)
            {
                var rep = param.Replicates[i];
                if (rep.Absorbance is not { } absorbance)
                    throw new BusinessRuleException(MessageCodes.UvReplicateAbsorbanceRequired, "Enter the absorbance for every replicate.");
                bool aboveZero = limitMode ? absorbance >= 0m : absorbance > 0m;
                if (!aboveZero || absorbance > MaxAbsorbance)
                {
                    var code = limitMode ? MessageCodes.UvAbsorbanceRangeFromZero : MessageCodes.UvAbsorbanceRangeAboveZero;
                    throw new BusinessRuleException(code, limitMode
                        ? "Absorbance must be at least 0 and at most 5."
                        : "Absorbance must be above 0 and at most 5.");
                }
                if (limitMode)
                {
                    if (rep.WeightG.HasValue || rep.WeightCapture is not null)
                        throw new BusinessRuleException(
                            MessageCodes.UvReplicateWeightNotUsed,
                            $"Replicate {i + 1}: a sample weight is not used in an absorbance limit test.",
                            new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
                }
                else
                {
                    if (rep.WeightCapture is null && !rep.WeightG.HasValue
                        && (_capturedValues is null || !await _capturedValues.IsFieldConnectedAsync(InstrumentReadingKind.Weight, order.SectionId, cancellationToken)))
                    {
                        throw new BusinessRuleException(
                            MessageCodes.UvReplicateWeightPositive,
                            $"Replicate {i + 1}: sample weight must be above 0 g.",
                            new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
                    }

                    var (resolvedW, repProv, repReadingId) = await ResolveCapturedWeightWithoutUseAsync(
                        rep.WeightCapture, rep.WeightG, "g", order.SectionId, usedReadingIds, cancellationToken);
                    if (!(resolvedW > 0m))
                        throw new BusinessRuleException(
                            MessageCodes.UvReplicateWeightPositive,
                            $"Replicate {i + 1}: sample weight must be above 0 g.",
                            new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
                    resolvedRepWeights[(pIdx, i)] = (resolvedW, repProv);
                    if (repReadingId.HasValue)
                        pendingUses.Add((repReadingId.Value, nameof(TestOrder), order.Id, $"Uv.Param[{pIdx}].Replicate[{i}].WeightG"));
                }
            }

            if (limitMode)
            {
                if (!(param.ReferenceAbsorbance > 0m) || param.ReferenceAbsorbance > MaxAbsorbance)
                    throw new BusinessRuleException(MessageCodes.UvReferenceAbsorbanceRequired, "A reference absorbance above 0 and at most 5 is required for each parameter.");
            }
            else if (param.ReferenceAbsorbance.HasValue)
                throw new BusinessRuleException(MessageCodes.UvReferenceAbsorbanceNotUsed, "A reference absorbance is only used in an absorbance limit test.");
        }

        decimal? resolvedStandardWeightG = null;
        ValueProvenance? standardWeightProvenance = null;
        if (standardMode)
        {
            if (!p.StandardMaterialId.HasValue) throw new BusinessRuleException(MessageCodes.UvStandardLotRequired, "Select the standard lot.");
            if (p.StandardWeightCapture is null && !p.StandardWeightG.HasValue
                && (_capturedValues is null || !await _capturedValues.IsFieldConnectedAsync(InstrumentReadingKind.Weight, order.SectionId, cancellationToken)))
            {
                throw new BusinessRuleException(MessageCodes.UvStandardWeightPositive, "Standard weight must be above 0 g.");
            }
            var (stdW, stdProv, stdReadingId) = await ResolveCapturedWeightWithoutUseAsync(
                p.StandardWeightCapture, p.StandardWeightG, "g", order.SectionId, usedReadingIds, cancellationToken);
            if (!(stdW > 0m)) throw new BusinessRuleException(MessageCodes.UvStandardWeightPositive, "Standard weight must be above 0 g.");
            resolvedStandardWeightG = stdW;
            standardWeightProvenance = stdProv;
            if (stdReadingId.HasValue)
                pendingUses.Add((stdReadingId.Value, nameof(TestOrder), order.Id, "Uv.StandardWeightG"));
            if (!(p.StandardAbsorbance > 0m) || p.StandardAbsorbance > MaxAbsorbance)
                throw new BusinessRuleException(MessageCodes.UvStandardAbsorbanceRange, "Standard absorbance must be above 0 and at most 5.");
        }
        else if (p.StandardMaterialId.HasValue || p.StandardWeightG.HasValue || p.StandardWeightCapture is not null || p.StandardAbsorbance.HasValue)
            throw new BusinessRuleException(MessageCodes.UvStandardNotUsed, "A standard is only used when the test compares against a standard.");

        // ---- specifications ----
        var specs = specById.Values.OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id).ToList();
        foreach (var s in specs)
        {
            if (s.HplcMethodAnalyteId.HasValue || s.IcpTestElementId.HasValue || s.RelatedSubstanceRow.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.UvSpecNotAllowed,
                    $"Specification '{s.ParameterName}' cannot be used by a UV test.",
                    new Dictionary<string, string> { ["parameter"] = s.ParameterName });
            if (!AllowedBases.Contains(s.ResultBasis))
                throw new BusinessRuleException(
                    MessageCodes.UvSpecInvalidResultBasis,
                    $"Specification '{s.ParameterName}' has no valid UV result basis.",
                    new Dictionary<string, string> { ["parameter"] = s.ParameterName });
            if (limitMode)
            {
                if (s.LimitType != LimitType.Qualitative)
                    throw new BusinessRuleException(
                        MessageCodes.UvSpecMustBeQualitative,
                        $"Specification '{s.ParameterName}' must have the Qualitative limit type for an absorbance limit test.",
                        new Dictionary<string, string> { ["parameter"] = s.ParameterName });
                if (s.ResultBasis.HasValue)
                    throw new BusinessRuleException(
                        MessageCodes.UvSpecBasisNotUsedInLimitTest,
                        $"Specification '{s.ParameterName}': a result basis is not used in an absorbance limit test.",
                        new Dictionary<string, string> { ["parameter"] = s.ParameterName });
            }
            else if (s.LimitType is not (LimitType.Range or LimitType.NotMoreThan or LimitType.NotLessThan))
                throw new BusinessRuleException(
                    MessageCodes.UvSpecMustBeNumericLimit,
                    $"Specification '{s.ParameterName}' must have a Range, NotMoreThan or NotLessThan limit.",
                    new Dictionary<string, string> { ["parameter"] = s.ParameterName });
        }

        var moistureRole = SampleMoistureResolver.NeededRole(specs.Select(s => s.ResultBasis), "UV test");
        SampleMoisture? moisture = null;
        if (moistureRole != MoistureRole.None)
        {
            var code = moistureRole == MoistureRole.LossOnDrying
                ? MessageCodes.TitrationMoistureLossOnDryingRequired
                : MessageCodes.TitrationMoistureWaterRequired;
            moisture = await new SampleMoistureResolver(_db).ResolveLockedAsync(order.SampleId, moistureRole)
                ?? throw new BusinessRuleException(code, SampleMoistureResolver.MissingMessage(moistureRole));
        }

        // ---- standard lot: the same usability rules as the standards picker, enforced at record time ----
        Material? lot = null;
        if (standardMode)
        {
            lot = await _db.Materials.FirstOrDefaultAsync(m => m.Id == p.StandardMaterialId!.Value)
                ?? throw new BusinessRuleException(MessageCodes.TitrationStandardMaterialNotFound, "Standard material not found.");
            if (lot.MaterialMasterEntryId != t.UvStandardEntryId)
            {
                var entryName = await _db.MaterialMasterEntries.Where(e => e.Id == t.UvStandardEntryId).Select(e => e.Name).FirstAsync();
                throw new BusinessRuleException(
                    MessageCodes.UvStandardLotWrongEntry,
                    $"Standard lot {lot.LotLabel} is not a lot of {entryName}.",
                    new Dictionary<string, string> { ["lot"] = lot.LotLabel, ["entryName"] = entryName });
            }
            var accessible = await _sectionScope.GetMemberSectionIdsAsync(userId);
            if (accessible != null && !accessible.Contains(lot.SectionId))
                throw new BusinessRuleException(
                    MessageCodes.UvStandardLotWrongLab,
                    $"Standard lot {lot.LotLabel} belongs to another laboratory.",
                    new Dictionary<string, string> { ["lot"] = lot.LotLabel });
            if (lot.MaterialType is not (MaterialType.ReferenceStandard or MaterialType.WorkingStandard))
                throw new BusinessRuleException(MessageCodes.TitrationStandardLotInvalidType, "The standard lot must be a reference standard or an approved working standard.");
            if (lot.ExpiryDate.HasValue && DateOnly.FromDateTime(lot.ExpiryDate.Value) < _clock.LabToday)
                throw new BusinessRuleException(
                    MessageCodes.UvStandardLotExpired,
                    $"Standard lot {lot.LotLabel} expired on {lot.ExpiryDate:yyyy-MM-dd}.",
                    new Dictionary<string, string>
                    {
                        ["lot"] = lot.LotLabel,
                        ["date"] = lot.ExpiryDate.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    });
            if (lot.QuantityRemaining <= 0m)
                throw new BusinessRuleException(
                    MessageCodes.UvStandardLotNoStock,
                    $"Standard lot {lot.LotLabel} has no stock left.",
                    new Dictionary<string, string> { ["lot"] = lot.LotLabel });
            if (!(lot.Purity > 0m))
                throw new BusinessRuleException(
                    MessageCodes.TitrationStandardLotNoPurity,
                    $"Standard lot {lot.LotLabel} has no purity recorded.",
                    new Dictionary<string, string> { ["lot"] = lot.LotLabel });
            if (!lot.MoisturePercent.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.UvStandardLotNoMoisture,
                    $"Standard lot {lot.LotLabel}: the standard values are incomplete (no moisture value recorded).",
                    new Dictionary<string, string> { ["lot"] = lot.LotLabel });
        }

        // ---- one ParameterResult per specification ----
        var paramIndexBySpec = parameters.Select((x, idx) => (x.SpecificationId, idx)).ToDictionary(x => x.SpecificationId, x => x.idx);
        var inputBySpec = parameters.ToDictionary(x => x.SpecificationId);
        var parameterResults = new List<ParameterResult>();
        foreach (var spec in specs)
        {
            var input = inputBySpec[spec.Id];
            var pIdx = paramIndexBySpec[spec.Id];
            var values = new List<decimal>();
            for (int i = 0; i < input.Replicates.Count; i++)
            {
                var rep = input.Replicates[i];
                decimal? repWeightG = limitMode ? null : resolvedRepWeights[(pIdx, i)].WeightG;
                values.Add(mode switch
                {
                    UvCalculationMode.SpecificAbsorbanceAssay => UvCalculator.SpecificAbsorbanceAssay(rep.Absorbance!.Value, volume!.Value, a1!.Value, repWeightG!.Value),
                    UvCalculationMode.SpecificAbsorbanceValue => UvCalculator.SpecificAbsorbanceValue(rep.Absorbance!.Value, volume!.Value, repWeightG!.Value),
                    UvCalculationMode.StandardComparison => UvCalculator.StandardComparison(
                        rep.Absorbance!.Value, p.StandardAbsorbance!.Value, resolvedStandardWeightG!.Value, stdVolume!.Value, volume!.Value,
                        repWeightG!.Value, lot!.Purity!.Value, lot.MoisturePercent!.Value),
                    _ => rep.Absorbance!.Value,
                });
            }
            decimal asIs = values.Average();

            decimal reported;
            string display;
            ResultStatus status;
            decimal? moistureUsed = null;
            if (limitMode)
            {
                // The reported value is the mean, but every replicate is judged on its own unrounded reading:
                // a failing replicate must not be masked by the mean.
                reported = Math.Round(asIs, 3, MidpointRounding.AwayFromZero);
                display = $"{reported.ToString("0.000", CultureInfo.InvariantCulture)} {(string.IsNullOrWhiteSpace(spec.Unit) ? "AU" : spec.Unit.Trim())}";
                status = values.All(v => UvCalculator.WithinReference(v, input.ReferenceAbsorbance!.Value))
                    ? ResultStatus.WithinLimits : ResultStatus.OutOfSpecification;
            }
            else
            {
                if (spec.ResultBasis is ResultBasis.PercentDriedBasis or ResultBasis.PercentAnhydrousBasis) moistureUsed = moisture!.Percent;
                int decimals = Math.Max(2, new[] { spec.LowerLimit, spec.UpperLimit }
                    .Where(x => x.HasValue).Select(x => MeasurementCalculator.GetSpecDecimalPlaces(x!.Value)).DefaultIfEmpty(0).Max());
                reported = Math.Round(HplcAssayCalculator.ApplyBasis(asIs, spec.ResultBasis, moistureUsed), decimals, MidpointRounding.AwayFromZero);
                display = GravimetricCalculator.FormatReportedDisplay(reported, spec);
                // the helper defaults an empty unit to "%", which a specific absorbance does not have
                if (mode == UvCalculationMode.SpecificAbsorbanceValue && string.IsNullOrWhiteSpace(spec.Unit) && display.EndsWith(" %"))
                    display = display[..^2];
                status = SpecificationEvaluator.Evaluate(spec, reported);
            }

            var pr = new ParameterResult
            {
                TestOrderId = order.Id,
                SpecificationId = spec.Id,
                ParameterName = spec.ParameterName,
                ReportedValue = reported,
                ReportedDisplay = display,
                // a limit test's spec is a sentence, and the CoA appends this unit to it; the reading keeps its AU
                Unit = limitMode ? null : spec.Unit,
                SpecLimit = !string.IsNullOrWhiteSpace(spec.SpecLimit) ? spec.SpecLimit : SpecificationService.BuildCanonicalSpecLimit(spec),
                ResultBasis = spec.ResultBasis,
                ComparisonStatus = status,
                CalculationJson = JsonSerializer.Serialize(new
                {
                    engineVersion = EngineVersion,
                    quantity = "Uv",
                    mode = mode.ToString(),
                    wavelengthNm = input.WavelengthNm,
                    totalVolumeMl = volume,
                    specificAbsorbance = a1,
                    standard = lot == null ? null : new
                    {
                        lotId = lot.Id, code = lot.LotLabel, purityPercent = lot.Purity, moisturePercent = lot.MoisturePercent,
                        weightG = resolvedStandardWeightG,
                        weightProvenance = CapturedValueMapper.ToDto(standardWeightProvenance),
                        absorbance = p.StandardAbsorbance, volumeMl = stdVolume,
                    },
                    referenceAbsorbance = input.ReferenceAbsorbance,
                    resultBasis = spec.ResultBasis?.ToString(),
                    asIsValue = asIs,
                    moisturePercent = moistureUsed,
                    replicates = input.Replicates.Select((r, i) => new
                    {
                        replicateNo = i + 1,
                        weightG = limitMode ? r.WeightG : resolvedRepWeights[(pIdx, i)].WeightG,
                        weightProvenance = limitMode ? null : CapturedValueMapper.ToDto(resolvedRepWeights[(pIdx, i)].Provenance),
                        absorbance = r.Absorbance,
                        value = values[i]
                    }),
                    reportedValue = reported,
                }, SnapshotJson.Options),
                IsActive = true,
            };
            for (int i = 0; i < values.Count; i++)
                pr.Readings.Add(new ResultReading
                {
                    Kind = ReadingKind.Absorbance, Index = i + 1,
                    Value1 = limitMode ? input.Replicates[i].WeightG : resolvedRepWeights[(pIdx, i)].WeightG,
                    Value2 = input.Replicates[i].Absorbance!.Value, Value3 = input.WavelengthNm,
                    ComputedValue = values[i],
                });
            parameterResults.Add(pr);
        }

        // The cascade (SampleReviewService.FindDependentAssaysAsync) finds this entry by parameterResultId.
        string? conditionsJson = moisture == null ? null : JsonSerializer.Serialize(new
        {
            moisture = new
            {
                parameterResultId = moisture.ParameterResultId,
                testOrderId = moisture.TestOrderId,
                percent = moisture.Percent,
                role = moisture.Role.ToString(),
                testCode = moisture.TestCode,
            }
        }, SnapshotJson.Options);

        var result = await PersistTestAnalysisAndFinalizeAsync(
            order, WorkflowType.UvSpectrophotometry, p.EquipmentId, analysedAtUtc, conditionsJson, parameterResults,
            ResultType.Numeric, p.Password, p.Comment, "UV spectrophotometry", userId, ipAddress);

        await RecordCapturedReadingUsesAsync(pendingUses, userId, cancellationToken);
        return result;
    }
}
