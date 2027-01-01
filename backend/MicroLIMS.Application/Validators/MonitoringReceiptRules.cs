using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Validators;

/// <summary>
/// What a receipt must state. The cause of testing rule applies to every sample type; who sampled is checked
/// here for water, environmental monitoring and after cleaning. Used by each single receipt and, row by row,
/// by the batch receipt.
/// </summary>
public static class MonitoringReceiptRules
{
    public sealed record Refusal(string Field, ApiError Error);

    public static async Task<List<Refusal>> CheckAsync(
        IMicroLimsDbContext db, int causeOfTestingId, string? sampledBy, CancellationToken ct = default)
    {
        var refusals = new List<Refusal>();
        if (await CheckCauseAsync(db, causeOfTestingId, ct) is { } cause)
            refusals.Add(cause);

        if (string.IsNullOrWhiteSpace(sampledBy))
            refusals.Add(new Refusal("sampledBy", new ApiError(
                MessageCodes.MonitoringReceiptSampledByRequired, null, "Sampled By is required.")));

        return refusals;
    }

    /// <summary>The cause of testing rule on its own: every sample type is received only with an active cause.</summary>
    public static async Task<Refusal?> CheckCauseAsync(
        IMicroLimsDbContext db, int causeOfTestingId, CancellationToken ct = default)
    {
        if (causeOfTestingId <= 0)
            return Cause(MessageCodes.MonitoringReceiptCauseRequired, "Cause of testing is required.");

        var cause = await db.CausesOfTesting.AsNoTracking()
            .Where(c => c.Id == causeOfTestingId)
            .Select(c => new { c.Name, c.IsActive })
            .SingleOrDefaultAsync(ct);
        var id = causeOfTestingId.ToString(CultureInfo.InvariantCulture);
        if (cause is null)
            return Cause(MessageCodes.MonitoringReceiptCauseNotFound,
                $"Cause of testing {id} not found.", new() { ["causeId"] = id });
        return cause.IsActive
            ? null
            : Cause(MessageCodes.MonitoringReceiptCauseInactive,
                $"Cause of testing '{cause.Name}' is inactive and cannot be used to receive samples.",
                new() { ["cause"] = cause.Name });
    }

    /// <summary>Refuses a single receipt that breaks one of the rules.</summary>
    public static async Task EnsureAsync(
        IMicroLimsDbContext db, int causeOfTestingId, string? sampledBy, CancellationToken ct = default)
    {
        var refusals = await CheckAsync(db, causeOfTestingId, sampledBy, ct);
        if (refusals.Count > 0)
            throw BusinessRuleException.FromDetails(refusals.Select(r => r.Error).ToList());
    }

    private static Refusal Cause(string code, string message, Dictionary<string, string>? parameters = null) =>
        new("causeOfTestingId", new ApiError(code, parameters, message));
}
