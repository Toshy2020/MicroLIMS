using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed class IdentificationQueries(IMicroLimsDbContext db, IUserSectionScopeService scope)
{
    public async Task<IReadOnlyList<IsolateDto>> ListForOrderAsync(int orderId, int userId, int page,
        int pageSize, CancellationToken ct = default)
    {
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        return await ListAsync(i => i.TestOrderId == orderId, page, pageSize, ct);
    }

    public async Task<IReadOnlyList<IsolateDto>> ListForLocationAsync(int locationId, int userId, int page,
        int pageSize, CancellationToken ct = default)
    {
        var orderId = await db.SampleLocations.AsNoTracking().Where(l => l.Id == locationId)
            .Select(l => (int?)l.TestOrderId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationSourceNotFound, "The isolate source was not found.");
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        return await ListAsync(i => i.TestOrderId == orderId && i.SampleLocationId == locationId, page, pageSize, ct);
    }

    public async Task<IsolateDetails> GetAsync(int id, int userId, int attemptPage,
        int attemptPageSize, CancellationToken ct = default)
    {
        var query = db.Set<Isolate>().AsNoTracking().Where(i => i.Id == id);
        var orderId = await query.Select(i => (int?)i.TestOrderId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationIsolateNotFound, "The isolate was not found.");
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        var isolate = await query.Select(IsolateDto.Projection).SingleAsync(ct);
        var (page, size) = Paging.Normalize(attemptPage, attemptPageSize, defaultPageSize: 1);
        var attempts = await db.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.IsolateId == id)
            .OrderBy(a => a.Id).Skip(Offset(page, size)).Take(size)
            .Select(AttemptDto.Projection)
            .ToListAsync(ct);
        return new IsolateDetails(isolate, attempts);
    }

    private async Task<IReadOnlyList<IsolateDto>> ListAsync(Expression<Func<Isolate, bool>> filter,
        int page, int pageSize, CancellationToken ct)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return await db.Set<Isolate>().AsNoTracking().Where(filter).OrderBy(i => i.Id)
            .Skip(Offset(page, pageSize)).Take(pageSize).Select(IsolateDto.Projection).ToListAsync(ct);
    }

    private static int Offset(int page, int size) => (int)Math.Min(int.MaxValue, Math.Max(0L, (long)page - 1) * size);
}
