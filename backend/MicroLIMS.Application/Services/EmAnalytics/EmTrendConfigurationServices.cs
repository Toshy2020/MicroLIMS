using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public sealed record EmSeasonInput(string Name, int StartMonth, int EndMonth, int SectionId);
public sealed record EmSeasonDto(int Id, string Name, int StartMonth, int EndMonth, uint Version, int SectionId);

public sealed class EmSeasonService(IMicroLimsDbContext db, IUserSectionScopeService scope)
{
    internal IQueryable<EmSeasonDto> Seasons(IReadOnlyList<int>? sections) => db.EmSeasons.AsNoTracking()
        .Where(s => sections == null || sections.Contains(s.SectionId)).OrderBy(s => s.Name).ThenBy(s => s.Id)
        .Select(s => new EmSeasonDto(s.Id, s.Name, s.StartMonth, s.EndMonth, s.Version, s.SectionId));

    public async Task<List<EmSeasonDto>> ListAsync(int actor, int page, int size, CancellationToken ct = default)
    {
        size = Math.Clamp(size, 1, 100);
        var sections = await scope.GetReadableSectionIdsAsync(actor, ct);
        return await Seasons(sections).Skip((Math.Clamp(page, 1, int.MaxValue / size) - 1) * size).Take(size).ToListAsync(ct);
    }

    public Task<EmSeasonDto> SaveAsync(int? id, EmSeasonInput input, int actor, uint? expectedVersion = null, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var name = input.Name.Trim();
            if (name.Length is 0 or > 150 || input.StartMonth is < 1 or > 12 || input.EndMonth is < 1 or > 12)
                throw new BusinessRuleException(MessageCodes.EmSeasonInvalid, "Provide a season name and start and end months from 1 to 12.");
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.EmSeasons})", ct);
            var season = id is int key ? await FindAsync(key, actor, expectedVersion, ct) : new EmSeason();
            await scope.EnsureSectionsAccessAsync(actor, [input.SectionId], ct);
            if (await db.EmSeasons.AsNoTracking().AnyAsync(s => s.SectionId == input.SectionId && s.Name == name && s.Id != id, ct))
                throw new BusinessRuleException(MessageCodes.EmSeasonDuplicate, "A season already uses this name.");
            season.SectionId = input.SectionId;
            if (id is null) db.EmSeasons.Add(season);
            season.Name = name;
            season.StartMonth = input.StartMonth;
            season.EndMonth = input.EndMonth;
            db.CurrentUserId = actor;
            await db.SaveChangesAsync(ct);
            return new EmSeasonDto(season.Id, season.Name, season.StartMonth, season.EndMonth, season.Version, season.SectionId);
        }, ct);

    public async Task DeleteAsync(int id, int actor, uint expectedVersion, CancellationToken ct = default)
    {
        db.EmSeasons.Remove(await FindAsync(id, actor, expectedVersion, ct));
        db.CurrentUserId = actor;
        await db.SaveChangesAsync(ct);
    }

    private async Task<EmSeason> FindAsync(int id, int actor, uint? version, CancellationToken ct)
    {
        var season = await db.EmSeasons.SingleOrDefaultAsync(s => s.Id == id, ct)
            ?? throw new NotFoundException(MessageCodes.EmSeasonNotFound, "The season was not found.");
        await scope.EnsureSectionsAccessAsync(actor, [season.SectionId], ct);
        if (season.Version != version) throw new DbUpdateConcurrencyException("The season has changed.");
        return season;
    }
}

public sealed record EmRuleVersionInput(DateOnly EffectiveFrom, JsonElement Parameters);
public sealed record EmRuleCreate(EmTrendRuleType Type, int GradeId, int? RoomId, string? TestType,
    int SectionId, bool IsActive, EmRuleVersionInput InitialVersion);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmRuleEdit(bool? IsActive, EmRuleVersionInput? NewVersion);
public sealed record EmRuleDto(int Id, EmTrendRuleType Type, int GradeId, int? RoomId, string? TestType, int SectionId,
    bool IsActive, int LatestVersionNo, uint Version);
public sealed record EmRuleVersionDto(int Id, int VersionNo, DateOnly EffectiveFrom, string ParametersJson,
    int CreatedByUserId, DateTime CreatedAtUtc);

public sealed class EmTrendRuleService(IMicroLimsDbContext db, IUserSectionScopeService scope, ILabClock clock)
{
    public async Task<List<EmRuleDto>> ListAsync(int actor, int page, int size, CancellationToken ct = default)
    {
        var sections = await scope.GetReadableSectionIdsAsync(actor, ct);
        size = Math.Clamp(size, 1, 100);
        return await db.EmTrendRules.AsNoTracking().Where(r => sections == null || sections.Contains(r.SectionId))
            .OrderBy(r => r.Id).Skip((Math.Clamp(page, 1, int.MaxValue / size) - 1) * size).Take(size)
            .Select(r => new EmRuleDto(r.Id, r.Type, r.GradeId, r.RoomId, r.TestType, r.SectionId,
                r.IsActive, r.LatestVersionNo, r.Version)).ToListAsync(ct);
    }

