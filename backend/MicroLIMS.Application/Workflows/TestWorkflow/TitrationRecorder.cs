using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Workflows;

public record TitrationStandardInput(int MaterialId, decimal WeightMg, decimal TitreMl, CapturedValueInput? WeightCapture = null);
public record TitrationReplicateInput(decimal SampleWeightMg, decimal TitrantVolumeMl, CapturedValueInput? WeightCapture = null);

public record TitrationPayload(
    DateTime AnalysedAt,
    int? EquipmentId,
    int TitrantPreparationId,
    int? ExcessPreparationId,
    decimal? BlankVolumeMl,
    decimal? TitrationTemperatureC,
    decimal? LossOnDryingPercent,
    decimal? AverageUnitWeightMg,
    List<TitrationStandardInput>? Standards,
    List<int> SpecificationIds,
    List<TitrationReplicateInput> Replicates,
    string Password,
    string? Comment,
    bool? DueTitrantAcknowledged = null,
    string? DueTitrantJustification = null);

// Titration assay (spec 2026-10-03, sections 4-5 and amendments). Server-side rules
// and calculation; the frontend preview is display only.
public sealed class TitrationRecorder : TestWorkflowSupport
{
    public const string EngineVersion = "titration-1";

    public static List<string> WarningsOf(TitrantPreparationOption main, TitrantPreparationOption? excess) =>
        new[] { main.Warning, excess?.Warning }.Where(w => w != null).Select(w => w!).ToList();

    private static readonly ResultBasis[] NeedUnitWeight = { ResultBasis.PercentLabelClaim, ResultBasis.MgPerUnit };

    public TitrationRecorder(TestWorkflowDependencies deps) : base(deps) { }

    public Task<TestWorkflowResult> RecordTitrationResultAsync(
        int testOrderId, TitrationPayload payload, int userId, string? ipAddress = null, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => RecordCoreAsync(testOrderId, payload, userId, ipAddress, cancellationToken));

    private async Task<TestWorkflowResult> RecordCoreAsync(int testOrderId, TitrationPayload p, int userId, string? ipAddress, CancellationToken cancellationToken)
    {
        var (order, t, specById, analysedAtUtc) = await ValidateTestAnalysisOrderAsync(
            testOrderId, p.AnalysedAt, p.EquipmentId, p.SpecificationIds, p.Password, WorkflowType.Titration, userId, cancellationToken: cancellationToken);
        using var recording = await RequireCompetentAsync(userId, order.Id, cancellationToken);
        await CaptureSopRevisionAsync(order, userId, cancellationToken);

        var cfg = TitrationConfig.From(t);
        bool residual = cfg.Mode == TitrationMode.Residual;
        bool relative = cfg.Calculation == TitrationCalculation.Relative;
        bool kf = cfg.Type == TitrationType.KarlFischer;
        var nowUtc = _clock.UtcNow.UtcDateTime;
        var today = _clock.LabToday;

        // ---- request shape ----
        if (p.Replicates == null || p.Replicates.Count != cfg.ReplicateCount)
            throw new BusinessRuleException(
                MessageCodes.TitrationExactReplicateCountRequired,
                $"Exactly {cfg.ReplicateCount} replicate(s) are required.",
                new Dictionary<string, string> { ["count"] = cfg.ReplicateCount.ToString(CultureInfo.InvariantCulture) });

        var usedReadingIds = new HashSet<int>();
        var pendingUses = new List<(int ReadingId, string TargetEntity, int TargetId, string FieldKey)>();
        var resolvedReplicates = new List<(decimal SampleWeightMg, ValueProvenance? Provenance)>(p.Replicates.Count);
        for (int i = 0; i < p.Replicates.Count; i++)
        {
            var rep = p.Replicates[i];
            var (resolvedWeight, repProvenance, repReadingId) = await ResolveCapturedWeightWithoutUseAsync(
                rep.WeightCapture,
                rep.SampleWeightMg > 0m ? rep.SampleWeightMg : null,
                "mg",
                order.SectionId,
                usedReadingIds,
                cancellationToken);
            if (resolvedWeight <= 0m)
                throw new BusinessRuleException(
                    MessageCodes.TitrationReplicateSampleWeightPositive,
                    $"Replicate {i + 1}: sample weight must be greater than zero.",
                    new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
            if (rep.TitrantVolumeMl <= 0m)
                throw new BusinessRuleException(
                    MessageCodes.TitrationReplicateTitrantVolumePositive,
                    $"Replicate {i + 1}: titrant volume must be greater than zero.",
                    new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture) });
            resolvedReplicates.Add((resolvedWeight, repProvenance));
            if (repReadingId.HasValue)
                pendingUses.Add((repReadingId.Value, nameof(TestOrder), order.Id, $"Titration.Replicate[{i}].SampleWeightMg"));
        }

