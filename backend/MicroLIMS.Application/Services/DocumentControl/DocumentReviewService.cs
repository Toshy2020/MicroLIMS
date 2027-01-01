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

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentReviewService : IDocumentReviewService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly IDocumentAuthorizationService _auth;
    private readonly TimeProvider _time;
    private readonly INotificationPublisher _publisher;

    public DocumentReviewService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        IDocumentAuthorizationService auth,
        TimeProvider? timeProvider = null,
        INotificationPublisher? publisher = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _audit = audit;
        _auth = auth;
        _publisher = publisher ?? new NotificationPublisher(db, _time);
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

    public Task<DocumentReviewTaskDto> SubmitForReviewAsync(int revisionId, SubmitForReviewRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => SubmitForReviewCoreAsync(revisionId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewTaskDto> SubmitForReviewCoreAsync(int revisionId, SubmitForReviewRequest request, int userId, CancellationToken cancellationToken)
    {
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);
        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
            .Include(r => r.Files)
            .Include(r => r.ReviewTasks)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken);

        if (revision == null)
            throw new KeyNotFoundException($"Document revision {revisionId} not found.");

        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        RecordVersion.EnsureCurrent(_db, revision);

        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewSubmitRequiresDraft,
                $"Cannot submit revision for technical review in status {revision.RevisionStatus}. Status must be Draft.",
                new Dictionary<string, string> { ["status"] = revision.RevisionStatus.ToString() });

        // The reviewers and the approver work on the controlled PDF, and files can only be added while the
        // revision is a draft; the Word working source stays optional.
        if (!revision.Files.Any(f => f.FileRole == FileRole.ControlledPdf && f.IsActive))
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewSubmitRequiresControlledPdf,
                "Cannot submit revision for technical review without an active controlled PDF.");

        // Release 1d: the Word source, when there is one, is pinned to the review round.
        var activeSourceFile = revision.Files.FirstOrDefault(f => f.FileRole == FileRole.SourceFile && f.IsActive);

        // WP2 Gate: Multi-category Revision Impact Assessment (DC-URS-062)
        var impact = await _db.RevisionImpactAssessments.FirstOrDefaultAsync(a => a.DocumentRevisionId == revisionId, cancellationToken: cancellationToken);
        if (revision.RevisionSequence > 1 || impact != null)
        {
            if (impact == null || !impact.IsComplete)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentReviewSubmitRequiresImpactAssessment,
                    "A multi-category Revision Impact Assessment must be completed before submitting for technical review.");
            }
        }

        // WP2 Gate: Unresolved Originating Findings / Change Items Gate (DC-URS-063, DC-URS-064)
        var unaddressedOriginatingItems = await _db.RevisionChangeItems
            .Where(c => c.DocumentRevisionId == revisionId &&
                        (c.OriginatingReviewFindingId.HasValue || c.OriginatingPeriodicReviewFindingId.HasValue) &&
                        c.Status != RevisionChangeItemStatus.Addressed)
            .ToListAsync(cancellationToken: cancellationToken);

        if (unaddressedOriginatingItems.Count > 0)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewSubmitHasUnaddressedFindings,
                $"Cannot submit revision for review: {unaddressedOriginatingItems.Count} originating review finding(s) remain unaddressed.",
                new Dictionary<string, string> { ["count"] = unaddressedOriginatingItems.Count.ToString(CultureInfo.InvariantCulture) });
        }

        // Authorization check: User must be Document Owner, assigned Author, or SectionHead
        var canEdit = await _auth.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("User is not authorized to submit this document revision for technical review.");

        // HARD SEGREGATION OF DUTIES RULE (DC-URS-078, DC-URS-164, DC-URS-165)
        // Author != Reviewer. SystemAdministrator is NOT exempt.
        if (request.ReviewerUserId == revision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author of a document revision cannot be assigned as its technical reviewer.");

        if (request.ReviewerUserId == userId && userId == revision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot assign themselves as technical reviewer.");

        // Target reviewer must exist and be active
        var (reviewerActive, reviewerRole) = await GetUserRoleAsync(request.ReviewerUserId, cancellationToken: cancellationToken);
        if (!reviewerActive || reviewerRole == null)
            throw new BusinessRuleException(
                MessageCodes.DocumentAssignedReviewerInactive,
                "Assigned reviewer is not an active user in the system.");

        // ...and their role must hold Documents.Review (a reviewer without it could never act on the task).
        if (!await _auth.CanPerformTechnicalReviewAsync(request.ReviewerUserId))
            throw new BusinessRuleException(
                MessageCodes.DocumentAssignedReviewerMissingPermission,
                "The selected reviewer's role does not hold the Documents.Review permission.");

        // Whoever answered an unresolved finding cannot be the one who checks that answer.
        if ((await UnresolvedFindingAnswerersAsync(_db, revision.Id, cancellationToken)).Contains(request.ReviewerUserId))
            throw AnsweredFindingRefusal(await _db.Users.AsNoTracking()
                .Where(u => u.Id == request.ReviewerUserId).Select(u => u.FullName).FirstAsync(cancellationToken));

        // Check for any existing active review tasks
        var hasActiveTask = revision.ReviewTasks.Any(t => t.Status == ReviewTaskStatus.Pending || t.Status == ReviewTaskStatus.InProgress);
        if (hasActiveTask)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewTaskAlreadyActive,
                "A technical review task is already active for this revision.");

        // Release 1d: Calculate sequential review cycle number
        var previousMaxCycle = revision.ReviewTasks.Select(t => (int?)t.ReviewCycleNumber).Max() ?? 0;
        var currentCycle = previousMaxCycle + 1;

        var task = new DocumentReviewTask
        {
            DocumentRevisionId = revision.Id,
            AssignedReviewerUserId = request.ReviewerUserId,
            AssignedByUserId = userId,
            AssignedAt = _time.GetUtcNow().UtcDateTime,
            DueDate = request.DueDate,
            Status = ReviewTaskStatus.Pending,
            SubmissionNotes = request.SubmissionNotes?.Trim(),
            ReviewCycleNumber = currentCycle,
            ReviewedSourceFileId = activeSourceFile?.Id
        };

        revision.RevisionStatus = DocumentRevisionStatus.InReview;
        _db.DocumentReviewTasks.Add(task);

        _db.QueueSignal(LiveSignalKinds.Record, $"document:{revision.DocumentMasterId}");
        _db.QueueSignal(LiveSignalKinds.MyWork, $"user:{request.ReviewerUserId}");

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        await _publisher.PublishAsync(new NotificationRequest(
            Type: "DocumentTask",
            UserIds: new[] { request.ReviewerUserId },
            Message: $"Document {revision.DocumentMaster.MicroLimsDocumentId} (Rev {revision.RevisionNumber}) was assigned to you for technical review.",
            TargetType: "document-review",
            TargetId: task.Id,
            SectionId: revision.DocumentMaster.SectionId,
            DedupeKey: $"DocumentTask:review:{task.Id}",
            DueAtUtc: request.DueDate), ct: cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("RevisionStatus", DocumentRevisionStatus.Draft.ToString(), DocumentRevisionStatus.InReview.ToString()),
            new("AssignedReviewerUserId", null, request.ReviewerUserId.ToString()),
            new("DueDate", null, request.DueDate?.ToString("O")),
            new("ReviewCycleNumber", null, currentCycle.ToString())
        };

        if (activeSourceFile != null)
        {
            changes.Add(new("ReviewedSourceFileId", null, activeSourceFile.Id.ToString()));
        }

        await _audit.RecordUserEventAsync(
            actionCode: "RevisionSubmittedForReview",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewTask),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revision.Id,
            reason: $"Submitted for technical review: {request.SubmissionNotes}",
            changes: changes,
            entityId: task.Id.ToString(), cancellationToken: cancellationToken);

        return await GetReviewTaskByIdAsync(task.Id, userId, cancellationToken: cancellationToken);
    }

    public async Task<DocumentReviewTaskDto> GetReviewTaskByIdAsync(int reviewTaskId, int userId, CancellationToken cancellationToken = default)
    {
        var task = await _db.DocumentReviewTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedReviewerUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .Include(t => t.ReviewedSourceFile)
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == reviewTaskId, cancellationToken: cancellationToken);

        if (task == null)
            throw new KeyNotFoundException($"Document review task {reviewTaskId} not found.");

        if (!await _auth.CanReadRevisionAsync(task.DocumentRevisionId, userId, cancellationToken: cancellationToken))
            throw new UnauthorizedAccessException("User is not authorized to view this document review task.");

        var findings = new List<DocumentReviewFinding>();
        var dto = (await MapWithRevisionFindingsAsync(new[] { task }, findings, cancellationToken))[0];
        await FillRightsAsync(dto, task, findings, userId, cancellationToken);
        return dto;
    }

    // The answers to "may this person", by the rules the writes apply (FS-1b-068 and the segregation of duties).
    private async Task FillRightsAsync(DocumentReviewTaskDto dto, DocumentReviewTask task, IReadOnlyList<DocumentReviewFinding> loaded,
        int userId, CancellationToken cancellationToken)
    {
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        var revision = task.DocumentRevision;
        if (!isActive || role == null || revision.DocumentMaster.RecordStatus == DocumentRecordStatus.Void) return;

        var isAuthor = userId == revision.CreatedByUserId;
        var open = task.Status is ReviewTaskStatus.Pending or ReviewTaskStatus.InProgress;
        var isOpenRoundReviewer = await IsOpenRoundReviewerAsync(task.DocumentRevisionId, userId, cancellationToken);
        var reviews = !isAuthor && await _auth.CanPerformTechnicalReviewAsync(userId);

        dto.CanDecide = reviews && open && (userId == task.AssignedReviewerUserId || role == RoleType.SectionHead);
        dto.CanAnswer = revision.RevisionStatus is DocumentRevisionStatus.Draft or DocumentRevisionStatus.InReview
                        && !isOpenRoundReviewer
                        && await _auth.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        var checks = reviews && revision.RevisionStatus == DocumentRevisionStatus.InReview
                     && (isOpenRoundReviewer || role == RoleType.SectionHead);

        var answeredByReader = loaded.Where(f => f.AuthorResponseByUserId == userId).Select(f => f.Id).ToHashSet();

        foreach (var finding in dto.Findings)
        {
            var verifies = checks && !answeredByReader.Contains(finding.Id);
            finding.CanRespond = dto.CanAnswer && finding.CreatedByUserId != userId
                                 && finding.Status is ReviewFindingStatus.Open or ReviewFindingStatus.AuthorResponded;
            finding.CanVerify = verifies && finding.Status == ReviewFindingStatus.AuthorResponded;
            finding.CanReopen = verifies && finding.Status is ReviewFindingStatus.AuthorResponded or ReviewFindingStatus.ReviewerVerified;
            finding.CanResolve = verifies && finding.Status == ReviewFindingStatus.ReviewerVerified;
        }
    }

    public async Task<List<DocumentReviewTaskDto>> GetReviewTasksByRevisionIdAsync(int revisionId, int userId, CancellationToken cancellationToken = default)
    {
        var revision = await _db.DocumentRevisions.AsNoTracking().FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken: cancellationToken);
        if (revision == null)
            throw new KeyNotFoundException($"Document revision {revisionId} not found.");

        if (!await _auth.CanReadRevisionAsync(revisionId, userId, cancellationToken: cancellationToken))
            throw new UnauthorizedAccessException("User is not authorized to view review tasks for this document.");

        var tasks = await _db.DocumentReviewTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedReviewerUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .Include(t => t.ReviewedSourceFile)
            .Where(t => t.DocumentRevisionId == revisionId)
            .OrderByDescending(t => t.ReviewCycleNumber)
            .ThenByDescending(t => t.AssignedAt)
            .AsNoTracking()
            .ToListAsync(cancellationToken: cancellationToken);

        return await MapWithRevisionFindingsAsync(tasks, cancellationToken: cancellationToken);
    }

    public async Task<List<DocumentReviewTaskDto>> GetMyAssignedReviewTasksAsync(int userId, CancellationToken cancellationToken = default)
    {
        var tasks = await _db.DocumentReviewTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.AssignedReviewerUser)
            .Include(t => t.AssignedByUser)
            .Include(t => t.DecisionByUser)
            .Include(t => t.ReviewedSourceFile)
            .Where(t => t.AssignedReviewerUserId == userId && (t.Status == ReviewTaskStatus.Pending || t.Status == ReviewTaskStatus.InProgress))
            .OrderByDescending(t => t.AssignedAt)
            .AsNoTracking()
            .ToListAsync(cancellationToken: cancellationToken);

        return await MapWithRevisionFindingsAsync(tasks, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewFindingDto> AddReviewFindingAsync(int reviewTaskId, AddReviewFindingRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => AddReviewFindingCoreAsync(reviewTaskId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewFindingDto> AddReviewFindingCoreAsync(int reviewTaskId, AddReviewFindingRequest request, int userId, CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfReviewTaskAsync(_db, reviewTaskId, cancellationToken);
        var task = await _db.DocumentReviewTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.Files)
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .Include(t => t.ReviewedSourceFile)
            .FirstOrDefaultAsync(t => t.Id == reviewTaskId, cancellationToken);

        if (task == null)
            throw new KeyNotFoundException($"Document review task {reviewTaskId} not found.");

        DocumentGuards.EnsureNotVoid(task.DocumentRevision.DocumentMaster.RecordStatus);

        if (task.Status != ReviewTaskStatus.Pending && task.Status != ReviewTaskStatus.InProgress)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingCannotAddInStatus,
                $"Cannot add review findings to a review task in status {task.Status}.",
                new Dictionary<string, string> { ["status"] = task.Status.ToString() });

        // Hard Segregation of Duties: Author cannot add reviewer findings
        if (userId == task.DocumentRevision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot create reviewer findings.");

        // Must be the assigned reviewer or SectionHead
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        if (userId != task.AssignedReviewerUserId && role != RoleType.SectionHead)
            throw new UnauthorizedAccessException("Only the assigned technical reviewer or document controller may add review findings.");

        if (!await _auth.CanPerformTechnicalReviewAsync(userId))
            throw new UnauthorizedAccessException("Your role does not hold the Documents.Review permission required to perform technical review.");

        // Release 1d: Linkage to specific source file version
        var reviewedFile = task.ReviewedSourceFile ??
            task.DocumentRevision.Files?.FirstOrDefault(f => f.Id == task.ReviewedSourceFileId) ??
            task.DocumentRevision.Files?.FirstOrDefault(f => f.FileRole == FileRole.SourceFile && f.IsActive);

        var revisionFileId = reviewedFile?.Id ?? task.ReviewedSourceFileId;
        var sourceFileVersion = reviewedFile?.FileVersion;

        var finding = new DocumentReviewFinding
        {
            DocumentReviewTaskId = task.Id,
            CreatedByUserId = userId,
            CreatedAt = _time.GetUtcNow().UtcDateTime,
            PageNumber = request.PageNumber,
            SectionNumber = request.SectionNumber?.Trim(),
            CommentText = request.CommentText.Trim(),
            IsMandatory = request.IsMandatory,
            RevisionFileId = revisionFileId,
            SourceFileVersion = sourceFileVersion,
            Status = ReviewFindingStatus.Open
        };

        if (task.Status == ReviewTaskStatus.Pending)
        {
            task.Status = ReviewTaskStatus.InProgress;
        }

        _db.DocumentReviewFindings.Add(finding);
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("PageNumber", null, finding.PageNumber?.ToString()),
            new("SectionNumber", null, finding.SectionNumber),
            new("IsMandatory", null, finding.IsMandatory.ToString()),
            new("Status", null, finding.Status.ToString())
        };

        if (finding.RevisionFileId.HasValue)
        {
            changes.Add(new("RevisionFileId", null, finding.RevisionFileId.Value.ToString()));
        }
        if (finding.SourceFileVersion.HasValue)
        {
            changes.Add(new("SourceFileVersion", null, finding.SourceFileVersion.Value.ToString()));
        }

        await _audit.RecordUserEventAsync(
            actionCode: "ReviewFindingCreated",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewFinding),
            documentMasterId: task.DocumentRevision.DocumentMasterId,
            documentRevisionId: task.DocumentRevisionId,
            reason: $"Finding created: {finding.CommentText}",
            changes: changes,
            entityId: finding.Id.ToString(), cancellationToken: cancellationToken);

        return await GetFindingByIdAsync(finding.Id, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewFindingDto> RespondToFindingAsync(int findingId, RespondToFindingRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => RespondToFindingCoreAsync(findingId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewFindingDto> RespondToFindingCoreAsync(int findingId, RespondToFindingRequest request, int userId, CancellationToken cancellationToken)
    {
        var finding = await LoadFindingForActionAsync(findingId, answering: true, cancellationToken);

        if (finding.Status != ReviewFindingStatus.Open && finding.Status != ReviewFindingStatus.AuthorResponded)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingCannotRespondInStatus,
                $"Cannot respond to finding in status {finding.Status}. Status must be Open or AuthorResponded.",
                new Dictionary<string, string> { ["status"] = finding.Status.ToString() });

        // Author, Owner, or assigned Author can respond
        var canEdit = await _auth.CanEditDraftMetadataAsync(finding.DocumentReviewTask.DocumentRevision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("User is not authorized to respond to this review finding.");

        // The reviewer side does not answer its own finding (Rule: independent answer and verification).
        if (userId == finding.CreatedByUserId ||
            await IsOpenRoundReviewerAsync(finding.DocumentReviewTask.DocumentRevisionId, userId, cancellationToken))
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The person who raised a finding, or who is reviewing the revision, cannot answer it.");

        var prevStatus = finding.Status.ToString();
        finding.AuthorResponse = request.Response.Trim();
        finding.AuthorResponseAt = _time.GetUtcNow().UtcDateTime;
        finding.AuthorResponseByUserId = userId;
        finding.Status = ReviewFindingStatus.AuthorResponded;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("Status", prevStatus, finding.Status.ToString()),
            new("AuthorResponse", null, finding.AuthorResponse)
        };

        await _audit.RecordUserEventAsync(
            actionCode: "ReviewFindingAuthorResponded",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewFinding),
            documentMasterId: finding.DocumentReviewTask.DocumentRevision.DocumentMasterId,
            documentRevisionId: finding.DocumentReviewTask.DocumentRevisionId,
            reason: "Author responded to review finding",
            changes: changes,
            entityId: finding.Id.ToString(), cancellationToken: cancellationToken);

        return await GetFindingByIdAsync(finding.Id, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewFindingDto> VerifyFindingAsync(int findingId, VerifyFindingRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => VerifyFindingCoreAsync(findingId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewFindingDto> VerifyFindingCoreAsync(int findingId, VerifyFindingRequest request, int userId, CancellationToken cancellationToken)
    {
        var finding = await LoadFindingForActionAsync(findingId, answering: false, cancellationToken);

        // Hard Segregation of Duties: Author cannot verify findings
        if (userId == finding.DocumentReviewTask.DocumentRevision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot verify reviewer findings.");

        // Must be the assigned reviewer or SectionHead
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        var isOpenRoundReviewer = await IsOpenRoundReviewerAsync(finding.DocumentReviewTask.DocumentRevisionId, userId, cancellationToken);

        if (!isOpenRoundReviewer && role != RoleType.SectionHead)
            throw new UnauthorizedAccessException("Only the assigned technical reviewer may verify findings.");

        if (!await _auth.CanPerformTechnicalReviewAsync(userId))
            throw new UnauthorizedAccessException("Your role does not hold the Documents.Review permission required to perform technical review.");

        EnsureDidNotAnswer(finding, userId);

        // Open -> AuthorResponded -> ReviewerVerified -> Resolved (FS-1b-068): only an answered finding is verified.
        if (finding.Status != ReviewFindingStatus.AuthorResponded)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingVerifyRequiresResponse,
                $"A review finding can only be verified after the author has responded. Current status is {finding.Status}.",
                new Dictionary<string, string> { ["status"] = finding.Status.ToString() });

        var prevStatus = finding.Status.ToString();
        finding.ReviewerVerificationNotes = request.VerificationNotes?.Trim();
        finding.ReviewerVerifiedAt = _time.GetUtcNow().UtcDateTime;
        finding.ReviewerVerifiedByUserId = userId;
        finding.Status = ReviewFindingStatus.ReviewerVerified;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("Status", prevStatus, finding.Status.ToString()),
            new("ReviewerVerificationNotes", null, finding.ReviewerVerificationNotes)
        };

        await _audit.RecordUserEventAsync(
            actionCode: "ReviewFindingVerified",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewFinding),
            documentMasterId: finding.DocumentReviewTask.DocumentRevision.DocumentMasterId,
            documentRevisionId: finding.DocumentReviewTask.DocumentRevisionId,
            reason: "Reviewer verified finding resolution",
            changes: changes,
            entityId: finding.Id.ToString(), cancellationToken: cancellationToken);

        return await GetFindingByIdAsync(finding.Id, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewFindingDto> ReopenFindingAsync(int findingId, ReopenFindingRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => ReopenFindingCoreAsync(findingId, request, userId, cancellationToken), cancellationToken);

    // The reviewer does not accept the author's answer: the finding goes back to Open (FS-1b-068). Who may do this
    // is who may verify.
    private async Task<DocumentReviewFindingDto> ReopenFindingCoreAsync(int findingId, ReopenFindingRequest request, int userId, CancellationToken cancellationToken)
    {
        var finding = await LoadFindingForActionAsync(findingId, answering: false, cancellationToken);

        if (userId == finding.DocumentReviewTask.DocumentRevision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot return a reviewer finding to Open.");

        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        var isOpenRoundReviewer = await IsOpenRoundReviewerAsync(finding.DocumentReviewTask.DocumentRevisionId, userId, cancellationToken);

        if (!isOpenRoundReviewer && role != RoleType.SectionHead)
            throw new UnauthorizedAccessException("Only the assigned technical reviewer may return a finding to Open.");

        if (!await _auth.CanPerformTechnicalReviewAsync(userId))
            throw new UnauthorizedAccessException("Your role does not hold the Documents.Review permission required to perform technical review.");

        EnsureDidNotAnswer(finding, userId);

        if (finding.Status is not (ReviewFindingStatus.AuthorResponded or ReviewFindingStatus.ReviewerVerified))
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingCannotReopenInStatus,
                $"A review finding in status {finding.Status} cannot be returned to Open.",
                new Dictionary<string, string> { ["status"] = finding.Status.ToString() });

        if (string.IsNullOrWhiteSpace(request.Note))
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingReopenRequiresNote,
                "A note is required to return a finding to Open.");

        var prevStatus = finding.Status.ToString();
        var prevNote = finding.ReviewerVerificationNotes;
        finding.ReviewerVerificationNotes = request.Note.Trim();
        finding.ReviewerVerifiedAt = null;
        finding.ReviewerVerifiedByUserId = null;
        finding.Status = ReviewFindingStatus.Open;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        await _audit.RecordUserEventAsync(
            actionCode: "ReviewFindingReopened",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewFinding),
            documentMasterId: finding.DocumentReviewTask.DocumentRevision.DocumentMasterId,
            documentRevisionId: finding.DocumentReviewTask.DocumentRevisionId,
            reason: finding.ReviewerVerificationNotes,
            changes: new[]
            {
                new AuditFieldChange("Status", prevStatus, finding.Status.ToString()),
                new AuditFieldChange("ReviewerVerificationNotes", prevNote, finding.ReviewerVerificationNotes)
            },
            entityId: finding.Id.ToString(), cancellationToken: cancellationToken);

        return await GetFindingByIdAsync(finding.Id, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewFindingDto> ResolveFindingAsync(int findingId, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => ResolveFindingCoreAsync(findingId, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewFindingDto> ResolveFindingCoreAsync(int findingId, int userId, CancellationToken cancellationToken)
    {
        var finding = await LoadFindingForActionAsync(findingId, answering: false, cancellationToken);

        // Hard Reviewer Concurrence Gate (DC-URS-070):
        // The author shall NOT be able to close a reviewer-required comment.
        if (userId == finding.DocumentReviewTask.DocumentRevision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot close or resolve a reviewer-mandated finding without reviewer verification.");

        // Must be assigned reviewer or SectionHead
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        var isOpenRoundReviewer = await IsOpenRoundReviewerAsync(finding.DocumentReviewTask.DocumentRevisionId, userId, cancellationToken);

        if (!isOpenRoundReviewer && role != RoleType.SectionHead)
            throw new UnauthorizedAccessException("Only the assigned technical reviewer or document controller may resolve review findings.");

        if (!await _auth.CanPerformTechnicalReviewAsync(userId))
            throw new UnauthorizedAccessException("Your role does not hold the Documents.Review permission required to perform technical review.");

        EnsureDidNotAnswer(finding, userId);

        // The finding lifecycle is a ladder, not a set of interchangeable states:
        // Open -> AuthorResponded -> ReviewerVerified -> Resolved
        // (ML-DC-FRS-1B-001 §3.3:251). §3.3:265 requires mandatory findings to
        // reach Resolved "via reviewer verification", so Resolved is only
        // reachable from ReviewerVerified. Without this the status could be set
        // from Open, closing a finding the author had never answered and that
        // nobody had verified - while still counting toward the gate that
        // releases the technical review.
        if (finding.Status != ReviewFindingStatus.ReviewerVerified)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewFindingResolveRequiresVerification,
                $"A review finding can only be resolved once it has been verified by the reviewer. " +
                $"Current status is {finding.Status}; it must be {ReviewFindingStatus.ReviewerVerified} " +
                $"(the author responds, the reviewer verifies, then the finding is resolved).",
                new Dictionary<string, string>
                {
                    ["status"] = finding.Status.ToString(),
                    ["requiredStatus"] = ReviewFindingStatus.ReviewerVerified.ToString()
                });

        var prevStatus = finding.Status.ToString();
        finding.ResolvedAt = _time.GetUtcNow().UtcDateTime;
        finding.ResolvedByUserId = userId;
        finding.Status = ReviewFindingStatus.Resolved;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        var changes = new List<AuditFieldChange>
        {
            new("Status", prevStatus, finding.Status.ToString())
        };

        await _audit.RecordUserEventAsync(
            actionCode: "ReviewFindingResolved",
            actionCategory: AuditActionCategory.Review,
            recordType: nameof(DocumentReviewFinding),
            documentMasterId: finding.DocumentReviewTask.DocumentRevision.DocumentMasterId,
            documentRevisionId: finding.DocumentReviewTask.DocumentRevisionId,
            reason: "Review finding marked as resolved",
            changes: changes,
            entityId: finding.Id.ToString(), cancellationToken: cancellationToken);

        return await GetFindingByIdAsync(finding.Id, cancellationToken: cancellationToken);
    }

    public Task<DocumentReviewTaskDto> DecideReviewAsync(int reviewTaskId, ReviewDecisionRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => DecideReviewCoreAsync(reviewTaskId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentReviewTaskDto> DecideReviewCoreAsync(int reviewTaskId, ReviewDecisionRequest request, int userId, CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfReviewTaskAsync(_db, reviewTaskId, cancellationToken);
        var task = await _db.DocumentReviewTasks
            .Include(t => t.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .FirstOrDefaultAsync(t => t.Id == reviewTaskId, cancellationToken);

        if (task == null)
            throw new KeyNotFoundException($"Document review task {reviewTaskId} not found.");

        DocumentGuards.EnsureNotVoid(task.DocumentRevision.DocumentMaster.RecordStatus);
        RecordVersion.EnsureCurrent(_db, task);

        if (task.Status != ReviewTaskStatus.Pending && task.Status != ReviewTaskStatus.InProgress)
            throw new BusinessRuleException(
                MessageCodes.DocumentReviewTaskCannotDecideInStatus,
                $"Cannot make a decision on review task in status {task.Status}.",
                new Dictionary<string, string> { ["status"] = task.Status.ToString() });

        // Hard Segregation of Duties: Author cannot decide/complete review of own revision (DC-URS-164, DC-URS-165)
        if (userId == task.DocumentRevision.CreatedByUserId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: The author cannot perform technical review of their own revision.");

        // Must be assigned reviewer or SectionHead
        var (isActive, role) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null)
            throw new UnauthorizedAccessException("User is inactive or not found.");

        if (userId != task.AssignedReviewerUserId && role != RoleType.SectionHead)
            throw new UnauthorizedAccessException("Only the assigned technical reviewer or document controller may complete this technical review.");

        if (!await _auth.CanPerformTechnicalReviewAsync(userId))
            throw new UnauthorizedAccessException("Your role does not hold the Documents.Review permission required to perform technical review.");

        if (request.Decision == ReviewDecision.CompleteReview)
        {
            // MANDATORY FINDINGS GATE ACROSS ALL CYCLES (DC-URS-071, DC-URS-1D-013):
            // Technical Review completion shall be blocked while mandatory review comments remain unresolved across any review cycle.
            var unresolvedMandatoryFindings = await _db.DocumentReviewFindings
                .Include(f => f.DocumentReviewTask)
                .Where(f => f.DocumentReviewTask.DocumentRevisionId == task.DocumentRevisionId &&
                            f.IsMandatory &&
                            f.Status != ReviewFindingStatus.Resolved)
                .ToListAsync(cancellationToken: cancellationToken);

            if (unresolvedMandatoryFindings.Any())
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentReviewCompleteHasUnresolvedMandatoryFindings,
                    $"Cannot complete technical review while {unresolvedMandatoryFindings.Count} mandatory review finding(s) remain unresolved.",
                    new Dictionary<string, string> { ["count"] = unresolvedMandatoryFindings.Count.ToString(CultureInfo.InvariantCulture) });
            }

            var prevStatus = task.Status.ToString();
            var prevRevStatus = task.DocumentRevision.RevisionStatus.ToString();

            task.Status = ReviewTaskStatus.Completed;
            task.Decision = ReviewDecision.CompleteReview;
            task.DecisionAt = _time.GetUtcNow().UtcDateTime;
            task.DecisionByUserId = userId;
            task.ReviewNotes = request.ReviewNotes?.Trim();

            // Advance revision to AwaitingApproval (DC-URS-073)
            task.DocumentRevision.RevisionStatus = DocumentRevisionStatus.AwaitingApproval;

            await _publisher.ResolveAsync($"DocumentTask:review:{task.Id}", ct: cancellationToken);

            _db.CurrentUserId = userId;
            await _db.SaveChangesAsync(cancellationToken);

            var changes = new List<AuditFieldChange>
            {
                new("TaskStatus", prevStatus, task.Status.ToString()),
                new("RevisionStatus", prevRevStatus, task.DocumentRevision.RevisionStatus.ToString()),
                new("Decision", null, task.Decision.ToString()),
                new("ReviewCycleNumber", null, task.ReviewCycleNumber.ToString())
            };

            await _audit.RecordUserEventAsync(
                actionCode: "TechnicalReviewCompleted",
                actionCategory: AuditActionCategory.Review,
                recordType: nameof(DocumentReviewTask),
                documentMasterId: task.DocumentRevision.DocumentMasterId,
                documentRevisionId: task.DocumentRevisionId,
                reason: $"Technical review completed. Notes: {task.ReviewNotes}",
                changes: changes,
                entityId: task.Id.ToString(), cancellationToken: cancellationToken);
        }
        else if (request.Decision == ReviewDecision.ReturnForCorrection)
        {
            var prevStatus = task.Status.ToString();
            var prevRevStatus = task.DocumentRevision.RevisionStatus.ToString();

            task.Status = ReviewTaskStatus.ReturnedForCorrection;
            task.Decision = ReviewDecision.ReturnForCorrection;
            task.DecisionAt = _time.GetUtcNow().UtcDateTime;
            task.DecisionByUserId = userId;
            task.ReviewNotes = request.ReviewNotes?.Trim();

            // Return revision to Draft status so author can make corrections (DC-URS-072, DC-URS-1D-010)
            task.DocumentRevision.RevisionStatus = DocumentRevisionStatus.Draft;

            await _publisher.ResolveAsync($"DocumentTask:review:{task.Id}", ct: cancellationToken);

            _db.CurrentUserId = userId;
            await _db.SaveChangesAsync(cancellationToken);

            var changes = new List<AuditFieldChange>
            {
                new("TaskStatus", prevStatus, task.Status.ToString()),
                new("RevisionStatus", prevRevStatus, task.DocumentRevision.RevisionStatus.ToString()),
                new("Decision", null, task.Decision.ToString()),
                new("ReviewCycleNumber", null, task.ReviewCycleNumber.ToString())
            };

            await _audit.RecordUserEventAsync(
                actionCode: "TechnicalReviewReturned",
                actionCategory: AuditActionCategory.Review,
                recordType: nameof(DocumentReviewTask),
                documentMasterId: task.DocumentRevision.DocumentMasterId,
                documentRevisionId: task.DocumentRevisionId,
                reason: $"Technical review returned for correction. Notes: {task.ReviewNotes}",
                changes: changes,
                entityId: task.Id.ToString(), cancellationToken: cancellationToken);
        }
        else
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentInvalidReviewDecision,
                "Invalid review decision.");
        }

        return await GetReviewTaskByIdAsync(task.Id, userId, cancellationToken: cancellationToken);
    }

    // A finding with the state its action depends on: not on a void document, and only in a revision state that
    // takes the action.
    private async Task<DocumentReviewFinding> LoadFindingForActionAsync(int findingId, bool answering, CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfFindingAsync(_db, findingId, cancellationToken);
        var finding = await _db.DocumentReviewFindings
            .Include(f => f.DocumentReviewTask)
                .ThenInclude(t => t.DocumentRevision)
                    .ThenInclude(r => r.DocumentMaster)
            .FirstOrDefaultAsync(f => f.Id == findingId, cancellationToken)
            ?? throw new KeyNotFoundException($"Review finding {findingId} not found.");

        var revision = finding.DocumentReviewTask.DocumentRevision;
        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        DocumentGuards.EnsureFindingState(revision.RevisionStatus, answering);
        return finding;
    }

    // Everyone who answered a finding of the revision that is not yet resolved, in any review round.
    internal static Task<List<int>> UnresolvedFindingAnswerersAsync(IMicroLimsDbContext db, int revisionId, CancellationToken cancellationToken) =>
        db.DocumentReviewFindings.AsNoTracking()
            .Where(f => f.DocumentReviewTask.DocumentRevisionId == revisionId
                        && f.Status != ReviewFindingStatus.Resolved && f.AuthorResponseByUserId != null)
            .Select(f => f.AuthorResponseByUserId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

    internal static BusinessRuleException AnsweredFindingRefusal(string fullName) =>
        new(MessageCodes.DocumentReviewerAnsweredFinding,
            $"{fullName} answered a finding of this revision that is not yet resolved and cannot be its reviewer. Choose another person, or have the finding resolved first.",
            new Dictionary<string, string> { ["fullName"] = fullName });

    private Task<bool> IsOpenRoundReviewerAsync(int revisionId, int userId, CancellationToken cancellationToken) =>
        _db.DocumentReviewTasks.AnyAsync(t =>
            t.DocumentRevisionId == revisionId &&
            t.AssignedReviewerUserId == userId &&
            (t.Status == ReviewTaskStatus.Pending || t.Status == ReviewTaskStatus.InProgress), cancellationToken);

    private static void EnsureDidNotAnswer(DocumentReviewFinding finding, int userId)
    {
        if (finding.AuthorResponseByUserId == userId)
            throw new UnauthorizedAccessException("Segregation of Duties Violation: Whoever answered a finding cannot verify, reopen or resolve it.");
    }

    private async Task<DocumentReviewFindingDto> GetFindingByIdAsync(int findingId, CancellationToken cancellationToken = default)
    {
        var f = await _db.DocumentReviewFindings
            .Include(x => x.CreatedByUser)
            .Include(x => x.AuthorResponseByUser)
            .Include(x => x.ReviewerVerifiedByUser)
            .Include(x => x.ResolvedByUser)
            .Include(x => x.RevisionFile)
            .Include(x => x.DocumentReviewTask)
            .AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == findingId, cancellationToken: cancellationToken);

        if (f == null)
            throw new KeyNotFoundException($"Finding {findingId} not found.");

        return MapToFindingDto(f);
    }

    // A review answer carries the findings of every round of its revision, so a finding raised before a return
    // can still be answered, verified and resolved.
    private async Task<List<DocumentReviewTaskDto>> MapWithRevisionFindingsAsync(IReadOnlyList<DocumentReviewTask> tasks,
        List<DocumentReviewFinding>? loaded = null, CancellationToken cancellationToken = default)
    {
        var revisionIds = tasks.Select(t => t.DocumentRevisionId).Distinct().ToList();
        var findings = await _db.DocumentReviewFindings
            .Include(f => f.CreatedByUser)
            .Include(f => f.AuthorResponseByUser)
            .Include(f => f.ReviewerVerifiedByUser)
            .Include(f => f.ResolvedByUser)
            .Include(f => f.DocumentReviewTask)
            .Where(f => revisionIds.Contains(f.DocumentReviewTask.DocumentRevisionId))
            .OrderBy(f => f.DocumentReviewTask.ReviewCycleNumber).ThenBy(f => f.PageNumber).ThenBy(f => f.SectionNumber).ThenBy(f => f.Id)
            .AsNoTracking()
            .ToListAsync(cancellationToken: cancellationToken);
        loaded?.AddRange(findings);
        var byRevision = findings.ToLookup(f => f.DocumentReviewTask.DocumentRevisionId);
        return tasks.Select(t => MapToTaskDto(t, byRevision[t.DocumentRevisionId].ToList())).ToList();
    }

    private static DocumentReviewTaskDto MapToTaskDto(DocumentReviewTask t, IReadOnlyList<DocumentReviewFinding> findings)
    {
        return new DocumentReviewTaskDto
        {
            Id = t.Id,
            DocumentMasterId = t.DocumentRevision.DocumentMasterId,
            MicroLimsDocumentId = t.DocumentRevision.DocumentMaster.MicroLimsDocumentId,
            CompanyDocumentCode = t.DocumentRevision.DocumentMaster.CompanyDocumentCode,
            DocumentTitle = t.DocumentRevision.DocumentMaster.Title,
            DocumentRevisionId = t.DocumentRevisionId,
            RevisionNumber = t.DocumentRevision.RevisionNumber,
            RevisionStatus = t.DocumentRevision.RevisionStatus,
            AssignedReviewerUserId = t.AssignedReviewerUserId,
            AssignedReviewerUsername = t.AssignedReviewerUser?.Username ?? string.Empty,
            AssignedReviewerFullName = t.AssignedReviewerUser?.FullName ?? string.Empty,
            AssignedByUserId = t.AssignedByUserId,
            AssignedByUsername = t.AssignedByUser?.Username ?? string.Empty,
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
            TotalFindingsCount = findings.Count,
            OpenMandatoryFindingsCount = findings.Count(f => f.IsMandatory && f.Status != ReviewFindingStatus.Resolved),
            Findings = findings.Select(MapToFindingDto).ToList(),
            Version = t.Version
        };
    }

    private static DocumentReviewFindingDto MapToFindingDto(DocumentReviewFinding f)
    {
        return new DocumentReviewFindingDto
        {
            Id = f.Id,
            DocumentReviewTaskId = f.DocumentReviewTaskId,
            ReviewCycleNumber = f.DocumentReviewTask?.ReviewCycleNumber ?? 0,
            CreatedByUserId = f.CreatedByUserId,
            CreatedByUsername = f.CreatedByUser?.Username ?? string.Empty,
            CreatedByFullName = f.CreatedByUser?.FullName ?? string.Empty,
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
            AuthorResponseUsername = f.AuthorResponseByUser?.Username,
            ReviewerVerificationNotes = f.ReviewerVerificationNotes,
            ReviewerVerifiedAt = f.ReviewerVerifiedAt,
            ReviewerVerifiedUsername = f.ReviewerVerifiedByUser?.Username,
            ResolvedAt = f.ResolvedAt,
            ResolvedByUsername = f.ResolvedByUser?.Username
        };
    }
}
