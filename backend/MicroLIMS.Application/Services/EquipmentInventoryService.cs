using System.Globalization;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.EquipmentPlan;

namespace MicroLIMS.Application.Services;

public record SaveEquipmentInventoryRequest(
    string InstrumentType,
    string ManufacturerName,
    string? SerialNumber,
    string? FirmwareVersion,
    string Code,
    string Location,
    int? SectionId = null,
    // Used only when the instrument is registered. Afterwards only a signed calibration changes it.
    DateTime? CalibrationDueDate = null);

public record ChangeEquipmentStatusRequest(EquipmentOperationalStatus NewStatus, string Reason, string Password);

public record EquipmentStatusHistoryDto(
    int Id,
    int EquipmentInventoryId,
    EquipmentOperationalStatus PreviousStatus,
    EquipmentOperationalStatus NewStatus,
    string Comment,
    int? ChangedByUserId,
    string ChangedByName,
    DateTime ChangedAt,
    // Null = not signed: changed by the system, or recorded before the change was signed.
    SignatureMeaning? SignatureMeaning);

public enum EquipmentCalibrationStatus { InDate, Expired, Superseded, NotKnown }

public record EquipmentCalibrationDto(
    int TaskId,
    DateOnly CalibratedOn,
    DateOnly? NextDueOn,
    int? CertificateDocumentId,
    string? CertificateFileName,
    string? SignedByName,
    DateTime? SignedAt,
    EquipmentCalibrationStatus Status);

