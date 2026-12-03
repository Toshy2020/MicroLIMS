using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments;

public enum InstrumentAgentHealth
{
    Online = 1,
    Late = 2,
    Offline = 3,
    NeverSeen = 4,
    Revoked = 5
}

public sealed record AgentHeartbeatResponse(
    string AgentCode,
    DateTime ServerUtc,
    string Health);

/// <summary>
/// Computes instrument agent health from heartbeats, records agent heartbeats,
/// and notifies administrators and section heads when an agent goes Late or Offline.
/// </summary>
public sealed class InstrumentHealthService
{
    public const int DefaultLateThresholdMinutes = 5;
    public const int OfflineMultiplier = 3;

    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;
    private readonly ISystemSettingsReader? _settings;
    private readonly IConfiguration? _configuration;
    private readonly INotificationPublisher? _notifications;
    private readonly NotificationRecipients? _recipients;

    public InstrumentHealthService(
        IMicroLimsDbContext db,
        ILabClock? clock = null,
        ISystemSettingsReader? settings = null,
        IConfiguration? configuration = null,
        INotificationPublisher? notifications = null,
        NotificationRecipients? recipients = null)
    {
        _db = db;
        _clock = clock ?? LabClock.Default;
        _settings = settings;
        _configuration = configuration;
        _notifications = notifications;
        _recipients = recipients;
    }

    public static InstrumentAgentHealth ComputeHealth(
        bool isActive,
        DateTime? lastSeenAtUtc,
        DateTime nowUtc,
        int lateThresholdMinutes = DefaultLateThresholdMinutes)
    {
        if (!isActive)
            return InstrumentAgentHealth.Revoked;

        if (lastSeenAtUtc is null)
            return InstrumentAgentHealth.NeverSeen;

        var effectiveLateMinutes = Math.Max(1, lateThresholdMinutes);
        var lateWindow = TimeSpan.FromMinutes(effectiveLateMinutes);
        var offlineWindow = TimeSpan.FromMinutes((double)effectiveLateMinutes * OfflineMultiplier);
        var elapsed = nowUtc - lastSeenAtUtc.Value;

        if (elapsed <= lateWindow)
            return InstrumentAgentHealth.Online;

        if (elapsed <= offlineWindow)
            return InstrumentAgentHealth.Late;

        return InstrumentAgentHealth.Offline;
    }

    public static string ToDisplayStatus(InstrumentAgentHealth health) => health switch
    {
        InstrumentAgentHealth.Online => "Online",
        InstrumentAgentHealth.Late => "Late",
        InstrumentAgentHealth.Offline => "Offline",
        InstrumentAgentHealth.NeverSeen => "Never seen",
        InstrumentAgentHealth.Revoked => "Revoked",
        _ => health.ToString()
    };

