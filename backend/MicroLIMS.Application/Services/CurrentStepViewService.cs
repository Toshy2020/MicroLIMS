using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Builds the GET /api/test-workflow/{id}/current-step response: the engine's
// current step plus the sample context, incubation lock, previous steps,
// shared TSB summary and pending return that the step dialogs render. It
// reuses the order, template and step facts the engine already loaded rather
// than querying those rows again.
public class CurrentStepViewService
{
    private readonly IMicroLimsDbContext _db;
    private readonly ITestWorkflowEngine _engine;
    private readonly TimeProvider _time;
    private readonly Interfaces.ISopCaptureStartDateReader? _sopCaptureStartDateReader;

    public CurrentStepViewService(IMicroLimsDbContext db, ITestWorkflowEngine engine, TimeProvider? timeProvider = null, Interfaces.ISopCaptureStartDateReader? sopCaptureStartDateReader = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _engine = engine;
        _sopCaptureStartDateReader = sopCaptureStartDateReader;
    }

    public async Task<object> GetAsync(int testOrderId, CancellationToken ct = default)
    {
        var details = await _engine.GetCurrentStepDetailsAsync(testOrderId);
        var current = details.Result;
        var order = details.Order;
        var facts = details.Facts;
        var biochemicalSourcePlateResultId = current.Step is { StepType: StepType.BiochemicalTest } biochemical
            ? await ResolveBiochemicalSourcePlateAsync(testOrderId, details.Definition, biochemical, ct)
            : null;
        var sopCapture = TestOrderSopDisplay.Capture(order);
        var sopCaptureStartDateUtc = _sopCaptureStartDateReader is null
            ? null
            : await _sopCaptureStartDateReader.GetStartDateUtcAsync(ct);
        var newerSopRevision = (await TestOrderSopDisplay.ReadNoticesAsync(
            _db, [order], _time.GetUtcNow().UtcDateTime, ct)).GetValueOrDefault(order.Id);

        // Sample's "name" has no single field - it is whichever of
        // Item/WaterSamplingPoint/Department/Machine is set for this
        // sample's category, same precedence SampleSummaryService uses
        // for its own DisplayName.
        var sample = await _db.Samples
            .Include(s => s.Item)
            .Include(s => s.WaterSamplingPoint)
            .Include(s => s.Department)
            .Include(s => s.Machine)
            .Include(s => s.CauseOfTesting)
            .FirstOrDefaultAsync(s => s.Id == order.SampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.TestOrderNotFound,
                $"Test order {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });

        // Media lot, its material and the incubator for every incubation on
        // this order in one query. EF attaches them to the tracked
        // incubations the engine loaded, which the sections below read.
        await _db.Incubations
            .Where(i => i.TestOrderId == testOrderId)
            .Include(i => i.Media).ThenInclude(m => m!.Material)
            .Include(i => i.IncubatorEquipment)
            .LoadAsync(ct);

        string? configuredUnit = null;
        decimal? configuredDilutionFactor = null;
        if (sample.ItemId is not null)
        {
            var spec = await SpecificationLookup.PrimaryAsync(_db, sample.Id, sample.ItemId.Value, order.TestCode, ct);
            configuredUnit = spec?.Unit;
            configuredDilutionFactor = spec?.DilutionFactor;
        }
        else if (sample.WaterSamplingPointId is not null)
        {
            var config = await _db.SamplingConfigurations.FirstOrDefaultAsync(c => c.TestCode == order.TestCode && c.WaterSamplingPointId == sample.WaterSamplingPointId, ct);
            configuredUnit = config?.Unit;
        }

        var cfuUnit = !string.IsNullOrWhiteSpace(configuredUnit)
            ? (configuredUnit.StartsWith("CFU/", StringComparison.OrdinalIgnoreCase) ? configuredUnit : $"CFU/{configuredUnit}")
            : TestWorkflowEngine.GetCfuUnit(sample.Category, null);

        var sampleContext = new Dictionary<string, object?>
        {
            ["sampleName"] = sample.Item?.Name ?? sample.WaterSamplingPoint?.Code ?? sample.Department?.Name ?? sample.Machine?.Name ?? string.Empty,
            ["batchNumber"] = sample.BatchNumber,
            ["controlNumber"] = sample.ControlNumber,
            ["reason"] = sample.CauseOfTesting?.Name,
            ["systemReferenceNumber"] = sample.ReferenceNumber,
            ["sampleType"] = sample.Category.ToString(),
            ["cfuUnit"] = cfuUnit,
            // Null for direct-count sample types (Water/EM/AfterCleaning -
            // always forced to 1 server-side, see TestWorkflowEngine.
            // RecordCountTestAsync) and for pathogen/observation tests,
            // which have no DF. Null for an Item-based count test means
            // "not configured yet" - the frontend blocks result entry in
            // that case rather than falling back to free-entry.
            ["configuredDilutionFactor"] = configuredDilutionFactor
        };

        // Stage (Sample.ProductionStage) is a Finished-Product-only concept
        // - ProductWorkflowEngine.ReceiveAsync only ever populates it for
        // that category, leaving it null for Raw Material, Packaging
        // Material, Water, EM and After Cleaning. The key is left out
        // entirely for every other category, never sent as null.
        if (sample.Category == SampleCategory.FinishedProduct)
            sampleContext["stage"] = sample.ProductionStage;

        // Set on a retest whose first result kept its limit: what this result will be judged against.
        var firstResultLimits = (await FirstResultLimits.ForSampleTestAsync(_db, sample.Id, order.TestCode, ct))?
            .Select(s => new
            {
                parameterName = s.ParameterName,
                alertLimit = s.AlertLimit,
                actionLimit = s.ActionLimit,
                specification = SampleSummaryService.FormatSpecificationText(s) ?? s.SpecLimit
            }).ToList();

        // The acceptance settings kept with that first result; the entry window shows them, not today's.
        var keptSettings = await FirstResultLimits.SettingsForSampleTestAsync(_db, sample.Id, order.TestCode, ct);
        var firstResultSettings = keptSettings?.DefinitionOver(
            await _db.TestDefinitions.AsNoTracking().FirstAsync(t => t.Code == order.TestCode, ct));

        var openIncubation = current.OpenIncubation;
        DateTime? minReadyAtUtc = null;
        long remainingMinSeconds = 0;
        // Stage 1 is timed only by the medium this test actually used (see
        // IncubationWindowResolver); stage 2 keeps its own transfer settings.
        IncubationWindow? openWindow = null;
        var windowNotConfigured = false;
        if (openIncubation != null)
        {
            var startUtc = openIncubation.IncubationStartUtc ?? openIncubation.StartedAt;
            int minHours = 0;
            if (openIncubation.StageNumber == 2)
            {
                var stage2 = current.Step?.IncubationStages?.FirstOrDefault(s => s.StageNumber == 2);
                minHours = stage2?.IncubationMinHours ?? current.Step?.IncubationMinHours ?? 0;
            }
            else
            {
                // The incubations' lots and materials were loaded above, so
                // the window resolves from them without another query.
                openWindow = current.Step is null ? null : IncubationWindowResolver.ForIncubation(current.Step, openIncubation);
                windowNotConfigured = openWindow is null;
                minHours = openWindow?.MinHours ?? 0;
            }

            if (minHours > 0)
            {
                minReadyAtUtc = startUtc.AddHours(minHours);
                remainingMinSeconds = Math.Max(0, (long)Math.Ceiling((minReadyAtUtc.Value - _time.GetUtcNow().UtcDateTime).TotalSeconds));
            }
            else if (!windowNotConfigured && openIncubation.IncubationEndUtc.HasValue)
            {
                minReadyAtUtc = openIncubation.IncubationEndUtc.Value;
                remainingMinSeconds = Math.Max(0, (long)Math.Ceiling((openIncubation.IncubationEndUtc.Value - _time.GetUtcNow().UtcDateTime).TotalSeconds));
            }
        }

        var isMinLockActive = openIncubation != null && minReadyAtUtc.HasValue && _time.GetUtcNow().UtcDateTime < minReadyAtUtc.Value && !openIncubation.MinimumDurationOverriddenByUserId.HasValue;
        var incubationLock = openIncubation?.IncubationEndUtc is null ? null : new
        {
            isLocked = windowNotConfigured || isMinLockActive || !openIncubation.IsIncubationCompleteAt(_time.GetUtcNow().UtcDateTime),
            windowNotConfigured,
            incubationEndUtc = openIncubation.IncubationEndUtc,
            remainingSeconds = Math.Max(0, (long)Math.Ceiling((openIncubation.IncubationEndUtc.Value - _time.GetUtcNow().UtcDateTime).TotalSeconds)),
            minReadyAt = minReadyAtUtc,
            remainingMinimumSeconds = remainingMinSeconds,
            stageNumber = openIncubation.StageNumber,
            minimumDurationOverridden = openIncubation.MinimumDurationOverriddenByUserId.HasValue,
            minimumDurationOverriddenAt = openIncubation.MinimumDurationOverriddenAt
        };

        // Grouped rather than keyed straight off the rows: a pre-existing
        // race could leave two rows for the same (TestOrderId, StepName),
        // and a straight dictionary threw ArgumentException on the duplicate
        // key - taking the whole step down for a test order over a flag
        // lookup. The unique index added in AddWorkflowStepResultUniqueStepName
        // stops new duplicates; this keeps the read working for any that predate it.
        var wsrDict = facts.StepResults
            .GroupBy(r => r.StepName)
            .ToDictionary(g => g.Key, g => g.Any(r => r.IsSharedSessionStep == true));

        var previousSteps = facts.Incubations
            .OrderBy(i => i.StepNumber).ThenBy(i => i.Id)
            .Select(i => new
            {
                stepNumber = i.StepNumber,
                stepName = i.StepName,
                stageNumber = i.StageNumber,
                status = i.CompletedAt == null ? "Incubating" : "Complete",
                mediaName = i.Media?.LotNumber,
                lotNumber = i.Media?.LotNumber,
                incubatorName = i.IncubatorEquipment?.Code,
                incubatorSetTemp = i.IncubatorEquipment?.SetPointTemperature,
                incubationStartUtc = i.IncubationStartUtc,
                incubationEndUtc = i.IncubationEndUtc,
                observation = i.Outcome
            })
            .ToList();

        var enrichedPreviousSteps = previousSteps.Select(p => new
        {
            p.stepNumber,
            p.stepName,
            p.stageNumber,
            p.status,
            p.mediaName,
            p.lotNumber,
            p.incubatorName,
            p.incubatorSetTemp,
            p.incubationStartUtc,
            p.incubationEndUtc,
            p.observation,
            isSharedSessionStep = wsrDict.TryGetValue(p.stepName, out var isShared) && isShared == true
        }).ToList();

        // Check if there is a shared TSB on this sample
        object? sharedTsbSummary = null;
        var sharedTsbResult = facts.StepResults
            .Where(r => (r.StepName == "Broth Enrichment" || r.StepName.Contains("TSB")) && r.IsSharedSessionStep == true)
            .OrderByDescending(r => r.Id)
            .FirstOrDefault();

        // A shared TSB result can point at the incubation of a sibling order
        // in the same pathogen session, which this order's facts don't hold.
        var tsbIncubation = sharedTsbResult is null
            ? null
            : facts.Incubations.FirstOrDefault(i => i.Id == sharedTsbResult.IncubationId)
              ?? await _db.Incubations
                  .Include(i => i.Media).ThenInclude(m => m!.Material)
                  .Include(i => i.IncubatorEquipment)
                  .FirstOrDefaultAsync(i => i.Id == sharedTsbResult.IncubationId, ct);

        if (sharedTsbResult != null && tsbIncubation != null)
        {
            var inc = tsbIncubation;
            var tsbStepName = sharedTsbResult.StepName;
            var startedUser = inc.StartedByUserId.HasValue
                ? await _db.Users.Where(u => u.Id == inc.StartedByUserId.Value).Select(u => u.Username).FirstOrDefaultAsync(ct)
                : null;

            var tsbStep = await _db.TestWorkflowSteps
                .Include(s => s.StepMedia).ThenInclude(m => m.MediaProduct)
                .Include(s => s.StepMedia).ThenInclude(m => m.IncubationCondition)
                .Where(s => s.TestDefinition != null && s.TestDefinition.Code == order.TestCode && (s.StepName == tsbStepName || s.StepType == StepType.BrothEnrichment || s.StepName.Contains("TSB")))
                .OrderBy(s => s.StepName == tsbStepName ? 0 : 1)
                .FirstOrDefaultAsync(ct);
            // This test's own TSB medium decides its window - never a default.
            var tsbWindow = tsbStep is null ? null : IncubationWindowResolver.ForIncubation(tsbStep, inc);

            var tsbMinReady = tsbWindow is null ? null : inc.IncubationStartUtc?.AddHours(tsbWindow.MinHours);
            var tsbRemMinSec = tsbMinReady.HasValue ? Math.Max(0, (long)Math.Ceiling((tsbMinReady.Value - _time.GetUtcNow().UtcDateTime).TotalSeconds)) : 0;
            var tsbOverridden = inc.MinimumDurationOverriddenByUserId.HasValue;

            sharedTsbSummary = new
            {
                mediaLotNumber = inc.Media?.LotNumber,
                incubatorCode = inc.IncubatorEquipment?.Code,
                incubationStartUtc = inc.IncubationStartUtc,
                incubationEndUtc = inc.IncubationEndUtc,
                minReadyAt = tsbMinReady,
                remainingMinimumSeconds = tsbRemMinSec,
                minimumDurationOverridden = tsbOverridden,
                isLocked = tsbWindow is null || (tsbMinReady.HasValue && _time.GetUtcNow().UtcDateTime < tsbMinReady.Value && !tsbOverridden) || !inc.IsIncubationCompleteAt(_time.GetUtcNow().UtcDateTime),
                windowNotConfigured = tsbWindow is null,
                startedByUserName = startedUser ?? "Analyst",
                isCompleted = inc.CompletedAt.HasValue
            };
        }

        // Shown window: the medium this test is incubating on, else the step's
        // configured media (their overall range when more than one is
        // permitted) - never the step-level fields.
        var shownWindow = openWindow ?? IncubationWindowResolver.ForStep(current.Step?.StepMedia);
        var tempMin = shownWindow?.TempMin ?? 0;
        var tempMax = shownWindow?.TempMax ?? 0;
        var incMin = shownWindow?.MinHours ?? 0;
        var incMax = shownWindow?.MaxHours ?? 0;

        var returnInfo = await TestReturnHelper.GetPendingReturnAsync(_db, testOrderId, hasActiveReadings: facts.ActiveCountReadings.Count > 0);
        var perContainer = await _db.TestDefinitions.AsNoTracking().Where(t => t.Code == order.TestCode).Select(t => t.PerContainer).FirstOrDefaultAsync(ct);

        var sampleLocations = await _db.SampleLocations
            .Include(l => l.WaterSamplingPoint)
            .Include(l => l.SamplingConfiguration!).ThenInclude(c => c.WaterSamplingPoint)
            .Include(l => l.MachinePartConfiguration!).ThenInclude(c => c.MachinePart!).ThenInclude(p => p.Machine)
            .Where(l => l.TestOrderId == testOrderId)
            .OrderBy(l => l.Id)
            .ToListAsync(ct);

        foreach (var loc in sampleLocations)
        {
            if (loc.SamplingConfiguration == null && loc.SamplingConfigurationId != null)
            {
                loc.SamplingConfiguration = await _db.SamplingConfigurations
                    .Include(c => c.WaterSamplingPoint)
                    .FirstOrDefaultAsync(c => c.Id == loc.SamplingConfigurationId, ct);
            }
            else if (loc.SamplingConfiguration == null && loc.WaterSamplingPointId != null)
            {
                loc.SamplingConfiguration = await _db.SamplingConfigurations
                    .Include(c => c.WaterSamplingPoint)
                    .FirstOrDefaultAsync(c => c.WaterSamplingPointId == loc.WaterSamplingPointId && c.TestCode == order.TestCode, ct);
            }

            if (loc.MachinePartConfiguration == null && loc.MachinePartConfigurationId != null)
            {
                loc.MachinePartConfiguration = await _db.MachinePartConfigurations
                    .Include(c => c.MachinePart!).ThenInclude(p => p.Machine)
                    .FirstOrDefaultAsync(c => c.Id == loc.MachinePartConfigurationId, ct);
            }
        }

        // The limit entry will be judged against: on a retest, the limit of the first result.
        var limits = await FirstResultLimits.ForLocationsAsync(_db, sampleLocations, ct);
        var openForEntry = order.Status is not (ApprovalStatus.Voided or ApprovalStatus.Cancelled or ApprovalStatus.Rejected
            or ApprovalStatus.Approved or ApprovalStatus.Reviewed or ApprovalStatus.ResultEntered);

        // HPLC and ICP orders take their limits from the method or the ICP test, never from the location.
        var hasLocationEntry = current.WorkflowType is not (WorkflowType.HplcMethodAssay or WorkflowType.IcpMethodAssay)
            && sampleLocations.Count > 0 && limits.Values.Any(limit => limit.LimitType != null);

        if (hasLocationEntry)
        {
            var locationItems = sampleLocations.Select(l =>
            {
                var waterConfig = l.SamplingConfiguration;
                var acConfig = l.MachinePartConfiguration;
                var (limitType, lowerLimit, upperLimit, lowerInclusive, upperInclusive, expectedResultText, _, _, _, unit, ofFirstResult) = limits[l.Id];

                // A closed order shows what was recorded; an open one shows what will be used.
                string? specLimit = !openForEntry && !string.IsNullOrWhiteSpace(l.SpecLimit)
                    ? l.SpecLimit
                    : (limitType.HasValue
                        ? SpecificationService.BuildCanonicalSpecLimit(new Specification
                        {
                            LimitType = limitType.Value,
                            LowerLimit = lowerLimit,
                            UpperLimit = upperLimit,
                            LowerInclusive = lowerInclusive,
                            UpperInclusive = upperInclusive,
                            ExpectedResultText = expectedResultText
                        })
                        : (waterConfig?.SpecLimit ?? acConfig?.SpecLimit));

                string name;
                var point = l.WaterSamplingPoint ?? waterConfig?.WaterSamplingPoint;
                if (point != null)
                {
                    name = !string.IsNullOrWhiteSpace(point.Location)
                        ? $"{point.Code} - {point.Location}"
                        : point.Code;
                }
                else if (acConfig?.MachinePart != null)
                {
                    var part = acConfig.MachinePart;
                    name = !string.IsNullOrWhiteSpace(part.Machine?.Name)
                        ? $"{part.Machine.Name} - {part.Name}"
                        : part.Name;
                }
                else
                {
                    name = $"Location {l.Id}";
                }

                return new
                {
                    sampleLocationId = l.Id,
                    name,
                    limitType = limitType?.ToString(),
                    lowerLimit,
                    upperLimit,
                    expectedResultText,
                    unit,
                    specLimit,
                    limitOfFirstResult = ofFirstResult,
                    value = l.CalculatedResult,
                    text = l.ReportedResult
                };
            }).ToList();

            return new
            {
                testOrderId,
                sopCapture,
                sopCaptureStartDateUtc,
                newerSopRevision,
                outsourcedToLab = order.OutsourcedToLab,
                status = order.Status.ToString(),
                step = current.Step is null ? null : new
                {
                    current.Step.Id, current.Step.StepOrder, current.Step.StepName,
                    stepType = current.Step.StepType.ToString(),
                    current.Step.TargetOrganismId,
                    phenotypicTestType = current.Step.PhenotypicTestType?.ToString(),
                    phenotypicTestTypes = current.Step.PhenotypicTests.OrderBy(t => t.DisplayOrder).Select(t => t.PhenotypicTestType.ToString()),
                    incubationMinHours = incMin,
                    incubationMaxHours = incMax,
                    temperatureMin = tempMin,
                    temperatureMax = tempMax,
                    current.Step.IsFinalStep,
                    current.Step.PhotoRequired,
                    current.Step.RequiresIncubationTransfer,
                    stepMedia = current.Step.StepMedia.OrderBy(m => m.DisplayOrder).Select(m => new
                    {
                        m.Id,
                        m.MediaProductId, mediaProductName = m.MediaProduct!.Name, m.TempMin, m.TempMax,
                        m.IncubationMinHours, m.IncubationMaxHours, m.IsRequired
                    }),
                    incubationStages = current.Step.IncubationStages.OrderBy(x => x.StageNumber).Select(x => new
                    {
                        x.StageNumber,
                        x.TempMin,
                        x.TempMax,
                        x.IncubationMinHours,
                        x.IncubationMaxHours
                    })
                },
                stepNumber = current.Step?.StepOrder,
                biochemicalSourcePlateResultId,
                totalSteps = current.TotalSteps,
                testName = order.TestCode,
                workflowType = current.WorkflowType.ToString(),
                perContainer,
                sampleContext,
                firstResultLimits,
                firstResultSettings,
                incubationLock,
                returnInfo = returnInfo is null ? null : new
                {
                    reason = returnInfo.Reason,
                    returnedAt = returnInfo.ReturnedAt
                },
                previousSteps = enrichedPreviousSteps,
                sharedTsbSummary,
                allStepsComplete = current.AllStepsComplete,
                finalResult = current.FinalResult,
                allSteps = current.AllSteps.Select(s => new { s.StepOrder, s.StepName }),
                completedSteps = current.CompletedSteps.Select(s => new
                {
                    s.StepOrder, s.StepName, stepType = s.StepType.ToString(), s.IsFinalStep,
                    s.Outcome, s.ObservedAt, s.ReportedResult, s.CalculatedResult, s.Status, s.CountReadingId, s.WorkflowStepResultId
                }),
                locationEntry = true,
                locations = locationItems
            };
        }

        return new
        {
            testOrderId,
            sopCapture,
            sopCaptureStartDateUtc,
            newerSopRevision,
            outsourcedToLab = order.OutsourcedToLab,
            status = order.Status.ToString(),
            step = current.Step is null ? null : new
            {
                current.Step.Id, current.Step.StepOrder, current.Step.StepName,
                stepType = current.Step.StepType.ToString(),
                current.Step.TargetOrganismId,
                phenotypicTestType = current.Step.PhenotypicTestType?.ToString(),
                phenotypicTestTypes = current.Step.PhenotypicTests.OrderBy(t => t.DisplayOrder).Select(t => t.PhenotypicTestType.ToString()),
                incubationMinHours = incMin,
                incubationMaxHours = incMax,
                temperatureMin = tempMin,
                temperatureMax = tempMax,
                current.Step.IsFinalStep,
                current.Step.PhotoRequired,
                current.Step.RequiresIncubationTransfer,
                // The operative incubation window/temperature for this
                // medium, per the Media Configuration Migration's Test
                // Master reversal - not the step-level fields above, which
                // are no longer read at execution time.
                stepMedia = current.Step.StepMedia.OrderBy(m => m.DisplayOrder).Select(m => new
                {
                    m.Id,
                    m.MediaProductId, mediaProductName = m.MediaProduct!.Name, m.TempMin, m.TempMax,
                    m.IncubationMinHours, m.IncubationMaxHours, m.IsRequired
                }),
                incubationStages = current.Step.IncubationStages.OrderBy(x => x.StageNumber).Select(x => new
                {
                    x.StageNumber,
                    x.TempMin,
                    x.TempMax,
                    x.IncubationMinHours,
                    x.IncubationMaxHours
                })
            },
            stepNumber = current.Step?.StepOrder,
            biochemicalSourcePlateResultId,
            totalSteps = current.TotalSteps,
            testName = order.TestCode,
            workflowType = current.WorkflowType.ToString(),
            perContainer,
            sampleContext,
            firstResultLimits,
            firstResultSettings,
            incubationLock,
            returnInfo = returnInfo is null ? null : new
            {
                reason = returnInfo.Reason,
                returnedAt = returnInfo.ReturnedAt
            },
            previousSteps = enrichedPreviousSteps,
            sharedTsbSummary,
            allStepsComplete = current.AllStepsComplete,
            finalResult = current.FinalResult,
            allSteps = current.AllSteps.Select(s => new { s.StepOrder, s.StepName }),
            completedSteps = current.CompletedSteps.Select(s => new
            {
                s.StepOrder, s.StepName, stepType = s.StepType.ToString(), s.IsFinalStep,
                s.Outcome, s.ObservedAt, s.ReportedResult, s.CalculatedResult, s.Status, s.CountReadingId, s.WorkflowStepResultId
            })
        };
    }

    internal async Task<int?> ResolveBiochemicalSourcePlateAsync(int orderId, TestDefinition definition,
        TestWorkflowStep step, CancellationToken ct = default)
    {
        var plate = WorkflowPlating.FindPrecedingStep(definition.Steps, step.StepOrder);
        if (plate is null)
            return null;

        // Only the latest result for the plating step counts, and only once its plate has been read.
        return await WorkflowPlating.PrecedingResults(_db, orderId, plate).AsNoTracking()
            .Take(1).Where(WorkflowPlating.HasReading).Select(r => (int?)r.Id)
            .FirstOrDefaultAsync(ct);
    }
}
