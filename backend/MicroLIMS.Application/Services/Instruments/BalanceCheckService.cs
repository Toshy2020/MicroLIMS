using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Manages daily balance check configurations, signed check records, and balance usability checks
/// (daily verification + minimum weight).
/// </summary>
public class BalanceCheckService
{
    private const int DefaultRecordTake = 20;
    private const int MaxRecordTake = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IElectronicSignatureService _signatures;
    private readonly IDatabaseSequenceHelper _sequences;
    private readonly IAuditEventService _audit;
    private readonly CapturedValueService _capturedValues;
    private readonly INotificationPublisher? _notifications;
    private readonly NotificationRecipients? _recipients;
    private readonly ILabClock _clock;

    public BalanceCheckService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        IElectronicSignatureService signatures,
        IDatabaseSequenceHelper sequences,
        IAuditEventService audit,
        CapturedValueService capturedValues,
        INotificationPublisher? notifications = null,
        NotificationRecipients? recipients = null,
        ILabClock? clock = null)
    {
        _db = db;
        _scope = scope;
        _signatures = signatures;
        _sequences = sequences;
        _audit = audit;
        _capturedValues = capturedValues;
        _notifications = notifications;
        _recipients = recipients;
        _clock = clock ?? LabClock.Default;
    }

    public async Task<BalanceCheckConfigDto> GetConfigAsync(
        int equipmentId,
        int userId,
        CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Read);

        var equipment = await _db.Equipment
            .AsNoTracking()
            .Where(e => e.Id == equipmentId)
            .Select(e => new
            {
                e.Id,
                e.Code,
                e.Name,
                e.Type,
                e.MinimumWeight,
                e.MinimumWeightUnit
            })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        var config = await _db.BalanceCheckConfigs
            .AsNoTracking()
            .Where(c => c.EquipmentId == equipmentId)
            .Select(c => new
            {
                c.Id,
                c.Version,
                c.DailyCheckEnabled,
                c.UpdatedByUserId,
                c.UpdatedAtUtc,
                Weights = c.Weights
                    .Where(w => w.IsActive)
                    .OrderBy(w => w.DisplayOrder)
                    .ThenBy(w => w.Id)
                    .Select(w => new BalanceCheckWeightDto(
                        w.Id,
                        w.Nominal,
                        w.Unit,
                        w.LimitType,
                        w.Limit,
                        w.DisplayOrder))
                    .ToList()
            })
            .FirstOrDefaultAsync(ct);

        return new BalanceCheckConfigDto(
            config?.Id ?? 0,
            config?.Version ?? 0,
            equipment.Id,
            equipment.Code,
            equipment.Name,
            config?.DailyCheckEnabled ?? false,
            equipment.MinimumWeight,
            equipment.MinimumWeightUnit,
            config?.UpdatedByUserId ?? 0,
            config?.UpdatedAtUtc,
            config?.Weights ?? (IReadOnlyList<BalanceCheckWeightDto>)Array.Empty<BalanceCheckWeightDto>());
    }

    public async Task<BalanceCheckConfigDto> SaveConfigAsync(
        int equipmentId,
        SaveBalanceCheckConfigRequest request,
        int userId,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentBalanceCheckRequestRequired,
                "Balance check request payload is required.");
        }

        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Configure);

        var equipment = await _db.Equipment
            .FirstOrDefaultAsync(e => e.Id == equipmentId, ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (equipment.Type != EquipmentType.Balance)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentNotBalance,
                $"Equipment {equipment.Code} is not a balance.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        string? normalizedMinUnit = null;
        if (request.MinimumWeight.HasValue)
        {
            if (request.MinimumWeight.Value <= 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentMinimumWeightPositive,
                    "Minimum weight must be greater than zero.");
            }

            if (string.IsNullOrWhiteSpace(request.MinimumWeightUnit))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentMinimumWeightUnitRequired,
                    "Minimum weight unit is required.");
            }

            normalizedMinUnit = request.MinimumWeightUnit.Trim();
            if (!InstrumentUnitConverter.IsSupportedMassUnit(normalizedMinUnit))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentInvalidMassUnit,
                    $"Mass unit '{normalizedMinUnit}' is invalid. Allowed units: g, mg, µg, ug.",
                    new Dictionary<string, string> { ["unit"] = normalizedMinUnit });
            }
        }

        var weightInputs = request.Weights ?? Array.Empty<BalanceCheckWeightInput>();
        foreach (var w in weightInputs)
        {
            if (w.Nominal <= 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceCheckNominalPositive,
                    "Check weight nominal value must be greater than zero.");
            }

            if (!Enum.IsDefined(w.LimitType))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceCheckLimitTypeInvalid,
                    "Select a valid balance check limit type.");
            }

            if (w.Limit < 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceCheckLimitNegative,
                    "Check weight limit cannot be negative.");
            }

            var unit = (w.Unit ?? string.Empty).Trim();
            if (!InstrumentUnitConverter.IsSupportedMassUnit(unit))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentInvalidMassUnit,
                    $"Mass unit '{unit}' is invalid. Allowed units: g, mg, µg, ug.",
                    new Dictionary<string, string> { ["unit"] = unit });
            }
        }

        await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var nowUtc = _clock.UtcNow.UtcDateTime;

            var config = await _db.BalanceCheckConfigs
                .Include(c => c.Weights)
                .FirstOrDefaultAsync(c => c.EquipmentId == equipmentId, ct);

            var oldMinWeight = equipment.MinimumWeight;
            var oldMinUnit = equipment.MinimumWeightUnit;
            var oldEnabled = config?.DailyCheckEnabled;

            if (config is null)
            {
                if (_db.ExpectedVersion is uint expected && expected != 0)
                {
                    throw new DbUpdateConcurrencyException(
                        $"BalanceCheckConfig changed after the form was loaded (version {expected}, now 0).");
                }

                config = new BalanceCheckConfig
                {
                    EquipmentId = equipmentId,
                    DailyCheckEnabled = request.DailyCheckEnabled,
                    UpdatedByUserId = userId,
                    UpdatedAtUtc = nowUtc
                };
                _db.BalanceCheckConfigs.Add(config);
            }
            else
            {
                RecordVersion.EnsureCurrent(_db, config);

                var existingWeightIds = config.Weights.Select(w => w.Id).ToList();
                var referencedWeightIds = existingWeightIds.Count == 0
                    ? new HashSet<int>()
                    : await _db.BalanceCheckResults
                        .AsNoTracking()
                        .Where(r => existingWeightIds.Contains(r.WeightId))
                        .Select(r => r.WeightId)
                        .ToHashSetAsync(ct);

                foreach (var existingWeight in config.Weights.ToList())
                {
                    if (referencedWeightIds.Contains(existingWeight.Id))
                    {
                        existingWeight.IsActive = false;
                    }
                    else
                    {
                        _db.BalanceCheckWeights.Remove(existingWeight);
                    }
                }

                config.DailyCheckEnabled = request.DailyCheckEnabled;
                config.UpdatedByUserId = userId;
                config.UpdatedAtUtc = nowUtc;
                _db.Entry(config).Property(c => c.UpdatedAtUtc).IsModified = true;
            }

            foreach (var w in weightInputs)
            {
                config.Weights.Add(new BalanceCheckWeight
                {
                    Nominal = w.Nominal,
                    Unit = w.Unit.Trim(),
                    LimitType = w.LimitType,
                    Limit = w.Limit,
                    DisplayOrder = w.DisplayOrder,
                    IsActive = true
                });
            }

            equipment.MinimumWeight = request.MinimumWeight;
            equipment.MinimumWeightUnit = normalizedMinUnit;

            await _db.SaveChangesAsync(ct);

            var changes = new List<AuditFieldChange>
            {
                new("DailyCheckEnabled", oldEnabled?.ToString(), config.DailyCheckEnabled.ToString()),
                new("MinimumWeight", oldMinWeight?.ToString(CultureInfo.InvariantCulture), equipment.MinimumWeight?.ToString(CultureInfo.InvariantCulture)),
                new("MinimumWeightUnit", oldMinUnit, equipment.MinimumWeightUnit),
                new("WeightCount", null, weightInputs.Count.ToString(CultureInfo.InvariantCulture))
            };

            await _audit.RecordUserEventAsync(
                "BALANCE_CHECK_CONFIG_SAVED",
                AuditActionCategory.Configuration,
                nameof(BalanceCheckConfig),
                entityId: config.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{equipment.Code} (dailyCheck={(config.DailyCheckEnabled ? "on" : "off")}, weights={weightInputs.Count})",
                changes: changes,
                cancellationToken: ct);
        }, ct);

        return await GetConfigAsync(equipmentId, userId, ct);
    }

    public async Task<IReadOnlyList<BalanceCheckRecordDto>> ListRecordsAsync(
        int equipmentId,
        int take,
        int userId,
        CancellationToken ct = default)
    {
        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Read);

        var exists = await _db.Equipment.AsNoTracking().AnyAsync(e => e.Id == equipmentId, ct);
        if (!exists)
        {
            throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });
        }

        var effectiveTake = take <= 0 ? DefaultRecordTake : Math.Clamp(take, 1, MaxRecordTake);

        return await _db.BalanceCheckRecords
            .AsNoTracking()
            .Where(r => r.EquipmentId == equipmentId)
            .OrderByDescending(r => r.RecordedAtUtc)
            .ThenByDescending(r => r.Id)
            .Take(effectiveTake)
            .Select(r => new BalanceCheckRecordDto(
                r.Id,
                r.EquipmentId,
                r.Equipment!.Code,
                r.Equipment.Name,
                r.LabDate,
                r.PerformedByUserId,
                r.Signature != null ? r.Signature.UserFullNameSnapshot : string.Empty,
                r.SignatureId,
                r.Passed,
                r.RecordedAtUtc,
                r.Results
                    .OrderBy(res => res.Weight!.DisplayOrder)
                    .ThenBy(res => res.Id)
                    .Select(res => new BalanceCheckResultDto(
                        res.Id,
                        res.WeightId,
                        res.Weight!.Nominal,
                        res.Weight.Unit,
                        res.Weight.LimitType,
                        res.Weight.Limit,
                        res.Value,
                        res.Unit,
                        new ValueProvenanceDto(
                            res.Provenance.Source,
                            res.Provenance.ReadingId,
                            res.Provenance.EquipmentId,
                            res.Provenance.Route,
                            res.Provenance.ManualReason),
                        res.Passed))
                    .ToList()))
            .ToListAsync(ct);
    }

    public async Task<BalanceCheckRecordDto> RecordCheckAsync(
        int equipmentId,
        RecordBalanceCheckRequest request,
        int userId,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentBalanceCheckRequestRequired,
                "Balance check request payload is required.");
        }

        await _scope.EnsureEquipmentAccessAsync(userId, equipmentId, ct, SectionAccess.Write);

        var equipment = await _db.Equipment
            .AsNoTracking()
            .Where(e => e.Id == equipmentId)
            .Select(e => new { e.Id, e.Code, e.Name, e.Type, e.SectionId })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (equipment.Type != EquipmentType.Balance)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentNotBalance,
                $"Equipment {equipment.Code} is not a balance.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        var configuredWeights = await _db.BalanceCheckWeights
            .AsNoTracking()
            .Where(w => w.Config!.EquipmentId == equipmentId && w.IsActive)
            .OrderBy(w => w.DisplayOrder)
            .ThenBy(w => w.Id)
            .Select(w => new { w.Id, w.Nominal, w.Unit, w.LimitType, w.Limit, w.DisplayOrder })
            .ToListAsync(ct);

        if (configuredWeights.Count == 0)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentBalanceCheckNoWeights,
                $"Balance {equipment.Code} has no check weights configured.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        var submittedWeights = request.Weights ?? Array.Empty<RecordBalanceCheckWeightInput>();
        var byWeightId = new Dictionary<int, CapturedValueInput>(submittedWeights.Count);
        foreach (var item in submittedWeights)
        {
            if (!byWeightId.TryAdd(item.WeightId, item.Input))
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceCheckWeightsMismatch,
                    $"Provide exactly one measurement for each configured check weight on balance {equipment.Code}.",
                    new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
            }
        }

        if (byWeightId.Count != configuredWeights.Count || configuredWeights.Any(w => !byWeightId.ContainsKey(w.Id)))
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentBalanceCheckWeightsMismatch,
                $"Provide exactly one measurement for each configured check weight on balance {equipment.Code}.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        var outcome = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var nowUtc = _clock.UtcNow.UtcDateTime;
            var labDate = _clock.LabToday;

            var recordId = await _sequences.ReserveIdAsync<BalanceCheckRecord>(ct);
            var signature = await _signatures.SignAsync(
                userId,
                request.Password ?? string.Empty,
                SignatureMeaning.ResultRecorded,
                nameof(BalanceCheckRecord),
                recordId,
                "Daily balance check",
                ipAddress,
                ct);

            var results = new List<BalanceCheckResult>(configuredWeights.Count);
            foreach (var weight in configuredWeights)
            {
                var input = byWeightId[weight.Id];
                var (resolvedValue, provenance) = await _capturedValues.ResolveForBalanceCheckAsync(
                    input,
                    equipment.Id,
                    weight.Unit,
                    equipment.SectionId,
                    nameof(BalanceCheckRecord),
                    recordId,
                    $"Weight:{weight.Id}",
                    userId,
                    ct);

                var diff = Math.Abs(resolvedValue - weight.Nominal);
                var tolerance = weight.LimitType == BalanceCheckLimitType.Absolute
                    ? weight.Limit
                    : weight.Limit * weight.Nominal / 100m;
                var weightPassed = diff <= tolerance;

                results.Add(new BalanceCheckResult
                {
                    WeightId = weight.Id,
                    Value = resolvedValue,
                    Unit = weight.Unit,
                    Provenance = provenance,
                    Passed = weightPassed
                });
            }

            var allPassed = results.All(r => r.Passed);
            var record = new BalanceCheckRecord
            {
                Id = recordId,
                EquipmentId = equipment.Id,
                LabDate = labDate,
                PerformedByUserId = userId,
                Signature = signature,
                Passed = allPassed,
                RecordedAtUtc = nowUtc,
                Results = results
            };
            _db.BalanceCheckRecords.Add(record);
            await _db.SaveChangesAsync(ct);

            await _audit.RecordUserEventAsync(
                "BALANCE_CHECK_RECORDED",
                AuditActionCategory.Other,
                nameof(BalanceCheckRecord),
                entityId: record.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{equipment.Code} ({labDate:yyyy-MM-dd}, {(allPassed ? "PASSED" : "FAILED")})",
                changes: new List<AuditFieldChange>
                {
                    new("EquipmentId", null, equipment.Id.ToString(CultureInfo.InvariantCulture)),
                    new("LabDate", null, labDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
                    new("Passed", null, allPassed.ToString())
                },
                cancellationToken: ct);

            return (RecordId: record.Id, AllPassed: allPassed, LabDate: labDate);
        }, ct);

        if (!outcome.AllPassed && _notifications is not null)
        {
            await NotifySectionHeadsOfFailureAsync(
                equipment.SectionId,
                equipment.Id,
                equipment.Code,
                outcome.LabDate,
                ct);
        }

        return await _db.BalanceCheckRecords
            .AsNoTracking()
            .Where(r => r.Id == outcome.RecordId)
            .Select(r => new BalanceCheckRecordDto(
                r.Id,
                r.EquipmentId,
                r.Equipment!.Code,
                r.Equipment.Name,
                r.LabDate,
                r.PerformedByUserId,
                r.Signature != null ? r.Signature.UserFullNameSnapshot : string.Empty,
                r.SignatureId,
                r.Passed,
                r.RecordedAtUtc,
                r.Results
                    .OrderBy(res => res.Weight!.DisplayOrder)
                    .ThenBy(res => res.Id)
                    .Select(res => new BalanceCheckResultDto(
                        res.Id,
                        res.WeightId,
                        res.Weight!.Nominal,
                        res.Weight.Unit,
                        res.Weight.LimitType,
                        res.Weight.Limit,
                        res.Value,
                        res.Unit,
                        new ValueProvenanceDto(
                            res.Provenance.Source,
                            res.Provenance.ReadingId,
                            res.Provenance.EquipmentId,
                            res.Provenance.Route,
                            res.Provenance.ManualReason),
                        res.Passed))
                    .ToList()))
            .SingleAsync(ct);
    }

    public Task EnsureBalanceUsableAsync(
        int equipmentId,
        decimal value,
        string unit,
        CancellationToken ct = default) =>
        EnsureBalanceUsableCoreAsync(_db, _clock, equipmentId, value, unit, ct);

    internal static async Task EnsureBalanceUsableCoreAsync(
        IMicroLimsDbContext db,
        ILabClock clock,
        int equipmentId,
        decimal value,
        string unit,
        CancellationToken ct)
    {
        var info = await db.Equipment
            .AsNoTracking()
            .Where(e => e.Id == equipmentId)
            .Select(e => new
            {
                e.Id,
                e.Code,
                e.MinimumWeight,
                e.MinimumWeightUnit,
                DailyCheckEnabled = db.BalanceCheckConfigs
                    .Where(c => c.EquipmentId == e.Id)
                    .Select(c => (bool?)c.DailyCheckEnabled)
                    .FirstOrDefault() ?? false
            })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (info.DailyCheckEnabled)
        {
            var labToday = clock.LabToday;
            var hasPassedToday = await db.BalanceCheckRecords
                .AsNoTracking()
                .AnyAsync(r => r.EquipmentId == equipmentId && r.LabDate == labToday && r.Passed, ct);

            if (!hasPassedToday)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceNotCheckedToday,
                    $"Balance {info.Code} has no passed check today.",
                    new Dictionary<string, string> { ["code"] = info.Code });
            }
        }

        if (info.MinimumWeight.HasValue)
        {
            var minUnit = string.IsNullOrWhiteSpace(info.MinimumWeightUnit)
                ? unit
                : info.MinimumWeightUnit.Trim();
            var effectiveInputUnit = string.IsNullOrWhiteSpace(unit) ? minUnit : unit.Trim();
            var convertedValue = InstrumentUnitConverter.ConvertExact(value, effectiveInputUnit, minUnit);

            if (convertedValue < info.MinimumWeight.Value)
            {
                var valueText = InstrumentUnitConverter.FormatQuantity(convertedValue, minUnit);
                var minText = InstrumentUnitConverter.FormatQuantity(info.MinimumWeight.Value, minUnit);
                throw new BusinessRuleException(
                    MessageCodes.InstrumentBalanceBelowMinimumWeight,
                    $"{valueText} is below the minimum weight of {minText} for balance {info.Code}.",
                    new Dictionary<string, string>
                    {
                        ["value"] = valueText,
                        ["min"] = minText,
                        ["code"] = info.Code
                    });
            }
        }
    }

    private async Task NotifySectionHeadsOfFailureAsync(
        int sectionId,
        int equipmentId,
        string equipmentCode,
        DateOnly labDate,
        CancellationToken ct)
    {
        var headIds = _recipients is not null
            ? await _recipients.RoleInSectionAsync(RoleType.SectionHead, sectionId, ct)
            : await ResolveSectionHeadIdsAsync(sectionId, ct);

        if (headIds.Count == 0)
            return;

        await _notifications!.PublishAsync(new NotificationRequest(
            Type: "BalanceCheckFailed",
            UserIds: headIds,
            Message: $"Daily balance check failed for balance {equipmentCode} on {labDate:yyyy-MM-dd}.",
            TargetType: "balance-check",
            TargetId: equipmentId,
            SectionId: sectionId,
            DedupeKey: null), ct);

        await _db.SaveChangesAsync(ct);
    }

    private async Task<IReadOnlyCollection<int>> ResolveSectionHeadIdsAsync(int sectionId, CancellationToken ct)
    {
        var section = await _db.DocumentSections.AsNoTracking()
            .Where(s => s.Id == sectionId && s.IsActive)
            .Select(s => new { s.Id, s.DepartmentId, DepartmentActive = s.Department.IsActive })
            .FirstOrDefaultAsync(ct);

        if (section is null)
            return Array.Empty<int>();

        return await _db.Users.AsNoTracking()
            .Where(u => u.IsActive
                && u.Role != null
                && u.Role.IsActive
                && u.Role.Type == RoleType.SectionHead
                && _db.UserOrgMemberships.Any(m =>
                    m.UserId == u.Id
                    && (m.SectionId == section.Id
                        || (m.SectionId == null && m.DepartmentId == section.DepartmentId && section.DepartmentActive))))
            .Select(u => u.Id)
            .Distinct()
            .ToListAsync(ct);
    }
}
