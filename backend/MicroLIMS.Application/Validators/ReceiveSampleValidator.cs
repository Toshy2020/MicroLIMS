using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Validators;

// Backend prevents: invalid workflow order, missing mandatory data,
// duplicate records, unauthorized actions.
public class ReceiveSampleValidator
{
    // The expiry date must be a later day than the manufacturing date: an equal day is refused too.
    public static readonly ApiError ExpiryNotAfterManufacturing = new(
        MessageCodes.ReceivingExpiryNotAfterManufacturing, null,
        "The expiry date must be after the manufacturing date.");

    public List<string> Validate(ItemBasedReceiveRequest request) =>
        ValidateFields(request).Select(e => e.Message).ToList();

    public List<FieldError> ValidateFields(ItemBasedReceiveRequest request, int? row = null)
    {
        var errors = new List<FieldError>();

        if (request.ItemId <= 0) errors.Add(new FieldError("itemId", "A valid Item must be selected.", row));
        if (request.CauseOfTestingId <= 0) errors.Add(new FieldError("causeOfTestingId", "Cause of testing is required.", row));
        if (string.IsNullOrWhiteSpace(request.BatchNumber)) errors.Add(new FieldError("batchNumber", "Batch number is required.", row));
        if (string.IsNullOrWhiteSpace(request.ControlNumber)) errors.Add(new FieldError("controlNumber", "Control number is required.", row));
        if (string.IsNullOrWhiteSpace(request.SampledBy)) errors.Add(new FieldError("sampledBy", "Sampled By is required.", row));
        if (request.MfgDate is { } mfg && request.ExpDate is { } exp && exp.Date <= mfg.Date)
            errors.Add(new FieldError("expDate", ExpiryNotAfterManufacturing.Message, row));

        if (request.RetentionQuantity is not null || !string.IsNullOrWhiteSpace(request.RetentionQuantityUnit))
        {
            if (request.RetentionQuantity is null || request.RetentionQuantity <= 0m || request.RetentionQuantity >= RetentionHelpers.MaxQuantityExclusive)
                errors.Add(new FieldError("retentionQuantity", "Retention quantity must be between 0 and 1,000,000.", row));
            if (RetentionHelpers.AllowedUnits.All(u => !string.Equals(u, request.RetentionQuantityUnit?.Trim(), StringComparison.OrdinalIgnoreCase)))
                errors.Add(new FieldError("retentionQuantityUnit", "Retention unit must be g, mg, kg, mL or L.", row));
        }

        return errors;
    }
}
