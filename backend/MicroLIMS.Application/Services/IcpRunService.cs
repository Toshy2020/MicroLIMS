using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.InstrumentImport;
using MicroLIMS.Application.Services.Instruments;

namespace MicroLIMS.Application.Services;

// ---- Instruments ----

public record IcpActiveRunSummaryDto(int RunId, string Code, string AnalystName, int SampleCount, IcpCalibrationStatus CalibrationStatus);
public record IcpInstrumentDto(int EquipmentId, string Code, string Name, string State, string? Reason, IcpActiveRunSummaryDto? ActiveRun);

// ---- Requests ----

public record StartIcpRunRequest(int EquipmentId);
public record SaveIcpCalibrationElementInput(string Symbol, decimal? CorrelationR);
public record SaveIcpCalibrationRequest(int? CalibrationStandardMaterialId, List<SaveIcpCalibrationElementInput> Elements);
public record ConfirmIcpCalibrationRequest(string Password, string? Comment);

// ---- Run detail ----

public record IcpEvidenceDto(
    int Id, int IcpRunId, int? IcpRunSampleId, IcpEvidenceContext Context, IcpEvidenceKind Kind,
    string FileName, string ContentType, int UploadedByUserId, string? UploadedByUserName, DateTime UploadedAt,
    bool IsCurrent, string? SupersedeReason);

public record IcpCalibrationElementDto(int Id, string Symbol, decimal? CorrelationR, bool Passed, string? FailureReasons);

public record IcpCalibrationDto(
    int Id, string Code, IcpCalibrationStatus Status,
    int? CalibrationStandardMaterialId, string? CalibrationStandardLotLabel, string? CalibrationStandardCode,
    int? ConfirmedByUserId, string? ConfirmedByUserName, DateTime? ConfirmedAt, DateTime? ExpiresAt,
    decimal MinCorrelation, List<IcpCalibrationElementDto> Elements);

public record IcpRunSampleSummaryDto(
    int Id, int TestOrderId, IcpRunSampleStatus Status,
    string SampleNumber, string? BatchNumber, string? ProductName, string TestCode,
    string? SubjectName = null);

public record IcpRunDto(
    int Id, uint Version, string Code, int SectionId,
    int EquipmentId, string EquipmentCode, string EquipmentName,
    int AnalystUserId, string? AnalystUserName, DateTime StartedAt, IcpRunStatus Status, DateTime? ClosedAt, string? CloseReason,
    IcpCalibrationDto Calibration, List<IcpRunSampleSummaryDto> Samples, List<IcpEvidenceDto> Evidence,
    bool CanConfirmCalibration, string? CanConfirmCalibrationReason,
    bool CanAssignSamples, string? CanAssignSamplesReason);

public record IcpRunListItem(int Id, string Code, string AnalystUserName, DateTime StartedAt, IcpRunStatus Status, IcpCalibrationStatus CalibrationStatus, int SampleCount);

// ICP workspace. Mirrors HplcRunService: instruments, runs, one calibration record per run
// (the analyst lists the elements and their r), samples, evidence. The tests define what is measured. Sign-first on
// confirmation (SignAsync saves its own audit row on a failed password, so
// nothing else is mutated until it succeeds).
public partial class IcpRunService
{
    private const string RunCodePrefix = "ICP";
    private const string InstrumentStateRunning = "Running";
    private const string InstrumentStateUnavailable = "Unavailable";
    private const string InstrumentStateAvailable = "Available";

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IElectronicSignatureService _signatures;
    private readonly IFileStorageService _storage;
    private readonly IReportTextReader? _reportReader;
    private readonly ILabClock _clock;
    private readonly CapturedValueService? _capturedValues;

