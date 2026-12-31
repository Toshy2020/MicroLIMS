using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Helpers;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentRevisionService : IDocumentRevisionService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _auditEventService;
    private readonly IDocumentAuthorizationService _authService;
    private readonly TimeProvider _time;

    public DocumentRevisionService(
        IMicroLimsDbContext db,
        IAuditEventService auditEventService,
        IDocumentAuthorizationService authService,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _auditEventService = auditEventService;
        _authService = authService;
    }

    public async Task<ProposeNextRevisionResponse> ProposeNextRevisionAsync(int documentMasterId, RevisionType revisionType, int userId, CancellationToken cancellationToken = default)
    {
        var master = await _db.DocumentMasters
            .Include(d => d.Revisions)
            .FirstOrDefaultAsync(d => d.Id == documentMasterId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {documentMasterId} not found.");

        if (master.RecordStatus == DocumentRecordStatus.Void)
            throw new BusinessRuleException(
                MessageCodes.DocumentVoidedCannotProposeRevision,
                "Cannot propose revision for a voided document.");

        var effectiveRev = DocumentLifecycle.EffectiveOf(master.Revisions);

        if (effectiveRev == null)
            throw new BusinessRuleException(
                MessageCodes.DocumentNoEffectiveRevisionCannotPropose,
                "Cannot propose a revision: Document Master has no currently effective revision.");

        var proposed = ComputeNextRevisionNumber(effectiveRev.RevisionNumber, revisionType);

        return new ProposeNextRevisionResponse(proposed, revisionType, effectiveRev.RevisionNumber);
    }

    public Task<DocumentRevisionDto> CreateRevisionFromEffectiveAsync(int documentMasterId, CreateRevisionRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => CreateRevisionFromEffectiveCoreAsync(documentMasterId, request, userId, cancellationToken), cancellationToken);

    private async Task<DocumentRevisionDto> CreateRevisionFromEffectiveCoreAsync(int documentMasterId, CreateRevisionRequest request, int userId, CancellationToken cancellationToken)
    {
        // 1. Authorization: Document Owner, assigned Author, or Document Controller
        var canEdit = await _authService.CanCreateRevisionAsync(documentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You are not authorized to create revisions for this document (requires the Documents.RevisionCreate permission and document ownership, authorship or Document Controller role).");

        await DocumentGuards.LockMasterAsync(_db, documentMasterId, cancellationToken);
        var master = await _db.DocumentMasters
            .Include(d => d.Revisions)
            .FirstOrDefaultAsync(d => d.Id == documentMasterId, cancellationToken)
            ?? throw new KeyNotFoundException($"Document Master {documentMasterId} not found.");

        if (master.RecordStatus == DocumentRecordStatus.Void)
            throw new BusinessRuleException(
                MessageCodes.DocumentVoidedCannotCreateRevision,
                "Cannot create a revision for a voided document.");

        // 2. Precondition: Master must have an effective revision
        var effectiveRev = DocumentLifecycle.EffectiveOf(master.Revisions);

        if (effectiveRev == null)
            throw new BusinessRuleException(
                MessageCodes.DocumentNoEffectiveRevisionCannotCreate,
                "Cannot create a new revision from an effective document because this document has no effective revision.");

        // 3. Precondition: No revision currently in Draft, InReview, or AwaitingApproval
        var hasActiveWorkflowRevision = master.Revisions.Any(r =>
            r.RevisionStatus == DocumentRevisionStatus.Draft ||
            r.RevisionStatus == DocumentRevisionStatus.InReview ||
            r.RevisionStatus == DocumentRevisionStatus.AwaitingApproval);

        if (hasActiveWorkflowRevision)
            throw new BusinessRuleException(
                MessageCodes.DocumentActiveWorkflowRevisionExists,
                "Cannot create a new revision while another revision is currently in draft or review/approval workflow.");

        // One new revision at a time: an approved one still waiting for its effective date counts.
        var scheduled = master.Revisions.FirstOrDefault(r => r.RevisionStatus == DocumentRevisionStatus.FutureEffective);
        if (scheduled is not null)
            throw new BusinessRuleException(
                MessageCodes.DocumentScheduledRevisionExists,
                $"Revision {scheduled.RevisionNumber} is approved and waiting for its effective date. A new revision can be created after it takes effect.",
                new Dictionary<string, string> { ["revisionNumber"] = scheduled.RevisionNumber });

        // The periodic review named as the origin must be this document's, concluded with Revision Required, and not
        // used by another revision yet (a cancelled one did not use it).
        PeriodicReviewTask? originatingReview = null;
        if (request.OriginatingPeriodicReviewTaskId is int reviewId)
        {
            originatingReview = await _db.PeriodicReviewTasks
                .Include(t => t.Findings)
                .FirstOrDefaultAsync(t => t.Id == reviewId, cancellationToken: cancellationToken);
            if (originatingReview is null ||
                originatingReview.DocumentMasterId != master.Id ||
                originatingReview.Status != PeriodicReviewTaskStatus.Completed ||
                originatingReview.Outcome != PeriodicReviewOutcome.RevisionRequired ||
                master.Revisions.Any(r => r.OriginatingPeriodicReviewTaskId == reviewId && r.RevisionStatus != DocumentRevisionStatus.Cancelled))
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentPeriodicReviewLinkInvalid,
                    "This periodic review cannot start a new revision: it must belong to this document, be completed with the outcome Revision Required and not be used already.");
            }
        }

        // 4. Mandatory Change Reason validation (>= 10 chars)
        if (string.IsNullOrWhiteSpace(request.ReasonForRevision) || request.ReasonForRevision.Trim().Length < 10)
            throw new ArgumentException("Reason for Revision is mandatory and must contain at least 10 characters.", nameof(request.ReasonForRevision));

        if (!string.IsNullOrWhiteSpace(request.ChangeSummary) && request.ChangeSummary.Trim().Length < 10)
            throw new ArgumentException("Change Summary, if provided, must contain at least 10 characters.", nameof(request.ChangeSummary));

        // 5. Revision Number calculation & override verification
        var proposedNumber = ComputeNextRevisionNumber(effectiveRev.RevisionNumber, request.RevisionType);
        string finalRevisionNumber = proposedNumber;
        bool isOverridden = false;

        if (!string.IsNullOrWhiteSpace(request.CustomRevisionNumber) &&
            !string.Equals(request.CustomRevisionNumber.Trim(), proposedNumber, StringComparison.OrdinalIgnoreCase))
        {
            var user = await _db.Users.Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == userId, cancellationToken: cancellationToken)
                ?? throw new KeyNotFoundException($"User {userId} not found.");

            // Document Controller (SectionHead) only. ML-DC-FRS-1B-001 §3.2:184
            // permits the override only for Document Controller (SectionHead).
            // FRS-1A permission matrix records System Administrator as No for Override Revision Number;
            // disallow SystemAdministrator here to enforce zero-administrative-exemption (DC-URS-166, BR-013).
            if (user.Role?.Type != RoleType.SectionHead)
            {
                throw new UnauthorizedAccessException("Only Document Controllers are authorized to override the proposed revision number.");
            }

            var trimmedCustom = request.CustomRevisionNumber.Trim();
            if (!Regex.IsMatch(trimmedCustom, @"^[a-zA-Z0-9\.\-_]{1,20}$"))
            {
                throw new ArgumentException("Custom revision number must be 1-20 alphanumeric characters, dots, hyphens, or underscores.", nameof(request.CustomRevisionNumber));
            }

            finalRevisionNumber = trimmedCustom;
            isOverridden = true;
        }

        // 6. Uniqueness check across all revisions of this master
        var duplicateExists = master.Revisions.Any(r =>
            string.Equals(r.RevisionNumber, finalRevisionNumber, StringComparison.OrdinalIgnoreCase));

        if (duplicateExists)
            throw new BusinessRuleException(
                MessageCodes.DocumentRevisionNumberAlreadyExists,
                $"Revision number '{finalRevisionNumber}' already exists for this document.",
                new Dictionary<string, string> { ["revisionNumber"] = finalRevisionNumber });

        // 7. Sequence Allocation
        var maxSequence = master.Revisions.Any() ? master.Revisions.Max(r => r.RevisionSequence) : 0;
        var nextSequence = maxSequence + 1;

        // 8. Create new DocumentRevision in status Draft
        var newRevision = new DocumentRevision
        {
            DocumentMasterId = master.Id,
            RevisionNumber = finalRevisionNumber,
            RevisionSequence = nextSequence,
            RevisionStatus = DocumentRevisionStatus.Draft,
            RevisionType = request.RevisionType,
            ReasonForRevision = request.ReasonForRevision.Trim(),
            ChangeSummary = request.ChangeSummary?.Trim(),
            ChangeReference = request.ChangeReference?.Trim(),
            OriginatingPeriodicReviewTaskId = request.OriginatingPeriodicReviewTaskId,
            CreatedByUserId = userId,
            CreatedAt = _time.GetUtcNow().UtcDateTime,
            ReviewCycleMonths = effectiveRev.ReviewCycleMonths,
            RecordOrigin = RecordOrigin.Native
        };

        _db.DocumentRevisions.Add(newRevision);

        // FS-1b-051: the review's open notes become change items of the draft, still to be addressed.
        var openNotes = originatingReview?.Findings
            .Where(f => f.Status == PeriodicReviewFindingStatus.Open)
            .OrderBy(f => f.Id)
            .ToList() ?? new List<PeriodicReviewFinding>();
        foreach (var note in openNotes)
        {
            var section = note.SectionNumber?.Trim();
            if (string.IsNullOrEmpty(section))
                section = note.PageNumber is int page ? $"Page {page}" : "General";
            _db.RevisionChangeItems.Add(new RevisionChangeItem
            {
                DocumentRevision = newRevision,
                SectionNumber = section.Length > 50 ? section[..50] : section,
                SectionTitle = "Periodic review note",
                DescriptionOfChange = note.NoteText,
                ChangeRationale = $"Raised in periodic review #{originatingReview!.Id}.",
                ChangeCategory = "Modification",
                Status = RevisionChangeItemStatus.Draft,
                OriginatingPeriodicReviewFindingId = note.Id,
                CreatedByUserId = userId,
                CreatedAt = newRevision.CreatedAt
            });
        }

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken);

        // 9. Semantic Audit Logging
        await _auditEventService.RecordUserEventAsync(
            actionCode: "DocumentRevisionCreated",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(DocumentRevision),
            documentMasterId: master.Id,
            documentRevisionId: newRevision.Id,
            reason: newRevision.ReasonForRevision,
            entityId: newRevision.Id.ToString(),
            changes: new[]
            {
                new AuditFieldChange("RevisionNumber", null, newRevision.RevisionNumber),
                new AuditFieldChange("RevisionStatus", null, newRevision.RevisionStatus.ToString()),
                new AuditFieldChange("RevisionType", null, newRevision.RevisionType.ToString()),
                new AuditFieldChange("DocumentMasterId", null, master.Id.ToString()),
                new AuditFieldChange("MicroLimsDocumentId", null, master.MicroLimsDocumentId),
                new AuditFieldChange("CompanyDocumentCode", null, master.CompanyDocumentCode)
            }, cancellationToken: cancellationToken
        );

        if (isOverridden)
        {
            await _auditEventService.RecordUserEventAsync(
                actionCode: "RevisionNumberOverridden",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(DocumentRevision),
                documentMasterId: master.Id,
                documentRevisionId: newRevision.Id,
                reason: $"Revision number manually overridden from '{proposedNumber}' to '{finalRevisionNumber}'",
                entityId: newRevision.Id.ToString(),
                changes: new[]
                {
                    new AuditFieldChange("ProposedRevisionNumber", null, proposedNumber),
                    new AuditFieldChange("FinalRevisionNumber", null, finalRevisionNumber)
                }, cancellationToken: cancellationToken
            );
        }

        if (originatingReview is not null)
        {
            await _auditEventService.RecordUserEventAsync(
                actionCode: "RevisionCreatedFromPeriodicReview",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(DocumentRevision),
                documentMasterId: master.Id,
                documentRevisionId: newRevision.Id,
                reason: $"Created from periodic review #{originatingReview.Id}",
                entityId: newRevision.Id.ToString(),
                changes: new[]
                {
                    new AuditFieldChange("OriginatingPeriodicReviewTaskId", null, originatingReview.Id.ToString()),
                    new AuditFieldChange("CopiedNotes", null, openNotes.Count.ToString(CultureInfo.InvariantCulture))
                }, cancellationToken: cancellationToken);
        }

        return await MapRevisionDtoAsync(newRevision.Id);
    }

    // Refuses a reader who may not see the revision; a missing revision keeps the caller's own answer.
    private async Task EnsureCanReadAsync(int revisionId, int userId, CancellationToken cancellationToken = default)
    {
        if (await _db.DocumentRevisions.AsNoTracking().AnyAsync(r => r.Id == revisionId, cancellationToken: cancellationToken) &&
            !await _authService.CanReadRevisionAsync(revisionId, userId, cancellationToken: cancellationToken))
            throw new UnauthorizedAccessException("You do not have permission to read this document revision.");
    }

    public async Task<DocumentRevisionDto> GetRevisionDetailsAsync(int revisionId, int userId, CancellationToken cancellationToken = default)
    {
        await EnsureCanReadAsync(revisionId, userId, cancellationToken: cancellationToken);
        return await MapRevisionDtoAsync(revisionId);
    }

    public Task<RevisionChangeItemDto> AddChangeItemAsync(int revisionId, AddChangeItemRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => AddChangeItemCoreAsync(revisionId, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<RevisionChangeItemDto> AddChangeItemCoreAsync(int revisionId, AddChangeItemRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);

        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Revision {revisionId} not found.");

        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentChangeItemsOnlyAddInDraft,
                "Change items can only be added while the revision is in Draft status.");

        var canEdit = await _authService.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to modify change items for this draft.");

        if (string.IsNullOrWhiteSpace(request.SectionNumber))
            throw new ArgumentException("Section Number is required.", nameof(request.SectionNumber));

        if (string.IsNullOrWhiteSpace(request.SectionTitle))
            throw new ArgumentException("Section Title is required.", nameof(request.SectionTitle));

        if (string.IsNullOrWhiteSpace(request.DescriptionOfChange))
            throw new ArgumentException("Description of Change is required.", nameof(request.DescriptionOfChange));

        if (string.IsNullOrWhiteSpace(request.ChangeRationale))
            throw new ArgumentException("Change Rationale is required.", nameof(request.ChangeRationale));

        if (string.IsNullOrWhiteSpace(request.ChangeCategory))
            throw new ArgumentException("Change Category is required.", nameof(request.ChangeCategory));

        var item = new RevisionChangeItem
        {
            DocumentRevisionId = revisionId,
            SectionNumber = request.SectionNumber.Trim(),
            SectionTitle = request.SectionTitle.Trim(),
            DescriptionOfChange = request.DescriptionOfChange.Trim(),
            ChangeRationale = request.ChangeRationale.Trim(),
            ChangeCategory = request.ChangeCategory.Trim(),
            Status = request.Status ?? RevisionChangeItemStatus.Draft,
            OriginatingReviewFindingId = request.OriginatingReviewFindingId,
            CreatedByUserId = userId,
            CreatedAt = _time.GetUtcNow().UtcDateTime
        };

        _db.RevisionChangeItems.Add(item);
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        var user = await _db.Users.FindAsync(new object[] { userId }, cancellationToken);
        await _auditEventService.RecordUserEventAsync(
            actionCode: "RevisionChangeItemAdded",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionChangeItem),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revisionId,
            reason: $"Added change item for section {item.SectionNumber}",
            entityId: item.Id.ToString(),
            changes: new[]
            {
                new AuditFieldChange("SectionNumber", null, item.SectionNumber),
                new AuditFieldChange("DescriptionOfChange", null, item.DescriptionOfChange),
                new AuditFieldChange("ChangeCategory", null, item.ChangeCategory)
            }, cancellationToken: cancellationToken
        );

        return DocumentDtoMapper.MapChangeItem(item, user?.Username ?? "", user?.FullName ?? "");
    }

    public Task<RevisionChangeItemDto> UpdateChangeItemAsync(int changeItemId, UpdateChangeItemRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => UpdateChangeItemCoreAsync(changeItemId, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<RevisionChangeItemDto> UpdateChangeItemCoreAsync(int changeItemId, UpdateChangeItemRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterOfChangeItemAsync(_db, changeItemId, cancellationToken);

        var item = await _db.RevisionChangeItems
            .Include(c => c.DocumentRevision)
            .ThenInclude(r => r.DocumentMaster)
            .Include(c => c.CreatedByUser)
            .FirstOrDefaultAsync(c => c.Id == changeItemId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Revision Change Item {changeItemId} not found.");
        DocumentGuards.EnsureNotVoid(item.DocumentRevision.DocumentMaster.RecordStatus);
        RecordVersion.EnsureCurrent(_db, item);

        if (item.DocumentRevision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentChangeItemsOnlyModifyInDraft,
                "Change items can only be modified while the revision is in Draft status.");

        var canEdit = await _authService.CanEditDraftMetadataAsync(item.DocumentRevision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to modify change items for this draft.");

        item.SectionNumber = request.SectionNumber.Trim();
        item.SectionTitle = request.SectionTitle.Trim();
        item.DescriptionOfChange = request.DescriptionOfChange.Trim();
        item.ChangeRationale = request.ChangeRationale.Trim();
        item.ChangeCategory = request.ChangeCategory.Trim();
        item.Status = request.Status;
        item.ModifiedAt = _time.GetUtcNow().UtcDateTime;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        await _auditEventService.RecordUserEventAsync(
            actionCode: "RevisionChangeItemUpdated",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionChangeItem),
            documentMasterId: item.DocumentRevision.DocumentMasterId,
            documentRevisionId: item.DocumentRevisionId,
            reason: $"Updated change item {item.Id}",
            entityId: item.Id.ToString(),
            changes: new[]
            {
                new AuditFieldChange("SectionNumber", null, item.SectionNumber),
                new AuditFieldChange("Status", null, item.Status.ToString())
            }, cancellationToken: cancellationToken
        );

        return DocumentDtoMapper.MapChangeItem(item, item.CreatedByUser?.Username ?? "", item.CreatedByUser?.FullName ?? "");
    }

    // Deactivates a change item instead of deleting it. DC-URS-184 forbids
    // permanent deletion of any controlled document, revision, workflow,
    // training, assessment or audit record, and BR-015 states controlled
    // records are never deleted - records created in error are cancelled or
    // voided with a recorded reason and remain retrievable. This previously
    // called _db.RevisionChangeItems.Remove(item), which destroyed the record;
    // the audit event survived but the thing it described did not.
    public Task DeactivateChangeItemAsync(int changeItemId, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => DeactivateChangeItemCoreAsync(changeItemId, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task DeactivateChangeItemCoreAsync(int changeItemId, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterOfChangeItemAsync(_db, changeItemId, cancellationToken);

        var item = await _db.RevisionChangeItems
            .Include(c => c.DocumentRevision)
                .ThenInclude(r => r.DocumentMaster)
            .FirstOrDefaultAsync(c => c.Id == changeItemId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Revision Change Item {changeItemId} not found.");

        DocumentGuards.EnsureNotVoid(item.DocumentRevision.DocumentMaster.RecordStatus);
        if (item.DocumentRevision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentChangeItemsOnlyRemoveInDraft,
                "Change items can only be removed while the revision is in Draft status.");

        var canEdit = await _authService.CanEditDraftMetadataAsync(item.DocumentRevision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to remove change items for this draft.");

        if (!item.IsActive)
            throw new BusinessRuleException(
                MessageCodes.DocumentChangeItemAlreadyRemoved,
                "Change item has already been removed.");

        item.IsActive = false;
        item.ModifiedAt = _time.GetUtcNow().UtcDateTime;
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        await _auditEventService.RecordUserEventAsync(
            actionCode: "RevisionChangeItemDeactivated",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionChangeItem),
            documentMasterId: item.DocumentRevision.DocumentMasterId,
            documentRevisionId: item.DocumentRevisionId,
            changes: new List<AuditFieldChange> { new("IsActive", "true", "false") },
            reason: $"Removed change item for section {item.SectionNumber}",
            entityId: changeItemId.ToString(), cancellationToken: cancellationToken
        );
    }

    public async Task<IReadOnlyList<RevisionChangeItemDto>> GetChangeItemsAsync(int revisionId, int userId, CancellationToken cancellationToken = default)
    {
        await EnsureCanReadAsync(revisionId, userId, cancellationToken: cancellationToken);

        // Deactivated items are retained as records but excluded from the
        // active working list (FS-1a-173).
        var items = await _db.RevisionChangeItems
            .Include(c => c.CreatedByUser)
            .Where(c => c.DocumentRevisionId == revisionId && c.IsActive)
            .OrderBy(c => c.SectionNumber)
            .ToListAsync(cancellationToken: cancellationToken);

        return items.Select(i => DocumentDtoMapper.MapChangeItem(i, i.CreatedByUser?.Username ?? "", i.CreatedByUser?.FullName ?? "")).ToList();
    }

    public Task<RevisionChangeItemDto> ConvertFindingToChangeItemAsync(int revisionId, int findingId, ConvertFindingRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => ConvertFindingToChangeItemCoreAsync(revisionId, findingId, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<RevisionChangeItemDto> ConvertFindingToChangeItemCoreAsync(int revisionId, int findingId, ConvertFindingRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);

        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Revision {revisionId} not found.");

        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentFindingsOnlyTransferInDraft,
                "Cannot transfer findings to a revision that is not in Draft status.");

        var canEdit = await _authService.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to convert findings for this draft.");

        // Only a finding of this document: one from another document is answered like an unknown one.
        var finding = await _db.DocumentReviewFindings
            .FirstOrDefaultAsync(f => f.Id == findingId
                && f.DocumentReviewTask.DocumentRevision.DocumentMasterId == revision.DocumentMasterId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Review Finding {findingId} not found.");

        var item = new RevisionChangeItem
        {
            DocumentRevisionId = revisionId,
            SectionNumber = finding.SectionNumber ?? (finding.PageNumber.HasValue ? $"Page {finding.PageNumber}" : "General"),
            SectionTitle = request.SectionTitle.Trim(),
            DescriptionOfChange = finding.CommentText,
            ChangeRationale = request.ChangeRationale.Trim(),
            ChangeCategory = request.ChangeCategory.Trim(),
            Status = RevisionChangeItemStatus.Draft,
            OriginatingReviewFindingId = finding.Id,
            CreatedByUserId = userId,
            CreatedAt = _time.GetUtcNow().UtcDateTime
        };

        _db.RevisionChangeItems.Add(item);
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        var user = await _db.Users.FindAsync(new object[] { userId }, cancellationToken);
        await _auditEventService.RecordUserEventAsync(
            actionCode: "ReviewFindingConvertedToChangeItem",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionChangeItem),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revisionId,
            reason: $"Transferred review finding #{finding.Id} to structured revision change item",
            entityId: item.Id.ToString(),
            changes: new[]
            {
                new AuditFieldChange("OriginatingReviewFindingId", null, finding.Id.ToString()),
                new AuditFieldChange("SectionNumber", null, item.SectionNumber)
            }, cancellationToken: cancellationToken
        );

        return DocumentDtoMapper.MapChangeItem(item, user?.Username ?? "", user?.FullName ?? "");
    }

    public Task<RevisionImpactAssessmentDto> SaveImpactAssessmentAsync(int revisionId, SaveImpactAssessmentRequest request, int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => SaveImpactAssessmentCoreAsync(revisionId, request, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<RevisionImpactAssessmentDto> SaveImpactAssessmentCoreAsync(int revisionId, SaveImpactAssessmentRequest request, int userId, CancellationToken cancellationToken = default)
    {
        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);

        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
            .Include(r => r.ImpactAssessment)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Revision {revisionId} not found.");

        DocumentGuards.EnsureNotVoid(revision.DocumentMaster.RecordStatus);
        RecordVersion.EnsureCurrent(_db, revision);
        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
            throw new BusinessRuleException(
                MessageCodes.DocumentImpactAssessmentOnlyInDraft,
                "Impact assessment can only be saved or modified while the revision is in Draft status.");

        var canEdit = await _authService.CanEditDraftMetadataAsync(revision.DocumentMasterId, userId);
        if (!canEdit)
            throw new UnauthorizedAccessException("You do not have permission to modify impact assessment for this draft.");

        var answers = new (bool? Answer, string? Details, string Category)[]
        {
            (request.ProcedureOrMethodImpact, request.ProcedureOrMethodDetails, "Procedure / Method"),
            (request.TrainingImpact, request.TrainingDetails, "Training"),
            (request.FormsOrTemplatesImpact, request.FormsOrTemplatesDetails, "Forms / Templates"),
            (request.SpecificationsImpact, request.SpecificationsDetails, "Specifications"),
            (request.EquipmentImpact, request.EquipmentDetails, "Equipment"),
            (request.MaterialsOrMediaImpact, request.MaterialsOrMediaDetails, "Materials / Media"),
            (request.ValidationImpact, request.ValidationDetails, "Validation"),
            (request.RegulatoryCommitmentImpact, request.RegulatoryCommitmentDetails, "Regulatory Commitment"),
            (request.RelatedDocumentsImpact, request.RelatedDocumentsDetails, "Related Documents")
        };

        // Every question is answered Yes or No by a person; the server never fills one in.
        var unanswered = answers.Where(a => a.Answer == null).Select(a => a.Category).ToList();
        if (unanswered.Count > 0)
        {
            var names = string.Join(", ", unanswered);
            throw new BusinessRuleException(
                MessageCodes.DocumentImpactAssessmentUnanswered,
                $"Every impact assessment question needs a Yes or No answer. Not answered: {names}.",
                new Dictionary<string, string> { ["questions"] = names });
        }

        // Validation: For every category marked true, details must be provided (>= 5 chars)
        foreach (var (answer, details, category) in answers)
            ValidateImpactDetails(answer!.Value, details, category);

        var assessment = revision.ImpactAssessment;
        bool isNew = false;
        if (assessment == null)
        {
            assessment = new RevisionImpactAssessment
            {
                DocumentRevisionId = revisionId
            };
            _db.RevisionImpactAssessments.Add(assessment);
            isNew = true;
        }

        assessment.ProcedureOrMethodImpact = request.ProcedureOrMethodImpact!.Value;
        assessment.ProcedureOrMethodDetails = request.ProcedureOrMethodDetails?.Trim();

        assessment.TrainingImpact = request.TrainingImpact!.Value;
        assessment.TrainingDetails = request.TrainingDetails?.Trim();

        assessment.FormsOrTemplatesImpact = request.FormsOrTemplatesImpact!.Value;
        assessment.FormsOrTemplatesDetails = request.FormsOrTemplatesDetails?.Trim();

        assessment.SpecificationsImpact = request.SpecificationsImpact!.Value;
        assessment.SpecificationsDetails = request.SpecificationsDetails?.Trim();

        assessment.EquipmentImpact = request.EquipmentImpact!.Value;
        assessment.EquipmentDetails = request.EquipmentDetails?.Trim();

        assessment.MaterialsOrMediaImpact = request.MaterialsOrMediaImpact!.Value;
        assessment.MaterialsOrMediaDetails = request.MaterialsOrMediaDetails?.Trim();

        assessment.ValidationImpact = request.ValidationImpact!.Value;
        assessment.ValidationDetails = request.ValidationDetails?.Trim();

        assessment.RegulatoryCommitmentImpact = request.RegulatoryCommitmentImpact!.Value;
        assessment.RegulatoryCommitmentDetails = request.RegulatoryCommitmentDetails?.Trim();

        assessment.RelatedDocumentsImpact = request.RelatedDocumentsImpact!.Value;
        assessment.RelatedDocumentsDetails = request.RelatedDocumentsDetails?.Trim();

        assessment.IsComplete = true;
        assessment.CompletedByUserId = userId;
        assessment.CompletedAt = _time.GetUtcNow().UtcDateTime;

        // The answers are part of the revision: its row version moves, so a window loaded before this save is stale.
        _db.Entry(revision).Property(r => r.RevisionStatus).IsModified = true;

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(cancellationToken: cancellationToken);

        var user = await _db.Users.FindAsync(new object[] { userId }, cancellationToken);
        await _auditEventService.RecordUserEventAsync(
            actionCode: "RevisionImpactAssessmentSaved",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionImpactAssessment),
            documentMasterId: revision.DocumentMasterId,
            documentRevisionId: revisionId,
            reason: isNew ? "Completed initial Revision Impact Assessment" : "Updated Revision Impact Assessment",
            entityId: assessment.Id.ToString(),
            changes: new[]
            {
                new AuditFieldChange("IsComplete", null, "true"),
                new AuditFieldChange("CompletedByUserId", null, userId.ToString())
            }, cancellationToken: cancellationToken
        );

        return DocumentDtoMapper.MapImpact(assessment, user?.Username ?? "", user?.FullName ?? "");
    }

    public async Task<RevisionImpactAssessmentDto?> GetImpactAssessmentAsync(int revisionId, int userId, CancellationToken cancellationToken = default)
    {
        await EnsureCanReadAsync(revisionId, userId, cancellationToken: cancellationToken);

        var assessment = await _db.RevisionImpactAssessments
            .Include(a => a.CompletedByUser)
            .FirstOrDefaultAsync(a => a.DocumentRevisionId == revisionId, cancellationToken: cancellationToken);

        if (assessment == null) return null;

        return DocumentDtoMapper.MapImpact(assessment, assessment.CompletedByUser?.Username ?? "", assessment.CompletedByUser?.FullName ?? "");
    }

    // ---- Internal Helpers ----

    private static void ValidateImpactDetails(bool hasImpact, string? details, string categoryName)
    {
        if (hasImpact && (string.IsNullOrWhiteSpace(details) || details.Trim().Length < 5))
        {
            throw new ArgumentException($"Details are required for '{categoryName}' impact and must contain at least 5 characters.", nameof(details));
        }
    }

    private static string ComputeNextRevisionNumber(string currentRevisionNumber, RevisionType type)
    {
        if (string.IsNullOrWhiteSpace(currentRevisionNumber))
            return type == RevisionType.Minor ? "01.1" : "02";

        var trimmed = currentRevisionNumber.Trim();
        var dotIndex = trimmed.IndexOf('.');

        if (type == RevisionType.Major)
        {
            string majorStr = dotIndex >= 0 ? trimmed.Substring(0, dotIndex) : trimmed;
            if (int.TryParse(majorStr, out int majorInt))
            {
                int nextMajor = majorInt + 1;
                return majorStr.Length >= 2 && nextMajor < 100 ? nextMajor.ToString("D2") : nextMajor.ToString();
            }
            return $"{trimmed}.1";
        }
        else // Minor
        {
            if (dotIndex >= 0)
            {
                string majorStr = trimmed.Substring(0, dotIndex);
                string minorStr = trimmed.Substring(dotIndex + 1);
                if (int.TryParse(minorStr, out int minorInt))
                {
                    int nextMinor = minorInt + 1;
                    return $"{majorStr}.{nextMinor}";
                }
                return $"{trimmed}.1";
            }
            else
            {
                return $"{trimmed}.1";
            }
        }
    }

    private async Task<DocumentRevisionDto> MapRevisionDtoAsync(int revisionId)
    {
        var r = await _db.DocumentRevisions
            .Include(r => r.CreatedByUser)
            .Include(r => r.CancelledByUser)
            .Include(r => r.Files)
            .ThenInclude(f => f.UploadedByUser)
            .Include(r => r.DocumentMaster)
            .FirstOrDefaultAsync(r => r.Id == revisionId)
            ?? throw new KeyNotFoundException($"Revision {revisionId} not found.");

        return DocumentDtoMapper.MapRevision(r);
    }
}
