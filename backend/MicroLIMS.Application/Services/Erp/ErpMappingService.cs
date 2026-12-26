using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

// Manages SAP QM configuration mappings: Plant -> Section, SAP Material Category -> SampleCategory,
// Decision ("Approved"/"Rejected") -> SAP Usage Decision Code, and Test/Parameter -> SAP Characteristic.
public class ErpMappingService
{
    public const int MaxPlantLength = 50;
    public const int MaxSapCategoryLength = 50;
    public const int MaxSapCodeLength = 50;
    public const int MaxTestCodeLength = 50;
    public const int MaxParameterNameLength = 200;
    public const int MaxCharacteristicLength = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;

    public ErpMappingService(IMicroLimsDbContext db, IAuditEventService audit)
    {
        _db = db;
        _audit = audit;
    }

    public async Task<ErpMappingsOverviewDto> GetOverviewAsync(CancellationToken ct = default)
    {
        var plants = await ListPlantMappingsAsync(ct);
        var categories = await ListCategoryMappingsAsync(ct);
        var decisions = await ListDecisionMappingsAsync(ct);
        var characteristics = await ListCharacteristicMappingsAsync(ct);
        return new ErpMappingsOverviewDto(plants, categories, decisions, characteristics);
    }

    // --- Plant Mappings ---

    public async Task<IReadOnlyList<ErpPlantMappingDto>> ListPlantMappingsAsync(CancellationToken ct = default) =>
        await _db.ErpPlantMappings.AsNoTracking()
            .OrderBy(m => m.Plant)
            .ThenBy(m => m.Section!.Code)
            .Select(m => new ErpPlantMappingDto(
                m.Id,
                m.Version,
                m.Plant,
                m.SectionId,
                m.Section != null ? m.Section.Code : string.Empty,
                m.Section != null ? m.Section.Name : string.Empty,
                m.IsActive))
            .ToListAsync(ct);

