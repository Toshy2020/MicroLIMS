using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed record MappingRequest(IdentificationMethod Method, string ReportedName, int? OrganismId, string? GenusOnly);
public sealed record ThresholdRequest(IdentificationMethod Method, string? CardType, decimal MinConfidence);
public sealed record MappingDto(int Id, IdentificationMethod Method, string ReportedName, int? OrganismId, string? GenusOnly)
{
    public string? OrganismName { get; init; }
}
public sealed record ThresholdDto(int Id, IdentificationMethod Method, string? CardType, decimal MinConfidence);

public sealed class IdentificationMasterData(IMicroLimsDbContext db, PermissionService permissions)
{
    public async Task<IReadOnlyList<MappingDto>> ListMappingsAsync(int userId, int page, int pageSize, CancellationToken ct = default)
    {
        await RequireConfigureAsync(userId, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return await db.Set<OrganismNameMapping>().AsNoTracking().OrderBy(m => m.Id)
            .Skip(Offset(normalizedPage, size)).Take(size)
            .Select(m => new MappingDto(m.Id, m.Method, m.ReportedName, m.OrganismId, m.GenusOnly)
            {
                OrganismName = db.Organisms.Where(o => o.Id == m.OrganismId).Select(o => o.ScientificName).FirstOrDefault()
            }).ToListAsync(ct);
    }

    public async Task<IReadOnlyList<ThresholdDto>> ListThresholdsAsync(int userId, int page, int pageSize, CancellationToken ct = default)
    {
        await RequireConfigureAsync(userId, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return await db.Set<IdentificationThreshold>().AsNoTracking().OrderBy(t => t.Id)
            .Skip(Offset(normalizedPage, size)).Take(size)
            .Select(t => new ThresholdDto(t.Id, t.Method, t.CardType, t.MinConfidence)).ToListAsync(ct);
    }

    public async Task<PagedResult<MappingDto>> MappingsPageAsync(int userId, int page, int pageSize, CancellationToken ct = default)
    {
        var rows = await ListMappingsAsync(userId, page, pageSize, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return new()
        {
            Items = rows.ToList(), Page = normalizedPage, PageSize = size,
            TotalCount = await db.Set<OrganismNameMapping>().AsNoTracking().CountAsync(ct)
        };
    }

    public async Task<PagedResult<ThresholdDto>> ThresholdsPageAsync(int userId, int page, int pageSize, CancellationToken ct = default)
    {
        var rows = await ListThresholdsAsync(userId, page, pageSize, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return new()
        {
            Items = rows.ToList(), Page = normalizedPage, PageSize = size,
            TotalCount = await db.Set<IdentificationThreshold>().AsNoTracking().CountAsync(ct)
        };
    }

    public Task<MappingDto> MapAsync(MappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequireConfigureAsync(userId, ct);
            ValidateMethod(request.Method);
            var name = request.ReportedName?.Trim();
            var genus = TrimOptional(request.GenusOnly);
            if (string.IsNullOrEmpty(name) || (request.OrganismId is null) == (genus is null))
                throw InvalidConfiguration();

            await LockMappingsAsync(db, write: true, ct);
            var key = await NameKeyAsync(db, name, ct);
            var mappings = db.Set<OrganismNameMapping>();
            var mapping = await mappings.SingleOrDefaultAsync(m => m.Method == request.Method && m.NameKey == key, ct);
            if (mapping is null)
            {
                mapping = new OrganismNameMapping { Method = request.Method, NameKey = key };
                mappings.Add(mapping);
            }

            if (request.OrganismId is int organismId &&
                !await db.Organisms.AsNoTracking().AnyAsync(o => o.Id == organismId, ct))
                throw InvalidConfiguration();

            mapping.ReportedName = name;
            mapping.OrganismId = request.OrganismId;
            mapping.GenusOnly = genus;
            var held = await db.Set<IdentificationAttempt>().FromSqlInterpolated($"""
                SELECT a.*, a.xmin FROM "IdentificationAttempts" AS a
                WHERE a."Method" = {(int)request.Method} AND a."Status" = {(int)IdentificationStatus.HeldUnmapped}
                    AND upper(btrim(a."ReportedName", {NameWhitespace})) = {key}
                """).ToListAsync(ct);
            foreach (var attempt in held)
                ApplyMapping(attempt, mapping);

            await db.SaveChangesAsync(ct);
            return new MappingDto(mapping.Id, mapping.Method, mapping.ReportedName, mapping.OrganismId, mapping.GenusOnly)
            {
                OrganismName = await db.Organisms.AsNoTracking().Where(o => o.Id == mapping.OrganismId)
                    .Select(o => o.ScientificName).FirstOrDefaultAsync(ct)
            };
        }, ct);

    public Task<ThresholdDto> SetThresholdAsync(ThresholdRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequireConfigureAsync(userId, ct);
            ValidateMethod(request.Method);
            var card = TrimOptional(request.CardType);
            if (request.MinConfidence is < 0 or > 100 || (card is not null && request.Method != IdentificationMethod.Vitek2))
                throw InvalidConfiguration();

            await db.Database.ExecuteSqlRawAsync("""LOCK TABLE "IdentificationThresholds" IN SHARE ROW EXCLUSIVE MODE""", ct);
            var thresholds = db.Set<IdentificationThreshold>();
            var threshold = await thresholds.SingleOrDefaultAsync(t => t.Method == request.Method && t.CardType == card, ct);
            if (threshold is null)
            {
                threshold = new IdentificationThreshold { Method = request.Method, CardType = card };
                thresholds.Add(threshold);
            }

            threshold.MinConfidence = request.MinConfidence;
            await db.SaveChangesAsync(ct);
            return new ThresholdDto(threshold.Id, threshold.Method, threshold.CardType, threshold.MinConfidence);
        }, ct);

    public Task DeleteMappingAsync(int id, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequireConfigureAsync(userId, ct);
            await LockMappingsAsync(db, write: true, ct);
            await DeleteAsync<OrganismNameMapping>(id, ct);
        }, ct);

    public Task DeleteThresholdAsync(int id, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequireConfigureAsync(userId, ct);
            await db.Database.ExecuteSqlRawAsync("""LOCK TABLE "IdentificationThresholds" IN SHARE ROW EXCLUSIVE MODE""", ct);
            await DeleteAsync<IdentificationThreshold>(id, ct);
        }, ct);