    public IcpRunService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        IElectronicSignatureService signatures,
        IFileStorageService storage,
        ILabClock? clock = null,
        IReportTextReader? reportReader = null,
        CapturedValueService? capturedValues = null)
    {
        _reportReader = reportReader;
        _db = db;
        _scope = scope;
        _signatures = signatures;
        _storage = storage;
        _clock = clock ?? LabClock.Default;
        _capturedValues = capturedValues;
    }

    // ---- Instruments / methods ----

    public async Task<List<IcpInstrumentDto>> GetInstrumentsAsync(int userId, CancellationToken ct = default)
    {
        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var query = _db.Equipment.Where(e => e.Type == EquipmentType.IcpOes).AsNoTracking();
        if (scope != null) query = query.Where(e => scope.Contains(e.SectionId));
        var equipmentList = await query.OrderBy(e => e.Code).ToListAsync(ct);

        var equipmentIds = equipmentList.Select(e => e.Id).ToList();
        var openRuns = await _db.IcpRuns.AsNoTracking()
            .Include(r => r.Calibration)
            .Include(r => r.Samples)
            .Where(r => equipmentIds.Contains(r.EquipmentId) && r.Status == IcpRunStatus.Open)
            .ToListAsync(ct);
        var runByEquipment = openRuns.ToDictionary(r => r.EquipmentId);

        var analystIds = openRuns.Select(r => r.AnalystUserId).Distinct().ToList();
        var analystNames = await _db.Users.Where(u => analystIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        var result = new List<IcpInstrumentDto>();
        foreach (var eq in equipmentList)
        {
            if (runByEquipment.TryGetValue(eq.Id, out var run))
            {
                var summary = new IcpActiveRunSummaryDto(
                    run.Id, run.Code,
                    analystNames.TryGetValue(run.AnalystUserId, out var analystName) ? analystName : "Unknown",
                    run.Samples.Count(s => s.Status == IcpRunSampleStatus.Assigned),
                    run.Calibration?.Status ?? IcpCalibrationStatus.Pending);
                result.Add(new IcpInstrumentDto(eq.Id, eq.Code, eq.Name, InstrumentStateRunning, null, summary));
                continue;
            }

            var unavailableReason = await DetermineUnavailableReasonAsync(eq, ct);
            result.Add(unavailableReason != null
                ? new IcpInstrumentDto(eq.Id, eq.Code, eq.Name, InstrumentStateUnavailable, unavailableReason, null)
                : new IcpInstrumentDto(eq.Id, eq.Code, eq.Name, InstrumentStateAvailable, null, null));
        }

        return result;
    }

    private async Task<string?> DetermineUnavailableReasonAsync(Equipment equipment, CancellationToken ct) =>
        (await DetermineUnavailableAsync(equipment, ct))?.Reason;

    private async Task<(string Code, string Reason, Dictionary<string, string>? Params)?> DetermineUnavailableAsync(
        Equipment equipment, CancellationToken ct)
    {
        var today = _clock.LabToday;
        if (equipment.CalibrationDueDate.HasValue && DateOnly.FromDateTime(equipment.CalibrationDueDate.Value) < today)
        {
            var date = equipment.CalibrationDueDate.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            return (MessageCodes.IcpCalibrationOverdue,
                $"Calibration overdue since {equipment.CalibrationDueDate:yyyy-MM-dd}.",
                new Dictionary<string, string> { ["date"] = date });
        }

        var codeUpper = equipment.Code.ToUpperInvariant();
        var inventory = await _db.EquipmentInventories.AsNoTracking()
            .Where(i => i.Code.ToUpper() == codeUpper)
            .FirstOrDefaultAsync(ct);

        if (inventory != null && (inventory.Status == EquipmentOperationalStatus.OutOfService || inventory.Status == EquipmentOperationalStatus.Retired))
        {
            return (MessageCodes.IcpEquipmentUnavailable,
                $"Equipment is {inventory.Status}.",
                new Dictionary<string, string> { ["status"] = inventory.Status.ToString() });
        }

        return null;
    }

    // ---- Start run ----

    public async Task<IcpRunDto> StartRunAsync(StartIcpRunRequest r, int userId, CancellationToken ct = default)
    {
        var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == r.EquipmentId, ct)
            ?? throw new NotFoundException(
                MessageCodes.IcpEquipmentNotFound,
                $"Equipment {r.EquipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = r.EquipmentId.ToString(CultureInfo.InvariantCulture) });

        var scope = await _scope.GetMemberSectionIdsAsync(userId, ct);
        if (scope != null && !scope.Contains(equipment.SectionId))
            throw new NotFoundException(
                MessageCodes.IcpEquipmentNotFound,
                $"Equipment {r.EquipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = r.EquipmentId.ToString(CultureInfo.InvariantCulture) });

        if (equipment.Type != EquipmentType.IcpOes)
            throw new BusinessRuleException(
                MessageCodes.IcpEquipmentNotIcpOes,
                $"\"{equipment.Name}\" is not an ICP-OES instrument.",
                new Dictionary<string, string> { ["equipment"] = equipment.Name });

        var hasOpenRun = await _db.IcpRuns.AnyAsync(run => run.EquipmentId == equipment.Id && run.Status == IcpRunStatus.Open, ct);
        if (hasOpenRun)
            throw new BusinessRuleException(
                MessageCodes.IcpEquipmentHasOpenRun,
                $"\"{equipment.Name}\" already has an open run.",
                new Dictionary<string, string> { ["equipment"] = equipment.Name });

        var unavailable = await DetermineUnavailableAsync(equipment, ct);
        if (unavailable != null)
        {
            var (code, reason, parameters) = unavailable.Value;
            throw new BusinessRuleException(code, reason, parameters);
        }

        var nowUtc = _clock.UtcNow.UtcDateTime;
        var labLocal = _clock.ToLabLocal(nowUtc);
        var runCode = await SystemSuitabilityRunCode.NextAsync(_db.IcpRuns.Select(x => x.Code), RunCodePrefix, labLocal, "RUN", ct);
        var calCode = await SystemSuitabilityRunCode.NextAsync(_db.IcpCalibrations.Select(x => x.Code), RunCodePrefix, labLocal, "CAL", ct);

        var run = new IcpRun
        {
            SectionId = equipment.SectionId,
            Code = runCode,
            EquipmentId = equipment.Id,
            AnalystUserId = userId,
            StartedAt = nowUtc,
            Status = IcpRunStatus.Open,
            Calibration = new IcpCalibration
            {
                Code = calCode,
                Status = IcpCalibrationStatus.Pending,
            },
        };

        _db.IcpRuns.Add(run);
        await _db.SaveChangesAsync(ct);

        return await GetRunAsync(run.Id, userId, ct);
    }

    public async Task<IcpRunDto> GetRunAsync(int runId, int userId, CancellationToken ct = default)
    {
        var run = await LoadRunAsync(runId, ct);
        await EnsureAccessAsync(run, userId, ct, SectionAccess.Read);
        return await BuildDtoAsync(run, ct);
    }

    // ---- Abandon / history ----

    public async Task<IcpRunDto> AbandonRunAsync(int runId, string reason, int userId, CancellationToken ct = default)
    {
        var run = await LoadRunAsync(runId, ct);
        await EnsureAccessAsync(run, userId, ct);

        if (run.Status != IcpRunStatus.Open)
            throw new BusinessRuleException(MessageCodes.IcpRunClosed, "The run is closed.");

        var trimmedReason = ValidateReason(reason);

        run.Status = IcpRunStatus.Abandoned;
        run.ClosedAt = _clock.UtcNow.UtcDateTime;
        run.CloseReason = trimmedReason;

        await _db.SaveChangesAsync(ct);
        return await GetRunAsync(runId, userId, ct);
    }

    public async Task<List<IcpRunListItem>> GetRunHistoryAsync(int equipmentId, int userId, CancellationToken ct = default)
    {
        var equipment = await _db.Equipment.FirstOrDefaultAsync(e => e.Id == equipmentId, ct)
            ?? throw new NotFoundException(
                MessageCodes.IcpEquipmentNotFound,
                $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        if (scope != null && !scope.Contains(equipment.SectionId))
            throw new NotFoundException(
                MessageCodes.IcpEquipmentNotFound,
                $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        var runs = await _db.IcpRuns.AsNoTracking()
            .Include(r => r.Calibration)
            .Include(r => r.Samples)
            .Where(r => r.EquipmentId == equipmentId)
            .OrderByDescending(r => r.StartedAt)
            .ToListAsync(ct);

        var userIds = runs.Select(r => r.AnalystUserId).Distinct().ToList();
        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        return runs.Select(r => new IcpRunListItem(
            r.Id, r.Code,
            names.TryGetValue(r.AnalystUserId, out var n) ? n : "Unknown",
            r.StartedAt, r.Status, r.Calibration?.Status ?? IcpCalibrationStatus.Pending,
            r.Samples.Count(s => s.Status == IcpRunSampleStatus.Assigned))).ToList();
    }

    private static string ValidateReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(MessageCodes.IcpReasonRequired, "A reason is required.");
        var trimmed = reason.Trim();
        if (trimmed.Length > 500)
            throw new BusinessRuleException(MessageCodes.IcpReasonTooLong, "Reason cannot exceed 500 characters.");
        return trimmed;
    }

    // ---- Shared loading / mapping ----

    private async Task EnsureAccessAsync(IcpRun run, int userId, CancellationToken ct, SectionAccess access = SectionAccess.Write)
    {
        var scope = await _scope.GetSectionIdsAsync(userId, access, ct);
        if (scope != null && !scope.Contains(run.SectionId))
            throw new NotFoundException(
                MessageCodes.IcpRunNotFound,
                $"ICP run {run.Id} not found.",
                new Dictionary<string, string> { ["runId"] = run.Id.ToString(CultureInfo.InvariantCulture) });
    }

    private async Task<IcpRun> LoadRunAsync(int id, CancellationToken ct) =>
        await _db.IcpRuns
            .Include(r => r.Section)
            .Include(r => r.Equipment)
            .Include(r => r.Calibration).ThenInclude(c => c!.Elements)
            .Include(r => r.Calibration).ThenInclude(c => c!.CalibrationStandardMaterial)
            .Include(r => r.Samples)
            .Include(r => r.Evidence)
            .FirstOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.IcpRunNotFound,
                $"ICP run {id} not found.",
                new Dictionary<string, string> { ["runId"] = id.ToString(CultureInfo.InvariantCulture) });

    private async Task<IcpRunDto> BuildDtoAsync(IcpRun run, CancellationToken ct)
    {
        var cal = run.Calibration!;

        var userIds = new HashSet<int> { run.AnalystUserId };
        if (cal.ConfirmedByUserId.HasValue) userIds.Add(cal.ConfirmedByUserId.Value);
        foreach (var e in run.Evidence) userIds.Add(e.UploadedByUserId);
        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
        string? NameOf(int? id) => id.HasValue && names.TryGetValue(id.Value, out var n) ? n : null;

        var calDto = new IcpCalibrationDto(
            cal.Id, cal.Code, cal.Status,
            cal.CalibrationStandardMaterialId, cal.CalibrationStandardMaterial?.LotLabel, cal.CalibrationStandardMaterial?.Code,
            cal.ConfirmedByUserId, NameOf(cal.ConfirmedByUserId), cal.ConfirmedAt,
            IcpElementAvailability.ExpiresAt(cal), IcpDefaults.MinCorrelation,
            cal.Elements.OrderBy(e => e.Id).Select(e => new IcpCalibrationElementDto(
                e.Id, e.Symbol, e.CorrelationR, e.Passed, e.FailureReasons)).ToList());

        var orderIds = run.Samples.Select(s => s.TestOrderId).ToList();
        var orders = orderIds.Count == 0 ? new Dictionary<int, TestOrder>() : await _db.TestOrders.AsNoTracking()
            .Include(o => o.Sample).ThenInclude(s => s!.Item)
            .Where(o => orderIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id, ct);
        var locations = orderIds.Count == 0 ? new List<SampleLocation>() : await _db.SampleLocations.AsNoTracking()
            .Include(l => l.Sample).ThenInclude(s => s!.Machine)
            .Include(l => l.MachinePartConfiguration).ThenInclude(c => c!.MachinePart).ThenInclude(p => p!.Machine)
            .Where(l => orderIds.Contains(l.TestOrderId))
            .ToListAsync(ct);
        var locationsByOrder = locations.GroupBy(l => l.TestOrderId).ToDictionary(g => g.Key, g => g.ToList());

        var samples = run.Samples.OrderBy(s => s.Id).Select(s =>
        {
            orders.TryGetValue(s.TestOrderId, out var o);
            locationsByOrder.TryGetValue(s.TestOrderId, out var locs);
            return new IcpRunSampleSummaryDto(
                s.Id, s.TestOrderId, s.Status, o?.Sample?.ReferenceNumber ?? string.Empty,
                o?.Sample?.BatchNumber, o?.Sample?.Item?.Name, o?.TestCode ?? string.Empty,
                SubjectNameHelper.FormatSingleLocationSubject(locs));
        }).ToList();

        var evidence = run.Evidence.OrderByDescending(e => e.UploadedAt).Select(e => ToEvidenceDto(e, NameOf(e.UploadedByUserId))).ToList();

        var reason = ConfirmBlockReason(run);
        var assignReason = AssignBlockReason(run);
        return new IcpRunDto(
            run.Id, run.Version, run.Code, run.SectionId,
            run.EquipmentId, run.Equipment?.Code ?? string.Empty, run.Equipment?.Name ?? string.Empty,
            run.AnalystUserId, NameOf(run.AnalystUserId), run.StartedAt, run.Status, run.ClosedAt, run.CloseReason,
            calDto, samples, evidence,
            reason == null, reason,
            assignReason == null, assignReason);
    }
}
