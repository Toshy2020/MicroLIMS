using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;

namespace MicroLIMS.Application.Services;

public record UpdateIncubatorSetPointRequest(decimal NewSetPoint, string Reason);

public record IncubatorSetPointHistoryDto(
    int Id,
    int EquipmentId,
    decimal PreviousSetPoint,
    decimal NewSetPoint,
    string Reason,
    int ChangedByUserId,
    string ChangedByName,
    DateTime ChangedAt);

public record SaveAutoclaveProgramRequest(
    int? Id,
    int EquipmentId,
    string ProgramCode,
    string ProgramName,
    string LoadType,
    decimal Temperature,
    int CycleTimeMinutes,
    bool IsActive = true,
    string? Comment = null);

public record AutoclaveProgramDto(
    int Id,
    int EquipmentId,
    string AutoclaveCode,
    string AutoclaveName,
    string ProgramCode,
    string ProgramName,
    string LoadType,
    decimal Temperature,
    int CycleTimeMinutes,
    bool IsActive,
    int CreatedByUserId,
    DateTime CreatedAt,
    int LastModifiedByUserId,
    DateTime LastModifiedAt)
{
    // The record's row version, sent back as If-Match with an edit.
    public uint Version { get; init; }
}

public record AutoclaveProgramHistoryDto(
    int Id,
    int AutoclaveProgramId,
    string Action,
    string ProgramCode,
    string PreviousProgramName,
    string NewProgramName,
    string PreviousLoadType,
    string NewLoadType,
    decimal PreviousTemperature,
    decimal NewTemperature,
    int PreviousCycleTimeMinutes,
    int NewCycleTimeMinutes,
    bool PreviousIsActive,
    bool NewIsActive,
    string Comment,
    int ChangedByUserId,
    string ChangedByName,
    DateTime ChangedAt);

public record EquipmentConfigurationSummaryDto(
    int Id,
    string Name,
    string Code,
    EquipmentType Type,
    string? Location,
    decimal? SetPointTemperature,
    DateTime? CalibrationDueDate,
    int? EquipmentInventoryId,
    string? InventoryStatus,
    string? InventoryLocation,
    int ConfiguredProgramCount,
    string? SerialNumber = null,
    string? ManufacturerName = null,
    int? SectionId = null)
{
    // The equipment's row version, sent back as If-Match with an edit.
    public uint Version { get; init; }
}

public class EquipmentConfigurationService
{
    private readonly IMicroLimsDbContext _db;
    private readonly TimeProvider _time;

    public EquipmentConfigurationService(IMicroLimsDbContext db, TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
    }

    public async Task<List<EquipmentConfigurationSummaryDto>> GetConfiguredEquipmentSummaryAsync()
    {
        var masterEquipment = await _db.Equipment.OrderBy(e => e.Type).ThenBy(e => e.Code).ToListAsync();
        var inventoryEquipment = await _db.EquipmentInventories.ToListAsync();
        var allPrograms = await _db.AutoclavePrograms.ToListAsync();
        var programCounts = allPrograms
            .GroupBy(p => p.EquipmentId)
            .ToDictionary(g => g.Key, g => g.Count());

        var result = new List<EquipmentConfigurationSummaryDto>();

        foreach (var eq in masterEquipment)
        {
            var inv = inventoryEquipment.FirstOrDefault(i => string.Equals(i.Code, eq.Code, StringComparison.OrdinalIgnoreCase));
            int pCount = programCounts.GetValueOrDefault(eq.Id, 0);

            result.Add(new EquipmentConfigurationSummaryDto(
                eq.Id,
                eq.Name,
                eq.Code,
                eq.Type,
                eq.Location ?? inv?.Location,
                eq.SetPointTemperature,
                eq.CalibrationDueDate ?? inv?.CalibrationDueDate,
                inv?.Id,
                inv?.Status.ToString() ?? "InService",
                inv?.Location ?? eq.Location,
                pCount,
                inv?.SerialNumber,
                inv?.ManufacturerName,
                eq.SectionId
            ) { Version = eq.Version });
        }

        return result;
    }

    public async Task<EquipmentResponse> LinkInventoryEquipmentToMasterAsync(int inventoryEquipmentId, int userId)
    {
        var inv = await _db.EquipmentInventories.FindAsync(inventoryEquipmentId)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigInventoryEquipmentNotFound, $"Inventory equipment {inventoryEquipmentId} not found.",
                new Dictionary<string, string> { ["inventoryEquipmentId"] = inventoryEquipmentId.ToString(CultureInfo.InvariantCulture) });