    internal static async Task<OrganismNameMapping?> CaptureEvaluationAsync(IMicroLimsDbContext db,
        IdentificationAttempt attempt, CancellationToken ct)
    {
        await LockMappingsAsync(db, write: false, ct);
        var card = TrimOptional(attempt.Vitek?.CardType);
        attempt.AppliedMinConfidence = await db.Set<IdentificationThreshold>().AsNoTracking()
            .Where(t => t.Method == attempt.Method && (t.CardType == null || t.CardType == card))
            .OrderByDescending(t => t.CardType != null)
            .Select(t => (decimal?)t.MinConfidence).FirstOrDefaultAsync(ct);
        var key = await NameKeyAsync(db, attempt.ReportedName ?? string.Empty, ct);
        return await db.Set<OrganismNameMapping>().AsNoTracking()
            .SingleOrDefaultAsync(m => m.Method == attempt.Method && m.NameKey == key, ct);
    }

    internal static void Evaluate(IdentificationAttempt attempt, OrganismNameMapping? mapping)
    {
        if (mapping is null)
            attempt.Status = IdentificationStatus.HeldUnmapped;
        else
            ApplyMapping(attempt, mapping);
    }

    private static void ApplyMapping(IdentificationAttempt attempt, OrganismNameMapping mapping)
    {
        attempt.OrganismId = mapping.OrganismId;
        attempt.GenusOnly = mapping.GenusOnly;
        attempt.Status = attempt.Confidence is decimal confidence
            && attempt.AppliedMinConfidence is decimal threshold && confidence >= threshold
            ? IdentificationStatus.Proposed
            : IdentificationStatus.AwaitingConfirmation;
    }

    // Recorders share the lock. Configuration takes the exclusive lock so a
    // newly held attempt cannot miss a concurrent mapping release.
    private static Task LockMappingsAsync(IMicroLimsDbContext db, bool write, CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync(write
            ? """LOCK TABLE "OrganismNameMappings" IN EXCLUSIVE MODE"""
            : """LOCK TABLE "OrganismNameMappings" IN ROW SHARE MODE""", ct);

    private async Task DeleteAsync<TEntity>(int id, CancellationToken ct) where TEntity : class
    {
        var row = await db.Set<TEntity>().FindAsync([id], ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationConfigurationNotFound, "The identification configuration was not found.");
        db.Set<TEntity>().Remove(row);
        await db.SaveChangesAsync(ct);
    }

    private async Task RequireConfigureAsync(int userId, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.IdentificationConfigure, ct))
            throw new CodedAccessDeniedException(MessageCodes.IdentificationConfigureDenied, "You do not have permission to configure identification.");
    }

    private static void ValidateMethod(IdentificationMethod method)
    {
        if (method is not (IdentificationMethod.Vitek2 or IdentificationMethod.ManualKit))
            throw InvalidConfiguration();
    }

    private static BusinessRuleException InvalidConfiguration() =>
        new(MessageCodes.IdentificationConfigurationInvalid, "Enter a valid identification mapping or threshold.");

    // Match the characters removed by string.Trim in the reported name, while retaining the entered text.
    private const string NameWhitespace = "\t\n\v\f\r \u0085\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
        + "\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000";

    // Use PostgreSQL casing for both the configured name and held-attempt matching.
    private static Task<string> NameKeyAsync(IMicroLimsDbContext db, string value, CancellationToken ct) =>
        db.Database.SqlQuery<string>($"SELECT upper({value.Trim()}) AS \"Value\"").SingleAsync(ct);
    private static string? TrimOptional(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    private static int Offset(int page, int size) => (int)Math.Min(int.MaxValue, Math.Max(0L, (long)page - 1) * size);
}