public class EquipmentInventoryService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly ILabClock _clock;
    private readonly IElectronicSignatureService _signatures;
    private readonly IDatabaseSequenceHelper _sequences;

    public const int MaxReasonLength = 1000;

    public EquipmentInventoryService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        ILabClock clock,
        IElectronicSignatureService signatures,
        IDatabaseSequenceHelper sequences)
    {
        _db = db;
        _scope = scope;
        _clock = clock;
        _signatures = signatures;
        _sequences = sequences;
    }

    private async Task<List<EquipmentInventoryResponse>> ProjectInventoryResponsesAsync(
        IQueryable<EquipmentInventory> query,
        CancellationToken ct)
    {
        var today = _clock.LabToday;
        var rows = await query
            .AsNoTracking()
            .Select(e => new
            {
                Entity = e,
                CodeLocked = _db.LabelPrintLogs.Any(l =>
                    l.EntityType == LabelEntityType.EquipmentAsset && l.EntityId == e.Id),
                // The set point is kept on the configuration item: the linked one, else the one with the same code.
                SetPoint = _db.Equipment
                    .Where(m => m.EquipmentInventoryId == e.Id
                        || (m.EquipmentInventoryId == null && m.Code.Trim().ToLower() == e.Code.Trim().ToLower()
                            && (e.SectionId == null || m.SectionId == e.SectionId)))
                    .OrderByDescending(m => m.EquipmentInventoryId != null).ThenBy(m => m.Id)
                    .Select(m => m.SetPointTemperature)
                    .FirstOrDefault(),
                LastCalibration = _db.EquipmentTasks.LiveTasks()
                    .Where(t => t.EquipmentInventoryId == e.Id && t.TaskType == EquipmentTaskType.Calibration)
                    .Max(t => t.CompletedOn),
                LastMaintenance = _db.EquipmentTasks.LiveTasks()
                    .Where(t => t.EquipmentInventoryId == e.Id && t.TaskType == EquipmentTaskType.PreventiveMaintenance)
                    .Max(t => t.CompletedOn)
            })
            .ToListAsync(ct);

        return rows.Select(x => EquipmentInventoryResponse.From(
            x.Entity, today, x.CodeLocked, x.SetPoint, x.LastCalibration, x.LastMaintenance)).ToList();
    }

    public static bool IsInService(EquipmentOperationalStatus status) =>
        status == EquipmentOperationalStatus.InService;

    public Task<List<EquipmentInventoryResponse>> GetAllAsync(IReadOnlyList<int>? scope, CancellationToken ct = default) =>
        ProjectInventoryResponsesAsync(
            _db.EquipmentInventories
                .Where(e => scope == null || (e.SectionId != null && scope.Contains(e.SectionId.Value)))
                .OrderBy(e => e.InstrumentType)
                .ThenBy(e => e.Code),
            ct);

    public async Task<EquipmentInventoryResponse?> GetByIdAsync(int id, int userId, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(userId, id, ct, SectionAccess.Read);
        return (await ProjectInventoryResponsesAsync(
            _db.EquipmentInventories.Where(e => e.Id == id),
            ct)).FirstOrDefault();
    }

    public Task<List<EquipmentInventoryResponse>> GetForPrintAsync(IReadOnlyList<int>? scope, CancellationToken ct = default) =>
        ProjectInventoryResponsesAsync(
            _db.EquipmentInventories
                .Where(e => e.Status == EquipmentOperationalStatus.InService)
                .Where(e => scope == null || (e.SectionId != null && scope.Contains(e.SectionId.Value)))
                .OrderBy(e => e.InstrumentType)
                .ThenBy(e => e.Code),
            ct);

    // Missing -> the caller forgot to choose a lab (a data problem, same
    // family as "Code is required"). Out-of-scope -> the caller tried to
    // file this asset under a lab they don't belong to (an authorization
    // problem) - that split is why this doesn't just reuse
    // IUserSectionScopeService.ResolveSectionForCreateAsync, which throws
    // InvalidOperationException for both cases.
    private async Task<int> ResolveInventorySectionAsync(int userId, int? requestedSectionId)
    {
        if (!requestedSectionId.HasValue)
            throw new BusinessRuleException(MessageCodes.EquipmentPlanLaboratoryRequired, "Choose the laboratory this asset belongs to.");

        var sectionId = requestedSectionId.Value;
        var existsAndActive = await _db.DocumentSections.AnyAsync(s => s.Id == sectionId && s.IsActive);
        if (!existsAndActive)
            throw new BusinessRuleException(MessageCodes.EquipmentPlanLaboratorySectionInvalid, "Selected laboratory section was not found or is inactive.");

        var scope = await _scope.GetMemberSectionIdsAsync(userId);
        if (scope != null && !scope.Contains(sectionId))
            throw new UnauthorizedAccessException("This equipment belongs to a laboratory section you are not assigned to.");

        return sectionId;
    }

    private async Task EnsureUniqueSerialNumberAsync(int? excludeId, string? serialNumber, string? manufacturerName)
    {
        if (EquipmentSerialHelper.IsPlaceholder(serialNumber) || string.IsNullOrWhiteSpace(manufacturerName))
            return;

        var trimmedSerial = serialNumber!.Trim();
        var trimmedManufacturer = manufacturerName.Trim();

        var candidates = await _db.EquipmentInventories
            .AsNoTracking()
            .Where(e => (excludeId == null || e.Id != excludeId.Value) &&
                        e.Status != EquipmentOperationalStatus.Retired &&
                        e.SerialNumber != null &&
                        e.SerialNumber != "")
            .Select(e => new { e.Code, e.SerialNumber, e.ManufacturerName })
            .ToListAsync();

        var conflict = candidates.FirstOrDefault(e =>
            !EquipmentSerialHelper.IsPlaceholder(e.SerialNumber) &&
            string.Equals(e.ManufacturerName.Trim(), trimmedManufacturer, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(e.SerialNumber!.Trim(), trimmedSerial, StringComparison.OrdinalIgnoreCase));

        if (conflict != null)
        {
            throw new BusinessRuleException(MessageCodes.EquipmentPlanSerialNumberDuplicate, $"Instrument {conflict.Code} already has serial number {trimmedSerial} from {trimmedManufacturer}.",
                new Dictionary<string, string>
                {
                    ["code"] = conflict.Code,
                    ["serial"] = trimmedSerial,
                    ["manufacturer"] = trimmedManufacturer
                });
        }
    }

    public async Task<EquipmentInventoryResponse> CreateAsync(SaveEquipmentInventoryRequest r, int currentUserId, CancellationToken ct = default)
    {
        if (await _db.EquipmentInventories.AnyAsync(e => e.Code == r.Code, ct))
            throw new BusinessRuleException(MessageCodes.EquipmentPlanEquipmentCodeExists, $"Equipment code \"{r.Code}\" already exists.",
                new Dictionary<string, string> { ["code"] = r.Code });

        await EnsureUniqueSerialNumberAsync(excludeId: null, r.SerialNumber, r.ManufacturerName);

        var sectionId = await ResolveInventorySectionAsync(currentUserId, r.SectionId);

        var entity = new EquipmentInventory
        {
            InstrumentType = r.InstrumentType,
            ManufacturerName = r.ManufacturerName,
            SerialNumber = r.SerialNumber,
            FirmwareVersion = r.FirmwareVersion,
            Code = r.Code,
            Location = r.Location,
            CalibrationDueDate = r.CalibrationDueDate,
            Status = EquipmentOperationalStatus.InService,
            SectionId = sectionId,
            CreatedByUserId = currentUserId,
            CreatedAt = _clock.UtcNow.UtcDateTime,
            LastModifiedByUserId = currentUserId,
            LastModifiedAt = _clock.UtcNow.UtcDateTime
        };
        _db.EquipmentInventories.Add(entity);
        await _db.SaveChangesAsync(ct);
        return EquipmentInventoryResponse.From(entity, _clock.LabToday);
    }

    public async Task UpdateAsync(int id, SaveEquipmentInventoryRequest r, int currentUserId, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(currentUserId, id, ct);

        var entity = await _db.EquipmentInventories.FindAsync([id], ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentPlanEquipmentNotFound, $"Equipment {id} not found.",
                new Dictionary<string, string> { ["equipmentId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);

        if (r.Code != entity.Code)
        {
            var hasPrintedLabel = await _db.LabelPrintLogs.AnyAsync(
                l => l.EntityType == LabelEntityType.EquipmentAsset && l.EntityId == id,
                ct);
            if (hasPrintedLabel)
                throw new BusinessRuleException(MessageCodes.EquipmentPlanCodeLockedByPrintedLabel, "The code cannot be changed because a label has been printed for this instrument.");

            if (await _db.EquipmentInventories.AnyAsync(e => e.Code == r.Code, ct))
                throw new BusinessRuleException(MessageCodes.EquipmentPlanEquipmentCodeExists, $"Equipment code \"{r.Code}\" already exists.",
                new Dictionary<string, string> { ["code"] = r.Code });
        }

        await EnsureUniqueSerialNumberAsync(excludeId: id, r.SerialNumber, r.ManufacturerName);

        var sectionId = await ResolveInventorySectionAsync(currentUserId, r.SectionId);

        entity.InstrumentType = r.InstrumentType;
        entity.ManufacturerName = r.ManufacturerName;
        entity.SerialNumber = r.SerialNumber;
        entity.FirmwareVersion = r.FirmwareVersion;
        entity.Code = r.Code;
        entity.Location = r.Location;
        entity.SectionId = sectionId;
        entity.LastModifiedByUserId = currentUserId;
        entity.LastModifiedAt = _clock.UtcNow.UtcDateTime;

        await _db.SaveChangesAsync(ct);
    }

    public async Task<List<EquipmentStatusHistoryDto>> GetStatusHistoryAsync(int equipmentId, int userId)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(userId, equipmentId, access: SectionAccess.Read);

        var equipmentExists = await _db.EquipmentInventories.AnyAsync(e => e.Id == equipmentId);
        if (!equipmentExists)
            throw new NotFoundException(MessageCodes.EquipmentPlanEquipmentNotFound, $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        var historyList = await _db.EquipmentStatusHistories
            .AsNoTracking()
            .Where(h => h.EquipmentInventoryId == equipmentId)
            .OrderByDescending(h => h.ChangedAt)
            .ThenByDescending(h => h.Id)
            .Select(h => new
            {
                h.Id, h.EquipmentInventoryId, h.PreviousStatus, h.NewStatus, h.Comment, h.ChangedByUserId, h.ChangedAt,
                Meaning = h.ElectronicSignature != null ? (SignatureMeaning?)h.ElectronicSignature.MeaningOfSignature : null,
                // A signed change shows the name as it was printed when signing.
                SignedName = h.ElectronicSignature != null ? h.ElectronicSignature.UserFullNameSnapshot : null
            })
            .ToListAsync();

        var userIds = historyList.Where(h => h.ChangedByUserId.HasValue).Select(h => h.ChangedByUserId!.Value).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName);

        return historyList.Select(h => new EquipmentStatusHistoryDto(
            h.Id,
            h.EquipmentInventoryId,
            h.PreviousStatus,
            h.NewStatus,
            h.Comment,
            h.ChangedByUserId,
            h.SignedName ?? (h.ChangedByUserId is { } changedBy ? userMap.GetValueOrDefault(changedBy, "Unknown") : SystemActor.DisplayName),
            h.ChangedAt,
            h.Meaning)).ToList();
    }

    // Out of service, back in service or retired: always with a reason and the signature of the person who does it.
    public async Task<EquipmentInventoryResponse> ChangeStatusAsync(
        int id, ChangeEquipmentStatusRequest r, int currentUserId, string? ip, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(currentUserId, id, ct);

        var entity = await _db.EquipmentInventories.FirstOrDefaultAsync(e => e.Id == id, ct)
            ?? throw new NotFoundException(MessageCodes.EquipmentPlanEquipmentNotFound, $"Equipment {id} not found.",
                new Dictionary<string, string> { ["equipmentId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);

        if (!Enum.IsDefined(r.NewStatus))
            throw new BusinessRuleException(MessageCodes.EquipmentPlanStatusUnknown, "Choose a valid service status.");
        if (string.IsNullOrWhiteSpace(r.Reason))
            throw new BusinessRuleException(MessageCodes.EquipmentPlanStatusChangeCommentRequired, "A comment explaining the reason for changing the operational status is required.");
        var reason = r.Reason.Trim();
        EnsureReasonLength(reason);

        // The system took the instrument out; a person may confirm that, so a later calibration does not return it.
        var confirmsAutomatic = r.NewStatus == EquipmentOperationalStatus.OutOfService && entity.AutoOutOfServiceSince != null;
        if (r.NewStatus == entity.Status && !confirmsAutomatic)
            throw new BusinessRuleException(MessageCodes.EquipmentPlanStatusUnchanged, "The instrument already has this service status.");
        if (r.NewStatus == EquipmentOperationalStatus.InService && entity.IsCalibrationOverdueOn(_clock.LabToday))
            throw new BusinessRuleException(MessageCodes.EquipmentPlanServiceBlockedByCalibration,
                "The instrument cannot go back in service while its calibration is overdue. Record a calibration first.");
        // A retired instrument's serial number may have been registered again since.
        if (entity.Status == EquipmentOperationalStatus.Retired)
            await EnsureUniqueSerialNumberAsync(excludeId: id, entity.SerialNumber, entity.ManufacturerName);

        await UnitOfWork.RunAsync(_db, async () =>
        {
            var historyId = await _sequences.ReserveIdAsync<EquipmentStatusHistory>(ct);
            var signature = await _signatures.SignAsync(
                currentUserId, r.Password, SignatureMeaning.EquipmentStatusChanged, nameof(EquipmentStatusHistory), historyId, reason, ip, ct);

            var now = signature.SignedAt;
            _db.EquipmentStatusHistories.Add(new EquipmentStatusHistory
            {
                Id = historyId,
                EquipmentInventoryId = entity.Id,
                PreviousStatus = entity.Status,
                NewStatus = r.NewStatus,
                Comment = reason,
                ChangedByUserId = currentUserId,
                ChangedAt = now,
                ElectronicSignature = signature
            });
            entity.Status = r.NewStatus;
            entity.AutoOutOfServiceSince = null;
            entity.LastModifiedByUserId = currentUserId;
            entity.LastModifiedAt = now;
            _db.SetNextAuditReason(entity, reason);
            await _db.SaveChangesAsync(ct);
        }, ct);

        return (await ProjectInventoryResponsesAsync(_db.EquipmentInventories.Where(e => e.Id == id), ct)).Single();
    }

    internal static void EnsureReasonLength(string reason)
    {
        if (reason.Length > MaxReasonLength)
            throw new BusinessRuleException(MessageCodes.EquipmentPlanChangeReasonTooLong, $"The reason can be at most {MaxReasonLength} characters.",
                new Dictionary<string, string> { ["max"] = MaxReasonLength.ToString(CultureInfo.InvariantCulture) });
    }

    // Every recorded calibration, newest first. Only the newest can be in date; the due date is the one kept when it
    // was signed, never worked out again.
    public async Task<List<EquipmentCalibrationDto>> GetCalibrationsAsync(int equipmentId, int userId, CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentInventoryAccessAsync(userId, equipmentId, ct, SectionAccess.Read);
        if (!await _db.EquipmentInventories.AnyAsync(e => e.Id == equipmentId, ct))
            throw new NotFoundException(MessageCodes.EquipmentPlanEquipmentNotFound, $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        var rows = await _db.EquipmentTasks.AsNoTracking()
            .Where(t => t.EquipmentInventoryId == equipmentId && t.TaskType == EquipmentTaskType.Calibration && t.CompletedOn != null)
            .OrderByDescending(t => t.CompletedOn).ThenByDescending(t => t.Id)
            .Select(t => new
            {
                t.Id,
                CompletedOn = t.CompletedOn!.Value,
                t.CalibrationNextDue,
                t.CalibrationDocumentId,
                FileName = t.CalibrationDocument != null ? t.CalibrationDocument.OriginalFileName : null,
                Signature = t.Events
                    .Where(e => e.EventType == EquipmentTaskEventType.Completed && e.ElectronicSignature != null)
                    .OrderByDescending(e => e.Id)
                    .Select(e => new { e.ElectronicSignature!.UserFullNameSnapshot, e.ElectronicSignature.SignedAt })
                    .FirstOrDefault()
            })
            .ToListAsync(ct);

        var today = _clock.LabToday;
        return rows.Select((t, index) => new EquipmentCalibrationDto(
            t.Id, t.CompletedOn, t.CalibrationNextDue, t.CalibrationDocumentId, t.FileName,
            t.Signature?.UserFullNameSnapshot, t.Signature?.SignedAt,
            index > 0 ? EquipmentCalibrationStatus.Superseded
                : t.CalibrationNextDue is not { } due ? EquipmentCalibrationStatus.NotKnown
                : due < today ? EquipmentCalibrationStatus.Expired : EquipmentCalibrationStatus.InDate)).ToList();
    }
}
