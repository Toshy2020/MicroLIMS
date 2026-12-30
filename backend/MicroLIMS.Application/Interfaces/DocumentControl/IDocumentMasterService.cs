using MicroLIMS.Application.DTOs.DocumentControl;

namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IDocumentMasterService
{
    Task<DocumentMasterDto> RegisterDocumentMasterAsync(RegisterDocumentMasterRequest request, int userId);
    Task<DocumentMasterDto> GetByIdAsync(int id, int userId, CancellationToken cancellationToken = default);
    Task<DocumentLibraryResponse> GetLibraryAsync(DocumentLibraryFilterRequest filter, int userId, CancellationToken cancellationToken = default);
    Task<DocumentMasterDto> UpdateDraftMetadataAsync(int id, UpdateDocumentMasterDraftRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentMasterDto> VoidMasterAsync(int id, VoidDocumentMasterRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentRevisionDto> CancelDraftRevisionAsync(int revisionId, CancelDraftRevisionRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentMasterAssignmentDto> AddOrUpdateAssignmentAsync(int documentMasterId, CreateAssignmentRequest request, int userId, CancellationToken cancellationToken = default);
    Task RemoveAssignmentAsync(int documentMasterId, int assignmentId, int userId, CancellationToken cancellationToken = default);
}
