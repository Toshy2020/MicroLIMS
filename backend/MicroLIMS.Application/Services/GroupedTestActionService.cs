using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Shared.Messages;
using System.Globalization;

namespace MicroLIMS.Application.Services;

public record CandidateActionItem(
    TestOrder Order,
    Sample Sample,
    TestWorkflowStep CurrentStep,
    TestWorkflowStep TargetStep,
    string ActionType,        // "SETUP_INCUBATION", "TRANSFER_SELECTIVE", "TRANSFER_INCUBATOR"
    string TransitionType,    // "SETUP_INCUBATION", "TRANSFER_SELECTIVE", "TRANSFER_INCUBATOR"
    string TransitionLabel,
    string StepType,
    string StepName,
    string? PredecessorStepName,
    string TestCode,
    string DisplayName,
    List<int> PermittedMaterialIds,
    string PermittedMaterialNames,
    decimal TempMin,
    decimal TempMax,
    int IncubationMinHours,
    int IncubationMaxHours,
    string? AssignedAnalystName
);

public class GroupedTestActionService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ITestWorkflowEngine _workflowEngine;
    private readonly IncubatorEligibilityService _incubatorEligibility;
    private readonly TimeProvider _time;

    public GroupedTestActionService(
        IMicroLimsDbContext db,
        ITestWorkflowEngine workflowEngine,
        IncubatorEligibilityService incubatorEligibility,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _workflowEngine = workflowEngine;
        _incubatorEligibility = incubatorEligibility;
    }

    public async Task<ActionableGroupsResponse> GetActionableGroupsAsync(
        int currentUserId,
        RoleType currentRole,
        string? scope = "mine",
        string? actionType = null,
        List<int>? sampleIds = null,
        IReadOnlyList<int>? sectionScope = null,
        CancellationToken ct = default)
    {
        var query = _db.TestOrders
            .Include(t => t.Sample!).ThenInclude(s => s.Item)
            .Include(t => t.Sample!).ThenInclude(s => s.WaterSamplingPoint)
            .Include(t => t.Sample!).ThenInclude(s => s.Department)
            .Include(t => t.Sample!).ThenInclude(s => s.Machine)
            .Include(t => t.Incubations)
            .Where(t => !t.IsSuperseded && (t.Status == ApprovalStatus.Pending || t.Status == ApprovalStatus.InProgress))
            .AsQueryable();

        if (sectionScope != null)
        {
            query = query.Where(t => sectionScope.Contains(t.SectionId));
        }

        var isMineScope = string.Equals(scope, "mine", StringComparison.OrdinalIgnoreCase) ||
                          (currentRole == RoleType.Analyst && !string.Equals(scope, "all", StringComparison.OrdinalIgnoreCase));

        if (isMineScope)
        {
            query = query.Where(t => t.AssignedAnalystId == currentUserId);
        }

        if (sampleIds != null && sampleIds.Count > 0)
        {
            query = query.Where(t => sampleIds.Contains(t.SampleId));
        }

        var candidateOrders = await query.ToListAsync(ct);

        var analystIds = candidateOrders.Where(t => t.AssignedAnalystId.HasValue).Select(t => t.AssignedAnalystId!.Value).Distinct().ToList();
        var analystNames = await _db.Users
            .Where(u => analystIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName ?? u.Username, ct);

        var candidates = new List<CandidateActionItem>();
        var excludedResultEntry = new List<ExcludedResultEntryTestOrderDto>();
        var seenTsbSampleIds = new HashSet<int>();

        // Every batch id per media product, loaded once for the whole
        // candidate list: step media accept a lot from any batch of their
        // product, so each candidate's permitted batch list is widened from
        // this instead of a query per candidate.
        var materialIdsByProduct = (await _db.Materials
                .Where(m => m.MediaProductId != null)
                .Select(m => new { m.Id, ProductId = m.MediaProductId!.Value })
                .ToListAsync(ct))
            .GroupBy(m => m.ProductId)
            .ToDictionary(g => g.Key, g => g.Select(m => m.Id).ToList());

        // Preparation records, each eligible candidate's current step and the
        // media behind open incubations, loaded once for the whole candidate
        // list rather than per order.
        var itemSampleIds = candidateOrders
            .Where(o => o.Sample?.ItemId != null)
            .Select(o => o.SampleId)
            .Distinct()
            .ToList();
        var preparedSampleIds = (await _db.SamplePreparations
                .Where(p => itemSampleIds.Contains(p.SampleId))
                .Select(p => p.SampleId)
                .Distinct()
                .ToListAsync(ct))
            .ToHashSet();

        var eligibleOrderIds = candidateOrders
            .Where(o => o.Sample != null
                && o.Sample.PreparationStatus == SamplePreparationStatus.Ready
                && (o.Sample.ItemId == null || preparedSampleIds.Contains(o.Sample.Id)))
            .Select(o => o.Id)
            .ToList();
        var stepLookups = await _workflowEngine.GetCurrentStepDetailsForOrdersAsync(eligibleOrderIds);

        var openMediaIds = candidateOrders
            .SelectMany(o => o.Incubations)
            .Where(i => i.CompletedAt == null && i.MediaId.HasValue)
            .Select(i => i.MediaId!.Value)
            .Distinct()
            .ToList();
        var openMediaLookup = (await _db.Media
                .Where(m => openMediaIds.Contains(m.Id))
                .Select(m => new { m.Id, m.MaterialId, m.Material!.MediaProductId })
                .ToListAsync(ct))
            .ToDictionary(m => m.Id, m => (MaterialId: m.MaterialId, MediaProductId: m.MediaProductId));

        foreach (var order in candidateOrders)
        {
            var outcome = await EvaluateOrderAsync(order, analystNames, materialIdsByProduct, preparedSampleIds, stepLookups, openMediaLookup, seenTsbSampleIds, ct);
            if (outcome.Candidate != null) candidates.Add(outcome.Candidate);
            if (outcome.Excluded != null) excludedResultEntry.Add(outcome.Excluded);
        }

        return ActionableGroupBuilder.Build(candidates, actionType, _time.GetUtcNow().UtcDateTime, excludedResultEntry);
    }

    // One candidate order's contribution to the grouped-action list.
    private async Task<CandidateOutcome> EvaluateOrderAsync(
        TestOrder order,
        Dictionary<int, string> analystNames,
        Dictionary<int, List<int>> materialIdsByProduct,
        HashSet<int> preparedSampleIds,
        IReadOnlyDictionary<int, CurrentStepLookup> stepLookups,
        Dictionary<int, (int MaterialId, int? MediaProductId)> openMediaLookup,
        HashSet<int> seenTsbSampleIds,
        CancellationToken ct)
    {
        var sample = order.Sample;
        if (sample == null) return CandidateOutcome.None;

        // Test Preparation gate - every category, not just the
        // location-based ones. PreparationStatus turns Ready only once
        // the sample's preparation step has been signed off, so an
        // unprepared sample offers no incubation action at all.
        if (sample.PreparationStatus != SamplePreparationStatus.Ready)
            return CandidateOutcome.None;
        if (sample.ItemId != null && !preparedSampleIds.Contains(sample.Id))
            return CandidateOutcome.None;

        if (!stepLookups.TryGetValue(order.Id, out var lookup) || lookup.Details is null)
            return CandidateOutcome.None;
        var stepDetails = lookup.Details;
        var stepResult = stepDetails.Result;

        if (stepResult.AllStepsComplete || stepResult.Step == null)
            return CandidateOutcome.None;

        var definition = stepDetails.Definition;
        var step = stepResult.Step;
        var displayName = sample.Item?.Name ?? sample.WaterSamplingPoint?.Code ?? sample.Department?.Name ?? sample.Machine?.Name ?? sample.ReferenceNumber;
        var analystName = order.AssignedAnalystId.HasValue && analystNames.TryGetValue(order.AssignedAnalystId.Value, out var an) ? an : null;

        var openInc = stepResult.OpenIncubation;
        if (openInc != null && openInc.CompletedAt == null)
        {
            // An incubation is currently open for this step.
            // Check if its minimum incubation duration has elapsed:
            var startUtc = openInc.IncubationStartUtc ?? openInc.StartedAt;
            int minHours = 0;
            if (openInc.StageNumber == 2)
            {
                var stage2 = step.IncubationStages?.FirstOrDefault(s => s.StageNumber == 2);
                minHours = stage2?.IncubationMinHours ?? step.IncubationMinHours;
            }
            else
            {
                // Timed by the medium this test used; an unconfigured window
                // offers no grouped action (the engine would refuse it). The lots
                // were loaded once above, so this needs no query per order.
                var window = IncubationWindowResolver.ForIncubation(step, openInc, openMediaLookup);
                if (window is null)
                    return CandidateOutcome.None;
                minHours = window.MinHours;
            }

            var minReadyAt = startUtc != default ? startUtc.AddHours(minHours) : (DateTime?)null;
            bool isReady = openInc.MinimumDurationOverriddenByUserId.HasValue || (minReadyAt.HasValue && _time.GetUtcNow().UtcDateTime >= minReadyAt.Value);

            if (!isReady)
            {
                // Actively incubating - not yet ready for any action
                return CandidateOutcome.None;
            }

            // Minimum duration has elapsed! Determine the pending executable action:
            if (step.StepType is StepType.BrothEnrichment or StepType.SelectiveBroth)
            {
                // Broth enrichment completed. The operational transition is:
                // complete broth and transfer to next selective broth or plating!
                var nextStep = definition.Steps.Where(s => s.StepOrder > step.StepOrder).OrderBy(s => s.StepOrder).FirstOrDefault();
                if (nextStep != null && nextStep.StepType is StepType.SelectiveBroth or StepType.SelectivePlating)
                {
                    var nextStepMedias = await _db.TestWorkflowStepMedias
                        .Include(m => m.MediaProduct)
                        .Include(m => m.IncubationCondition)
                        .Where(m => m.TestWorkflowStepId == nextStep.Id)
                        .ToListAsync(ct);

                    var (permittedMaterialIds, permittedNames) = ActionableGroupBuilder.PermittedMedia(nextStepMedias, materialIdsByProduct);

                    var transitionLabel = $"{step.StepName} → {nextStep.StepName}";

                    var nextWindow = IncubationWindowResolver.ForStep(nextStepMedias);
                    if (nextWindow is null)
                        return CandidateOutcome.None;

                    return CandidateOutcome.Of(new CandidateActionItem(
                        Order: order,
                        Sample: sample,
                        CurrentStep: step,
                        TargetStep: nextStep,
                        ActionType: "TRANSFER_SELECTIVE",
                        TransitionType: "TRANSFER_SELECTIVE",
                        TransitionLabel: transitionLabel,
                        StepType: nextStep.StepType.ToString(),
                        StepName: nextStep.StepName,
                        PredecessorStepName: step.StepName,
                        TestCode: order.TestCode,
                        DisplayName: displayName,
                        PermittedMaterialIds: permittedMaterialIds,
                        PermittedMaterialNames: permittedNames,
                        TempMin: nextWindow.TempMin,
                        TempMax: nextWindow.TempMax,
                        IncubationMinHours: nextWindow.MinHours,
                        IncubationMaxHours: nextWindow.MaxHours,
                        AssignedAnalystName: analystName
                    ));
                }
                return CandidateOutcome.None;
            }
            else if (step.StepType == StepType.PlateCount && step.RequiresIncubationTransfer && openInc.StageNumber == 1)
            {
                // Stage 1 completed for a two-stage plate count.
                // Operational transition: transfer to Stage 2 incubator!
                var stage2Config = await _db.TestWorkflowStepIncubationStages
                    .FirstOrDefaultAsync(s => s.TestWorkflowStepId == step.Id && s.StageNumber == 2, ct);

                var tempMin = stage2Config?.TempMin ?? step.TemperatureMin;
                var tempMax = stage2Config?.TempMax ?? step.TemperatureMax;
                var minH = stage2Config?.IncubationMinHours ?? step.IncubationMinHours;
                var maxH = stage2Config?.IncubationMaxHours ?? step.IncubationMaxHours;

                return CandidateOutcome.Of(new CandidateActionItem(
                    Order: order,
                    Sample: sample,
                    CurrentStep: step,
                    TargetStep: step,
                    ActionType: "TRANSFER_INCUBATOR",
                    TransitionType: "TRANSFER_INCUBATOR",
                    TransitionLabel: $"Transfer to Stage 2 Incubator ({step.StepName})",
                    StepType: step.StepType.ToString(),
                    StepName: step.StepName,
                    PredecessorStepName: step.StepName,
                    TestCode: order.TestCode,
                    DisplayName: displayName,
                    PermittedMaterialIds: new List<int>(), // Media remains the same; plate transfers to incubator
                    PermittedMaterialNames: "Existing Plate Media",
                    TempMin: tempMin,
                    TempMax: tempMax,
                    IncubationMinHours: minH,
                    IncubationMaxHours: maxH,
                    AssignedAnalystName: analystName
                ));
            }
            else if (step.StepType == StepType.PlateCount)
            {
                // PlateCount incubation complete -> colony count entry
                // NON-GROUPABLE ANALYTICAL RESULT ENTRY
                return CandidateOutcome.Of(new ExcludedResultEntryTestOrderDto(
                    order.Id, sample.Id, sample.ReferenceNumber, displayName, order.TestCode, step.StepName,
                    "Colony count requires individual analytical result entry"
                ));
            }
            else if (step.StepType == StepType.SelectivePlating)
            {
                // Selective plating incubation complete -> observation reading
                // NON-GROUPABLE ANALYTICAL RESULT ENTRY
                return CandidateOutcome.Of(new ExcludedResultEntryTestOrderDto(
                    order.Id, sample.Id, sample.ReferenceNumber, displayName, order.TestCode, step.StepName,
                    "Selective plate reading requires individual microbiological observation"
                ));
            }
            else if (step.StepType == StepType.ConfirmatoryPlating)
            {
                // Confirmatory plating observation readout
                // NON-GROUPABLE ANALYTICAL RESULT ENTRY
                return CandidateOutcome.Of(new ExcludedResultEntryTestOrderDto(
                    order.Id, sample.Id, sample.ReferenceNumber, displayName, order.TestCode, step.StepName,
                    "Confirmatory plating readout requires individual plate observation"
                ));
            }
            else
            {
                return CandidateOutcome.None;
            }
        }

        // No open incubation on current step. Check if predecessor steps are all completed:
        if (step.StepOrder > 1)
        {
            var hasActivePredecessorIncubation = await _db.Incubations.AnyAsync(i =>
                i.TestOrderId == order.Id &&
                i.StepNumber < step.StepOrder &&
                (i.CompletedAt == null || (!i.MinimumDurationOverriddenByUserId.HasValue && i.IncubationEndUtc.HasValue && _time.GetUtcNow().UtcDateTime < i.IncubationEndUtc.Value)),
                ct);

            if (hasActivePredecessorIncubation)
                return CandidateOutcome.None;

            var predecessors = definition.Steps.Where(s => s.StepOrder < step.StepOrder).ToList();
            bool allPredecessorsDone = true;
            foreach (var pred in predecessors)
            {
                if (!TestWorkflowEngine.IsStepDone(stepDetails.Facts, definition.WorkflowType, pred))
                {
                    allPredecessorsDone = false;
                    break;
                }
            }

            if (!allPredecessorsDone)
                return CandidateOutcome.None;
        }

        if (step.StepType is StepType.PlateCount or StepType.BrothEnrichment or StepType.SelectiveBroth or StepType.SelectivePlating)
        {
            var isSharedTsb = step.StepType == StepType.BrothEnrichment || step.StepName.Contains("TSB", StringComparison.OrdinalIgnoreCase);
            if (isSharedTsb && step.StepOrder == 1)
            {
                if (seenTsbSampleIds.Contains(order.SampleId))
                {
                    return CandidateOutcome.None;
                }
                seenTsbSampleIds.Add(order.SampleId);
            }

            var stepMediaList = await _db.TestWorkflowStepMedias
                .Include(m => m.MediaProduct)
                .Include(m => m.IncubationCondition)
                .Where(m => m.TestWorkflowStepId == step.Id)
                .ToListAsync(ct);

            var (permittedMaterialIds, permittedNames) = ActionableGroupBuilder.PermittedMedia(stepMediaList, materialIdsByProduct);

            var setupWindow = IncubationWindowResolver.ForStep(stepMediaList);
            if (setupWindow is null)
                return CandidateOutcome.None;

            return CandidateOutcome.Of(new CandidateActionItem(
                Order: order,
                Sample: sample,
                CurrentStep: step,
                TargetStep: step,
                ActionType: "SETUP_INCUBATION",
                TransitionType: "SETUP_INCUBATION",
                TransitionLabel: step.StepName,
                StepType: step.StepType.ToString(),
                StepName: step.StepName,
                PredecessorStepName: null,
                TestCode: order.TestCode,
                DisplayName: displayName,
                PermittedMaterialIds: permittedMaterialIds,
                PermittedMaterialNames: permittedNames,
                TempMin: setupWindow.TempMin,
                TempMax: setupWindow.TempMax,
                IncubationMinHours: setupWindow.MinHours,
                IncubationMaxHours: setupWindow.MaxHours,
                AssignedAnalystName: analystName
            ));
        }
        else if (step.StepType == StepType.BiochemicalTest)
        {
            // Biochemical test entry
            // NON-GROUPABLE ANALYTICAL RESULT ENTRY
            return CandidateOutcome.Of(new ExcludedResultEntryTestOrderDto(
                order.Id, sample.Id, sample.ReferenceNumber, displayName, order.TestCode, step.StepName,
                "Biochemical test interpretation requires individual analytical result entry"
            ));
        }

        return CandidateOutcome.None;
    }

    public async Task<BatchSelectMediaResponse> ExecuteBatchSelectMediaAsync(
        BatchSelectMediaRequest request,
        int currentUserId,
        RoleType currentRole,
        CancellationToken ct = default)
    {
        if (request.TestOrderIds == null || request.TestOrderIds.Count == 0)
        {
            return new BatchSelectMediaResponse(0, 0, 0, new(), new());
        }

        BatchSelectMediaRules.EnsureNotResultEntry(request.StepName);

        var isTransferIncubator = string.Equals(request.TransitionType, "TRANSFER_INCUBATOR", StringComparison.OrdinalIgnoreCase);

        Media? media = null;
        if (!isTransferIncubator)
        {
            if (!request.MediaLotId.HasValue || request.MediaLotId.Value <= 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.MediaMediaLotRequiredForTransition,
                    "Media lot must be selected for this workflow transition.");
            }

            media = await _db.Media.Include(m => m.Material)
                .FirstOrDefaultAsync(m => m.Id == request.MediaLotId.Value, ct);
            if (media == null)
            {
                throw new BusinessRuleException(
                    MessageCodes.MediaMediaLotNotFound,
                    $"Media lot {request.MediaLotId.Value} was not found.",
                    new Dictionary<string, string> { ["mediaLotId"] = request.MediaLotId.Value.ToString(CultureInfo.InvariantCulture) });
            }
            BatchSelectMediaRules.EnsureMediaLotUsable(media, _time.GetUtcNow().UtcDateTime);
        }

        var incubator = await _db.Equipment
            .FirstOrDefaultAsync(e => e.Id == request.IncubatorEquipmentId && e.Type == EquipmentType.Incubator, ct);
        BatchSelectMediaRules.EnsureIncubatorUsable(incubator, request.IncubatorEquipmentId, _time.GetUtcNow().UtcDateTime);

        var succeeded = new List<BatchActionSuccessItem>();
        var skipped = new List<BatchActionSkippedItem>();
        var processedTsbSamples = new HashSet<int>();

        var testOrderIds = request.TestOrderIds.Distinct().ToList();

        foreach (var id in testOrderIds)
        {
            // Pre-flight reads only choose what to show in the skip list; the engine locks the order and decides on its
            // own fresh read (G45). Nothing read here is tracked, so it cannot stand in for that read.
            var order = await _db.TestOrders.AsNoTracking().Include(t => t.Sample).FirstOrDefaultAsync(t => t.Id == id, ct);
            if (order == null)
            {
                skipped.Add(new BatchActionSkippedItem(id, "Unknown", $"Test order #{id} not found."));
                continue;
            }

            var sampleRef = order.Sample?.ReferenceNumber ?? $"Sample-{order.SampleId}";

            if (currentRole == RoleType.Analyst && order.AssignedAnalystId.HasValue && order.AssignedAnalystId.Value != currentUserId)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, "Test order is assigned to another analyst."));
                continue;
            }

            // A test only uses media made from its own section's material.
            if (media?.Material != null && media.Material.SectionId != order.SectionId)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef,
                    $"Media lot \"{media.LotNumber}\" was prepared from another laboratory section's material."));
                continue;
            }

            var isPrepared = order.Sample != null && order.Sample.PreparationStatus == SamplePreparationStatus.Ready;
            if (isPrepared && order.Sample!.ItemId != null)
            {
                isPrepared = await _db.SamplePreparations.AnyAsync(p => p.SampleId == order.Sample.Id);
            }

            if (!isPrepared)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, BatchSelectMediaRules.NotPreparedMessage(order.Sample)));
                continue;
            }

            // Backend Domain Rule: Ensure order is NOT at a result-entry step
            CurrentStepResult currentStepResult;
            try
            {
                currentStepResult = await _workflowEngine.GetCurrentStepAsync(id);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, ex.Message, (ex as ICodedMessage)?.Code));
                continue;
            }

            if (currentStepResult.AllStepsComplete || currentStepResult.Step == null)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, "Test order has completed all workflow steps."));
                continue;
            }

            var activeStep = currentStepResult.Step;
            var activeInc = currentStepResult.OpenIncubation;

            // Reject if the pending action on this test is analytical result entry
            if (activeInc != null && activeInc.CompletedAt == null)
            {
                var startUtc = activeInc.IncubationStartUtc ?? activeInc.StartedAt;
                // Stage 1 is timed by the test's own medium; stage 2 stays as it
                // was. An incubation whose window can't be resolved is never
                // treated as ready here - the engine then refuses the start with
                // its own reason (e.g. media already selected).
                bool isReady;
                if (activeInc.StageNumber == 2)
                {
                    isReady = activeInc.MinimumDurationOverriddenByUserId.HasValue ||
                        (startUtc != default && _time.GetUtcNow().UtcDateTime >= startUtc.AddHours(activeStep.IncubationMinHours));
                }
                else
                {
                    var activeWindow = await IncubationWindowResolver.ForIncubationAsync(_db, activeStep, activeInc, ct);
                    isReady = activeWindow is not null &&
                        (activeInc.MinimumDurationOverriddenByUserId.HasValue ||
                         (startUtc != default && _time.GetUtcNow().UtcDateTime >= activeWindow.MinReadyAt(startUtc)));
                }

                var resultEntryReason = BatchSelectMediaRules.ResultEntrySkipReason(activeStep, activeInc, isReady);
                if (resultEntryReason != null)
                {
                    skipped.Add(new BatchActionSkippedItem(id, sampleRef, resultEntryReason));
                    continue;
                }
            }

            if (activeStep.StepType == StepType.BiochemicalTest)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, "Biochemical test entry must be completed individually."));
                continue;
            }

            if (processedTsbSamples.Contains(order.SampleId))
            {
                var existingInc = await _db.Incubations
                    .Where(i => i.TestOrderId == id && (i.StepName == request.StepName || i.StepName == "Broth Enrichment"))
                    .OrderByDescending(i => i.StartedAt)
                    .FirstOrDefaultAsync(ct);

                if (existingInc != null)
                {
                    succeeded.Add(new BatchActionSuccessItem(
                        id,
                        sampleRef,
                        existingInc.Id,
                        existingInc.ExpectedReadingAt ?? _time.GetUtcNow().UtcDateTime,
                        "Started via shared TSB broth propagation."
                    ));
                    continue;
                }
            }

            try
            {
                // The pre-flight steps above (current-step navigation) may have tracked this order and its sample; the
                // engine's own reads after its lock must see the database, not those copies. Only clear when nothing
                // pending could be lost.
                if (!_db.ChangeTracker.HasChanges()) _db.ChangeTracker.Clear();
                var (loadedOrder, definition) = await LoadDefinitionAsync(id, ct);

                IncubationResponse inc;
                var transitionType = request.TransitionType;

                if (string.Equals(transitionType, "TRANSFER_INCUBATOR", StringComparison.OrdinalIgnoreCase))
                {
                    inc = await _workflowEngine.StartStage2IncubationAsync(
                        id, request.StepName, request.IncubatorEquipmentId, currentUserId, ct);

                    _db.WorkflowHistories.Add(new WorkflowHistory
                    {
                        TestOrderId = id,
                        FromStep = WorkflowStep.Incubating,
                        ToStep = WorkflowStep.Incubating,
                        Note = $"Transferred to Stage 2 incubation ({request.StepName}). Incubator: {incubator.Code}.",
                        PerformedByUserId = currentUserId,
                        Timestamp = _time.GetUtcNow().UtcDateTime
                    });
                    await _db.SaveChangesAsync(ct);

                    succeeded.Add(new BatchActionSuccessItem(
                        id,
                        sampleRef,
                        inc.Id,
                        inc.ExpectedReadingAt ?? _time.GetUtcNow().UtcDateTime,
                        "Transferred to Stage 2 incubation successfully."
                    ));
                }
                else if (string.Equals(transitionType, "TRANSFER_SELECTIVE", StringComparison.OrdinalIgnoreCase))
                {
                    // 1. Complete the predecessor broth incubation
                    var predStepName = request.PredecessorStepName ?? activeStep.StepName;
                    await _workflowEngine.SubmitBrothAsync(id, predStepName, null, currentUserId, ct);

                    // 2. Start incubation for the target selective step
                    var targetStepName = request.TargetStepName ?? request.StepName;
                    var targetStep = definition.Steps.FirstOrDefault(s => s.StepName == targetStepName);
                    if (targetStep == null)
                    {
                        skipped.Add(new BatchActionSkippedItem(id, sampleRef, $"Target step \"{targetStepName}\" is not part of template for {order.TestCode}."));
                        continue;
                    }

                    if (targetStep.StepType == StepType.SelectivePlating)
                    {
                        inc = await _workflowEngine.StartSelectivePlatingIncubationAsync(
                            id, targetStep.StepName, request.MediaLotId!.Value, request.IncubatorEquipmentId, request.IncubationStartUtc, currentUserId, ct);
                    }
                    else
                    {
                        inc = await _workflowEngine.SelectMediaAsync(
                            id, targetStep.StepName, request.MediaLotId!.Value, request.IncubatorEquipmentId, currentUserId, ct);
                    }

                    _db.WorkflowHistories.Add(new WorkflowHistory
                    {
                        TestOrderId = id,
                        FromStep = WorkflowStep.Incubating,
                        ToStep = WorkflowStep.Incubating,
                        Note = $"Transferred from {predStepName} to {targetStep.StepName} incubation. Media: {media?.LotNumber}, Incubator: {incubator.Code}.",
                        PerformedByUserId = currentUserId,
                        Timestamp = _time.GetUtcNow().UtcDateTime
                    });
                    await _db.SaveChangesAsync(ct);

                    succeeded.Add(new BatchActionSuccessItem(
                        id,
                        sampleRef,
                        inc.Id,
                        inc.ExpectedReadingAt ?? _time.GetUtcNow().UtcDateTime,
                        $"Transferred from {predStepName} to {targetStep.StepName} incubation successfully."
                    ));
                }
                else
                {
                    // SETUP_INCUBATION
                    var targetStep = definition.Steps.FirstOrDefault(s => s.StepName == request.StepName);
                    if (targetStep == null)
                    {
                        skipped.Add(new BatchActionSkippedItem(id, sampleRef, $"Step \"{request.StepName}\" is not part of template for {order.TestCode}."));
                        continue;
                    }

                    if (targetStep.StepType == StepType.SelectivePlating)
                    {
                        inc = await _workflowEngine.StartSelectivePlatingIncubationAsync(
                            id, request.StepName, request.MediaLotId!.Value, request.IncubatorEquipmentId, request.IncubationStartUtc, currentUserId, ct);
                    }
                    else
                    {
                        inc = await _workflowEngine.SelectMediaAsync(
                            id, request.StepName, request.MediaLotId!.Value, request.IncubatorEquipmentId, currentUserId, ct);
                    }

                    succeeded.Add(new BatchActionSuccessItem(
                        id,
                        sampleRef,
                        inc.Id,
                        inc.ExpectedReadingAt ?? _time.GetUtcNow().UtcDateTime,
                        "Incubation started successfully."
                    ));

                    if (targetStep.StepType == StepType.BrothEnrichment || targetStep.StepName.Contains("TSB", StringComparison.OrdinalIgnoreCase))
                    {
                        processedTsbSamples.Add(order.SampleId);
                    }
                }
            }
            catch (WorkflowStepException ex)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, ex.Message, (ex as ICodedMessage)?.Code));
            }
            catch (InvalidOperationException ex)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, ex.Message, (ex as ICodedMessage)?.Code));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                skipped.Add(new BatchActionSkippedItem(id, sampleRef, $"Unexpected error: {ex.Message}"));
            }
        }

        return new BatchSelectMediaResponse(
            TotalRequested: testOrderIds.Count,
            SucceededCount: succeeded.Count,
            SkippedCount: skipped.Count,
            Succeeded: succeeded,
            Skipped: skipped
        );
    }

    private async Task<(TestOrder order, TestDefinition definition)> LoadDefinitionAsync(int testOrderId, CancellationToken ct)
    {
        var order = await _db.TestOrders.AsNoTracking().FirstOrDefaultAsync(t => t.Id == testOrderId, ct)
            ?? throw new NotFoundException(
                MessageCodes.TestOrderNotFound,
                $"Test order {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });
        var definition = await _db.TestDefinitions
            .Include(t => t.Steps).ThenInclude(s => s.StepMedia).ThenInclude(m => m.MediaProduct)
            .Include(t => t.Steps).ThenInclude(s => s.StepMedia).ThenInclude(m => m.IncubationCondition)
            .Include(t => t.Steps).ThenInclude(s => s.IncubationStages)
            .FirstOrDefaultAsync(t => t.Code == order.TestCode, ct)
            ?? throw new BusinessRuleException(
                MessageCodes.TestDefinitionNotFound,
                $"Test definition \"{order.TestCode}\" not found.",
                new Dictionary<string, string> { ["testCode"] = order.TestCode });
        return (order, definition);
    }
}
