using MicroLIMS.Application.Services.Competency;
using System.Globalization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Live;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Application.Workflows;
using System.Text.Json;

namespace MicroLIMS.Application.Services;

// Sample review, per laboratory section: each section's tests move through
// UnderReview together once every one of them is done, and are reviewed by
// someone assigned to that section. Sample.Status is rolled up from the
// sections (SampleSectionRollup); a single-section sample behaves exactly as
// the old whole-sample review did.
public class SampleReviewService
{
    public const SignatureMeaning ReviewMeaning = SignatureMeaning.Reviewed;

    private readonly IMicroLimsDbContext _db;
    private readonly SegregationOfDutiesGuard _segregationOfDuties;
    private readonly ReviewGateService _reviewGate;
    private readonly IUserSectionScopeService _scope;
    private readonly IAuditEventService _audit;
    private readonly TimeProvider _time;
    private readonly INotificationPublisher _publisher;
    private readonly NotificationRecipients _recipients;
    private readonly OosInvestigationService _oos;
    private readonly RetainedSampleService _retainedSamples;
    private readonly IReviewExceptionService _exceptions;

    public SampleReviewService(IMicroLimsDbContext db, SegregationOfDutiesGuard segregationOfDuties, ReviewGateService reviewGate,
        IUserSectionScopeService scope, IAuditEventService audit, OosInvestigationService oos,
        TimeProvider? timeProvider = null,
        INotificationPublisher? publisher = null,
        NotificationRecipients? recipients = null,
        RetainedSampleService? retainedSamples = null,
        IReviewExceptionService? reviewExceptions = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _segregationOfDuties = segregationOfDuties;
        _reviewGate = reviewGate;
        _scope = scope;
        _audit = audit;
        _oos = oos;
        _publisher = publisher ?? new NotificationPublisher(db, _time);
        _recipients = recipients ?? new NotificationRecipients(db, segregationOfDuties);
        _retainedSamples = retainedSamples ?? new RetainedSampleService(db, scope, LabClock.Default, audit, _time);
        _exceptions = reviewExceptions ?? ReviewExceptionServiceCollectionExtensions.CreateDefault(
            db, scope, new LabClock(_time, LabClock.Default.LabTimeZone));
    }

