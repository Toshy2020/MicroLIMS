using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;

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

public enum EquipmentSetupState
{
    Ready,
    NeedsSetup
}

public enum EquipmentSetupMissing
{
    SetPoint,
    ActiveProgram,
    DataSystem
}

public enum EquipmentReadiness
{
    OutOfService,
    CalibrationOverdue,
    NeedsSetup,
    Ready,
    NotLinked,
    Retired
}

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
    int? SectionId = null,
    string? Vendor = null,
    CdsSoftware? CdsSoftware = null,
    string? ConnectionSettings = null,
    string? SectionCode = null,
    string? SectionName = null,
    string? FirmwareVersion = null,
    int ActiveProgramCount = 0,
    EquipmentSetupState SetupState = EquipmentSetupState.Ready,
    EquipmentSetupMissing? SetupMissing = null,
    EquipmentReadiness Readiness = EquipmentReadiness.Ready,
    EquipmentUseStatus? RegisterUseStatus = null,
    bool IsLinkedToRegister = false,
    bool RegisterLaboratoryMissing = false,
    int? CalibrationOverdueDays = null,
    bool RequiresDataSystem = false,
    bool IsAutoOutOfService = false)
{
    // The equipment's row version, sent back as If-Match with an edit.
    public uint Version { get; init; }
}

public class EquipmentConfigurationService
{
    private const int MaxReasonLength = 500;

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly TimeProvider _time;
    private readonly ILabClock _labClock;

    public EquipmentConfigurationService(
        IMicroLimsDbContext db,
        ILabClock labClock,
        TimeProvider? timeProvider = null,
        IUserSectionScopeService? scope = null)
    {
        ArgumentNullException.ThrowIfNull(labClock);
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _scope = scope ?? new UserSectionScopeService(db);
        _labClock = labClock;
    }