    public Task<ErpPlantMappingDto> CreatePlantMappingAsync(
        SaveErpPlantMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var plant = RequireTrimmed(request.Plant, MaxPlantLength, MessageCodes.ErpPlantRequired, "Plant code is required.", MessageCodes.ErpPlantTooLong, "Plant code");
            var section = await RequireActiveSectionAsync(request.SectionId, ct);

            var plantLower = plant.ToLowerInvariant();
            if (await _db.ErpPlantMappings.AsNoTracking().AnyAsync(m => m.Plant.ToLower() == plantLower && m.SectionId == section.Id, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpPlantMappingDuplicate,
                    $"A mapping for plant '{plant}' and section '{section.Code}' already exists.",
                    new Dictionary<string, string> { ["plant"] = plant, ["sectionCode"] = section.Code });
            }

            var entity = new ErpPlantMapping
            {
                Plant = plant,
                SectionId = section.Id,
                IsActive = true
            };

            _db.CurrentUserId = userId;
            _db.ErpPlantMappings.Add(entity);
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_PLANT_MAPPING_CREATED", nameof(ErpPlantMapping), entity.Id, userId, $"{entity.Plant} -> {section.Code}", null, ct);
            return new ErpPlantMappingDto(entity.Id, entity.Version, entity.Plant, entity.SectionId, section.Code, section.Name, entity.IsActive);
        }, ct);

    public Task<ErpPlantMappingDto> UpdatePlantMappingAsync(
        int id, SaveErpPlantMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpPlantMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpPlantMappingNotFound, $"Plant mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            var plant = RequireTrimmed(request.Plant, MaxPlantLength, MessageCodes.ErpPlantRequired, "Plant code is required.", MessageCodes.ErpPlantTooLong, "Plant code");
            var section = await RequireActiveSectionAsync(request.SectionId, ct);

            var plantLower = plant.ToLowerInvariant();
            if (await _db.ErpPlantMappings.AsNoTracking().AnyAsync(m => m.Id != id && m.Plant.ToLower() == plantLower && m.SectionId == section.Id, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpPlantMappingDuplicate,
                    $"A mapping for plant '{plant}' and section '{section.Code}' already exists.",
                    new Dictionary<string, string> { ["plant"] = plant, ["sectionCode"] = section.Code });
            }

            _db.CurrentUserId = userId;
            entity.Plant = plant;
            entity.SectionId = section.Id;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_PLANT_MAPPING_UPDATED", nameof(ErpPlantMapping), entity.Id, userId, $"{entity.Plant} -> {section.Code}", null, ct);
            return new ErpPlantMappingDto(entity.Id, entity.Version, entity.Plant, entity.SectionId, section.Code, section.Name, entity.IsActive);
        }, ct);

    public Task<ErpPlantMappingDto> SetPlantMappingActiveAsync(
        int id, bool isActive, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpPlantMappings.Include(m => m.Section).FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpPlantMappingNotFound, $"Plant mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            // As on create and update: a mapping cannot be put back onto an inactive laboratory section.
            if (isActive)
                await RequireActiveSectionAsync(entity.SectionId, ct);

            _db.CurrentUserId = userId;
            entity.IsActive = isActive;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync(
                isActive ? "ERP_PLANT_MAPPING_REACTIVATED" : "ERP_PLANT_MAPPING_DEACTIVATED",
                nameof(ErpPlantMapping),
                entity.Id,
                userId,
                $"{entity.Plant} -> {entity.Section?.Code ?? entity.SectionId.ToString(CultureInfo.InvariantCulture)}",
                null,
                ct);

            return new ErpPlantMappingDto(
                entity.Id, entity.Version, entity.Plant, entity.SectionId,
                entity.Section?.Code ?? string.Empty, entity.Section?.Name ?? string.Empty, entity.IsActive);
        }, ct);

    // --- Category Mappings ---

    public async Task<IReadOnlyList<ErpCategoryMappingDto>> ListCategoryMappingsAsync(CancellationToken ct = default) =>
        await _db.ErpCategoryMappings.AsNoTracking()
            .OrderBy(m => m.SapCategory)
            .Select(m => new ErpCategoryMappingDto(m.Id, m.Version, m.SapCategory, m.SampleCategory, m.IsActive))
            .ToListAsync(ct);

    public Task<ErpCategoryMappingDto> CreateCategoryMappingAsync(
        SaveErpCategoryMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var sapCategory = RequireTrimmed(request.SapCategory, MaxSapCategoryLength, MessageCodes.ErpSapCategoryRequired, "SAP category is required.", MessageCodes.ErpSapCategoryTooLong, "SAP category");
            if (!Enum.IsDefined(request.SampleCategory))
                throw new BusinessRuleException(MessageCodes.ErpSampleCategoryInvalid, "Select a valid sample category.");

            var catLower = sapCategory.ToLowerInvariant();
            if (await _db.ErpCategoryMappings.AsNoTracking().AnyAsync(m => m.SapCategory.ToLower() == catLower, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpCategoryMappingDuplicate,
                    $"A mapping for SAP category '{sapCategory}' already exists.",
                    new Dictionary<string, string> { ["sapCategory"] = sapCategory });
            }

            var entity = new ErpCategoryMapping
            {
                SapCategory = sapCategory,
                SampleCategory = request.SampleCategory,
                IsActive = true
            };

            _db.CurrentUserId = userId;
            _db.ErpCategoryMappings.Add(entity);
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_CATEGORY_MAPPING_CREATED", nameof(ErpCategoryMapping), entity.Id, userId, $"{entity.SapCategory} -> {entity.SampleCategory}", null, ct);
            return new ErpCategoryMappingDto(entity.Id, entity.Version, entity.SapCategory, entity.SampleCategory, entity.IsActive);
        }, ct);

    public Task<ErpCategoryMappingDto> UpdateCategoryMappingAsync(
        int id, SaveErpCategoryMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpCategoryMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpCategoryMappingNotFound, $"Category mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            var sapCategory = RequireTrimmed(request.SapCategory, MaxSapCategoryLength, MessageCodes.ErpSapCategoryRequired, "SAP category is required.", MessageCodes.ErpSapCategoryTooLong, "SAP category");
            if (!Enum.IsDefined(request.SampleCategory))
                throw new BusinessRuleException(MessageCodes.ErpSampleCategoryInvalid, "Select a valid sample category.");

            var catLower = sapCategory.ToLowerInvariant();
            if (await _db.ErpCategoryMappings.AsNoTracking().AnyAsync(m => m.Id != id && m.SapCategory.ToLower() == catLower, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpCategoryMappingDuplicate,
                    $"A mapping for SAP category '{sapCategory}' already exists.",
                    new Dictionary<string, string> { ["sapCategory"] = sapCategory });
            }

            _db.CurrentUserId = userId;
            entity.SapCategory = sapCategory;
            entity.SampleCategory = request.SampleCategory;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_CATEGORY_MAPPING_UPDATED", nameof(ErpCategoryMapping), entity.Id, userId, $"{entity.SapCategory} -> {entity.SampleCategory}", null, ct);
            return new ErpCategoryMappingDto(entity.Id, entity.Version, entity.SapCategory, entity.SampleCategory, entity.IsActive);
        }, ct);

    public Task<ErpCategoryMappingDto> SetCategoryMappingActiveAsync(
        int id, bool isActive, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpCategoryMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpCategoryMappingNotFound, $"Category mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            _db.CurrentUserId = userId;
            entity.IsActive = isActive;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync(
                isActive ? "ERP_CATEGORY_MAPPING_REACTIVATED" : "ERP_CATEGORY_MAPPING_DEACTIVATED",
                nameof(ErpCategoryMapping),
                entity.Id,
                userId,
                $"{entity.SapCategory} -> {entity.SampleCategory}",
                null,
                ct);

            return new ErpCategoryMappingDto(entity.Id, entity.Version, entity.SapCategory, entity.SampleCategory, entity.IsActive);
        }, ct);

    // --- Decision Mappings ---

    public async Task<IReadOnlyList<ErpDecisionMappingDto>> ListDecisionMappingsAsync(CancellationToken ct = default) =>
        await _db.ErpDecisionMappings.AsNoTracking()
            .OrderBy(m => m.Decision)
            .Select(m => new ErpDecisionMappingDto(m.Id, m.Version, m.Decision, m.SapCode, m.IsActive))
            .ToListAsync(ct);

    public Task<ErpDecisionMappingDto> CreateDecisionMappingAsync(
        SaveErpDecisionMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var decision = NormalizeDecision(request.Decision);
            var sapCode = RequireTrimmed(request.SapCode, MaxSapCodeLength, MessageCodes.ErpSapCodeRequired, "SAP usage decision code is required.", MessageCodes.ErpSapCodeTooLong, "SAP usage decision code");

            if (await _db.ErpDecisionMappings.AsNoTracking().AnyAsync(m => m.Decision == decision, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpDecisionMappingDuplicate,
                    $"A mapping for decision '{decision}' already exists.",
                    new Dictionary<string, string> { ["decision"] = decision });
            }

            var entity = new ErpDecisionMapping
            {
                Decision = decision,
                SapCode = sapCode,
                IsActive = true
            };

            _db.CurrentUserId = userId;
            _db.ErpDecisionMappings.Add(entity);
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_DECISION_MAPPING_CREATED", nameof(ErpDecisionMapping), entity.Id, userId, $"{entity.Decision} -> {entity.SapCode}", null, ct);
            return new ErpDecisionMappingDto(entity.Id, entity.Version, entity.Decision, entity.SapCode, entity.IsActive);
        }, ct);

    public Task<ErpDecisionMappingDto> UpdateDecisionMappingAsync(
        int id, SaveErpDecisionMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpDecisionMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpDecisionMappingNotFound, $"Decision mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            var decision = NormalizeDecision(request.Decision);
            var sapCode = RequireTrimmed(request.SapCode, MaxSapCodeLength, MessageCodes.ErpSapCodeRequired, "SAP usage decision code is required.", MessageCodes.ErpSapCodeTooLong, "SAP usage decision code");

            if (await _db.ErpDecisionMappings.AsNoTracking().AnyAsync(m => m.Id != id && m.Decision == decision, ct))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpDecisionMappingDuplicate,
                    $"A mapping for decision '{decision}' already exists.",
                    new Dictionary<string, string> { ["decision"] = decision });
            }

            _db.CurrentUserId = userId;
            entity.Decision = decision;
            entity.SapCode = sapCode;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_DECISION_MAPPING_UPDATED", nameof(ErpDecisionMapping), entity.Id, userId, $"{entity.Decision} -> {entity.SapCode}", null, ct);
            return new ErpDecisionMappingDto(entity.Id, entity.Version, entity.Decision, entity.SapCode, entity.IsActive);
        }, ct);

    public Task<ErpDecisionMappingDto> SetDecisionMappingActiveAsync(
        int id, bool isActive, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpDecisionMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpDecisionMappingNotFound, $"Decision mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            _db.CurrentUserId = userId;
            entity.IsActive = isActive;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync(
                isActive ? "ERP_DECISION_MAPPING_REACTIVATED" : "ERP_DECISION_MAPPING_DEACTIVATED",
                nameof(ErpDecisionMapping),
                entity.Id,
                userId,
                $"{entity.Decision} -> {entity.SapCode}",
                null,
                ct);

            return new ErpDecisionMappingDto(entity.Id, entity.Version, entity.Decision, entity.SapCode, entity.IsActive);
        }, ct);

    // --- Characteristic Mappings ---

    public async Task<IReadOnlyList<ErpCharacteristicMappingDto>> ListCharacteristicMappingsAsync(CancellationToken ct = default) =>
        await _db.ErpCharacteristicMappings.AsNoTracking()
            .OrderBy(m => m.TestCode)
            .ThenBy(m => m.ParameterName)
            .Select(m => new ErpCharacteristicMappingDto(m.Id, m.Version, m.TestCode, m.ParameterName, m.Characteristic, m.IsActive))
            .ToListAsync(ct);

    public Task<ErpCharacteristicMappingDto> CreateCharacteristicMappingAsync(
        SaveErpCharacteristicMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var (testCode, parameterName, characteristic) = await ValidateCharacteristicRequestAsync(request, excludeId: null, ct);

            var entity = new ErpCharacteristicMapping
            {
                TestCode = testCode,
                ParameterName = parameterName,
                Characteristic = characteristic,
                IsActive = true
            };

            _db.CurrentUserId = userId;
            _db.ErpCharacteristicMappings.Add(entity);
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_CHARACTERISTIC_MAPPING_CREATED", nameof(ErpCharacteristicMapping), entity.Id, userId, $"{entity.TestCode}:{entity.ParameterName ?? "*"} -> {entity.Characteristic}", null, ct);
            return new ErpCharacteristicMappingDto(entity.Id, entity.Version, entity.TestCode, entity.ParameterName, entity.Characteristic, entity.IsActive);
        }, ct);

    public Task<ErpCharacteristicMappingDto> UpdateCharacteristicMappingAsync(
        int id, SaveErpCharacteristicMappingRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpCharacteristicMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpCharacteristicMappingNotFound, $"Characteristic mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            var (testCode, parameterName, characteristic) = await ValidateCharacteristicRequestAsync(request, excludeId: id, ct);

            _db.CurrentUserId = userId;
            entity.TestCode = testCode;
            entity.ParameterName = parameterName;
            entity.Characteristic = characteristic;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync("ERP_CHARACTERISTIC_MAPPING_UPDATED", nameof(ErpCharacteristicMapping), entity.Id, userId, $"{entity.TestCode}:{entity.ParameterName ?? "*"} -> {entity.Characteristic}", null, ct);
            return new ErpCharacteristicMappingDto(entity.Id, entity.Version, entity.TestCode, entity.ParameterName, entity.Characteristic, entity.IsActive);
        }, ct);

    public Task<ErpCharacteristicMappingDto> SetCharacteristicMappingActiveAsync(
        int id, bool isActive, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var entity = await _db.ErpCharacteristicMappings.FirstOrDefaultAsync(m => m.Id == id, ct)
                ?? throw NotFound(MessageCodes.ErpCharacteristicMappingNotFound, $"Characteristic mapping {id} was not found.", id);
            RecordVersion.EnsureCurrent(_db, entity);

            _db.CurrentUserId = userId;
            entity.IsActive = isActive;
            await _db.SaveChangesAsync(ct);

            await AuditConfigAsync(
                isActive ? "ERP_CHARACTERISTIC_MAPPING_REACTIVATED" : "ERP_CHARACTERISTIC_MAPPING_DEACTIVATED",
                nameof(ErpCharacteristicMapping),
                entity.Id,
                userId,
                $"{entity.TestCode}:{entity.ParameterName ?? "*"} -> {entity.Characteristic}",
                null,
                ct);

            return new ErpCharacteristicMappingDto(entity.Id, entity.Version, entity.TestCode, entity.ParameterName, entity.Characteristic, entity.IsActive);
        }, ct);

    // --- Helpers ---

    private async Task<DocumentSection> RequireActiveSectionAsync(int sectionId, CancellationToken ct)
    {
        var section = await _db.DocumentSections.AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == sectionId, ct)
            ?? throw new NotFoundException(
                MessageCodes.ErpSectionNotFound,
                $"Laboratory section {sectionId} was not found.",
                new Dictionary<string, string> { ["sectionId"] = sectionId.ToString(CultureInfo.InvariantCulture) });

        if (!section.IsActive)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpSectionInactive,
                $"Laboratory section {section.Code} is inactive.",
                new Dictionary<string, string> { ["sectionCode"] = section.Code });
        }

        return section;
    }

    private async Task<(string TestCode, string? ParameterName, string Characteristic)> ValidateCharacteristicRequestAsync(
        SaveErpCharacteristicMappingRequest request, int? excludeId, CancellationToken ct)
    {
        var testCode = RequireTrimmed(request.TestCode, MaxTestCodeLength, MessageCodes.ErpTestCodeRequired, "Test code is required.", MessageCodes.ErpTestCodeTooLong, "Test code");
        var characteristic = RequireTrimmed(request.Characteristic, MaxCharacteristicLength, MessageCodes.ErpCharacteristicRequired, "SAP characteristic is required.", MessageCodes.ErpCharacteristicTooLong, "SAP characteristic");

        string? parameterName = null;
        if (!string.IsNullOrWhiteSpace(request.ParameterName))
        {
            parameterName = request.ParameterName.Trim();
            if (parameterName.Length > MaxParameterNameLength)
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpParameterNameTooLong,
                    $"Parameter name cannot exceed {MaxParameterNameLength} characters.",
                    new Dictionary<string, string> { ["maxLength"] = MaxParameterNameLength.ToString(CultureInfo.InvariantCulture) });
            }
        }

        var testExists = await _db.TestDefinitions.AsNoTracking().AnyAsync(t => t.Code == testCode, ct);
        if (!testExists)
        {
            throw new NotFoundException(
                MessageCodes.ErpTestDefinitionNotFound,
                $"Test definition '{testCode}' was not found.",
                new Dictionary<string, string> { ["testCode"] = testCode });
        }

        var duplicate = await _db.ErpCharacteristicMappings.AsNoTracking()
            .AnyAsync(m => (excludeId == null || m.Id != excludeId.Value)
                        && m.TestCode == testCode
                        && m.ParameterName == parameterName, ct);
        if (duplicate)
        {
            throw new BusinessRuleException(
                MessageCodes.ErpCharacteristicMappingDuplicate,
                $"A characteristic mapping for test '{testCode}' already exists.",
                new Dictionary<string, string> { ["testCode"] = testCode });
        }

        return (testCode, parameterName, characteristic);
    }

    private static string NormalizeDecision(string? decision)
    {
        if (string.Equals(decision?.Trim(), "Approved", StringComparison.OrdinalIgnoreCase))
            return "Approved";
        if (string.Equals(decision?.Trim(), "Rejected", StringComparison.OrdinalIgnoreCase))
            return "Rejected";
        throw new BusinessRuleException(MessageCodes.ErpDecisionInvalid, "Decision must be 'Approved' or 'Rejected'.");
    }

    private static string RequireTrimmed(
        string? value,
        int maxLength,
        string requiredCode,
        string requiredMessage,
        string tooLongCode,
        string label)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw RuleError(requiredCode, requiredMessage);

        var trimmed = value.Trim();
        if (trimmed.Length > maxLength)
        {
            throw RuleError(
                tooLongCode,
                $"{label} cannot exceed {maxLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = maxLength.ToString(CultureInfo.InvariantCulture) });
        }

        return trimmed;
    }

    private static BusinessRuleException RuleError(string code, string message, Dictionary<string, string>? parameters = null) =>
        parameters is null ? new BusinessRuleException(code, message) : new BusinessRuleException(code, message, parameters);

    private static NotFoundException NotFound(string code, string message, int mappingId) =>
        new(code, message, new Dictionary<string, string> { ["mappingId"] = mappingId.ToString(CultureInfo.InvariantCulture) });

    private async Task AuditConfigAsync(
        string actionCode, string recordType, int recordId, int userId, string sourceContext, string? reason, CancellationToken ct)
    {
        _db.CurrentUserId = userId;
        await _audit.RecordUserEventAsync(
            actionCode,
            AuditActionCategory.Configuration,
            recordType,
            reason: reason,
            entityId: recordId.ToString(CultureInfo.InvariantCulture),
            sourceContext: sourceContext,
            cancellationToken: ct);
    }
}
