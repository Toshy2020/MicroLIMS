using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Validators;
using MicroLIMS.Application.Workflows;

namespace MicroLIMS.Application.Services;

// Thin orchestration layer: validate -> call the shared
// ProductWorkflowEngine (used for Product/RM/PM alike) -> map to DTO.
public class ReceivingService : IReceivingService
{
    private readonly IProductWorkflowEngine _workflow;
    private readonly ReceiveSampleValidator _validator;

    public ReceivingService(IProductWorkflowEngine workflow, ReceiveSampleValidator validator)
    {
        _workflow = workflow;
        _validator = validator;
    }

    public async Task<SampleDto> ReceiveSampleAsync(ItemBasedReceiveRequest request, CancellationToken ct = default)
    {
        var errors = _validator.Validate(request);
        if (errors.Count > 0)
        {
            var message = string.Join(" ", errors);
            throw new BusinessRuleException(
                MessageCodes.ReceivingValidationFailed,
                message,
                new Dictionary<string, string> { ["message"] = message });
        }

        var sample = await _workflow.ReceiveAsync(request, ct);
        return TestingWorkspaceService.ToDto(sample);
    }
}
