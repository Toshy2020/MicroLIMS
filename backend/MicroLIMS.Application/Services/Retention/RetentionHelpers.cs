using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

/// <summary>
/// Shared validation, numbering, section-scoping, and concurrency helpers for retained sample storage.
/// </summary>
internal static class RetentionHelpers
{
    public const decimal MaxQuantityExclusive = 1_000_000m;
    public static readonly string[] AllowedUnits = ["g", "mg", "kg", "mL", "L"];

    public static IQueryable<RetainedSample> ReadableSamples(IMicroLimsDbContext db, IReadOnlyList<int>? readable)
    {
        var query = db.RetainedSamples.AsNoTracking();
        var sectionIds = readable?.ToArray();
        return sectionIds is null ? query : query.Where(sample => sectionIds.Contains(sample.SectionId));
    }

    public static IQueryable<StorageLocation> ReadableLocations(IMicroLimsDbContext db, IReadOnlyList<int>? readable)
    {
        var query = db.StorageLocations.AsNoTracking();
        var sectionIds = readable?.ToArray();
        return sectionIds is null ? query : query.Where(location => sectionIds.Contains(location.SectionId));
    }

    public static bool IsRetentionCategory(SampleCategory category) =>
        category is SampleCategory.FinishedProduct or SampleCategory.RawMaterial or SampleCategory.PackagingMaterial;

    public static bool IsExemptSample(Sample sample) =>
        !IsRetentionCategory(sample.Category)
        || sample.OriginSampleId is not null
        || sample.StabilityPullId is not null;

