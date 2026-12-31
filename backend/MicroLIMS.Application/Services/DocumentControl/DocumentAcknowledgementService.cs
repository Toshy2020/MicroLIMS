using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Helpers;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentAcknowledgementService : IDocumentAcknowledgementService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILogger<DocumentAcknowledgementService> _logger;

    public const string DefaultAcknowledgementStatement =
        "I confirm that I have read, understood, and agree to adhere to the contents of this controlled document revision.";
    private readonly TimeProvider _time;

    public DocumentAcknowledgementService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        ILogger<DocumentAcknowledgementService> logger,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _audit = audit;
        _logger = logger;
    }

    public async Task<AcknowledgementPresentationDto> PresentAcknowledgementContextAsync(
        int assignmentId,
        int actingUserId,
        CancellationToken cancellationToken = default)
    {
        var assignment = await _db.DocumentTrainingAssignments
            .Include(a => a.DocumentMaster)
            .Include(a => a.DocumentRevision)
                .ThenInclude(r => r.Files)
            .Include(a => a.AssignedUser)
            .FirstOrDefaultAsync(a => a.Id == assignmentId, cancellationToken);

        if (assignment == null)
            throw new KeyNotFoundException($"Training assignment {assignmentId} not found.");

        await EnsureOwnOrTrainingViewerAsync(assignment.AssignedUserId, actingUserId, cancellationToken);

        var master = assignment.DocumentMaster;
        var revision = assignment.DocumentRevision;
        var user = assignment.AssignedUser;

        // Controlled PDF resolution
        var controlledFile = revision.Files
            .FirstOrDefault(f => f.FileRole == FileRole.ControlledPdf && f.IsActive);

        // Statement resolution hierarchy (Master-specific > DocumentType-specific > Default)
        var statementText = await ResolveStatementTextAsync(master.Id, master.DocumentTypeId, cancellationToken);

        // Server-side eligibility validation
        bool canAcknowledge = true;
        string? validationMessage = null;

        if (actingUserId != assignment.AssignedUserId)
        {
            canAcknowledge = false;
            validationMessage = "Only the assigned user may acknowledge this document revision.";
        }
        else if (assignment.Status == TrainingAssignmentStatus.Acknowledged)
        {
            canAcknowledge = false;
            validationMessage = "This assignment has already been legally acknowledged.";
        }
        else if (assignment.Status == TrainingAssignmentStatus.SupersededIncomplete)
        {
            canAcknowledge = false;
            validationMessage = "This assignment was superseded by a newer revision and cannot be acknowledged.";
        }
        else if (assignment.Status == TrainingAssignmentStatus.Cancelled)
        {
            canAcknowledge = false;
            validationMessage = "This document assignment was cancelled due to document obsolescence.";
        }
        else if (master.RecordStatus != DocumentRecordStatus.Active)
        {
            canAcknowledge = false;
            validationMessage = $"The document is currently in {master.RecordStatus} status.";
        }
        else if (revision.RevisionStatus != DocumentRevisionStatus.Effective)
        {
            canAcknowledge = false;
            validationMessage = $"Document revision is in {revision.RevisionStatus} state; acknowledgement is only permitted for Effective revisions.";
        }
        else if (assignment.OpenedAtUtc is null)
        {
            canAcknowledge = false;
            validationMessage = "Open the document PDF before you acknowledge it.";
        }

        return new AcknowledgementPresentationDto(
            AssignmentId: assignment.Id,
            DocumentMasterId: master.Id,
            CompanyDocumentCode: master.CompanyDocumentCode,
            DocumentTitle: master.Title,
            DocumentRevisionId: revision.Id,
            RevisionNumber: revision.RevisionNumber,
            AssignedUserId: user.Id,
            AssignedUserName: user.FullName,
            AssignmentStatus: assignment.Status,
            DueDateUtc: assignment.DueDateUtc,
            ControlledFileId: controlledFile?.Id,
            ControlledFileName: controlledFile?.FileName,
            ControlledFileSha256: controlledFile?.ContentSha256,
            LegalStatementText: statementText,
            CanAcknowledge: canAcknowledge,
            ValidationMessage: validationMessage
        ) { OpenedAtUtc = assignment.OpenedAtUtc };
    }

    // Another person's reading context and status need the training view permission.
    private async Task EnsureOwnOrTrainingViewerAsync(int assignedUserId, int actingUserId, CancellationToken cancellationToken)
    {
        if (actingUserId == assignedUserId) return;
        var mayView = await _db.Users.AsNoTracking()
            .Where(u => u.Id == actingUserId && u.IsActive)
            .AnyAsync(u => _db.RolePermissions.Any(rp => rp.RoleId == u.RoleId && rp.Permission!.Code == PermissionConstants.DocumentsTrainingViewMatrix), cancellationToken);
        if (!mayView)
            throw new UnauthorizedAccessException("You are not authorized to view another person's reading assignment.");
    }

    public async Task<AcknowledgementResultDto> AcknowledgeAssignmentAsync(
        AcknowledgementSubmissionRequest request,
        int actingUserId,
        DateTime? utcNowOverride = null,
        CancellationToken cancellationToken = default)
    {
        // 1. Explicit conscious acknowledgement requirement (DC-URS-189, DC-URS-190)
        if (!request.ConfirmedLegalStatement)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentAcknowledgeExplicitConfirmationRequired,
                "Explicit confirmation of the legal acknowledgement statement is required. Reading or viewing alone does not constitute legal acknowledgement.");
        }

        var nowUtc = utcNowOverride ?? _time.GetUtcNow().UtcDateTime;

        // 2. Re-read fresh assignment within transaction boundary
        var isRelational = _db.Database.IsRelational();
        AcknowledgementResultDto? result = null;

        async Task ExecuteAcknowledgeCoreAsync(Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? tx)
        {
            await DocumentGuards.LockMasterOfAssignmentAsync(_db, request.AssignmentId, cancellationToken);
            var assignment = await _db.DocumentTrainingAssignments
                .Include(a => a.DocumentMaster)
                .Include(a => a.DocumentRevision)
                    .ThenInclude(r => r.Files)
                .FirstOrDefaultAsync(a => a.Id == request.AssignmentId, cancellationToken);

            if (assignment == null)
                throw new KeyNotFoundException($"Training assignment {request.AssignmentId} not found.");

            var master = assignment.DocumentMaster;
            var revision = assignment.DocumentRevision;

            // 3. User attribution and ownership validation (DC-URS-086, DC-URS-189)
            if (assignment.AssignedUserId != actingUserId)
            {
                _db.CurrentUserId = actingUserId;
                await _audit.RecordUserEventAsync(
                    actionCode: "AcknowledgementRejected",
                    actionCategory: AuditActionCategory.Security,
                    recordType: nameof(DocumentAcknowledgementRecord),
                    documentMasterId: master.Id,
                    documentRevisionId: revision.Id,
                    reason: $"SECURITY VIOLATION: User {actingUserId} attempted to acknowledge assignment {assignment.Id} belonging to User {assignment.AssignedUserId}.",
                    entityId: assignment.Id.ToString(),
                    cancellationToken: cancellationToken);

                throw new UnauthorizedAccessException("You are not authorized to acknowledge an assignment assigned to another user.");
            }

            // 4. Revision-specific invariant: user must acknowledge the exact assigned revision (DC-URS-192)
            if (assignment.DocumentRevisionId != request.DocumentRevisionId)
            {
                _db.CurrentUserId = actingUserId;
                await _audit.RecordUserEventAsync(
                    actionCode: "AcknowledgementRejected",
                    actionCategory: AuditActionCategory.Document,
                    recordType: nameof(DocumentAcknowledgementRecord),
                    documentMasterId: master.Id,
                    documentRevisionId: revision.Id,
                    reason: $"REVISION MISMATCH: Submitted revision ID {request.DocumentRevisionId} does not match assigned revision ID {assignment.DocumentRevisionId}.",
                    entityId: assignment.Id.ToString(),
                    cancellationToken: cancellationToken);

                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeRevisionMismatch,
                    $"Revision mismatch: Assignment is for Revision ID {assignment.DocumentRevisionId}, but Revision ID {request.DocumentRevisionId} was submitted.",
                    new Dictionary<string, string>
                    {
                        ["assignedRevisionId"] = assignment.DocumentRevisionId.ToString(CultureInfo.InvariantCulture),
                        ["submittedRevisionId"] = request.DocumentRevisionId.ToString(CultureInfo.InvariantCulture)
                    });
            }

            // 5. Document Master and Revision state validation
            if (master.RecordStatus != DocumentRecordStatus.Active)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeMasterNotActive,
                    $"Cannot acknowledge assignment because Document {master.CompanyDocumentCode} is in {master.RecordStatus} status.",
                    new Dictionary<string, string>
                    {
                        ["companyDocumentCode"] = master.CompanyDocumentCode,
                        ["status"] = master.RecordStatus.ToString()
                    });
            }

            if (revision.RevisionStatus != DocumentRevisionStatus.Effective)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeRevisionNotEffective,
                    $"Cannot acknowledge assignment because Revision {revision.RevisionNumber} is in {revision.RevisionStatus} state (must be Effective).",
                    new Dictionary<string, string>
                    {
                        ["revisionNumber"] = revision.RevisionNumber,
                        ["status"] = revision.RevisionStatus.ToString()
                    });
            }

            // 6. State machine and idempotency validation
            if (assignment.Status == TrainingAssignmentStatus.Acknowledged)
            {
                // Check if evidentiary record already exists (Idempotent response)
                var existingRecord = await _db.DocumentAcknowledgementRecords
                    .FirstOrDefaultAsync(r => r.DocumentTrainingAssignmentId == assignment.Id, cancellationToken);

                if (existingRecord != null)
                {
                    _logger.LogInformation(
                        "Assignment {AssignmentId} already has recorded acknowledgement {RecordId}. Returning existing evidence idempotently.",
                        assignment.Id, existingRecord.Id);

                    await _audit.RecordUserEventAsync(
                        actionCode: "AcknowledgementAlreadyRecorded",
                        actionCategory: AuditActionCategory.Document,
                        recordType: nameof(DocumentAcknowledgementRecord),
                        documentMasterId: master.Id,
                        documentRevisionId: revision.Id,
                        reason: $"Repeat acknowledgement submission for Assignment {assignment.Id} handled idempotently.",
                        entityId: existingRecord.Id.ToString(),
                        cancellationToken: cancellationToken);

                    result = new AcknowledgementResultDto(
                        AcknowledgementRecordId: existingRecord.Id,
                        AssignmentId: assignment.Id,
                        DocumentMasterId: master.Id,
                        DocumentRevisionId: revision.Id,
                        RevisionNumber: revision.RevisionNumber,
                        UserId: actingUserId,
                        StatementText: existingRecord.StatementText,
                        AcknowledgedAtUtc: existingRecord.AcknowledgedAtUtc,
                        Status: TrainingAssignmentStatus.Acknowledged,
                        ControlledFileHash: existingRecord.ControlledFileHash
                    );
                    return;
                }
            }

            if (assignment.Status == TrainingAssignmentStatus.SupersededIncomplete)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeAssignmentSupersededIncomplete,
                    "Cannot acknowledge an assignment that has been terminally closed as SupersededIncomplete.");
            }

            if (assignment.Status == TrainingAssignmentStatus.Cancelled)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeAssignmentCancelled,
                    "Cannot acknowledge an assignment that has been terminally closed as Cancelled due to document obsolescence.");
            }

            // Allowed initial states: Assigned, Reading, Overdue
            if (assignment.Status != TrainingAssignmentStatus.Assigned
                && assignment.Status != TrainingAssignmentStatus.Reading
                && assignment.Status != TrainingAssignmentStatus.Overdue)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeAssignmentInvalidStatus,
                    $"Assignment is in an invalid state for acknowledgement: {assignment.Status}.",
                    new Dictionary<string, string> { ["status"] = assignment.Status.ToString() });
            }

            // FS-1c-005: the assigned person must have opened the controlled PDF of this revision first.
            if (assignment.OpenedAtUtc is null)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentAcknowledgeNotOpened,
                    "Open the document PDF before you acknowledge it.");
            }

            // 7. Controlled PDF verification
            var controlledFile = revision.Files
                .FirstOrDefault(f => f.FileRole == FileRole.ControlledPdf && f.IsActive);

            // 8. Capture exact configured statement text at acknowledgement time (DC-URS-191)
            var statementText = await ResolveStatementTextAsync(master.Id, master.DocumentTypeId, cancellationToken);

            // 9. Create immutable DocumentAcknowledgementRecord
            var ackRecord = new DocumentAcknowledgementRecord
            {
                DocumentTrainingAssignmentId = assignment.Id,
                DocumentMasterId = master.Id,
                DocumentRevisionId = revision.Id,
                AcknowledgedByUserId = actingUserId,
                StatementText = statementText,
                AcknowledgedAtUtc = nowUtc,
                ControlledFileId = controlledFile?.Id,
                ControlledFileHash = controlledFile?.ContentSha256,
                Comments = request.Comments,
                ClientIpAddress = request.ClientIpAddress,
                UserAgent = request.UserAgent,
                CreatedAtUtc = nowUtc
            };

            _db.DocumentAcknowledgementRecords.Add(ackRecord);

            // 10. Transition assignment state to Acknowledged
            var priorStatus = assignment.Status;
            assignment.Status = TrainingAssignmentStatus.Acknowledged;
            assignment.AcknowledgedAtUtc = nowUtc;
            assignment.AcknowledgedByUserId = actingUserId;
            assignment.StatementText = statementText;
            assignment.CompletedAtUtc = nowUtc;
            assignment.ModifiedAtUtc = nowUtc;
            assignment.ModifiedByUserId = actingUserId;

            _db.CurrentUserId = actingUserId;
            await _db.SaveChangesAsync(cancellationToken);

            // 11. Record attributable GxP audit event (DC-URS-086, DC-URS-189)
            await _audit.RecordUserEventAsync(
                actionCode: "ReadingAssignmentAcknowledged",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(DocumentAcknowledgementRecord),
                documentMasterId: master.Id,
                documentRevisionId: revision.Id,
                reason: $"Read-and-understand acknowledgement formally submitted for Revision {revision.RevisionNumber}.",
                changes: new[]
                {
                    new AuditFieldChange("Status", priorStatus.ToString(), TrainingAssignmentStatus.Acknowledged.ToString()),
                    new AuditFieldChange("StatementText", null, statementText),
                    new AuditFieldChange("AcknowledgedAtUtc", null, nowUtc.ToString("o")),
                    new AuditFieldChange("ControlledFileHash", null, controlledFile?.ContentSha256)
                },
                entityId: ackRecord.Id.ToString(),
                cancellationToken: cancellationToken);

            if (tx != null)
            {
                await tx.CommitAsync(cancellationToken);
            }

            result = new AcknowledgementResultDto(
                AcknowledgementRecordId: ackRecord.Id,
                AssignmentId: assignment.Id,
                DocumentMasterId: master.Id,
                DocumentRevisionId: revision.Id,
                RevisionNumber: revision.RevisionNumber,
                UserId: actingUserId,
                StatementText: statementText,
                AcknowledgedAtUtc: nowUtc,
                Status: TrainingAssignmentStatus.Acknowledged,
                ControlledFileHash: controlledFile?.ContentSha256
            );

            _logger.LogInformation(
                "Successfully persisted acknowledgement record {RecordId} for User {UserId}, Assignment {AssignmentId}, Rev {RevisionNumber}.",
                ackRecord.Id, actingUserId, assignment.Id, revision.RevisionNumber);
        }

        if (isRelational)
        {
            var strategy = _db.Database.CreateExecutionStrategy();
            await strategy.ExecuteAsync(async () =>
            {
                await using var tx = await _db.Database.BeginTransactionAsync(cancellationToken);
                await ExecuteAcknowledgeCoreAsync(tx);
            });
        }
        else
        {
            await ExecuteAcknowledgeCoreAsync(null);
        }

        return result!;
    }

    public async Task<AcknowledgementResultDto?> GetAcknowledgementStatusAsync(
        int assignmentId,
        int actingUserId,
        CancellationToken cancellationToken = default)
    {
        var assignedUserId = await _db.DocumentTrainingAssignments.AsNoTracking()
            .Where(a => a.Id == assignmentId)
            .Select(a => (int?)a.AssignedUserId)
            .FirstOrDefaultAsync(cancellationToken);
        if (assignedUserId is int owner)
            await EnsureOwnOrTrainingViewerAsync(owner, actingUserId, cancellationToken);

        var record = await _db.DocumentAcknowledgementRecords
            .Include(r => r.DocumentRevision)
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.DocumentTrainingAssignmentId == assignmentId, cancellationToken);

        if (record == null)
            return null;

        return new AcknowledgementResultDto(
            AcknowledgementRecordId: record.Id,
            AssignmentId: record.DocumentTrainingAssignmentId,
            DocumentMasterId: record.DocumentMasterId,
            DocumentRevisionId: record.DocumentRevisionId,
            RevisionNumber: record.DocumentRevision.RevisionNumber,
            UserId: record.AcknowledgedByUserId,
            StatementText: record.StatementText,
            AcknowledgedAtUtc: record.AcknowledgedAtUtc,
            Status: TrainingAssignmentStatus.Acknowledged,
            ControlledFileHash: record.ControlledFileHash
        );
    }

    public Task<ReadingProgressResultDto> RecordReadingProgressAsync(
        ReadingProgressUpdateRequest request,
        int actingUserId,
        DateTime? utcNowOverride = null,
        CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => RecordReadingProgressCoreAsync(request, actingUserId, utcNowOverride, cancellationToken), cancellationToken);

    private async Task<ReadingProgressResultDto> RecordReadingProgressCoreAsync(
        ReadingProgressUpdateRequest request,
        int actingUserId,
        DateTime? utcNowOverride,
        CancellationToken cancellationToken)
    {
        await DocumentGuards.LockMasterOfAssignmentAsync(_db, request.AssignmentId, cancellationToken);
        var assignment = await _db.DocumentTrainingAssignments
            .Include(a => a.DocumentMaster)
            .FirstOrDefaultAsync(a => a.Id == request.AssignmentId, cancellationToken);

        if (assignment == null)
            throw new KeyNotFoundException($"Training assignment {request.AssignmentId} not found.");

        if (assignment.AssignedUserId != actingUserId)
            throw new UnauthorizedAccessException("You cannot record reading progress for another user's assignment.");

        if (assignment.DocumentRevisionId != request.DocumentRevisionId)
            throw new BusinessRuleException(
                MessageCodes.DocumentReadingRevisionMismatch,
                "Revision ID does not match assigned revision ID.");

        DocumentGuards.EnsureNotVoid(assignment.DocumentMaster.RecordStatus);

        var nowUtc = utcNowOverride ?? _time.GetUtcNow().UtcDateTime;

        // If assignment was in Assigned state, advance to Reading state
        if (assignment.Status == TrainingAssignmentStatus.Assigned)
        {
            assignment.Status = TrainingAssignmentStatus.Reading;
            assignment.ModifiedAtUtc = nowUtc;
            assignment.ModifiedByUserId = actingUserId;

            _db.CurrentUserId = actingUserId;
            await _db.SaveChangesAsync(cancellationToken);
        }

        // NOTE (DC-URS-190): Even if ProgressPercentage is 100%, assignment is NEVER transitioned
        // to Acknowledged. Completion is governed solely by conscious acknowledgement action.
        return new ReadingProgressResultDto(
            AssignmentId: assignment.Id,
            Status: assignment.Status,
            ProgressPercentage: request.ProgressPercentage,
            Note: "Reading progress is strictly informational and does not constitute legal acknowledgement."
        );
    }

    private async Task<string> ResolveStatementTextAsync(
        int documentMasterId,
        int documentTypeId,
        CancellationToken cancellationToken)
    {
        var config = await _db.DocumentTrainingConfigurations
            .AsNoTracking()
            .Where(c => c.DocumentMasterId == documentMasterId || c.DocumentTypeId == documentTypeId)
            .OrderByDescending(c => c.DocumentMasterId.HasValue) // Master-specific overrides DocumentType-specific
            .FirstOrDefaultAsync(cancellationToken);

        if (config != null && !string.IsNullOrWhiteSpace(config.DefaultAcknowledgementStatement))
        {
            return config.DefaultAcknowledgementStatement;
        }

        return DefaultAcknowledgementStatement;
    }
}
