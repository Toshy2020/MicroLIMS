using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Helpers;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Live;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.PublicApi;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentApprovalService : IDocumentApprovalService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly IDocumentAuthorizationService _auth;
    private readonly IElectronicSignatureService _signatureService;
    private readonly TimeProvider _time;
    private readonly INotificationPublisher _publisher;
    private readonly WebhookEventWriter? _webhooks;

    public DocumentApprovalService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        IDocumentAuthorizationService auth,
        IElectronicSignatureService signatureService,
        TimeProvider? timeProvider = null,
        INotificationPublisher? publisher = null,
        WebhookEventWriter? webhooks = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _audit = audit;
        _auth = auth;
        _signatureService = signatureService;
        _publisher = publisher ?? new NotificationPublisher(db, _time);
        _webhooks = webhooks;
    }

    private async Task<(bool IsActive, RoleType? RoleType)> GetUserRoleAsync(int userId, CancellationToken cancellationToken = default)
    {
        var user = await _db.Users
            .Include(u => u.Role)
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);

        if (user == null || !user.IsActive)
            return (false, null);

        return (true, user.Role?.Type);
    }

    public Task<DocumentApprovalTaskDto> CreateApprovalTaskAsync(int revisionId, CreateApprovalTaskRequest request, int userId) =>
        UnitOfWork.RunAsync(_db, () => CreateApprovalTaskCoreAsync(revisionId, request, userId));

    private async Task<DocumentApprovalTaskDto> CreateApprovalTaskCoreAsync(int revisionId, CreateApprovalTaskRequest request, int userId)
    {
        var (isActorActive, actorRole) = await GetUserRoleAsync(userId);
        if (!isActorActive || actorRole == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
                .ThenInclude(m => m.DocumentType)
            .Include(r => r.Files)
            .Include(r => r.ReviewTasks)
                .ThenInclude(t => t.Findings)
            .Include(r => r.ChangeItems)
            .Include(r => r.ImpactAssessment)
            .Include(r => r.ApprovalTasks)
            .FirstOrDefaultAsync(r => r.Id == revisionId);

        if (revision == null)
            throw new KeyNotFoundException($"Document revision {revisionId} not found.");

        // Precondition 1: Revision must be in AwaitingApproval status
        if (revision.RevisionStatus != DocumentRevisionStatus.AwaitingApproval)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentApprovalCreateRequiresAwaitingApproval,
                $"Cannot create an approval task for revision in status '{revision.RevisionStatus}'. Status must be '{DocumentRevisionStatus.AwaitingApproval}'.",
                new Dictionary<string, string>
                {
                    ["status"] = revision.RevisionStatus.ToString(),
                    ["requiredStatus"] = DocumentRevisionStatus.AwaitingApproval.ToString()
                });
        }

        // Precondition 2: Technical review must be completed
        var completedReview = revision.ReviewTasks.FirstOrDefault(t => t.Status == ReviewTaskStatus.Completed);
        if (completedReview == null)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentApprovalCreateRequiresCompletedReview,
                "Cannot create an approval task: Revision has not completed technical review.");
        }

        // Precondition 3: No pending approval task already exists
        var existingPending = revision.ApprovalTasks.FirstOrDefault(t => t.Status == DocumentApprovalTaskStatus.Pending);
        if (existingPending != null)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentApprovalTaskAlreadyPending,
                $"An active approval task (ID: {existingPending.Id}) is already pending for this revision.",
                new Dictionary<string, string> { ["taskId"] = existingPending.Id.ToString(CultureInfo.InvariantCulture) });
        }

        // Authorization: Assigning user must be Owner, assigned Author, or SectionHead
        var canEdit = await _auth.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("User is not authorized to create approval tasks for this document.");

        // Approver verification
        var approver = await _db.Users
            .Include(u => u.Role)
            .FirstOrDefaultAsync(u => u.Id == request.ApproverUserId);

        if (approver == null || !approver.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentApproverUserInvalidOrInactive,
                $"Target approver user {request.ApproverUserId} is invalid or inactive.",
                new Dictionary<string, string> { ["userId"] = request.ApproverUserId.ToString(CultureInfo.InvariantCulture) });

        // Approver role eligibility: Reviewer, SectionHead, or Qa. A System Administrator
        // controls the system, never approves GxP data (21 CFR Part 11 §11.10(d)(g)).
        if (approver.Role is null ||
            approver.Role.Type is not (RoleType.Reviewer or RoleType.SectionHead or RoleType.Qa))
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentApproverRoleNotEligible,
                $"User '{approver.FullName}' with role '{approver.Role?.Name ?? "None"}' is not eligible to be assigned as an approver.",
                new Dictionary<string, string>
                {
                    ["fullName"] = approver.FullName,
                    ["roleName"] = approver.Role?.Name ?? "None"
                });
        }

        // ...and the role must hold Documents.Approve, or the approver could never act on the task.
        if (!await _auth.CanExecuteApprovalAsync(request.ApproverUserId))
            throw new BusinessRuleException(
                MessageCodes.DocumentApproverMissingPermission,
                $"User '{approver.FullName}' with role '{approver.Role?.Name ?? "None"}' is not eligible to be assigned as an approver: the role does not hold the Documents.Approve permission.",
                new Dictionary<string, string>
                {
                    ["fullName"] = approver.FullName,
                    ["roleName"] = approver.Role?.Name ?? "None"
                });

        // HARD SEGREGATION OF DUTIES RULE (DC-URS-078, DC-URS-164..169)
        // Author != Approver, Reviewer != Approver. SystemAdministrator is NOT exempt!
        ValidateSegregationOfDuties(revision, request.ApproverUserId);

        EnsureQaApproverRequirement(
            revision.DocumentMaster.DocumentType?.RequiresQaApprover ?? false,
            requireApproved: false,
            Array.Empty<(RoleType?, RoleType?, DocumentApprovalTaskStatus)>(),
            proposedApproverRole: approver.Role.Type);

        var task = new DocumentApprovalTask
        {
            DocumentRevisionId = revisionId,
            AssignedApproverUserId = request.ApproverUserId,
            AssignedByUserId = userId,
            AssignedAt = _time.GetUtcNow().UtcDateTime,
            DueDate = request.DueDate,
            Status = DocumentApprovalTaskStatus.Pending,
            SubmissionNotes = request.SubmissionNotes?.Trim(),
            TargetEffectiveDate = request.TargetEffectiveDate
        };

        _db.DocumentApprovalTasks.Add(task);
        _db.QueueSignal(LiveSignalKinds.Record, $"document:{revision.DocumentMasterId}");
        _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{request.ApproverUserId}");
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();

        await _publisher.PublishAsync(new NotificationRequest(
            Type: "DocumentTask",
            UserIds: new[] { request.ApproverUserId },
            Message: $"Document {revision.DocumentMaster.MicroLimsDocumentId} (Rev {revision.RevisionNumber}) was assigned to you for approval.",
            TargetType: "document-approval",
            TargetId: task.Id,
            SectionId: revision.DocumentMaster.SectionId,
            DedupeKey: $"DocumentTask:approval:{task.Id}",
            DueAtUtc: request.DueDate));

        var assigner = await _db.Users.FindAsync(userId);

        await _audit.RecordUserEventAsync(
            actionCode: "ApprovalTaskCreated",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(DocumentApprovalTask),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revision.Id,
            reason: $"Assigned approver '{approver.FullName}' to Document Revision {revision.RevisionNumber}",
            changes: new[]
            {
                new AuditFieldChange("AssignedApproverUserId", null, approver.Id.ToString()),
                new AuditFieldChange("Status", null, task.Status.ToString()),
                new AuditFieldChange("DueDate", null, task.DueDate?.ToString("O"))
            },
            entityId: task.Id.ToString()
        );

        return MapApprovalTaskDto(task, revision.DocumentMaster, revision, approver, assigner!, null);
    }

    public async Task<DocumentApprovalTaskDto> GetApprovalTaskByIdAsync(int approvalTaskId, int userId)
    {
        var task = await _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedApproverUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .FirstOrDefaultAsync(t => t.Id == approvalTaskId);

        if (task == null)
            throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        return MapApprovalTaskDto(task, task.DocumentRevision.DocumentMaster, task.DocumentRevision,
            task.AssignedApproverUser, task.AssignedByUser, task.DecisionByUser);
    }

    public async Task<DocumentApprovalTaskDto?> GetActiveApprovalTaskForRevisionAsync(int revisionId, int userId)
    {
        var task = await _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedApproverUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .Where(t => t.DocumentRevisionId == revisionId && t.Status == DocumentApprovalTaskStatus.Pending)
            .OrderByDescending(t => t.AssignedAt)
            .FirstOrDefaultAsync();

        if (task == null) return null;

        return MapApprovalTaskDto(task, task.DocumentRevision.DocumentMaster, task.DocumentRevision,
            task.AssignedApproverUser, task.AssignedByUser, task.DecisionByUser);
    }

    public async Task<IReadOnlyList<DocumentApprovalTaskDto>> GetApprovalTasksAsync(int? revisionId, int? approverUserId, DocumentApprovalTaskStatus? status, int userId)
    {
        var query = _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedApproverUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .AsQueryable();

        if (revisionId.HasValue)
            query = query.Where(t => t.DocumentRevisionId == revisionId.Value);

        if (approverUserId.HasValue)
            query = query.Where(t => t.AssignedApproverUserId == approverUserId.Value);

        if (status.HasValue)
            query = query.Where(t => t.Status == status.Value);

        var list = await query
            .OrderByDescending(t => t.AssignedAt)
            .ToListAsync();

        return list.Select(t => MapApprovalTaskDto(t, t.DocumentRevision.DocumentMaster, t.DocumentRevision,
            t.AssignedApproverUser, t.AssignedByUser, t.DecisionByUser)).ToList();
    }

    public async Task<ApprovalReadinessDto> ValidateApprovalReadinessAsync(int approvalTaskId, int userId)
    {
        var task = await _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.Files)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.Findings)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ChangeItems)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ImpactAssessment)
            .FirstOrDefaultAsync(t => t.Id == approvalTaskId);

        if (task == null)
            throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        return EvaluateReadiness(task, userId);
    }

    public async Task<ApprovalDossierDto> GetApprovalDossierAsync(int approvalTaskId, int userId)
    {
        var task = await _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.DocumentType)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Department)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Section)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Sections).ThenInclude(s => s.Section)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.DocumentOwnerUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Assignments)
                        .ThenInclude(a => a.User)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Keywords)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.Files)
                    .ThenInclude(f => f.UploadedByUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.AssignedReviewerUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.AssignedByUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.DecisionByUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.Findings)
                        .ThenInclude(f => f.CreatedByUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ChangeItems)
                    .ThenInclude(ci => ci.CreatedByUser)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ImpactAssessment)
                    .ThenInclude(ia => ia!.CompletedByUser)
            .Include(t => t.AssignedApproverUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .FirstOrDefaultAsync(t => t.Id == approvalTaskId);

        if (task == null)
            throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        var revision = task.DocumentRevision;
        var master = revision.DocumentMaster;

        var taskDto = MapApprovalTaskDto(task, master, revision, task.AssignedApproverUser, task.AssignedByUser, task.DecisionByUser);
        var revisionDto = DocumentDtoMapper.MapRevision(revision);
        var masterDto = MapMasterDto(master);

        var activePdf = revision.Files.FirstOrDefault(f => f.FileRole == FileRole.ControlledPdf && f.IsActive);
        var pdfDto = activePdf != null ? DocumentDtoMapper.MapFile(activePdf) : null;

        var changeItems = revision.ChangeItems
            .OrderBy(c => c.SectionNumber)
            .Select(c => DocumentDtoMapper.MapChangeItem(c, c.CreatedByUser?.Username ?? "", c.CreatedByUser?.FullName ?? ""))
            .ToList();

        var impactDto = revision.ImpactAssessment != null
            ? DocumentDtoMapper.MapImpact(revision.ImpactAssessment, revision.ImpactAssessment.CompletedByUser?.Username ?? "", revision.ImpactAssessment.CompletedByUser?.FullName ?? "")
            : null;

        var reviewHistory = revision.ReviewTasks
            .OrderByDescending(rt => rt.AssignedAt)
            .Select(MapReviewTaskDto)
            .ToList();

        var readiness = EvaluateReadiness(task, userId);

        var activeSignature = await LatestApprovalSignatureAsync(revision.Id);

        // Record Dossier Viewed Audit Event (DC-URS-074, FS-1b-074)
        await _audit.RecordUserEventAsync(
            actionCode: "ApprovalDossierViewed",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(DocumentApprovalTask),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: $"Approver inspection dossier viewed for Revision {revision.RevisionNumber}",
            entityId: task.Id.ToString()
        );

        return new ApprovalDossierDto(
            taskDto,
            revisionDto,
            masterDto,
            pdfDto,
            changeItems,
            impactDto,
            reviewHistory,
            readiness,
            activeSignature
        );
    }

    public async Task<ElectronicSignatureDto?> GetApprovalSignatureAsync(int approvalTaskId, int userId)
    {
        var task = await _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
            .FirstOrDefaultAsync(t => t.Id == approvalTaskId);

        if (task == null)
            throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        return await LatestApprovalSignatureAsync(task.DocumentRevisionId);
    }

    private Task<ElectronicSignatureDto?> LatestApprovalSignatureAsync(int revisionId) =>
        _db.ElectronicSignatures
            .Where(s => s.EntityType == "DocumentRevision" && s.EntityId == revisionId && s.MeaningOfSignature == SignatureMeaning.Approved)
            .OrderByDescending(s => s.SignedAt)
            .Select(s => new ElectronicSignatureDto(
                s.Id,
                s.UserId,
                s.UserFullNameSnapshot,
                s.UsernameSnapshot,
                s.RoleSnapshot,
                s.MeaningOfSignature,
                s.EntityType,
                s.EntityId,
                s.SignedAt,
                s.Comment,
                s.IpAddress,
                s.RoleNameSnapshot
            ))
            .FirstOrDefaultAsync();

    public Task<DocumentApprovalTaskDto> ExecuteApprovalDecisionAsync(int approvalTaskId, ExecuteApprovalDecisionRequest request, int userId, string? ipAddress = null) =>
        UnitOfWork.RunAsync(_db, () => ExecuteApprovalDecisionCoreAsync(approvalTaskId, request, userId, ipAddress));

    private const string InactiveActorMessage = "User is inactive or not found.";

    // The approval task with everything a decision reads.
    private IQueryable<DocumentApprovalTask> DecisionTasks() =>
        _db.DocumentApprovalTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.Revisions)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
                    .ThenInclude(m => m.DocumentType)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.Files)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ReviewTasks)
                    .ThenInclude(rt => rt.Findings)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ChangeItems)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.ImpactAssessment)
            .Include(t => t.AssignedApproverUser)
                .ThenInclude(u => u.Role)
            .Include(t => t.AssignedByUser);

    // Whether the user could approve through this task now: every check ExecuteApprovalDecisionAsync makes for an
    // Approve decision before it asks for the signature, in the same order. The password, the notes and the
    // effective date are the approver's input and stay with the action.
    public async Task<ActionCheck> CheckApproveAsync(int approvalTaskId, int userId, CancellationToken cancellationToken = default)
    {
        var (isActorActive, actorRole) = await GetUserRoleAsync(userId, cancellationToken);
        if (!isActorActive || actorRole is not { } role)
            return ActionCheck.Denied(InactiveActorMessage);

        var task = await DecisionTasks().AsNoTrackingWithIdentityResolution().FirstOrDefaultAsync(t => t.Id == approvalTaskId, cancellationToken)
            ?? throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        var decision = await CheckDecisionAsync(task, userId, role);
        if (!decision.Allowed) return decision;
        return await CheckApprovePrerequisitesAsync(task, userId, role, cancellationToken);
    }

    // The approval task a decision on the revision would go through: the pending one, else the latest. Null when
    // the revision has never been sent for approval.
    public async Task<int?> FindDecisionTaskIdAsync(int revisionId, CancellationToken cancellationToken = default) =>
        await _db.DocumentApprovalTasks.AsNoTracking()
            .Where(t => t.DocumentRevisionId == revisionId)
            .OrderByDescending(t => t.Status == DocumentApprovalTaskStatus.Pending)
            .ThenByDescending(t => t.AssignedAt)
            .ThenByDescending(t => t.Id)
            .Select(t => (int?)t.Id)
            .FirstOrDefaultAsync(cancellationToken);

    // Checks every decision shares (approve, return, decline), after the actor is known to be active: the task
    // is pending, the actor neither wrote nor reviewed the revision, is the assigned approver or the Document
    // Controller, and holds Documents.Approve.
    private async Task<ActionCheck> CheckDecisionAsync(DocumentApprovalTask task, int userId, RoleType actorRole)
    {
        if (task.Status != DocumentApprovalTaskStatus.Pending)
            return ActionCheck.No($"Cannot execute decision on approval task in status '{task.Status}'.");

        // HARD SEGREGATION OF DUTIES RULE (DC-URS-078, DC-URS-164..169)
        // Actor cannot be Author, Actor cannot be Reviewer! SystemAdministrator is NOT exempt!
        var segregation = CheckDecisionSegregationOfDuties(task.DocumentRevision, userId);
        if (!segregation.Allowed) return segregation;

        // Verify assignment: Must be the assigned approver or Document Controller (SectionHead)
        if (userId != task.AssignedApproverUserId && actorRole != RoleType.SectionHead)
            return ActionCheck.Denied(MessageCodes.DocumentOnlyAssignedApprover, "Only the assigned approver or Document Controller may execute an approval decision.");

        if (!await _auth.CanExecuteApprovalAsync(userId))
            return ActionCheck.Denied(MessageCodes.DocumentApprovePermissionRequired, "Your role does not hold the Documents.Approve permission required to execute an approval decision.");

        return ActionCheck.Ok;
    }

    // What an approval needs beyond the shared checks: a QA approver where the document type asks for one, the
    // revision's readiness, and no approval signature on the revision yet.
    private async Task<ActionCheck> CheckApprovePrerequisitesAsync(DocumentApprovalTask task, int userId, RoleType actorRole, CancellationToken cancellationToken = default)
    {
        var revision = task.DocumentRevision;
        var master = revision.DocumentMaster;

        var qaApprover = CheckQaApproverRequirement(
            master.DocumentType?.RequiresQaApprover ?? false,
            requireApproved: true,
            new[] { (task.AssignedApproverUser.Role?.Type, (RoleType?)actorRole, DocumentApprovalTaskStatus.Approved) });
        if (!qaApprover.Allowed) return qaApprover;

        // Verify readiness strictly server-side
        var readiness = EvaluateReadiness(task, userId);
        if (!readiness.IsReady)
        {
            return ActionCheck.No(
                "Cannot approve document revision: Prerequisites not met. Errors: " + string.Join("; ", readiness.ValidationErrors));
        }

        // Check duplicate signature prevention
        var existingSig = await _db.ElectronicSignatures
            .AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == revision.Id && s.MeaningOfSignature == SignatureMeaning.Approved, cancellationToken);
        if (existingSig)
        {
            return ActionCheck.No($"An electronic signature for approval has already been applied to revision {revision.RevisionNumber}.");
        }

        return ActionCheck.Ok;
    }

    private async Task<DocumentApprovalTaskDto> ExecuteApprovalDecisionCoreAsync(int approvalTaskId, ExecuteApprovalDecisionRequest request, int userId, string? ipAddress = null)
    {
        var (isActorActive, actorRole) = await GetUserRoleAsync(userId);
        if (!isActorActive || actorRole == null)
            throw new UnauthorizedAccessException(InactiveActorMessage);

        var task = await DecisionTasks().FirstOrDefaultAsync(t => t.Id == approvalTaskId);

        if (task == null)
            throw new KeyNotFoundException($"Document approval task {approvalTaskId} not found.");

        (await CheckDecisionAsync(task, userId, actorRole.Value)).ThrowIfRefused();

        var actorUser = await _db.Users.FindAsync(userId);
        var now = _time.GetUtcNow().UtcDateTime;

        if (request.Decision == DocumentApprovalDecision.ReturnForCorrection)
            return await ReturnForCorrectionAsync(task, request, userId, actorUser, now);

        if (request.Decision == DocumentApprovalDecision.Decline)
            return await DeclineAsync(task, request, userId, actorUser, now);

        if (request.Decision == DocumentApprovalDecision.Approve)
            return await ApproveAsync(task, request, userId, actorUser, actorRole.Value, now, ipAddress);

        throw new ArgumentException($"Unsupported approval decision: {request.Decision}", nameof(request.Decision));
    }

    private async Task<DocumentApprovalTaskDto> ReturnForCorrectionAsync(
        DocumentApprovalTask task, ExecuteApprovalDecisionRequest request, int userId, User? actorUser, DateTime now)
    {
        var revision = task.DocumentRevision;
        var master = revision.DocumentMaster;

        if (string.IsNullOrWhiteSpace(request.DecisionNotes) || request.DecisionNotes.Trim().Length < 10)
        {
            throw new ArgumentException("A mandatory justification of at least 10 characters is required when returning a revision for correction.", nameof(request.DecisionNotes));
        }

        task.Status = DocumentApprovalTaskStatus.ReturnedForCorrection;
        task.Decision = DocumentApprovalDecision.ReturnForCorrection;
        task.DecisionAt = now;
        task.DecisionByUserId = userId;
        task.DecisionNotes = request.DecisionNotes.Trim();

        // Revert revision status to Draft (DC-URS-075, FS-1b-075)
        revision.RevisionStatus = DocumentRevisionStatus.Draft;

        await _publisher.ResolveAsync($"DocumentTask:approval:{task.Id}");

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();

        await _audit.RecordUserEventAsync(
            actionCode: "RevisionReturnedByApprover",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(DocumentApprovalTask),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: task.DecisionNotes,
            changes: new[]
            {
                new AuditFieldChange("Status", DocumentApprovalTaskStatus.Pending.ToString(), task.Status.ToString()),
                new AuditFieldChange("RevisionStatus", DocumentRevisionStatus.AwaitingApproval.ToString(), revision.RevisionStatus.ToString()),
                new AuditFieldChange("DecisionNotes", null, task.DecisionNotes)
            },
            entityId: task.Id.ToString()
        );

        return MapApprovalTaskDto(task, master, revision, task.AssignedApproverUser, task.AssignedByUser, actorUser);
    }

    private async Task<DocumentApprovalTaskDto> DeclineAsync(
        DocumentApprovalTask task, ExecuteApprovalDecisionRequest request, int userId, User? actorUser, DateTime now)
    {
        var revision = task.DocumentRevision;
        var master = revision.DocumentMaster;

        if (string.IsNullOrWhiteSpace(request.DecisionNotes) || request.DecisionNotes.Trim().Length < 10)
        {
            throw new ArgumentException("A mandatory justification of at least 10 characters is required when declining a revision.", nameof(request.DecisionNotes));
        }

        task.Status = DocumentApprovalTaskStatus.Declined;
        task.Decision = DocumentApprovalDecision.Decline;
        task.DecisionAt = now;
        task.DecisionByUserId = userId;
        task.DecisionNotes = request.DecisionNotes.Trim();

        // Mark revision as Cancelled (DC-URS-075, FS-1b-075)
        revision.RevisionStatus = DocumentRevisionStatus.Cancelled;
        revision.CancelledAt = now;
        revision.CancelledByUserId = userId;
        revision.CancelReason = task.DecisionNotes;

        await _publisher.ResolveAsync($"DocumentTask:approval:{task.Id}");

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();

        await _audit.RecordUserEventAsync(
            actionCode: "RevisionDeclinedByApprover",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(DocumentApprovalTask),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: task.DecisionNotes,
            changes: new[]
            {
                new AuditFieldChange("Status", DocumentApprovalTaskStatus.Pending.ToString(), task.Status.ToString()),
                new AuditFieldChange("RevisionStatus", DocumentRevisionStatus.AwaitingApproval.ToString(), revision.RevisionStatus.ToString()),
                new AuditFieldChange("DecisionNotes", null, task.DecisionNotes)
            },
            entityId: task.Id.ToString()
        );

        return MapApprovalTaskDto(task, master, revision, task.AssignedApproverUser, task.AssignedByUser, actorUser);
    }

    private async Task<DocumentApprovalTaskDto> ApproveAsync(
        DocumentApprovalTask task, ExecuteApprovalDecisionRequest request, int userId, User? actorUser, RoleType actorRole, DateTime now, string? ipAddress)
    {
        var revision = task.DocumentRevision;
        var master = revision.DocumentMaster;

        // 21 CFR Part 11 Electronic Signature Requirement (DC-URS-076, FS-1b-076)
        // An approval decision strictly requires authenticated password re-entry.
        if (string.IsNullOrWhiteSpace(request.Password))
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentApprovalPasswordRequired,
                "Password re-authentication is required to apply an electronic signature for approval (21 CFR Part 11).");
        }

        (await CheckApprovePrerequisitesAsync(task, userId, actorRole)).ThrowIfRefused();

        // Execute 21 CFR Part 11 Electronic Signature ceremony via qualified IElectronicSignatureService
        // This verifies the user's password hash via BCrypt. If it fails, it throws and writes a failed signature audit event.
        // When successful, it adds the ElectronicSignature entity to the change tracker without saving, ensuring
        // that the electronic signature and the approval state mutations are committed atomically in the single SaveChangesAsync.
        var signatureComment = string.IsNullOrWhiteSpace(request.DecisionNotes)
            ? $"Approved document revision {revision.RevisionNumber}"
            : request.DecisionNotes.Trim();

        var signature = await _signatureService.SignAsync(
            userId: userId,
            password: request.Password,
            meaning: SignatureMeaning.Approved,
            entityType: "DocumentRevision",
            entityId: revision.Id,
            comment: signatureComment,
            ipAddress: ipAddress
        );

        // Determine effective date and target status (DC-URS-075, FS-1b-076)
        var effectiveDate = request.EffectiveDate ?? task.TargetEffectiveDate ?? revision.EffectiveDate ?? now;
        bool isFutureEffective = effectiveDate.Date > now.Date;

        task.Status = DocumentApprovalTaskStatus.Approved;
        task.Decision = DocumentApprovalDecision.Approve;
        task.DecisionAt = now;
        task.DecisionByUserId = userId;
        task.DecisionNotes = request.DecisionNotes?.Trim();

        if (isFutureEffective)
        {
            revision.RevisionStatus = DocumentRevisionStatus.FutureEffective;
            revision.EffectiveDate = effectiveDate;
        }
        else
        {
            revision.RevisionStatus = DocumentRevisionStatus.Effective;
            revision.EffectiveDate = effectiveDate;
            revision.NextReviewDate = effectiveDate.AddMonths(revision.ReviewCycleMonths ?? 24);

            // Supersede prior effective revision in the same transaction
            var priorEffective = master.Revisions
                .Where(r => r.Id != revision.Id && r.RevisionStatus == DocumentRevisionStatus.Effective)
                .ToList();

            foreach (var prior in priorEffective)
            {
                prior.RevisionStatus = DocumentRevisionStatus.Superseded;
            }

            master.CurrentEffectiveRevisionId = revision.Id;
        }

        await _publisher.ResolveAsync($"DocumentTask:approval:{task.Id}");

        _db.CurrentUserId = userId;
        if (!isFutureEffective && _webhooks is not null)
            await _webhooks.WriteAsync(WebhookEventWriter.RevisionEffective, nameof(DocumentRevision),
                revision.Id, revision.RevisionNumber, master.SectionId, null);
        await _db.SaveChangesAsync();

        // Semantic Audit Trail for Part 11 Signature & Approval (DC-URS-077, DC-URS-079, FS-1b-077)
        await _audit.RecordUserEventAsync(
            actionCode: "ElectronicSignatureApplied",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(ElectronicSignature),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: $"21 CFR Part 11 Electronic Signature ({SignatureMeaning.Approved}) applied by {signature.UserFullNameSnapshot} ({signature.RoleNameSnapshot ?? signature.RoleSnapshot})",
            changes: new[]
            {
                new AuditFieldChange("SignatureId", null, signature.Id.ToString()),
                new AuditFieldChange("SignerUsername", null, signature.UsernameSnapshot),
                new AuditFieldChange("SignerFullName", null, signature.UserFullNameSnapshot),
                new AuditFieldChange("SignerRole", null, signature.RoleSnapshot),
                new AuditFieldChange("SignerRoleName", null, signature.RoleNameSnapshot),
                new AuditFieldChange("Meaning", null, signature.MeaningOfSignature.ToString()),
                new AuditFieldChange("SignedAt", null, signature.SignedAt.ToString("O"))
            },
            entityId: signature.Id.ToString()
        );

        await _audit.RecordUserEventAsync(
            actionCode: "DocumentRevisionApproved",
            actionCategory: AuditActionCategory.Approval,
            recordType: nameof(DocumentApprovalTask),
            documentMasterId: master.Id,
            documentRevisionId: revision.Id,
            reason: task.DecisionNotes ?? $"Approved revision {revision.RevisionNumber} (Status: {revision.RevisionStatus})",
            changes: new[]
            {
                new AuditFieldChange("Status", DocumentApprovalTaskStatus.Pending.ToString(), task.Status.ToString()),
                new AuditFieldChange("RevisionStatus", DocumentRevisionStatus.AwaitingApproval.ToString(), revision.RevisionStatus.ToString()),
                new AuditFieldChange("EffectiveDate", null, revision.EffectiveDate?.ToString("O")),
                new AuditFieldChange("NextReviewDate", null, revision.NextReviewDate?.ToString("O"))
            },
            entityId: task.Id.ToString()
        );

        return MapApprovalTaskDto(task, master, revision, task.AssignedApproverUser, task.AssignedByUser, actorUser);
    }

    // ---- Helper Methods ----

    internal const string QaApproverRequiredMessage = "This document type requires approval by Quality Assurance.";

    /// <summary>
    /// Enforces the per-document-type "QA approver required" setting at workflow transitions.
    /// Per Rule 3.1, switching <see cref="DocumentType.RequiresQaApprover"/> on never retroactively
    /// alters revisions already in approval or already effective; this check runs at each
    /// transition (submitting for approval or becoming effective) that occurs after the switch.
    /// </summary>
    internal static void EnsureQaApproverRequirement(
        bool requiresQaApprover,
        bool requireApproved,
        IEnumerable<(RoleType? AssignedApproverRole, RoleType? DecisionActorRole, DocumentApprovalTaskStatus Status)> approvalTasks,
        RoleType? proposedApproverRole = null) =>
        CheckQaApproverRequirement(requiresQaApprover, requireApproved, approvalTasks, proposedApproverRole).ThrowIfRefused();

    // EnsureQaApproverRequirement without the throw.
    internal static ActionCheck CheckQaApproverRequirement(
        bool requiresQaApprover,
        bool requireApproved,
        IEnumerable<(RoleType? AssignedApproverRole, RoleType? DecisionActorRole, DocumentApprovalTaskStatus Status)> approvalTasks,
        RoleType? proposedApproverRole = null)
    {
        if (!requiresQaApprover)
            return ActionCheck.Ok;

        if (requireApproved)
        {
            var hasQaApproval = approvalTasks.Any(t =>
                t.Status == DocumentApprovalTaskStatus.Approved &&
                t.AssignedApproverRole == RoleType.Qa &&
                t.DecisionActorRole == RoleType.Qa);

            return hasQaApproval ? ActionCheck.Ok : ActionCheck.No(QaApproverRequiredMessage);
        }

        var hasQaAssignee = proposedApproverRole == RoleType.Qa ||
            approvalTasks.Any(t =>
                t.Status == DocumentApprovalTaskStatus.Pending &&
                t.AssignedApproverRole == RoleType.Qa);

        return hasQaAssignee ? ActionCheck.Ok : ActionCheck.No(QaApproverRequiredMessage);
    }

    private static void ValidateSegregationOfDuties(DocumentRevision revision, int approverUserId)
    {
        if (approverUserId == revision.CreatedByUserId)
        {
            throw new UnauthorizedAccessException(
                "Segregation of Duties Violation: The author of a document revision cannot be assigned as its approver.");
        }

        var reviewerUserIds = revision.ReviewTasks
            .Select(t => t.AssignedReviewerUserId)
            .Union(revision.ReviewTasks.Where(t => t.DecisionByUserId.HasValue).Select(t => t.DecisionByUserId!.Value))
            .Distinct()
            .ToList();

        if (reviewerUserIds.Contains(approverUserId))
        {
            throw new UnauthorizedAccessException(
                "Segregation of Duties Violation: A technical reviewer for this revision cannot be assigned as its approver.");
        }
    }

    private static ActionCheck CheckDecisionSegregationOfDuties(DocumentRevision revision, int actorUserId)
    {
        if (actorUserId == revision.CreatedByUserId)
        {
            return ActionCheck.Denied(
                "Segregation of Duties Violation: The author of a document revision cannot approve or decide upon their own revision.");
        }

        var reviewerUserIds = revision.ReviewTasks
            .Select(t => t.AssignedReviewerUserId)
            .Union(revision.ReviewTasks.Where(t => t.DecisionByUserId.HasValue).Select(t => t.DecisionByUserId!.Value))
            .Distinct()
            .ToList();

        if (reviewerUserIds.Contains(actorUserId))
        {
            return ActionCheck.Denied(
                "Segregation of Duties Violation: A technical reviewer for this revision cannot approve or decide upon this revision.");
        }

        return ActionCheck.Ok;
    }

    private ApprovalReadinessDto EvaluateReadiness(DocumentApprovalTask task, int userId)
    {
        var revision = task.DocumentRevision;
        var errors = new List<string>();

        // 1. Revision State
        if (revision.RevisionStatus != DocumentRevisionStatus.AwaitingApproval)
        {
            errors.Add($"Revision is in status '{revision.RevisionStatus}'. Status must be 'AwaitingApproval'.");
        }

        // 2. Active Controlled PDF
        bool hasActivePdf = revision.Files.Any(f => f.FileRole == FileRole.ControlledPdf && f.IsActive);
        if (!hasActivePdf)
        {
            errors.Add("An active Controlled PDF file is required.");
        }

        // 3. Technical Review Completed
        bool isReviewCompleted = revision.ReviewTasks.Any(t => t.Status == ReviewTaskStatus.Completed);
        if (!isReviewCompleted)
        {
            errors.Add("Technical review has not been completed.");
        }

        // 4. Mandatory Findings Resolved
        bool areMandatoryFindingsResolved = !revision.ReviewTasks.Any(t =>
            t.Findings.Any(f => f.IsMandatory && f.Status != ReviewFindingStatus.Resolved));
        if (!areMandatoryFindingsResolved)
        {
            errors.Add("Mandatory technical review findings remain unresolved.");
        }

        // 5. Impact Assessment Completed
        bool isImpactComplete = revision.RevisionSequence == 1
            ? (revision.ImpactAssessment == null || revision.ImpactAssessment.IsComplete)
            : (revision.ImpactAssessment != null && revision.ImpactAssessment.IsComplete);
        if (!isImpactComplete)
        {
            errors.Add("Multi-category revision impact assessment is incomplete.");
        }

        // 6. Change Items Addressed
        bool areChangeItemsAddressed = !revision.ChangeItems.Any(c =>
            c.OriginatingReviewFindingId.HasValue && c.Status != RevisionChangeItemStatus.Addressed);
        if (!areChangeItemsAddressed)
        {
            errors.Add("One or more originating review findings in change items remain unaddressed.");
        }

        // 7. Segregation of Duties Check
        bool isSodSatisfied = true;
        if (userId == revision.CreatedByUserId)
        {
            isSodSatisfied = false;
            errors.Add("Segregation of Duties Violation: You are the author of this revision and cannot approve it.");
        }

        var reviewerUserIds = revision.ReviewTasks
            .Select(t => t.AssignedReviewerUserId)
            .Union(revision.ReviewTasks.Where(t => t.DecisionByUserId.HasValue).Select(t => t.DecisionByUserId!.Value))
            .Distinct()
            .ToList();

        if (reviewerUserIds.Contains(userId))
        {
            isSodSatisfied = false;
            errors.Add("Segregation of Duties Violation: You participated in technical review and cannot approve this revision.");
        }

        var targetEffective = task.TargetEffectiveDate ?? revision.EffectiveDate;
        var targetStatus = (targetEffective.HasValue && targetEffective.Value.Date > _time.GetUtcNow().UtcDateTime.Date)
            ? DocumentRevisionStatus.FutureEffective
            : DocumentRevisionStatus.Effective;

        return new ApprovalReadinessDto(
            IsReady: errors.Count == 0,
            ValidationErrors: errors,
            RequiresElectronicSignature: true, // Clean boundary for WP4
            TargetStatusOnApproval: targetStatus,
            HasActiveControlledPdf: hasActivePdf,
            IsTechnicalReviewCompleted: isReviewCompleted,
            AreMandatoryFindingsResolved: areMandatoryFindingsResolved,
            IsImpactAssessmentCompleted: isImpactComplete,
            AreChangeItemsAddressed: areChangeItemsAddressed,
            IsSegregationOfDutiesSatisfied: isSodSatisfied
        );
    }

    private static DocumentApprovalTaskDto MapApprovalTaskDto(
        DocumentApprovalTask t,
        DocumentMaster m,
        DocumentRevision r,
        User approver,
        User assigner,
        User? decider)
    {
        return new DocumentApprovalTaskDto(
            t.Id,
            t.DocumentRevisionId,
            m.Id,
            m.CompanyDocumentCode,
            m.Title,
            r.RevisionNumber,
            r.RevisionSequence,
            t.AssignedApproverUserId,
            approver.Username,
            approver.FullName,
            t.AssignedByUserId,
            assigner.Username,
            assigner.FullName,
            t.AssignedAt,
            t.DueDate,
            t.Status,
            t.Decision,
            t.DecisionAt,
            t.DecisionByUserId,
            decider?.Username,
            decider?.FullName,
            t.DecisionNotes,
            t.SubmissionNotes,
            t.TargetEffectiveDate
        );
    }

    private static DocumentMasterDto MapMasterDto(DocumentMaster m)
    {
        var curRev = m.CurrentEffectiveRevisionId.HasValue
            ? m.Revisions.FirstOrDefault(r => r.Id == m.CurrentEffectiveRevisionId.Value)
            : m.Revisions.OrderByDescending(r => r.RevisionSequence).FirstOrDefault();

        var (sectionIds, sectionNames) = DocumentDtoMapper.MapSections(m);
        return new DocumentMasterDto(
            m.Id,
            m.MicroLimsDocumentId,
            m.CompanyDocumentCode,
            m.Title,
            m.DocumentTypeId,
            m.DocumentType?.Name ?? "",
            m.DocumentType?.Code ?? "",
            m.DepartmentId,
            m.Department?.Name ?? "",
            m.SectionId,
            m.Section?.Name ?? "",
            m.DocumentOwnerUserId,
            DocumentDtoMapper.HolderName(m.DocumentOwnerUser),
            m.Confidentiality,
            m.Category,
            m.RecordOrigin,
            m.RecordStatus,
            m.CurrentEffectiveRevisionId,
            curRev?.RevisionNumber,
            m.CreatedAt,
            m.CreatedByUserId,
            m.CreatedByUser?.FullName ?? "",
            m.ModifiedAt,
            m.ModifiedByUserId,
            m.ModifiedByUser?.FullName,
            m.VoidedAt,
            m.VoidedByUserId,
            m.VoidedByUser?.FullName,
            m.VoidReason,
            m.Keywords.Select(k => k.Keyword).ToList(),
            m.Assignments.Where(a => a.IsActive).Select(DocumentDtoMapper.MapAssignment).ToList(),
            m.Revisions.OrderByDescending(r => r.RevisionSequence).Select(DocumentDtoMapper.MapRevision).ToList(),
            sectionIds,
            sectionNames
        ) { Version = m.Version };
    }

    private static DocumentReviewTaskDto MapReviewTaskDto(DocumentReviewTask t)
    {
        return new DocumentReviewTaskDto
        {
            Id = t.Id,
            DocumentRevisionId = t.DocumentRevisionId,
            DocumentMasterId = t.DocumentRevision.DocumentMasterId,
            MicroLimsDocumentId = t.DocumentRevision.DocumentMaster.MicroLimsDocumentId,
            CompanyDocumentCode = t.DocumentRevision.DocumentMaster.CompanyDocumentCode,
            DocumentTitle = t.DocumentRevision.DocumentMaster.Title,
            RevisionNumber = t.DocumentRevision.RevisionNumber,
            RevisionStatus = t.DocumentRevision.RevisionStatus,
            AssignedReviewerUserId = t.AssignedReviewerUserId,
            AssignedReviewerUsername = t.AssignedReviewerUser?.Username ?? "",
            AssignedReviewerFullName = t.AssignedReviewerUser?.FullName ?? "",
            AssignedByUserId = t.AssignedByUserId,
            AssignedByUsername = t.AssignedByUser?.Username ?? "",
            AssignedAt = t.AssignedAt,
            DueDate = t.DueDate,
            Status = t.Status,
            Decision = t.Decision,
            DecisionAt = t.DecisionAt,
            DecisionByUsername = t.DecisionByUser?.Username,
            ReviewNotes = t.ReviewNotes,
            SubmissionNotes = t.SubmissionNotes,
            ReviewCycleNumber = t.ReviewCycleNumber,
            ReviewedSourceFileId = t.ReviewedSourceFileId,
            TotalFindingsCount = t.Findings.Count,
            OpenMandatoryFindingsCount = t.Findings.Count(f => f.IsMandatory && f.Status != ReviewFindingStatus.Resolved),
            Findings = t.Findings.OrderBy(f => f.PageNumber).ThenBy(f => f.SectionNumber).Select(f => new DocumentReviewFindingDto
            {
                Id = f.Id,
                DocumentReviewTaskId = f.DocumentReviewTaskId,
                CreatedByUserId = f.CreatedByUserId,
                CreatedByUsername = f.CreatedByUser?.Username ?? "",
                CreatedByFullName = f.CreatedByUser?.FullName ?? "",
                CreatedAt = f.CreatedAt,
                PageNumber = f.PageNumber,
                SectionNumber = f.SectionNumber,
                CommentText = f.CommentText,
                IsMandatory = f.IsMandatory,
                RevisionFileId = f.RevisionFileId,
                SourceFileVersion = f.SourceFileVersion,
                Status = f.Status,
                AuthorResponse = f.AuthorResponse,
                AuthorResponseAt = f.AuthorResponseAt,
                AuthorResponseUsername = null,
                ReviewerVerificationNotes = f.ReviewerVerificationNotes,
                ReviewerVerifiedAt = f.ReviewerVerifiedAt,
                ReviewerVerifiedUsername = null,
                ResolvedAt = f.ResolvedAt,
                ResolvedByUsername = null
            }).ToList()
        };
    }
}
