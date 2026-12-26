using MicroLIMS.Application.DTOs;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Interfaces;

public interface ITestWorkspaceService
{
    Task<PagedResult<SampleDto>> GetActiveSamplesAsync(TestingWorkspaceFilterDto filter, int? currentUserId = null, CancellationToken cancellationToken = default);
    Task<WorkspaceTileCountsDto> GetWorkloadCountsAsync(int? currentUserId = null, int? labSectionId = null, string? area = null);
    Task<SampleDto?> GetSampleAsync(int sampleId, int? currentUserId = null, int? labSectionId = null, string? area = null, CancellationToken cancellationToken = default, bool includeCustomer = false);
}
