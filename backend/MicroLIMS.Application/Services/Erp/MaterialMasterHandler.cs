using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Services.Erp;

// Narrow test-only seam (no-op when null in production) that lets concurrency
// tests synchronize contenders after the handler's existence check and before insert.
internal interface IErpInboundRaceHook
{
    Task AfterExistenceCheckBeforeInsertAsync(string messageType, string businessKey, CancellationToken ct);
}

public sealed record PostCommitErpNotification(
    string Type,
    int SectionId,
    string? TargetType,
    int? TargetId,
    int? SampleId,
    string? DedupeKey,
    string Message);

public sealed record ErpInboundOutcome(
    bool Accepted,
    IReadOnlyList<string> Reasons,
    string? ResultEntity,
    int? ResultId,
    IReadOnlyList<PostCommitErpNotification> Notifications);

internal static class ErpInboundPayloadHelper
{
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static bool TryDeserialize<T>(JsonElement element, out T? payload, out string? error)
    {
        try
        {
            if (element.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
            {
                payload = default;
                error = "Message payload is required.";
                return false;
            }

            payload = element.Deserialize<T>(JsonOptions);
            if (payload is null)
            {
                error = "Message payload could not be parsed.";
                return false;
            }

            error = null;
            return true;
        }
        catch (JsonException ex)
        {
            payload = default;
            error = $"Invalid message payload: {ex.Message}";
            return false;
        }
    }

    public static string? ValidateRequiredText(string? raw, int maxLength, string fieldLabel, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            errors.Add($"{fieldLabel} is required.");
            return null;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length > maxLength)
        {
            errors.Add($"{fieldLabel} cannot exceed {maxLength} characters.");
            return null;
        }

        return trimmed;
    }

    public static string? ValidateOptionalText(string? raw, int maxLength, string fieldLabel, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return null;

        var trimmed = raw.Trim();
        if (trimmed.Length > maxLength)
        {
            errors.Add($"{fieldLabel} cannot exceed {maxLength} characters.");
            return null;
        }

        return trimmed;
    }

    public static DateTime? NormalizeOptionalUtc(DateTime? value) =>
        value switch
        {
            null => null,
            { Kind: DateTimeKind.Utc } dt => dt,
            { Kind: DateTimeKind.Local } dt => dt.ToUniversalTime(),
            var dt => DateTime.SpecifyKind(dt.Value, DateTimeKind.Utc)
        };

    public static async Task<List<int>> ResolveMappedSectionIdsAsync(
        IMicroLimsDbContext db, string plant, CancellationToken ct)
    {
        var plantLower = plant.ToLowerInvariant();
        return await db.ErpPlantMappings.AsNoTracking()
            .Where(m => m.IsActive
                        && m.Plant.ToLower() == plantLower
                        && m.Section != null
                        && m.Section.IsActive)
            .Select(m => m.SectionId)
            .Distinct()
            .OrderBy(id => id)
            .ToListAsync(ct);
    }

    public static IReadOnlyList<int> ParseSectionIds(string? sectionIdsJson)
    {
        if (string.IsNullOrWhiteSpace(sectionIdsJson))
            return Array.Empty<int>();

        try
        {
            var ids = JsonSerializer.Deserialize<int[]>(sectionIdsJson, JsonOptions);
            return ids is { Length: > 0 } ? ids.Distinct().ToArray() : Array.Empty<int>();
        }
        catch (JsonException)
        {
            return Array.Empty<int>();
        }
    }

    public static ErpInboundOutcome Refused(params string[] reasons) =>
        new(false, reasons, null, null, Array.Empty<PostCommitErpNotification>());

    public static ErpInboundOutcome RefusedList(IReadOnlyList<string> reasons) =>
        new(false, reasons, null, null, Array.Empty<PostCommitErpNotification>());
}

public sealed class MaterialMasterHandler
{
    public const int MaxMaterialNumberLength = 100;
    public const int MaxItemCodeLength = 50;
    public const int MaxNameLength = 200;
    public const int MaxSapCategoryLength = 50;
    public const int MaxPlantLength = 50;

    private readonly IMicroLimsDbContext _db;
    private readonly IErpInboundRaceHook? _raceHook;

    internal MaterialMasterHandler(IMicroLimsDbContext db, IErpInboundRaceHook? raceHook = null)
    {
        _db = db;
        _raceHook = raceHook;
    }

