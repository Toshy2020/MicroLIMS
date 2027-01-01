using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Shared.Messages;
using System.Globalization;

namespace MicroLIMS.Application.Services;

public partial class PathogenSessionService
{
    public const int ResetReasonMinLength = 10;
    public const int ResetReasonMaxLength = 500;
    public const string ResetReasonRequiredMessage =
        "Enter a reason of at least 10 characters. Resetting the session invalidates the recorded results.";
    public const string ResetReasonTooLongMessage = "The reason can be at most 500 characters.";

    private readonly IMicroLimsDbContext _db;
    private readonly ICompetencyGuard _competency;
    private readonly ISopRevisionCapture _sopCapture;
    private readonly MediaAppearanceSnapshotService? _appearanceSnapshot;
    private readonly ConfirmationAgreementEvaluator _agreementEvaluator;
    private readonly IncubatorEligibilityService _incubatorEligibility;
    private readonly TimeProvider _time;
    private readonly PhotoRequirementService _photoRequirement;
    private readonly IUserSectionScopeService _scope;

    public PathogenSessionService(
        IMicroLimsDbContext db,
        ICompetencyGuard competency,
        ISopRevisionCapture sopCapture,
        IUserSectionScopeService scope,
        MediaAppearanceSnapshotService? appearanceSnapshot = null,
        ConfirmationAgreementEvaluator? agreementEvaluator = null,
        IncubatorEligibilityService? incubatorEligibility = null,
        TimeProvider? timeProvider = null,
        PhotoRequirementService? photoRequirement = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _competency = competency;
        _sopCapture = sopCapture;
        _scope = scope;
        _appearanceSnapshot = appearanceSnapshot;
        _agreementEvaluator = agreementEvaluator ?? new ConfirmationAgreementEvaluator();
        _incubatorEligibility = incubatorEligibility ?? new IncubatorEligibilityService(db);
        _photoRequirement = photoRequirement ?? new PhotoRequirementService(db);
    }

    // The first recorded step of an order stores the SOP revision in force: called right after the competency
    // guard and before the step's first write, for every order the step actually writes for (never for a refused or
    // skipped one). Ordered by id so two batches over the same orders take their row locks in the same order.
    // Every order the step writes for also gets the recorder as its analyst if nobody holds it.
    private async Task CaptureSopRevisionAsync(IEnumerable<TestOrder> orders, int userId, CancellationToken cancellationToken)
    {
        foreach (var order in orders.DistinctBy(order => order.Id).OrderBy(order => order.Id))
        {
            await _sopCapture.CaptureIfNeededAsync(order, cancellationToken);
            await FirstRecorderAssignment.ApplyAsync(_db, _scope, order, userId, _time.GetUtcNow().UtcDateTime, cancellationToken);
        }
    }

    // GMP gate: a shared TSB start is refused (and the refusal audited) until
    // the sample's test preparation is confirmed.
    private async Task EnsurePreparedAsync(Sample sample, int userId, CancellationToken cancellationToken)
    {
        var isPrepared = sample.PreparationStatus == SamplePreparationStatus.Ready;
        if (isPrepared && sample.ItemId != null)
        {
            isPrepared = await _db.SamplePreparations.AnyAsync(p => p.SampleId == sample.Id, cancellationToken);
        }

        if (!isPrepared)
        {
            if (sample.TestOrders.Count > 0)
            {
                foreach (var to in sample.TestOrders)
                {
                    _db.AuditLogs.Add(new AuditLog
                    {
                        EntityName = "TestOrder",
                        EntityId = to.Id.ToString(),
                        Action = "TestStartRefused",
                        UserId = userId,
                        SampleId = sample.Id,
                        TestOrderId = to.Id,
                        SampleReferenceNumber = sample.ReferenceNumber,
                        Reason = $"GMP Refusal: Test preparation stage must be confirmed for sample {sample.ReferenceNumber} before starting shared TSB enrichment."
                    });

                    _db.WorkflowHistories.Add(new WorkflowHistory
                    {
                        TestOrderId = to.Id,
                        FromStep = to.CurrentStep,
                        ToStep = to.CurrentStep,
                        Note = $"Transition refused: Test preparation not confirmed for sample {sample.ReferenceNumber} (step \"Shared TSB\").",
                        PerformedByUserId = userId,
                        Timestamp = _time.GetUtcNow().UtcDateTime
                    });
                }
            }
            else
            {
                _db.AuditLogs.Add(new AuditLog
                {
                    EntityName = "Sample",
                    EntityId = sample.Id.ToString(),
                    Action = "TestStartRefused",
                    UserId = userId,
                    SampleId = sample.Id,
                    SampleReferenceNumber = sample.ReferenceNumber,
                    Reason = $"GMP Refusal: Test preparation stage must be confirmed for sample {sample.ReferenceNumber} before starting shared TSB enrichment."
                });
            }

            await _db.SaveChangesAsync(cancellationToken);

            throw new WorkflowStepException(
                WorkflowErrorCodes.PreparationNotConfirmed,
                $"Test Preparation must be completed and confirmed for sample {sample.ReferenceNumber} before incubation can be started for step \"Shared TSB\".");
        }
    }

    // Which of the sample's tests take this TSB lot: each is timed by its own
    // TSB medium, and the whole start is refused (naming the test) when a
    // joining test's window is unconfigured or the incubator is out of range.
    private async Task<List<(TestOrder Order, TestWorkflowStep Step, IncubationWindow Window)>> ResolveJoiningTestsAsync(
        Sample sample, Media media, Equipment incubator)
    {
        var testCodes = sample.TestOrders.Select(t => t.TestCode).Distinct().ToList();
        var testDefs = await _db.TestDefinitions
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.MediaProduct)
            .Include(t => t.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.IncubationCondition)
            .Where(t => testCodes.Contains(t.Code))
            .ToDictionaryAsync(t => t.Code);

        // Each test is timed by its own TSB medium from Test Master. A test
        // joins only when that medium accepts this lot - one configured with a
        // different medium starts on its own. Among the joining tests, an
        // unconfigured window or an incubator outside a test's range refuses
        // the whole start, naming the test.
        var hasTsbTests = false;
        TestOrder? firstClosedTsb = null;
        var joining = new List<(TestOrder Order, TestWorkflowStep Step, IncubationWindow Window)>();
        foreach (var to in sample.TestOrders)
        {
            if (!testDefs.TryGetValue(to.TestCode, out var def)) continue;

            // SelectiveBroth (e.g. MBP for E.coli, RVS for Salmonella) is
            // species-specific and never shares this generic TSB lot -
            // matching it here was the bug that let a shared TSB batch
            // land on the wrong step.
            var tsbStep = def.Steps.OrderBy(s => s.StepOrder).FirstOrDefault(TsbDetectionHelper.IsSharedTsbStep);
            if (tsbStep == null) continue;

            // A closed or superseded test never joins; when no open test is left, its refusal is the answer.
            if (to.IsSuperseded || WorkflowStateMachine.IsClosedStatus(to.Status))
            {
                firstClosedTsb ??= to;
                continue;
            }
            hasTsbTests = true;

            var medium = IncubationWindowResolver.MatchStepMedium(tsbStep.StepMedia, media.Material?.MediaProductId);
            if (medium == null) continue;

            var mediumName = medium.MediaProduct?.Name ?? media.Material?.MaterialName ?? "TSB";
            var window = IncubationWindowResolver.TryGet(medium)
                ?? throw new WorkflowStepException(WorkflowErrorCodes.IncubationWindowNotConfigured,
                    $"The shared TSB can't start: the incubation window for \"{mediumName}\" on test {to.TestCode} (step \"{tsbStep.StepName}\") is not configured - set its incubation hours and temperature in Test Master.");

            if (!await _incubatorEligibility.IsWithinRangeAsync(medium.Id, incubator.Id))
                throw new WorkflowStepException(WorkflowErrorCodes.IncubatorTempOutOfRange,
                    $"The shared TSB can't start: incubator {incubator.Code}'s set point is outside the {window.TemperatureText} range of \"{mediumName}\" on test {to.TestCode}.");

            joining.Add((to, tsbStep, window));
        }

        if (!hasTsbTests && firstClosedTsb is not null)
            WorkflowStateMachine.EnsureOpen(firstClosedTsb);

        if (!hasTsbTests)
            throw new WorkflowStepException("NoTsbTests", "None of the assigned tests on this sample require TSB enrichment.");

        if (joining.Count == 0)
            throw new WorkflowStepException(WorkflowErrorCodes.MediaNotInPermittedList,
                $"Media lot #{media.LotNumber} ({media.Material?.MaterialName ?? "unknown"}) is not the TSB medium of any test on this sample.");

