using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services;

// Lifecycle of the on-site agents that push instrument data: register,
// rotate key, revoke, bind additional instruments. The plain key exists only
// in the return value of register/rotate; the database holds its SHA-256 hex.
public class InstrumentAgentService
{
    private const int MaxCodeLength = 50; // InstrumentAgents.Code column width
    private const int KeyPrefixLength = 8; // first chars of the random part (the "lims_agent_" label is identical for every agent)

    public static readonly IReadOnlySet<EquipmentType> AllowedEquipmentTypes = new HashSet<EquipmentType>
    {
        EquipmentType.Hplc,
        EquipmentType.Balance,
        EquipmentType.PhMeter,
        EquipmentType.IcpOes,
        EquipmentType.Gc
    };

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;

    public InstrumentAgentService(IMicroLimsDbContext db, IUserSectionScopeService scope, IAuditEventService audit, ILabClock? clock = null)
    {
        _db = db;
        _scope = scope;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
    }

    // Lowercase SHA-256 hex; also what the ingest authenticator hashes an incoming key with.
    public static string HashKey(string plainKey) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(plainKey))).ToLowerInvariant();

    public Task<(InstrumentAgentDto Agent, string PlainKey)> RegisterAsync(
        int equipmentId, string name, string timeZoneId, int adminUserId, CancellationToken ct) =>
        RegisterAsync(equipmentId, name, timeZoneId, adminUserId, additionalEquipmentIds: null, ct);

    public Task<(InstrumentAgentDto Agent, string PlainKey)> RegisterAsync(
        int equipmentId,
        string name,
        string timeZoneId,
        int adminUserId,
        IReadOnlyCollection<int>? additionalEquipmentIds,
        CancellationToken ct) =>
        UnitOfWork.RunAsync(_db, () => RegisterCoreAsync(equipmentId, name, timeZoneId, adminUserId, additionalEquipmentIds, ct), ct);

    private async Task<(InstrumentAgentDto Agent, string PlainKey)> RegisterCoreAsync(
        int equipmentId,
        string name,
        string timeZoneId,
        int adminUserId,
        IReadOnlyCollection<int>? additionalEquipmentIds,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(name))
            throw new BusinessRuleException(MessageCodes.InstrumentAgentNameRequired, "Agent name is required.");
        RequireKnownTimeZone(timeZoneId);

        var allEquipmentIds = new List<int> { equipmentId };
        if (additionalEquipmentIds is not null)
        {
            foreach (var extraId in additionalEquipmentIds)
            {
                if (allEquipmentIds.Contains(extraId))
                    throw new BusinessRuleException(
                        MessageCodes.InstrumentAgentEquipmentDuplicateInRequest,
                        $"Equipment {extraId} is listed more than once.",
                        new Dictionary<string, string> { ["equipmentId"] = extraId.ToString(CultureInfo.InvariantCulture) });
                allEquipmentIds.Add(extraId);
            }
        }

        Equipment? primaryEquipment = null;
        foreach (var eqId in allEquipmentIds)
        {
            var equipment = await ValidateEquipmentForAgentAsync(eqId, adminUserId, excludeAgentId: null, ct);
            primaryEquipment ??= equipment;
        }

        // A revoked agent keeps its code (deactivate, never delete), so a replacement gets the next suffix.
        var priorCount = await _db.InstrumentAgents.AsNoTracking()
            .CountAsync(a => a.EquipmentId == equipmentId, ct);
        var code = priorCount == 0 ? $"AGT-{primaryEquipment!.Code}" : $"AGT-{primaryEquipment!.Code}-{priorCount + 1}";
        if (code.Length > MaxCodeLength)
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentCodeTooLongForAgent,
                $"Equipment code {primaryEquipment.Code} is too long for an agent code ({code.Length} characters, the limit is {MaxCodeLength}). Shorten the equipment code first.",
                new Dictionary<string, string>
                {
                    ["equipmentCode"] = primaryEquipment.Code,
                    ["length"] = code.Length.ToString(CultureInfo.InvariantCulture),
                    ["maxLength"] = MaxCodeLength.ToString(CultureInfo.InvariantCulture),
                });
        var (plainKey, keyPrefix) = NewKey(code);
        var now = _clock.UtcNow.UtcDateTime;

        var agent = new InstrumentAgent
        {
            Code = code,
            Name = name.Trim(),
            EquipmentId = primaryEquipment.Id,
            SectionId = primaryEquipment.SectionId,
            TimeZoneId = timeZoneId,
            KeyHash = HashKey(plainKey),
            KeyPrefix = keyPrefix,
            IsActive = true,
            CreatedAt = now,
            CreatedByUserId = adminUserId
        };
        _db.InstrumentAgents.Add(agent);
        await _db.SaveChangesAsync(ct);

        foreach (var eqId in allEquipmentIds)
        {
            _db.InstrumentAgentEquipments.Add(new InstrumentAgentEquipment
            {
                InstrumentAgentId = agent.Id,
                EquipmentId = eqId,
                AddedAtUtc = now,
                AddedByUserId = adminUserId
            });
        }
        await _db.SaveChangesAsync(ct);

        await AuditAsync("INSTRUMENT_AGENT_REGISTERED", agent, adminUserId, null, ct);
        return (ToDto(agent, allEquipmentIds), plainKey);
    }

    public Task<InstrumentAgentDto> AddEquipmentAsync(int agentId, int equipmentId, int adminUserId, CancellationToken ct) =>
        UnitOfWork.RunAsync(_db, () => AddEquipmentCoreAsync(agentId, equipmentId, adminUserId, ct), ct);

    private async Task<InstrumentAgentDto> AddEquipmentCoreAsync(int agentId, int equipmentId, int adminUserId, CancellationToken ct)
    {
        var agent = await LoadActiveAsync(agentId, adminUserId, ct);

        var alreadyLinkedToSelf = agent.EquipmentId == equipmentId
            || await _db.InstrumentAgentEquipments.AsNoTracking()
                .AnyAsync(l => l.InstrumentAgentId == agentId && l.EquipmentId == equipmentId, ct);
        if (alreadyLinkedToSelf)
        {
            var existingEq = await _db.Equipment.AsNoTracking()
                .Where(e => e.Id == equipmentId)
                .Select(e => new { e.Code })
                .FirstOrDefaultAsync(ct);
            var eqCode = existingEq?.Code ?? equipmentId.ToString(CultureInfo.InvariantCulture);
            throw new BusinessRuleException(
                MessageCodes.InstrumentAgentEquipmentAlreadyBoundToAgent,
                $"Equipment {eqCode} is already linked to agent {agent.Code}.",
                new Dictionary<string, string>
                {
                    ["equipmentCode"] = eqCode,
                    ["agentCode"] = agent.Code
                });
        }

        var equipment = await ValidateEquipmentForAgentAsync(equipmentId, adminUserId, excludeAgentId: agentId, ct);

        _db.InstrumentAgentEquipments.Add(new InstrumentAgentEquipment
        {
            InstrumentAgentId = agentId,
            EquipmentId = equipmentId,
            AddedAtUtc = _clock.UtcNow.UtcDateTime,
            AddedByUserId = adminUserId
        });
        await _db.SaveChangesAsync(ct);

        await AuditAsync("INSTRUMENT_AGENT_EQUIPMENT_ADDED", agent, adminUserId, $"Linked equipment {equipment.Code}", ct);

        var linkedIds = await GetLinkedEquipmentIdsAsync(agent, ct);
        return ToDto(agent, linkedIds);
    }

    public Task<(InstrumentAgentDto Agent, string PlainKey)> RotateKeyAsync(int agentId, int adminUserId, CancellationToken ct) =>
        UnitOfWork.RunAsync(_db, () => RotateKeyCoreAsync(agentId, adminUserId, ct), ct);

    private async Task<(InstrumentAgentDto Agent, string PlainKey)> RotateKeyCoreAsync(int agentId, int adminUserId, CancellationToken ct)
    {
        var agent = await LoadActiveAsync(agentId, adminUserId, ct);
        var (plainKey, keyPrefix) = NewKey(agent.Code);
        agent.KeyHash = HashKey(plainKey);
        agent.KeyPrefix = keyPrefix;
        await _db.SaveChangesAsync(ct);

        await AuditAsync("INSTRUMENT_AGENT_KEY_ROTATED", agent, adminUserId, null, ct);
        var linkedIds = await GetLinkedEquipmentIdsAsync(agent, ct);
        return (ToDto(agent, linkedIds), plainKey);
    }

    public Task RevokeAsync(int agentId, string reason, int adminUserId, CancellationToken ct) =>
        UnitOfWork.RunAsync(_db, () => RevokeCoreAsync(agentId, reason, adminUserId, ct), ct);

    private async Task RevokeCoreAsync(int agentId, string reason, int adminUserId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(MessageCodes.InstrumentAgentRevokeReasonRequired, "A reason is required to revoke an agent.");
        var agent = await LoadActiveAsync(agentId, adminUserId, ct);
        agent.IsActive = false;
        agent.RevokedAt = _clock.UtcNow.UtcDateTime;
        agent.RevokedByUserId = adminUserId;
        agent.RevokeReason = reason.Trim();
        await _db.SaveChangesAsync(ct);

        await AuditAsync("INSTRUMENT_AGENT_REVOKED", agent, adminUserId, agent.RevokeReason, ct);
    }

    private async Task<Equipment> ValidateEquipmentForAgentAsync(
        int equipmentId, int adminUserId, int? excludeAgentId, CancellationToken ct)
    {
        var equipment = await _db.Equipment.AsNoTracking().FirstOrDefaultAsync(e => e.Id == equipmentId, ct)
            ?? throw new NotFoundException(
                MessageCodes.EquipmentPlanEquipmentNotFound,
                $"Equipment {equipmentId} not found.",
                new Dictionary<string, string> { ["equipmentId"] = equipmentId.ToString(CultureInfo.InvariantCulture) });

        if (!AllowedEquipmentTypes.Contains(equipment.Type))
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentTypeNotSupported,
                $"Equipment {equipment.Code} ({equipment.Type}) cannot be bound to an instrument agent.",
                new Dictionary<string, string>
                {
                    ["equipmentCode"] = equipment.Code,
                    ["equipmentType"] = equipment.Type.ToString()
                });

        await _scope.EnsureEquipmentAccessAsync(adminUserId, equipmentId, ct);

        var activeCode = await _db.InstrumentAgents.AsNoTracking()
            .Where(a => a.IsActive
                        && (excludeAgentId == null || a.Id != excludeAgentId.Value)
                        && (a.EquipmentId == equipmentId || a.EquipmentLinks.Any(l => l.EquipmentId == equipmentId)))
            .Select(a => a.Code)
            .FirstOrDefaultAsync(ct);

        if (activeCode is not null)
            throw new BusinessRuleException(
                MessageCodes.InstrumentEquipmentAlreadyHasActiveAgent,
                $"Equipment {equipment.Code} already has an active agent ({activeCode}). Rotate its key or revoke it first.",
                new Dictionary<string, string>
                {
                    ["agentCode"] = activeCode,
                    ["equipmentCode"] = equipment.Code,
                });

        return equipment;
    }

    private async Task<IReadOnlyList<int>> GetLinkedEquipmentIdsAsync(InstrumentAgent agent, CancellationToken ct)
    {
        var linkIds = await _db.InstrumentAgentEquipments.AsNoTracking()
            .Where(l => l.InstrumentAgentId == agent.Id)
            .OrderBy(l => l.Id)
            .Select(l => l.EquipmentId)
            .ToListAsync(ct);

        if (!linkIds.Contains(agent.EquipmentId))
            linkIds.Insert(0, agent.EquipmentId);

        return linkIds;
    }

    private async Task<InstrumentAgent> LoadActiveAsync(int agentId, int adminUserId, CancellationToken ct)
    {
        var agent = await _db.InstrumentAgents.FirstOrDefaultAsync(a => a.Id == agentId, ct)
            ?? throw new NotFoundException(
                MessageCodes.InstrumentAgentNotFound,
                $"Instrument agent {agentId} not found.",
                new Dictionary<string, string> { ["agentId"] = agentId.ToString(CultureInfo.InvariantCulture) });
        await _scope.EnsureEquipmentAccessAsync(adminUserId, agent.EquipmentId, ct);
        if (!agent.IsActive)
            throw new BusinessRuleException(
                MessageCodes.InstrumentAgentRevoked,
                $"Agent {agent.Code} is revoked.",
                new Dictionary<string, string> { ["agentCode"] = agent.Code });
        return agent;
    }

    private async Task AuditAsync(string actionCode, InstrumentAgent agent, int adminUserId, string? reason, CancellationToken ct)
    {
        _db.CurrentUserId = adminUserId; // the audit row takes its actor from here; AuditMiddleware only sets it in HTTP requests
        await _audit.RecordUserEventAsync(actionCode, AuditActionCategory.Security, nameof(InstrumentAgent),
            reason: reason, entityId: agent.Id.ToString(), sourceContext: $"{agent.Code} / equipment {agent.EquipmentId}",
            cancellationToken: ct);
    }

    private static void RequireKnownTimeZone(string timeZoneId)
    {
        try { TimeZoneInfo.FindSystemTimeZoneById(timeZoneId ?? string.Empty); }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException or ArgumentException)
        {
            throw new BusinessRuleException(
                MessageCodes.InstrumentUnknownTimeZone,
                $"Unknown time zone '{timeZoneId}'. Use an IANA id such as Africa/Cairo.",
                new Dictionary<string, string> { ["timeZoneId"] = timeZoneId });
        }
    }

    // lims_agent_{Code}_{32 random bytes, base64url}; the prefix is the first
    // characters of the random part, which is what tells agents apart.
    private static (string Key, string Prefix) NewKey(string code)
    {
        var random = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return ($"lims_agent_{code}_{random}", random[..KeyPrefixLength]);
    }

    private static InstrumentAgentDto ToDto(InstrumentAgent a, IReadOnlyList<int>? equipmentIds = null) => new(
        a.Id, a.Code, a.Name, a.EquipmentId, a.SectionId, a.TimeZoneId, a.KeyPrefix,
        a.IsActive, a.CreatedAt, a.RevokedAt, a.RevokeReason, a.LastSeenAt,
        equipmentIds ?? [a.EquipmentId]);
}