        if (cfg.BlankRequired)
        {
            if (!p.BlankVolumeMl.HasValue) throw new BusinessRuleException(MessageCodes.TitrationBlankVolumeRequired, "A blank volume is required for this test.");
            if (p.BlankVolumeMl.Value < 0m) throw new BusinessRuleException(MessageCodes.TitrationBlankVolumeNonNegative, "Blank volume must not be negative.");
        }
        else if (p.BlankVolumeMl.HasValue)
            throw new BusinessRuleException(MessageCodes.TitrationBlankNotUsed, "This test does not use a blank.");
        decimal blank = p.BlankVolumeMl ?? 0m;

        if (cfg.TempCorrection)
        {
            if (!p.TitrationTemperatureC.HasValue) throw new BusinessRuleException(MessageCodes.TitrationTemperatureRequired, "The titration temperature is required for temperature correction.");
        }
        else if (p.TitrationTemperatureC.HasValue)
            throw new BusinessRuleException(MessageCodes.TitrationTemperatureNotUsed, "This test does not use temperature correction.");

        var specs = specById.Values.OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id).ToList();
        foreach (var s in specs)
        {
            if (s.ResultBasis is not (ResultBasis.PercentAsIs or ResultBasis.PercentDriedBasis or ResultBasis.PercentAnhydrousBasis
                or ResultBasis.PercentLabelClaim or ResultBasis.MgPerUnit))
                throw new BusinessRuleException(
                    MessageCodes.TitrationSpecInvalidResultBasis,
                    $"Specification '{s.ParameterName}' has no valid titration result basis.",
                    new Dictionary<string, string> { ["parameter"] = s.ParameterName });
        }
        var moistureRole = SampleMoistureResolver.NeededRole(specs.Select(s => s.ResultBasis));
        bool needUnitWt = specs.Any(s => NeedUnitWeight.Contains(s.ResultBasis!.Value));
        // Moisture comes from the sample's own LOD / Karl Fischer result, never from the client.
        if (p.LossOnDryingPercent.HasValue)
            throw new BusinessRuleException(MessageCodes.TitrationMoistureReadFromSample, "The loss on drying / water value is read from the sample's own result.");
        SampleMoisture? moisture = null;
        if (moistureRole != MoistureRole.None)
        {
            var code = moistureRole == MoistureRole.LossOnDrying
                ? MessageCodes.TitrationMoistureLossOnDryingRequired
                : MessageCodes.TitrationMoistureWaterRequired;
            moisture = await new SampleMoistureResolver(_db).ResolveLockedAsync(order.SampleId, moistureRole)
                ?? throw new BusinessRuleException(code, SampleMoistureResolver.MissingMessage(moistureRole));
        }
        if (needUnitWt)
        {
            if (!p.AverageUnitWeightMg.HasValue || p.AverageUnitWeightMg <= 0m)
                throw new BusinessRuleException(MessageCodes.TitrationAverageUnitWeightRequired, "The average unit weight (mg) is required for a label claim or mg per unit basis.");
        }
        else if (p.AverageUnitWeightMg.HasValue)
            throw new BusinessRuleException(MessageCodes.TitrationAverageUnitWeightNotUsed, "The average unit weight is only used with a label claim or mg per unit basis.");

        // ---- equipment type (the FP section check is in ValidateTestAnalysisOrderAsync) ----
        if (p.EquipmentId.HasValue)
        {
            var type = await _db.Equipment.Where(e => e.Id == p.EquipmentId.Value).Select(e => e.Type).FirstAsync();
            if (type is not (EquipmentType.Titrator or EquipmentType.KarlFischer or EquipmentType.Other))
                throw new BusinessRuleException(MessageCodes.TitrationEquipmentNotTitrator, "The selected equipment is not a titrator.");
        }

        // ---- titrant preparations ----
        var (titrantPrep, titrantOpt, titrantSnap) = await LoadPreparationAsync(
            p.TitrantPreparationId, cfg.TitrantMasterId, t.SectionId, cfg, cfg.TempCorrection, nowUtc, "Titrant");
        if (!titrantSnap.NominalStrength.HasValue || titrantSnap.NominalStrength <= 0m)
            throw new BusinessRuleException(MessageCodes.TitrationTitrantNoNominalStrength, "The titrant preparation has no nominal strength recorded.");
        decimal n = titrantSnap.NominalStrength.Value;
        decimal f = titrantOpt.Factor ?? throw new BusinessRuleException(MessageCodes.TitrationTitrantNoFactor, "The titrant has no current factor.");

        (SolutionPreparation Prep, TitrantPreparationOption Opt, SolutionMasterResponse Snap)? excess = null;
        if (residual)
        {
            if (!p.ExcessPreparationId.HasValue) throw new BusinessRuleException(MessageCodes.TitrationExcessTitrantRequired, "The excess titrant preparation is required for residual titration.");
            excess = await LoadPreparationAsync(p.ExcessPreparationId.Value, t.TitrationExcessSolutionMasterId!.Value,
                t.SectionId, cfg, false, nowUtc, "Excess titrant");
        }
        else if (p.ExcessPreparationId.HasValue)
            throw new BusinessRuleException(MessageCodes.TitrationExcessTitrantNotUsed, "An excess titrant is only used in residual titration.");

        // ---- due-titrant acknowledgement ----
        var titrantWarnings = WarningsOf(titrantOpt, excess?.Opt);
        string? ackJustification = null;
        object? ack = null;
        if (titrantWarnings.Count > 0)
        {
            if (p.DueTitrantAcknowledged != true)
                throw new BusinessRuleException(MessageCodes.TitrationDueTitrantAcknowledgementRequired, "The titrant is due for standardization - acknowledge it and give a justification to continue.");
            ackJustification = p.DueTitrantJustification?.Trim();
            if (string.IsNullOrEmpty(ackJustification) || ackJustification.Length < 10 || ackJustification.Length > 500)
                throw new BusinessRuleException(MessageCodes.TitrationDueTitrantJustificationLength, "The justification must be 10 to 500 characters.");
            // Both passed the Prepared check, so both have their code.
            var codes = new List<string> { titrantPrep.Code! };
            if (excess != null && excess.Value.Opt.Warning != null) codes.Add(excess.Value.Prep.Code!);
            ack = new { justification = ackJustification, titrantCodes = codes, acknowledgedAt = nowUtc };
        }
        else if (p.DueTitrantAcknowledged == true || !string.IsNullOrWhiteSpace(p.DueTitrantJustification))
            throw new BusinessRuleException(MessageCodes.TitrationNoTitrantWarningToAcknowledge, "No titrant warning to acknowledge.");

        // ---- standards (relative) ----
        List<(decimal W, decimal Purity, decimal Moisture, decimal Titre, ValueProvenance? Provenance)> stdRows = new();
        decimal? deductQuantity = null;
        Material? deductLot = null;
        if (relative)
        {
            if (p.Standards == null || p.Standards.Count < 1 || p.Standards.Count > 3)
                throw new BusinessRuleException(MessageCodes.TitrationStandardCountRange, "One to three standard titrations are required for the relative calculation.");
            if (p.Standards.Select(s => s.MaterialId).Distinct().Count() != 1)
                throw new BusinessRuleException(MessageCodes.TitrationStandardMustShareLot, "All standard titrations must use the same standard lot.");
            var resolvedStandards = new List<(decimal WeightMg, decimal TitreMl, ValueProvenance? Provenance)>(p.Standards.Count);
            for (int i = 0; i < p.Standards.Count; i++)
            {
                var s = p.Standards[i];
                var (stdWeight, stdProvenance, stdReadingId) = await ResolveCapturedWeightWithoutUseAsync(
                    s.WeightCapture,
                    s.WeightMg > 0m ? s.WeightMg : null,
                    "mg",
                    order.SectionId,
                    usedReadingIds,
                    cancellationToken);
                if (stdWeight <= 0m) throw new BusinessRuleException(MessageCodes.TitrationStandardWeightPositive, "Standard weight must be greater than zero.");
                if (s.TitreMl <= 0m) throw new BusinessRuleException(MessageCodes.TitrationStandardTitrePositive, "Standard titre must be greater than zero.");
                resolvedStandards.Add((stdWeight, s.TitreMl, stdProvenance));
                if (stdReadingId.HasValue)
                    pendingUses.Add((stdReadingId.Value, nameof(TestOrder), order.Id, $"Titration.Standard[{i}].WeightMg"));
            }
            deductLot = await _db.Materials.FirstOrDefaultAsync(m => m.Id == p.Standards[0].MaterialId)
                ?? throw new BusinessRuleException(MessageCodes.TitrationStandardMaterialNotFound, "Standard material not found.");
            if (deductLot.SectionId != t.SectionId)
                throw new BusinessRuleException(MessageCodes.TitrationStandardLotWrongLab, "The standard lot belongs to another laboratory.");
            if (deductLot.MaterialType is not (MaterialType.ReferenceStandard or MaterialType.WorkingStandard))
                throw new BusinessRuleException(MessageCodes.TitrationStandardLotInvalidType, "The standard lot must be a reference standard or an approved working standard.");
            if (!deductLot.Purity.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.TitrationStandardLotNoPurity,
                    $"Standard lot {deductLot.LotLabel} has no purity recorded.",
                    new Dictionary<string, string> { ["lot"] = deductLot.LotLabel });
            decimal totalMg = resolvedStandards.Sum(s => s.WeightMg);
            deductQuantity = deductLot.Unit switch
            {
                MaterialUnit.Gram => totalMg / 1000m,
                MaterialUnit.Kilogram => totalMg / 1_000_000m,
                _ => throw new BusinessRuleException(
                    MessageCodes.TitrationStandardLotUnsupportedUnit,
                    $"Lot {deductLot.LotLabel} is stocked in {deductLot.Unit}; a standard weight in mg cannot be deducted from it.",
                    new Dictionary<string, string> { ["lot"] = deductLot.LotLabel, ["unit"] = deductLot.Unit.ToString() }),
            };
            var check = LotUsability.Check(deductLot, cfg.StandardEntryId!.Value, deductQuantity, today);
            if (!check.Usable)
                throw new BusinessRuleException(
                    MessageCodes.TitrationStandardLotUnusable,
                    $"Standard lot {deductLot.LotLabel}: {check.Reason}",
                    new Dictionary<string, string> { ["lot"] = deductLot.LotLabel, ["reason"] = check.Reason ?? string.Empty });
            foreach (var s in resolvedStandards)
                stdRows.Add((s.WeightMg, deductLot.Purity.Value, deductLot.MoisturePercent ?? 0m, s.TitreMl, s.Provenance));
        }
        else if (p.Standards is { Count: > 0 })
            throw new BusinessRuleException(MessageCodes.TitrationStandardsOnlyForRelative, "Standard titrations are only used with the relative calculation.");

        // ---- calculation ----
        decimal? tStd = cfg.TempCorrection ? titrantOpt.StandardizationTemperatureC : null;
        decimal coefficient = t.TitrationExpansionCoefficient ?? TitrationDefinitionRules.DefaultExpansionCoefficient;
        decimal Corr(decimal v) => cfg.TempCorrection
            ? TitrationEngine.CorrectVolume(v, tStd!.Value, p.TitrationTemperatureC!.Value, coefficient)
            : v;
        decimal blankC = Corr(blank);

        decimal? k = null;
        var kRows = new List<object>();
        if (relative)
        {
            var ks = new List<decimal>();
            foreach (var (w, purity, mc, titre, provenance) in stdRows)
            {
                decimal ks1 = TitrationEngine.StandardK(w, purity, mc, TitrationEngine.NetVolume(false, Corr(titre), blankC));
                ks.Add(ks1);
                kRows.Add(new { weightMg = w, weightProvenance = CapturedValueMapper.ToDto(provenance), titreMl = titre, correctedTitreMl = Corr(titre), k = ks1 });
            }
            k = ks.Average();
        }

        decimal MgFor(decimal vC)
        {
            if (relative) return TitrationEngine.MgRelative(TitrationEngine.NetVolume(false, vC, blankC), k!.Value);
            decimal fEq = t.TitrationEquivalencyFactor ?? 1m;
            if (residual && !cfg.BlankRequired)
                return TitrationEngine.MgResidualNoBlank(t.TitrationExcessVolumeMl!.Value, excess!.Value.Snap.NominalStrength!.Value,
                    excess.Value.Opt.Factor!.Value, vC, n, f, fEq);
            return TitrationEngine.MgDirect(TitrationEngine.NetVolume(residual, vC, blankC), n, f, kf ? 1m : fEq);
        }

        var mgs = new List<decimal>();
        var corrected = new List<decimal>();
        for (int i = 0; i < p.Replicates.Count; i++)
        {
            try
            {
                decimal vC = Corr(p.Replicates[i].TitrantVolumeMl);
                corrected.Add(vC);
                mgs.Add(MgFor(vC));
            }
            catch (InvalidOperationException ex)
            {
                throw new BusinessRuleException(
                    MessageCodes.TitrationReplicateCalculationError,
                    $"Replicate {i + 1}: {ex.Message}",
                    new Dictionary<string, string> { ["replicate"] = (i + 1).ToString(CultureInfo.InvariantCulture), ["message"] = ex.Message });
            }
        }

        var warnings = new List<string>();
        if (titrantOpt.Warning != null) warnings.Add(titrantOpt.Warning);

        // ---- one ParameterResult per specification ----
        var parameterResults = new List<ParameterResult>();
        var perSpecJson = new List<object>();
        bool rsdFlag = false;
        foreach (var spec in specs)
        {
            decimal? labelClaim = NeedUnitWeight.Contains(spec.ResultBasis!.Value) ? spec.LabelClaim : null;
            var values = new List<decimal>();
            for (int i = 0; i < mgs.Count; i++)
            {
                try
                {
                    values.Add(TitrationEngine.ApplyBasis(mgs[i], resolvedReplicates[i].SampleWeightMg, spec.ResultBasis.Value,
                        moisture?.Percent, p.AverageUnitWeightMg, labelClaim));
                }
                catch (InvalidOperationException ex)
                {
                    throw new BusinessRuleException(
                        MessageCodes.TitrationSpecCalculationError,
                        $"{spec.ParameterName}: {ex.Message}",
                        new Dictionary<string, string> { ["parameter"] = spec.ParameterName, ["message"] = ex.Message });
                }
            }

            var summary = TitrationEngine.Summarize(values, t.TitrationMaxRsdPercent);
            int decimals = Math.Max(2, new[] { spec.LowerLimit, spec.UpperLimit, spec.Target, spec.Tolerance }
                .Where(x => x.HasValue).Select(x => MeasurementCalculator.GetSpecDecimalPlaces(x!.Value)).DefaultIfEmpty(0).Max());
            decimal reported = Math.Round(summary.Mean, decimals, MidpointRounding.AwayFromZero);
            var status = SpecificationEvaluator.Evaluate(spec, reported);
            if (summary.RsdExceeded)
            {
                rsdFlag = true;
                if (status == ResultStatus.WithinLimits) status = ResultStatus.RequiresReview;
            }

            var pr = new ParameterResult
            {
                TestOrderId = order.Id,
                SpecificationId = spec.Id,
                ParameterName = spec.ParameterName,
                ReportedValue = reported,
                ReportedDisplay = string.IsNullOrWhiteSpace(spec.Unit)
                    ? reported.ToString("F" + decimals, CultureInfo.InvariantCulture)
                    : $"{reported.ToString("F" + decimals, CultureInfo.InvariantCulture)} {spec.Unit.Trim()}",
                Unit = spec.Unit,
                SpecLimit = !string.IsNullOrWhiteSpace(spec.SpecLimit) ? spec.SpecLimit : SpecificationService.BuildCanonicalSpecLimit(spec),
                ResultBasis = spec.ResultBasis,
                ComparisonStatus = status,
                CalculationJson = JsonSerializer.Serialize(new
                {
                    mean = summary.Mean, rsd = summary.RsdPercent, n = values.Count,
                    maxRsdPercent = t.TitrationMaxRsdPercent, rsdExceeded = summary.RsdExceeded,
                    basis = spec.ResultBasis.ToString(), replicates = values,
                    replicateWeights = resolvedReplicates.Select((r, i) => new
                    {
                        replicateNo = i + 1,
                        sampleWeightMg = r.SampleWeightMg,
                        weightProvenance = CapturedValueMapper.ToDto(r.Provenance),
                    }),
                    standardWeightProvenances = stdRows.Select(s => CapturedValueMapper.ToDto(s.Provenance)),
                }, SnapshotJson.Options),
                IsActive = true,
            };
            for (int i = 0; i < values.Count; i++)
                pr.Readings.Add(new ResultReading
                {
                    Kind = ReadingKind.Titration, Index = i + 1,
                    Value1 = resolvedReplicates[i].SampleWeightMg, Value2 = p.Replicates[i].TitrantVolumeMl, Value3 = corrected[i],
                    ComputedValue = values[i],
                });
            parameterResults.Add(pr);
            perSpecJson.Add(new { specificationId = spec.Id, parameter = spec.ParameterName, basis = spec.ResultBasis.ToString(),
                mean = summary.Mean, rsdPercent = summary.RsdPercent, rsdExceeded = summary.RsdExceeded });
        }
        if (rsdFlag) warnings.Add($"RSD exceeds the configured maximum of {t.TitrationMaxRsdPercent:0.###} % - requires review.");

        // ---- snapshot (spec 3.4 + A6) ----
        var snapshot = new
        {
            engineVersion = EngineVersion, dueTitrantAcknowledgement = ack,
            type = cfg.Type, mode = cfg.Mode, calculation = cfg.Calculation, endpoint = cfg.Endpoint, indicator = t.TitrationIndicator,
            nonAqueous = cfg.NonAqueous,
            titrant = new
            {
                preparationId = titrantPrep.Id, code = titrantPrep.Code, masterName = titrantSnap.Name,
                nominalStrength = n, strengthUnit = titrantSnap.StrengthUnit,
                factorUsed = f, factorState = titrantOpt.FactorState,
                standardizationId = titrantOpt.StandardizationId, standardizedAt = titrantOpt.StandardizedAt,
                standardizationTemperatureC = titrantOpt.StandardizationTemperatureC,
            },
            equivalencyFactor = t.TitrationEquivalencyFactor,
            blankVolumeMl = p.BlankVolumeMl,
            excess = excess == null ? null : new
            {
                preparationId = excess.Value.Prep.Id, code = excess.Value.Prep.Code, masterName = excess.Value.Snap.Name,
                nominalStrength = excess.Value.Snap.NominalStrength, strengthUnit = excess.Value.Snap.StrengthUnit, factor = excess.Value.Opt.Factor,
                standardizationId = excess.Value.Opt.StandardizationId, volumeMl = t.TitrationExcessVolumeMl,
            },
            temperatureCorrection = cfg.TempCorrection ? new
            {
                standardizationTemperatureC = tStd, titrationTemperatureC = p.TitrationTemperatureC, coefficient,
            } : null,
            moisture = moisture == null ? null : new
            {
                role = moisture.Role, percent = moisture.Percent, testOrderId = moisture.TestOrderId,
                parameterResultId = moisture.ParameterResultId, testCode = moisture.TestCode,
            },
            averageUnitWeightMg = p.AverageUnitWeightMg,
            standard = deductLot == null ? null : new
            {
                lotId = deductLot.Id, lotLabel = deductLot.LotLabel, kind = deductLot.MaterialType.ToString(),
                purityPercent = deductLot.Purity, moisturePercent = deductLot.MoisturePercent,
                totalWeightMg = stdRows.Sum(s => s.W), entries = kRows, k,
            },
            replicates = resolvedReplicates.Select((r, i) => new
            {
                replicateNo = i + 1,
                sampleWeightMg = r.SampleWeightMg,
                weightProvenance = CapturedValueMapper.ToDto(r.Provenance),
            }),
            replicateMg = mgs,
            results = perSpecJson,
            warnings,
        };
        var conditionsJson = JsonSerializer.Serialize(snapshot, SnapshotJson.Options);

        var lotToDeduct = deductLot;
        var quantityToDeduct = deductQuantity;
        var result = await PersistTestAnalysisAndFinalizeAsync(
            order, WorkflowType.Titration, p.EquipmentId, analysedAtUtc, conditionsJson, parameterResults,
            ResultType.Numeric, p.Password, p.Comment, "Titration", userId, ipAddress,
            beforeSigned: ackJustification == null ? null : () => _signatureService.SignAsync(
                userId, p.Password, SignatureMeaning.TitrantDueAcknowledged, "TestOrder", order.Id,
                $"Due titrant acknowledged: {ackJustification}", ipAddress),
            afterSigned: lotToDeduct == null ? null : () =>
            {
                lotToDeduct.QuantityRemaining -= quantityToDeduct!.Value;
                lotToDeduct.LastModifiedByUserId = userId;
                lotToDeduct.LastModifiedAt = nowUtc;
            });

        await RecordCapturedReadingUsesAsync(pendingUses, userId, cancellationToken);
        return result;
    }

    private async Task<(SolutionPreparation Prep, TitrantPreparationOption Opt, SolutionMasterResponse Snap)> LoadPreparationAsync(
        int preparationId, int expectedMasterId, int sectionId, TitrationConfig cfg, bool requireTemperature, DateTime nowUtc, string what)
    {
        bool isExcess = what == "Excess titrant";
        var prep = await _db.SolutionPreparations.FirstOrDefaultAsync(x => x.Id == preparationId);
        if (prep == null)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepNotFound : MessageCodes.TitrationTitrantPrepNotFound;
            throw new BusinessRuleException(code, $"{what} preparation not found.");
        }
        if (prep.SectionId != sectionId)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepWrongLab : MessageCodes.TitrationTitrantPrepWrongLab;
            throw new BusinessRuleException(code, $"{what} preparation belongs to another laboratory.");
        }
        if (prep.SolutionMasterId != expectedMasterId)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepInvalidSolution : MessageCodes.TitrationTitrantPrepInvalidSolution;
            throw new BusinessRuleException(code, $"{what} preparation is not of the solution configured on this test.");
        }
        if (SolutionPreparationResponse.EffectiveStatusOf(prep, nowUtc) != SolutionPreparationStatus.Prepared)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepExpiredOrDiscarded : MessageCodes.TitrationTitrantPrepExpiredOrDiscarded;
            throw new BusinessRuleException(
                code,
                $"{what} preparation {prep.Code} is expired or discarded.",
                new Dictionary<string, string> { ["code"] = prep.Code ?? string.Empty });
        }

        var records = await _db.TitrantStandardizations.AsNoTracking().Where(x => x.SolutionPreparationId == prep.Id).ToListAsync();
        var opt = TitrationTitrants.Evaluate(prep, records, cfg.Calculation, requireTemperature, nowUtc, _clock.ToLabLocal, _clock.LabToday);
        if (!opt.Usable)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepUnusable : MessageCodes.TitrationTitrantPrepUnusable;
            throw new BusinessRuleException(
                code,
                $"{what} preparation {prep.Code}: {opt.BlockReason}",
                new Dictionary<string, string> { ["code"] = prep.Code ?? string.Empty, ["reason"] = opt.BlockReason ?? string.Empty });
        }

        var snap = JsonSerializer.Deserialize<SolutionMasterResponse>(prep.RecipeSnapshotJson, SnapshotJson.Options);
        if (snap == null)
        {
            var code = isExcess ? MessageCodes.TitrationExcessPrepRecipeUnreadable : MessageCodes.TitrationTitrantPrepRecipeUnreadable;
            throw new BusinessRuleException(code, $"{what} preparation's recipe snapshot could not be read.");
        }
        return (prep, opt, snap);
    }
}
