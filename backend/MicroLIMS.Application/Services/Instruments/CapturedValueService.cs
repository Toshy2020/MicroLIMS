using System.Data.Common;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Resolves connected instrument readings and manual entries into exact target-unit values and <see cref="ValueProvenance"/>.
/// </summary>
public class CapturedValueService
{
    private const int MinManualReasonLength = 10;
    private const int MaxManualReasonLength = 1000;

    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;

    public CapturedValueService(IMicroLimsDbContext db, ILabClock? clock = null)
    {
        _db = db;
        _clock = clock ?? LabClock.Default;
    }

    public async Task<(decimal Value, ValueProvenance Provenance)> ResolveAsync(
        CapturedValueInput input,
        CapturedFieldSpec spec,
        string targetEntity,
        int targetId,
        string fieldKey,
        int userId,
        CancellationToken ct = default)
    {
        if (input is null)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedValueRequired,
                "A numeric value is required.");
        }

        ArgumentNullException.ThrowIfNull(spec);

        var requiredEquipmentType = MapRequiredEquipmentType(spec.Kind);
        var isConnected = await _db.Equipment
            .AsNoTracking()
            .AnyAsync(e =>
                e.SectionId == spec.SectionId
                && e.Type == requiredEquipmentType
                && e.InstrumentFormatId != null
                && e.InstrumentFormat != null
                && e.InstrumentFormat.IsActive, ct);

        if (input.ReadingId.HasValue)
        {
            return await ResolveReadingAsync(
                input.ReadingId.Value,
                spec,
                requiredEquipmentType,
                expectedEquipmentId: null,
                enforceBalanceUsability: spec.Kind == InstrumentReadingKind.Weight,
                targetEntity,
                targetId,
                fieldKey,
                userId,
                ct);
        }

        if (isConnected)
        {
            return await ResolveTypedAsync(
                input,
                spec,
                requiredEquipmentType,
                enforceBalanceUsability: spec.Kind == InstrumentReadingKind.Weight,
                ct);
        }

        // Not connected in this laboratory section: keep legacy manual entry behavior with no equipment or reason required.
        if (!input.Value.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedValueRequired,
                "A numeric value is required.");
        }

        var value = string.IsNullOrWhiteSpace(input.Unit)
            ? input.Value.Value
            : InstrumentUnitConverter.ConvertExact(input.Value.Value, input.Unit, spec.TargetUnit);

        return (value, new ValueProvenance { Source = ValueSource.Manual });
    }

    /// <summary>
    /// Resolves a daily balance check weight measurement while bypassing the balance-usability gate
    /// so the daily check itself can be recorded on an unchecked balance.
    /// </summary>
    internal Task<(decimal Value, ValueProvenance Provenance)> ResolveForBalanceCheckAsync(
        CapturedValueInput input,
        int balanceEquipmentId,
        string targetUnit,
        int sectionId,
        string targetEntity,
        int targetId,
        string fieldKey,
        int userId,
        CancellationToken ct = default)
    {
        if (input is null)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedValueRequired,
                "A numeric value is required.");
        }

        var spec = new CapturedFieldSpec(InstrumentReadingKind.Weight, targetUnit, sectionId);

        if (input.ReadingId.HasValue)
        {
            return ResolveReadingAsync(
                input.ReadingId.Value,
                spec,
                EquipmentType.Balance,
                expectedEquipmentId: balanceEquipmentId,
                enforceBalanceUsability: false,
                targetEntity,
                targetId,
                fieldKey,
                userId,
                ct);
        }

        var effectiveInput = input.EquipmentId.HasValue
            ? input
            : input with { EquipmentId = balanceEquipmentId };

        if (effectiveInput.EquipmentId != balanceEquipmentId)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedEquipmentRequired,
                "Select the balance or meter used, or choose an instrument reading.");
        }

        return ResolveTypedAsync(
            effectiveInput,
            spec,
            EquipmentType.Balance,
            enforceBalanceUsability: false,
            ct);
    }

    private async Task<(decimal Value, ValueProvenance Provenance)> ResolveReadingAsync(
        int readingId,
        CapturedFieldSpec spec,
        EquipmentType requiredEquipmentType,
        int? expectedEquipmentId,
        bool enforceBalanceUsability,
        string targetEntity,
        int targetId,
        string fieldKey,
        int userId,
        CancellationToken ct)
    {
        var reading = await _db.InstrumentReadings
            .AsNoTracking()
            .Where(r => r.Id == readingId)
            .Select(r => new
            {
                r.Id,
                r.EquipmentId,
                r.Kind,
                r.Route,
                r.ParseStatus,
                r.Value,
                r.Unit,
                Equipment = r.Equipment == null ? null : new
                {
                    r.Equipment.Id,
                    r.Equipment.Code,
                    r.Equipment.SectionId,
                    r.Equipment.Type,
                    r.Equipment.CalibrationDueDate
                }
            })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentReadingNotFound,
                $"Instrument reading {readingId} was not found.",
                new Dictionary<string, string> { ["readingId"] = readingId.ToString(CultureInfo.InvariantCulture) });

        if (reading.Equipment is null || reading.Equipment.SectionId != spec.SectionId)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingWrongSection,
                $"Instrument reading {reading.Id} belongs to another laboratory section.",
                new Dictionary<string, string> { ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture) });
        }

        if (expectedEquipmentId.HasValue && reading.EquipmentId != expectedEquipmentId.Value)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingWrongEquipment,
                $"Instrument reading {reading.Id} does not belong to equipment {reading.Equipment.Code}.",
                new Dictionary<string, string>
                {
                    ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture),
                    ["equipmentCode"] = reading.Equipment.Code
                });
        }

        if (reading.Equipment.Type != requiredEquipmentType || reading.Kind != spec.Kind)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingWrongEquipmentType,
                $"Instrument reading {reading.Id} is not from a {requiredEquipmentType} instrument.",
                new Dictionary<string, string>
                {
                    ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture),
                    ["expectedType"] = requiredEquipmentType.ToString()
                });
        }

        if (reading.ParseStatus == InstrumentParseStatus.Unstable)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingUnstable,
                "Wait for a stable reading.");
        }

        if (reading.ParseStatus != InstrumentParseStatus.Ok || !reading.Value.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingNotUsable,
                $"Instrument reading {reading.Id} cannot be used (status: {reading.ParseStatus}).",
                new Dictionary<string, string>
                {
                    ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture),
                    ["status"] = reading.ParseStatus.ToString()
                });
        }

        var alreadyUsed = await _db.InstrumentReadingUses
            .AsNoTracking()
            .AnyAsync(u => u.ReadingId == reading.Id, ct);

        if (alreadyUsed)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingAlreadyUsed,
                $"Instrument reading {reading.Id} has already been used.",
                new Dictionary<string, string> { ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture) });
        }

        var nowUtc = _clock.UtcNow.UtcDateTime;
        if (!EquipmentCalibration.IsCurrent(reading.Equipment.CalibrationDueDate, nowUtc))
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentCalibrationExpired,
                $"Calibration for equipment {reading.Equipment.Code} is not current.",
                new Dictionary<string, string> { ["equipmentCode"] = reading.Equipment.Code });
        }

        var convertedValue = InstrumentUnitConverter.ConvertExact(reading.Value.Value, reading.Unit, spec.TargetUnit);

        if (enforceBalanceUsability)
        {
            await BalanceCheckService.EnsureBalanceUsableCoreAsync(
                _db,
                _clock,
                reading.Equipment.Id,
                reading.Value.Value,
                reading.Unit!,
                ct);
        }

        await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            _db.InstrumentReadingUses.Add(new InstrumentReadingUse
            {
                ReadingId = reading.Id,
                TargetEntity = targetEntity,
                TargetId = targetId,
                FieldKey = fieldKey,
                UsedByUserId = userId,
                UsedAtUtc = nowUtc
            });

            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (ex.InnerException is DbException { SqlState: "23505" })
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentReadingAlreadyUsed,
                    $"Instrument reading {reading.Id} has already been used.",
                    new Dictionary<string, string> { ["readingId"] = reading.Id.ToString(CultureInfo.InvariantCulture) });
            }
        }, ct);

        return (convertedValue, new ValueProvenance
        {
            Source = ValueSource.Instrument,
            ReadingId = reading.Id,
            EquipmentId = reading.Equipment.Id,
            Route = reading.Route
        });
    }

    private async Task<(decimal Value, ValueProvenance Provenance)> ResolveTypedAsync(
        CapturedValueInput input,
        CapturedFieldSpec spec,
        EquipmentType requiredEquipmentType,
        bool enforceBalanceUsability,
        CancellationToken ct)
    {
        if (!input.Value.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedValueRequired,
                "A numeric value is required.");
        }

        if (!input.EquipmentId.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentCapturedEquipmentRequired,
                "Select the balance or meter used, or choose an instrument reading.");
        }

        var trimmedReason = (input.ManualReason ?? string.Empty).Trim();
        if (trimmedReason.Length < MinManualReasonLength || trimmedReason.Length > MaxManualReasonLength)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentManualReasonLength,
                "Provide a reason between 10 and 1000 characters for a manually entered value.");
        }

        var equipment = await _db.Equipment
            .AsNoTracking()
            .Where(e => e.Id == input.EquipmentId.Value)
            .Select(e => new { e.Id, e.Code, e.SectionId, e.Type })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {input.EquipmentId.Value} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = input.EquipmentId.Value.ToString(CultureInfo.InvariantCulture) });

        if (equipment.SectionId != spec.SectionId)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentWrongSection,
                $"Equipment {equipment.Code} belongs to another laboratory section.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        if (equipment.Type != requiredEquipmentType)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentWrongType,
                $"Equipment {equipment.Code} is not of type {requiredEquipmentType}.",
                new Dictionary<string, string>
                {
                    ["equipmentCode"] = equipment.Code,
                    ["expectedType"] = requiredEquipmentType.ToString()
                });
        }

        var effectiveUnit = string.IsNullOrWhiteSpace(input.Unit) ? spec.TargetUnit : input.Unit.Trim();
        var convertedValue = InstrumentUnitConverter.ConvertExact(input.Value.Value, effectiveUnit, spec.TargetUnit);

        if (enforceBalanceUsability)
        {
            await BalanceCheckService.EnsureBalanceUsableCoreAsync(
                _db,
                _clock,
                equipment.Id,
                input.Value.Value,
                effectiveUnit,
                ct);
        }

        return (convertedValue, new ValueProvenance
        {
            Source = ValueSource.Manual,
            EquipmentId = equipment.Id,
            ManualReason = trimmedReason
        });
    }

    private static EquipmentType MapRequiredEquipmentType(InstrumentReadingKind kind) => kind switch
    {
        InstrumentReadingKind.Weight => EquipmentType.Balance,
        InstrumentReadingKind.Ph => EquipmentType.PhMeter,
        _ => throw new BusinessRuleException(
            MessageCodes.InstrumentCapturedKindUnsupported,
            $"Instrument reading kind '{kind}' is not supported for captured fields.",
            new Dictionary<string, string> { ["kind"] = kind.ToString() })
    };
}
