using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Stability;

namespace MicroLIMS.Application.Services.Stability;

// Protocol authoring supplies the draft. Number allocation and persistence share one transaction.
public sealed class StabilityProtocolNumbering(IMicroLimsDbContext db, ILabClock clock)
{
    public Task<StabilityProtocol> InsertAsync(StabilityProtocol draft, CancellationToken cancellationToken = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlAsync(
                    $"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.StabilityProtocol})", cancellationToken);

            var prefix = FormattableString.Invariant($"STB-{clock.LabToday.Year:D4}-");
            var numbers = await db.StabilityProtocols.AsNoTracking()
                .Where(p => p.Number.StartsWith(prefix)).Select(p => p.Number).ToListAsync(cancellationToken);
            long highest = 0;
            foreach (var number in numbers)
            {
                if (long.TryParse(number.AsSpan(prefix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var suffix))
                    highest = Math.Max(highest, suffix);
            }

            draft.Number = FormattableString.Invariant($"{prefix}{checked(highest + 1):D3}");
            db.StabilityProtocols.Add(draft);
            await db.SaveChangesAsync(cancellationToken);
            return draft;
        }, cancellationToken);
}
