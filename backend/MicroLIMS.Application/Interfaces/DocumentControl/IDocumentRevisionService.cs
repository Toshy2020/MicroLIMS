using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IDocumentRevisionService
{
    Task<ProposeNextRevisionResponse> ProposeNextRevisionAsync(int documentMasterId, RevisionType revisionType, int userId, CancellationToken cancellationToken = default);
    Task<DocumentRevisionDto> CreateRevisionFromEffectiveAsync(int documentMasterId, CreateRevisionRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentRevisionDto> GetRevisionDetailsAsync(int revisionId, int userId, CancellationToken cancellationToken = default);
    Task<RevisionChangeItemDto> AddChangeItemAsync(int revisionId, AddChangeItemRequest request, int userId, CancellationToken cancellationToken = default);
    Task<RevisionChangeItemDto> UpdateChangeItemAsync(int changeItemId, UpdateChangeItemRequest request, int userId, CancellationToken cancellationToken = default);
    Task DeactivateChangeItemAsync(int changeItemId, int userId, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<RevisionChangeItemDto>> GetChangeItemsAsync(int revisionId, int userId, CancellationToken cancellationToken = default);
    Task<RevisionChangeItemDto> ConvertFindingToChangeItemAsync(int revisionId, int findingId, ConvertFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<RevisionImpactAssessmentDto> SaveImpactAssessmentAsync(int revisionId, SaveImpactAssessmentRequest request, int userId, CancellationToken cancellationToken = default);
    Task<RevisionImpactAssessmentDto?> GetImpactAssessmentAsync(int revisionId, int userId, CancellationToken cancellationToken = default);
}
