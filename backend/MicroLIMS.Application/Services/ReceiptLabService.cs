using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;

namespace MicroLIMS.Application.Services;

// The laboratories a sample can be received for: which ones an item's
// tests belong to (the Receiving page's lab picker), and which of the
// requested ones this user may target (ReceiptLabGuard).
public class ReceiptLabService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;

    public ReceiptLabService(IMicroLimsDbContext db, IUserSectionScopeService scope)
    {
        _db = db;
        _scope = scope;
    }

    public async Task<List<ReceiptLabOptionDto>> GetForItemAsync(int itemId, int userId, bool canReceiveForAnyLab, CancellationToken ct = default)
    {
        var codes = await _db.Items.AsNoTracking().Where(i => i.Id == itemId).SelectMany(i => i.AssignedTests.Select(t => t.TestCode)).ToListAsync(ct);
        // Same rule as ReceiptLabGuard: without the any-lab privilege only the
        // user's own sections count.
        var userScope = await _scope.GetMemberSectionIdsAsync(userId, ct);
        var defs = _db.TestDefinitions.AsNoTracking().Where(t => codes.Contains(t.Code));
        if (!canReceiveForAnyLab)
            defs = defs.Where(t => userScope.Contains(t.SectionId));
        return await defs
            .GroupBy(t => new { t.SectionId, t.Section!.Code, t.Section.Name })
            .Select(g => new ReceiptLabOptionDto(g.Key.SectionId, g.Key.Code, g.Key.Name, g.Count(), userScope.Contains(g.Key.SectionId)))
            .ToListAsync(ct);
    }

    public Task<IReadOnlyCollection<int>> ResolveTargetsAsync(int userId, bool canReceiveForAnyLab, IReadOnlyCollection<int>? requested, CancellationToken ct = default) =>
        ReceiptLabGuard.ResolveTargetsAsync(_db, _scope, userId, canReceiveForAnyLab, requested, ct);
}
