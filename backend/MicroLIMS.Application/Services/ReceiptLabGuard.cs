using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

// Which laboratories a receipt may create tests for. The main Receiving
// page (Samples.Receive) may target any active laboratory; receiving from
// inside a lab's own workspace may target only the labs the user is a
// member of, so a lab can never create another lab's work.
public static class ReceiptLabGuard
{
    public static async Task<IReadOnlyCollection<int>> ResolveTargetsAsync(
        IMicroLimsDbContext db, IUserSectionScopeService scope, int userId,
        bool canReceiveForAnyLab, IReadOnlyCollection<int>? requested, CancellationToken ct = default)
    {
        var ids = requested?.Distinct().ToList() ?? new List<int>();
        if (ids.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.ReceivingChooseAtLeastOneLab,
                "Choose at least one laboratory to receive the sample for.");

        var known = await db.DocumentSections.Where(s => ids.Contains(s.Id) && s.IsActive).Select(s => s.Id).ToListAsync(ct);
        if (known.Count != ids.Count)
            throw new BusinessRuleException(
                MessageCodes.ReceivingSelectedLabsDoNotExist,
                "One or more selected laboratories do not exist.");

        if (!canReceiveForAnyLab)
        {
            var userScope = await scope.GetMemberSectionIdsAsync(userId, ct);
            if (userScope is not null && ids.Any(id => !userScope.Contains(id)))
                throw new UnauthorizedAccessException("You can receive samples only for your own laboratory.");
        }
        return ids;
    }
}
