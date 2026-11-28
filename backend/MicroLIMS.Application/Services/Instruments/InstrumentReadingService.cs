using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Instruments.FrameParsers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Instruments;

/// <summary>
/// Captures raw instrument frames (browser or agent) into the append-only reading store and queries recent readings.
/// </summary>
public class InstrumentReadingService
{
    public const int MaxFrameBytes = 65_536; // 64 KB
    public const int DefaultRecentTake = 20;
    public const int MaxRecentTake = 20;

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IFrameParserRegistry _parsers;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;

    public InstrumentReadingService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        IFrameParserRegistry parsers,
        IAuditEventService audit,
        ILabClock? clock = null)
    {
        _db = db;
        _scope = scope;
        _parsers = parsers;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
    }

    public async Task<InstrumentReadingDto> SubmitFrameAsync(
        int equipmentId,
        byte[] frame,
        InstrumentRoute route,
        int? userId,
        int? agentId,
        CancellationToken ct = default)
    {
        if (!Enum.IsDefined(route))
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingRouteInvalid,
                "Select a valid instrument reading route.");
        }

        if (frame is null || frame.Length == 0)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingFrameEmpty,
                "Instrument frame payload is required.");
        }

        if (frame.Length > MaxFrameBytes)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentReadingFrameTooLarge,
                $"Instrument frame payload cannot exceed {MaxFrameBytes} bytes.",
                new Dictionary<string, string> { ["maxBytes"] = MaxFrameBytes.ToString(CultureInfo.InvariantCulture) });
        }

        string? agentCode = null;
        if (route == InstrumentRoute.Browser)
        {
            if (userId is not > 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentReadingUserRequired,
                    "Authenticated user is required for browser frame submission.");
            }

            await _scope.EnsureEquipmentAccessAsync(userId.Value, equipmentId, ct, SectionAccess.Write);
        }
        else
        {
            if (agentId is not > 0)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentReadingAgentRequired,
                    "Authenticated agent is required for agent frame submission.");
            }

            var agent = await _db.InstrumentAgents
                .AsNoTracking()
                .Where(a => a.Id == agentId.Value)
                .Select(a => new { a.Id, a.Code, a.IsActive, a.EquipmentId })
                .FirstOrDefaultAsync(ct)
                ?? throw new NotFoundException(
                    MessageCodes.InstrumentAgentNotFound,
                    $"Instrument agent {agentId.Value} not found.",
                    new Dictionary<string, string> { ["agentId"] = agentId.Value.ToString(CultureInfo.InvariantCulture) });

            if (!agent.IsActive)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentAgentRevoked,
                    $"Agent {agent.Code} is revoked.",
                    new Dictionary<string, string> { ["agentCode"] = agent.Code });
            }

            var isLinked = agent.EquipmentId == equipmentId
                || await _db.InstrumentAgentEquipments
                    .AsNoTracking()
                    .AnyAsync(l => l.InstrumentAgentId == agent.Id && l.EquipmentId == equipmentId, ct);

            if (!isLinked)
            {
                throw new BusinessRuleException(
                    MessageCodes.InstrumentReadingAgentEquipmentNotLinked,
                    $"Agent {agent.Code} is not linked to equipment {equipmentId}.",
                    new Dictionary<string, string>
                    {
                        ["agentCode"] = agent.Code,
                        ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture)
                    });
            }

            agentCode = agent.Code;
        }

        var equipment = await _db.Equipment
            .AsNoTracking()
            .Where(e => e.Id == equipmentId)
            .Select(e => new
            {
                e.Id,
                e.Code,
                e.Name,
                e.Type,
                e.InstrumentFormatId
            })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentEquipmentNotFound,
                $"Equipment {equipmentId} was not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (!equipment.InstrumentFormatId.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentNoFormatConfigured,
                $"Equipment {equipment.Code} has no instrument format configured.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        var format = await _db.InstrumentFormats
            .AsNoTracking()
            .Where(f => f.Id == equipment.InstrumentFormatId.Value)
            .Select(f => new
            {
                f.Id,
                f.Name,
                f.Kind,
                f.IsActive,
                LatestVersion = f.Versions
                    .OrderByDescending(v => v.VersionNo)
                    .Select(v => new { v.Id, v.ParserKey, v.ConfigJson })
                    .FirstOrDefault()
            })
            .FirstOrDefaultAsync(ct);

        if (format is null || !format.IsActive)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatInactive,
                $"Instrument format for equipment {equipment.Code} is not active.",
                new Dictionary<string, string> { ["equipmentCode"] = equipment.Code });
        }

        if (format.Kind != InstrumentFormatKind.Frame)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatNotFrame,
                $"Instrument format '{format.Name}' is not a frame format.",
                new Dictionary<string, string> { ["formatName"] = format.Name });
        }

        if (format.LatestVersion is null)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentFormatHasNoVersion,
                $"Instrument format '{format.Name}' has no configured version.",
                new Dictionary<string, string> { ["formatName"] = format.Name });
        }

        var parser = _parsers.Get(format.LatestVersion.ParserKey)
            ?? throw new BusinessRuleException(
                MessageCodes.InstrumentFormatParserKeyInvalid,
                $"Parser key '{format.LatestVersion.ParserKey}' is not supported.",
                new Dictionary<string, string> { ["parserKey"] = format.LatestVersion.ParserKey });

        FrameParseResult parsed;
        using (var configDoc = JsonDocument.Parse(string.IsNullOrWhiteSpace(format.LatestVersion.ConfigJson) ? "{}" : format.LatestVersion.ConfigJson))
        {
            parsed = parser.Parse(frame, configDoc.RootElement);
        }

        var kind = equipment.Type switch
        {
            EquipmentType.Balance => InstrumentReadingKind.Weight,
            EquipmentType.PhMeter => InstrumentReadingKind.Ph,
            _ => string.Equals(parsed.Unit, "pH", StringComparison.OrdinalIgnoreCase)
                ? InstrumentReadingKind.Ph
                : InstrumentReadingKind.Other
        };

        var rawCopy = frame.ToArray();
        var sha256 = Convert.ToHexString(SHA256.HashData(rawCopy)).ToLowerInvariant();
        var valueText = Truncate(parsed.ValueText, 100);
        var unit = Truncate(parsed.Unit, 20);
        var instrumentTimeText = Truncate(parsed.InstrumentTimeText, 100);

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            var now = _clock.UtcNow.UtcDateTime;
            if (route == InstrumentRoute.Browser)
            {
                _db.CurrentUserId = userId;
            }
            else
            {
                _db.CurrentUserId = null;
                _db.CurrentAgentCode = agentCode;
            }

            var reading = new InstrumentReading
            {
                EquipmentId = equipment.Id,
                Kind = kind,
                Route = route,
                AgentId = route == InstrumentRoute.Agent ? agentId : null,
                SubmittedByUserId = route == InstrumentRoute.Browser ? userId : null,
                RawFrame = rawCopy,
                RawSha256 = sha256,
                FormatVersionId = format.LatestVersion.Id,
                ParseStatus = parsed.Status,
                ValueText = valueText,
                Value = parsed.Value,
                Unit = unit,
                InstrumentTimeText = instrumentTimeText,
                ReceivedAtUtc = now
            };

            _db.InstrumentReadings.Add(reading);
            await _db.SaveChangesAsync(ct);

            var changes = new List<AuditFieldChange>
            {
                new("EquipmentId", null, equipment.Id.ToString(CultureInfo.InvariantCulture)),
                new("Route", null, route.ToString()),
                new("FormatVersionId", null, format.LatestVersion.Id.ToString(CultureInfo.InvariantCulture)),
                new("RawSha256", null, sha256),
                new("ParseStatus", null, parsed.Status.ToString()),
                new("ValueText", null, valueText),
                new("Unit", null, unit)
            };

            var sourceContext = $"{equipment.Code} ({route}, {parsed.Status})";
            if (route == InstrumentRoute.Browser)
            {
                await _audit.RecordUserEventAsync(
                    "INSTRUMENT_READING_SUBMITTED",
                    AuditActionCategory.ImportExport,
                    nameof(InstrumentReading),
                    entityId: reading.Id.ToString(CultureInfo.InvariantCulture),
                    sourceContext: sourceContext,
                    changes: changes,
                    cancellationToken: ct);
            }
            else
            {
                await _audit.RecordSystemEventAsync(
                    $"InstrumentAgent:{agentCode}",
                    "INSTRUMENT_READING_SUBMITTED",
                    AuditActionCategory.ImportExport,
                    nameof(InstrumentReading),
                    entityId: reading.Id.ToString(CultureInfo.InvariantCulture),
                    sourceContext: sourceContext,
                    changes: changes,
                    cancellationToken: ct);
            }

            return new InstrumentReadingDto(
                reading.Id,
                reading.EquipmentId,
                equipment.Code,
                equipment.Name,
                reading.Kind,
                reading.Route,
                reading.AgentId,
                reading.SubmittedByUserId,
                reading.RawSha256,
                reading.FormatVersionId,
                reading.ParseStatus,
                reading.ValueText,
                reading.Value,
                reading.Unit,
                reading.InstrumentTimeText,
                reading.ReceivedAtUtc,
                IsUsed: false,
                ErrorDetail: parsed.ErrorDetail);
        }, ct);
    }

    public async Task<IReadOnlyList<InstrumentReadingDto>> ListRecentAsync(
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

        var effectiveTake = take <= 0 ? DefaultRecentTake : Math.Clamp(take, 1, MaxRecentTake);

        return await _db.InstrumentReadings
            .AsNoTracking()
            .Where(r => r.EquipmentId == equipmentId)
            .OrderByDescending(r => r.ReceivedAtUtc)
            .ThenByDescending(r => r.Id)
            .Take(effectiveTake)
            .Select(r => new InstrumentReadingDto(
                r.Id,
                r.EquipmentId,
                r.Equipment!.Code,
                r.Equipment.Name,
                r.Kind,
                r.Route,
                r.AgentId,
                r.SubmittedByUserId,
                r.RawSha256,
                r.FormatVersionId,
                r.ParseStatus,
                r.ValueText,
                r.Value,
                r.Unit,
                r.InstrumentTimeText,
                r.ReceivedAtUtc,
                r.Use != null,
                null))
            .ToListAsync(ct);
    }

    private static string? Truncate(string? value, int maxLength) =>
        value is not null && value.Length > maxLength ? value[..maxLength] : value;
}
