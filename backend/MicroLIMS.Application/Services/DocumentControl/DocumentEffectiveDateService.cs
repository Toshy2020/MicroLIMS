using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.PublicApi;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentEffectiveDateService : IDocumentEffectiveDateService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILogger<DocumentEffectiveDateService> _logger;
    private readonly ITrainingAssignmentService? _trainingAssignmentService;

    public const string SystemProcessName = "DocumentEffectiveDateWorker";
    private readonly TimeProvider _time;
    private readonly WebhookEventWriter? _webhooks;

    public DocumentEffectiveDateService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        ILogger<DocumentEffectiveDateService> logger,
        ITrainingAssignmentService? trainingAssignmentService = null,
        TimeProvider? timeProvider = null,
        WebhookEventWriter? webhooks = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _webhooks = webhooks;
        _audit = audit;
        _logger = logger;
        _trainingAssignmentService = trainingAssignmentService;
    }

    public async Task<EffectiveDateProcessingResultDto> ProcessMaturedRevisionsAsync(
        DateTime? utcNowOverride = null,
        CancellationToken cancellationToken = default)
    {
        var nowUtc = utcNowOverride ?? _time.GetUtcNow().UtcDateTime;

        _logger.LogInformation(
            "[{Worker}] Commencing evaluation of matured FutureEffective revisions at UTC timestamp: {Timestamp:yyyy-MM-dd HH:mm:ss 'UTC'}",
            SystemProcessName, nowUtc);

        // 1. Efficient Database Query: strictly select FutureEffective revisions with EffectiveDate <= nowUtc (DC-URS-177, DC-URS-182)
        // Only Active documents are picked up: a voided one is left alone, with no error entry on any run.
        var eligibleRevisions = await _db.DocumentRevisions
            .AsNoTracking()
            .Where(r => r.RevisionStatus == DocumentRevisionStatus.FutureEffective
                     && r.EffectiveDate != null
                     && r.EffectiveDate <= nowUtc
                     && r.DocumentMaster.RecordStatus == DocumentRecordStatus.Active)
            .OrderBy(r => r.EffectiveDate)
            .ThenBy(r => r.Id)
            .Select(r => new MaturedRevision(r.Id, r.DocumentMasterId, r.DocumentMaster.CompanyDocumentCode, r.EffectiveDate, r.RevisionSequence))
            .ToListAsync(cancellationToken);

        int eligibleCount = eligibleRevisions.Count;
        var activatedTransitions = new List<EffectiveDateTransitionDetail>();
        var failures = new List<EffectiveDateFailureDetail>();

        if (eligibleCount == 0)
        {
            _logger.LogDebug("[{Worker}] No eligible FutureEffective revisions found at {Timestamp}", SystemProcessName, nowUtc);
            return new EffectiveDateProcessingResultDto(
                nowUtc,
                EligibleRevisionsCount: 0,
                SuccessfullyActivatedCount: 0,
                FailedRevisionsCount: 0,
                activatedTransitions,
                failures);
        }

        _logger.LogInformation(
            "[{Worker}] Found {Count} eligible FutureEffective revision(s) for automatic activation.",
            SystemProcessName, eligibleCount);

        // Group by DocumentMasterId to process each master in its own isolated atomic transaction (DC-URS-183)
        var groupedByMaster = eligibleRevisions.GroupBy(r => r.DocumentMasterId).ToList();

        foreach (var group in groupedByMaster)
        {
            int masterId = group.Key;
            var masterRevisions = group.OrderBy(r => r.EffectiveDate).ThenBy(r => r.RevisionSequence).ToList();

            foreach (var targetRevision in masterRevisions)
            {
                if (cancellationToken.IsCancellationRequested)
                {
                    _logger.LogWarning("[{Worker}] Cancellation requested during processing cycle.", SystemProcessName);
                    break;
                }

                try
                {
                    var transitionDetail = await ProcessSingleMasterRevisionAsync(targetRevision.Id, nowUtc, cancellationToken);
                    if (transitionDetail != null)
                    {
                        activatedTransitions.Add(transitionDetail);
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex,
                        "[{Worker}] Critical failure during automatic activation of Revision Id {RevisionId} (Master Id: {MasterId}, Code: {DocCode})",
                        SystemProcessName, targetRevision.Id, masterId, targetRevision.Code);

                    failures.Add(new EffectiveDateFailureDetail(
                        masterId,
                        targetRevision.Id,
                        targetRevision.Code,
                        ex.Message,
                        ex.GetType().Name));

                    // DC-URS-183: Log SystemProcessError event in audit trail for administration alerting
                    await LogProcessFailureAuditAsync(targetRevision.Id, masterId, ex, cancellationToken);
                }
            }
        }

        _logger.LogInformation(
            "[{Worker}] Completed evaluation cycle. Eligible: {Eligible}, Activated: {Activated}, Failures: {Failures}",
            SystemProcessName, eligibleCount, activatedTransitions.Count, failures.Count);

        return new EffectiveDateProcessingResultDto(
            nowUtc,
            eligibleCount,
            activatedTransitions.Count,
            failures.Count,
            activatedTransitions,
            failures);
    }

    private sealed record MaturedRevision(int Id, int DocumentMasterId, string Code, DateTime? EffectiveDate, int RevisionSequence);

    private async Task<EffectiveDateTransitionDetail?> ProcessSingleMasterRevisionAsync(
        int revisionId,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        var activation = await UnitOfWork.RunAsync(_db,
            () => ActivateLockedAsync(revisionId, nowUtc, cancellationToken), cancellationToken);
        if (activation is not var (result, masterId)) return null;

        // Release 1c CC-DC-R1C-001: Automatic Reading & Training Assignment Cascade
        if (_trainingAssignmentService != null)
        {
            try
            {
                await _trainingAssignmentService.ProcessEffectiveRevisionCascadeAsync(
                    effectiveRevisionId: result.ActivatedRevisionId,
                    supersededRevisionId: result.SupersededRevisionId,
                    utcNowOverride: nowUtc,
                    cancellationToken: cancellationToken);
            }
            catch (Exception cascadeEx)
            {
                _logger.LogError(cascadeEx,
                    "[{Worker}] Training assignment cascade failed for activated Revision Id {RevisionId}: {Message}",
                    SystemProcessName, result.ActivatedRevisionId, cascadeEx.Message);

                await LogProcessFailureAuditAsync(result.ActivatedRevisionId, masterId, cascadeEx, cancellationToken);
            }
        }

        return result;
    }

    // One transaction: the document's row lock first, then the revision and the record status, then the change.
    private async Task<(EffectiveDateTransitionDetail Result, int MasterId)?> ActivateLockedAsync(
        int revisionId,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);

        var freshRevision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
                .ThenInclude(m => m.Revisions)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken);

        if (freshRevision == null)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentRevisionNotFoundInDatabase,
                $"DocumentRevision {revisionId} not found in database.",
                new Dictionary<string, string> { ["revisionId"] = revisionId.ToString(CultureInfo.InvariantCulture) });
        }

        // A context that already tracked these rows would answer with its earlier copy: read them again, under the lock.
        await _db.Entry(freshRevision).ReloadAsync(cancellationToken);
        if (freshRevision.DocumentMaster is not null)
        {
            await _db.Entry(freshRevision.DocumentMaster).ReloadAsync(cancellationToken);
            foreach (var revision in freshRevision.DocumentMaster.Revisions.ToList())
                await _db.Entry(revision).ReloadAsync(cancellationToken);
        }

        // Idempotency check: if status has already changed (e.g. concurrent execution or manual intervention), skip harmlessly
        if (freshRevision.RevisionStatus != DocumentRevisionStatus.FutureEffective)
        {
            _logger.LogInformation(
                "[{Worker}] Revision Id {RevisionId} is no longer in FutureEffective status (current: {Status}). Skipping.",
                SystemProcessName, freshRevision.Id, freshRevision.RevisionStatus);
            return null;
        }

        var master = freshRevision.DocumentMaster;
        if (master == null)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentMasterMissingForRevision,
                $"DocumentMaster missing for Revision {freshRevision.Id}.",
                new Dictionary<string, string> { ["revisionId"] = freshRevision.Id.ToString(CultureInfo.InvariantCulture) });
        }

        // Voided while the run was waiting for the lock: not an error.
        if (master.RecordStatus != DocumentRecordStatus.Active) return null;

        // Query DocumentType separately so a missing/corrupt DocumentType does not inner-join away the revision.
        var requiresQaApprover = await _db.DocumentTypes
            .AsNoTracking()
            .Where(t => t.Id == master.DocumentTypeId)
            .Select(t => t.RequiresQaApprover)
            .FirstOrDefaultAsync(cancellationToken);

        if (requiresQaApprover)
        {
            var approvalTasks = await _db.DocumentApprovalTasks
                .AsNoTracking()
                .Where(t => t.DocumentRevisionId == freshRevision.Id)
                .Select(t => new
                {
                    AssignedApproverRole = t.AssignedApproverUser.Role != null ? (RoleType?)t.AssignedApproverUser.Role.Type : null,
                    DecisionActorRole = t.DecisionByUser != null && t.DecisionByUser.Role != null ? (RoleType?)t.DecisionByUser.Role.Type : null,
                    t.Status
                })
                .ToListAsync(cancellationToken);

            DocumentApprovalService.EnsureQaApproverRequirement(
                requiresQaApprover: true,
                requireApproved: true,
                approvalTasks.Select(t => (t.AssignedApproverRole, t.DecisionActorRole, t.Status)));
        }

        var effectiveDate = freshRevision.EffectiveDate!.Value;
        bool isDelayedExecution = (nowUtc - effectiveDate).TotalHours >= 1.0;

        // 1. Identify prior effective revision(s) for the same master
        var priorEffectiveRevisions = master.Revisions
            .Where(r => r.Id != freshRevision.Id && r.RevisionStatus == DocumentRevisionStatus.Effective)
            .ToList();

        int? supersededRevisionId = null;
        string? supersededRevisionNumber = null;

        // 2. DC-URS-178: Supersede prior effective revision(s)
        foreach (var prior in priorEffectiveRevisions)
        {
            prior.RevisionStatus = DocumentRevisionStatus.Superseded;
            supersededRevisionId = prior.Id;
            supersededRevisionNumber = prior.RevisionNumber;

            _logger.LogInformation(
                "[{Worker}] Automatically superseding prior Revision Id {PriorId} (Rev {RevNo}) for Document {DocCode}",
                SystemProcessName, prior.Id, prior.RevisionNumber, master.CompanyDocumentCode);
        }

        // 3. DC-URS-177: Transition target revision to Effective
        freshRevision.RevisionStatus = DocumentRevisionStatus.Effective;

        // Calculate next periodic review date if review cycle is defined
        int reviewCycle = freshRevision.ReviewCycleMonths ?? master.DocumentType?.DefaultReviewCycleMonths ?? 24;
        freshRevision.NextReviewDate = effectiveDate.AddMonths(reviewCycle);

        // 4. Update master pointer to the newly effective revision
        master.CurrentEffectiveRevisionId = freshRevision.Id;

        // Set CurrentUserId to null to ensure system-attributed SaveChanges
        _db.CurrentUserId = null;
        await _db.SaveChangesAsync(cancellationToken);
        if (_webhooks is not null)
        {
            await _webhooks.WriteAsync(WebhookEventWriter.RevisionEffective, nameof(DocumentRevision),
                freshRevision.Id, freshRevision.RevisionNumber, master.SectionId, null, cancellationToken);
            await _db.SaveChangesAsync(cancellationToken);
        }

        // 5. DC-URS-180: Record system-attributed audit events in the same transactional unit
        string activationReason = isDelayedExecution
            ? $"Automated effective-date activation executed following system downtime recovery (scheduled: {effectiveDate:yyyy-MM-dd HH:mm:ss 'UTC'}, executed: {nowUtc:yyyy-MM-dd HH:mm:ss 'UTC'})."
            : $"Automated effective-date activation on scheduled date {effectiveDate:yyyy-MM-dd HH:mm:ss 'UTC'}.";

        await _audit.RecordSystemEventAsync(
            systemProcessName: SystemProcessName,
            actionCode: "RevisionAutomaticallyActivated",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentRevision),
            documentMasterId: master.Id,
            documentRevisionId: freshRevision.Id,
            reason: activationReason,
            changes: new[]
            {
                new AuditFieldChange("RevisionStatus", DocumentRevisionStatus.FutureEffective.ToString(), DocumentRevisionStatus.Effective.ToString()),
                new AuditFieldChange("IsDelayedExecution", (!isDelayedExecution).ToString(), isDelayedExecution.ToString())
            },
            entityId: freshRevision.Id.ToString(),
            cancellationToken: cancellationToken);

        if (supersededRevisionId.HasValue)
        {
            await _audit.RecordSystemEventAsync(
                systemProcessName: SystemProcessName,
                actionCode: "RevisionAutomaticallySuperseded",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(DocumentRevision),
                documentMasterId: master.Id,
                documentRevisionId: supersededRevisionId.Value,
                reason: $"Prior effective revision automatically superseded upon activation of Revision {freshRevision.RevisionNumber}.",
                changes: new[]
                {
                    new AuditFieldChange("RevisionStatus", DocumentRevisionStatus.Effective.ToString(), DocumentRevisionStatus.Superseded.ToString())
                },
                entityId: supersededRevisionId.Value.ToString(),
                cancellationToken: cancellationToken);
        }

        var result = new EffectiveDateTransitionDetail(
            master.Id,
            master.CompanyDocumentCode,
            freshRevision.Id,
            freshRevision.RevisionNumber,
            effectiveDate,
            isDelayedExecution,
            supersededRevisionId,
            supersededRevisionNumber);

        _logger.LogInformation(
            "[{Worker}] Activating Revision Id {RevId} (Rev {RevNo}) for Document {DocCode}. (Delayed: {Delayed})",
            SystemProcessName, freshRevision.Id, freshRevision.RevisionNumber, master.CompanyDocumentCode, isDelayedExecution);

        return (result, master.Id);
    }

    private async Task LogProcessFailureAuditAsync(
        int revisionId,
        int masterId,
        Exception ex,
        CancellationToken cancellationToken)
    {
        try
        {
            _db.CurrentUserId = null;
            await _audit.RecordSystemEventAsync(
                systemProcessName: SystemProcessName,
                actionCode: "SystemProcessError",
                actionCategory: AuditActionCategory.Security,
                recordType: nameof(DocumentRevision),
                documentMasterId: masterId,
                documentRevisionId: revisionId,
                reason: $"CRITICAL: Automated effective date processing failed for Revision {revisionId}: {ex.Message}",
                changes: new[]
                {
                    new AuditFieldChange("ErrorMessage", null, ex.Message),
                    new AuditFieldChange("ExceptionType", null, ex.GetType().FullName)
                },
                entityId: revisionId.ToString(),
                cancellationToken: cancellationToken);
        }
        catch (Exception auditEx)
        {
            _logger.LogError(auditEx, "[{Worker}] Failed to record SystemProcessError audit log for Revision {RevisionId}",
                SystemProcessName, revisionId);
        }
    }
}