        var normalizedCode = inv.Code.Trim().ToLower();
        var existingMaster = await _db.Equipment.FirstOrDefaultAsync(e => e.EquipmentInventoryId == inv.Id)
            ?? await _db.Equipment.FirstOrDefaultAsync(e => e.Code.ToLower() == normalizedCode);
        if (existingMaster != null)
            return EquipmentResponse.From(existingMaster);

        EquipmentType type = inv.InstrumentType.Contains("Incubator", StringComparison.OrdinalIgnoreCase) ? EquipmentType.Incubator
                           : inv.InstrumentType.Contains("Autoclave", StringComparison.OrdinalIgnoreCase) ? EquipmentType.Autoclave
                           : inv.InstrumentType.Contains("Cabinet", StringComparison.OrdinalIgnoreCase) ? EquipmentType.LafCabinet
                           : EquipmentType.Other;

        // The inventory register predates sections and only holds
        // Microbiology equipment, so a linked master lands in MICRO.
        var sectionId = await _db.DocumentSections.Where(s => s.Code == "MICRO").Select(s => (int?)s.Id).FirstOrDefaultAsync()
            ?? throw new BusinessRuleException(MessageCodes.EquipmentConfigMicrobiologySectionMissing, "The Microbiology laboratory section (code MICRO) is missing.");

        var master = new Equipment
        {
            Name = inv.InstrumentType,
            Code = inv.Code,
            Type = type,
            Location = inv.Location,
            CalibrationDueDate = inv.CalibrationDueDate,
            SetPointTemperature = type == EquipmentType.Incubator ? 32.5m : null,
            SectionId = sectionId,
            EquipmentInventoryId = inv.Id
        };

