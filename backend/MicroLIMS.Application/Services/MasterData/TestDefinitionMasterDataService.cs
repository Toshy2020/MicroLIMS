using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.MasterData;

// Master data: test definition. Behind TestDefinitionMasterDataController
// (api/masterdata/...); the controller only maps HTTP to these calls.
public partial class TestDefinitionMasterDataService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IAuditEventService _audit;
    private readonly ChangeReasonGuard _reasonGuard;
    private readonly TestWorkflowStepMasterDataService _stepService;
    private readonly TestStageReplicateMasterDataService _stageReplicateService;
    private readonly ChangeControlGate _gate;

    public TestDefinitionMasterDataService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        IAuditEventService audit,
        ChangeReasonGuard? reasonGuard = null,
        TestWorkflowStepMasterDataService? stepService = null,
        TestStageReplicateMasterDataService? stageReplicateService = null,
        ChangeControlGate? changeControlGate = null)
    {
        _db = db;
        _scope = scope;
        _audit = audit;
        _gate = changeControlGate ?? new ChangeControlGate(db, NullChangeControlContext.Instance, TimeProvider.System);
        _reasonGuard = reasonGuard ?? new ChangeReasonGuard(db, new MasterDataUsageService(db, scope));
        _stepService = stepService ?? new TestWorkflowStepMasterDataService(db, scope, _gate);
        _stageReplicateService = stageReplicateService ?? new TestStageReplicateMasterDataService(db, scope, _gate);
    }

    // The canonical Code/DisplayName list backing every TestCode picker
    // in the app (Items, Water Sampling Points, Room Test Configurations,
    // Machine Part Configurations). See TestDefinition.cs for why this
    // exists.
    public async Task<List<TestDefinitionResponse>> GetTestDefinitionsAsync() =>
        (await _db.TestDefinitions.AsNoTracking().Include(t => t.Section).Include(t => t.UvStandardEntry).Include(t => t.IcpElements).OrderBy(t => t.Code).ToListAsync()).Select(TestDefinitionResponse.From).ToList();

    public Task<string[]> GetEditableCodesAsync(int currentUserId, CancellationToken ct = default) =>
        TestCodeOwnership.GetEditableCodesOrAllActiveAsync(_db, _scope, currentUserId, ct);

    public Task<TestDefinitionResponse> CreateTestDefinitionAsync(int currentUserId, CreateTestDefinitionRequest request, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, async () =>
    {
        var entity = await PrepareCreateTestDefinitionAsync(currentUserId, request, dryRun: false, cancellationToken);
        var grant = await _gate.EnsureAllowedAsync(entity.SectionId, QualityLinkTargetType.TestDefinition, null, entity.Code, cancellationToken);
        using var _ = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        _db.TestDefinitions.Add(entity);
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(TestDefinition), entity.Id.ToString(CultureInfo.InvariantCulture), cancellationToken);
        return TestDefinitionResponse.From(entity);
    }, cancellationToken);

    public async Task<TestDefinitionResponse> CreateTestWithStepsAsync(
        int currentUserId,
        SaveTestWithStepsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || request.Test is null)
        {
            throw new FieldValidationException(
                "Test definition request is required.",
                new[] { new FieldError("test", "Test definition request is required.") });
        }

        var stages = request.Stages ?? Array.Empty<CreateTestDefinitionStageReplicateRequest>();
        var steps = request.Steps ?? Array.Empty<CreateTestWorkflowStepRequest>();

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            if (_db.CurrentUserId is null && currentUserId > 0)
                _db.CurrentUserId = currentUserId;

            cancellationToken.ThrowIfCancellationRequested();

            var created = await CreateTestDefinitionAsync(currentUserId, request.Test, cancellationToken);

            for (var i = 0; i < stages.Count; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var stage = stages[i];
                try
                {
                    await _stageReplicateService.CreateTestDefinitionStageReplicateAsync(currentUserId, created.Id, stage, cancellationToken);
                }
                catch (BusinessRuleException ex)
                {
                    var label = $"Stage {i + 1} ({stage.Role})";
                    throw new FieldValidationException(
                        $"{label}: {ex.Message}",
                        new[] { new FieldError("stages", $"{label}: {ex.Message}", i) });
                }
            }

            for (var i = 0; i < steps.Count; i++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var step = steps[i];
                try
                {
                    await _stepService.CreateTestWorkflowStepAsync(currentUserId, created.Id, step, cancellationToken);
                }
                catch (BusinessRuleException ex)
                {
                    var label = string.IsNullOrWhiteSpace(step.StepName)
                        ? $"Step {i + 1}"
                        : $"Step {i + 1} (\"{step.StepName}\")";
                    throw new FieldValidationException(
                        $"{label}: {ex.Message}",
                        new[] { new FieldError("steps", $"{label}: {ex.Message}", i) });
                }
            }

            return created;
        });
    }

    private async Task<TestDefinition> PrepareCreateTestDefinitionAsync(
        int currentUserId,
        CreateTestDefinitionRequest request,
        bool dryRun,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Code))
            throw new BusinessRuleException(MessageCodes.TestDefinitionCodeRequired, "Code is required.");
        if (string.IsNullOrWhiteSpace(request.DisplayName))
            throw new BusinessRuleException(MessageCodes.TestDefinitionDisplayNameRequired, "Display name is required.");
        if (await _db.TestDefinitions.AnyAsync(t => t.Code == request.Code, ct))
            throw new BusinessRuleException(
                MessageCodes.TestDefinitionCodeAlreadyExists,
                $"Test code \"{request.Code}\" already exists in the Test Master.",
                new Dictionary<string, string> { ["code"] = request.Code });

        if (request.EquationType == EquationType.CalibrationCurve || request.WorkflowType == WorkflowType.ElementalAssay)
            throw new BusinessRuleException(MessageCodes.TestDefinitionElementalAssayRetired, "Elemental assay tests are retired; use an ICP method assay test.");

        var userId = currentUserId;
        var sectionId = await _scope.ResolveSectionForCreateAsync(userId, request.SectionId, access: SectionAccess.Configure);

        string? methodAbbr = string.IsNullOrWhiteSpace(request.MethodAbbreviation)
            ? null
            : request.MethodAbbreviation.Trim().ToUpperInvariant();

        if ((request.WorkflowType == WorkflowType.Disintegration || request.EquationType == EquationType.Disintegration) && request.RequiresSystemSuitability)
            throw new BusinessRuleException(MessageCodes.TestDefinitionDisintegrationNoSystemSuitability, "Disintegration tests must not require system suitability.");

        if ((request.WorkflowType == WorkflowType.WeightVariation || request.EquationType == EquationType.WeightVariation) && request.RequiresSystemSuitability)
            throw new BusinessRuleException(MessageCodes.TestDefinitionWeightVariationNoSystemSuitability, "Weight variation tests must not require system suitability.");

        if (request.RequiresSystemSuitability)
        {
            if (string.IsNullOrEmpty(methodAbbr))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationRequired, "Method abbreviation is required when system suitability is enabled.");

            if (!System.Text.RegularExpressions.Regex.IsMatch(methodAbbr, "^[A-Z0-9-]{1,20}$"))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationInvalid, "Method abbreviation must be 1-20 uppercase alphanumeric characters or hyphens.");
        }
        else if (methodAbbr != null)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(methodAbbr, "^[A-Z0-9-]{1,20}$"))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationInvalid, "Method abbreviation must be 1-20 uppercase alphanumeric characters or hyphens.");
        }

        if (request.EquationType == EquationType.Measurement)
        {
            if (request.WorkflowType != WorkflowType.Measurement)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeMeasurement, "Workflow type must be Measurement when equation type is Measurement.");

            if (!request.ReplicateCount.HasValue || request.ReplicateCount.Value < 1 || request.ReplicateCount.Value > 30)
                throw new BusinessRuleException(MessageCodes.TestDefinitionMeasurementReplicateCountRange, "Replicate count must be between 1 and 30 when equation type is Measurement.");

            if (!request.EvaluationBasis.HasValue)
                throw new BusinessRuleException(MessageCodes.TestDefinitionMeasurementEvaluationBasisRequired, "Evaluation basis is required when equation type is Measurement.");
        }
        else if (request.WorkflowType == WorkflowType.Measurement)
        {
            if (request.EquationType != EquationType.Measurement)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeMeasurement, "Equation type must be Measurement when workflow type is Measurement.");
        }

        if (request.ConditionFields != null && request.ConditionFields.Length > 500)
            throw new BusinessRuleException(MessageCodes.TestDefinitionConditionFieldsTooLong, "Condition fields cannot exceed 500 characters.");

        if (request.EquationType is EquationType.GravimetricLoss or EquationType.GravimetricResidue)
        {
            if (request.WorkflowType != WorkflowType.Gravimetric)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionWorkflowMustBeGravimetric,
                    $"Workflow type must be Gravimetric when equation type is {request.EquationType}.",
                    new Dictionary<string, string> { ["equationType"] = request.EquationType.ToString() });

            if (!request.ReplicateCount.HasValue || request.ReplicateCount.Value < 1 || request.ReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {request.EquationType}.",
                    new Dictionary<string, string> { ["equationType"] = request.EquationType.ToString() });
        }
        else if (request.WorkflowType == WorkflowType.Gravimetric)
        {
            if (request.EquationType is not (EquationType.GravimetricLoss or EquationType.GravimetricResidue))
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeGravimetric, "Equation type must be GravimetricLoss or GravimetricResidue when workflow type is Gravimetric.");

            if (!request.ReplicateCount.HasValue || request.ReplicateCount.Value < 1 || request.ReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {request.EquationType}.",
                    new Dictionary<string, string> { ["equationType"] = request.EquationType.ToString() });
        }

        if (request.EquationType == EquationType.UvSpectrophotometry)
        {
            if (request.WorkflowType != WorkflowType.UvSpectrophotometry)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeUvSpectrophotometry, "Workflow type must be UvSpectrophotometry when equation type is UvSpectrophotometry.");

            if (!request.ReplicateCount.HasValue || request.ReplicateCount.Value < 1 || request.ReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {request.EquationType}.",
                    new Dictionary<string, string> { ["equationType"] = request.EquationType.ToString() });
        }
        else if (request.WorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (request.EquationType != EquationType.UvSpectrophotometry)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeUvSpectrophotometry, "Equation type must be UvSpectrophotometry when workflow type is UvSpectrophotometry.");

            if (!request.ReplicateCount.HasValue || request.ReplicateCount.Value < 1 || request.ReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {request.EquationType}.",
                    new Dictionary<string, string> { ["equationType"] = request.EquationType.ToString() });
        }

        if (request.WorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (!request.UvCalculationMode.HasValue)
                throw new BusinessRuleException(MessageCodes.UvCalculationModeRequired, "A UV test needs a calculation mode.");
            if (!Enum.IsDefined(request.UvCalculationMode.Value))
                throw new BusinessRuleException(MessageCodes.TestDefinitionUnknownUvCalculationMode, "Unknown UV calculation mode.");

            if (request.UvCalculationMode.Value == UvCalculationMode.SpecificAbsorbanceAssay)
            {
                if (!request.UvSpecificAbsorbance.HasValue || request.UvSpecificAbsorbance.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvSpecificAbsorbanceRequired, "This UV mode needs a specific absorbance above 0.");
                if (!request.UvTotalVolumeMl.HasValue || request.UvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
            }
            else if (request.UvCalculationMode.Value == UvCalculationMode.SpecificAbsorbanceValue)
            {
                if (!request.UvTotalVolumeMl.HasValue || request.UvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
            }
            else if (request.UvCalculationMode.Value == UvCalculationMode.StandardComparison)
            {
                if (!request.UvTotalVolumeMl.HasValue || request.UvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
                if (!request.UvStandardVolumeMl.HasValue || request.UvStandardVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvStandardVolumeRequired, "A UV test against a standard needs a standard volume above 0.");
            }
        }
        else if (request.UvCalculationMode.HasValue || request.UvSpecificAbsorbance.HasValue || request.UvTotalVolumeMl.HasValue || request.UvStandardVolumeMl.HasValue || request.UvStandardEntryId.HasValue)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionUvFieldsOnlyForUv, "UV fields are only allowed for UV spectrophotometry tests.");
        }

        if (request.EquationType == EquationType.Qualitative)
        {
            if (request.WorkflowType != WorkflowType.Qualitative)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeQualitative, "Workflow type must be Qualitative when equation type is Qualitative.");
        }
        else if (request.WorkflowType == WorkflowType.Qualitative)
        {
            if (request.EquationType != EquationType.Qualitative)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeQualitative, "Equation type must be Qualitative when workflow type is Qualitative.");
        }

        if (request.EquationType == EquationType.Dissolution)
        {
            if (request.WorkflowType != WorkflowType.Dissolution)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeDissolution, "Workflow type must be Dissolution when equation type is Dissolution.");
        }
        else if (request.WorkflowType == WorkflowType.Dissolution)
        {
            if (request.EquationType != EquationType.Dissolution)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeDissolution, "Equation type must be Dissolution when workflow type is Dissolution.");
        }

        if (request.WorkflowType == WorkflowType.Dissolution)
        {
            if (!request.RequiresSystemSuitability)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDissolutionRequiresSystemSuitability, "Dissolution tests must require system suitability: the standard comes from the HPLC run the sample is assigned to.");

            decimal s1 = request.DissolutionS1Offset ?? 5m;
            decimal s2 = request.DissolutionS2MinOffset ?? 15m;
            decimal s3 = request.DissolutionS3MinOffset ?? 25m;
            decimal maxBelow = request.DissolutionS3MaxBelowS2Min ?? 2m;

            if (s1 < 0 || s2 < 0 || s3 < 0 || maxBelow < 0)
                throw new BusinessRuleException(MessageCodes.DissolutionStageOffsetsNonNegative, "Dissolution stage offsets must be greater than or equal to zero.");
        }

        if (request.EquationType == EquationType.Disintegration)
        {
            if (request.WorkflowType != WorkflowType.Disintegration)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeDisintegration, "Workflow type must be Disintegration when equation type is Disintegration.");
        }
        else if (request.WorkflowType == WorkflowType.Disintegration)
        {
            if (request.EquationType != EquationType.Disintegration)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeDisintegration, "Equation type must be Disintegration when workflow type is Disintegration.");
        }

        if (request.WorkflowType == WorkflowType.Disintegration)
        {
            if (request.RequiresSystemSuitability)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDisintegrationNoSystemSuitability, "Disintegration tests must not require system suitability.");

            int s1 = request.DisintegrationStage1Units ?? 6;
            int s2 = request.DisintegrationStage2Units ?? 12;
            int maxFail = request.DisintegrationMaxStage1Failures ?? 2;
            int minPass = request.DisintegrationMinPassTotal ?? 16;

            if (s1 < 1 || s2 < 1)
                throw new BusinessRuleException(MessageCodes.DisintegrationStageUnitsMinOne, "Disintegration stage units must be greater than or equal to 1.");
            if (maxFail < 0 || maxFail >= s1)
                throw new BusinessRuleException(
                    MessageCodes.DisintegrationMaxStage1FailuresRange,
                    $"Disintegration maximum Stage 1 failures must be between 0 and {s1 - 1}.",
                    new Dictionary<string, string> { ["max"] = (s1 - 1).ToString(CultureInfo.InvariantCulture) });
            if (minPass < 1 || minPass > (s1 + s2))
                throw new BusinessRuleException(
                    MessageCodes.DisintegrationMinPassTotalRange,
                    $"Disintegration minimum pass total must be between 1 and {s1 + s2}.",
                    new Dictionary<string, string> { ["total"] = (s1 + s2).ToString(CultureInfo.InvariantCulture) });
        }

        if (request.EquationType == EquationType.WeightVariation)
        {
            if (request.WorkflowType != WorkflowType.WeightVariation)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeWeightVariation, "Workflow type must be WeightVariation when equation type is WeightVariation.");
        }
        else if (request.WorkflowType == WorkflowType.WeightVariation)
        {
            if (request.EquationType != EquationType.WeightVariation)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeWeightVariation, "Equation type must be WeightVariation when workflow type is WeightVariation.");
        }

        if (request.WorkflowType == WorkflowType.WeightVariation)
        {
            if (request.RequiresSystemSuitability)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWeightVariationNoSystemSuitability, "Weight variation tests must not require system suitability.");

            int unitCount = request.WvUnitCount ?? 20;
            decimal band1Mg = request.WvTabletBand1MaxMg ?? 130m;
            decimal band1Pct = request.WvTabletBand1Percent ?? 10m;
            decimal band2Mg = request.WvTabletBand2MaxMg ?? 324m;
            decimal band2Pct = request.WvTabletBand2Percent ?? 7.5m;
            decimal band3Pct = request.WvTabletBand3Percent ?? 5m;
            int tabMaxOutside = request.WvTabletMaxOutside ?? 2;

            decimal capInnerPct = request.WvCapsuleInnerPercent ?? 10m;
            decimal capOuterPct = request.WvCapsuleOuterPercent ?? 25m;
            int capS1MaxOutside = request.WvCapsuleS1MaxOutside ?? 2;
            int capS1MaxRetest = request.WvCapsuleS1MaxForRetest ?? 6;
            int capS2Extra = request.WvCapsuleS2ExtraUnits ?? 40;
            int capS2MaxOutside = request.WvCapsuleS2MaxOutside ?? 6;

            if (unitCount < 1 || capS2Extra < 1)
                throw new BusinessRuleException(MessageCodes.WeightVariationUnitCountMinOne, "Weight variation unit count and extra units must be greater than or equal to 1.");
            if (tabMaxOutside < 0 || capS1MaxOutside < 0 || capS2MaxOutside < 0)
                throw new BusinessRuleException(MessageCodes.WeightVariationMaxOutsideNonNegative, "Weight variation maximum outside counts must be greater than or equal to 0.");
            if (band1Mg <= 0m || band2Mg <= 0m)
                throw new BusinessRuleException(MessageCodes.WeightVariationTabletBandWeightLimitsPositive, "Weight variation tablet band weight limits must be greater than zero.");
            if (band1Pct <= 0m || band2Pct <= 0m || band3Pct <= 0m || capInnerPct <= 0m || capOuterPct <= 0m)
                throw new BusinessRuleException(MessageCodes.WeightVariationPercentagesPositive, "Weight variation percentages must be greater than zero.");
            if (band1Mg >= band2Mg)
                throw new BusinessRuleException(MessageCodes.WeightVariationTabletBandOrder, "Weight variation Tablet Band 1 Max Mg must be less than Band 2 Max Mg.");
            if (capInnerPct >= capOuterPct)
                throw new BusinessRuleException(MessageCodes.WeightVariationCapsulePercentageOrder, "Weight variation capsule inner percentage must be less than outer percentage.");
            if (capS1MaxOutside >= capS1MaxRetest || capS1MaxRetest > unitCount)
                throw new BusinessRuleException(MessageCodes.WeightVariationCapsuleS1Order, "Weight variation capsule Stage 1 max outside must be less than Stage 1 max for retest, which must be less than or equal to unit count.");
            if (capS2MaxOutside >= unitCount + capS2Extra)
                throw new BusinessRuleException(
                    MessageCodes.WeightVariationCapsuleS2MaxOutsideTooHigh,
                    $"Weight variation capsule Stage 2 max outside must be less than total units ({unitCount + capS2Extra}).",
                    new Dictionary<string, string> { ["total"] = (unitCount + capS2Extra).ToString(CultureInfo.InvariantCulture) });
        }

        // Retired: the old HPLC types and Standard-Comparison are replaced by HPLC method assay.
        if (request.WorkflowType is WorkflowType.HplcAssay or WorkflowType.HplcMultiAnalyte or WorkflowType.StandardComparison
            || request.EquationType is EquationType.HplcAssay or EquationType.HplcMultiAnalyte or EquationType.StandardComparison)
            throw new BusinessRuleException(MessageCodes.TestDefinitionLegacyHplcRetired, "HPLC Assay, HPLC Multi-Analyte and Standard-Comparison are retired; use HPLC method assay.");

        // ICP workspace: IcpMethodAssay tests define their own elements; the
        // run calibration (not system suitability) is the gate.
        if (request.EquationType == EquationType.IcpMethodAssay)
        {
            if (request.WorkflowType != WorkflowType.IcpMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeIcpMethodAssay, "Workflow type must be IcpMethodAssay when equation type is IcpMethodAssay.");
        }
        else if (request.WorkflowType == WorkflowType.IcpMethodAssay)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeIcpMethodAssay, "Equation type must be IcpMethodAssay when workflow type is IcpMethodAssay.");
        }

        if (request.WorkflowType == WorkflowType.IcpMethodAssay && request.RequiresSystemSuitability)
            throw new BusinessRuleException(MessageCodes.TestDefinitionIcpUsesCalibrationNotSst, "ICP method assay tests use the run calibration, not system suitability.");

        if (request.RequiresSystemSuitability && request.WorkflowType is not (WorkflowType.HplcMethodAssay or WorkflowType.Dissolution))
            throw new BusinessRuleException(MessageCodes.TestDefinitionSstOnlyForHplcOrDissolution, "Only HPLC method assay and dissolution tests can require system suitability.");

        // HPLC chain S3: HplcMethodAssay tests carry no analytes/SST criteria of
        // their own - everything comes from the linked HplcMethod (spec 3.4).
        if (request.EquationType == EquationType.HplcMethodAssay)
        {
            if (request.WorkflowType != WorkflowType.HplcMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeHplcMethodAssay, "Workflow type must be HplcMethodAssay when equation type is HplcMethodAssay.");
        }
        else if (request.WorkflowType == WorkflowType.HplcMethodAssay)
        {
            if (request.EquationType != EquationType.HplcMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeHplcMethodAssay, "Equation type must be HplcMethodAssay when workflow type is HplcMethodAssay.");
        }

        if (request.WorkflowType == WorkflowType.HplcMethodAssay)
        {
            if (!request.RequiresSystemSuitability)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodAssayRequiresSst, "HPLC method assay tests must require system suitability.");

            if (!request.HplcMethodId.HasValue)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodRequiredForAssay, "HPLC method is required for HPLC method assay tests.");

            var hplcMethod = await _db.HplcMethods.FirstOrDefaultAsync(m => m.Id == request.HplcMethodId.Value)
                ?? throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodNotFound, "HPLC method not found.");
            if (hplcMethod.SectionId != sectionId)
                throw new BusinessRuleException(MessageCodes.SolutionHplcMethodWrongLab, "The HPLC method belongs to another laboratory.");
            if (!hplcMethod.IsActive)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodInactive, "The HPLC method is inactive.");
        }
        else if (request.WorkflowType == WorkflowType.Dissolution && request.HplcMethodId.HasValue)
        {
            // Optional for dissolution: the workspace run of this method supplies the standard.
            var hplcMethod = await _db.HplcMethods.FirstOrDefaultAsync(m => m.Id == request.HplcMethodId.Value)
                ?? throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodNotFound, "HPLC method not found.");
            if (hplcMethod.SectionId != sectionId)
                throw new BusinessRuleException(MessageCodes.SolutionHplcMethodWrongLab, "The HPLC method belongs to another laboratory.");
            if (!hplcMethod.IsActive)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodInactive, "The HPLC method is inactive.");
            if (hplcMethod.Technique != HplcTechnique.Hplc)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDissolutionNeedsHplcMethod, "Dissolution needs an HPLC method.");
            if (hplcMethod.ResultMode != HplcResultMode.Assay)
                throw new BusinessRuleException(MessageCodes.HplcDissolutionNeedsAssayMethod, "Dissolution needs an HPLC assay method.");
            if (!string.IsNullOrWhiteSpace(hplcMethod.InternalStandardName))
                throw new BusinessRuleException(MessageCodes.HplcDissolutionNoInternalStandard, "Dissolution does not support internal-standard methods.");
        }
        else if (request.HplcMethodId.HasValue)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodOnlyForAssayOrDissolution, "HPLC method is only allowed for HPLC method assay and dissolution tests.");
        }

        ValidatePerContainerAndMoistureRole(request.WorkflowType, request.EquationType, request.TitrationType, request.PerContainer ?? false, request.MoistureRole ?? MoistureRole.None);

        var entity = new TestDefinition
        {
            Code = request.Code,
            DisplayName = request.DisplayName,
            SectionId = sectionId,
            WorkflowType = request.WorkflowType,
            PerContainer = request.PerContainer ?? false,
            MoistureRole = request.MoistureRole ?? MoistureRole.None,
            CoaDisplayOrder = CoaDisplayOrderRule.ForCreate(request.CoaDisplayOrder),
            EquationType = request.EquationType,
            RequiresSystemSuitability = request.RequiresSystemSuitability,
            MethodAbbreviation = methodAbbr,
            SstMaxRsdPercent = request.SstMaxRsdPercent,
            SstMinResolution = request.SstMinResolution,
            SstMaxTailingFactor = request.SstMaxTailingFactor,
            SstMinTheoreticalPlates = request.SstMinTheoreticalPlates,
            ReplicateCount = request.ReplicateCount,
            EvaluationBasis = request.EvaluationBasis,
            ConditionFields = request.ConditionFields,
            UsesTare = request.WorkflowType == WorkflowType.Gravimetric ? (request.UsesTare ?? false) : request.UsesTare,
            DissolutionS1Offset = request.WorkflowType == WorkflowType.Dissolution ? (request.DissolutionS1Offset ?? 5m) : request.DissolutionS1Offset,
            DissolutionS2MinOffset = request.WorkflowType == WorkflowType.Dissolution ? (request.DissolutionS2MinOffset ?? 15m) : request.DissolutionS2MinOffset,
            DissolutionS3MinOffset = request.WorkflowType == WorkflowType.Dissolution ? (request.DissolutionS3MinOffset ?? 25m) : request.DissolutionS3MinOffset,
            DissolutionS3MaxBelowS2Min = request.WorkflowType == WorkflowType.Dissolution ? (request.DissolutionS3MaxBelowS2Min ?? 2m) : request.DissolutionS3MaxBelowS2Min,
            DisintegrationStage1Units = request.WorkflowType == WorkflowType.Disintegration ? (request.DisintegrationStage1Units ?? 6) : request.DisintegrationStage1Units,
            DisintegrationStage2Units = request.WorkflowType == WorkflowType.Disintegration ? (request.DisintegrationStage2Units ?? 12) : request.DisintegrationStage2Units,
            DisintegrationMaxStage1Failures = request.WorkflowType == WorkflowType.Disintegration ? (request.DisintegrationMaxStage1Failures ?? 2) : request.DisintegrationMaxStage1Failures,
            DisintegrationMinPassTotal = request.WorkflowType == WorkflowType.Disintegration ? (request.DisintegrationMinPassTotal ?? 16) : request.DisintegrationMinPassTotal,
            WvUnitCount = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvUnitCount ?? 20) : request.WvUnitCount,
            WvTabletBand1MaxMg = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletBand1MaxMg ?? 130m) : request.WvTabletBand1MaxMg,
            WvTabletBand1Percent = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletBand1Percent ?? 10m) : request.WvTabletBand1Percent,
            WvTabletBand2MaxMg = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletBand2MaxMg ?? 324m) : request.WvTabletBand2MaxMg,
            WvTabletBand2Percent = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletBand2Percent ?? 7.5m) : request.WvTabletBand2Percent,
            WvTabletBand3Percent = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletBand3Percent ?? 5m) : request.WvTabletBand3Percent,
            WvTabletMaxOutside = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvTabletMaxOutside ?? 2) : request.WvTabletMaxOutside,
            WvCapsuleInnerPercent = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleInnerPercent ?? 10m) : request.WvCapsuleInnerPercent,
            WvCapsuleOuterPercent = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleOuterPercent ?? 25m) : request.WvCapsuleOuterPercent,
            WvCapsuleS1MaxOutside = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleS1MaxOutside ?? 2) : request.WvCapsuleS1MaxOutside,
            WvCapsuleS1MaxForRetest = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleS1MaxForRetest ?? 6) : request.WvCapsuleS1MaxForRetest,
            WvCapsuleS2ExtraUnits = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleS2ExtraUnits ?? 40) : request.WvCapsuleS2ExtraUnits,
            WvCapsuleS2MaxOutside = request.WorkflowType == WorkflowType.WeightVariation ? (request.WvCapsuleS2MaxOutside ?? 6) : request.WvCapsuleS2MaxOutside,
            HplcMethodId = request.WorkflowType is WorkflowType.HplcMethodAssay or WorkflowType.Dissolution ? request.HplcMethodId : null,
            TitrationType = request.TitrationType,
            TitrationNonAqueous = request.TitrationNonAqueous,
            TitrationMode = request.TitrationMode,
            TitrationCalculation = request.TitrationCalculation,
            TitrantSolutionMasterId = request.TitrantSolutionMasterId,
            TitrationEquivalencyFactor = request.TitrationEquivalencyFactor,
            TitrationBlankRequired = request.TitrationBlankRequired,
            TitrationExcessSolutionMasterId = request.TitrationExcessSolutionMasterId,
            TitrationExcessVolumeMl = request.TitrationExcessVolumeMl,
            TitrationMaxRsdPercent = request.TitrationMaxRsdPercent,
            TitrationEndpoint = request.TitrationEndpoint,
            TitrationIndicatorEntryId = request.TitrationIndicatorEntryId,
            TitrationTempCorrection = request.TitrationTempCorrection,
            TitrationExpansionCoefficient = request.TitrationExpansionCoefficient,
            TitrationStandardEntryId = request.TitrationStandardEntryId,
            UvCalculationMode = request.WorkflowType == WorkflowType.UvSpectrophotometry ? request.UvCalculationMode : null,
            UvSpecificAbsorbance = request.WorkflowType == WorkflowType.UvSpectrophotometry ? request.UvSpecificAbsorbance : null,
            UvTotalVolumeMl = request.WorkflowType == WorkflowType.UvSpectrophotometry ? request.UvTotalVolumeMl : null,
            UvStandardVolumeMl = request.WorkflowType == WorkflowType.UvSpectrophotometry ? request.UvStandardVolumeMl : null,
            UvStandardEntryId = request.WorkflowType == WorkflowType.UvSpectrophotometry ? request.UvStandardEntryId : null
        };
        await TitrationDefinitionRules.NormalizeAndValidateAsync(_db, entity);
        await NormalizeUvStandardEntryAsync(entity);
        await ApplyPhyschemAreaAsync(entity, request.PhyschemArea);
        await ApplyCleaningGroupAsync(entity, request.CleaningGroup, ct);
        await IcpTestDefinitionRules.ApplyAsync(_db, entity, request.WorkflowType == WorkflowType.IcpMethodAssay,
            request.IcpMode, request.IcpSampleForm, request.IcpTheoreticalAmount, request.IcpSpecificGravity, request.IcpElements, dryRun: dryRun);
        return entity;
    }

    // One transaction: the titration change and its audit event commit or roll back together.
    public Task<TestDefinitionResponse> UpdateTestDefinitionAsync(
        int currentUserId,
        int id,
        UpdateTestDefinitionRequest request,
        string? changeReason = null,
        CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => UpdateTestDefinitionCoreAsync(currentUserId, id, request, changeReason, cancellationToken));

    private async Task<TestDefinitionResponse> UpdateTestDefinitionCoreAsync(
        int currentUserId,
        int id,
        UpdateTestDefinitionRequest request,
        string? changeReason,
        CancellationToken cancellationToken)
    {
        var entity = await _db.TestDefinitions.Include(t => t.IcpElements).Include(t => t.Section).FirstOrDefaultAsync(t => t.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.TestDefinitionRecordNotFound,
                $"Test {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);
        await TestConfigurationScope.EnsureCanConfigureAsync(_scope, currentUserId, entity.SectionId, cancellationToken);

        var effectiveReason = changeReason ?? request.ChangeReason;
        await _reasonGuard.EnsureAsync(MasterRecordType.TestDefinition, id, ChangeKind.Edit, effectiveReason, currentUserId, cancellationToken);

        var currentSectionId = entity.SectionId;
        var targetSectionId = request.SectionId.HasValue && request.SectionId.Value != entity.SectionId
            ? await _scope.ResolveSectionForCreateAsync(currentUserId, request.SectionId, access: SectionAccess.Configure)
            : currentSectionId;
        var grant = await _gate.EnsureAllowedForSectionsAsync(
            [currentSectionId, targetSectionId], QualityLinkTargetType.TestDefinition, id, entity.Code, cancellationToken);
        using var _ = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");

        var previousElements = entity.IcpElements.ToArray();
        var titrationBefore = entity.WorkflowType == WorkflowType.Titration
            ? JsonSerializer.Serialize(TitrationDefinitionRules.Snapshot(entity), SnapshotJson.Options) : null;
        var moistureRoleBefore = entity.MoistureRole;

        await PrepareUpdateTestDefinitionAsync(entity, currentUserId, id, request, dryRun: false, cancellationToken);

        (string? Before, string After, string Reason)? titrationAudit = null;
        if (entity.WorkflowType == WorkflowType.Titration || titrationBefore != null)
        {
            var titrationAfter = JsonSerializer.Serialize(TitrationDefinitionRules.Snapshot(entity), SnapshotJson.Options);
            if (titrationAfter != titrationBefore)
            {
                var reason = effectiveReason?.Trim();
                if (string.IsNullOrEmpty(reason) || reason.Length < 5 || reason.Length > 500)
                    throw new BusinessRuleException(MessageCodes.TestDefinitionTitrationChangeReasonRequired, "A reason for change is required when titration settings change.");
                titrationAudit = (titrationBefore, titrationAfter, reason);
            }
        }

        // A moisture role change on any other workflow (e.g. loss on drying) moves every dried-basis assay of the
        // item, so it needs the same reason and an audit row.
        (string Reason, MoistureRole Before)? roleAudit = null;
        if (titrationAudit is null && entity.MoistureRole != moistureRoleBefore)
        {
            var reason = effectiveReason?.Trim();
            if (string.IsNullOrEmpty(reason) || reason.Length < 5 || reason.Length > 500)
                throw new BusinessRuleException(MessageCodes.TestDefinitionMoistureRoleChangeReasonRequired, "A reason for change is required when the moisture role changes.");
            roleAudit = (reason, moistureRoleBefore);
        }

        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        await _db.SaveChangesAsync(cancellationToken);
        var elementIds = previousElements.Concat(entity.IcpElements)
            .Select(e => e.Id.ToString(CultureInfo.InvariantCulture)).ToHashSet();
        var testId = entity.Id.ToString(CultureInfo.InvariantCulture);
        await _gate.RecordAppliedAsync(grant, audit =>
            (audit.EntityName == nameof(TestDefinition) && audit.EntityId == testId) ||
            (audit.EntityName == nameof(TestDefinitionIcpElement) && elementIds.Contains(audit.EntityId)),
            cancellationToken);

        if (titrationAudit is { } a)
        {
            _db.CurrentUserId = currentUserId;
            var titrationReason = grant is null ? a.Reason : $"{a.Reason} Change control {grant.Number}";
            await _audit.RecordUserEventAsync("TestDefinition.TitrationChanged", AuditActionCategory.Configuration,
                "TestDefinition", entityId: entity.Id.ToString(),
                changes: new[] { new AuditFieldChange("Titration", a.Before, a.After) }, reason: titrationReason);
        }

        if (roleAudit is { } r)
        {
            _db.CurrentUserId = currentUserId;
            var roleReason = grant is null ? r.Reason : $"{r.Reason} Change control {grant.Number}";
            await _audit.RecordUserEventAsync("TestDefinition.MoistureRoleChanged", AuditActionCategory.Configuration,
                "TestDefinition", entityId: entity.Id.ToString(),
                changes: new[] { new AuditFieldChange("MoistureRole", r.Before.ToString(), entity.MoistureRole.ToString()) }, reason: roleReason);
        }

        return TestDefinitionResponse.From(entity);
    }

    private async Task PrepareUpdateTestDefinitionAsync(
        TestDefinition entity,
        int currentUserId,
        int id,
        UpdateTestDefinitionRequest request,
        bool dryRun,
        CancellationToken cancellationToken)
    {
        var moistureRoleBefore = entity.MoistureRole;

        if (string.IsNullOrWhiteSpace(request.Code))
            throw new BusinessRuleException(MessageCodes.TestDefinitionCodeRequired, "Code is required.");
        if (string.IsNullOrWhiteSpace(request.DisplayName))
            throw new BusinessRuleException(MessageCodes.TestDefinitionDisplayNameRequired, "Display name is required.");

        if (request.EquationType == EquationType.CalibrationCurve || request.WorkflowType == WorkflowType.ElementalAssay)
            throw new BusinessRuleException(MessageCodes.TestDefinitionElementalAssayRetired, "Elemental assay tests are retired; use an ICP method assay test.");

        if (await _db.TestDefinitions.AnyAsync(t => t.Code == request.Code && t.Id != id, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.TestDefinitionCodeAlreadyExists,
                $"Test code \"{request.Code}\" already exists in the Test Master.",
                new Dictionary<string, string> { ["code"] = request.Code });

        // Only a member of the test's section may change it, and only into a
        // section they belong to.
        await TestConfigurationScope.EnsureCanConfigureAsync(_scope, currentUserId, entity.SectionId, cancellationToken);
        if (request.SectionId.HasValue && request.SectionId.Value != entity.SectionId)
            entity.SectionId = await _scope.ResolveSectionForCreateAsync(currentUserId, request.SectionId, access: SectionAccess.Configure);

        var effectiveRequiresSst = request.RequiresSystemSuitability ?? entity.RequiresSystemSuitability;
        var effectiveEquationType = request.EquationType ?? entity.EquationType;
        var effectiveWorkflowType = request.WorkflowType ?? entity.WorkflowType;
        var effectiveMethodAbbr = request.MethodAbbreviation != null
            ? (string.IsNullOrWhiteSpace(request.MethodAbbreviation) ? null : request.MethodAbbreviation.Trim().ToUpperInvariant())
            : entity.MethodAbbreviation;

        var effectiveReplicateCount = request.ReplicateCount ?? entity.ReplicateCount;
        var effectiveEvaluationBasis = request.EvaluationBasis ?? entity.EvaluationBasis;
        var effectiveConditionFields = request.ConditionFields ?? entity.ConditionFields;
        var effectiveUsesTare = request.UsesTare ?? entity.UsesTare;
        var effectiveUvCalculationMode = request.UvCalculationMode ?? entity.UvCalculationMode;
        var effectiveUvSpecificAbsorbance = request.UvSpecificAbsorbance ?? entity.UvSpecificAbsorbance;
        var effectiveUvTotalVolumeMl = request.UvTotalVolumeMl ?? entity.UvTotalVolumeMl;
        var effectiveUvStandardVolumeMl = request.UvStandardVolumeMl ?? entity.UvStandardVolumeMl;

        if (effectiveConditionFields != null && effectiveConditionFields.Length > 500)
            throw new BusinessRuleException(MessageCodes.TestDefinitionConditionFieldsTooLong, "Condition fields cannot exceed 500 characters.");

        if ((effectiveWorkflowType == WorkflowType.Disintegration || effectiveEquationType == EquationType.Disintegration) && effectiveRequiresSst)
            throw new BusinessRuleException(MessageCodes.TestDefinitionDisintegrationNoSystemSuitability, "Disintegration tests must not require system suitability.");

        if ((effectiveWorkflowType == WorkflowType.WeightVariation || effectiveEquationType == EquationType.WeightVariation) && effectiveRequiresSst)
            throw new BusinessRuleException(MessageCodes.TestDefinitionWeightVariationNoSystemSuitability, "Weight variation tests must not require system suitability.");

        if (effectiveRequiresSst)
        {
            if (string.IsNullOrEmpty(effectiveMethodAbbr))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationRequired, "Method abbreviation is required when system suitability is enabled.");

            if (!System.Text.RegularExpressions.Regex.IsMatch(effectiveMethodAbbr, "^[A-Z0-9-]{1,20}$"))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationInvalid, "Method abbreviation must be 1-20 uppercase alphanumeric characters or hyphens.");
        }
        else if (effectiveMethodAbbr != null)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(effectiveMethodAbbr, "^[A-Z0-9-]{1,20}$"))
                throw new BusinessRuleException(MessageCodes.TestDefinitionMethodAbbreviationInvalid, "Method abbreviation must be 1-20 uppercase alphanumeric characters or hyphens.");
        }

        if (effectiveEquationType == EquationType.Measurement)
        {
            if (effectiveWorkflowType != WorkflowType.Measurement)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeMeasurement, "Workflow type must be Measurement when equation type is Measurement.");

            if (!effectiveReplicateCount.HasValue || effectiveReplicateCount.Value < 1 || effectiveReplicateCount.Value > 30)
                throw new BusinessRuleException(MessageCodes.TestDefinitionMeasurementReplicateCountRange, "Replicate count must be between 1 and 30 when equation type is Measurement.");

            if (!effectiveEvaluationBasis.HasValue)
                throw new BusinessRuleException(MessageCodes.TestDefinitionMeasurementEvaluationBasisRequired, "Evaluation basis is required when equation type is Measurement.");
        }
        else if (effectiveWorkflowType == WorkflowType.Measurement)
        {
            if (effectiveEquationType != EquationType.Measurement)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeMeasurement, "Equation type must be Measurement when workflow type is Measurement.");
        }

        if (effectiveEquationType is EquationType.GravimetricLoss or EquationType.GravimetricResidue)
        {
            if (effectiveWorkflowType != WorkflowType.Gravimetric)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionWorkflowMustBeGravimetric,
                    $"Workflow type must be Gravimetric when equation type is {effectiveEquationType}.",
                    new Dictionary<string, string> { ["equationType"] = effectiveEquationType.ToString() });

            if (!effectiveReplicateCount.HasValue || effectiveReplicateCount.Value < 1 || effectiveReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {effectiveEquationType}.",
                    new Dictionary<string, string> { ["equationType"] = effectiveEquationType.ToString() });
        }
        else if (effectiveWorkflowType == WorkflowType.Gravimetric)
        {
            if (effectiveEquationType is not (EquationType.GravimetricLoss or EquationType.GravimetricResidue))
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeGravimetric, "Equation type must be GravimetricLoss or GravimetricResidue when workflow type is Gravimetric.");

            if (!effectiveReplicateCount.HasValue || effectiveReplicateCount.Value < 1 || effectiveReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {effectiveEquationType}.",
                    new Dictionary<string, string> { ["equationType"] = effectiveEquationType.ToString() });
        }

        if (effectiveEquationType == EquationType.UvSpectrophotometry)
        {
            if (effectiveWorkflowType != WorkflowType.UvSpectrophotometry)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeUvSpectrophotometry, "Workflow type must be UvSpectrophotometry when equation type is UvSpectrophotometry.");

            if (!effectiveReplicateCount.HasValue || effectiveReplicateCount.Value < 1 || effectiveReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {effectiveEquationType}.",
                    new Dictionary<string, string> { ["equationType"] = effectiveEquationType.ToString() });
        }
        else if (effectiveWorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (effectiveEquationType != EquationType.UvSpectrophotometry)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeUvSpectrophotometry, "Equation type must be UvSpectrophotometry when workflow type is UvSpectrophotometry.");

            if (!effectiveReplicateCount.HasValue || effectiveReplicateCount.Value < 1 || effectiveReplicateCount.Value > 30)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionReplicateCountRangeForEquation,
                    $"Replicate count must be between 1 and 30 when equation type is {effectiveEquationType}.",
                    new Dictionary<string, string> { ["equationType"] = effectiveEquationType.ToString() });
        }

        if (effectiveWorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (!effectiveUvCalculationMode.HasValue)
                throw new BusinessRuleException(MessageCodes.UvCalculationModeRequired, "A UV test needs a calculation mode.");
            if (!Enum.IsDefined(effectiveUvCalculationMode.Value))
                throw new BusinessRuleException(MessageCodes.TestDefinitionUnknownUvCalculationMode, "Unknown UV calculation mode.");

            if (effectiveUvCalculationMode.Value == UvCalculationMode.SpecificAbsorbanceAssay)
            {
                if (!effectiveUvSpecificAbsorbance.HasValue || effectiveUvSpecificAbsorbance.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvSpecificAbsorbanceRequired, "This UV mode needs a specific absorbance above 0.");
                if (!effectiveUvTotalVolumeMl.HasValue || effectiveUvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
            }
            else if (effectiveUvCalculationMode.Value == UvCalculationMode.SpecificAbsorbanceValue)
            {
                if (!effectiveUvTotalVolumeMl.HasValue || effectiveUvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
            }
            else if (effectiveUvCalculationMode.Value == UvCalculationMode.StandardComparison)
            {
                if (!effectiveUvTotalVolumeMl.HasValue || effectiveUvTotalVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvTotalVolumeRequired, "This UV mode needs a total volume above 0.");
                if (!effectiveUvStandardVolumeMl.HasValue || effectiveUvStandardVolumeMl.Value <= 0m)
                    throw new BusinessRuleException(MessageCodes.UvStandardVolumeRequired, "A UV test against a standard needs a standard volume above 0.");
            }
        }
        else if (request.UvCalculationMode.HasValue || request.UvSpecificAbsorbance.HasValue || request.UvTotalVolumeMl.HasValue || request.UvStandardVolumeMl.HasValue || request.UvStandardEntryId.HasValue)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionUvFieldsOnlyForUv, "UV fields are only allowed for UV spectrophotometry tests.");
        }

        if (effectiveEquationType == EquationType.Qualitative)
        {
            if (effectiveWorkflowType != WorkflowType.Qualitative)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeQualitative, "Workflow type must be Qualitative when equation type is Qualitative.");
        }
        else if (effectiveWorkflowType == WorkflowType.Qualitative)
        {
            if (effectiveEquationType != EquationType.Qualitative)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeQualitative, "Equation type must be Qualitative when workflow type is Qualitative.");
        }

        if (effectiveEquationType == EquationType.Dissolution)
        {
            if (effectiveWorkflowType != WorkflowType.Dissolution)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeDissolution, "Workflow type must be Dissolution when equation type is Dissolution.");
        }
        else if (effectiveWorkflowType == WorkflowType.Dissolution)
        {
            if (effectiveEquationType != EquationType.Dissolution)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeDissolution, "Equation type must be Dissolution when workflow type is Dissolution.");
        }

        if (effectiveWorkflowType == WorkflowType.Dissolution)
        {
            if (!effectiveRequiresSst)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDissolutionRequiresSystemSuitability, "Dissolution tests must require system suitability: the standard comes from the HPLC run the sample is assigned to.");

            var effectiveS1 = request.DissolutionS1Offset ?? entity.DissolutionS1Offset;
            var effectiveS2 = request.DissolutionS2MinOffset ?? entity.DissolutionS2MinOffset;
            var effectiveS3 = request.DissolutionS3MinOffset ?? entity.DissolutionS3MinOffset;
            var effectiveMaxBelow = request.DissolutionS3MaxBelowS2Min ?? entity.DissolutionS3MaxBelowS2Min;

            if (!effectiveS1.HasValue || !effectiveS2.HasValue || !effectiveS3.HasValue || !effectiveMaxBelow.HasValue)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDissolutionStageOffsetsRequired, "Dissolution stage offsets are required for Dissolution tests.");

            if (effectiveS1.Value < 0 || effectiveS2.Value < 0 || effectiveS3.Value < 0 || effectiveMaxBelow.Value < 0)
                throw new BusinessRuleException(MessageCodes.DissolutionStageOffsetsNonNegative, "Dissolution stage offsets must be greater than or equal to zero.");
        }

        if (effectiveEquationType == EquationType.Disintegration)
        {
            if (effectiveWorkflowType != WorkflowType.Disintegration)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeDisintegration, "Workflow type must be Disintegration when equation type is Disintegration.");
        }
        else if (effectiveWorkflowType == WorkflowType.Disintegration)
        {
            if (effectiveEquationType != EquationType.Disintegration)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeDisintegration, "Equation type must be Disintegration when workflow type is Disintegration.");
        }

        if (effectiveWorkflowType == WorkflowType.Disintegration)
        {
            if (effectiveRequiresSst)
                throw new BusinessRuleException(MessageCodes.TestDefinitionDisintegrationNoSystemSuitability, "Disintegration tests must not require system suitability.");

            var effectiveS1 = request.DisintegrationStage1Units ?? entity.DisintegrationStage1Units ?? 6;
            var effectiveS2 = request.DisintegrationStage2Units ?? entity.DisintegrationStage2Units ?? 12;
            var effectiveMaxF1 = request.DisintegrationMaxStage1Failures ?? entity.DisintegrationMaxStage1Failures ?? 2;
            var effectiveMinPass = request.DisintegrationMinPassTotal ?? entity.DisintegrationMinPassTotal ?? 16;

            if (effectiveS1 < 1 || effectiveS2 < 1)
                throw new BusinessRuleException(MessageCodes.DisintegrationStageUnitsMinOne, "Disintegration stage units must be greater than or equal to 1.");
            if (effectiveMaxF1 < 0 || effectiveMaxF1 >= effectiveS1)
                throw new BusinessRuleException(
                    MessageCodes.DisintegrationMaxStage1FailuresRange,
                    $"Disintegration maximum Stage 1 failures must be between 0 and {effectiveS1 - 1}.",
                    new Dictionary<string, string> { ["max"] = (effectiveS1 - 1).ToString(CultureInfo.InvariantCulture) });
            if (effectiveMinPass < 1 || effectiveMinPass > effectiveS1 + effectiveS2)
                throw new BusinessRuleException(
                    MessageCodes.DisintegrationMinPassTotalRange,
                    $"Disintegration minimum pass total must be between 1 and {effectiveS1 + effectiveS2}.",
                    new Dictionary<string, string> { ["total"] = (effectiveS1 + effectiveS2).ToString(CultureInfo.InvariantCulture) });
        }

        if (effectiveEquationType == EquationType.WeightVariation)
        {
            if (effectiveWorkflowType != WorkflowType.WeightVariation)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeWeightVariation, "Workflow type must be WeightVariation when equation type is WeightVariation.");
        }
        else if (effectiveWorkflowType == WorkflowType.WeightVariation)
        {
            if (effectiveEquationType != EquationType.WeightVariation)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeWeightVariation, "Equation type must be WeightVariation when workflow type is WeightVariation.");
        }

        if (effectiveWorkflowType == WorkflowType.WeightVariation)
        {
            if (effectiveRequiresSst)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWeightVariationNoSystemSuitability, "Weight variation tests must not require system suitability.");

            var effectiveUnitCount = request.WvUnitCount ?? entity.WvUnitCount ?? 20;
            var effectiveBand1Mg = request.WvTabletBand1MaxMg ?? entity.WvTabletBand1MaxMg ?? 130m;
            var effectiveBand1Pct = request.WvTabletBand1Percent ?? entity.WvTabletBand1Percent ?? 10m;
            var effectiveBand2Mg = request.WvTabletBand2MaxMg ?? entity.WvTabletBand2MaxMg ?? 324m;
            var effectiveBand2Pct = request.WvTabletBand2Percent ?? entity.WvTabletBand2Percent ?? 7.5m;
            var effectiveBand3Pct = request.WvTabletBand3Percent ?? entity.WvTabletBand3Percent ?? 5m;
            var effectiveTabMaxOutside = request.WvTabletMaxOutside ?? entity.WvTabletMaxOutside ?? 2;

            var effectiveCapInnerPct = request.WvCapsuleInnerPercent ?? entity.WvCapsuleInnerPercent ?? 10m;
            var effectiveCapOuterPct = request.WvCapsuleOuterPercent ?? entity.WvCapsuleOuterPercent ?? 25m;
            var effectiveCapS1MaxOutside = request.WvCapsuleS1MaxOutside ?? entity.WvCapsuleS1MaxOutside ?? 2;
            var effectiveCapS1MaxRetest = request.WvCapsuleS1MaxForRetest ?? entity.WvCapsuleS1MaxForRetest ?? 6;
            var effectiveCapS2Extra = request.WvCapsuleS2ExtraUnits ?? entity.WvCapsuleS2ExtraUnits ?? 40;
            var effectiveCapS2MaxOutside = request.WvCapsuleS2MaxOutside ?? entity.WvCapsuleS2MaxOutside ?? 6;

            if (effectiveUnitCount < 1 || effectiveCapS2Extra < 1)
                throw new BusinessRuleException(MessageCodes.WeightVariationUnitCountMinOne, "Weight variation unit count and extra units must be greater than or equal to 1.");
            if (effectiveTabMaxOutside < 0 || effectiveCapS1MaxOutside < 0 || effectiveCapS2MaxOutside < 0)
                throw new BusinessRuleException(MessageCodes.WeightVariationMaxOutsideNonNegative, "Weight variation maximum outside counts must be greater than or equal to 0.");
            if (effectiveBand1Mg <= 0m || effectiveBand2Mg <= 0m)
                throw new BusinessRuleException(MessageCodes.WeightVariationTabletBandWeightLimitsPositive, "Weight variation tablet band weight limits must be greater than zero.");
            if (effectiveBand1Pct <= 0m || effectiveBand2Pct <= 0m || effectiveBand3Pct <= 0m || effectiveCapInnerPct <= 0m || effectiveCapOuterPct <= 0m)
                throw new BusinessRuleException(MessageCodes.WeightVariationPercentagesPositive, "Weight variation percentages must be greater than zero.");
            if (effectiveBand1Mg >= effectiveBand2Mg)
                throw new BusinessRuleException(MessageCodes.WeightVariationTabletBandOrder, "Weight variation Tablet Band 1 Max Mg must be less than Band 2 Max Mg.");
            if (effectiveCapInnerPct >= effectiveCapOuterPct)
                throw new BusinessRuleException(MessageCodes.WeightVariationCapsulePercentageOrder, "Weight variation capsule inner percentage must be less than outer percentage.");
            if (effectiveCapS1MaxOutside >= effectiveCapS1MaxRetest || effectiveCapS1MaxRetest > effectiveUnitCount)
                throw new BusinessRuleException(MessageCodes.WeightVariationCapsuleS1Order, "Weight variation capsule Stage 1 max outside must be less than Stage 1 max for retest, which must be less than or equal to unit count.");
            if (effectiveCapS2MaxOutside >= effectiveUnitCount + effectiveCapS2Extra)
                throw new BusinessRuleException(
                    MessageCodes.WeightVariationCapsuleS2MaxOutsideTooHigh,
                    $"Weight variation capsule Stage 2 max outside must be less than total units ({effectiveUnitCount + effectiveCapS2Extra}).",
                    new Dictionary<string, string> { ["total"] = (effectiveUnitCount + effectiveCapS2Extra).ToString(CultureInfo.InvariantCulture) });
        }

        // Retired: the old HPLC types and Standard-Comparison are replaced by HPLC method assay.
        if ((request.WorkflowType is WorkflowType.HplcAssay or WorkflowType.HplcMultiAnalyte or WorkflowType.StandardComparison)
            || (request.EquationType is EquationType.HplcAssay or EquationType.HplcMultiAnalyte or EquationType.StandardComparison))
            throw new BusinessRuleException(MessageCodes.TestDefinitionLegacyHplcRetired, "HPLC Assay, HPLC Multi-Analyte and Standard-Comparison are retired; use HPLC method assay.");

        // ICP workspace: IcpMethodAssay tests define their own elements; the run calibration
        // (not system suitability) is the gate.
        if (effectiveEquationType == EquationType.IcpMethodAssay)
        {
            if (effectiveWorkflowType != WorkflowType.IcpMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeIcpMethodAssay, "Workflow type must be IcpMethodAssay when equation type is IcpMethodAssay.");
        }
        else if (effectiveWorkflowType == WorkflowType.IcpMethodAssay)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeIcpMethodAssay, "Equation type must be IcpMethodAssay when workflow type is IcpMethodAssay.");
        }

        if (effectiveWorkflowType == WorkflowType.IcpMethodAssay && effectiveRequiresSst)
            throw new BusinessRuleException(MessageCodes.TestDefinitionIcpUsesCalibrationNotSst, "ICP method assay tests use the run calibration, not system suitability.");
        await IcpTestDefinitionRules.ApplyAsync(_db, entity, effectiveWorkflowType == WorkflowType.IcpMethodAssay,
            request.IcpMode, request.IcpSampleForm, request.IcpTheoreticalAmount, request.IcpSpecificGravity, request.IcpElements, dryRun: dryRun);

        if (effectiveRequiresSst && effectiveWorkflowType is not (WorkflowType.HplcMethodAssay or WorkflowType.Dissolution))
            throw new BusinessRuleException(MessageCodes.TestDefinitionSstOnlyForHplcOrDissolution, "Only HPLC method assay and dissolution tests can require system suitability.");

        // HPLC chain S3: HplcMethodAssay tests carry no analytes/SST criteria of
        // their own - everything comes from the linked HplcMethod (spec 3.4).
        if (effectiveEquationType == EquationType.HplcMethodAssay)
        {
            if (effectiveWorkflowType != WorkflowType.HplcMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionWorkflowMustBeHplcMethodAssay, "Workflow type must be HplcMethodAssay when equation type is HplcMethodAssay.");
        }
        else if (effectiveWorkflowType == WorkflowType.HplcMethodAssay)
        {
            if (effectiveEquationType != EquationType.HplcMethodAssay)
                throw new BusinessRuleException(MessageCodes.TestDefinitionEquationMustBeHplcMethodAssay, "Equation type must be HplcMethodAssay when workflow type is HplcMethodAssay.");
        }

        var effectiveHplcMethodId = request.HplcMethodId ?? entity.HplcMethodId;
        if (effectiveWorkflowType == WorkflowType.HplcMethodAssay)
        {
            if (!effectiveRequiresSst)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodAssayRequiresSst, "HPLC method assay tests must require system suitability.");

            if (!effectiveHplcMethodId.HasValue)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodRequiredForAssay, "HPLC method is required for HPLC method assay tests.");

            var hplcMethod = await _db.HplcMethods.FirstOrDefaultAsync(m => m.Id == effectiveHplcMethodId.Value)
                ?? throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodNotFound, "HPLC method not found.");
            if (hplcMethod.SectionId != entity.SectionId)
                throw new BusinessRuleException(MessageCodes.SolutionHplcMethodWrongLab, "The HPLC method belongs to another laboratory.");

            // Active is only enforced when the method is actually changing -
            // an existing test keeps working if its method is later deactivated.
            var methodChanged = effectiveHplcMethodId != entity.HplcMethodId;
            if (!hplcMethod.IsActive && methodChanged)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodInactive, "The HPLC method is inactive.");
        }
        else if (effectiveWorkflowType == WorkflowType.Dissolution && effectiveHplcMethodId.HasValue)
        {
            var hplcMethod = await _db.HplcMethods.FirstOrDefaultAsync(m => m.Id == effectiveHplcMethodId.Value)
                ?? throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodNotFound, "HPLC method not found.");
            if (hplcMethod.SectionId != entity.SectionId)
                throw new BusinessRuleException(MessageCodes.SolutionHplcMethodWrongLab, "The HPLC method belongs to another laboratory.");
            if (hplcMethod.ResultMode != HplcResultMode.Assay)
                throw new BusinessRuleException(MessageCodes.HplcDissolutionNeedsAssayMethod, "Dissolution needs an HPLC assay method.");
            if (!string.IsNullOrWhiteSpace(hplcMethod.InternalStandardName))
                throw new BusinessRuleException(MessageCodes.HplcDissolutionNoInternalStandard, "Dissolution does not support internal-standard methods.");
            if (!hplcMethod.IsActive && effectiveHplcMethodId != entity.HplcMethodId)
                throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodInactive, "The HPLC method is inactive.");
        }
        else if (effectiveHplcMethodId.HasValue)
        {
            throw new BusinessRuleException(MessageCodes.TestDefinitionHplcMethodOnlyForAssayOrDissolution, "HPLC method is only allowed for HPLC method assay and dissolution tests.");
        }

        await ApplyPhyschemAreaAsync(entity, request.PhyschemArea ?? entity.PhyschemArea); // before entity.Code changes: specs are keyed by the old code
        entity.Code = request.Code;
        entity.DisplayName = request.DisplayName;
        if (request.WorkflowType.HasValue) entity.WorkflowType = request.WorkflowType.Value;
        if (request.EquationType.HasValue) entity.EquationType = request.EquationType.Value;
        if (request.RequiresSystemSuitability.HasValue) entity.RequiresSystemSuitability = request.RequiresSystemSuitability.Value;
        if (request.MethodAbbreviation != null) entity.MethodAbbreviation = effectiveMethodAbbr;
        if (request.SstMaxRsdPercent.HasValue) entity.SstMaxRsdPercent = request.SstMaxRsdPercent;
        if (request.SstMinResolution.HasValue) entity.SstMinResolution = request.SstMinResolution;
        if (request.SstMaxTailingFactor.HasValue) entity.SstMaxTailingFactor = request.SstMaxTailingFactor;
        if (request.SstMinTheoreticalPlates.HasValue) entity.SstMinTheoreticalPlates = request.SstMinTheoreticalPlates;
        if (request.ReplicateCount.HasValue) entity.ReplicateCount = request.ReplicateCount.Value;
        if (request.EvaluationBasis.HasValue) entity.EvaluationBasis = request.EvaluationBasis.Value;
        if (request.ConditionFields != null) entity.ConditionFields = request.ConditionFields;
        if (request.UsesTare.HasValue) entity.UsesTare = request.UsesTare.Value;
        else if (effectiveWorkflowType == WorkflowType.Gravimetric && !entity.UsesTare.HasValue) entity.UsesTare = false;
        if (request.DissolutionS1Offset.HasValue) entity.DissolutionS1Offset = request.DissolutionS1Offset.Value;
        else if (effectiveWorkflowType == WorkflowType.Dissolution && !entity.DissolutionS1Offset.HasValue) entity.DissolutionS1Offset = 5m;
        if (request.DissolutionS2MinOffset.HasValue) entity.DissolutionS2MinOffset = request.DissolutionS2MinOffset.Value;
        else if (effectiveWorkflowType == WorkflowType.Dissolution && !entity.DissolutionS2MinOffset.HasValue) entity.DissolutionS2MinOffset = 15m;
        if (request.DissolutionS3MinOffset.HasValue) entity.DissolutionS3MinOffset = request.DissolutionS3MinOffset.Value;
        else if (effectiveWorkflowType == WorkflowType.Dissolution && !entity.DissolutionS3MinOffset.HasValue) entity.DissolutionS3MinOffset = 25m;
        if (request.DissolutionS3MaxBelowS2Min.HasValue) entity.DissolutionS3MaxBelowS2Min = request.DissolutionS3MaxBelowS2Min.Value;
        else if (effectiveWorkflowType == WorkflowType.Dissolution && !entity.DissolutionS3MaxBelowS2Min.HasValue) entity.DissolutionS3MaxBelowS2Min = 2m;
        if (request.DisintegrationStage1Units.HasValue) entity.DisintegrationStage1Units = request.DisintegrationStage1Units.Value;
        else if (effectiveWorkflowType == WorkflowType.Disintegration && !entity.DisintegrationStage1Units.HasValue) entity.DisintegrationStage1Units = 6;
        if (request.DisintegrationStage2Units.HasValue) entity.DisintegrationStage2Units = request.DisintegrationStage2Units.Value;
        else if (effectiveWorkflowType == WorkflowType.Disintegration && !entity.DisintegrationStage2Units.HasValue) entity.DisintegrationStage2Units = 12;
        if (request.DisintegrationMaxStage1Failures.HasValue) entity.DisintegrationMaxStage1Failures = request.DisintegrationMaxStage1Failures.Value;
        else if (effectiveWorkflowType == WorkflowType.Disintegration && !entity.DisintegrationMaxStage1Failures.HasValue) entity.DisintegrationMaxStage1Failures = 2;
        if (request.DisintegrationMinPassTotal.HasValue) entity.DisintegrationMinPassTotal = request.DisintegrationMinPassTotal.Value;
        else if (effectiveWorkflowType == WorkflowType.Disintegration && !entity.DisintegrationMinPassTotal.HasValue) entity.DisintegrationMinPassTotal = 16;
        if (request.WvUnitCount.HasValue) entity.WvUnitCount = request.WvUnitCount.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvUnitCount.HasValue) entity.WvUnitCount = 20;
        if (request.WvTabletBand1MaxMg.HasValue) entity.WvTabletBand1MaxMg = request.WvTabletBand1MaxMg.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletBand1MaxMg.HasValue) entity.WvTabletBand1MaxMg = 130m;
        if (request.WvTabletBand1Percent.HasValue) entity.WvTabletBand1Percent = request.WvTabletBand1Percent.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletBand1Percent.HasValue) entity.WvTabletBand1Percent = 10m;
        if (request.WvTabletBand2MaxMg.HasValue) entity.WvTabletBand2MaxMg = request.WvTabletBand2MaxMg.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletBand2MaxMg.HasValue) entity.WvTabletBand2MaxMg = 324m;
        if (request.WvTabletBand2Percent.HasValue) entity.WvTabletBand2Percent = request.WvTabletBand2Percent.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletBand2Percent.HasValue) entity.WvTabletBand2Percent = 7.5m;
        if (request.WvTabletBand3Percent.HasValue) entity.WvTabletBand3Percent = request.WvTabletBand3Percent.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletBand3Percent.HasValue) entity.WvTabletBand3Percent = 5m;
        if (request.WvTabletMaxOutside.HasValue) entity.WvTabletMaxOutside = request.WvTabletMaxOutside.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvTabletMaxOutside.HasValue) entity.WvTabletMaxOutside = 2;
        if (request.WvCapsuleInnerPercent.HasValue) entity.WvCapsuleInnerPercent = request.WvCapsuleInnerPercent.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleInnerPercent.HasValue) entity.WvCapsuleInnerPercent = 10m;
        if (request.WvCapsuleOuterPercent.HasValue) entity.WvCapsuleOuterPercent = request.WvCapsuleOuterPercent.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleOuterPercent.HasValue) entity.WvCapsuleOuterPercent = 25m;
        if (request.WvCapsuleS1MaxOutside.HasValue) entity.WvCapsuleS1MaxOutside = request.WvCapsuleS1MaxOutside.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleS1MaxOutside.HasValue) entity.WvCapsuleS1MaxOutside = 2;
        if (request.WvCapsuleS1MaxForRetest.HasValue) entity.WvCapsuleS1MaxForRetest = request.WvCapsuleS1MaxForRetest.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleS1MaxForRetest.HasValue) entity.WvCapsuleS1MaxForRetest = 6;
        if (request.WvCapsuleS2ExtraUnits.HasValue) entity.WvCapsuleS2ExtraUnits = request.WvCapsuleS2ExtraUnits.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleS2ExtraUnits.HasValue) entity.WvCapsuleS2ExtraUnits = 40;
        if (request.WvCapsuleS2MaxOutside.HasValue) entity.WvCapsuleS2MaxOutside = request.WvCapsuleS2MaxOutside.Value;
        else if (effectiveWorkflowType == WorkflowType.WeightVariation && !entity.WvCapsuleS2MaxOutside.HasValue) entity.WvCapsuleS2MaxOutside = 6;
        if (request.PerContainer.HasValue) entity.PerContainer = request.PerContainer.Value;
        if (request.MoistureRole.HasValue) entity.MoistureRole = request.MoistureRole.Value;
        if (request.HasRequalificationMonths)
        {
            if (request.RequalificationMonths is < 1 or > 120)
                throw new BusinessRuleException(MessageCodes.CompetencyIntervalInvalid, "Use a requalification interval from 1 to 120 months, or leave it empty.");
            entity.RequalificationMonths = request.RequalificationMonths;
        }
        if (request.CoaDisplayOrder.HasValue) entity.CoaDisplayOrder = CoaDisplayOrderRule.ForUpdate(request.CoaDisplayOrder.Value);
        if (request.HplcMethodId.HasValue) entity.HplcMethodId = request.HplcMethodId;
        await ApplyCleaningGroupAsync(entity, request.CleaningGroup, cancellationToken); // after section and workflow type are set
        if (request.TitrationType.HasValue) entity.TitrationType = request.TitrationType;
        if (request.TitrationNonAqueous.HasValue) entity.TitrationNonAqueous = request.TitrationNonAqueous;
        if (request.TitrationMode.HasValue) entity.TitrationMode = request.TitrationMode;
        if (request.TitrationCalculation.HasValue) entity.TitrationCalculation = request.TitrationCalculation;
        if (request.TitrantSolutionMasterId.HasValue) entity.TitrantSolutionMasterId = request.TitrantSolutionMasterId;
        if (request.TitrationEquivalencyFactor.HasValue) entity.TitrationEquivalencyFactor = request.TitrationEquivalencyFactor;
        if (request.TitrationBlankRequired.HasValue) entity.TitrationBlankRequired = request.TitrationBlankRequired;
        if (request.TitrationExcessSolutionMasterId.HasValue) entity.TitrationExcessSolutionMasterId = request.TitrationExcessSolutionMasterId;
        if (request.TitrationExcessVolumeMl.HasValue) entity.TitrationExcessVolumeMl = request.TitrationExcessVolumeMl;
        if (request.TitrationMaxRsdPercent.HasValue) entity.TitrationMaxRsdPercent = request.TitrationMaxRsdPercent;
        if (request.TitrationEndpoint.HasValue) entity.TitrationEndpoint = request.TitrationEndpoint;
        if (request.TitrationIndicatorEntryId.HasValue) entity.TitrationIndicatorEntryId = request.TitrationIndicatorEntryId;
        if (request.TitrationTempCorrection.HasValue) entity.TitrationTempCorrection = request.TitrationTempCorrection;
        if (request.TitrationExpansionCoefficient.HasValue) entity.TitrationExpansionCoefficient = request.TitrationExpansionCoefficient;
        if (request.TitrationStandardEntryId.HasValue) entity.TitrationStandardEntryId = request.TitrationStandardEntryId;
        if (effectiveWorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (request.UvCalculationMode.HasValue) entity.UvCalculationMode = request.UvCalculationMode;
            if (request.UvSpecificAbsorbance.HasValue) entity.UvSpecificAbsorbance = request.UvSpecificAbsorbance;
            if (request.UvTotalVolumeMl.HasValue) entity.UvTotalVolumeMl = request.UvTotalVolumeMl;
            if (request.UvStandardVolumeMl.HasValue) entity.UvStandardVolumeMl = request.UvStandardVolumeMl;
            if (request.UvStandardEntryId.HasValue) entity.UvStandardEntryId = request.UvStandardEntryId;
        }
        else
        {
            entity.UvCalculationMode = null;
            entity.UvSpecificAbsorbance = null;
            entity.UvTotalVolumeMl = null;
            entity.UvStandardVolumeMl = null;
            entity.UvStandardEntryId = null;
        }
        ValidatePerContainerAndMoistureRole(entity.WorkflowType, entity.EquationType, entity.TitrationType, entity.PerContainer, entity.MoistureRole);
        await TitrationDefinitionRules.NormalizeAndValidateAsync(_db, entity);
        await NormalizeUvStandardEntryAsync(entity);
        if (entity.MoistureRole != moistureRoleBefore)
            await NotApplicableTestService.EnsureRoleChangeKeepsMoistureAsync(_db, entity.Code, entity.DisplayName, entity.MoistureRole);
    }

    public async Task<IReadOnlyList<FieldError>> ValidateTestDefinitionAsync(
        int currentUserId,
        ValidateTestDefinitionRequest request,
        int? id = null,
        CancellationToken cancellationToken = default)
    {
        var errors = new List<FieldError>();
        var effectiveId = id ?? request.Id ?? 0;

        try
        {
            if (effectiveId > 0)
            {
                var existing = await _db.TestDefinitions.AsNoTracking()
                    .Include(t => t.IcpElements)
                    .FirstOrDefaultAsync(t => t.Id == effectiveId, cancellationToken)
                    ?? throw new NotFoundException(
                        MessageCodes.TestDefinitionRecordNotFound,
                        $"Test {effectiveId} not found.",
                        new Dictionary<string, string> { ["id"] = effectiveId.ToString(CultureInfo.InvariantCulture) });

                var clone = CloneForValidation(existing);
                await PrepareUpdateTestDefinitionAsync(clone, currentUserId, effectiveId, request.ToUpdateRequest(), dryRun: true, cancellationToken);
            }
            else
            {
                await PrepareCreateTestDefinitionAsync(currentUserId, request.ToCreateRequest(), dryRun: true, cancellationToken);
            }
        }
        catch (FieldValidationException ex)
        {
            errors.AddRange(ex.FieldErrors);
        }
        catch (Exception ex) when (ex is BusinessRuleException or UnauthorizedAccessException or NotFoundException)
        {
            errors.Add(new FieldError(MapTestValidationField(ex.Message), ex.Message));
        }

        return errors;
    }

    private static TestDefinition CloneForValidation(TestDefinition src) => new()
    {
        Id = src.Id,
        Code = src.Code,
        DisplayName = src.DisplayName,
        SectionId = src.SectionId,
        IsActive = src.IsActive,
        WorkflowType = src.WorkflowType,
        PerContainer = src.PerContainer,
        CleaningGroup = src.CleaningGroup,
        MoistureRole = src.MoistureRole,
        CoaDisplayOrder = src.CoaDisplayOrder,
        EquationType = src.EquationType,
        RequiresSystemSuitability = src.RequiresSystemSuitability,
        MethodAbbreviation = src.MethodAbbreviation,
        SstMaxRsdPercent = src.SstMaxRsdPercent,
        SstMinResolution = src.SstMinResolution,
        SstMaxTailingFactor = src.SstMaxTailingFactor,
        SstMinTheoreticalPlates = src.SstMinTheoreticalPlates,
        ReplicateCount = src.ReplicateCount,
        EvaluationBasis = src.EvaluationBasis,
        ConditionFields = src.ConditionFields,
        UsesTare = src.UsesTare,
        DissolutionS1Offset = src.DissolutionS1Offset,
        DissolutionS2MinOffset = src.DissolutionS2MinOffset,
        DissolutionS3MinOffset = src.DissolutionS3MinOffset,
        DissolutionS3MaxBelowS2Min = src.DissolutionS3MaxBelowS2Min,
        DisintegrationStage1Units = src.DisintegrationStage1Units,
        DisintegrationStage2Units = src.DisintegrationStage2Units,
        DisintegrationMaxStage1Failures = src.DisintegrationMaxStage1Failures,
        DisintegrationMinPassTotal = src.DisintegrationMinPassTotal,
        WvUnitCount = src.WvUnitCount,
        WvTabletBand1MaxMg = src.WvTabletBand1MaxMg,
        WvTabletBand1Percent = src.WvTabletBand1Percent,
        WvTabletBand2MaxMg = src.WvTabletBand2MaxMg,
        WvTabletBand2Percent = src.WvTabletBand2Percent,
        WvTabletBand3Percent = src.WvTabletBand3Percent,
        WvTabletMaxOutside = src.WvTabletMaxOutside,
        WvCapsuleInnerPercent = src.WvCapsuleInnerPercent,
        WvCapsuleOuterPercent = src.WvCapsuleOuterPercent,
        WvCapsuleS1MaxOutside = src.WvCapsuleS1MaxOutside,
        WvCapsuleS1MaxForRetest = src.WvCapsuleS1MaxForRetest,
        WvCapsuleS2ExtraUnits = src.WvCapsuleS2ExtraUnits,
        WvCapsuleS2MaxOutside = src.WvCapsuleS2MaxOutside,
        HplcMethodId = src.HplcMethodId,
        TitrationType = src.TitrationType,
        TitrationNonAqueous = src.TitrationNonAqueous,
        TitrationMode = src.TitrationMode,
        TitrationCalculation = src.TitrationCalculation,
        TitrantSolutionMasterId = src.TitrantSolutionMasterId,
        TitrationEquivalencyFactor = src.TitrationEquivalencyFactor,
        TitrationBlankRequired = src.TitrationBlankRequired,
        TitrationExcessSolutionMasterId = src.TitrationExcessSolutionMasterId,
        TitrationExcessVolumeMl = src.TitrationExcessVolumeMl,
        TitrationMaxRsdPercent = src.TitrationMaxRsdPercent,
        TitrationEndpoint = src.TitrationEndpoint,
        TitrationIndicatorEntryId = src.TitrationIndicatorEntryId,
        TitrationTempCorrection = src.TitrationTempCorrection,
        TitrationExpansionCoefficient = src.TitrationExpansionCoefficient,
        TitrationStandardEntryId = src.TitrationStandardEntryId,
        PhyschemArea = src.PhyschemArea,
        UvCalculationMode = src.UvCalculationMode,
        UvSpecificAbsorbance = src.UvSpecificAbsorbance,
        UvTotalVolumeMl = src.UvTotalVolumeMl,
        UvStandardVolumeMl = src.UvStandardVolumeMl,
        UvStandardEntryId = src.UvStandardEntryId,
        IcpMode = src.IcpMode,
        IcpSampleForm = src.IcpSampleForm,
        IcpTheoreticalAmount = src.IcpTheoreticalAmount,
        IcpSpecificGravity = src.IcpSpecificGravity,
        IcpElements = src.IcpElements.Select(e => new TestDefinitionIcpElement
        {
            Id = e.Id,
            TestDefinitionId = e.TestDefinitionId,
            Symbol = e.Symbol,
            TargetPpm = e.TargetPpm,
            CleaningLimitPpm = e.CleaningLimitPpm,
            DisplayOrder = e.DisplayOrder
        }).ToList()
    };

    private static string MapTestValidationField(string message)
    {
        if (message.Contains("after cleaning", StringComparison.OrdinalIgnoreCase)) return "cleaningGroup";
        if (message.Contains("code", StringComparison.OrdinalIgnoreCase)) return "code";
        if (message.Contains("Display name", StringComparison.OrdinalIgnoreCase)) return "displayName";
        if (message.Contains("section", StringComparison.OrdinalIgnoreCase) || message.Contains("laboratory", StringComparison.OrdinalIgnoreCase)) return "sectionId";
        if (message.Contains("Method abbreviation", StringComparison.OrdinalIgnoreCase)) return "methodAbbreviation";
        if (message.Contains("Replicate", StringComparison.OrdinalIgnoreCase)) return "replicateCount";
        if (message.Contains("Evaluation basis", StringComparison.OrdinalIgnoreCase)) return "evaluationBasis";
        if (message.Contains("HPLC method", StringComparison.OrdinalIgnoreCase)) return "hplcMethodId";
        if (message.Contains("UV", StringComparison.OrdinalIgnoreCase)) return "uvCalculationMode";
        if (message.Contains("ICP", StringComparison.OrdinalIgnoreCase) || message.Contains("Element", StringComparison.OrdinalIgnoreCase)) return "icpElements";
        if (message.Contains("Titration", StringComparison.OrdinalIgnoreCase) || message.Contains("Titrant", StringComparison.OrdinalIgnoreCase)) return "titrationType";
        if (message.Contains("area", StringComparison.OrdinalIgnoreCase)) return "physchemArea";
        return "workflowType";
    }

    // The Section Head chooses the group of an eligible test whose area includes finished product; a UV
    // spectrophotometry test is always a UV scan, and a test that is not eligible carries none.
    private async Task ApplyCleaningGroupAsync(TestDefinition entity, CleaningGroup? requested, CancellationToken cancellationToken)
    {
        // Loaded as an entity so the answer built from this test knows its section.
        var section = await _db.DocumentSections.FirstAsync(s => s.Id == entity.SectionId, cancellationToken);
        if (!CleaningTechniques.HasGroup(section.Code, entity.WorkflowType)) { entity.CleaningGroup = null; return; }
        // A raw and packaging material test never reaches after cleaning: no group is asked or taken,
        // and one stored while the test included finished product stays, unused.
        if (entity.PhyschemArea == PhyschemArea.RawPackaging) return;
        if (requested.HasValue && !Enum.IsDefined(requested.Value))
            throw new BusinessRuleException(MessageCodes.TestDefinitionCleaningGroupRequired, "Choose the group of this test in after cleaning (UV scan or Other test).");
        if (entity.WorkflowType == WorkflowType.UvSpectrophotometry)
        {
            if (requested == CleaningGroup.OtherTest)
                throw new BusinessRuleException(MessageCodes.TestDefinitionCleaningGroupUvLocked, "A UV spectrophotometry test is always a UV scan in after cleaning.");
            entity.CleaningGroup = CleaningGroup.UvScan;
            return;
        }
        entity.CleaningGroup = requested ?? entity.CleaningGroup
            ?? throw new BusinessRuleException(MessageCodes.TestDefinitionCleaningGroupRequired, "Choose the group of this test in after cleaning (UV scan or Other test).");
    }

    // StandardComparison names its standard material (a master entry of the test's own section);
    // every other mode / workflow carries none. Messages mirror TitrationDefinitionRules.
    private async Task NormalizeUvStandardEntryAsync(TestDefinition t)
    {
        if (t.WorkflowType != WorkflowType.UvSpectrophotometry || t.UvCalculationMode != UvCalculationMode.StandardComparison)
        {
            t.UvStandardEntryId = null;
            t.UvStandardEntry = null;
            return;
        }
        if (!t.UvStandardEntryId.HasValue)
            throw new BusinessRuleException(MessageCodes.TestDefinitionStandardMaterialRequiredForAssay, "The standard material is required for an assay against standard.");
        var entry = await _db.MaterialMasterEntries.FirstOrDefaultAsync(e => e.Id == t.UvStandardEntryId.Value)
            ?? throw new BusinessRuleException(MessageCodes.TestDefinitionStandardMaterialMasterNotFound, "Standard material master entry not found.");
        if (entry.SectionId != t.SectionId)
            throw new BusinessRuleException(MessageCodes.TestDefinitionStandardMaterialWrongLab, "The standard material belongs to another laboratory.");
        t.UvStandardEntry = entry;
    }

    private static void ValidatePerContainerAndMoistureRole(WorkflowType workflowType, EquationType equationType, TitrationType? titrationType, bool perContainer, MoistureRole role)
    {
        if (perContainer && workflowType != WorkflowType.Qualitative)
            throw new BusinessRuleException(MessageCodes.TestDefinitionPerContainerOnlyForQualitative, "Per-container results are only available for qualitative tests.");
        if (role == MoistureRole.LossOnDrying && !(workflowType == WorkflowType.Gravimetric && equationType == EquationType.GravimetricLoss))
            throw new BusinessRuleException(MessageCodes.TestDefinitionLossOnDryingRoleNeedsGravimetricLoss, "Loss on drying role needs a gravimetric loss test.");
        if (role == MoistureRole.Water && !(workflowType == WorkflowType.Titration && titrationType == TitrationType.KarlFischer))
            throw new BusinessRuleException(MessageCodes.TestDefinitionWaterRoleNeedsKarlFischer, "Water role needs a Karl Fischer titration test.");
    }

    // Physicochemical-section tests must carry an area; other sections never do.
    private async Task ApplyPhyschemAreaAsync(TestDefinition entity, PhyschemArea? requested)
    {
        var code = await _db.DocumentSections.Where(s => s.Id == entity.SectionId).Select(s => s.Code).FirstAsync();
        if (code != PhyschemAreas.SectionCode) { entity.PhyschemArea = null; return; }
        if (!requested.HasValue) throw new BusinessRuleException(MessageCodes.TestDefinitionAreaRequired, "Choose the area of this test (FP, RM & PM or Both).");
        if (entity.Id != 0 && requested != PhyschemArea.Both)
        {
            var lost = requested == PhyschemArea.FinishedProduct ? WorkspaceArea.RmPm : WorkspaceArea.Fp;
            var cats = PhyschemAreas.CategoriesOf(lost);
            var items = await _db.Specifications.AllScopes().Where(s => s.TestCode == entity.Code
                    && (!s.IsRetired || s.StabilityLimitSetId != null) && cats.Contains(s.Item!.Category))
                .Select(s => s.Item!.Code).Distinct().Take(10).ToListAsync();
            if (items.Count > 0)
                throw new BusinessRuleException(
                    MessageCodes.TestDefinitionAreaInUseByItems,
                    $"Items {string.Join(", ", items)} still have specifications on this test for {(lost == WorkspaceArea.RmPm ? "RM & PM" : "FP")} - remove them first.",
                    new Dictionary<string, string>
                    {
                        ["items"] = string.Join(", ", items),
                        ["area"] = lost == WorkspaceArea.RmPm ? "RM & PM" : "FP"
                    });
        }
        entity.PhyschemArea = requested;
    }

    // Items that use a test: a specification or an automatic assignment on receipt
    // for the test's code, not declared not applicable for every grade. Items carry
    // no section of their own, so the reader's scope is the test's laboratory section
    // (and, in the physicochemical laboratory, the workspace areas the reader may read).
    // The SOP link is resolved in the same query as the page (ItemStmService rule:
    // Item.SopNumber against the Active document's company code), never per item.
    public async Task<PagedResult<TestItemRow>> GetItemsForTestAsync(
        int testDefinitionId, string? search, int page, int pageSize, int userId, CancellationToken ct = default)
    {
        var (number, size) = Paging.Normalize(page, pageSize, 25);
        var empty = new PagedResult<TestItemRow> { Page = number, PageSize = size, TotalCount = 0 };

        var test = await _db.TestDefinitions.AsNoTracking()
            .Where(t => t.Id == testDefinitionId)
            .Select(t => new { t.Code, t.SectionId, SectionCode = t.Section != null ? t.Section.Code : "" })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.TestDefinitionRecordNotFound,
                $"Test {testDefinitionId} not found.",
                new Dictionary<string, string> { ["id"] = testDefinitionId.ToString(CultureInfo.InvariantCulture) });

        var readable = await _scope.GetReadableSectionIdsAsync(userId, ct);
        if (readable is not null && !readable.Contains(test.SectionId)) return empty;

        var code = test.Code;
        var referencingSpecifications = _db.Specifications.AllScopes()
            .Where(s => !s.IsRetired || s.StabilityLimitSetId != null);
        var items = _db.Items.AsNoTracking()
            .Where(i => referencingSpecifications.Any(s => s.ItemId == i.Id && s.TestCode == code)
                     || _db.SampleTests.Any(a => a.ItemId == i.Id && a.TestCode == code))
            .Where(i => !_db.NotApplicableTests.Any(n => n.ItemId == i.Id && n.TestCode == code
                     && n.Grade == null && n.Status == NotApplicableStatus.Approved));

        if (test.SectionCode == PhyschemAreas.SectionCode)
        {
            var areas = await _scope.GetPhyschemAreasAsync(userId, ct, SectionAccess.Read);
            if (areas.Count == 0) return empty;
            var categories = areas.SelectMany(PhyschemAreas.CategoriesOf).Distinct().ToList();
            items = items.Where(i => categories.Contains(i.Category));
        }

        var term = search?.Trim().ToLower();
        if (!string.IsNullOrEmpty(term))
            items = items.Where(i => i.Code.ToLower().Contains(term) || i.Name.ToLower().Contains(term));

        var total = await items.CountAsync(ct);

        var rows = await items
            .OrderBy(i => i.Code).ThenBy(i => i.Id)
            .Skip((number - 1) * size).Take(size)
            .Select(i => new
            {
                i.Id, i.Code, i.Name, i.SopNumber,
                // CONF-212 enforces case-insensitive uniqueness on DocumentMasters.CompanyDocumentCode,
                // so at most one active master can match; FirstOrDefault remains deterministic.
                Master = _db.DocumentMasters
                    .Where(m => m.RecordStatus == DocumentRecordStatus.Active
                             && i.SopNumber.Trim() != ""
                             && m.CompanyDocumentCode.ToUpper() == i.SopNumber.Trim().ToUpper())
                    .Select(m => new
                    {
                        m.Id,
                        Revision = m.CurrentEffectiveRevision != null
                                   && m.CurrentEffectiveRevision.RevisionStatus == DocumentRevisionStatus.Effective
                            ? m.CurrentEffectiveRevision.RevisionNumber
                            : null
                    })
                    .FirstOrDefault(),
                Uploaded = _db.ItemDocuments.Count(d => d.ItemId == i.Id && d.Status == MaterialDocumentStatus.Current),
                Auto = _db.SampleTests.Any(a => a.ItemId == i.Id && a.TestCode == code),
                HasSpec = referencingSpecifications.Any(s => s.ItemId == i.Id && s.TestCode == code)
            })
            .ToListAsync(ct);

        return new PagedResult<TestItemRow>
        {
            Page = number,
            PageSize = size,
            TotalCount = total,
            Items = rows.Select(r =>
            {
                var sop = (r.SopNumber ?? string.Empty).Trim();
                var status = sop.Length == 0 ? TestItemSopStatus.NoNumber
                    : r.Master is null ? TestItemSopStatus.NotFound
                    : TestItemSopStatus.Linked;
                return new TestItemRow(r.Id, r.Code, r.Name, sop.Length == 0 ? null : sop, status,
                    r.Master?.Id, r.Master?.Revision, r.Uploaded, r.Auto, r.HasSpec);
            }).ToList()
        };
    }

    public Task<TestDefinitionResponse> FreezeTestDefinitionAsync(
        int currentUserId,
        int id,
        CancellationToken cancellationToken = default,
        string? changeReason = null) =>
        UnitOfWork.RunAsync(_db, async () =>
    {
        var entity = await _db.TestDefinitions.Include(t => t.IcpElements).Include(t => t.Section).FirstOrDefaultAsync(t => t.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.TestDefinitionRecordNotFound,
                $"Test {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        await TestConfigurationScope.EnsureCanConfigureAsync(_scope, currentUserId, entity.SectionId, cancellationToken);
        RecordVersion.EnsureCurrent(_db, entity);
        await _reasonGuard.EnsureAsync(MasterRecordType.TestDefinition, id, ChangeKind.Freeze, changeReason, currentUserId, cancellationToken);
        var grant = await _gate.EnsureAllowedAsync(entity.SectionId, QualityLinkTargetType.TestDefinition, id, entity.Code, cancellationToken);
        using var _ = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");
        entity.IsActive = false;
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(TestDefinition), entity.Id.ToString(CultureInfo.InvariantCulture), cancellationToken);
        return TestDefinitionResponse.From(entity);
    }, cancellationToken);

    public Task<TestDefinitionResponse> UnfreezeTestDefinitionAsync(
        int currentUserId,
        int id,
        CancellationToken cancellationToken = default,
        string? changeReason = null) =>
        UnitOfWork.RunAsync(_db, async () =>
    {
        var entity = await _db.TestDefinitions.Include(t => t.IcpElements).Include(t => t.Section).FirstOrDefaultAsync(t => t.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.TestDefinitionRecordNotFound,
                $"Test {id} not found.",
                new Dictionary<string, string> { ["id"] = id.ToString(CultureInfo.InvariantCulture) });
        await TestConfigurationScope.EnsureCanConfigureAsync(_scope, currentUserId, entity.SectionId, cancellationToken);
        RecordVersion.EnsureCurrent(_db, entity);
        await _reasonGuard.EnsureAsync(MasterRecordType.TestDefinition, id, ChangeKind.Unfreeze, changeReason, currentUserId, cancellationToken);
        var grant = await _gate.EnsureAllowedAsync(entity.SectionId, QualityLinkTargetType.TestDefinition, id, entity.Code, cancellationToken);
        using var _ = AuditReasonScope.Append(_db, grant is null ? null : $"Change control {grant.Number}");
        entity.IsActive = true;
        if (_db.CurrentUserId is null && currentUserId > 0)
            _db.CurrentUserId = currentUserId;
        await _db.SaveChangesAsync(cancellationToken);
        await _gate.RecordAppliedAsync(grant, nameof(TestDefinition), entity.Id.ToString(CultureInfo.InvariantCulture), cancellationToken);
        return TestDefinitionResponse.From(entity);
    }, cancellationToken);
}
