using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public sealed record EmGradeInput(string Name, int Order, bool IsActive);
public sealed record EmGradeDto(int Id, string Name, int Order, bool IsActive, uint Version);
public sealed record EmGradeMappingInput(string Text, int GradeId);
public sealed record EmGradeMappingStatus(bool IsComplete, IReadOnlyList<string> UnmappedTexts,
    IReadOnlyList<EmGradeMappingInput> Mappings);

public sealed class EmGradeService(IMicroLimsDbContext db, TimeProvider time)
{
    public async Task<EmGradeMappingStatus> GetMappingStatusAsync(CancellationToken ct = default)
    {
        var isComplete = await db.EmGradeMappingCompletions.AsNoTracking().AnyAsync(ct);
        var mappings = await db.EmGradeMappings.AsNoTracking()
            .OrderBy(m => m.Text)
            .Select(m => new EmGradeMappingInput(m.Text, m.GradeId))
            .ToListAsync(ct);
        if (isComplete)
            return new EmGradeMappingStatus(true, [], mappings);

        var mappedTexts = mappings.Select(m => m.Text).ToHashSet(StringComparer.Ordinal);
        var unmapped = (await db.Rooms.AsNoTracking()
            .Select(r => r.GradeClassification)
            .Distinct()
            .ToListAsync(ct))
            .Where(t => !mappedTexts.Contains(t))
            .OrderBy(t => t, StringComparer.Ordinal)
            .ToList();
        return new EmGradeMappingStatus(false, unmapped, mappings);
    }
    public Task<List<EmGradeDto>> ListAsync(int page, int size, CancellationToken ct = default)
    {
        size = Math.Clamp(size, 1, 100);
        page = Math.Clamp(page, 1, int.MaxValue / size);
        return db.EmGrades.AsNoTracking().OrderBy(g => g.Order).ThenBy(g => g.Id)
            .Skip((page - 1) * size).Take(size)
            .Select(g => new EmGradeDto(g.Id, g.Name, g.Order, g.IsActive, g.Version)).ToListAsync(ct);
    }

    public Task<EmGradeDto> SaveAsync(int? id, EmGradeInput input, int userId, uint? expectedVersion = null, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await LockAsync(db, ct);
            var name = input.Name.Trim();
            if (name.Length is 0 or > 150)
                throw new BusinessRuleException(MessageCodes.EmGradeInvalid, "Provide a grade name of 1 to 150 characters.");
            if (await db.EmGrades.AsNoTracking().AnyAsync(g => g.Name == name && g.Id != id, ct))
                throw new BusinessRuleException(MessageCodes.EmGradeDuplicate, "A grade already uses this name.");

            var grade = id is int key ? await FindAsync(key, ct) : new EmGrade();
            if (id is null) db.EmGrades.Add(grade);
            else CheckVersion(grade, expectedVersion);
            grade.Name = name;
            grade.Order = input.Order;
            grade.IsActive = input.IsActive;
            db.CurrentUserId = userId;
            await db.SaveChangesAsync(ct);
            return new EmGradeDto(grade.Id, grade.Name, grade.Order, grade.IsActive, grade.Version);
        }, ct);

    public Task DeleteAsync(int id, int userId, uint expectedVersion, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await LockAsync(db, ct);
            var grade = await FindAsync(id, ct);
            CheckVersion(grade, expectedVersion);
            if (await db.Rooms.AsNoTracking().AnyAsync(r => r.GradeId == id, ct) ||
                await db.EmGradeMappings.AsNoTracking().AnyAsync(m => m.GradeId == id, ct) ||
                await db.EmTrendRules.AsNoTracking().AnyAsync(r => r.GradeId == id, ct))
                throw new BusinessRuleException(MessageCodes.EmGradeInUse, "Deactivate a grade that is in use.");
            db.CurrentUserId = userId;
            db.EmGrades.Remove(grade);
            await db.SaveChangesAsync(ct);
        }, ct);

    public Task MapGradesAsync(IReadOnlyList<EmGradeMappingInput> mappings, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await LockAsync(db, ct);
            if (await db.EmGradeMappingCompletions.AsNoTracking().AnyAsync(ct))
            {
                var saved = await db.EmGradeMappings.AsNoTracking()
                    .Select(m => new EmGradeMappingInput(m.Text, m.GradeId)).ToListAsync(ct);
                if (saved.Count == mappings.Count && saved.ToHashSet().SetEquals(mappings))
                    return;
                throw new BusinessRuleException(MessageCodes.EmGradeMappingComplete, "The grade mapping is already complete.");
            }

            var distinct = await db.Rooms.AsNoTracking().Select(r => r.GradeClassification).Distinct().ToListAsync(ct);
            if (distinct.Count != mappings.Count || !distinct.ToHashSet(StringComparer.Ordinal).SetEquals(mappings.Select(m => m.Text)))
                throw new BusinessRuleException(MessageCodes.EmGradeMappingInvalid, "Map each existing grade text exactly once.");
            var ids = mappings.Select(m => m.GradeId).Distinct().ToArray();
            if (await db.EmGrades.AsNoTracking().CountAsync(g => g.IsActive && ids.Contains(g.Id), ct) != ids.Length)
                throw new BusinessRuleException(MessageCodes.EmGradeInvalid, "Choose an active grade.");

            var byText = mappings.ToDictionary(m => m.Text, m => m.GradeId, StringComparer.Ordinal);
            var rooms = await db.Rooms.ToListAsync(ct);
            foreach (var room in rooms)
                room.GradeId = byText[room.GradeClassification];

            db.CurrentUserId = userId;
            db.EmGradeMappings.AddRange(mappings.Select(m => new EmGradeMapping { Text = m.Text, GradeId = m.GradeId }));
            db.EmGradeMappingCompletions.Add(new EmGradeMappingCompletion { Id = 1, CompletedAtUtc = time.GetUtcNow().UtcDateTime });
            await db.SaveChangesAsync(ct);
        }, ct);

    internal static async Task<int?> ValidateRoomGradeAsync(IMicroLimsDbContext db, int? gradeId, CancellationToken ct)
    {
        if (!await db.EmGradeMappingCompletions.AsNoTracking().AnyAsync(ct))
            return null;
        if (gradeId is not int id || !await db.EmGrades.AsNoTracking().AnyAsync(g => g.Id == id && g.IsActive, ct))
            throw new BusinessRuleException(MessageCodes.EmGradeInvalid, "Choose an active grade for this room.");
        return id;
    }

    internal static async Task LockAsync(IMicroLimsDbContext db, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.EmGradeMapping})", ct);
    }

    private static void CheckVersion(EmGrade grade, uint? expectedVersion)
    {
        if (grade.Version != expectedVersion)
            throw new DbUpdateConcurrencyException("The grade has been edited. Reload it and try again.");
    }

    private async Task<EmGrade> FindAsync(int id, CancellationToken ct) =>
        await db.EmGrades.SingleOrDefaultAsync(g => g.Id == id, ct)
        ?? throw new NotFoundException(MessageCodes.EmGradeNotFound, "The grade was not found.");
}
