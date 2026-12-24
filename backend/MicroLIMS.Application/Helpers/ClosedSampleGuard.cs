using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Helpers;

internal static class ClosedSampleGuard
{
    public static void EnsureOpen(SampleStatus status)
    {
        if (status.IsClosed())
            throw new BusinessRuleException(MessageCodes.SampleClosedForChanges, "This sample is closed and cannot be changed.");
    }

    // G88: a voided sample is read only. Used where work would start before the first save (a signature, a file, a
    // PDF) that the database backstop could not undo.
    public static void EnsureNotVoided(SampleStatus status)
    {
        if (status == SampleStatus.Voided)
            throw new BusinessRuleException(MessageCodes.SampleClosedForChanges, "This sample is closed and cannot be changed.");
    }

    // The same, for work named by test order (an instrument export adopted onto a run): refused before the password is asked.
    public static async Task EnsureOrdersNotVoidedAsync(
        MicroLIMS.Application.Abstractions.Persistence.IMicroLimsDbContext db, IEnumerable<int> testOrderIds, CancellationToken ct)
    {
        var ids = testOrderIds.Distinct().ToList();
        if (ids.Count == 0) return;
        var voided = await db.TestOrders.AsNoTracking().AnyAsync(
            o => ids.Contains(o.Id) && db.Samples.Any(s => s.Id == o.SampleId && s.Status == SampleStatus.Voided), ct);
        if (voided) EnsureNotVoided(SampleStatus.Voided);
    }

    public static ActionCheck VoidedCheck(SampleStatus status) =>
        status == SampleStatus.Voided
            ? ActionCheck.No(MessageCodes.SampleClosedForChanges, "This sample is closed and cannot be changed.")
            : ActionCheck.Ok;
}
