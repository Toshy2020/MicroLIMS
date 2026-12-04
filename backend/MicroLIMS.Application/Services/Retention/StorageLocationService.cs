using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

/// <summary>
/// Manages hierarchical retained-sample storage locations (Room -> Unit -> Shelf -> Box).
/// </summary>
public sealed class StorageLocationService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scope,
    IAuditEventService? audit = null,
    TimeProvider? timeProvider = null)
{
    private const string AuditEntityName = "StorageLocation";
    private const int MaxGridRows = 26;
    private const int MaxGridColumns = 30;

    private readonly IMicroLimsDbContext _db = db ?? throw new ArgumentNullException(nameof(db));
    private readonly IUserSectionScopeService _scope = scope ?? throw new ArgumentNullException(nameof(scope));
    private readonly IAuditEventService? _audit = audit;
    private readonly TimeProvider _time = timeProvider ?? TimeProvider.System;

    public async Task<IReadOnlyList<StorageLocationDto>> ListAsync(
        int actingUserId,
        int? sectionId = null,
        bool includeInactive = false,
        CancellationToken ct = default)
    {
        var readable = await _scope.GetReadableSectionIdsAsync(actingUserId, ct);
        return await QueryLocations(readable, sectionId, includeInactive).ToListAsync(ct);
    }

    internal IQueryable<StorageLocationDto> QueryLocations(
        IReadOnlyList<int>? readable, int? sectionId, bool includeInactive)
    {
        var query = RetentionHelpers.ReadableLocations(_db, readable);

        if (sectionId is not null)
        {
            query = query.Where(l => l.SectionId == sectionId.Value);
        }

        if (!includeInactive)
        {
            query = query.Where(l => l.IsActive);
        }

        return ProjectDto(query
            .OrderBy(l => l.Level)
            .ThenBy(l => l.Code));
    }

    public async Task<StorageLocationDto> GetByIdAsync(int id, int actingUserId, CancellationToken ct = default)
    {
        var dto = await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == id))
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionLocationNotFound,
                "Storage location not found.");

        await RetentionHelpers.EnsureSectionReadAccessAsync(_scope, actingUserId, dto.SectionId, ct);
        return dto;
    }

    public Task<StorageLocationDto> CreateAsync(
        CreateStorageLocationRequest request,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => CreateCoreAsync(request, actingUserId, ct), ct);

    public Task<StorageLocationDto> UpdateAsync(
        int id,
        UpdateStorageLocationRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => UpdateCoreAsync(id, request, expectedVersion, actingUserId, ct), ct);

    public Task<StorageLocationDto> DeactivateAsync(
        int id,
        string? reason,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => DeactivateCoreAsync(id, reason, expectedVersion, actingUserId, ct), ct);

    public Task<StorageLocationDto> ReactivateAsync(
        int id,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => ReactivateCoreAsync(id, expectedVersion, actingUserId, ct), ct);

    private async Task<StorageLocationDto> CreateCoreAsync(
        CreateStorageLocationRequest request,
        int actingUserId,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);

        var code = NormalizeCode(request.Code);
        var name = NormalizeName(request.Name);
        if (!Enum.IsDefined(request.Level))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationHierarchyInvalid,
                "Invalid storage location level.");
        }

        if (request.SectionId is int requestedSection)
            await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, requestedSection, ct);

        StorageLocation? parent = null;
        if (request.ParentId is int parentId)
        {
            var parentSection = await _db.StorageLocations.AsNoTracking()
                .Where(l => l.Id == parentId).Select(l => (int?)l.SectionId).SingleOrDefaultAsync(ct)
                ?? throw new NotFoundException(MessageCodes.RetentionLocationParentNotFound, "Parent storage location not found.");
            await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, parentSection, ct);

            parent = await _db.StorageLocations
                .AsNoTracking()
                .FirstOrDefaultAsync(l => l.Id == parentId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.RetentionLocationParentNotFound,
                    "Parent storage location not found.");

            if (!parent.IsActive)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationParentInactive,
                    "Cannot create a child under an inactive storage location.");
            }

            if (request.Level <= parent.Level)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationHierarchyInvalid,
                    "Child location level must be lower in the hierarchy than its parent (Room < Unit < Shelf < Box).");
            }

            if (request.SectionId is int requestedSectionId && requestedSectionId != parent.SectionId)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationSectionMismatch,
                    "Child location must belong to the same laboratory section as its parent.");
            }
        }

        var targetSectionId = parent?.SectionId ?? request.SectionId
            ?? await _scope.ResolveSectionForCreateAsync(actingUserId, null, ct);

        await EnsureUniqueCodeAsync(code, excludeId: null, ct);
        await ValidateEquipmentLinkAsync(request.Level, request.EquipmentId, targetSectionId, ct);
        ValidateGridDimensions(request.Level, request.GridRows, request.GridColumns);

        _db.CurrentUserId = actingUserId;
        var entity = new StorageLocation
        {
            Code = code,
            Name = name,
            Level = request.Level,
            ParentId = request.ParentId,
            EquipmentId = request.EquipmentId,
            GridRows = request.GridRows,
            GridColumns = request.GridColumns,
            SectionId = targetSectionId,
            IsActive = true,
            StorageCondition = request.StorageCondition?.Trim(),
            Notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim(),
            CreatedByUserId = actingUserId,
            CreatedAtUtc = _time.GetUtcNow().UtcDateTime
        };

        _db.StorageLocations.Add(entity);
        await _db.SaveChangesAsync(ct);

        await RecordAuditAsync(
            "StorageLocationCreated",
            AuditActionCategory.Configuration,
            entity.Id,
            reason: $"Created {entity.Level} storage location '{entity.Code}'.",
            changes:
            [
                new AuditFieldChange("Code", null, entity.Code),
                new AuditFieldChange("Name", null, entity.Name),
                new AuditFieldChange("Level", null, entity.Level.ToString())
            ],
            ct);

        await _db.SaveChangesAsync(ct);
        return await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == entity.Id)).SingleAsync(ct);
    }

    private async Task<StorageLocationDto> UpdateCoreAsync(
        int id,
        UpdateStorageLocationRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);

        var entity = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionLocationNotFound,
                "Storage location not found.");

        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, entity.SectionId, ct);
        RetentionHelpers.EnsureVersionMatches(entity, expectedVersion);

        var code = NormalizeCode(request.Code);
        var name = NormalizeName(request.Name);

        await EnsureUniqueCodeAsync(code, entity.Id, ct);
        await ValidateEquipmentLinkAsync(entity.Level, request.EquipmentId, entity.SectionId, ct);
        ValidateGridDimensions(entity.Level, request.GridRows, request.GridColumns);

        if (entity.Level == StorageLevel.Box)
        {
            await EnsureGridResizeCompatibleWithOccupantsAsync(entity.Id, request.GridRows, request.GridColumns, ct);
        }

        var oldCode = entity.Code;
        var oldName = entity.Name;

        _db.CurrentUserId = actingUserId;
        entity.Code = code;
        entity.Name = name;
        entity.EquipmentId = request.EquipmentId;
        entity.GridRows = request.GridRows;
        entity.GridColumns = request.GridColumns;
        entity.StorageCondition = request.StorageCondition?.Trim();
        entity.Notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();

        await _db.SaveChangesAsync(ct);

        await RecordAuditAsync(
            "StorageLocationUpdated",
            AuditActionCategory.Configuration,
            entity.Id,
            reason: $"Updated storage location '{entity.Code}'.",
            changes:
            [
                new AuditFieldChange("Code", oldCode, entity.Code),
                new AuditFieldChange("Name", oldName, entity.Name)
            ],
            ct);

        await _db.SaveChangesAsync(ct);
        return await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == entity.Id)).SingleAsync(ct);
    }

    private async Task<StorageLocationDto> DeactivateCoreAsync(
        int id,
        string? reason,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        var entity = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionLocationNotFound,
                "Storage location not found.");

        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, entity.SectionId, ct);
        RetentionHelpers.EnsureVersionMatches(entity, expectedVersion);

        if (!entity.IsActive)
        {
            return await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == entity.Id)).SingleAsync(ct);
        }

        // Rule 3.2 Answer #4: refused while any non-disposed retained sample references this location or any descendant.
        var subtreeIds = await CollectSubtreeIdsAsync(entity.Id, entity.SectionId, ct);
        var hasNotDisposedSample = await _db.RetainedSamples
            .AsNoTracking()
            .AnyAsync(r =>
                r.LocationId != null
                && subtreeIds.Contains(r.LocationId.Value)
                && r.Status != RetainedSampleStatus.Disposed, ct);

        if (hasNotDisposedSample)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationCannotDeactivateInUse,
                "Cannot deactivate this storage location while non-disposed retained samples occupy it or a child location.");
        }

        _db.CurrentUserId = actingUserId;
        entity.IsActive = false;
        await _db.SaveChangesAsync(ct);

        var note = string.IsNullOrWhiteSpace(reason) ? $"Deactivated storage location '{entity.Code}'." : reason.Trim();
        await RecordAuditAsync(
            "StorageLocationDeactivated",
            AuditActionCategory.Configuration,
            entity.Id,
            reason: note,
            changes: [new AuditFieldChange("IsActive", "true", "false")],
            ct);

        await _db.SaveChangesAsync(ct);
        return await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == entity.Id)).SingleAsync(ct);
    }

    private async Task<StorageLocationDto> ReactivateCoreAsync(
        int id,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        var entity = await _db.StorageLocations.FirstOrDefaultAsync(l => l.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionLocationNotFound,
                "Storage location not found.");

        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, entity.SectionId, ct);
        RetentionHelpers.EnsureVersionMatches(entity, expectedVersion);

        if (entity.ParentId is int parentId)
        {
            var parentActive = await _db.StorageLocations
                .AsNoTracking()
                .Where(l => l.Id == parentId)
                .Select(l => l.IsActive)
                .FirstOrDefaultAsync(ct);

            if (!parentActive)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationParentInactive,
                    "Cannot reactivate a location while its parent is inactive.");
            }
        }

        _db.CurrentUserId = actingUserId;
        entity.IsActive = true;
        await _db.SaveChangesAsync(ct);

        await RecordAuditAsync(
            "StorageLocationReactivated",
            AuditActionCategory.Configuration,
            entity.Id,
            reason: $"Reactivated storage location '{entity.Code}'.",
            changes: [new AuditFieldChange("IsActive", "false", "true")],
            ct);

        await _db.SaveChangesAsync(ct);
        return await ProjectDto(_db.StorageLocations.AsNoTracking().Where(l => l.Id == entity.Id)).SingleAsync(ct);
    }

    private async Task<int[]> CollectSubtreeIdsAsync(int rootId, int sectionId, CancellationToken ct)
    {
        var nodes = await _db.StorageLocations
            .AsNoTracking()
            .Where(l => l.SectionId == sectionId)
            .Select(l => new { l.Id, l.ParentId })
            .ToListAsync(ct);

        var childrenByParent = nodes
            .Where(n => n.ParentId.HasValue)
            .GroupBy(n => n.ParentId!.Value)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Id).ToList());

        var result = new HashSet<int> { rootId };
        var queue = new Queue<int>();
        queue.Enqueue(rootId);
        while (queue.Count > 0)
        {
            var current = queue.Dequeue();
            if (!childrenByParent.TryGetValue(current, out var children))
            {
                continue;
            }

            foreach (var childId in children)
            {
                if (result.Add(childId))
                {
                    queue.Enqueue(childId);
                }
            }
        }

        return result.ToArray();
    }

    private static string NormalizeCode(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationCodeRequired,
                "Storage location code is required.");
        }

        return raw.Trim();
    }

    private static string NormalizeName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationNameRequired,
                "Storage location name is required.");
        }

        return raw.Trim();
    }

    private async Task EnsureUniqueCodeAsync(string code, int? excludeId, CancellationToken ct)
    {
        var normalizedLower = code.ToLowerInvariant();
        var duplicate = await _db.StorageLocations
            .AsNoTracking()
            .AnyAsync(l => l.Code.ToLower() == normalizedLower && (excludeId == null || l.Id != excludeId.Value), ct);

        if (duplicate)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationCodeDuplicate,
                $"Storage location code '{code}' already exists.",
                new Dictionary<string, string> { ["code"] = code });
        }
    }

    private async Task ValidateEquipmentLinkAsync(StorageLevel level, int? equipmentId, int sectionId, CancellationToken ct)
    {
        if (equipmentId is null)
        {
            return;
        }

        if (level != StorageLevel.Unit)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationEquipmentOnlyUnit,
                "Equipment may only be linked to Unit-level storage locations.");
        }

        var equipment = await _db.EquipmentInventories
            .AsNoTracking()
            .Where(e => e.Id == equipmentId.Value)
            .Select(e => new { e.Id, e.SectionId })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionLocationEquipmentNotFound,
                "Linked storage equipment not found.");

        if (equipment.SectionId.HasValue && equipment.SectionId.Value != sectionId)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationSectionMismatch,
                "Linked equipment belongs to a different laboratory section.");
        }
    }

    private static void ValidateGridDimensions(StorageLevel level, int? gridRows, int? gridColumns)
    {
        if (gridRows is null && gridColumns is null)
        {
            return;
        }

        if (level != StorageLevel.Box)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationGridOnlyBox,
                "Grid dimensions may only be configured on Box-level storage locations.");
        }

        if (gridRows is null || gridColumns is null
            || gridRows < 1 || gridRows > MaxGridRows
            || gridColumns < 1 || gridColumns > MaxGridColumns)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionLocationGridInvalid,
                "Grid rows must be between 1 and 26, and grid columns must be between 1 and 30.");
        }
    }

    private async Task EnsureGridResizeCompatibleWithOccupantsAsync(
        int locationId,
        int? newRows,
        int? newCols,
        CancellationToken ct)
    {
        var activePositions = await _db.RetainedSamples
            .AsNoTracking()
            .Where(r => r.LocationId == locationId && r.Status != RetainedSampleStatus.Disposed)
            .Select(r => r.Position)
            .ToListAsync(ct);

        if (activePositions.Count == 0)
        {
            return;
        }

        if (newRows is not int rows || newCols is not int cols)
        {
            if (activePositions.Any(p => !string.IsNullOrWhiteSpace(p)))
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionLocationGridInvalid,
                    "Cannot remove grid dimensions while samples occupy grid positions.");
            }
            return;
        }

        foreach (var pos in activePositions)
        {
            if (string.IsNullOrWhiteSpace(pos))
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionRequired,
                    "Cannot convert a box with unpositioned samples to a grid without assigning positions first.");
            }

            if (RetentionHelpers.NormalizeGridPosition(pos, rows, cols) is null)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionOutOfBounds,
                    $"Existing occupied position '{pos}' would fall outside the new grid bounds.",
                    new Dictionary<string, string> { ["position"] = pos });
            }
        }
    }

    private IQueryable<StorageLocationDto> ProjectDto(IQueryable<StorageLocation> query) =>
        query.Select(l => new StorageLocationDto(
            l.Id,
            l.Code,
            l.Name,
            l.Level,
            l.ParentId,
            l.Parent != null ? l.Parent.Code : null,
            l.Parent != null ? l.Parent.Name : null,
            l.EquipmentId,
            l.Equipment != null ? l.Equipment.Code : null,
            l.Equipment != null ? l.Equipment.Status : null,
            l.GridRows,
            l.GridColumns,
            l.SectionId,
            l.Section != null ? l.Section.Name : string.Empty,
            l.IsActive,
            l.Notes,
            _db.RetainedSamples.Count(r => r.LocationId == l.Id && r.Status != RetainedSampleStatus.Disposed),
            l.Version,
            l.StorageCondition));

    private async Task RecordAuditAsync(
        string action,
        AuditActionCategory category,
        int entityId,
        string reason,
        IEnumerable<AuditFieldChange> changes,
        CancellationToken ct)
    {
        if (_audit is null)
        {
            return;
        }

        await _audit.RecordUserEventAsync(
            action,
            category,
            AuditEntityName,
            reason: reason,
            changes: changes,
            entityId: entityId.ToString(CultureInfo.InvariantCulture),
            cancellationToken: ct);
    }
}
