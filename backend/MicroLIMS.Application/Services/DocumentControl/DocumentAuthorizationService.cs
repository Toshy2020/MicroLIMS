using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentAuthorizationService : IDocumentAuthorizationService
{
    private readonly IMicroLimsDbContext _db;

    public DocumentAuthorizationService(IMicroLimsDbContext db)
    {
        _db = db;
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

    // For callers that already loaded the user, so a permission check costs one
    // query rather than a second user read.
    private async Task<bool> RoleHoldsAsync(int roleId, string permissionCode) =>
        await _db.RolePermissions
            .AsNoTracking()
            .AnyAsync(rp => rp.RoleId == roleId && rp.Permission!.Code == permissionCode);

    // Read-only oversight of Document Control records. System Administrators
    // control the system, never the GxP record (21 CFR Part 11 §11.10(d)(g),
    // EU GMP Annex 11 §12), so they get no role shortcut here: they read void
    // records, editable sources, non-effective PDFs and audit trails only
    // because the built-in role holds Audit.View, and a lab can withdraw it on
    // the Roles screen. Nothing that writes, reviews or approves uses this.
    private Task<bool> HoldsAuditViewAsync(int roleId) => RoleHoldsAsync(roleId, PermissionConstants.AuditView);

    // Category access comes from the role's granted permissions, so a lab can
    // change who may perform a Document Control function from the Roles screen
    // instead of needing a code change (URS v1.1 §5: "Global role permissions
    // determine which categories of function a user may access").
    //
    // Per-document authority and the segregation-of-duties invariants are NOT
    // expressed this way - they stay as fixed rules below, because BR-013 states
    // the SoD restriction "cannot be overridden administratively".
    private async Task<bool> HasPermissionAsync(int userId, string permissionCode)
    {
        var user = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId);

        if (user == null || !user.IsActive)
            return false;

        return await _db.RolePermissions
            .Include(rp => rp.Permission)
            .AsNoTracking()
            .AnyAsync(rp => rp.RoleId == user.RoleId && rp.Permission!.Code == permissionCode);
    }

    public Task<bool> HoldsPermissionAsync(int userId, string permissionCode) => HasPermissionAsync(userId, permissionCode);

    public async Task<bool> CanCreateRevisionAsync(int documentMasterId, int userId) =>
        await HasPermissionAsync(userId, PermissionConstants.DocumentsRevisionCreate) &&
        await CanEditDraftMetadataAsync(documentMasterId, userId);

    public Task<bool> CanPerformTechnicalReviewAsync(int userId) => HasPermissionAsync(userId, PermissionConstants.DocumentsReview);

    public Task<bool> CanExecuteApprovalAsync(int userId) => HasPermissionAsync(userId, PermissionConstants.DocumentsApprove);

    public Task<bool> CanPerformPeriodicReviewAsync(int userId) => HasPermissionAsync(userId, PermissionConstants.DocumentsPeriodicReview);

    private async Task<bool> IsOwnerOrAssignedAuthorAsync(int documentMasterId, int userId)
    {
        var isOwner = await _db.DocumentMasters
            .AsNoTracking()
            .AnyAsync(d => d.Id == documentMasterId && d.DocumentOwnerUserId == userId);

        if (isOwner) return true;

        var isAuthor = await _db.DocumentMasterAssignments
            .AsNoTracking()
            .AnyAsync(a => a.DocumentMasterId == documentMasterId &&
                           a.UserId == userId &&
                           a.AssignmentRole == AssignmentRole.Author &&
                           a.IsActive);

        return isAuthor;
    }

    // Registering a Document Master had no authorization check of any kind:
    // RegisterDocumentMasterAsync validated its input and the controller carried
    // only a bare [Authorize], so any authenticated user could create a master
    // and permanently consume a MicroLIMS Document ID (FS-1a-121 never reissues
    // one).
    //
    // Granted by permission rather than hardcoded role, because RoleType has no
    // Document Author: Analyst covers both Document Author (the FRS-1A matrix
    // grants registration) and General Reader (the same matrix denies it), so no
    // role check can satisfy both rows. Documents.Register is seeded to
    // Administrator, Document Controller and Analyst, and a lab that wants
    // registration restricted further revokes it on the Roles screen.
    public async Task<bool> CanRegisterDocumentMasterAsync(int userId)
    {
        return await HasPermissionAsync(userId, PermissionConstants.DocumentsRegister);
    }

    public async Task<bool> CanViewDocumentAsync(int documentMasterId, int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        var doc = await _db.DocumentMasters.AsNoTracking().FirstOrDefaultAsync(d => d.Id == documentMasterId);
        if (doc == null) return false;

        return await CanViewGivenStatusAsync(doc.RecordStatus, role.Value, roleId);
    }

    // The same rule as CanViewDocumentAsync for a list of ids at a fixed cost (user + documents + at most one
    // permission lookup), so a list can drop what the user may no longer open without a query per row.
    public async Task<IReadOnlySet<int>> FilterViewableDocumentIdsAsync(IReadOnlyCollection<int> documentMasterIds, int userId, CancellationToken cancellationToken = default)
    {
        var result = new HashSet<int>();
        if (documentMasterIds.Count == 0) return result;

        var user = await _db.Users.AsNoTracking().Include(u => u.Role).FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);
        if (user is null || !user.IsActive || user.Role is null) return result;

        var docs = await _db.DocumentMasters.AsNoTracking()
            .Where(d => documentMasterIds.Contains(d.Id))
            .Select(d => new { d.Id, d.RecordStatus })
            .ToListAsync(cancellationToken);

        foreach (var d in docs)
            if (await CanViewGivenStatusAsync(d.RecordStatus, user.Role.Type, user.RoleId)) result.Add(d.Id);
        return result;
    }

    // Void documents are seen by the Document Controller and read-only audit oversight only: the one rule for the
    // library, its counts, the single read, the revisions and the controlled PDF.
    private async Task<bool> CanViewGivenStatusAsync(DocumentRecordStatus status, RoleType role, int roleId, CancellationToken cancellationToken = default) =>
        status != DocumentRecordStatus.Void || await SeesVoidAsync(role, roleId, cancellationToken: cancellationToken);

    private async Task<bool> SeesVoidAsync(RoleType role, int roleId, CancellationToken cancellationToken = default) =>
        role == RoleType.SectionHead || await HoldsAuditViewAsync(roleId);

    public async Task<bool> CanViewVoidDocumentsAsync(int userId, CancellationToken cancellationToken = default)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        return isActive && role != null && await SeesVoidAsync(role.Value, roleId, cancellationToken: cancellationToken);
    }

    public async Task<bool> CanReadRevisionAsync(int revisionId, int userId, CancellationToken cancellationToken = default) =>
        (await FilterReadableRevisionIdsAsync(new[] { revisionId }, userId, cancellationToken)).Contains(revisionId);

    public async Task<IReadOnlySet<int>> FilterReadableRevisionIdsAsync(IReadOnlyCollection<int> revisionIds, int userId, CancellationToken cancellationToken = default)
    {
        var result = new HashSet<int>();
        if (revisionIds.Count == 0) return result;

        var (isActive, role, roleId) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null) return result;

        var revisions = await _db.DocumentRevisions.AsNoTracking()
            .Where(r => revisionIds.Contains(r.Id))
            .Select(r => new { r.Id, r.RevisionStatus, r.DocumentMaster.RecordStatus })
            .ToListAsync(cancellationToken);

        var auditView = await HoldsAuditViewAsync(roleId);
        var controller = role == RoleType.SectionHead;

        // Void documents stay with the Document Controller and audit oversight, as for the document itself.
        var seesVoid = await SeesVoidAsync(role.Value, roleId, cancellationToken: cancellationToken);
        var candidates = revisions
            .Where(r => r.RecordStatus != DocumentRecordStatus.Void || seesVoid)
            .ToList();

        var privileged = controller || auditView || role == RoleType.Reviewer;
        var restricted = new List<int>();
        foreach (var r in candidates)
        {
            if (privileged || r.RevisionStatus == DocumentRevisionStatus.Effective) result.Add(r.Id);
            else restricted.Add(r.Id);
        }

        if (restricted.Count > 0)
            result.UnionWith(await InvolvedRevisionIdsAsync(restricted, userId, cancellationToken));
        return result;
    }

    // Revisions the user wrote, owns or authors the document of, or holds or held a review, approval or
    // periodic review task on.
    private async Task<List<int>> InvolvedRevisionIdsAsync(IReadOnlyCollection<int> revisionIds, int userId, CancellationToken cancellationToken) =>
        await _db.DocumentRevisions.AsNoTracking()
            .Where(r => revisionIds.Contains(r.Id) &&
                        (r.CreatedByUserId == userId
                         || r.DocumentMaster.DocumentOwnerUserId == userId
                         || r.DocumentMaster.Assignments.Any(a => a.UserId == userId && a.IsActive && a.AssignmentRole == AssignmentRole.Author)
                         || r.ReviewTasks.Any(t => t.AssignedReviewerUserId == userId || t.DecisionByUserId == userId)
                         || r.ApprovalTasks.Any(t => t.AssignedApproverUserId == userId || t.DecisionByUserId == userId)
                         || _db.PeriodicReviewTasks.Any(t => t.DocumentRevisionId == r.Id &&
                                (t.AssignedReviewerUserId == userId || t.CompletedByUserId == userId))))
            .Select(r => r.Id)
            .ToListAsync(cancellationToken);

    public async Task<bool> CanEditDraftMetadataAsync(int documentMasterId, int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        // Role gate: Documents.DraftEdit in addition to the ownership/authorship rule below.
        if (!await RoleHoldsAsync(roleId, PermissionConstants.DocumentsDraftEdit)) return false;

        if (role == RoleType.SectionHead)
            return true;

        return await IsOwnerOrAssignedAuthorAsync(documentMasterId, userId);
    }

    public async Task<bool> CanUploadOrReplaceDraftFileAsync(int revisionId, int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        // Role gate: Documents.DraftEdit in addition to the ownership/authorship rule below.
        if (!await RoleHoldsAsync(roleId, PermissionConstants.DocumentsDraftEdit)) return false;

        var revision = await _db.DocumentRevisions.AsNoTracking().FirstOrDefaultAsync(r => r.Id == revisionId);
        if (revision == null || revision.RevisionStatus != DocumentRevisionStatus.Draft)
            return false;

        if (role == RoleType.SectionHead)
            return true;

        return await IsOwnerOrAssignedAuthorAsync(revision.DocumentMasterId, userId);
    }

    public async Task<bool> CanCancelDraftRevisionAsync(int revisionId, int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        // Role gate: Documents.DraftEdit in addition to the ownership/authorship rule below.
        if (!await RoleHoldsAsync(roleId, PermissionConstants.DocumentsDraftEdit)) return false;

        var revision = await _db.DocumentRevisions.AsNoTracking().FirstOrDefaultAsync(r => r.Id == revisionId);
        if (revision == null || revision.RevisionStatus != DocumentRevisionStatus.Draft)
            return false;

        if (role == RoleType.SectionHead)
            return true;

        return await IsOwnerOrAssignedAuthorAsync(revision.DocumentMasterId, userId);
    }

    public async Task<bool> CanVoidDocumentMasterAsync(int documentMasterId, int userId)
    {
        var (isActive, role, _) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        // Quality rule FS-1a-111: strictly Document Controller (SectionHead role), not even SystemAdministrator
        return role == RoleType.SectionHead;
    }

    private Task<bool> IsOfVoidDocumentAsync(int revisionId, CancellationToken cancellationToken = default) =>
        _db.DocumentRevisions.AsNoTracking()
            .AnyAsync(r => r.Id == revisionId && r.DocumentMaster.RecordStatus == DocumentRecordStatus.Void, cancellationToken: cancellationToken);

    public async Task<bool> CanAccessSourceFileAsync(int fileId, int userId, CancellationToken cancellationToken = default)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null) return false;

        var file = await _db.RevisionFiles
            .Include(f => f.DocumentRevision)
            .AsNoTracking()
            .FirstOrDefaultAsync(f => f.Id == fileId, cancellationToken: cancellationToken);

        if (file == null || file.DocumentRevision == null) return false;

        // Source access applies strictly to SourceFile
        if (file.FileRole != FileRole.SourceFile)
            return false;

        // A void document's files follow the void rule, as the controlled PDF does.
        if (await IsOfVoidDocumentAsync(file.DocumentRevisionId, cancellationToken: cancellationToken))
            return await SeesVoidAsync(role.Value, roleId, cancellationToken: cancellationToken);

        // 1. Document Controller (SectionHead), or read-only audit oversight (Audit.View)
        if (role == RoleType.SectionHead || await HoldsAuditViewAsync(roleId))
            return true;

        // 2. Author/Owner: Must be the designated Document Owner or assigned Author for THIS specific document
        var isAuthor = await IsOwnerOrAssignedAuthorAsync(file.DocumentRevision.DocumentMasterId, userId);
        if (isAuthor)
            return true;

        // 3. Technical Reviewer: Must be assigned as active reviewer on an open review task for THIS specific revision
        // Access is read-only and denied once the review assignment is no longer active (Completed, ReturnedForCorrection, Cancelled)
        var isActiveReviewer = await _db.DocumentReviewTasks
            .AsNoTracking()
            .AnyAsync(t => t.DocumentRevisionId == file.DocumentRevisionId &&
                           t.AssignedReviewerUserId == userId &&
                           (t.Status == ReviewTaskStatus.Pending || t.Status == ReviewTaskStatus.InProgress), cancellationToken: cancellationToken);

        if (isActiveReviewer)
            return true;

        // 4. Approver: Must be assigned to an active approval task for THIS specific revision
        // Access is read-only and denied once the approval task is no longer active (Approved, ReturnedForCorrection, Declined, Cancelled)
        var isActiveApprover = await _db.DocumentApprovalTasks
            .AsNoTracking()
            .AnyAsync(t => t.DocumentRevisionId == file.DocumentRevisionId &&
                           t.AssignedApproverUserId == userId &&
                           t.Status == DocumentApprovalTaskStatus.Pending, cancellationToken: cancellationToken);

        if (isActiveApprover)
            return true;

        return false;
    }

    public async Task<bool> CanAccessControlledPdfAsync(int fileId, int userId, CancellationToken cancellationToken = default)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId, cancellationToken: cancellationToken);
        if (!isActive || role == null) return false;

        var file = await _db.RevisionFiles
            .Include(f => f.DocumentRevision)
            .AsNoTracking()
            .FirstOrDefaultAsync(f => f.Id == fileId, cancellationToken: cancellationToken);

        if (file == null || file.DocumentRevision == null) return false;

        // A void document's files follow the void rule, whatever the revision's status says.
        if (await IsOfVoidDocumentAsync(file.DocumentRevisionId, cancellationToken: cancellationToken))
            return await SeesVoidAsync(role.Value, roleId, cancellationToken: cancellationToken);

        // If revision is effective: all active users can read
        if (file.DocumentRevision.RevisionStatus == DocumentRevisionStatus.Effective)
            return true;

        // Draft or other non-effective states: restricted to Doc Controller, QA Reviewer, read-only audit oversight, or Owner/Author
        if (role == RoleType.SectionHead || role == RoleType.Reviewer || await HoldsAuditViewAsync(roleId))
            return true;

        // Owner, author, and the people with a review, approval or periodic review task on this revision.
        return (await InvolvedRevisionIdsAsync(new[] { file.DocumentRevisionId }, userId, cancellationToken)).Count > 0;
    }

    // Configuration is the administrator's job; it is granted by permission so
    // the Roles screen shows and controls who holds it.
    public async Task<bool> CanManageConfigurationAsync(int userId)
    {
        return await HasPermissionAsync(userId, PermissionConstants.DocumentsConfigManage);
    }

    public async Task<bool> CanQueryGlobalAuditAsync(int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        // Document Controller, QA Reviewer/Auditor, or read-only audit oversight
        return role == RoleType.SectionHead || role == RoleType.Reviewer || await HoldsAuditViewAsync(roleId);
    }

    public async Task<bool> CanViewRecordAuditAsync(int documentMasterId, int userId)
    {
        var (isActive, role, roleId) = await GetUserRoleAsync(userId);
        if (!isActive || role == null) return false;

        if (role == RoleType.SectionHead || role == RoleType.Reviewer || await HoldsAuditViewAsync(roleId))
            return true;

        return await IsOwnerOrAssignedAuthorAsync(documentMasterId, userId);
    }
}
