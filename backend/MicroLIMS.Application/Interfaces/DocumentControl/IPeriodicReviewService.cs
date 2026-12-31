using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IPeriodicReviewService
{
    Task<PeriodicReviewGenerationResultDto> GenerateDueReviewTasksAsync(DateTime? utcNowOverride = null, CancellationToken cancellationToken = default);
    Task<List<PeriodicReviewTaskDto>> GetReviewTasksAsync(int userId, int? masterId = null, int? revisionId = null, PeriodicReviewTaskStatus? status = null, int? reviewerUserId = null, CancellationToken cancellationToken = default);
    Task<PeriodicReviewTaskDto> GetReviewTaskByIdAsync(int taskId, int userId, CancellationToken cancellationToken = default);
    Task<PeriodicReviewWorkspaceDto> GetReviewWorkspaceAsync(int taskId, int userId, CancellationToken cancellationToken = default);
    Task<PeriodicReviewFindingDto> AddFindingAsync(int taskId, CreatePeriodicReviewFindingRequest request, int userId, CancellationToken cancellationToken = default);
    Task<PeriodicReviewFindingDto> ResolveFindingAsync(int taskId, int findingId, int userId, CancellationToken cancellationToken = default);
    Task<PeriodicReviewTaskDto> AssignReviewerAsync(int taskId, AssignPeriodicReviewerRequest request, int userId, CancellationToken cancellationToken = default);
    Task<PeriodicReviewTaskDto> CompleteReviewAsync(int taskId, CompletePeriodicReviewRequest request, int userId, CancellationToken cancellationToken = default);
    Task<List<PeriodicReviewTaskDto>> GetMasterReviewHistoryAsync(int masterId, int userId, CancellationToken cancellationToken = default);
}