    public async Task<List<EmRuleVersionDto>> VersionsAsync(int id, int actor, int page, int size, CancellationToken ct = default)
    {
        var section = await db.EmTrendRules.AsNoTracking().Where(r => r.Id == id).Select(r => (int?)r.SectionId).SingleOrDefaultAsync(ct)
            ?? throw RuleNotFound();
        await scope.EnsureSectionsAccessAsync(actor, [section], ct, SectionAccess.Read);
        size = Math.Clamp(size, 1, 100);
        return await db.EmTrendRuleVersions.AsNoTracking().Where(v => v.RuleId == id).OrderByDescending(v => v.VersionNo)
            .Skip((Math.Clamp(page, 1, int.MaxValue / size) - 1) * size).Take(size)
            .Select(v => new EmRuleVersionDto(v.Id, v.VersionNo, v.EffectiveFrom, v.ParametersJson, v.CreatedByUserId, v.CreatedAtUtc))
            .ToListAsync(ct);
    }

    public async Task<EmRuleDto> CreateAsync(EmRuleCreate input, int actor, CancellationToken ct = default)
    {
        await scope.EnsureSectionsAccessAsync(actor, [input.SectionId], ct);
        var configurations = from c in db.RoomTestConfigurations.AsNoTracking()
            join t in db.TestDefinitions.AsNoTracking() on c.TestCode equals t.Code
            where t.SectionId == input.SectionId && c.Room != null && c.Room.GradeId == input.GradeId &&
                (input.RoomId == null || c.RoomId == input.RoomId) && (input.TestType == null || c.TestType == input.TestType)
            select c.Id;
        if ((input.TestType != null && !RoomTestTypes.IsKnown(input.TestType)) ||
            !await db.EmGrades.AsNoTracking().AnyAsync(g => g.Id == input.GradeId && g.IsActive, ct) ||
            ((input.RoomId != null || input.TestType != null) && !await configurations.AnyAsync(ct)))
            throw new BusinessRuleException(MessageCodes.EmRuleScopeInvalid, "Select a valid grade, room, and test type for this laboratory.");

        var rule = new EmTrendRule
        {
            Type = input.Type, GradeId = input.GradeId, RoomId = input.RoomId, SectionId = input.SectionId,
            TestType = input.TestType, IsActive = input.IsActive
        };
        Append(rule, input.InitialVersion, null, actor);
        db.CurrentUserId = actor;
        await db.SaveChangesAsync(ct);
        return Dto(rule);
    }

    public Task<EmRuleDto> EditAsync(int id, EmRuleEdit input, int actor, uint expectedVersion, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.EmTrendExecution})", ct);
            var rule = await db.EmTrendRules.SingleOrDefaultAsync(r => r.Id == id, ct) ?? throw RuleNotFound();
            await scope.EnsureSectionsAccessAsync(actor, [rule.SectionId], ct);
            if (rule.Version != expectedVersion) throw new DbUpdateConcurrencyException("The trend rule has changed.");
            if (input.NewVersion is { } version)
            {
                var last = await db.EmTrendRuleVersions.AsNoTracking().Where(v => v.RuleId == id && v.VersionNo == rule.LatestVersionNo)
                    .Select(v => v.EffectiveFrom).SingleAsync(ct);
                Append(rule, version, last, actor);
            }
            if (input.IsActive is bool active) rule.IsActive = active;
            db.CurrentUserId = actor;
            await db.SaveChangesAsync(ct);
            return Dto(rule);
        }, ct);

    private void Append(EmTrendRule rule, EmRuleVersionInput input, DateOnly? last, int actor)
    {
        if (input.EffectiveFrom < clock.LabToday || (last != null && (input.EffectiveFrom <= last || input.EffectiveFrom == clock.LabToday)) || input.EffectiveFrom == DateOnly.MaxValue)
            throw new BusinessRuleException(MessageCodes.EmRuleEffectiveDateInvalid,
                "Choose an effective date on or after laboratory today for a new rule. An edit requires a future date after the previous version.");
        if (input.Parameters.ValueKind != JsonValueKind.Object)
            throw new BusinessRuleException(MessageCodes.EmRuleParametersInvalid, "Provide valid parameters for the selected trend rule.");
        var json = input.Parameters.GetRawText();
        EmTrendParameters.Parse(rule.Type, json);
        db.EmTrendRuleVersions.Add(new EmTrendRuleVersion
        {
            Rule = rule, VersionNo = ++rule.LatestVersionNo, EffectiveFrom = input.EffectiveFrom,
            ParametersJson = json, CreatedByUserId = actor, CreatedAtUtc = clock.UtcNow.UtcDateTime
        });
    }

    private static EmRuleDto Dto(EmTrendRule r) =>
        new(r.Id, r.Type, r.GradeId, r.RoomId, r.TestType, r.SectionId, r.IsActive, r.LatestVersionNo, r.Version);

    private static NotFoundException RuleNotFound() =>
        new(MessageCodes.EmRuleNotFound, "The trend rule was not found.");
}