    public async Task<ErpInboundOutcome> HandleAsync(JsonElement payloadElement, CancellationToken ct)
    {
        if (!ErpInboundPayloadHelper.TryDeserialize<MaterialMasterPayload>(payloadElement, out var payload, out var parseError) || payload is null)
            return ErpInboundPayloadHelper.Refused(parseError!);

        var errors = new List<string>();
        var materialNumber = ErpInboundPayloadHelper.ValidateRequiredText(payload.MaterialNumber, MaxMaterialNumberLength, "MaterialNumber", errors);
        var name = ErpInboundPayloadHelper.ValidateRequiredText(payload.Name, MaxNameLength, "Name", errors);
        var sapCategory = ErpInboundPayloadHelper.ValidateOptionalText(payload.SapCategory, MaxSapCategoryLength, "SapCategory", errors);
        var plant = ErpInboundPayloadHelper.ValidateOptionalText(payload.Plant, MaxPlantLength, "Plant", errors);
        if (errors.Count > 0)
            return ErpInboundPayloadHelper.RefusedList(errors);

        // 1. Known material by ExternalCode: update Name only; never alter Code, IsActive, Specs or Tests.
        var known = await _db.Items.FirstOrDefaultAsync(i => i.ExternalCode == materialNumber, ct);
        if (known is not null)
        {
            if (!string.Equals(known.Name, name, StringComparison.Ordinal))
            {
                known.Name = name!;
                await _db.SaveChangesAsync(ct);
            }

            return new ErpInboundOutcome(true, Array.Empty<string>(), nameof(Item), known.Id, Array.Empty<PostCommitErpNotification>());
        }

        // 2. Existing Item with matching Code: link ExternalCode if unset, refuse if linked to a different ExternalCode.
        var existingByCode = await _db.Items.FirstOrDefaultAsync(i => i.Code == materialNumber, ct);
        if (existingByCode is not null)
        {
            if (!string.IsNullOrEmpty(existingByCode.ExternalCode))
            {
                return ErpInboundPayloadHelper.Refused(
                    $"Item '{existingByCode.Code}' is already linked to a different external code '{existingByCode.ExternalCode}'.");
            }

            existingByCode.ExternalCode = materialNumber;
            existingByCode.Name = name!;
            await _db.SaveChangesAsync(ct);

            var linkSectionIds = new HashSet<int>();
            if (!string.IsNullOrEmpty(plant))
            {
                foreach (var sid in await ErpInboundPayloadHelper.ResolveMappedSectionIdsAsync(_db, plant, ct))
                    linkSectionIds.Add(sid);
            }

            var assignedSectionIds = await _db.SampleTests.AsNoTracking()
                .Where(st => st.ItemId == existingByCode.Id)
                .Join(
                    _db.TestDefinitions.AsNoTracking().Where(td => td.IsActive),
                    st => st.TestCode,
                    td => td.Code,
                    (_, td) => td.SectionId)
                .Distinct()
                .ToListAsync(ct);
            foreach (var sid in assignedSectionIds)
                linkSectionIds.Add(sid);

            var linkNotifications = linkSectionIds
                .OrderBy(id => id)
                .Select(sectionId => new PostCommitErpNotification(
                    "ErpItemLinkedByCode",
                    sectionId,
                    nameof(Item),
                    existingByCode.Id,
                    null,
                    $"erp-item-linked:{existingByCode.Id}:sec:{sectionId}",
                    $"Existing item '{existingByCode.Code}' was linked to ERP material '{materialNumber}' and renamed to '{existingByCode.Name}'."))
                .ToList();

            return new ErpInboundOutcome(
                true,
                new[] { "Linked existing item by code" },
                nameof(Item),
                existingByCode.Id,
                linkNotifications);
        }

        // 3. New material: validate code length, active category mapping, and optional plant mapping.
        if (materialNumber!.Length > MaxItemCodeLength)
            errors.Add($"MaterialNumber cannot exceed {MaxItemCodeLength} characters when creating a new item.");

        Domain.Enums.SampleCategory? mappedCategory = null;
        if (string.IsNullOrEmpty(sapCategory))
        {
            errors.Add("SapCategory is required when creating a new material.");
        }
        else
        {
            var catLower = sapCategory.ToLowerInvariant();
            var catMapping = await _db.ErpCategoryMappings.AsNoTracking()
                .FirstOrDefaultAsync(m => m.IsActive && m.SapCategory.ToLower() == catLower, ct);
            if (catMapping is null)
                errors.Add($"SAP category '{sapCategory}' has no active category mapping.");
            else
                mappedCategory = catMapping.SampleCategory;
        }

        var mappedSectionIds = new List<int>();
        if (!string.IsNullOrEmpty(plant))
        {
            mappedSectionIds = await ErpInboundPayloadHelper.ResolveMappedSectionIdsAsync(_db, plant, ct);
            if (mappedSectionIds.Count == 0)
                errors.Add($"Plant '{plant}' has no active laboratory section mapping.");
        }

        if (errors.Count > 0)
            return ErpInboundPayloadHelper.RefusedList(errors);

        if (_raceHook is not null)
            await _raceHook.AfterExistenceCheckBeforeInsertAsync(ErpInboxService.TypeMaterialMaster, materialNumber!, ct);

        var item = new Item
        {
            Code = materialNumber,
            ExternalCode = materialNumber,
            Name = name!,
            Category = mappedCategory!.Value,
            IsActive = false
        };

        _db.Items.Add(item);
        await _db.SaveChangesAsync(ct);

        var notifications = mappedSectionIds
            .Select(sectionId => new PostCommitErpNotification(
                "ErpNewInactiveItem",
                sectionId,
                nameof(Item),
                item.Id,
                null,
                $"erp-new-item:{item.Id}:sec:{sectionId}",
                $"New ERP material '{item.Code}' ({item.Name}) was created as inactive and requires test & specification setup."))
            .ToList();

        return new ErpInboundOutcome(true, Array.Empty<string>(), nameof(Item), item.Id, notifications);
    }
}