    private Task<Sample?> LoadAsync(int sampleId, CancellationToken ct = default) =>
        _db.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs).FirstOrDefaultAsync(s => s.Id == sampleId, ct);

    // Only starting an incubation moves a sample off Received, so a sample
    // whose finished tests never incubate (Finished Product) is still
    // Received when its results complete - it is being tested all the same.
    private static bool IsBeingTested(Sample sample) =>
        sample.Status is SampleStatus.Received or SampleStatus.InTesting;

    // Sections still in testing whose current tests are all Ready.
    private static List<int> SectionsReadyForReview(Sample sample) =>
        SampleSectionRollup.SectionIds(sample)
            .Where(id => SampleSectionRollup.StatusOf(sample, id) == SectionSignoffStatus.InTesting)
            .Where(id =>
            {
                var orders = SampleSectionRollup.CurrentOrders(sample, id);
                return orders.Count > 0 && orders.All(t => t.CurrentStep == WorkflowStep.Ready);
            })
            .ToList();

    public async Task<bool> CanSubmitForReviewAsync(int sampleId)
    {
        var sample = await LoadAsync(sampleId)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        if (!IsBeingTested(sample)) return false;

        return SectionsReadyForReview(sample).Count > 0;
    }

    // Called at the end of TestWorkflowEngine.RecordResultAsync whenever a
    // result completes a TestOrder's workflow - moves each section to
    // UnderReview the moment every one of its tests is Ready. Queues its
    // changes on the shared DbContext without saving so the caller can
    // commit them in the same transaction as the result that triggered it.
    public async Task AutoSubmitForReviewIfReadyAsync(int sampleId, int triggeredByUserId)
    {
        var sample = await LoadAsync(sampleId)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        if (!IsBeingTested(sample)) return;

        var now = _time.GetUtcNow().UtcDateTime;
        foreach (var sectionId in SectionsReadyForReview(sample))
        {
            var signoff = SampleSectionRollup.GetOrAdd(sample, sectionId);
            signoff.Status = SectionSignoffStatus.UnderReview;
            signoff.SubmittedForReviewAt = now;

            await _reviewGate.LogEventAsync(
                ReviewEntityTypes.Sample, sampleId, triggeredByUserId,
                ReviewWorkflowEventType.SubmittedForReview,
                "All tests completed - automatically submitted for review", sectionId: sectionId);

            var orderIds = SampleSectionRollup.CurrentOrders(sample, sectionId).Select(o => o.Id).ToList();
            var reviewers = await _recipients.ReviewersAsync(sectionId, orderIds);
            if (reviewers.Count > 0)
            {
                await _publisher.PublishAsync(new NotificationRequest(
                    Type: "ReviewWaiting",
                    UserIds: reviewers,
                    Message: $"Sample {sample.ReferenceNumber} is awaiting review.",
                    TargetType: "sample-review",
                    TargetId: sampleId,
                    SectionId: sectionId,
                    DedupeKey: $"ReviewWaiting:sample:{sampleId}:section:{sectionId}",
                    SampleId: sampleId));

                foreach (var reviewerId in reviewers)
                    _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{reviewerId}");
            }

            _db.QueueSignal(LiveSignalKinds.Counters, $"section:{sectionId}");
            _db.QueueSignal(LiveSignalKinds.Record, $"sample:{sampleId}");
        }

        SampleSectionRollup.Apply(sample);
    }

    public Task<(int InvestigationId, bool Opened, bool PhaseTwoStarted, int? ExcursionId, bool ExcursionOpened)?> CompleteReviewAsync(int sampleId, int reviewerUserId, string password, string? comment, string? ipAddress, int? sectionId = null, decimal? retentionQuantity = null, string? retentionUnit = null, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => CompleteReviewCoreAsync(sampleId, reviewerUserId, password, comment, ipAddress, sectionId, retentionQuantity, retentionUnit, ct), ct);

    private async Task<(int InvestigationId, bool Opened, bool PhaseTwoStarted, int? ExcursionId, bool ExcursionOpened)?> CompleteReviewCoreAsync(int sampleId, int reviewerUserId, string password, string? comment, string? ipAddress, int? sectionId, decimal? retentionQuantity, string? retentionUnit, CancellationToken ct = default)
    {
        var sample = await LoadAsync(sampleId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });

        var (check, section) = await CheckCompleteReviewAsync(sample, reviewerUserId, sectionId, ct);
        check.ThrowIfRefused();
        var currentOrders = SampleSectionRollup.CurrentOrders(sample, section);

        // Checked before anything is signed or written.
        var retentionUnitCanonical = await ValidateRetentionAsync(sample, section, reviewerUserId, retentionQuantity, retentionUnit, comment, ct);

        if (retentionUnitCanonical is not null && (sample.RetentionQuantity.HasValue ||
            await _db.RetainedSamples.AsNoTracking().AnyAsync(r => r.SampleId == sample.Id, ct)))
        {
            var expected = _db.ExpectedVersion
                ?? throw new BusinessRuleException(MessageCodes.RetentionVersionRequired, "An If-Match record version is required.");
            RetentionHelpers.EnsureVersionMatches(sample, expected);
        }

        // The exceptions the reviewer must have seen, computed once: this list is what is checked here and what is
        // recorded with the signature. Nothing has been written yet, so a refusal leaves no signature or state change.
        var exceptions = await _exceptions.ComputeAsync(sampleId, section, ct);
        var activeTicks = (await _db.ReviewExceptionTicks.AsNoTracking()
            .Where(t => t.SampleId == sampleId && t.SectionId == section && t.ReviewerUserId == reviewerUserId && t.UntickedAtUtc == null)
            .ToListAsync(ct)).ToDictionary(t => t.Key, StringComparer.Ordinal);
        var unseenKeys = exceptions.Select(e => e.Key).Where(k => !activeTicks.ContainsKey(k)).ToList();
        if (unseenKeys.Count > 0)
            throw new BusinessRuleException(MessageCodes.ReviewExceptionsNotSeen,
                $"Exceptions not yet seen: {unseenKeys.Count}.",
                new Dictionary<string, string>
                {
                    ["count"] = unseenKeys.Count.ToString(CultureInfo.InvariantCulture),
                    ["keys"] = string.Join(",", unseenKeys)
                });

        _db.CurrentUserId = reviewerUserId;

        // Signs first - if password verification fails, nothing below is
        // written (the signature, the event, and the state change below
        // commit together in the single SaveChangesAsync at the end).
        var signature = await _reviewGate.SignAndLogAsync(
            ReviewEntityTypes.Sample, sampleId, reviewerUserId, password,
            ReviewMeaning, ReviewWorkflowEventType.ReviewCompleted, comment, ipAddress, sectionId: section);

        // A failing review takes the OOS number lock before any sample write, as manual opening does.
        var (investigation, opened, phaseTwoStarted, excursion, excursionOpened) = await _oos.ApplyReviewedSectionAsync(sample, section, currentOrders, reviewerUserId, ct);

        var now = _time.GetUtcNow().UtcDateTime;
        var signoff = SampleSectionRollup.GetOrAdd(sample, section);
        signoff.Status = SectionSignoffStatus.UnderApproval;
        signoff.ReviewedByUserId = reviewerUserId;
        signoff.ReviewedAt = now;
        signoff.ReviewSignature = signature;

        // Kept for everything that still reads the sample-level fields: the
        // most recent review of any section.
        sample.ReviewedByUserId = reviewerUserId;
        sample.ReviewedAt = now;

        foreach (var order in currentOrders)
        {
            var fromStep = order.CurrentStep;
            order.Status = ApprovalStatus.Reviewed;
            order.CurrentStep = WorkflowStep.Reviewed;

            _db.WorkflowHistories.Add(new WorkflowHistory
            {
                TestOrderId = order.Id,
                FromStep = fromStep,
                ToStep = WorkflowStep.Reviewed,
                Note = $"Sample review completed by {signature.UserFullNameSnapshot}",
                PerformedByUserId = reviewerUserId
            });
        }

        await CompetencyOverrideLifecycle.EndAsync(_db, currentOrders, now, CompetencyOverrideEndReason.Reviewed, ct);

        if (retentionUnitCanonical is not null && retentionQuantity is decimal recordedQty)
        {
            var reason = string.IsNullOrWhiteSpace(comment) ? "Retention quantity recorded at review." : comment.Trim();
            var previous = sample.RetentionQuantity is decimal oldQuantity
                ? string.Create(CultureInfo.InvariantCulture, $"{oldQuantity:0.######} {sample.RetentionQuantityUnit}")
                : null;
            var current = string.Create(CultureInfo.InvariantCulture, $"{recordedQty:0.######} {retentionUnitCanonical}");
            await _audit.StageUserEventAsync("RetentionQuantityRecorded", AuditActionCategory.Review, ReviewEntityTypes.Sample,
                sample.Id.ToString(CultureInfo.InvariantCulture), reason,
                [new AuditFieldChange("RetentionQuantity", previous, current)], sample.Id, ct);
            sample.RetentionQuantity = recordedQty;
            sample.RetentionQuantityUnit = retentionUnitCanonical;
            _db.SetNextAuditReason(sample, reason);
            await _retainedSamples.RegisterFromReviewAsync(sample, recordedQty, retentionUnitCanonical, section, reviewerUserId, comment, ct);
        }

        SampleSectionRollup.Apply(sample);

        await _publisher.ResolveAsync($"ReviewWaiting:sample:{sampleId}:section:{section}");

        var orderIds = currentOrders.Select(o => o.Id).ToList();
        var approvers = (await _recipients.ApproversAsync(section, orderIds, ct))
            .Where(id => id != reviewerUserId)
            .ToList();
        if (approvers.Count > 0)
        {
            await _publisher.PublishAsync(new NotificationRequest(
                Type: "ApprovalWaiting",
                UserIds: approvers,
                Message: $"Sample {sample.ReferenceNumber} has been reviewed and is awaiting approval.",
                TargetType: "sample-approval",
                TargetId: sampleId,
                SectionId: section,
                DedupeKey: $"ApprovalWaiting:sample:{sampleId}:section:{section}",
                SampleId: sampleId));

            foreach (var approverId in approvers)
                _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{approverId}");
        }

        _db.QueueSignal(LiveSignalKinds.Counters, $"section:{section}");
        _db.QueueSignal(LiveSignalKinds.Record, $"sample:{sampleId}");
        _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{reviewerUserId}");

        StageReviewExceptionRecord(signature, sampleId, section, reviewerUserId, exceptions, activeTicks, now);

        await _db.SaveChangesAsync(ct);
        if (opened && investigation is not null)
            await _oos.QueueOpenedWebhookAsync(investigation, ct);
        return investigation is null && excursion is null
            ? null
            : (investigation?.Id ?? 0, opened, phaseTwoStarted, excursion?.Id, excursionOpened);
    }

    // Stages the signed exception list: the header (bound to the review signature) and one record per exception,
    // copying the reviewer's active tick. The list is the one checked before signing, not a new computation, so
    // the review's own writes cannot change it. Saved by the caller in the one save.
    private void StageReviewExceptionRecord(
        ElectronicSignature signature, int sampleId, int section, int reviewerUserId,
        IReadOnlyList<ReviewException> exceptions, IReadOnlyDictionary<string, ReviewExceptionTick> tickByKey, DateTime recordedAtUtc)
    {
        var keys = exceptions.Select(e => e.Key).ToList();

        var list = new ReviewExceptionList
        {
            ReviewSignature = signature,
            SampleId = sampleId,
            SectionId = section,
            ReviewerUserId = reviewerUserId,
            ExceptionCount = exceptions.Count,
            ListSha256 = ReviewExceptionKey.ForList(keys),
            RecordedAtUtc = recordedAtUtc
        };
        foreach (var e in exceptions)
        {
            var tick = tickByKey[e.Key];
            list.Records.Add(new ReviewExceptionRecord
            {
                Key = e.Key,
                Group = e.Group.ToString(),
                Kind = e.Kind.ToString(),
                TestOrderId = e.TestOrderId,
                TestCode = e.TestCode,
                Summary = e.Summary,
                DetailsJson = JsonSerializer.Serialize(e.Details),
                EvidenceRef = e.EvidenceRef,
                Comment = tick.Comment,
                TickedAtUtc = tick.TickedAtUtc,
                ReviewExceptionTickId = tick.Id
            });
        }
        _db.ReviewExceptionLists.Add(list);
    }

    // The pre-signing checks of a review, in the order the action applies them: the section (state and membership),
    // the reviewer did none of its tests, every test is Ready. The retention quantity is the reviewer's input and
    // is validated by the action.
    // Section is meaningful only when the check is allowed. The sample carries its TestOrders and SectionSignoffs
    // and is not changed.
    internal async Task<(ActionCheck Check, int Section)> CheckCompleteReviewAsync(
        Sample sample, int reviewerUserId, int? sectionId, CancellationToken ct = default)
    {
        var userScope = await _scope.GetMemberSectionIdsAsync(reviewerUserId, ct);
        var (sectionCheck, section) = SampleSectionRollup.CheckSection(
            sample, sectionId, SectionSignoffStatus.UnderReview, userScope,
            "Sample must be under review before it can be reviewed.");
        if (!sectionCheck.Allowed) return (sectionCheck, section);

        if (await _segregationOfDuties.DidUserOverrideCompetencyAsync(reviewerUserId, sample.Id, ct))
            return (ActionCheck.No(MessageCodes.SampleCannotReviewOverrode, SignoffRefusalSentences.CannotReviewOverrode), section);

        var currentOrders = SampleSectionRollup.CurrentOrders(sample, section);
        var performed = await _segregationOfDuties.GetTestOrderIdsPerformedByAsync(reviewerUserId, currentOrders.Select(o => o.Id).ToList(), ct);
        if (performed.Count > 0)
            return (ActionCheck.No(MessageCodes.SampleCannotReviewTested, SignoffRefusalSentences.CannotReviewTested), section);

        if (currentOrders.Any(t => t.CurrentStep != WorkflowStep.Ready))
            return (ActionCheck.No("Cannot complete review: one or more tests are not in Ready step."), section);

        return (ActionCheck.Ok, section);
    }

    internal async Task<ActionCheck> DescribeRetentionAsync(Sample sample, int sectionId, int userId, CancellationToken ct)
    {
        var (applicable, retained, recordedAtReceipt) = await GetRetentionContextAsync(sample, sectionId, ct);
        if (!applicable)
            return new ActionCheck(true, "Retention quantity is not applicable to this review.", Code: MessageCodes.SampleRetentionNotApplicable);
        if (retained is { } entry && (!await CanAdjustRetentionAsync(sectionId, entry.SectionId, userId, ct) ||
            entry.HasWithdrawal || RetentionHelpers.IsDisposalLocked(entry.Status)))
            return new ActionCheck(true, "Retained sample already in use.", Code: MessageCodes.SampleRetentionAlreadyInUse);
        if (recordedAtReceipt)
            return new ActionCheck(true, "Retention quantity was already entered at receipt.", Code: MessageCodes.SampleRetentionRecordedAtReceipt);
        if (sample.RetentionQuantity.HasValue && !string.IsNullOrWhiteSpace(sample.RetentionQuantityUnit))
            return ActionCheck.Ok;
        return ActionCheck.No(MessageCodes.SampleRetentionQuantityRequired, "Enter the retention quantity kept for this sample.");
    }

    private sealed record Registration(int SectionId, int? RegisteredSection, bool AtReceipt,
        RetainedSampleStatus Status, bool HasWithdrawal, decimal Quantity, string Unit);

    private async Task<(bool Applicable, Registration? Retained, bool AtReceipt)> GetRetentionContextAsync(
        Sample sample, int sectionId, CancellationToken ct)
    {
        if (RetentionHelpers.IsExemptSample(sample))
            return (false, null, false);

        var retained = await _db.RetainedSamples.AsNoTracking().Where(r => r.SampleId == sample.Id)
            .Select(r => new Registration(r.SectionId,
                r.Events.Where(e => e.Kind == RetainedSampleEventKind.Registered).Select(e => e.ToSectionId).FirstOrDefault(),
                r.RegisteredAtReceipt,
                r.Status, r.Events.Any(e => e.Kind == RetainedSampleEventKind.Withdrawn), r.InitialQuantity, r.Unit))
            .SingleOrDefaultAsync(ct);
        var fp = await RetentionHelpers.FindPhyschemSectionAsync(_db, ct);
        if (fp is int fpId && SampleSectionRollup.CurrentOrders(sample, fpId).Count > 0)
            return (sectionId == fpId, retained, retained?.AtReceipt == true);

        var applicable = sample.RetentionQuantity.HasValue && retained?.RegisteredSection is int registeredSection
            ? sectionId == registeredSection
            : !sample.SectionSignoffs.Any(s => s.SectionId != sectionId && s.ReviewedAt is not null);
        return (applicable, retained, retained?.AtReceipt == true);
    }

    private async Task<(ActionCheck Check, string? CanonicalUnit)> CheckRetentionAsync(
        Sample sample,
        int sectionId,
        int userId,
        decimal? quantity,
        string? unit,
        string? comment = null,
        CancellationToken ct = default)
    {
        var hasInput = quantity is not null || !string.IsNullOrWhiteSpace(unit);
        var (applicable, retained, _) = await GetRetentionContextAsync(sample, sectionId, ct);
        if (!applicable)
            return hasInput
                ? (ActionCheck.No(MessageCodes.SampleRetentionNotApplicable,
                    "Retention quantity is not applicable to this review."), null)
                : (ActionCheck.Ok, null);

        if (!hasInput)
            return sample.RetentionQuantity.HasValue && !string.IsNullOrWhiteSpace(sample.RetentionQuantityUnit)
                ? (ActionCheck.Ok, null)
                : (ActionCheck.No(MessageCodes.SampleRetentionQuantityRequired,
                    "Enter the retention quantity kept for this sample."), null);

        string canonicalUnit;
        try
        {
            canonicalUnit = RetentionHelpers.ValidateAndNormalizeQuantity(quantity, unit, out _);
        }
        catch (BusinessRuleException ex)
        {
            return (ActionCheck.No(ex.Code ?? MessageCodes.SampleRetentionUnitInvalid, ex.Message), null);
        }

        if (sample.RetentionQuantity == quantity && sample.RetentionQuantityUnit == canonicalUnit)
            return (ActionCheck.Ok, null);

        if (retained is not null && (retained.Quantity != quantity || retained.Unit != canonicalUnit))
        {
            if (!await CanAdjustRetentionAsync(sectionId, retained.SectionId, userId, ct))
                return (ActionCheck.Denied(MessageCodes.RetentionAccessDenied,
                    "This record belongs to a laboratory section you are not assigned to."), null);
            if (RetentionHelpers.IsDisposalLocked(retained.Status))
                return (ActionCheck.No(MessageCodes.RetentionCannotMoveDisposed, RetentionHelpers.DisposalLockedReason), null);
            if (retained.HasWithdrawal)
                return (ActionCheck.No(MessageCodes.SampleRetentionAlreadyInUse, "Retained sample already in use."), null);
        }

        if ((sample.RetentionQuantity.HasValue || retained is not null) && string.IsNullOrWhiteSpace(comment))
            return (ActionCheck.No(MessageCodes.SampleRetentionChangeReasonRequired,
                "A reason is required to change an already-entered retention quantity."), null);

        return (ActionCheck.Ok, canonicalUnit);
    }

    private async Task<bool> CanAdjustRetentionAsync(int reviewingSection, int owningSection, int userId, CancellationToken ct) =>
        reviewingSection == owningSection || (await _scope.GetMemberSectionIdsAsync(userId, ct)).Contains(owningSection);

    // Retention is captured once for routine Finished Product, Raw Material and Packaging Material
    // samples: optionally at receipt, else at physicochemical review (or first section review when
    // no physicochemical test order exists). Returns the canonical unit when a new/changed value
    // should be written, or null when exempt / not this section / already captured at receipt.
    private async Task<string?> ValidateRetentionAsync(Sample sample, int sectionId, int userId, decimal? quantity, string? unit, string? comment, CancellationToken ct = default)
    {
        var (check, canonicalUnit) = await CheckRetentionAsync(sample, sectionId, userId, quantity, unit, comment, ct);
        check.ThrowIfRefused();
        return canonicalUnit;
    }

    public Task<TestReturnEventResponse> ReturnToAnalystAsync(
        int testOrderId, int reviewerId, string? reason, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () => TestReturnEventResponse.From(await ReturnToAnalystCoreAsync(testOrderId, reviewerId, reason, ct)));

    private async Task<TestReturnEvent> ReturnToAnalystCoreAsync(
        int testOrderId, int reviewerId, string? reason, CancellationToken ct = default)
    {
        var order = await _db.TestOrders.FirstOrDefaultAsync(t => t.Id == testOrderId, ct)
            ?? throw new NotFoundException(
                MessageCodes.TestOrderNotFound,
                $"Test order {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });

        var sample = await _db.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == order.SampleId, ct);

        // The moisture order's row is locked before its dependent assays are scanned (forAction), so an
        // assay being recorded against this result either commits before the scan (and is returned) or waits
        // and then finds the result returned.
        var returnable = await CheckReturnToAnalystAsync(order, sample, reviewerId, forAction: true, ct);
        returnable.Check.ThrowIfRefused();
        var sectionStatus = returnable.SectionStatus;
        var dependents = returnable.Dependents;
        // Never null once the check is allowed; this keeps the compiler's null analysis honest.
        var definition = returnable.Definition
            ?? throw new BusinessRuleException(
                MessageCodes.SampleTestDefinitionNotFound,
                $"Test definition \"{order.TestCode}\" not found.",
                new Dictionary<string, string> { ["testCode"] = order.TestCode });

        var returnEvent = await ReturnOrderAsync(order, definition, sample, sectionStatus, reviewerId, reason);

        var phrase = definition.MoistureRole == MoistureRole.LossOnDrying ? "loss on drying" : "water content";
        foreach (var dependent in dependents)
        {
            var dependentDefinition = await _db.TestDefinitions.FirstAsync(d => d.Code == dependent.TestCode, ct);
            await ReturnOrderAsync(dependent, dependentDefinition, sample, null, reviewerId, $"Recalculate: the {phrase} result was returned.");
        }

        await _db.SaveChangesAsync(ct);

        return returnEvent;
    }

    private sealed record ReturnCheck(ActionCheck Check, SectionSignoffStatus SectionStatus, TestDefinition? Definition, List<TestOrder> Dependents);

    // The pre-conditions of returning a test to its analyst, in the order the action applies them: the test's
    // section is not reviewed yet, a result is entered, the acting user did not perform the test (SoD),
    // the workflow can be returned, and no assay that read this moisture result is already reviewed.
    // The reason is the reviewer's input and stays with the action.
    public async Task<ActionCheck> CheckReturnToAnalystAsync(int testOrderId, int actingUserId, CancellationToken ct = default)
    {
        var order = await _db.TestOrders.AsNoTracking().FirstOrDefaultAsync(t => t.Id == testOrderId, ct)
            ?? throw new NotFoundException(
                MessageCodes.TestOrderNotFound,
                $"Test order {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });
        var sample = await _db.Samples.AsNoTracking().Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == order.SampleId, ct);
        return (await CheckReturnToAnalystAsync(order, sample, actingUserId, forAction: false, ct)).Check;
    }

    // forAction: the action's own call - entities are tracked and the moisture order's row is locked. The
    // availability call reads without tracking and takes no lock.
    private async Task<ReturnCheck> CheckReturnToAnalystAsync(
        TestOrder order, Sample? sample, int actingUserId, bool forAction, CancellationToken ct = default)
    {
        var dependents = new List<TestOrder>();
        ReturnCheck Refused(string reason, SectionSignoffStatus status, TestDefinition? definition = null) =>
            new(ActionCheck.No(reason), status, definition, dependents);
        ReturnCheck RefusedCoded(string code, string reason, SectionSignoffStatus status, TestDefinition? definition = null) =>
            new(ActionCheck.No(code, reason), status, definition, dependents);

        // Review is per section: this test's own section must not have been
        // reviewed yet. A sample that is past review as a whole (every
        // section is, then) or closed is refused outright.
        var sectionStatus = sample is null ? SectionSignoffStatus.InTesting : SampleSectionRollup.StatusOf(sample, order.SectionId);
        if (sample != null && (sample.Status is SampleStatus.UnderApproval
            or SampleStatus.Approved
            or SampleStatus.Rejected
            or SampleStatus.RetestRequested
            or SampleStatus.Cancelled
            or SampleStatus.Voided
            || sectionStatus is not (SectionSignoffStatus.InTesting or SectionSignoffStatus.UnderReview)))
        {
            return Refused("Cannot return a test to the analyst after the sample has been reviewed. Use Reject or Retest at approval instead.", sectionStatus);
        }

        if (order.Status != ApprovalStatus.ResultEntered)
            return Refused($"Cannot return a test order in {order.Status} status. Only test orders in ResultEntered status can be returned to the analyst.", sectionStatus);

        if (await _segregationOfDuties.DidUserPerformTestAsync(order.Id, actingUserId, ct))
            return RefusedCoded(MessageCodes.SampleCannotReviewTested, SignoffRefusalSentences.CannotReviewTested, sectionStatus);

        var definitions = forAction ? _db.TestDefinitions : _db.TestDefinitions.AsNoTracking();
        var definition = await definitions.FirstOrDefaultAsync(d => d.Code == order.TestCode, ct);
        if (definition is null)
            return Refused($"Test definition \"{order.TestCode}\" not found.", sectionStatus);

        if (definition.WorkflowType != WorkflowType.CountTest && !AnalysisWorkflows.UsesTestAnalysis(definition.WorkflowType))
            return Refused($"Return to Analyst is only supported for Count Test and result-entry (analysis) workflows. \"{order.TestCode}\" is a {definition.WorkflowType} workflow.", sectionStatus, definition);

        // A moisture (LOD / water) result is read by the dried / anhydrous assays of the same sample:
        // returning it returns every assay that used it, in the same unit of work. Found first - the
        // state transition that follows saves, and the moisture results are inactive from then on.
        if (definition.MoistureRole != MoistureRole.None)
        {
            if (forAction)
                await SampleMoistureResolver.LockMoistureOrderAsync(_db, order.Id);
            dependents = await FindDependentAssaysAsync(order, tracked: forAction, ct);
            foreach (var dependent in dependents)
            {
                var dependentSection = sample is null ? SectionSignoffStatus.InTesting : SampleSectionRollup.StatusOf(sample, dependent.SectionId);
                if (dependent.Status != ApprovalStatus.ResultEntered
                    || dependentSection is not (SectionSignoffStatus.InTesting or SectionSignoffStatus.UnderReview))
                    return Refused($"Cannot return {order.TestCode}: assay {dependent.TestCode} has already been reviewed.", sectionStatus, definition);
            }
        }

        return new ReturnCheck(ActionCheck.Ok, sectionStatus, definition, dependents);
    }

    // Live (not cancelled, voided or superseded) titration, HPLC and UV orders of the same sample, in any status, whose
    // active analysis took its moisture value from one of this order's active results. The caller refuses
    // the return when one is already past ResultEntered. Must run before those results are superseded.
    private async Task<List<TestOrder>> FindDependentAssaysAsync(TestOrder moistureOrder, bool tracked = true, CancellationToken ct = default)
    {
        var resultIds = await _db.ParameterResults.Where(r => r.TestOrderId == moistureOrder.Id && r.IsActive).Select(r => r.Id).ToListAsync(ct);
        var analyses = tracked ? _db.TestAnalyses : _db.TestAnalyses.AsNoTracking();
        var candidates = await analyses
            .Where(a => a.IsActive && (a.AnalysisType == WorkflowType.Titration || a.AnalysisType == WorkflowType.HplcMethodAssay
                || a.AnalysisType == WorkflowType.UvSpectrophotometry) && a.TestOrderId != moistureOrder.Id
                && a.TestOrder!.SampleId == moistureOrder.SampleId && !a.TestOrder.IsSuperseded
                && a.TestOrder.CancelledAtStep == null && a.TestOrder.Status != ApprovalStatus.Cancelled && a.TestOrder.Status != ApprovalStatus.Voided)
            .Select(a => new { a.TestOrder, a.ConditionsJson })
            .ToListAsync(ct);
        return candidates
            .Where(c => UsesMoistureResult(c.ConditionsJson, resultIds))
            .Select(c => c.TestOrder!)
            .Distinct()
            .ToList();
    }

    private static bool UsesMoistureResult(string? conditionsJson, List<int> resultIds)
    {
        if (string.IsNullOrWhiteSpace(conditionsJson)) return false;
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(conditionsJson);
            return doc.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object
                && doc.RootElement.TryGetProperty("moisture", out var m) && m.ValueKind == System.Text.Json.JsonValueKind.Object
                && m.TryGetProperty("parameterResultId", out var id) && id.TryGetInt32(out var value) && resultIds.Contains(value);
        }
        catch (System.Text.Json.JsonException) { return false; }
    }

    // Steps 1-5 of a return for one order (queued on the context; the caller saves).
    private async Task<TestReturnEvent> ReturnOrderAsync(
        TestOrder order, TestDefinition definition, Sample? sample, SectionSignoffStatus? knownSectionStatus, int reviewerId, string? reason)
    {
        var testOrderId = order.Id;
        FirstResultLimits.Forget(order);
        var sectionStatus = knownSectionStatus ?? (sample is null ? SectionSignoffStatus.InTesting : SampleSectionRollup.StatusOf(sample, order.SectionId));
        if (definition.WorkflowType == WorkflowType.CountTest)
        {
            // 1. Soft-supersede all active CountTestReading rows for this test order
            var activeReadings = await _db.CountTestReadings
                .Where(r => r.TestOrderId == testOrderId && r.IsActive)
                .ToListAsync();
            foreach (var r in activeReadings)
            {
                r.IsActive = false;
            }

            // 2. Reopen the closed Incubation row for this count test step
            var latestIncubation = await _db.Incubations
                .Where(i => i.TestOrderId == testOrderId)
                .OrderByDescending(i => i.Id)
                .FirstOrDefaultAsync();

            if (latestIncubation != null)
            {
                latestIncubation.CompletedAt = null;
                latestIncubation.CompletedByUserId = null;
                latestIncubation.Outcome = null;
            }
        }
        else if (AnalysisWorkflows.UsesTestAnalysis(definition.WorkflowType))
        {
            // 1. Soft-supersede all active TestAnalysis rows for this test order
            var activeAnalyses = await _db.TestAnalyses
                .Where(e => e.TestOrderId == testOrderId && e.IsActive)
                .ToListAsync();
            foreach (var e in activeAnalyses)
            {
                e.IsActive = false;
            }

            // 2. Soft-supersede all active ParameterResult rows for this test order
            var activeResults = await _db.ParameterResults
                .Where(r => r.TestOrderId == testOrderId && r.IsActive)
                .ToListAsync();
            foreach (var r in activeResults)
            {
                r.IsActive = false;
            }
        }

        // 3. If this test's section was auto-submitted for review, send the
        // section back to testing and roll the sample status up again
        if (sample != null && sectionStatus == SectionSignoffStatus.UnderReview)
        {
            SampleSectionRollup.GetOrAdd(sample, order.SectionId).Status = SectionSignoffStatus.InTesting;
            SampleSectionRollup.Apply(sample);
            await _publisher.ResolveAsync($"ReviewWaiting:sample:{sample.Id}:section:{order.SectionId}");
        }

        // 4. Revert TestOrder state back to Incubating/Running (keeps AssignedAnalystId unchanged)
        var transitionNote = string.IsNullOrWhiteSpace(reason)
            ? "Returned to analyst by reviewer"
            : $"Returned to analyst: {reason.Trim()}";

        var targetStep = AnalysisWorkflows.UsesTestAnalysis(definition.WorkflowType)
            ? WorkflowStep.Running
            : WorkflowStep.Incubating;

        await WorkflowStateMachine.TransitionAsync(_db, order, targetStep, reviewerId, transitionNote);

        // 5. Create distinct queryable audit record for Return to Analyst event
        var returnEvent = new TestReturnEvent
        {
            TestOrderId = testOrderId,
            ReviewerUserId = reviewerId,
            AssignedAnalystId = order.AssignedAnalystId,
            Reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim(),
            ReturnedAt = _time.GetUtcNow().UtcDateTime
        };

        _db.TestReturnEvents.Add(returnEvent);

        if (order.AssignedAnalystId is int assignedAnalystId)
        {
            var sampleRef = sample?.ReferenceNumber ?? $"#{order.SampleId}";
            var returnMessage = string.IsNullOrWhiteSpace(reason)
                ? $"Test {order.TestCode} for sample {sampleRef} was returned for revision."
                : $"Test {order.TestCode} for sample {sampleRef} was returned for revision: {reason.Trim()}";

            await _publisher.PublishAsync(new NotificationRequest(
                Type: "TestReturned",
                UserIds: new[] { assignedAnalystId },
                Message: returnMessage,
                TargetType: "test-step",
                TargetId: testOrderId,
                SectionId: order.SectionId,
                DedupeKey: $"TestReturned:test:{testOrderId}",
                SampleId: order.SampleId,
                TestOrderId: testOrderId));

            _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{assignedAnalystId}");
        }

        _db.QueueSignal(LiveSignalKinds.Counters, $"section:{order.SectionId}");
        _db.QueueSignal(LiveSignalKinds.Record, $"testOrder:{order.Id}");
        _db.QueueSignal(LiveSignalKinds.Record, $"sample:{order.SampleId}");
        _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{reviewerId}");

        return returnEvent;
    }
}