        return joining;
    }

    public Task<SharedTsbStateDto> StartSharedTsbAsync(
        int sampleId, StartSharedTsbRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => StartSharedTsbCoreAsync(sampleId, request, userId, cancellationToken));

    private async Task<SharedTsbStateDto> StartSharedTsbCoreAsync(
        int sampleId, StartSharedTsbRequest request, int userId, CancellationToken cancellationToken)
    {
        // Writes a row for every test of the sample that joins: lock all of the sample's orders first (G45).
        await TestOrderLocks.LockSampleOrdersAsync(_db, sampleId, cancellationToken);
        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var media = await _db.Media
            .Include(m => m.Material)
            .FirstOrDefaultAsync(m => m.Id == request.MediaLotId)
            ?? throw new BusinessRuleException(
                MessageCodes.PathogenMediaNotFound,
                $"Media #{request.MediaLotId} not found.",
                new Dictionary<string, string> { ["mediaLotId"] = request.MediaLotId.ToString(CultureInfo.InvariantCulture) });

        if (media.ExpiryDate.Date < _time.GetUtcNow().UtcDateTime.Date)
            throw new WorkflowStepException("MediaExpired", $"Media lot #{media.LotNumber} expired on {media.ExpiryDate:yyyy-MM-dd}.");

        // The incubator is Laboratory Configuration equipment, which carries
        // the set point - never the EquipmentInventories asset register.
        var incubator = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == request.IncubatorEquipmentId && e.Type == EquipmentType.Incubator)
            ?? throw new BusinessRuleException(
                MessageCodes.PathogenIncubatorNotFound,
                $"Incubator #{request.IncubatorEquipmentId} not found.",
                new Dictionary<string, string> { ["incubatorId"] = request.IncubatorEquipmentId.ToString(CultureInfo.InvariantCulture) });

        var joining = await ResolveJoiningTestsAsync(sample, media, incubator);

        foreach (var sectionId in joining.Select(j => j.Order.SectionId).Distinct())
            SectionMediaRule.EnsureLot(media, sectionId);

        var competency = await _competency.FilterAsync(userId, joining.Select(j => j.Order).ToList(), cancellationToken);
        competency.ThrowIfAllRefused();
        joining.RemoveAll(j => !competency.Allowed.Contains(j.Order.Id));

        // A second start is refused and the first record is kept (user decision 2026-12-22, CONF-018 point 2):
        // correcting a wrong start goes through the session reset. The exact resolved step of each joining test is
        // checked, open or closed, before anything is written. Only the tests that will actually start are
        // checked: a test the user is not competent to start is skipped (and keeps whatever it has), as before.
        foreach (var (joiningOrder, joiningStep, _) in joining)
        {
            if (await _db.Incubations.AnyAsync(i => i.TestOrderId == joiningOrder.Id && i.StepName == joiningStep.StepName, cancellationToken))
                throw new BusinessRuleException(
                    MessageCodes.PathogenSharedStartAlreadyStarted,
                    $"An incubation has already been started for step \"{joiningStep.StepName}\" of test order #{joiningOrder.Id}, whether it is still running or already read. Reset the session to start again.",
                    new Dictionary<string, string> { ["step"] = joiningStep.StepName, ["testOrderId"] = joiningOrder.Id.ToString(CultureInfo.InvariantCulture) });
        }

        using var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        await EnsurePreparedAsync(sample, userId, cancellationToken);
        await CaptureSopRevisionAsync(joining.Select(j => j.Order), userId, cancellationToken);

        var startUtc = request.IncubationStartUtc ?? _time.GetUtcNow().UtcDateTime;

        var started = new List<(TestOrder Order, TestWorkflowStep Step, Incubation Incubation)>();
        foreach (var (to, tsbStep, window) in joining)
        {
            var endUtc = window.EndAt(startUtc);
            var inc = new Incubation
            {
                TestOrderId = to.Id,
                StepNumber = tsbStep.StepOrder,
                StepName = tsbStep.StepName,
                MediaId = request.MediaLotId,
                IncubatorEquipmentId = incubator.Id,
                Temperature = window.TemperatureText,
                Duration = window.DurationText,
                StartedAt = startUtc,
                IncubationStartUtc = startUtc,
                IncubationEndUtc = endUtc,
                ExpectedReadingAt = endUtc,
                StartedByUserId = userId
            };
            _db.Incubations.Add(inc);
            started.Add((to, tsbStep, inc));

            to.CurrentStep = WorkflowStep.Incubating;
            to.Status = ApprovalStatus.Pending;

            _db.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = to.Id,
                FromStep = WorkflowStep.Running,
                ToStep = WorkflowStep.Incubating,
                Note = $"Shared TSB Enrichment started: Media #{media.LotNumber} ({media.Material?.MaterialName ?? "TSB"}), Incubator {incubator.Code}, {window.DurationText} @ {window.TemperatureText}.",
                PerformedByUserId = userId,
                Timestamp = _time.GetUtcNow().UtcDateTime
            });
        }

        await _db.SaveChangesAsync(cancellationToken);

        foreach (var (to, tsbStep, inc) in started)
        {
            var stepNamesToAdd = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "Broth Enrichment", "Broth enrichment", tsbStep.StepName };
            foreach (var name in stepNamesToAdd)
            {
                var exists = await _db.WorkflowStepResults.AnyAsync(r => r.TestOrderId == to.Id && r.StepName == name);
                if (!exists)
                {
                    _db.WorkflowStepResults.Add(new WorkflowStepResult
                    {
                        TestOrderId = to.Id,
                        StepName = name,
                        StepType = StepType.BrothEnrichment,
                        IncubationId = inc.Id,
                        IsSharedSessionStep = true,
                        SubmittedByUserId = userId,
                        SubmittedAtUtc = _time.GetUtcNow().UtcDateTime
                    });
                }
            }
        }

        await _db.SaveChangesAsync(cancellationToken);

        var session = await GetSessionAsync(sampleId);
        return session!.SharedTsb with { Skipped = Skips(competency) };
    }

    public async Task<List<EligibleLocationForConfirmationDto>> GetEligibleLocationsForConfirmationAsync(
        int sampleId,
        int? testOrderId = null,
        CancellationToken cancellationToken = default)
    {
        var query = _db.LocationPathogenObservations
            .Include(o => o.SampleLocation)
                .ThenInclude(l => l!.RoomTestConfiguration!)
                .ThenInclude(c => c.Room)
            .Include(o => o.SampleLocation)
                .ThenInclude(l => l!.MachinePartConfiguration!)
                .ThenInclude(c => c.MachinePart)
            .Include(o => o.SampleLocation)
                .ThenInclude(l => l!.WaterSamplingPoint)
            .Include(o => o.TestOrder)
            .Where(o => o.SampleLocation != null && o.SampleLocation.SampleId == sampleId)
            .Where(o => o.GrowthObservation == GrowthObservation.GrowthNonConforming || o.GrowthObservation == GrowthObservation.GrowthConforming);

        if (testOrderId.HasValue)
        {
            query = query.Where(o => o.TestOrderId == testOrderId.Value);
        }

        var observations = await query.ToListAsync(cancellationToken);
        var testCodes = observations.Select(o => o.TestOrder?.TestCode ?? "").Where(c => !string.IsNullOrEmpty(c)).Distinct().ToList();
        var testDefs = await _db.TestDefinitions
            .Include(d => d.Steps)
            .Where(d => testCodes.Contains(d.Code))
            .ToDictionaryAsync(d => d.Code, cancellationToken);

        var mediaCounts = await LoadMediaCountsAsync(observations.Select(o => o.TestOrderId), cancellationToken);
        return observations.Select(o =>
        {
            var locName = o.SampleLocation?.RoomTestConfiguration?.Room?.Name
                ?? o.SampleLocation?.MachinePartConfiguration?.MachinePart?.Name
                ?? o.SampleLocation?.WaterSamplingPoint?.Location
                ?? $"Location #{o.SampleLocationId}";

            testDefs.TryGetValue(o.TestOrder?.TestCode ?? "", out var testDef);
            // The count of the start that covers the location, else the configured one (a new start uses that).
            var reqCount = mediaCounts.For(o.TestOrderId, o.SampleLocationId, RequiredConfirmatoryMediaCount(testDef));

            return new EligibleLocationForConfirmationDto(
                LocationId: o.SampleLocationId,
                PrimaryObservationId: o.Id,
                LocationName: locName,
                TestOrderId: o.TestOrderId,
                TestCode: o.TestOrder?.TestCode ?? "UNKNOWN",
                TestDisplayName: testDef?.DisplayName ?? o.TestOrder?.TestCode ?? "Unknown Test",
                GrowthObservation: o.GrowthObservation,
                GrowthObservationDisplay: o.GrowthObservation == GrowthObservation.GrowthConforming ? "Growth Conforming (Presumptive +)" : "Growth Non-Conforming",
                RequiredConfirmatoryMediaCount: reqCount);
        }).ToList();
    }

    // One transaction, so the SOP revision capture (its row lock) and the step it belongs to commit together.
    public Task<PathogenTestingSessionDto> SavePrimaryObservationsAsync(
        int sampleId,
        SavePrimaryObservationsRequest request,
        int userId,
        CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => SavePrimaryObservationsCoreAsync(sampleId, request, userId, cancellationToken));

    private async Task<PathogenTestingSessionDto> SavePrimaryObservationsCoreAsync(
        int sampleId,
        SavePrimaryObservationsRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        // A corrected primary observation can release a confirmatory incubation that was waiting for it. The orders
        // are locked before anything is loaded, so the closing rule below sees what the previous holder committed.
        await LockOrdersByTestCodeAsync(sampleId, request.Observations.Select(o => o.TestCode), cancellationToken);
        var session = await GetSessionAsync(sampleId)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSessionNotFound,
                $"Session for sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .Include(s => s.Locations)
            .FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var testOrdersByCode = sample.TestOrders.ToDictionary(t => t.TestCode);
        var locationsById = sample.Locations.ToDictionary(l => l.Id);
        var testStateByCode = session.AssignedTests.ToDictionary(t => t.TestCode);

        // What is already stored decides what this request really changes: an entry equal to the stored observation
        // causes no write, no photo flag or check, no SOP capture and no history, and never blocks another entry. The
        // one exception is data left by an older defect: a location still "pending" whose confirmatory plates are all
        // read takes its result from the agreement rule (nothing else about it changes).
        var primaryObservations = await LoadPrimaryObservationsAsync(locationsById.Keys, cancellationToken);
        var primaryTestCodes = request.Observations.Select(o => o.TestCode).Distinct().ToList();
        var primaryTestDefs = await _db.TestDefinitions.AsNoTracking()
            .Include(d => d.Steps)
            .Where(d => primaryTestCodes.Contains(d.Code))
            .ToDictionaryAsync(d => d.Code, cancellationToken);
        var primaryMediaCounts = await LoadMediaCountsAsync(sample.TestOrders.Select(t => t.Id), cancellationToken);
        bool IsUnchanged(PrimaryObservationInput o, TestOrder order, out LocationPathogenObservation? stored) =>
            primaryObservations.TryGetValue((o.SampleLocationId, order.Id), out stored)
            && stored.GrowthObservation == o.Observation
            && (o.SelectiveMediaSnapshot is null || o.SelectiveMediaSnapshot == stored.SelectiveMediaSnapshot);
        bool NeedsRepair(LocationPathogenObservation stored, TestOrder order) =>
            stored.GrowthObservation != GrowthObservation.NoGrowth
            && locationsById.TryGetValue(stored.SampleLocationId, out var location) && location.Status == ResultStatus.PendingConfirmation
            && HasAllMedia(stored.ConfirmatoryPlateObservations, primaryMediaCounts.For(order.Id, stored.SampleLocationId, RequiredConfirmatoryMediaCount(primaryTestDefs.GetValueOrDefault(order.TestCode))));
        var effective = request.Observations.Where(o =>
            locationsById.ContainsKey(o.SampleLocationId) && testOrdersByCode.TryGetValue(o.TestCode, out var order)
            && (!IsUnchanged(o, order, out var stored) || NeedsRepair(stored!, order))).ToList();
        if (effective.Count == 0) return session;

        // Validate the whole request BEFORE anything is changed, so a rejected request records nothing.
        foreach (var closedCheck in effective.Select(o => testOrdersByCode[o.TestCode]).Distinct())
            WorkflowStateMachine.EnsureOpen(closedCheck);
        foreach (var obs in effective)
        {
            if (testStateByCode.TryGetValue(obs.TestCode, out var testInfo) && !testInfo.IsResultEntryAllowed)
            {
                throw new WorkflowStepException(
                    "PrerequisiteNotMet",
                    $"Cannot enter primary observations for {obs.TestCode}: TSB incubation or required workflow steps are still in progress.");
            }
        }

        var touched = effective
            .Select(o => testOrdersByCode.GetValueOrDefault(o.TestCode)).OfType<TestOrder>().Distinct().ToList();
        var competency = await _competency.FilterAsync(userId, touched, cancellationToken);
        competency.ThrowIfAllRefused();
        using var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        await CaptureSopRevisionAsync(touched.Where(o => competency.Allowed.Contains(o.Id)), userId, cancellationToken);

        var changedPrimaries = new List<LocationPathogenObservation>();
        foreach (var obs in effective)
        {
            if (!testOrdersByCode.TryGetValue(obs.TestCode, out var order) || !competency.Allowed.Contains(order.Id))
                continue;

            if (locationsById.TryGetValue(obs.SampleLocationId, out var loc))
            {
                // Re-sending a primary observation as it is stored changes nothing: not its reader or time, not the
                // result of its location, not the audit trail.
                if (IsUnchanged(obs, order, out var stored))
                {
                    // Repair of an older defect: only the result of the location, by the agreement rule, audited.
                    ApplyConfirmationAgreement([stored!], primaryTestDefs, primaryMediaCounts, userId);
                    continue;
                }

                primaryTestDefs.TryGetValue(order.TestCode, out var testDef);
                var selectiveStep = testDef?.Steps.FirstOrDefault(s => s.StepType == StepType.SelectivePlating)
                    ?? testDef?.Steps.OrderByDescending(s => s.StepOrder).FirstOrDefault();
                var photoRequired = selectiveStep?.PhotoRequired ?? false;
                loc.PhotoRequiredAtReading = loc.PhotoRequiredAtReading || photoRequired;
                await _photoRequirement.BindAndEnsureLocationAsync(
                    order.Id, loc.Id, selectiveStep?.StepName, photoRequired, cancellationToken);

                UpsertPrimaryObservation(primaryObservations, loc.Id, order.Id, obs.Observation, obs.SelectiveMediaSnapshot, userId);
                if (primaryObservations.TryGetValue((loc.Id, order.Id), out var written)) changedPrimaries.Add(written);

                if (obs.Observation == GrowthObservation.NoGrowth)
                {
                    loc.ReportedResult = "Not Detected (-)";
                    loc.Status = ResultStatus.Absent;
                    loc.CFUResult = null;
                }
                else if (obs.Observation == GrowthObservation.GrowthConforming)
                {
                    loc.ReportedResult = "Growth Conforming (Presumptive +)";
                    loc.Status = ResultStatus.PendingConfirmation;
                    loc.CFUResult = null;
                }
                else if (obs.Observation == GrowthObservation.GrowthNonConforming)
                {
                    loc.ReportedResult = "Growth Non-Conforming";
                    loc.Status = ResultStatus.PendingConfirmation;
                    loc.CFUResult = null;
                }

                loc.EnteredAt = _time.GetUtcNow().UtcDateTime;
                loc.EnteredByUserId = userId;
            }
        }

        // A changed primary that stays growth, with every medium already read, takes the confirmed result again
        // instead of staying pending.
        var regrown = changedPrimaries.Where(o => o.GrowthObservation != GrowthObservation.NoGrowth && o.ConfirmatoryPlateObservations.Count > 0).ToList();
        if (regrown.Count > 0) ApplyConfirmationAgreement(regrown, primaryTestDefs, primaryMediaCounts, userId);
        await CloseReadConfirmatoryStartsAsync(
            touched.Where(o => competency.Allowed.Contains(o.Id)).Select(o => o.Id).Distinct().ToList(), userId, cancellationToken);
        await _db.SaveChangesAsync(cancellationToken);
        return (await GetSessionAsync(sampleId))! with { Skipped = Skips(competency) };
    }

    // Primary observations for a sample's locations, loaded once and keyed by (location, test order), so a
    // batch save can upsert in memory and write everything with one SaveChanges. The (location, test order)
    // index is not unique, so duplicate rows are tolerated the way a FirstOrDefault lookup would, rather than
    // failing the save.
    private async Task<Dictionary<(int SampleLocationId, int TestOrderId), LocationPathogenObservation>> LoadPrimaryObservationsAsync(
        IEnumerable<int> sampleLocationIds,
        CancellationToken cancellationToken = default)
    {
        var locationIds = sampleLocationIds.ToList();
        return (await _db.LocationPathogenObservations
                .Include(o => o.ConfirmatoryPlateObservations)
                .Where(o => locationIds.Contains(o.SampleLocationId))
                .ToListAsync(cancellationToken))
            .GroupBy(o => (o.SampleLocationId, o.TestOrderId))
            .ToDictionary(g => g.Key, g => g.OrderBy(o => o.Id).First());
    }

    // Same semantics as LocationPathogenObservationService.RecordPrimaryObservationAsync - update the
    // existing row in place (keeping its media snapshot when none is supplied) or add one - but staged on
    // the context instead of saved immediately.
    private void UpsertPrimaryObservation(
        Dictionary<(int SampleLocationId, int TestOrderId), LocationPathogenObservation> primaryObservations,
        int sampleLocationId,
        int testOrderId,
        GrowthObservation observation,
        string? selectiveMediaSnapshot,
        int observedByUserId)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        if (primaryObservations.TryGetValue((sampleLocationId, testOrderId), out var existing))
        {
            existing.GrowthObservation = observation;
            existing.SelectiveMediaSnapshot = selectiveMediaSnapshot ?? existing.SelectiveMediaSnapshot;
            existing.ObservedAt = now;
            existing.ObservedByUserId = observedByUserId;
            return;
        }

        var entity = new LocationPathogenObservation
        {
            SampleLocationId = sampleLocationId,
            TestOrderId = testOrderId,
            GrowthObservation = observation,
            SelectiveMediaSnapshot = selectiveMediaSnapshot,
            ObservedAt = now,
            ObservedByUserId = observedByUserId,
            CreatedAt = now
        };
        _db.LocationPathogenObservations.Add(entity);
        primaryObservations[(sampleLocationId, testOrderId)] = entity;
    }

    private static TestWorkflowStep? ConfirmatoryStepOf(TestDefinition? def) =>
        def?.Steps.FirstOrDefault(s => s.StepType == StepType.ConfirmatoryPlating);

    // Confirmatory media required by the test's configured ConfirmatoryPlating
    // step. Every pathogen is treated the same (CLAUDE.md Rule 3.2): the test
    // code or organism never changes the number. With no confirmatory step
    // configured the entity default (1) is reported for display, and
    // StartSharedConfirmatorySetupAsync refuses to start a confirmation.
    private static int RequiredConfirmatoryMediaCount(TestDefinition? def) =>
        ConfirmatoryStepOf(def)?.ConfirmatoryMediaCount ?? new TestWorkflowStep().ConfirmatoryMediaCount;

    // One transaction, so the SOP revision capture (its row lock) and the step it belongs to commit together.
    public Task<PathogenTestingSessionDto> StartSharedConfirmatorySetupAsync(
        int sampleId,
        BatchConfirmatorySetupRequest request,
        int userId,
        CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => StartSharedConfirmatorySetupCoreAsync(sampleId, request, userId, cancellationToken));

    private async Task<PathogenTestingSessionDto> StartSharedConfirmatorySetupCoreAsync(
        int sampleId,
        BatchConfirmatorySetupRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        // The one order this start opens an incubation for: lock it before anything is read (G45).
        await TestOrderLocks.LockOrdersAsync(_db, [request.TestOrderId], cancellationToken);
        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var testOrder = sample.TestOrders.FirstOrDefault(t => t.Id == request.TestOrderId)
            ?? throw new BusinessRuleException(
                MessageCodes.PathogenTestOrderNotFound,
                $"TestOrder #{request.TestOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = request.TestOrderId.ToString(CultureInfo.InvariantCulture) });
        WorkflowStateMachine.EnsureOpen(testOrder);
        var decision = await _competency.EvaluateAsync(userId, testOrder.Id, cancellationToken);
        decision.ToActionCheck().ThrowIfRefused();
        using var recording = AuditReasonScope.Append(_db, decision.RecordingAuditReason);
        await CaptureSopRevisionAsync([testOrder], userId, cancellationToken);

        var testDef = await _db.TestDefinitions
            .Include(d => d.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.MediaProduct)
            .Include(d => d.Steps)
                .ThenInclude(s => s.StepMedia)
                    .ThenInclude(m => m.IncubationCondition)
            .FirstOrDefaultAsync(d => d.Code == testOrder.TestCode, cancellationToken);

        // The count of confirmatory media comes only from the configured
        // ConfirmatoryPlating step (CLAUDE.md Rule 3.2): without one, block
        // rather than guess it from the test code or organism.
        var confirmatoryStep = ConfirmatoryStepOf(testDef)
            ?? throw new WorkflowStepException(
                WorkflowErrorCodes.ConfirmatoryStepNotConfigured,
                $"Test \"{testOrder.TestCode}\" has no confirmatory plating step in Test Master.");
        var requiredMediaCount = confirmatoryStep.ConfirmatoryMediaCount;

        // One confirmatory incubation holds every chosen location (FS-PAT-004): a start for a step that already has an
        // open one is refused, as the other start paths do.
        if (await _db.Incubations.AnyAsync(i => i.TestOrderId == testOrder.Id && i.StepName == confirmatoryStep.StepName && i.CompletedAt == null, cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.PathogenIncubationAlreadyStarted,
                $"Incubation has already been started for step \"{confirmatoryStep.StepName}\" - awaiting its result.",
                new Dictionary<string, string> { ["step"] = confirmatoryStep.StepName });

        if (request.MediaMaterialIds.Count != requiredMediaCount)
        {
            throw new WorkflowStepException(
                "InvalidMediaCount",
                $"Pathogen {testOrder.TestCode} requires exactly {requiredMediaCount} confirmatory media; received {request.MediaMaterialIds.Count}.");
        }

        // The start saves the locations it covers (G45 item 11): at least one, each once, each on this sample, and
        // none that a start of this step already covers (the first record is kept).
        var requestedLocationIds = request.LocationIds;
        if (requestedLocationIds.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryLocationsRequired,
                "Choose at least one location for the confirmatory incubation.");
        if (requestedLocationIds.Distinct().Count() != requestedLocationIds.Count)
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryLocationsDuplicated,
                "A location can be chosen only once for a confirmatory incubation.");
        var onSample = await _db.SampleLocations.AsNoTracking()
            .Where(l => requestedLocationIds.Contains(l.Id) && l.SampleId == sampleId)
            .Select(l => l.Id).ToListAsync(cancellationToken);
        var notOnSample = requestedLocationIds.Except(onSample).ToList();
        if (notOnSample.Count > 0)
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryLocationNotOnSample,
                $"These locations do not belong to sample #{sampleId}: {string.Join(", ", notOnSample.Select(id => $"Location #{id}"))}.",
                new Dictionary<string, string> { ["locations"] = string.Join(", ", notOnSample.Select(id => $"Location #{id}")) });
        var alreadyCovered = await _db.IncubationLocations.AsNoTracking()
            .Where(l => requestedLocationIds.Contains(l.SampleLocationId)
                && l.Incubation!.TestOrderId == testOrder.Id && l.Incubation.StepName == confirmatoryStep.StepName)
            .Select(l => l.SampleLocationId).Distinct().ToListAsync(cancellationToken);
        if (alreadyCovered.Count > 0)
        {
            var names = await LocationNamesAsync(alreadyCovered, sampleId, cancellationToken);
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryLocationAlreadyCovered,
                $"A confirmatory incubation for step \"{confirmatoryStep.StepName}\" already covers: {names}.",
                new Dictionary<string, string> { ["step"] = confirmatoryStep.StepName, ["locations"] = names });
        }

        // A location that already has every medium read cannot be put on a new start; one with an incomplete set can.
        var readPlates = await _db.ConfirmatoryPlateObservations.AsNoTracking()
            .Where(p => p.LocationPathogenObservation != null && p.LocationPathogenObservation.TestOrderId == testOrder.Id
                && requestedLocationIds.Contains(p.LocationPathogenObservation.SampleLocationId))
            .Select(p => new { p.LocationPathogenObservation!.SampleLocationId, Plate = p })
            .ToListAsync(cancellationToken);
        var alreadyRead = readPlates.GroupBy(r => r.SampleLocationId)
            .Where(g => HasAllMedia(g.Select(r => r.Plate), requiredMediaCount))
            .Select(g => g.Key).ToList();
        if (alreadyRead.Count > 0)
        {
            var readNames = await LocationNamesAsync(alreadyRead, sampleId, cancellationToken);
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryLocationAlreadyRead,
                $"These locations already have all their confirmatory readings: {readNames}.",
                new Dictionary<string, string> { ["locations"] = readNames });
        }

        // Validate that selected locations exist and have growth
        var eligible = await GetEligibleLocationsForConfirmationAsync(sampleId, request.TestOrderId, cancellationToken);
        var eligibleIds = eligible.Select(e => e.LocationId).ToHashSet();

        foreach (var locId in request.LocationIds)
        {
            if (!eligibleIds.Contains(locId))
            {
                throw new WorkflowStepException(
                    "LocationNotEligible",
                    $"Location #{locId} does not have a GrowthConforming or GrowthNonConforming primary observation and cannot proceed to confirmation.");
            }
        }

        // Laboratory Configuration equipment (carries the set point), never
        // the EquipmentInventories asset register.
        var incubator = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == request.IncubatorEquipmentId && e.Type == EquipmentType.Incubator, cancellationToken)
            ?? throw new BusinessRuleException(
                MessageCodes.PathogenIncubatorNotFound,
                $"Incubator #{request.IncubatorEquipmentId} not found.",
                new Dictionary<string, string> { ["incubatorId"] = request.IncubatorEquipmentId.ToString(CultureInfo.InvariantCulture) });

        var chosen = await ResolveChosenConfirmatoryMediaAsync(request, testOrder, confirmatoryStep, incubator, cancellationToken);

        // Each position needs its own medium and the lot of that medium (a start without a lot used to end in a database
        // foreign-key error). Nothing is written when one of these refuses.
        if (request.MediaMaterialIds.Distinct().Count() != request.MediaMaterialIds.Count)
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryMaterialDuplicated,
                "The same medium was chosen for more than one position.");
        var requestedLots = request.MediaLotIds ?? new List<int>();
        for (var position = 0; position < request.MediaMaterialIds.Count; position++)
        {
            if (position >= requestedLots.Count || requestedLots[position] <= 0)
                throw new BusinessRuleException(
                    MessageCodes.PathogenConfirmatoryLotRequired,
                    $"Choose a lot for medium {position + 1}.",
                    new Dictionary<string, string> { ["position"] = (position + 1).ToString(CultureInfo.InvariantCulture) });
        }
        var lotMaterials = await _db.Media.AsNoTracking().Where(m => requestedLots.Contains(m.Id))
            .Select(m => new { m.Id, m.MaterialId }).ToDictionaryAsync(m => m.Id, m => m.MaterialId, cancellationToken);
        for (var position = 0; position < request.MediaMaterialIds.Count; position++)
        {
            if (!lotMaterials.TryGetValue(requestedLots[position], out var lotMaterial))
                throw new BusinessRuleException(
                    MessageCodes.PathogenConfirmatoryLotNotFound,
                    $"The lot chosen for medium {position + 1} was not found.",
                    new Dictionary<string, string> { ["position"] = (position + 1).ToString(CultureInfo.InvariantCulture) });
            if (lotMaterial != request.MediaMaterialIds[position])
                throw new BusinessRuleException(
                    MessageCodes.PathogenConfirmatoryLotNotOfMaterial,
                    $"The lot chosen for medium {position + 1} is not a lot of the medium chosen for that position.",
                    new Dictionary<string, string> { ["position"] = (position + 1).ToString(CultureInfo.InvariantCulture) });
        }

        var startUtc = request.IncubationStartUtc ?? _time.GetUtcNow().UtcDateTime;
        var endUtc = startUtc.AddHours(chosen.Max(c => c.Window.MaxHours));

        var inc = new Incubation
        {
            TestOrderId = testOrder.Id,
            StepNumber = confirmatoryStep.StepOrder,
            StepName = confirmatoryStep.StepName,
            MediaId = requestedLots.FirstOrDefault(),
            IncubatorEquipmentId = incubator.Id,
            Temperature = string.Join("; ", chosen.Select(c => $"{c.Window.TempMin}-{c.Window.TempMax}").Distinct()),
            Duration = string.Join("; ", chosen.Select(c => $"{c.Window.MinHours}-{c.Window.MaxHours}h").Distinct()),
            StartedAt = startUtc,
            IncubationStartUtc = startUtc,
            IncubationEndUtc = endUtc,
            ExpectedReadingAt = endUtc,
            StartedByUserId = userId
        };
        foreach (var locationId in requestedLocationIds)
            inc.CoveredLocations.Add(new IncubationLocation { SampleLocationId = locationId });
        // The medium of each index is saved with the start, so a reading's medium is never guessed by the browser.
        for (var index = 0; index < request.MediaMaterialIds.Count; index++)
        {
            var lotId = request.MediaLotIds is { } lots && index < lots.Count && lots[index] > 0 ? lots[index] : (int?)null;
            inc.ConfirmatoryMedia.Add(new IncubationMedium { MediumIndex = index, MaterialId = request.MediaMaterialIds[index], MediaId = lotId });
        }
        _db.Incubations.Add(inc);

        testOrder.CurrentStep = WorkflowStep.Incubating;
        _db.WorkflowHistories.Add(new WorkflowHistory
        {
            TestOrderId = testOrder.Id,
            FromStep = WorkflowStep.Running,
            ToStep = WorkflowStep.Incubating,
            Note = $"Shared Confirmatory Plating incubation started for {request.LocationIds.Count} location(s) on Incubator {incubator.Code}.",
            PerformedByUserId = userId,
            Timestamp = _time.GetUtcNow().UtcDateTime
        });

        await _db.SaveChangesAsync(cancellationToken);
        return (await GetSessionAsync(sampleId))!;
    }

    // Each chosen confirmatory medium with its own configured window, after
    // checking the section's media rule and that the incubator suits every
    // medium's temperature range.
    private async Task<List<(TestWorkflowStepMedia Medium, IncubationWindow Window)>> ResolveChosenConfirmatoryMediaAsync(
        BatchConfirmatorySetupRequest request, TestOrder testOrder, TestWorkflowStep confirmatoryStep,
        Equipment incubator, CancellationToken cancellationToken)
    {
        // One incubation holds every chosen plate, each medium timed by its own
        // configuration on this step (never step-level or default hours): it
        // runs to the longest maximum, never short of the longest minimum, and
        // the incubator must suit every medium's temperature range - the same
        // rule as TestWorkflowEngine.SubmitConfirmatorySetupAsync.
        var materialIds = request.MediaMaterialIds.Distinct().ToList();
        await SectionMediaRule.EnsureMaterialsAsync(_db, materialIds, testOrder.SectionId, cancellationToken);
        if (request.MediaLotIds is { Count: > 0 })
            await SectionMediaRule.EnsureLotsAsync(_db, request.MediaLotIds, testOrder.SectionId, cancellationToken);
        var productByMaterial = await _db.Materials
            .Where(m => materialIds.Contains(m.Id))
            .ToDictionaryAsync(m => m.Id, m => m.MediaProductId, cancellationToken);

        var chosen = new List<(TestWorkflowStepMedia Medium, IncubationWindow Window)>();
        foreach (var materialId in materialIds)
        {
            var medium = IncubationWindowResolver.MatchStepMedium(confirmatoryStep.StepMedia, productByMaterial.GetValueOrDefault(materialId))
                ?? throw new WorkflowStepException(WorkflowErrorCodes.MediaNotInPermittedList,
                    $"Material #{materialId} is not on the permitted media list of step \"{confirmatoryStep.StepName}\".");
            var window = IncubationWindowResolver.Require(medium, confirmatoryStep.StepName);

            if (!await _incubatorEligibility.IsWithinRangeAsync(medium.Id, incubator.Id, cancellationToken))
                throw new WorkflowStepException(WorkflowErrorCodes.IncubatorTempOutOfRange,
                    $"Incubator {incubator.Code}'s set point is outside the {window.TemperatureText} range of \"{medium.MediaProduct?.Name ?? $"material #{materialId}"}\".");

            chosen.Add((medium, window));
        }

        return chosen;
    }

    // One transaction, so the SOP revision capture (its row lock) and the step it belongs to commit together.
    public Task<PathogenTestingSessionDto> SaveBatchConfirmatoryPlateReadingsAsync(
        int sampleId,
        SaveBatchConfirmatoryPlateReadingsRequest request,
        int userId,
        CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => SaveBatchConfirmatoryPlateReadingsCoreAsync(sampleId, request, userId, cancellationToken));

    private async Task<PathogenTestingSessionDto> SaveBatchConfirmatoryPlateReadingsCoreAsync(
        int sampleId,
        SaveBatchConfirmatoryPlateReadingsRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        var primaryObsIds = request.Readings.Select(r => r.LocationPathogenObservationId).Distinct().ToList();

        // Lock the affected orders before anything is read for the decision (G45 item 11), so two saves of the last
        // readings, or a save and a new start, cannot both act on the same unclosed incubation.
        var affectedOrderIds = await _db.LocationPathogenObservations.AsNoTracking()
            .Where(o => primaryObsIds.Contains(o.Id)
                && o.SampleLocation != null && o.SampleLocation.SampleId == sampleId
                && o.TestOrder != null && o.TestOrder.SampleId == sampleId)
            .Select(o => o.TestOrderId).Distinct().ToListAsync(cancellationToken);
        await TestOrderLocks.LockOrdersAsync(_db, affectedOrderIds, cancellationToken);

        // The sample is checked after the lock: a sample closed while this save waited for it is refused.
        var status = await _db.Samples.AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => (SampleStatus?)s.Status)
            .SingleOrDefaultAsync(cancellationToken);
        if (status.HasValue)
            ClosedSampleGuard.EnsureOpen(status.Value);

        var primaryObsList = await _db.LocationPathogenObservations
            .Include(o => o.SampleLocation)
            .Include(o => o.TestOrder)
            .Include(o => o.ConfirmatoryPlateObservations)
            .Where(o => primaryObsIds.Contains(o.Id)
                && o.SampleLocation != null && o.SampleLocation.SampleId == sampleId
                && o.TestOrder != null && o.TestOrder.SampleId == sampleId)
            .ToListAsync(cancellationToken);

        if (primaryObsList.Count != primaryObsIds.Count)
            throw new NotFoundException(
                MessageCodes.PathogenConfirmatoryPrimaryObservationNotFound,
                "One or more primary observations were not found for this sample.");

        // A reading equal to the plate stored at its position changes nothing, so it causes no write at all: no photo
        // flag or check, no SOP capture, no history, and it never blocks the save of another location.
        var allObsMap = primaryObsList.ToDictionary(o => o.Id);
        var changedReadings = request.Readings.Where(r =>
        {
            var stored = StoredPlateAt(allObsMap[r.LocationPathogenObservationId], r.MediumIndex);
            return stored is null || stored.Observation != r.Observation;
        }).ToList();
        var changedIds = changedReadings.Select(r => r.LocationPathogenObservationId).ToHashSet();
        var hasComment = !string.IsNullOrWhiteSpace(request.BiochemicalComment);
        if (changedIds.Count == 0 && !hasComment)
            return (await GetSessionAsync(sampleId))!;

        // With a comment every order of the request is written to (the note); otherwise only the orders of changes.
        var effectiveObs = hasComment ? primaryObsList.ToList() : primaryObsList.Where(o => changedIds.Contains(o.Id)).ToList();
        var touched = effectiveObs.Select(o => o.TestOrder).OfType<TestOrder>().Distinct().ToList();
        foreach (var closedCheck in touched) WorkflowStateMachine.EnsureOpen(closedCheck);
        var competency = await _competency.FilterAsync(userId, touched, cancellationToken);
        competency.ThrowIfAllRefused();
        effectiveObs.RemoveAll(o => !competency.Allowed.Contains(o.TestOrderId));
        using var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        await CaptureSopRevisionAsync(effectiveObs.Select(o => o.TestOrder).OfType<TestOrder>().Distinct(), userId, cancellationToken);

        var testCodes = effectiveObs.Select(o => o.TestOrder?.TestCode ?? "").Where(c => !string.IsNullOrEmpty(c)).Distinct().ToList();
        var testDefs = await _db.TestDefinitions
            .Include(d => d.Steps)
            .Where(d => testCodes.Contains(d.Code))
            .ToDictionaryAsync(d => d.Code, cancellationToken);

        var changedObsList = effectiveObs.Where(o => changedIds.Contains(o.Id)).ToList();
        await EnsureReadingsCoveredAsync(sampleId, changedObsList, testDefs, cancellationToken);

        var primaryObsMap = effectiveObs.ToDictionary(o => o.Id);
        var ownReadings = changedReadings.Where(r => primaryObsMap.ContainsKey(r.LocationPathogenObservationId)).ToList();

        // The medium of a reading is decided here, before anything is written: its index must exist, and for a location
        // a start covers with saved media it is that start's medium - unless a plate is already stored at that position,
        // which keeps its own medium whatever start the location joined later.
        var startMedia = await StartMediaByObservationAsync(changedObsList, cancellationToken);
        // A start keeps its own positions whatever the Test Master says now.
        var readingMediaCounts = await LoadMediaCountsAsync(effectiveObs.Select(o => o.TestOrderId), cancellationToken);
        int PositionsOf(int observationId) => readingMediaCounts.For(
            primaryObsMap[observationId].TestOrderId, primaryObsMap[observationId].SampleLocationId,
            RequiredConfirmatoryMediaCount(testDefs.GetValueOrDefault(primaryObsMap[observationId].TestOrder?.TestCode ?? "")));
        var badIndex = ownReadings.FirstOrDefault(r => r.MediumIndex < 0
            || r.MediumIndex >= PositionsOf(r.LocationPathogenObservationId));
        if (badIndex is not null)
        {
            var count = PositionsOf(badIndex.LocationPathogenObservationId);
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryMediumIndexInvalid,
                $"Confirmatory medium index {badIndex.MediumIndex} does not exist: the test has {count} confirmatory medium/media.",
                new Dictionary<string, string> { ["index"] = badIndex.MediumIndex.ToString(CultureInfo.InvariantCulture), ["count"] = count.ToString(CultureInfo.InvariantCulture) });
        }
        var mismatched = ownReadings
            .Where(r => StoredPlateAt(primaryObsMap[r.LocationPathogenObservationId], r.MediumIndex) is null
                && startMedia.TryGetValue(r.LocationPathogenObservationId, out var media)
                && media.TryGetValue(r.MediumIndex, out var expected) && expected != r.MaterialId)
            .ToList();
        if (mismatched.Count > 0)
        {
            var names = await LocationNamesAsync(mismatched.Select(r => primaryObsMap[r.LocationPathogenObservationId].SampleLocationId), sampleId, cancellationToken);
            throw new BusinessRuleException(
                MessageCodes.PathogenConfirmatoryMediumMismatch,
                $"The medium of the reading for {names} is fixed by the incubation started for it.",
                new Dictionary<string, string> { ["index"] = (mismatched[0].MediumIndex + 1).ToString(CultureInfo.InvariantCulture), ["locations"] = names });
        }
        var changedObservations = new List<LocationPathogenObservation>();

        foreach (var reading in ownReadings)
        {
            var primaryObs = primaryObsMap[reading.LocationPathogenObservationId];

            testDefs.TryGetValue(primaryObs.TestOrder?.TestCode ?? "", out var testDef);
            var targetOrganismId = testDef?.Steps
                .FirstOrDefault(s => s.StepType == StepType.ConfirmatoryPlating)?.TargetOrganismId ?? 0;

            // The plate already stored at this index is the one corrected, whatever its material and whatever start came
            // later; a second plate is never added for the same observation and index. It keeps its own material, and
            // the expected appearance comes from that material.
            var existingPlate = StoredPlateAt(primaryObs, reading.MediumIndex);

            string? snapshot = null;
            if (_appearanceSnapshot != null && targetOrganismId > 0)
            {
                snapshot = await _appearanceSnapshot.GetExpectedAppearanceSnapshotAsync(existingPlate?.MaterialId ?? reading.MaterialId, targetOrganismId, cancellationToken);
            }

            changedObservations.Add(primaryObs);

            if (existingPlate != null)
            {
                existingPlate.Observation = reading.Observation;
                existingPlate.RecordedAtUtc = _time.GetUtcNow().UtcDateTime;
                existingPlate.RecordedByUserId = userId;
                if (string.IsNullOrEmpty(existingPlate.ExpectedAppearanceSnapshot) && snapshot != null)
                    existingPlate.ExpectedAppearanceSnapshot = snapshot;
            }
            else
            {
                var newPlate = new ConfirmatoryPlateObservation
                {
                    LocationPathogenObservationId = primaryObs.Id,
                    SampleLocationId = primaryObs.SampleLocationId,
                    MaterialId = reading.MaterialId,
                    MediumIndex = reading.MediumIndex,
                    Observation = reading.Observation,
                    ExpectedAppearanceSnapshot = snapshot,
                    RecordedByUserId = userId,
                    RecordedAtUtc = _time.GetUtcNow().UtcDateTime
                };
                _db.ConfirmatoryPlateObservations.Add(newPlate);
                if (!primaryObs.ConfirmatoryPlateObservations.Contains(newPlate))
                {
                    primaryObs.ConfirmatoryPlateObservations.Add(newPlate);
                }
            }
        }

        ApplyConfirmationAgreement(changedObservations.Distinct().ToList(), testDefs, readingMediaCounts, userId);
        await CloseReadConfirmatoryStartsAsync(effectiveObs.Select(o => o.TestOrderId).Distinct().ToList(), userId, cancellationToken);

        foreach (var primaryObs in effectiveObs.Where(o => changedIds.Contains(o.Id)))
        {
            if (primaryObs.SampleLocation is null || primaryObs.TestOrder is null)
                continue;
            testDefs.TryGetValue(primaryObs.TestOrder.TestCode, out var testDef);
            var confirmatoryStep = ConfirmatoryStepOf(testDef);
            var photoRequired = confirmatoryStep?.PhotoRequired ?? false;
            primaryObs.SampleLocation.PhotoRequiredAtReading = primaryObs.SampleLocation.PhotoRequiredAtReading || photoRequired;
            await _photoRequirement.BindAndEnsureLocationAsync(
                primaryObs.TestOrderId, primaryObs.SampleLocation.Id, confirmatoryStep?.StepName, photoRequired, cancellationToken);
        }

        if (hasComment)
        {
            var distinctTestOrders = effectiveObs.Select(o => o.TestOrder).Where(t => t != null).Distinct().ToList();
            foreach (var to in distinctTestOrders)
            {
                _db.WorkflowHistories.Add(new WorkflowHistory
                {
                    TestOrderId = to!.Id,
                    FromStep = to.CurrentStep,
                    ToStep = to.CurrentStep,
                    Note = $"Biochemical Supporting Observation: {request.BiochemicalComment!.Trim()}",
                    PerformedByUserId = userId,
                    Timestamp = _time.GetUtcNow().UtcDateTime
                });
            }
        }

        await _db.SaveChangesAsync(cancellationToken);
        return (await GetSessionAsync(sampleId))! with { Skipped = Skips(competency) };
    }

    // Decides each primary observation's reported result from how its
    // confirmatory plates agree, once all required media have a reading.
    private void ApplyConfirmationAgreement(
        List<LocationPathogenObservation> primaryObsList, Dictionary<string, TestDefinition> testDefs, MediaCountLookup mediaCounts, int userId)
    {
        // Apply ConfirmationAgreementEvaluator across all configured media for each primary observation
        foreach (var primaryObs in primaryObsList)
        {
            testDefs.TryGetValue(primaryObs.TestOrder?.TestCode ?? "", out var testDef);
            var reqCount = mediaCounts.For(primaryObs.TestOrderId, primaryObs.SampleLocationId, RequiredConfirmatoryMediaCount(testDef));

            // One plate per valid medium index (the latest when an index holds more than one).
            var plates = LatestPlatePerIndex(primaryObs.ConfirmatoryPlateObservations, reqCount);

            if (plates.Count == reqCount && primaryObs.SampleLocation != null)
            {
                var outcome = _agreementEvaluator.EvaluateAgreement(plates, reqCount);
                if (outcome == ConfirmationResult.Detected)
                {
                    primaryObs.SampleLocation.ReportedResult = "Detected (+)";
                    primaryObs.SampleLocation.Status = ResultStatus.Detected;
                }
                else if (outcome == ConfirmationResult.NotDetected)
                {
                    primaryObs.SampleLocation.ReportedResult = "Not Detected (-)";
                    primaryObs.SampleLocation.Status = ResultStatus.Absent;
                }
                else // Inconclusive
                {
                    primaryObs.SampleLocation.ReportedResult = "Inconclusive (Retest)";
                    primaryObs.SampleLocation.Status = ResultStatus.Inconclusive;
                }

                primaryObs.SampleLocation.EnteredAt = _time.GetUtcNow().UtcDateTime;
                primaryObs.SampleLocation.EnteredByUserId = userId;
            }
        }
    }

    // One transaction, so the SOP revision capture (its row lock) and the step it belongs to commit together.
    public Task<PathogenTestingSessionDto> SaveResultMatrixAsync(
        int sampleId, SaveResultMatrixRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => SaveResultMatrixCoreAsync(sampleId, request, userId, cancellationToken));

    private async Task<PathogenTestingSessionDto> SaveResultMatrixCoreAsync(
        int sampleId, SaveResultMatrixRequest request, int userId, CancellationToken cancellationToken)
    {
        await LockOrdersByTestCodeAsync(sampleId, request.Cells.Select(c => c.TestCode), cancellationToken);
        var session = await GetSessionAsync(sampleId)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSessionNotFound,
                $"Session for sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .Include(s => s.Locations).ThenInclude(l => l.SamplingConfiguration)
            .FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var testOrdersByCode = sample.TestOrders.ToDictionary(t => t.TestCode);
        var locationsById = sample.Locations.ToDictionary(l => l.Id);
        var testStateByCode = session.AssignedTests.ToDictionary(t => t.TestCode);

        foreach (var closedCheck in request.Cells.Where(c => locationsById.ContainsKey(c.SampleLocationId))
                     .Select(c => testOrdersByCode.GetValueOrDefault(c.TestCode)).OfType<TestOrder>().Distinct())
            WorkflowStateMachine.EnsureOpen(closedCheck);

        // Step-gating validation: check that every submitted result cell is allowed by its test's workflow prerequisites.
        // Runs over the whole request BEFORE anything is changed, so a rejected request records nothing.
        foreach (var cell in request.Cells)
        {
            if (testStateByCode.TryGetValue(cell.TestCode, out var testInfo) && !testInfo.IsResultEntryAllowed)
            {
                throw new WorkflowStepException(
                    "PrerequisiteNotMet",
                    $"Cannot enter results for {cell.TestCode}: TSB incubation or required workflow steps are still in progress ({testInfo.TestSessionStateDisplay}).");
            }
        }

        var touched = request.Cells.Where(c => locationsById.ContainsKey(c.SampleLocationId))
            .Select(c => testOrdersByCode.GetValueOrDefault(c.TestCode)).OfType<TestOrder>().ToList();
        var competency = await _competency.FilterAsync(userId, touched, cancellationToken);
        competency.ThrowIfAllRefused();
        using var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        await CaptureSopRevisionAsync(touched.Where(o => competency.Allowed.Contains(o.Id)), userId, cancellationToken);
        var primaryObservations = await LoadPrimaryObservationsAsync(locationsById.Keys, cancellationToken);
        var matrixTestCodes = request.Cells.Select(c => c.TestCode).Distinct().ToList();
        var matrixTestDefs = await _db.TestDefinitions.AsNoTracking()
            .Include(d => d.Steps)
            .Where(d => matrixTestCodes.Contains(d.Code))
            .ToDictionaryAsync(d => d.Code, cancellationToken);

        var limits = await FirstResultLimits.ForLocationsAsync(_db, sample.Locations.ToList(), cancellationToken);
        foreach (var cell in request.Cells)
        {
            if (!testOrdersByCode.TryGetValue(cell.TestCode, out var order) || !competency.Allowed.Contains(order.Id))
                continue;

            if (locationsById.TryGetValue(cell.SampleLocationId, out var loc))
            {
                var isQuantitative = cell.ResultType.Equals("Quantitative", StringComparison.OrdinalIgnoreCase);
                matrixTestDefs.TryGetValue(order.TestCode, out var testDef);
                var photoStep = isQuantitative
                    ? (testDef?.Steps.FirstOrDefault(s => s.StepType == StepType.PlateCount && s.IsFinalStep)
                        ?? testDef?.Steps.OrderByDescending(s => s.StepOrder).FirstOrDefault(s => s.StepType == StepType.PlateCount))
                    : (testDef?.Steps.FirstOrDefault(s => s.StepType == StepType.SelectivePlating)
                        ?? testDef?.Steps.OrderByDescending(s => s.StepOrder).FirstOrDefault());
                var photoRequired = photoStep?.PhotoRequired ?? false;
                loc.PhotoRequiredAtReading = loc.PhotoRequiredAtReading || photoRequired;
                await _photoRequirement.BindAndEnsureLocationAsync(
                    order.Id, loc.Id, photoStep?.StepName, photoRequired, cancellationToken);
                if (isQuantitative)
                {
                    loc.CFUResult = cell.NumericValue;
                    loc.CalculatedResult = cell.NumericValue;
                    loc.ReportedResult = cell.ResultDisplay ?? $"{cell.NumericValue} CFU";

                    // Was previously hardcoded to the literal "Conform" -
                    // a status string nothing else in the app recognizes
                    // (everywhere else uses the WithinLimits/AlertLimit
                    // Exceeded/ActionLimitExceeded/OutOfSpecification
                    // ladder), and never actually compared the value
                    // against a limit at all. Mirrors
                    // TestWorkflowEngine.RecordWaterBatchReadingsAsync's
                    // Compare(...) + limit-snapshot pattern.
                    var limit = limits[loc.Id];
                    var (alertLimit, actionLimit, specLimit) = (limit.AlertLimit, limit.ActionLimit, limit.SpecText);
                    loc.AlertLimit = alertLimit;
                    loc.ActionLimit = actionLimit;
                    loc.SpecLimit = specLimit;
                    loc.Status = cell.NumericValue.HasValue
                        ? CompareAgainstLimits(cell.NumericValue.Value, alertLimit, actionLimit, specLimit)
                        : (ResultStatus?)null;
                }
                else
                {
                    var isDetected = cell.ResultCode == "DETECTED" || cell.ResultDisplay?.Contains("Detected (+)") == true;
                    loc.ReportedResult = isDetected ? "Detected (+)" : "Not Detected (-)";
                    loc.Status = isDetected ? ResultStatus.Detected : ResultStatus.Absent;
                    loc.CFUResult = null;

                    // Also record primary observation record for data integrity
                    UpsertPrimaryObservation(
                        primaryObservations,
                        loc.Id,
                        order.Id,
                        isDetected ? GrowthObservation.GrowthConforming : GrowthObservation.NoGrowth,
                        null,
                        userId);
                }

                loc.EnteredAt = _time.GetUtcNow().UtcDateTime;
                loc.EnteredByUserId = userId;
            }
        }

        // A matrix cell can set a covered location to no growth, which releases a start that was waiting for it.
        await CloseReadConfirmatoryStartsAsync(
            touched.Where(o => competency.Allowed.Contains(o.Id)).Select(o => o.Id).Distinct().ToList(), userId, cancellationToken);
        await _db.SaveChangesAsync(cancellationToken);
        return (await GetSessionAsync(sampleId))! with { Skipped = Skips(competency) };
    }

    // Same semantics as TestWorkflowEngine's Compare(...) - delegates to shared SpecLimitParser
    private static ResultStatus CompareAgainstLimits(decimal value, string? alert, string? action, string? spec) =>
        SpecLimitParser.CompareAgainstLimits(value, alert, action, spec);

    // One transaction, so the SOP revision capture (its row lock) and the step it belongs to commit together.
    public Task<PathogenTestingSessionDto> CompleteSessionAsync(
        int sampleId, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => CompleteSessionCoreAsync(sampleId, userId, cancellationToken));

    private async Task<PathogenTestingSessionDto> CompleteSessionCoreAsync(
        int sampleId, int userId, CancellationToken cancellationToken)
    {
        await TestOrderLocks.LockSampleOrdersAsync(_db, sampleId, cancellationToken);
        var session = await GetSessionAsync(sampleId)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSessionNotFound,
                $"Session for sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .FirstOrDefaultAsync(s => s.Id == sampleId, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var eligibleOrders = sample.TestOrders.Where(o => !o.IsSuperseded
            && o.Status is not (ApprovalStatus.Voided or ApprovalStatus.Cancelled or ApprovalStatus.Approved
                or ApprovalStatus.Rejected or ApprovalStatus.Reviewed or ApprovalStatus.RetestRequested)
            && o.CurrentStep != WorkflowStep.Reviewed).ToList();
        if (eligibleOrders.Count == 0)
            throw new WorkflowStepException("PrerequisitesIncomplete", "No test orders are eligible to complete this session.");

        var competency = await _competency.FilterAsync(userId, eligibleOrders, cancellationToken);
        competency.ThrowIfRefused();
        var eligibleCodes = eligibleOrders.Select(o => o.TestCode).ToHashSet();
        var eligibleIds = eligibleOrders.Select(o => o.Id).ToHashSet();

        // 1. Completeness Validation
        var missingResults = session.MissingResults.Where(m => eligibleCodes.Contains(m.TestCode)).ToList();
        if (missingResults.Count > 0)
        {
            var missingList = string.Join(", ", missingResults.Take(5).Select(m => $"{m.LocationName} ({m.TestCode})"));
            var extra = missingResults.Count > 5 ? $" and {missingResults.Count - 5} more" : "";
            throw new WorkflowStepException(
                "IncompleteResults",
                $"Cannot complete testing session: {missingResults.Count} required Location Ã— Test result(s) are missing ({missingList}{extra}).");
        }

        // 2. Validate that no test is still in an incomplete incubation or prerequisite state
        var incompleteTests = session.AssignedTests.Where(t => eligibleIds.Contains(t.TestOrderId) && !t.IsResultEntryAllowed).ToList();
        if (incompleteTests.Count > 0)
        {
            throw new WorkflowStepException(
                "PrerequisitesIncomplete",
                $"Cannot complete testing session: Assigned tests {string.Join(", ", incompleteTests.Select(t => t.TestCode))} have incomplete workflow prerequisites.");
        }

        using var recording = AuditReasonScope.Append(_db, competency.RecordingAuditReason);
        await CaptureSopRevisionAsync(eligibleOrders, userId, cancellationToken);

        // 3. Mark TestOrders as completed / ready for review
        foreach (var order in eligibleOrders)
        {
            order.CurrentStep = WorkflowStep.Ready;
            order.Status = ApprovalStatus.ResultEntered;

            _db.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = order.Id,
                FromStep = WorkflowStep.Running,
                ToStep = WorkflowStep.Ready,
                Note = "Testing session completed: all location results entered and verified.",
                PerformedByUserId = userId,
                Timestamp = _time.GetUtcNow().UtcDateTime
            });
        }

        sample.Status = SampleStatus.UnderReview;
        sample.ReviewedAt = null;

        foreach (var sectionId in eligibleOrders.Select(o => o.SectionId).Distinct().OrderBy(id => id))
        {
            await ReviewEventLog.LogAsync(
                _db, ReviewEntityTypes.Sample, sampleId, userId,
                ReviewWorkflowEventType.SubmittedForReview,
                "Testing session completed - submitted for review",
                sectionId: sectionId);
        }

        await _db.SaveChangesAsync(cancellationToken);
        return (await GetSessionAsync(sampleId))!;
    }

    private static List<CompetencySkipDto>? Skips(CompetencyBatch competency) =>
        competency.Refused.Count == 0 ? null : competency.Refused.ToList();

    public Task<PathogenTestingSessionDto> ResetSessionAsync(int sampleId, string? reason, int userId) =>
        UnitOfWork.RunAsync(_db, () => ResetSessionCoreAsync(sampleId, reason, userId));

    private async Task<PathogenTestingSessionDto> ResetSessionCoreAsync(int sampleId, string? reason, int userId)
    {
        // Same locks as a start (G45): a reset and a start of the sample's tests cannot interleave, so a start that
        // commits after the reset cannot leave an open incubation the reset did not see, and the reset cannot miss one.
        await TestOrderLocks.LockSampleOrdersAsync(_db, sampleId);
        var sample = await _db.Samples
            .Include(s => s.TestOrders)
            .Include(s => s.Locations)
            .FirstOrDefaultAsync(s => s.Id == sampleId)
            ?? throw new NotFoundException(
                MessageCodes.PathogenSampleNotFound,
                $"Sample #{sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        ClosedSampleGuard.EnsureOpen(sample.Status);

        var testOrderIds = sample.TestOrders.Select(t => t.Id).ToList();
        var locationIds = sample.Locations.Select(l => l.Id).ToList();
        // A reset invalidates recorded results, so it needs a real reason; no default text.
        var resetReason = reason?.Trim() ?? string.Empty;
        if (resetReason.Length < ResetReasonMinLength)
        {
            throw new FieldValidationException(
                ResetReasonRequiredMessage,
                new[] { new FieldError("reason", ResetReasonRequiredMessage) });
        }
        if (resetReason.Length > ResetReasonMaxLength)
        {
            throw new FieldValidationException(
                ResetReasonTooLongMessage,
                new[] { new FieldError("reason", ResetReasonTooLongMessage) });
        }

        // 1. Delete Location Pathogen Observations & Confirmatory Plate Observations
        var locObs = await _db.LocationPathogenObservations
            .Include(o => o.ConfirmatoryPlateObservations)
            .Where(o => (testOrderIds.Contains(o.TestOrderId)) ||
                        (locationIds.Contains(o.SampleLocationId)))
            .ToListAsync();

        foreach (var lo in locObs)
        {
            if (lo.ConfirmatoryPlateObservations.Count > 0)
            {
                _db.ConfirmatoryPlateObservations.RemoveRange(lo.ConfirmatoryPlateObservations);
            }
        }
        if (locObs.Count > 0) _db.LocationPathogenObservations.RemoveRange(locObs);

        // 2. Delete Confirmatory Media Selections & WorkflowStepResults
        var wsrList = await _db.WorkflowStepResults
            .Where(w => testOrderIds.Contains(w.TestOrderId))
            .ToListAsync();
        var wsrIds = wsrList.Select(w => w.Id).ToList();

        var confSelections = await _db.ConfirmatoryMediaSelections
            .Where(c => wsrIds.Contains(c.WorkflowStepResultId))
            .ToListAsync();
        if (confSelections.Count > 0) _db.ConfirmatoryMediaSelections.RemoveRange(confSelections);

        if (wsrList.Count > 0) _db.WorkflowStepResults.RemoveRange(wsrList);

        // 3. Delete PathogenObservations & CountTestReadings
        var pathObs = await _db.PathogenObservations
            .Where(p => testOrderIds.Contains(p.TestOrderId))
            .ToListAsync();
        if (pathObs.Count > 0) _db.PathogenObservations.RemoveRange(pathObs);

        var countReadings = await _db.CountTestReadings
            .Where(c => testOrderIds.Contains(c.TestOrderId))
            .ToListAsync();
        if (countReadings.Count > 0) _db.CountTestReadings.RemoveRange(countReadings);

        // 4. Invalidate Results (user decision 2026-11-15): the recorded results stay,
        // marked with who invalidated them, when and why. The query filter returns
        // only valid results, so one invalidated by an earlier reset keeps its first
        // invalidation.
        var results = await _db.Results
            .Where(r => testOrderIds.Contains(r.TestOrderId))
            .ToListAsync();
        var invalidatedAt = _time.GetUtcNow().UtcDateTime;
        foreach (var result in results)
        {
            result.InvalidatedAt = invalidatedAt;
            result.InvalidatedByUserId = userId;
            result.InvalidationReason = resetReason;
        }

        // 5. Delete Incubations
        var incubations = await _db.Incubations
            .Include(i => i.CoveredLocations)
            .Include(i => i.ConfirmatoryMedia)
            .Where(i => i.TestOrderId.HasValue && testOrderIds.Contains(i.TestOrderId.Value))
            .ToListAsync();
        // The saved confirmatory locations go with their incubation, as their own audited deletions.
        var coveredLocations = incubations.SelectMany(i => i.CoveredLocations).ToList();
        if (coveredLocations.Count > 0) _db.IncubationLocations.RemoveRange(coveredLocations);
        var savedMedia = incubations.SelectMany(i => i.ConfirmatoryMedia).ToList();
        if (savedMedia.Count > 0) _db.IncubationMedia.RemoveRange(savedMedia);
        if (incubations.Count > 0) _db.Incubations.RemoveRange(incubations);

        // 6. Reset Sample Locations
        foreach (var loc in sample.Locations)
        {
            loc.CFUResult = null;
        }

        // 7. Reset TestOrders
        foreach (var order in sample.TestOrders)
        {
            order.CurrentStep = WorkflowStep.Waiting;
            order.Status = ApprovalStatus.Pending;

            _db.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = order.Id,
                FromStep = WorkflowStep.Running,
                ToStep = WorkflowStep.Waiting,
                Note = $"Testing session and workflow steps reset. Reason: {resetReason}",
                PerformedByUserId = userId,
                Timestamp = _time.GetUtcNow().UtcDateTime
            });
        }

        // 8. Reset Sample Status
        // Rejected is absent deliberately: the guard at the top of this method
        // refuses that sample outright, so it can never reach this line.
        if (sample.Status == SampleStatus.InTesting || sample.Status == SampleStatus.UnderReview)
        {
            sample.Status = SampleStatus.Received;
        }

        // The reason lands on the audit rows of this save (result invalidation, deletions).
        _db.CurrentReason = resetReason;

        // 9. Audit Log
        _db.AuditLogs.Add(new AuditLog
        {
            EntityName = "Sample",
            EntityId = sample.Id.ToString(),
            Action = "ResetWorkflowSteps",
            UserId = userId,
            Timestamp = _time.GetUtcNow().UtcDateTime,
            SampleId = sample.Id,
            SampleReferenceNumber = sample.ReferenceNumber,
            NewValue = $"Workflow steps reset for Sample #{sampleId} ({sample.ReferenceNumber}). Reason: {resetReason}"
        });

        await _db.SaveChangesAsync();
        return (await GetSessionAsync(sampleId))!;
    }
}