        _db.Equipment.Add(master);
        await _db.SaveChangesAsync();
        return EquipmentResponse.From(master);
    }

    public async Task<EquipmentResponse> UpdateIncubatorSetPointAsync(int equipmentId, UpdateIncubatorSetPointRequest r, int userId)
    {
        if (string.IsNullOrWhiteSpace(r.Reason))
            throw new BusinessRuleException(MessageCodes.EquipmentConfigSetPointReasonRequired, "A reason explaining the change to the set point temperature is required.");

        var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == equipmentId)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigEquipmentNotFound, $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["id"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (equipment.Type != EquipmentType.Incubator)
            throw new BusinessRuleException(MessageCodes.EquipmentConfigNotAnIncubator, $"Equipment {equipment.Code} is not an incubator.",
                new Dictionary<string, string> { ["code"] = equipment.Code });

        decimal prevSetPoint = equipment.SetPointTemperature ?? 0m;
        equipment.SetPointTemperature = r.NewSetPoint;

        var history = new IncubatorSetPointHistory
        {
            EquipmentId = equipment.Id,
            PreviousSetPoint = prevSetPoint,
            NewSetPoint = r.NewSetPoint,
            Reason = r.Reason.Trim(),
            ChangedByUserId = userId,
            ChangedAt = _time.GetUtcNow().UtcDateTime
        };
        _db.IncubatorSetPointHistories.Add(history);

        await _db.SaveChangesAsync();
        return EquipmentResponse.From(equipment);
    }

    public async Task<List<IncubatorSetPointHistoryDto>> GetIncubatorSetPointHistoryAsync(int equipmentId)
    {
        var historyList = await _db.IncubatorSetPointHistories
            .Where(h => h.EquipmentId == equipmentId)
            .OrderByDescending(h => h.ChangedAt)
            .ToListAsync();

        var userIds = historyList.Select(h => h.ChangedByUserId).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName);

        return historyList.Select(h => new IncubatorSetPointHistoryDto(
            h.Id,
            h.EquipmentId,
            h.PreviousSetPoint,
            h.NewSetPoint,
            h.Reason,
            h.ChangedByUserId,
            userMap.GetValueOrDefault(h.ChangedByUserId, "Laboratory Admin"),
            h.ChangedAt)).ToList();
    }

    public async Task<List<AutoclaveProgramDto>> GetAutoclaveProgramsAsync(int? equipmentId = null, bool? activeOnly = null)
    {
        var query = _db.AutoclavePrograms.Include(p => p.Equipment).AsQueryable();

        if (equipmentId.HasValue)
            query = query.Where(p => p.EquipmentId == equipmentId.Value);

        if (activeOnly.HasValue && activeOnly.Value)
            query = query.Where(p => p.IsActive);

        var list = await query.OrderBy(p => p.Equipment.Code).ThenBy(p => p.ProgramCode).ToListAsync();

        return list.Select(p => new AutoclaveProgramDto(
            p.Id,
            p.EquipmentId,
            p.Equipment.Code,
            p.Equipment.Name,
            p.ProgramCode,
            p.ProgramName,
            p.LoadType,
            p.Temperature,
            p.CycleTimeMinutes,
            p.IsActive,
            p.CreatedByUserId,
            p.CreatedAt,
            p.LastModifiedByUserId,
            p.LastModifiedAt) { Version = p.Version }).ToList();
    }

    public async Task<AutoclaveProgramDto> SaveAutoclaveProgramAsync(SaveAutoclaveProgramRequest r, int userId)
    {
        var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == r.EquipmentId && e.Type == EquipmentType.Autoclave)
            ?? throw new BusinessRuleException(MessageCodes.EquipmentConfigAutoclaveNotFound, $"Autoclave equipment {r.EquipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = r.EquipmentId.ToString(CultureInfo.InvariantCulture) });

        if (r.Id == null || r.Id == 0)
        {
            // Create
            if (await _db.AutoclavePrograms.AnyAsync(p => p.EquipmentId == r.EquipmentId && p.ProgramCode == r.ProgramCode))
                throw new BusinessRuleException(MessageCodes.EquipmentConfigProgramCodeExists, $"Program code \"{r.ProgramCode}\" already exists on autoclave {equipment.Code}.",
                    new Dictionary<string, string>
                    {
                        ["programCode"] = r.ProgramCode,
                        ["code"] = equipment.Code
                    });

            var program = new AutoclaveProgram
            {
                EquipmentId = r.EquipmentId,
                ProgramCode = r.ProgramCode.Trim().ToUpper(),
                ProgramName = r.ProgramName.Trim(),
                LoadType = r.LoadType.Trim(),
                Temperature = r.Temperature,
                CycleTimeMinutes = r.CycleTimeMinutes,
                IsActive = r.IsActive,
                CreatedByUserId = userId,
                CreatedAt = _time.GetUtcNow().UtcDateTime,
                LastModifiedByUserId = userId,
                LastModifiedAt = _time.GetUtcNow().UtcDateTime
            };
            _db.AutoclavePrograms.Add(program);

            var history = new AutoclaveProgramHistory
            {
                AutoclaveProgram = program,
                Action = "Created",
                ProgramCode = program.ProgramCode,
                PreviousProgramName = "",
                NewProgramName = program.ProgramName,
                PreviousLoadType = "",
                NewLoadType = program.LoadType,
                PreviousTemperature = 0,
                NewTemperature = program.Temperature,
                PreviousCycleTimeMinutes = 0,
                NewCycleTimeMinutes = program.CycleTimeMinutes,
                PreviousIsActive = false,
                NewIsActive = program.IsActive,
                Comment = r.Comment ?? "Initial program configuration",
                ChangedByUserId = userId,
                ChangedAt = _time.GetUtcNow().UtcDateTime
            };
            _db.AutoclaveProgramHistories.Add(history);

            await _db.SaveChangesAsync();

            return new AutoclaveProgramDto(
                program.Id, program.EquipmentId, equipment.Code, equipment.Name,
                program.ProgramCode, program.ProgramName, program.LoadType,
                program.Temperature, program.CycleTimeMinutes, program.IsActive,
                program.CreatedByUserId, program.CreatedAt, program.LastModifiedByUserId, program.LastModifiedAt) { Version = program.Version };
        }
        else
        {
            // Update
            var program = await _db.AutoclavePrograms.FirstOrDefaultAsync(p => p.Id == r.Id.Value)
                ?? throw new BusinessRuleException(MessageCodes.EquipmentConfigAutoclaveProgramNotFound, $"Autoclave program {r.Id.Value} not found.",
                    new Dictionary<string, string> { ["id"] = r.Id.Value.ToString(CultureInfo.InvariantCulture) });
            RecordVersion.EnsureCurrent(_db, program);

            if (r.ProgramCode != program.ProgramCode && await _db.AutoclavePrograms.AnyAsync(p => p.EquipmentId == r.EquipmentId && p.ProgramCode == r.ProgramCode))
                throw new BusinessRuleException(MessageCodes.EquipmentConfigProgramCodeExists, $"Program code \"{r.ProgramCode}\" already exists on autoclave {equipment.Code}.",
                    new Dictionary<string, string>
                    {
                        ["programCode"] = r.ProgramCode,
                        ["code"] = equipment.Code
                    });

            var history = new AutoclaveProgramHistory
            {
                AutoclaveProgramId = program.Id,
                Action = "Updated",
                ProgramCode = r.ProgramCode,
                PreviousProgramName = program.ProgramName,
                NewProgramName = r.ProgramName,
                PreviousLoadType = program.LoadType,
                NewLoadType = r.LoadType,
                PreviousTemperature = program.Temperature,
                NewTemperature = r.Temperature,
                PreviousCycleTimeMinutes = program.CycleTimeMinutes,
                NewCycleTimeMinutes = r.CycleTimeMinutes,
                PreviousIsActive = program.IsActive,
                NewIsActive = r.IsActive,
                Comment = r.Comment ?? "Program configuration update",
                ChangedByUserId = userId,
                ChangedAt = _time.GetUtcNow().UtcDateTime
            };
            _db.AutoclaveProgramHistories.Add(history);

            program.ProgramCode = r.ProgramCode.Trim().ToUpper();
            program.ProgramName = r.ProgramName.Trim();
            program.LoadType = r.LoadType.Trim();
            program.Temperature = r.Temperature;
            program.CycleTimeMinutes = r.CycleTimeMinutes;
            program.IsActive = r.IsActive;
            program.LastModifiedByUserId = userId;
            program.LastModifiedAt = _time.GetUtcNow().UtcDateTime;

            await _db.SaveChangesAsync();

            return new AutoclaveProgramDto(
                program.Id, program.EquipmentId, equipment.Code, equipment.Name,
                program.ProgramCode, program.ProgramName, program.LoadType,
                program.Temperature, program.CycleTimeMinutes, program.IsActive,
                program.CreatedByUserId, program.CreatedAt, program.LastModifiedByUserId, program.LastModifiedAt) { Version = program.Version };
        }
    }

    public async Task SetAutoclaveProgramStatusAsync(int programId, bool isActive, string comment, int userId)
    {
        var program = await _db.AutoclavePrograms.Include(p => p.Equipment).FirstOrDefaultAsync(p => p.Id == programId)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigAutoclaveProgramNotFound, $"Autoclave program {programId} not found.",
                new Dictionary<string, string> { ["id"] = programId.ToString(CultureInfo.InvariantCulture) });

        if (program.IsActive == isActive) return;

        var history = new AutoclaveProgramHistory
        {
            AutoclaveProgramId = program.Id,
            Action = "StatusChanged",
            ProgramCode = program.ProgramCode,
            PreviousProgramName = program.ProgramName,
            NewProgramName = program.ProgramName,
            PreviousLoadType = program.LoadType,
            NewLoadType = program.LoadType,
            PreviousTemperature = program.Temperature,
            NewTemperature = program.Temperature,
            PreviousCycleTimeMinutes = program.CycleTimeMinutes,
            NewCycleTimeMinutes = program.CycleTimeMinutes,
            PreviousIsActive = program.IsActive,
            NewIsActive = isActive,
            Comment = comment ?? (isActive ? "Activated program" : "Deactivated program"),
            ChangedByUserId = userId,
            ChangedAt = _time.GetUtcNow().UtcDateTime
        };
        _db.AutoclaveProgramHistories.Add(history);

        program.IsActive = isActive;
        program.LastModifiedByUserId = userId;
        program.LastModifiedAt = _time.GetUtcNow().UtcDateTime;

        await _db.SaveChangesAsync();
    }

    public async Task<List<AutoclaveProgramHistoryDto>> GetAutoclaveProgramHistoryAsync(int programId)
    {
        var historyList = await _db.AutoclaveProgramHistories
            .Where(h => h.AutoclaveProgramId == programId)
            .OrderByDescending(h => h.ChangedAt)
            .ToListAsync();

        var userIds = historyList.Select(h => h.ChangedByUserId).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName);

        return historyList.Select(h => new AutoclaveProgramHistoryDto(
            h.Id,
            h.AutoclaveProgramId,
            h.Action,
            h.ProgramCode,
            h.PreviousProgramName,
            h.NewProgramName,
            h.PreviousLoadType,
            h.NewLoadType,
            h.PreviousTemperature,
            h.NewTemperature,
            h.PreviousCycleTimeMinutes,
            h.NewCycleTimeMinutes,
            h.PreviousIsActive,
            h.NewIsActive,
            h.Comment,
            h.ChangedByUserId,
            userMap.GetValueOrDefault(h.ChangedByUserId, "Laboratory Admin"),
            h.ChangedAt)).ToList();
    }
}
