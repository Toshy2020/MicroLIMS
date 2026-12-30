using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Helpers;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentFileService : IDocumentFileService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly IAuditEventService _auditEventService;
    private readonly IDocumentAuthorizationService _authService;

    private const long MaxFileSizeBytes = 50 * 1024 * 1024; // 50 MB
    private readonly TimeProvider _time;

    public DocumentFileService(
        IMicroLimsDbContext db,
        IFileStorageService storage,
        IAuditEventService auditEventService,
        IDocumentAuthorizationService authService,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _storage = storage;
        _auditEventService = auditEventService;
        _authService = authService;
    }

    public Task<RevisionFileDto> UploadRevisionFileAsync(
        int revisionId,
        FileRole fileRole,
        string originalFileName,
        string declaredContentType,
        byte[] content,
        int userId, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(_db, () => UploadRevisionFileCoreAsync(revisionId, fileRole, originalFileName, declaredContentType, content, userId, cancellationToken: cancellationToken), ct: cancellationToken);

    private async Task<RevisionFileDto> UploadRevisionFileCoreAsync(
        int revisionId,
        FileRole fileRole,
        string originalFileName,
        string declaredContentType,
        byte[] content,
        int userId, CancellationToken cancellationToken = default)
    {
        if (content == null || content.Length == 0)
            throw new ArgumentException("File content cannot be empty.", nameof(content));

        if (content.Length > MaxFileSizeBytes)
            throw new ArgumentException($"File size exceeds the maximum permitted limit of {MaxFileSizeBytes / (1024 * 1024)} MB.", nameof(content));

        if (string.IsNullOrWhiteSpace(originalFileName))
            throw new ArgumentException("Original file name is required.", nameof(originalFileName));

        var ext = Path.GetExtension(originalFileName).ToLowerInvariant();

        string canonicalContentType;

        // Validate formats
        if (fileRole == FileRole.ControlledPdf)
        {
            if (ext != ".pdf")
                throw new ArgumentException("Controlled document file must be a PDF (.pdf).", nameof(originalFileName));

            // PDF magic bytes check (%PDF-)
            if (content.Length < 5 ||
                content[0] != 0x25 || content[1] != 0x50 || content[2] != 0x44 || content[3] != 0x46 || content[4] != 0x2D)
            {
                throw new ArgumentException("Invalid file format. The uploaded file is not a valid PDF document.", nameof(content));
            }

            canonicalContentType = "application/pdf";
        }
        else if (fileRole == FileRole.SourceFile)
        {
            if (ext != ".docx" && ext != ".doc")
                throw new ArgumentException("Source document file must be a Word document (.docx or .doc).", nameof(originalFileName));

            var (isValidWord, mimeType) = ValidateWordDocument(ext, content);
            if (!isValidWord)
            {
                throw new ArgumentException("Invalid file format. The uploaded file is not a valid Word document.", nameof(content));
            }

            canonicalContentType = mimeType;
        }
        else
        {
            canonicalContentType = string.IsNullOrWhiteSpace(declaredContentType)
                ? "application/octet-stream"
                : declaredContentType.Trim();
        }

        await DocumentGuards.LockMasterOfRevisionAsync(_db, revisionId, cancellationToken);
        DocumentGuards.EnsureNotVoid(await _db.DocumentRevisions.AsNoTracking()
            .Where(r => r.Id == revisionId).Select(r => r.DocumentMaster.RecordStatus).FirstOrDefaultAsync(cancellationToken: cancellationToken));

        var canUpload = await _authService.CanUploadOrReplaceDraftFileAsync(revisionId, userId);
        if (!canUpload)
        {
            await _auditEventService.RecordUserEventAsync(
                actionCode: "UnauthorizedFileAccessAttempted",
                actionCategory: AuditActionCategory.Security,
                recordType: nameof(RevisionFile),
                documentRevisionId: revisionId,
                reason: $"Unauthorized attempt to upload or replace file on revision {revisionId} by user {userId}.",
                changes: new List<AuditFieldChange>
                {
                    new("RevisionId", revisionId.ToString(), null),
                    new("FileRole", fileRole.ToString(), null),
                    new("UserId", userId.ToString(), null)
                },
                entityId: revisionId.ToString(), cancellationToken: cancellationToken);

            throw new UnauthorizedAccessException("You do not have permission to upload or replace files for this revision.");
        }

        var revision = await _db.DocumentRevisions
            .Include(r => r.DocumentMaster)
            .FirstOrDefaultAsync(r => r.Id == revisionId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"Document Revision {revisionId} not found.");

        // Rule DC-URS-024, DC-URS-025: Files can only be uploaded/replaced in Draft state
        if (revision.RevisionStatus != DocumentRevisionStatus.Draft)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentFileUploadRequiresDraft,
                $"Files can only be added or replaced on revisions in Draft state. Current status is {revision.RevisionStatus}.",
                new Dictionary<string, string> { ["status"] = revision.RevisionStatus.ToString() });
        }

        var sha256 = Convert.ToHexString(SHA256.HashData(content));
        var safeFileName = Path.GetFileName(originalFileName);
        var now = _time.GetUtcNow().UtcDateTime;

        RevisionFile newFile = null!;
        RevisionFile? existingActiveFile = null;

        const int maxRetries = 3;
        for (var attempt = 1; attempt <= maxRetries; attempt++)
        {
            try
            {
                existingActiveFile = await _db.RevisionFiles
                    .FirstOrDefaultAsync(f => f.DocumentRevisionId == revisionId && f.FileRole == fileRole && f.IsActive, cancellationToken: cancellationToken);

                var currentMaxVersion = await _db.RevisionFiles
                    .Where(f => f.DocumentRevisionId == revisionId && f.FileRole == fileRole)
                    .Select(f => (int?)f.FileVersion)
                    .MaxAsync(cancellationToken: cancellationToken) ?? 0;

                newFile = new RevisionFile
                {
                    DocumentRevisionId = revisionId,
                    FileRole = fileRole,
                    FileName = safeFileName,
                    ContentType = canonicalContentType,
                    SizeBytes = content.Length,
                    ContentSha256 = sha256,
                    StorageKey = "pending",
                    IsActive = true,
                    FileVersion = currentMaxVersion + 1,
                    UploadedAt = now,
                    UploadedByUserId = userId
                };

                if (existingActiveFile != null)
                {
                    existingActiveFile.IsActive = false;
                }

                _db.RevisionFiles.Add(newFile);
                _db.CurrentUserId = userId;
                await _db.SaveChangesAsync(cancellationToken: cancellationToken); // Generates newFile.Id without filtered unique index collision
                break;
            }
            catch (DbUpdateException ex) when (attempt < maxRetries && IsUniqueConstraintViolation(ex))
            {
                _db.ChangeTracker.Clear();
                await Task.Delay(50 * attempt);
            }
        }

        // Relative storage key
        var storageKey = $"documents/{revisionId}/{newFile.Id}_{fileRole.ToString().ToLower()}{ext}";
        var savedPath = await _storage.SaveAsync(storageKey, content);
        newFile.StorageKey = savedPath;

        if (existingActiveFile != null)
        {
            existingActiveFile.SupersededByFileId = newFile.Id;
            await _db.SaveChangesAsync(cancellationToken: cancellationToken);

            // Record replacement audit event
            var changes = new List<AuditFieldChange>
            {
                new("SupersededFileId", existingActiveFile.Id.ToString(), newFile.Id.ToString()),
                new("PreviousFileName", existingActiveFile.FileName, newFile.FileName),
                new("PreviousSizeBytes", existingActiveFile.SizeBytes.ToString(), newFile.SizeBytes.ToString()),
                new("PreviousSha256", existingActiveFile.ContentSha256, newFile.ContentSha256),
                new("FileVersion", null, newFile.FileVersion.ToString())
            };

            await _auditEventService.RecordUserEventAsync(
                actionCode: "RevisionFileReplaced",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(RevisionFile),
                documentMasterId: revision.DocumentMasterId,
                documentRevisionId: revisionId,
                reason: $"Replacement of active {fileRole} file (v{newFile.FileVersion}) on Draft revision {revision.RevisionNumber}",
                changes: changes,
                entityId: newFile.Id.ToString(), cancellationToken: cancellationToken);
        }
        else
        {
            await _db.SaveChangesAsync(cancellationToken: cancellationToken);

            var changes = new List<AuditFieldChange>
            {
                new("FileRole", null, fileRole.ToString()),
                new("FileName", null, newFile.FileName),
                new("SizeBytes", null, newFile.SizeBytes.ToString()),
                new("ContentSha256", null, newFile.ContentSha256),
                new("FileVersion", null, newFile.FileVersion.ToString())
            };

            await _auditEventService.RecordUserEventAsync(
                actionCode: "RevisionFileUploaded",
                actionCategory: AuditActionCategory.Document,
                recordType: nameof(RevisionFile),
                documentMasterId: revision.DocumentMasterId,
                documentRevisionId: revisionId,
                reason: $"Upload of initial {fileRole} file (v{newFile.FileVersion}) on Draft revision {revision.RevisionNumber}",
                changes: changes,
                entityId: newFile.Id.ToString(), cancellationToken: cancellationToken);
        }

        var uploaderName = (await _db.Users.FindAsync(new object[] { userId }, cancellationToken))?.FullName ?? "Unknown";
        return new RevisionFileDto(
            newFile.Id,
            newFile.DocumentRevisionId,
            newFile.FileRole,
            newFile.FileName,
            newFile.ContentType,
            newFile.SizeBytes,
            newFile.ContentSha256,
            newFile.IsActive,
            newFile.SupersededByFileId,
            newFile.UploadedAt,
            newFile.UploadedByUserId,
            uploaderName,
            newFile.FileVersion,
            newFile.IsApprovedFinalSource,
            newFile.GeneratedFromSourceFileId
        );
    }

    public async Task<(RevisionFileDto Metadata, byte[] Content)> GetFileContentAsync(int fileId, int userId, bool isDownload = false, CancellationToken cancellationToken = default)
    {
        var file = await _db.RevisionFiles
            .Include(f => f.DocumentRevision).ThenInclude(r => r.DocumentMaster)
            .Include(f => f.UploadedByUser)
            .FirstOrDefaultAsync(f => f.Id == fileId, cancellationToken: cancellationToken)
            ?? throw new KeyNotFoundException($"File {fileId} not found.");

        if (file.FileRole == FileRole.SourceFile)
        {
            var canAccessSource = await _authService.CanAccessSourceFileAsync(fileId, userId, cancellationToken: cancellationToken);
            if (!canAccessSource)
            {
                await _auditEventService.RecordUserEventAsync(
                    actionCode: "UnauthorizedFileAccessAttempted",
                    actionCategory: AuditActionCategory.Security,
                    recordType: nameof(RevisionFile),
                    documentMasterId: file.DocumentRevision?.DocumentMasterId,
                    documentRevisionId: file.DocumentRevisionId,
                    reason: $"Unauthorized attempt to access source file {fileId} by user {userId}.",
                    changes: new List<AuditFieldChange>
                    {
                        new("FileId", fileId.ToString(), null),
                        new("FileRole", file.FileRole.ToString(), null),
                        new("UserId", userId.ToString(), null)
                    },
                    entityId: fileId.ToString(), cancellationToken: cancellationToken);

                throw new UnauthorizedAccessException("Access to source/editable document files is restricted.");
            }
        }
        else
        {
            var canAccessPdf = await _authService.CanAccessControlledPdfAsync(fileId, userId, cancellationToken: cancellationToken);
            if (!canAccessPdf)
            {
                await _auditEventService.RecordUserEventAsync(
                    actionCode: "UnauthorizedFileAccessAttempted",
                    actionCategory: AuditActionCategory.Security,
                    recordType: nameof(RevisionFile),
                    documentMasterId: file.DocumentRevision?.DocumentMasterId,
                    documentRevisionId: file.DocumentRevisionId,
                    reason: $"Unauthorized attempt to access controlled PDF file {fileId} by user {userId}.",
                    changes: new List<AuditFieldChange>
                    {
                        new("FileId", fileId.ToString(), null),
                        new("FileRole", file.FileRole.ToString(), null),
                        new("UserId", userId.ToString(), null)
                    },
                    entityId: fileId.ToString(), cancellationToken: cancellationToken);

                throw new UnauthorizedAccessException("You do not have permission to view or download this controlled document PDF.");
            }
        }

        // Controlled copy policy check (applies only to Controlled PDF copies)
        if (isDownload && file.FileRole == FileRole.ControlledPdf)
        {
            var downloadSetting = await _db.ConfigurationSettings
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.SettingKey == "DocumentControl.ControlledCopy.DownloadPermitted", cancellationToken: cancellationToken);

            var (isActive, role, roleId) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
            // Doc Controller and read-only audit oversight (Audit.View) can always download;
            // being System Administrator no longer implies it.
            var isPrivileged = role == RoleType.SectionHead
                || (isActive && await _db.RolePermissions.AsNoTracking()
                    .AnyAsync(rp => rp.RoleId == roleId && rp.Permission!.Code == PermissionConstants.AuditView, cancellationToken: cancellationToken));

            if (downloadSetting != null &&
                string.Equals(downloadSetting.SettingValue, "false", StringComparison.OrdinalIgnoreCase) &&
                !isPrivileged)
            {
                throw new BusinessRuleException(
                    MessageCodes.DocumentControlledCopyDownloadDisabled,
                    "Controlled copy download is currently disabled by administrative policy.");
            }
        }

        byte[] content;
        try
        {
            content = await _storage.ReadAsync(file.StorageKey);
        }
        catch (StoredFileNotFoundException)
        {
            // The record exists but its bytes do not - controlled evidence has
            // been lost from storage. Record it as a security event, as an
            // integrity failure is, so the loss shows in the audit trail and
            // not only as a failed request.
            await _auditEventService.RecordUserEventAsync(
                actionCode: "StoredFileMissing",
                actionCategory: AuditActionCategory.Security,
                recordType: nameof(RevisionFile),
                documentMasterId: file.DocumentRevision?.DocumentMasterId,
                documentRevisionId: file.DocumentRevisionId,
                reason: $"STORAGE FAILURE: No stored content exists for file {file.Id} (storage key {file.StorageKey}).",
                changes: new List<AuditFieldChange>
                {
                    new("FileId", file.Id.ToString(), null),
                    new("StorageKey", file.StorageKey, null),
                    new("ContentSha256", file.ContentSha256, null)
                },
                entityId: file.Id.ToString(), cancellationToken: cancellationToken);

            throw;
        }
        catch (Exception ex)
        {
            throw new BusinessRuleException(
                MessageCodes.DocumentFileReadFromStorageFailed,
                $"The document file could not be read from storage: {ex.Message}",
                new Dictionary<string, string> { ["message"] = ex.Message });
        }

        // SHA-256 Cryptographic Integrity Verification (DC-URS-198, DC-URS-199, DC-URS-200)
        var computedHash = Convert.ToHexString(SHA256.HashData(content));
        if (!string.Equals(computedHash, file.ContentSha256, StringComparison.OrdinalIgnoreCase))
        {
            // Critical Data Integrity Fault
            await _auditEventService.RecordUserEventAsync(
                actionCode: "FileIntegrityVerificationFailed",
                actionCategory: AuditActionCategory.Security,
                recordType: nameof(RevisionFile),
                documentMasterId: file.DocumentRevision?.DocumentMasterId,
                documentRevisionId: file.DocumentRevisionId,
                reason: $"INTEGRITY FAILURE: Stored hash {file.ContentSha256} does not match computed hash {computedHash}.",
                changes: new List<AuditFieldChange>
                {
                    new("StoredHash", file.ContentSha256, null),
                    new("ComputedHash", null, computedHash),
                    new("FileId", file.Id.ToString(), null)
                },
                entityId: file.Id.ToString(), cancellationToken: cancellationToken);

            throw new BusinessRuleException(
                MessageCodes.DocumentFileIntegrityDeliveryBlocked,
                "Document integrity check failed. The file may have been altered or corrupted. Delivery has been blocked.");
        }

        // Log successful access
        var actionCode = file.FileRole == FileRole.SourceFile
            ? (isDownload ? "SourceFileDownloaded" : "SourceFileViewed")
            : (isDownload ? "ControlledFileDownloaded" : "ControlledFileViewed");

        // The first opening by a person who has to read this revision is kept on the assignment (FS-1c-005).
        if (!isDownload && file.FileRole == FileRole.ControlledPdf && file.IsActive)
            await RecordFirstOpeningAsync(file, userId, cancellationToken);

        await _auditEventService.RecordUserEventAsync(
            actionCode: actionCode,
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(RevisionFile),
            documentMasterId: file.DocumentRevision?.DocumentMasterId,
            documentRevisionId: file.DocumentRevisionId,
            entityId: file.Id.ToString(), cancellationToken: cancellationToken);

        var dto = new RevisionFileDto(
            file.Id,
            file.DocumentRevisionId,
            file.FileRole,
            file.FileName,
            file.ContentType,
            file.SizeBytes,
            file.ContentSha256,
            file.IsActive,
            file.SupersededByFileId,
            file.UploadedAt,
            file.UploadedByUserId,
            file.UploadedByUser?.FullName ?? "Unknown",
            file.FileVersion,
            file.IsApprovedFinalSource,
            file.GeneratedFromSourceFileId
        );

        return (dto, content);
    }

    private Task RecordFirstOpeningAsync(RevisionFile file, int userId, CancellationToken cancellationToken) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            // Opening a voided document is a read only: nothing is written on it.
            await DocumentGuards.LockMasterOfRevisionAsync(_db, file.DocumentRevisionId, cancellationToken);
            var waiting = await _db.DocumentTrainingAssignments.AsNoTracking()
                .Where(a => a.DocumentRevisionId == file.DocumentRevisionId && a.AssignedUserId == userId && a.OpenedAtUtc == null
                            && a.DocumentMaster.RecordStatus != DocumentRecordStatus.Void
                            && (a.Status == TrainingAssignmentStatus.Assigned
                                || a.Status == TrainingAssignmentStatus.Reading
                                || a.Status == TrainingAssignmentStatus.Overdue
                                || a.Status == TrainingAssignmentStatus.KafPending))
                .Select(a => new { a.Id, a.DocumentMasterId, a.DocumentRevisionId })
                .ToListAsync(cancellationToken);

            var now = _time.GetUtcNow().UtcDateTime;
            foreach (var assignment in waiting)
            {
                // One conditional statement decides who opened first: an opening that finds the time already there
                // changes nothing and records nothing. Committed with the event below.
                var changed = await _db.DocumentTrainingAssignments
                    .Where(a => a.Id == assignment.Id && a.OpenedAtUtc == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(a => a.OpenedAtUtc, now), cancellationToken);
                if (changed == 0) continue;

                _db.CurrentUserId = userId;
                await _auditEventService.RecordUserEventAsync(
                    actionCode: "ReadingDocumentOpened",
                    actionCategory: AuditActionCategory.Document,
                    recordType: nameof(DocumentTrainingAssignment),
                    documentMasterId: assignment.DocumentMasterId,
                    documentRevisionId: assignment.DocumentRevisionId,
                    reason: "Controlled PDF opened by the assigned reader",
                    changes: new[] { new AuditFieldChange("OpenedAtUtc", null, now.ToString("O")) },
                    entityId: assignment.Id.ToString(),
                    cancellationToken: cancellationToken);
            }
        }, cancellationToken);

    private static (bool IsValid, string CanonicalMimeType) ValidateWordDocument(string ext, byte[] content)
    {
        if (ext == ".docx")
        {
            // PK ZIP header: 0x50, 0x4B, 0x03, 0x04
            if (content.Length >= 4 &&
                content[0] == 0x50 && content[1] == 0x4B && content[2] == 0x03 && content[3] == 0x04)
            {
                return (true, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
            }
            return (false, string.Empty);
        }

        if (ext == ".doc")
        {
            // OLE Compound File Binary header: 0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1
            if (content.Length >= 8 &&
                content[0] == 0xD0 && content[1] == 0xCF && content[2] == 0x11 && content[3] == 0xE0 &&
                content[4] == 0xA1 && content[5] == 0xB1 && content[6] == 0x1A && content[7] == 0xE1)
            {
                return (true, "application/msword");
            }
            return (false, string.Empty);
        }

        return (false, string.Empty);
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        var msg = ex.InnerException?.Message ?? ex.Message;
        return msg.Contains("23505") ||
               msg.Contains("IX_RevisionFiles_DocumentRevisionId_FileRole_FileVersion", StringComparison.OrdinalIgnoreCase) ||
               msg.Contains("unique", StringComparison.OrdinalIgnoreCase);
    }

    private async Task<(bool IsActive, RoleType? RoleType, int RoleId)> GetUserRoleAsync(int userId, CancellationToken cancellationToken = default)
    {
        var user = await _db.Users
            .Include(u => u.Role)
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);

        if (user == null || !user.IsActive)
            return (false, null, 0);

        return (true, user.Role?.Type, user.RoleId);
    }
}
