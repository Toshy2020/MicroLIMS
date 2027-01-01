using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using MicroLIMS.Application.Abstractions.Persistence;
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

    private readonly IMicroLimsDbContext _db;

    public ReceivingService(IProductWorkflowEngine workflow, ReceiveSampleValidator validator, IMicroLimsDbContext db)
    {
        _db = db;
        _workflow = workflow;
        _validator = validator;
    }

    public async Task<SampleDto> ReceiveSampleAsync(ItemBasedReceiveRequest request, CancellationToken ct = default)
    {
        var errors = _validator.Validate(request);
        if (errors.Count == 1 && errors[0] == ReceiveSampleValidator.ExpiryNotAfterManufacturing.Message)
            throw new BusinessRuleException(MessageCodes.ReceivingExpiryNotAfterManufacturing, errors[0]);
        if (errors.Count > 0)
        {
            var message = string.Join(" ", errors);
            throw new BusinessRuleException(
                MessageCodes.ReceivingValidationFailed,
                message,
                new Dictionary<string, string> { ["message"] = message })
            { ErrorDetails = DetailsOf(errors) };
        }

        if (await MonitoringReceiptRules.CheckCauseAsync(_db, request.CauseOfTestingId, ct) is { } cause)
            throw BusinessRuleException.FromDetails([cause.Error]);

        var sample = await _workflow.ReceiveAsync(request, ct);
        return TestingWorkspaceService.ToDto(sample);
    }

    // The expiry refusal keeps its own code beside other errors, so it can still be shown on its field.
    private static List<ApiError>? DetailsOf(List<string> errors)
    {
        var expiry = ReceiveSampleValidator.ExpiryNotAfterManufacturing;
        if (!errors.Contains(expiry.Message)) return null;
        var rest = string.Join(" ", errors.Where(e => e != expiry.Message));
        return
        [
            expiry,
            new ApiError(MessageCodes.ReceivingValidationFailed, new Dictionary<string, string> { ["message"] = rest }, rest)
        ];
    }
}