    public async Task<int> GetLateThresholdMinutesAsync(CancellationToken ct = default)
    {
        if (_settings is not null)
        {
            var value = await _settings.GetIntOrDefaultAsync(SystemSettingKeys.InstrumentsAgentLateThresholdMinutes, ct);
            if (value > 0)
                return value;
        }

        var raw = _configuration?["Instruments:AgentLateThresholdMinutes"];
        if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var configured) && configured > 0)
            return configured;

        return DefaultLateThresholdMinutes;
    }

    public async Task<AgentHeartbeatResponse> RecordHeartbeatAsync(int agentId, CancellationToken ct = default)
    {
        var agent = await _db.InstrumentAgents.AsNoTracking()
            .Where(a => a.Id == agentId)
            .Select(a => new { a.Id, a.Code, a.IsActive })
            .FirstOrDefaultAsync(ct)
            ?? throw new UnauthorizedAccessException("Agent not found.");

        if (!agent.IsActive)
            throw new UnauthorizedAccessException($"Agent {agent.Code} is revoked.");

        var now = _clock.UtcNow.UtcDateTime;
        await UpdateLastSeenNowAsync(agentId, agent.Code, now, ct);

        var lateMinutes = await GetLateThresholdMinutesAsync(ct);
        var health = ComputeHealth(agent.IsActive, now, now, lateMinutes);
        return new AgentHeartbeatResponse(agent.Code, now, health.ToString());
    }

    public async Task<int> CheckAndNotifyAsync(CancellationToken ct = default)
    {
        if (_notifications is null)
            return 0;

        var now = _clock.UtcNow.UtcDateTime;
        var lateMinutes = await GetLateThresholdMinutesAsync(ct);

        var agents = await _db.InstrumentAgents.AsNoTracking()
            .Where(a => a.IsActive)
            .Select(a => new
            {
                a.Id,
                a.Code,
                a.Name,
                a.EquipmentId,
                a.SectionId,
                a.IsActive,
                a.LastSeenAt
            })
            .ToListAsync(ct);

        if (agents.Count == 0)
            return 0;

        var links = await (
            from l in _db.InstrumentAgentEquipments.AsNoTracking()
            join e in _db.Equipment.AsNoTracking() on l.EquipmentId equals e.Id
            select new { l.InstrumentAgentId, e.SectionId }
        ).ToListAsync(ct);

        var sectionsByAgent = links
            .GroupBy(x => x.InstrumentAgentId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.SectionId).Distinct().ToList());

        var adminIds = await _db.Users.AsNoTracking()
            .Where(u => u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.SystemAdministrator)
            .Select(u => u.Id)
            .Distinct()
            .ToListAsync(ct);

        var headCache = new Dictionary<int, IReadOnlyCollection<int>>();
        var notifiedCount = 0;
        var publishedAny = false;

        foreach (var agent in agents)
        {
            var health = ComputeHealth(agent.IsActive, agent.LastSeenAt, now, lateMinutes);
            if (health is not (InstrumentAgentHealth.Late or InstrumentAgentHealth.Offline))
                continue;

            var sectionIds = new HashSet<int> { agent.SectionId };
            if (sectionsByAgent.TryGetValue(agent.Id, out var linkedSections))
            {
                foreach (var sid in linkedSections)
                    sectionIds.Add(sid);
            }

            var recipientIds = new HashSet<int>(adminIds);
            foreach (var sid in sectionIds)
            {
                if (!headCache.TryGetValue(sid, out var heads))
                {
                    heads = _recipients is not null
                        ? await _recipients.RoleInSectionAsync(RoleType.SectionHead, sid, ct)
                        : await ResolveSectionHeadIdsAsync(sid, ct);
                    headCache[sid] = heads;
                }

                foreach (var headId in heads)
                    recipientIds.Add(headId);
            }

            if (recipientIds.Count == 0)
                continue;

            var dedupeKey = $"instrument-agent:{agent.Id}:health:{health}:{agent.LastSeenAt?.Ticks ?? 0}";
            var statusLabel = ToDisplayStatus(health);
            var message = agent.LastSeenAt is { } seen
                ? $"Instrument agent {agent.Code} ({agent.Name}) is {statusLabel}. Last heartbeat at {seen:u}."
                : $"Instrument agent {agent.Code} ({agent.Name}) is {statusLabel}.";

            var request = health == InstrumentAgentHealth.Offline
                ? new NotificationRequest(
                    Type: "InstrumentAgentOffline",
                    UserIds: recipientIds,
                    Message: message,
                    TargetType: "instrument-agent",
                    TargetId: agent.Id,
                    SectionId: agent.SectionId,
                    DedupeKey: dedupeKey)
                : new NotificationRequest(
                    Type: "InstrumentAgentLate",
                    UserIds: recipientIds,
                    Message: message,
                    TargetType: "instrument-agent",
                    TargetId: agent.Id,
                    SectionId: agent.SectionId,
                    DedupeKey: dedupeKey);

            await _notifications.PublishAsync(request, ct);
            publishedAny = true;
            notifiedCount++;
        }

        if (publishedAny)
            await _db.SaveChangesAsync(ct);

        return notifiedCount;
    }

    private async Task UpdateLastSeenNowAsync(int agentId, string agentCode, DateTime now, CancellationToken ct)
    {
        try
        {
            await _db.InstrumentAgents
                .Where(a => a.Id == agentId)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.LastSeenAt, now), ct);
        }
        catch (InvalidOperationException)
        {
            // EF InMemory provider does not support ExecuteUpdateAsync; update tracked entity in tests.
            var tracked = await _db.InstrumentAgents.FirstOrDefaultAsync(a => a.Id == agentId, ct);
            if (tracked is not null)
            {
                _db.CurrentAgentCode = agentCode;
                tracked.LastSeenAt = now;
                await _db.SaveChangesAsync(ct);
            }
        }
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