    public static string ValidateAndNormalizeQuantity(decimal? quantity, string? unit, out decimal validatedQuantity)
    {
        if (quantity is null)
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionQuantityRequired,
                "Enter the retention quantity kept for this sample.");
        }

        if (quantity <= 0m)
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionQuantityPositive,
                "Retention quantity must be greater than zero.");
        }

        if (quantity >= MaxQuantityExclusive)
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionQuantityTooLarge,
                "Retention quantity must be less than 1,000,000.");
        }

        var canonical = AllowedUnits.FirstOrDefault(u =>
            string.Equals(u, unit?.Trim(), StringComparison.OrdinalIgnoreCase))
            ?? throw new BusinessRuleException(
                MessageCodes.SampleRetentionUnitInvalid,
                "Retention unit must be g, mg, kg, mL or L.");

        validatedQuantity = quantity.Value;
        return canonical;
    }

    public static string? NormalizeGridPosition(string? raw, int gridRows, int gridColumns)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length < 2)
        {
            return null;
        }

        var rowChar = char.ToUpperInvariant(trimmed[0]);
        if (rowChar is < 'A' or > 'Z')
        {
            return null;
        }

        var row = (rowChar - 'A') + 1;
        if (row < 1 || row > gridRows)
        {
            return null;
        }

        if (!int.TryParse(trimmed[1..], NumberStyles.None, CultureInfo.InvariantCulture, out var col)
            || col < 1
            || col > gridColumns)
        {
            return null;
        }

        return string.Create(CultureInfo.InvariantCulture, $"{rowChar}{col}");
    }

    public static async Task<string> GenerateNumberAsync(
        IMicroLimsDbContext db,
        ILabClock clock,
        CancellationToken ct)
    {
        await AcquireNumberLockAsync(db, AdvisoryLockKeys.RetainedSample, ct);

        var year = clock.LabToday.Year;
        var prefix = string.Create(CultureInfo.InvariantCulture, $"RS-{year:D4}-");
        var existing = await db.RetainedSamples
            .AsNoTracking()
            .Where(r => r.Number.StartsWith(prefix))
            .Select(r => r.Number)
            .ToListAsync(ct);

        existing.AddRange(db.RetainedSamples.Local
            .Where(r => r.Number.StartsWith(prefix, StringComparison.Ordinal))
            .Select(r => r.Number));

        return NextNumber(prefix, existing, "D5");
    }

    internal static async Task AcquireNumberLockAsync(IMicroLimsDbContext db, long key, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
            return;
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Retention number generation requires an active transaction.");

        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({key})", ct);
    }

    internal static string NextNumber(string prefix, IEnumerable<string> existing, string format)
    {
        long highest = 0;
        foreach (var number in existing)
        {
            if (long.TryParse(number.AsSpan(prefix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var suffix))
            {
                highest = Math.Max(highest, suffix);
            }
        }

        return prefix + checked(highest + 1).ToString(format, CultureInfo.InvariantCulture);
    }

    public static async Task EnsureSectionReadAccessAsync(
        IUserSectionScopeService scope,
        int userId,
        int sectionId,
        CancellationToken ct)
    {
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        if (readable is not null && !readable.Contains(sectionId))
        {
            throw new CodedAccessDeniedException(
                MessageCodes.RetentionAccessDenied,
                "This record belongs to a laboratory section you are not assigned to.");
        }
    }

    public static async Task EnsureSectionWriteAccessAsync(
        IUserSectionScopeService scope,
        int userId,
        int sectionId,
        CancellationToken ct)
    {
        var member = await scope.GetMemberSectionIdsAsync(userId, ct);
        if (!member.Contains(sectionId))
        {
            throw new CodedAccessDeniedException(
                MessageCodes.RetentionAccessDenied,
                "This record belongs to a laboratory section you are not assigned to.");
        }
    }

    public static void EnsureVersionMatches(IVersionedEntity entity, uint expectedVersion)
    {
        if (expectedVersion != entity.Version)
            throw new DbUpdateConcurrencyException(
                $"{entity.GetType().Name} was modified concurrently (expected version {expectedVersion}, current {entity.Version}).");
    }

    internal static async Task RequirePermissionAsync(
        PermissionService permissions, int actor, string permission, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(actor, permission, ct))
            throw AccessDenied();
    }

    internal static CodedAccessDeniedException AccessDenied() =>
        new(MessageCodes.RetentionAccessDenied, "You do not have access to this retention operation.");

    internal static string RequiredReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason) || reason.Trim().Length > 1000)
            throw new BusinessRuleException(MessageCodes.RetentionReasonRequired, "Enter a reason of up to 1,000 characters.");
        return reason.Trim();
    }

    public static async Task<StorageLocation> LoadPlacementLocationAsync(
        IMicroLimsDbContext db, IUserSectionScopeService scope, int userId, int locationId, CancellationToken ct)
    {
        var sectionId = await db.StorageLocations.AsNoTracking()
            .Where(l => l.Id == locationId).Select(l => (int?)l.SectionId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.RetentionLocationNotFound, "Storage location not found.");
        await EnsureSectionWriteAccessAsync(scope, userId, sectionId, ct);
        return await db.StorageLocations.AsNoTracking().SingleAsync(l => l.Id == locationId, ct);
    }

    public static async Task<string?> ValidateAndNormalizePlacementAsync(
        IMicroLimsDbContext db, StorageLocation location, int sectionId,
        int? retainedSampleId, string? position, CancellationToken ct)
    {
        if (location.SectionId != sectionId)
            throw new BusinessRuleException(MessageCodes.RetentionLocationSectionMismatch,
                "The destination location must belong to the destination laboratory section.");

        // Verify entire ancestor chain is active and any Unit equipment in the chain is InService.
        var cursorId = (int?)location.Id;
        var visited = new HashSet<int>();
        while (cursorId is not null)
        {
            if (!visited.Add(cursorId.Value))
            {
                break;
            }

            var node = await db.StorageLocations
                .AsNoTracking()
                .Where(l => l.Id == cursorId.Value)
                .Select(l => new { l.Id, l.ParentId, l.IsActive, l.EquipmentId })
                .FirstOrDefaultAsync(ct)
                ?? throw new NotFoundException(
                    MessageCodes.RetentionLocationNotFound,
                    "Storage location not found.");

            if (!node.IsActive)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationInactive,
                    "An ancestor storage location is inactive.");
            }

            if (node.EquipmentId is int equipmentId)
            {
                var status = await db.EquipmentInventories
                    .AsNoTracking()
                    .Where(e => e.Id == equipmentId)
                    .Select(e => (EquipmentOperationalStatus?)e.Status)
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(
                        MessageCodes.RetentionLocationEquipmentNotFound,
                        "Linked storage equipment not found.");

                if (status != EquipmentOperationalStatus.InService)
                {
                    throw new BusinessRuleException(
                        MessageCodes.RetentionLocationEquipmentOutOfService,
                        "Destination storage unit equipment is not in service.");
                }
            }

            cursorId = node.ParentId;
        }

        string? normalizedPosition = null;
        if (location.GridRows is int rows && location.GridColumns is int cols)
        {
            if (string.IsNullOrWhiteSpace(position))
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionRequired,
                    "Grid position is required for a gridded storage box.");
            }

            normalizedPosition = NormalizeGridPosition(position, rows, cols);
            if (normalizedPosition is null)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionOutOfBounds,
                    $"Position '{position.Trim()}' is outside the box grid.",
                    new Dictionary<string, string> { ["position"] = position.Trim() });
            }

            var occupied = await db.RetainedSamples
                .AsNoTracking()
                .AnyAsync(r =>
                    r.LocationId == location.Id
                    && r.Position == normalizedPosition
                    && r.Status != RetainedSampleStatus.Disposed
                    && (retainedSampleId == null || r.Id != retainedSampleId.Value), ct);

            if (occupied)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionOccupied,
                    $"Position '{normalizedPosition}' is already occupied.",
                    new Dictionary<string, string> { ["position"] = normalizedPosition });
            }
        }
        else if (!string.IsNullOrWhiteSpace(position))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionPositionNotAllowed,
                "A grid position can only be specified for a gridded storage box.");
        }

        return normalizedPosition;
    }

    public static bool IsDisposalLocked(RetainedSampleStatus status) =>
        status is RetainedSampleStatus.DisposalRequested or RetainedSampleStatus.Disposed;

    public const string DisposalLockedReason = "Cannot change custody after disposal has been requested or completed.";

    public static void EnsureCustodyOpen(RetainedSample retained)
    {
        if (IsDisposalLocked(retained.Status))
            throw new BusinessRuleException(MessageCodes.RetentionCannotMoveDisposed, DisposalLockedReason);
    }

    public static Task<int?> FindPhyschemSectionAsync(IMicroLimsDbContext db, CancellationToken ct)
    {
        var code = PhyschemAreas.SectionCode.ToUpperInvariant();
        return db.DocumentSections.AsNoTracking().Where(s => s.Code.ToUpper() == code)
            .OrderBy(s => s.Id).Select(s => (int?)s.Id).FirstOrDefaultAsync(ct);
    }

    public static async Task<IReadOnlyList<int>> GetSampleSectionIdsAsync(
        IMicroLimsDbContext db,
        int sampleId,
        CancellationToken ct)
    {
        var sampleInfo = await db.Samples
            .AsNoTracking()
            .Where(s => s.Id == sampleId)
            .Select(s => new
            {
                OrderSectionIds = s.TestOrders.Where(t => !t.IsSuperseded).Select(t => t.SectionId).ToList(),
                s.AwaitingTestSelection,
                s.PendingTargetSectionIds,
                s.LabSectionId
            })
            .FirstOrDefaultAsync(ct);

        if (sampleInfo is null)
        {
            return Array.Empty<int>();
        }

        var ids = sampleInfo.OrderSectionIds
            .Concat(SampleSectionRollup.PendingSectionIds(
                sampleInfo.AwaitingTestSelection,
                sampleInfo.PendingTargetSectionIds));
        if (sampleInfo.LabSectionId.HasValue)
        {
            ids = ids.Append(sampleInfo.LabSectionId.Value);
        }

        return ids.Distinct().ToList();
    }
}

internal sealed class RetentionConcurrencyException(Exception? cause = null)
    : DbUpdateConcurrencyException("The retention record changed. Reload before submitting again.", cause), ICodedMessage
{
    public string Code => MessageCodes.RetentionVersionConflict;
    public IReadOnlyDictionary<string, string>? Parameters => null;
}
