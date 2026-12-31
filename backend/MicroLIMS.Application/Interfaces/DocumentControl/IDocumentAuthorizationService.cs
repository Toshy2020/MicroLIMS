namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IDocumentAuthorizationService
{
    Task<bool> CanRegisterDocumentMasterAsync(int userId);
    // Role gates (defence in depth): each Document Control action needs the
    // role to hold the code AND the per-document assignment/ownership rule.
    Task<bool> HoldsPermissionAsync(int userId, string permissionCode);
    Task<bool> CanCreateRevisionAsync(int documentMasterId, int userId);
    Task<bool> CanPerformTechnicalReviewAsync(int userId);
    Task<bool> CanExecuteApprovalAsync(int userId);
    Task<bool> CanPerformPeriodicReviewAsync(int userId);
    Task<bool> CanViewDocumentAsync(int documentMasterId, int userId);
    Task<bool> CanViewVoidDocumentsAsync(int userId, CancellationToken cancellationToken = default);
    // Who may read a revision's content and workflow records: everyone the document is visible to while the
    // revision is Effective; otherwise the same people as for its non-effective PDF and those with a task on it.
    Task<bool> CanReadRevisionAsync(int revisionId, int userId, CancellationToken cancellationToken = default);
    // The same rule for a list of ids at a fixed number of queries.
    Task<IReadOnlySet<int>> FilterReadableRevisionIdsAsync(IReadOnlyCollection<int> revisionIds, int userId, CancellationToken cancellationToken = default);
    // The ids among documentMasterIds the user may view; same rule as CanViewDocumentAsync, in a fixed number of queries.
    Task<IReadOnlySet<int>> FilterViewableDocumentIdsAsync(IReadOnlyCollection<int> documentMasterIds, int userId, CancellationToken cancellationToken = default);
    Task<bool> CanEditDraftMetadataAsync(int documentMasterId, int userId);
    Task<bool> CanUploadOrReplaceDraftFileAsync(int revisionId, int userId);
    Task<bool> CanCancelDraftRevisionAsync(int revisionId, int userId);
    Task<bool> CanVoidDocumentMasterAsync(int documentMasterId, int userId);
    Task<bool> CanAccessSourceFileAsync(int fileId, int userId, CancellationToken cancellationToken = default);
    Task<bool> CanAccessControlledPdfAsync(int fileId, int userId, CancellationToken cancellationToken = default);
    Task<bool> CanManageConfigurationAsync(int userId);
    Task<bool> CanQueryGlobalAuditAsync(int userId);
    Task<bool> CanViewRecordAuditAsync(int documentMasterId, int userId);
}
