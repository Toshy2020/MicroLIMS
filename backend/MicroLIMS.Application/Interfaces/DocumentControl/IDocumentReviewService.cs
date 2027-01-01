using MicroLIMS.Application.DTOs.DocumentControl;

namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IDocumentReviewService
{
    Task<DocumentReviewTaskDto> SubmitForReviewAsync(int revisionId, SubmitForReviewRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewTaskDto> GetReviewTaskByIdAsync(int reviewTaskId, int userId, CancellationToken cancellationToken = default);
    Task<List<DocumentReviewTaskDto>> GetReviewTasksByRevisionIdAsync(int revisionId, int userId, CancellationToken cancellationToken = default);
    Task<List<DocumentReviewTaskDto>> GetMyAssignedReviewTasksAsync(int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewFindingDto> AddReviewFindingAsync(int reviewTaskId, AddReviewFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewFindingDto> RespondToFindingAsync(int findingId, RespondToFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewFindingDto> VerifyFindingAsync(int findingId, VerifyFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewFindingDto> ReopenFindingAsync(int findingId, ReopenFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewFindingDto> ResolveFindingAsync(int findingId, int userId, CancellationToken cancellationToken = default);
    Task<DocumentReviewTaskDto> DecideReviewAsync(int reviewTaskId, ReviewDecisionRequest request, int userId, CancellationToken cancellationToken = default);
}
