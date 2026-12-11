using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services.ReviewExceptions;

internal static class ReviewExceptionLookups
{
    // Full names for the given users, in one query. A user no longer found shows as "user #id".
    public static async Task<Dictionary<int, string>> UserNamesAsync(
        IMicroLimsDbContext db, IEnumerable<int?> userIds, CancellationToken ct)
    {
        var ids = userIds.OfType<int>().Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<int, string>();
        return await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id))
            .Select(u => new { u.Id, u.FullName }).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
    }

    public static string NameOf(IReadOnlyDictionary<int, string> names, int? userId) =>
        userId is int id ? names.TryGetValue(id, out var name) ? name : $"user #{id.ToString(CultureInfo.InvariantCulture)}" : "unknown user";
}