    private static string RequireReason(string? value, bool forSetPoint, string requiredMessage)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            var code = forSetPoint ? MessageCodes.EquipmentConfigSetPointReasonRequired : MessageCodes.EquipmentConfigProgramReasonRequired;
            throw new BusinessRuleException(code, requiredMessage);
        }
        if (trimmed.Length > MaxReasonLength)
        {
            var code = forSetPoint ? MessageCodes.EquipmentConfigSetPointReasonTooLong : MessageCodes.EquipmentConfigProgramReasonTooLong;
            throw new BusinessRuleException(code, "Reason cannot exceed 500 characters.");
        }
        return trimmed;
    }

    public async Task<List<EquipmentConfigurationSummaryDto>> GetConfiguredEquipmentSummaryAsync(int userId, CancellationToken ct = default)
    {
        var labToday = _labClock.LabToday;
        var readable = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var masterQuery = _db.Equipment.AsNoTracking();
        if (readable is not null)
            masterQuery = masterQuery.Where(e => readable.Contains(e.SectionId));

        var masterEquipment = await masterQuery
            .OrderBy(e => e.Type)
            .ThenBy(e => e.Code)
            .Select(e => new
            {
                e.Id,
                e.Version,
                e.Name,
                e.Code,
                e.Type,
                e.Location,
                e.SetPointTemperature,
                e.CalibrationDueDate,
                e.EquipmentInventoryId,
                e.Vendor,
                e.CdsSoftware,
                e.ConnectionSettings,
                e.SectionId,
                SectionCode = e.Section != null ? e.Section.Code : null,
                SectionName = e.Section != null ? e.Section.Name : null
            })
            .ToListAsync(ct);

        var masterIds = masterEquipment.Select(e => e.Id).ToList();
        var linkedInventoryIds = masterEquipment
            .Where(e => e.EquipmentInventoryId.HasValue)
            .Select(e => e.EquipmentInventoryId!.Value)
            .Distinct()
            .ToList();
        var masterCodes = masterEquipment
            .Select(e => e.Code.ToLowerInvariant())
            .Distinct()
            .ToList();

        // Load inventory facts for the already-scoped master items only, without dropping
        // a matching register row just because its SectionId is null or differs.
        var inventoryRows = masterEquipment.Count == 0
            ? []
            : await _db.EquipmentInventories.AsNoTracking()
                .Where(i => linkedInventoryIds.Contains(i.Id) || masterCodes.Contains(i.Code.ToLower()))
                .Select(i => new
                {
                    i.Id,
                    i.Code,
                    i.Status,
                    i.Location,
                    i.CalibrationDueDate,
                    i.SerialNumber,
                    i.ManufacturerName,
                    i.FirmwareVersion,
                    i.SectionId,
                    i.AutoOutOfServiceSince
                })
                .ToListAsync(ct);

        var programCounts = masterIds.Count == 0
            ? []
            : await _db.AutoclavePrograms.AsNoTracking()
                .Where(p => masterIds.Contains(p.EquipmentId))
                .GroupBy(p => p.EquipmentId)
                .Select(g => new
                {
                    EquipmentId = g.Key,
                    TotalCount = g.Count(),
                    ActiveCount = g.Count(p => p.IsActive)
                })
                .ToDictionaryAsync(x => x.EquipmentId, x => (x.TotalCount, x.ActiveCount), ct);

        var result = new List<EquipmentConfigurationSummaryDto>(masterEquipment.Count);

        foreach (var eq in masterEquipment)
        {
            var inv = (eq.EquipmentInventoryId.HasValue
                ? inventoryRows.FirstOrDefault(i => i.Id == eq.EquipmentInventoryId.Value)
                : null)
                ?? inventoryRows.FirstOrDefault(i => string.Equals(i.Code, eq.Code, StringComparison.OrdinalIgnoreCase));

            var (pCount, activePCount) = programCounts.GetValueOrDefault(eq.Id, (0, 0));
            var requiresDataSystem = EquipmentRules.RequiresDataSystem(eq.Type);

            EquipmentSetupMissing? setupMissing =
                eq.Type == EquipmentType.Incubator && !eq.SetPointTemperature.HasValue
                    ? EquipmentSetupMissing.SetPoint
                    : eq.Type == EquipmentType.Autoclave && activePCount == 0
                        ? EquipmentSetupMissing.ActiveProgram
                        : requiresDataSystem && !eq.CdsSoftware.HasValue
                            ? EquipmentSetupMissing.DataSystem
                            : null;
            var setupState = setupMissing.HasValue
                ? EquipmentSetupState.NeedsSetup
                : EquipmentSetupState.Ready;

            var isLinked = inv is not null;
            var registerLabMissing = inv is not null && !inv.SectionId.HasValue;
            var isAutoOutOfService = inv is not null
                && inv.Status == EquipmentOperationalStatus.OutOfService
                && inv.AutoOutOfServiceSince.HasValue;

            EquipmentUseStatus? registerUseStatus = null;
            int? calibrationOverdueDays = null;
            if (inv is not null)
            {
                // Reuse the register entity's single status & overdue rules.
                var registerSnapshot = new EquipmentInventory
                {
                    Id = inv.Id,
                    Status = inv.Status,
                    CalibrationDueDate = inv.CalibrationDueDate,
                    AutoOutOfServiceSince = inv.AutoOutOfServiceSince
                };
                registerUseStatus = registerSnapshot.UseStatusOn(labToday);
                if (registerSnapshot.IsCalibrationOverdueOn(labToday) && inv.CalibrationDueDate.HasValue)
                {
                    calibrationOverdueDays = labToday.DayNumber - DateOnly.FromDateTime(inv.CalibrationDueDate.Value).DayNumber;
                }
            }

            // Order: OutOfService (by hand), Retired, CalibrationOverdue (incl. automatic out of service),
            // NeedsSetup, NotLinked / missing register laboratory, Ready.
            EquipmentReadiness readiness = registerUseStatus switch
            {
                EquipmentUseStatus.OutOfService => EquipmentReadiness.OutOfService,
                EquipmentUseStatus.Retired => EquipmentReadiness.Retired,
                EquipmentUseStatus.CalibrationOverdue => EquipmentReadiness.CalibrationOverdue,
                _ => setupState == EquipmentSetupState.NeedsSetup
                    ? EquipmentReadiness.NeedsSetup
                    : !isLinked || registerLabMissing
                        ? EquipmentReadiness.NotLinked
                        : EquipmentReadiness.Ready
            };

            result.Add(new EquipmentConfigurationSummaryDto(
                eq.Id,
                eq.Name,
                eq.Code,
                eq.Type,
                eq.Location ?? inv?.Location,
                eq.SetPointTemperature,
                inv is not null ? inv.CalibrationDueDate : eq.CalibrationDueDate,
                inv?.Id,
                inv?.Status.ToString() ?? "InService",
                inv?.Location ?? eq.Location,
                pCount,
                inv?.SerialNumber,
                inv?.ManufacturerName,
                eq.SectionId,
                eq.Vendor,
                eq.CdsSoftware,
                eq.ConnectionSettings,
                eq.SectionCode,
                eq.SectionName,
                inv?.FirmwareVersion,
                activePCount,
                setupState,
                setupMissing,
                readiness,
                registerUseStatus,
                isLinked,
                registerLabMissing,
                calibrationOverdueDays,
                requiresDataSystem,
                isAutoOutOfService
            ) { Version = eq.Version });
        }

        return result;
    }

    public async Task<EquipmentResponse> LinkInventoryEquipmentToMasterAsync(int inventoryEquipmentId, int userId, CancellationToken ct = default)
    {
        var inv = await _db.EquipmentInventories.FindAsync([inventoryEquipmentId], ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigInventoryEquipmentNotFound, $"Inventory equipment {inventoryEquipmentId} not found.",
                new Dictionary<string, string> { ["inventoryEquipmentId"] = inventoryEquipmentId.ToString(CultureInfo.InvariantCulture) });

        if (!inv.SectionId.HasValue)
            throw new BusinessRuleException(
                MessageCodes.EquipmentConfigInventorySectionRequired,
                "This instrument has no laboratory assigned. Assign a laboratory in the equipment register before linking it.");

        await _scope.EnsureEquipmentInventoryAccessAsync(userId, inventoryEquipmentId, ct);

        var normalizedCode = inv.Code.Trim().ToLower();
        var existingMaster = await _db.Equipment.FirstOrDefaultAsync(e => e.EquipmentInventoryId == inv.Id, ct)
            ?? await _db.Equipment.FirstOrDefaultAsync(e => e.Code.ToLower() == normalizedCode, ct);
        if (existingMaster != null)
        {
            await _scope.EnsureEquipmentAccessAsync(userId, existingMaster.Id, ct);
            return EquipmentResponse.From(existingMaster);
        }

        EquipmentType type = inv.InstrumentType.Contains("Incubator", StringComparison.OrdinalIgnoreCase) ? EquipmentType.Incubator
                           : inv.InstrumentType.Contains("Autoclave", StringComparison.OrdinalIgnoreCase) ? EquipmentType.Autoclave
                           : inv.InstrumentType.Contains("Cabinet", StringComparison.OrdinalIgnoreCase) ? EquipmentType.LafCabinet
                           : EquipmentType.Other;

        var master = new Equipment
        {
            Name = inv.InstrumentType,
            Code = inv.Code,
            Type = type,
            Location = inv.Location,
            CalibrationDueDate = inv.CalibrationDueDate,
            SetPointTemperature = type == EquipmentType.Incubator ? 32.5m : null,
            SectionId = inv.SectionId.Value,
            EquipmentInventoryId = inv.Id
        };

        _db.CurrentUserId = userId;
        _db.Equipment.Add(master);
        await _db.SaveChangesAsync(ct);
        return EquipmentResponse.From(master);
    }

    public async Task<EquipmentResponse> UpdateIncubatorSetPointAsync(int equipmentId, UpdateIncubatorSetPointRequest r, int userId, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct);

        var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == equipmentId, ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigEquipmentNotFound, $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["id"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, equipment);

        var reason = RequireReason(
            r.Reason,
            forSetPoint: true,
            "A reason explaining the change to the set point temperature is required.");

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
            Reason = reason,
            ChangedByUserId = userId,
            ChangedAt = _time.GetUtcNow().UtcDateTime
        };
        _db.CurrentUserId = userId;
        _db.CurrentReason = reason;
        _db.IncubatorSetPointHistories.Add(history);

        await _db.SaveChangesAsync(ct);
        return EquipmentResponse.From(equipment);
    }

    public async Task<List<IncubatorSetPointHistoryDto>> GetIncubatorSetPointHistoryAsync(int userId, int equipmentId, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Read);

        var historyList = await _db.IncubatorSetPointHistories.AsNoTracking()
            .Where(h => h.EquipmentId == equipmentId)
            .OrderByDescending(h => h.ChangedAt)
            .ToListAsync(ct);

        var userIds = historyList.Select(h => h.ChangedByUserId).Distinct().ToList();
        var userMap = await _db.Users.AsNoTracking()
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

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

    public async Task<List<AutoclaveProgramDto>> GetAutoclaveProgramsAsync(int userId, int? equipmentId = null, bool? activeOnly = null, CancellationToken ct = default)
    {
        if (equipmentId.HasValue)
            await _scope.EnsureEquipmentAccessAsync(userId, equipmentId.Value, ct, SectionAccess.Read);

        var readable = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var query = _db.AutoclavePrograms.AsNoTracking().Include(p => p.Equipment).AsQueryable();

        if (readable is not null)
            query = query.Where(p => readable.Contains(p.Equipment.SectionId));

        if (equipmentId.HasValue)
            query = query.Where(p => p.EquipmentId == equipmentId.Value);

        if (activeOnly.HasValue && activeOnly.Value)
            query = query.Where(p => p.IsActive);

        var list = await query.OrderBy(p => p.Equipment.Code).ThenBy(p => p.ProgramCode).ToListAsync(ct);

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

    public async Task<AutoclaveProgramDto> SaveAutoclaveProgramAsync(SaveAutoclaveProgramRequest r, int userId, CancellationToken ct = default)
    {
        if (r.Id == null || r.Id == 0)
        {
            await _scope.EnsureEquipmentAccessAsync(userId, r.EquipmentId, ct);

            var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == r.EquipmentId && e.Type == EquipmentType.Autoclave, ct)
                ?? throw new BusinessRuleException(MessageCodes.EquipmentConfigAutoclaveNotFound, $"Autoclave equipment {r.EquipmentId} not found.",
                    new Dictionary<string, string> { ["equipmentId"] = r.EquipmentId.ToString(CultureInfo.InvariantCulture) });

            var comment = string.IsNullOrWhiteSpace(r.Comment) ? string.Empty : r.Comment.Trim();
            if (comment.Length > MaxReasonLength)
                throw new BusinessRuleException(MessageCodes.EquipmentConfigProgramReasonTooLong, "Reason cannot exceed 500 characters.");

            // Create
            if (await _db.AutoclavePrograms.AnyAsync(p => p.EquipmentId == r.EquipmentId && p.ProgramCode == r.ProgramCode, ct))
                throw new BusinessRuleException(MessageCodes.EquipmentConfigProgramCodeExists, $"Program code \"{r.ProgramCode}\" already exists on autoclave {equipment.Code}.",
                    new Dictionary<string, string>
                    {
                        ["programCode"] = r.ProgramCode,
                        ["code"] = equipment.Code
                    });

            var now = _time.GetUtcNow().UtcDateTime;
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
                CreatedAt = now,
                LastModifiedByUserId = userId,
                LastModifiedAt = now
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
                Comment = comment,
                ChangedByUserId = userId,
                ChangedAt = now
            };
            _db.CurrentUserId = userId;
            if (comment.Length > 0)
                _db.CurrentReason = comment;
            _db.AutoclaveProgramHistories.Add(history);

            await _db.SaveChangesAsync(ct);

            return new AutoclaveProgramDto(
                program.Id, program.EquipmentId, equipment.Code, equipment.Name,
                program.ProgramCode, program.ProgramName, program.LoadType,
                program.Temperature, program.CycleTimeMinutes, program.IsActive,
                program.CreatedByUserId, program.CreatedAt, program.LastModifiedByUserId, program.LastModifiedAt) { Version = program.Version };
        }
        else
        {
            // Update - the program's real equipment decides scope, and moving to another autoclave is refused.
            var program = await _db.AutoclavePrograms.Include(p => p.Equipment).FirstOrDefaultAsync(p => p.Id == r.Id.Value, ct)
                ?? throw new BusinessRuleException(MessageCodes.EquipmentConfigAutoclaveProgramNotFound, $"Autoclave program {r.Id.Value} not found.",
                    new Dictionary<string, string> { ["id"] = r.Id.Value.ToString(CultureInfo.InvariantCulture) });

            await _scope.EnsureEquipmentAccessAsync(userId, program.EquipmentId, ct);

            if (r.EquipmentId != program.EquipmentId)
                throw new BusinessRuleException(
                    MessageCodes.EquipmentConfigProgramCannotMoveAutoclave,
                    "An autoclave program cannot be moved to another autoclave.");

            RecordVersion.EnsureCurrent(_db, program);

            var reason = RequireReason(
                r.Comment,
                forSetPoint: false,
                "A reason explaining the change to the autoclave program is required.");

            var equipment = program.Equipment;

            if (r.ProgramCode != program.ProgramCode && await _db.AutoclavePrograms.AnyAsync(p => p.EquipmentId == program.EquipmentId && p.ProgramCode == r.ProgramCode, ct))
                throw new BusinessRuleException(MessageCodes.EquipmentConfigProgramCodeExists, $"Program code \"{r.ProgramCode}\" already exists on autoclave {equipment.Code}.",
                    new Dictionary<string, string>
                    {
                        ["programCode"] = r.ProgramCode,
                        ["code"] = equipment.Code
                    });

            var now = _time.GetUtcNow().UtcDateTime;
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
                Comment = reason,
                ChangedByUserId = userId,
                ChangedAt = now
            };
            _db.CurrentUserId = userId;
            _db.CurrentReason = reason;
            _db.AutoclaveProgramHistories.Add(history);

            program.ProgramCode = r.ProgramCode.Trim().ToUpper();
            program.ProgramName = r.ProgramName.Trim();
            program.LoadType = r.LoadType.Trim();
            program.Temperature = r.Temperature;
            program.CycleTimeMinutes = r.CycleTimeMinutes;
            program.IsActive = r.IsActive;
            program.LastModifiedByUserId = userId;
            program.LastModifiedAt = now;

            await _db.SaveChangesAsync(ct);

            return new AutoclaveProgramDto(
                program.Id, program.EquipmentId, equipment.Code, equipment.Name,
                program.ProgramCode, program.ProgramName, program.LoadType,
                program.Temperature, program.CycleTimeMinutes, program.IsActive,
                program.CreatedByUserId, program.CreatedAt, program.LastModifiedByUserId, program.LastModifiedAt) { Version = program.Version };
        }
    }

    public async Task SetAutoclaveProgramStatusAsync(int programId, bool isActive, string? comment, int userId, CancellationToken ct = default)
    {
        var program = await _db.AutoclavePrograms.Include(p => p.Equipment).FirstOrDefaultAsync(p => p.Id == programId, ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentConfigAutoclaveProgramNotFound, $"Autoclave program {programId} not found.",
                new Dictionary<string, string> { ["id"] = programId.ToString(CultureInfo.InvariantCulture) });

        await _scope.EnsureEquipmentAccessAsync(userId, program.EquipmentId, ct);
        RecordVersion.EnsureCurrent(_db, program);

        var reason = RequireReason(
            comment,
            forSetPoint: false,
            "A reason explaining the autoclave program status change is required.");

        if (program.IsActive == isActive) return;

        var now = _time.GetUtcNow().UtcDateTime;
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
            Comment = reason,
            ChangedByUserId = userId,
            ChangedAt = now
        };
        _db.CurrentUserId = userId;
        _db.CurrentReason = reason;
        _db.AutoclaveProgramHistories.Add(history);

        program.IsActive = isActive;
        program.LastModifiedByUserId = userId;
        program.LastModifiedAt = now;

        await _db.SaveChangesAsync(ct);
    }

    public async Task<List<AutoclaveProgramHistoryDto>> GetAutoclaveProgramHistoryAsync(int userId, int programId, CancellationToken ct = default)
    {
        var equipmentId = await _db.AutoclavePrograms.AsNoTracking()
            .Where(p => p.Id == programId)
            .Select(p => (int?)p.EquipmentId)
            .FirstOrDefaultAsync(ct);
        if (equipmentId is null)
            return new List<AutoclaveProgramHistoryDto>();

        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId.Value, ct, SectionAccess.Read);

        var historyList = await _db.AutoclaveProgramHistories.AsNoTracking()
            .Where(h => h.AutoclaveProgramId == programId)
            .OrderByDescending(h => h.ChangedAt)
            .ToListAsync(ct);

        var userIds = historyList.Select(h => h.ChangedByUserId).Distinct().ToList();
        var userMap = await _db.Users.AsNoTracking()
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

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
