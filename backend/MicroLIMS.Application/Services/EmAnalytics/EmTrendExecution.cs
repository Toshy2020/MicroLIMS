using System.Buffers.Binary;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public sealed class EmTrendFinalDecisionHook(IMicroLimsDbContext db, ILabClock clock) : IFinalDecisionHook
{
    public Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct)
    {
        if (sample.Category == SampleCategory.EnvironmentalMonitoring)
            db.EmTrendEvaluationRequests.Add(new EmTrendEvaluationRequest
            {
                SampleId = sample.Id, RequestedAtUtc = clock.UtcNow.UtcDateTime
            });
        return Task.CompletedTask;
    }
}

public sealed class EmTrendNotifier(IServiceScopeFactory scopes)
{
    public void Enqueue(IMicroLimsDbContext db, int sectionId, int targetId, int? sampleId, int? reviewId,
        DateTime createdAtUtc)
    {
        var delivery = new EmTrendNotificationDelivery
        {
            SectionId = sectionId, TargetId = targetId, SampleId = sampleId, ReviewId = reviewId,
            EventType = sampleId.HasValue ? "EmTrendEvaluationFailed" : "EmAdverseTrend",
            DedupKey = $"em-trend:{(sampleId.HasValue ? "request" : "firing")}:{targetId}:{sectionId}",
            CreatedAtUtc = createdAtUtc
        };
        db.EmTrendNotificationDeliveries.Add(delivery);
        db.AfterCommit(() => DeliverAsync(delivery.Id));
    }

    public async Task DeliverAsync(int id, CancellationToken ct = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>();
        db.CurrentSystemProcessName = EmTrendFiringService.ProcessName;
        var clock = scope.ServiceProvider.GetRequiredService<TimeProvider>();
        int? attempts = null;
        try
        {
            await UnitOfWork.RunAsync(db, async () =>
            {
                var delivery = await FindPendingAsync(db, id, ct);
                if (delivery is null) return;
                attempts = delivery.Attempts;
                var failure = delivery.SampleId.HasValue;
                var recipients = scope.ServiceProvider.GetRequiredService<NotificationRecipients>();
                var heads = await recipients.RoleInSectionAsync(RoleType.SectionHead, delivery.SectionId, ct);
                var users = failure ? heads : heads.Union(await recipients.RoleInSectionAsync(RoleType.Qa, delivery.SectionId, ct)).ToArray();
                var publisher = scope.ServiceProvider.GetRequiredService<INotificationPublisher>();
                await publisher.PublishAsync(new(delivery.EventType, users,
                    failure ? "Environmental monitoring trend evaluation failed after five attempts." : "An environmental monitoring trend rule fired.",
                    failure ? "sample" : "oos-investigation", delivery.SampleId ?? delivery.ReviewId,
                    delivery.SectionId, delivery.DedupKey, delivery.SampleId), ct);
                delivery.DeliveredAtUtc = clock.GetUtcNow().UtcDateTime;
                delivery.LastError = null;
                await db.SaveChangesAsync(ct);
            }, ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested && attempts != null)
        {
            await UnitOfWork.RunAsync(db, async () =>
            {
                var delivery = await FindPendingAsync(db, id, ct);
                if (delivery is null || delivery.Attempts != attempts) return;
                delivery.Attempts++;
                delivery.LastError = ex.GetType().Name;
                await db.SaveChangesAsync(ct);
            }, ct);
        }
    }

    private static async Task<EmTrendNotificationDelivery?> FindPendingAsync(IMicroLimsDbContext db, int id, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""SELECT "Id" FROM "EmTrendNotificationDeliveries" WHERE "Id" = {id} FOR UPDATE""", ct);
        return await db.EmTrendNotificationDeliveries.SingleOrDefaultAsync(
            d => d.Id == id && d.DeliveredAtUtc == null && d.Attempts < 5, ct);
    }
}

public sealed class EmTrendFiringService(IMicroLimsDbContext db, OosInvestigationService oos, EmTrendNotifier notifier, ILabClock clock)
{
    public const string ProcessName = "EmTrendWorker";

    public Task<bool> FireAsync(int ruleVersionId, int roomId, string? testType, TrendHit hit, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var ids = hit.ResultIds.Distinct().Order().ToArray();
            var bytes = new byte[ids.Length * sizeof(int)];
            for (var i = 0; i < ids.Length; i++)
                BinaryPrimitives.WriteInt32BigEndian(bytes.AsSpan(i * sizeof(int)), ids[i]);
            var pattern = Convert.ToHexString(SHA256.HashData(bytes));
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.EmTrendExecution})", ct);
            var rule = await db.EmTrendRuleVersions.AsNoTracking()
                .Where(v => v.Id == ruleVersionId && v.Rule.IsActive)
                .Select(v => new { v.Rule.SectionId, v.Rule.RoomId, v.Rule.GradeId, v.Rule.TestType }).SingleOrDefaultAsync(ct);
            if (rule is null || await db.EmTrendFirings.AsNoTracking().AnyAsync(f => f.RuleVersionId == ruleVersionId &&
                f.RoomId == roomId && f.PatternKey == pattern, ct)) return false;

            if (ids.Length == 0 || (rule.RoomId.HasValue && rule.RoomId != roomId) ||
                (rule.TestType != null && rule.TestType != testType) ||
                await EmReadingQueries.Recorded(db).CountAsync(l => ids.Contains(l.Id) &&
                    l.TestOrder!.SectionId == rule.SectionId && l.RoomTestConfiguration!.RoomId == roomId &&
                    l.RoomTestConfiguration.Room!.GradeId == rule.GradeId && (testType == null || l.RoomTestConfiguration.TestType == testType), ct) != ids.Length)
                throw new BusinessRuleException(MessageCodes.EmExcursionReadingInvalid,
                    "Every excursion reading must belong to the requested room and laboratory.");

            var review = await oos.OpenExcursionForReadingsAsync(roomId, ids, $"trend:{ruleVersionId}:{roomId}", null, ct);
            var now = clock.UtcNow.UtcDateTime;
            var previousUser = db.CurrentUserId;
            var previousProcess = db.CurrentSystemProcessName;
            var previousAgent = db.CurrentAgentCode;
            var previousReason = db.CurrentReason;
            try
            {
                db.CurrentUserId = null;
                db.CurrentSystemProcessName = ProcessName;
                db.CurrentAgentCode = null;
                db.CurrentReason = hit.Description;
                var firing = new EmTrendFiring
                {
                    RuleVersionId = ruleVersionId, RoomId = roomId, TestType = testType,
                    PatternKey = pattern, FiredAtUtc = now, ExcursionReviewId = review.Id
                };
                db.EmTrendFirings.Add(firing);
                db.SampleLocationTrendFlags.AddRange(ids.Select(id => new SampleLocationTrendFlag
                {
                    SampleLocationId = id, Firing = firing, FlaggedAtUtc = now
                }));
                await db.SaveChangesAsync(ct);
                notifier.Enqueue(db, rule.SectionId, firing.Id, null, review.Id, now);
                await db.SaveChangesAsync(ct);
                return true;
            }
            finally
            {
                db.CurrentUserId = previousUser;
                db.CurrentSystemProcessName = previousProcess;
                db.CurrentAgentCode = previousAgent;
                db.CurrentReason = previousReason;
            }
        }, ct);
}

public sealed class EmTrendEvaluationService(IMicroLimsDbContext db, ILabClock clock, EmTrendFiringService firings)
{
    private IQueryable<SampleLocation> FinalLocations => EmReadingQueries.Recorded(db).Where(l =>
        l.Sample!.Status == SampleStatus.Approved || l.Sample.Status == SampleStatus.Rejected);

    private IQueryable<EmTrendRule> MatchingRequestRules(int sampleId)
    {
        var sampleLocations = FinalLocations.Where(l => l.SampleId == sampleId);
        return db.EmTrendRules.AsNoTracking().Where(r => r.IsActive && r.Type != EmTrendRuleType.RecoveryRate &&
            sampleLocations.Any(l => l.TestOrder!.SectionId == r.SectionId &&
                l.RoomTestConfiguration!.Room!.GradeId == r.GradeId &&
                (r.RoomId == null || l.RoomTestConfiguration.RoomId == r.RoomId) &&
                (r.TestType == null || l.RoomTestConfiguration.TestType == r.TestType)));
    }

    public Task<List<int>> MatchingSectionsAsync(int sampleId, CancellationToken ct) =>
        MatchingRequestRules(sampleId).Select(r => r.SectionId).Distinct().ToListAsync(ct);

    public async Task<int> EvaluateAsync(int? sampleId, CancellationToken ct = default)
    {
        var today = clock.LabToday;
        var rules = sampleId is int id ? MatchingRequestRules(id) :
            db.EmTrendRules.AsNoTracking().Where(r => r.IsActive && (r.Type == EmTrendRuleType.CountInWindow ||
                r.Type == EmTrendRuleType.RecoveryRate || r.Type == EmTrendRuleType.RepeatOrganism));
        var selected = await rules.OrderBy(r => r.Id).ToListAsync(ct);
        var count = 0;
        foreach (var rule in selected)
        {
            try
            {
                count += await EvaluateRuleAsync(rule, sampleId, today, ct);
            }
            catch (Exception ex) when (sampleId != null && !ct.IsCancellationRequested)
            {
                throw new EmTrendRuleEvaluationException(rule.SectionId, ex);
            }
        }
        return count;
    }

    private async Task<int> EvaluateRuleAsync(EmTrendRule rule, int? sampleId, DateOnly today, CancellationToken ct)
    {
        var versions = await db.EmTrendRuleVersions.AsNoTracking().Where(v => v.RuleId == rule.Id)
            .OrderBy(v => v.EffectiveFrom).ToListAsync(ct);
        if (versions.Count == 0 || versions[0].EffectiveFrom > today) return 0;
        foreach (var version in versions) version.Rule = rule;

        var start = EmStateService.StartOfLabDate(versions[0].EffectiveFrom, clock);
        var end = EmStateService.StartOfLabDate(today.AddDays(1), clock);
        var unrestricted = rule.Type == EmTrendRuleType.RepeatOrganism && rule.TestType == null;
        var locations = FinalLocations.Where(l => l.TestOrder!.SectionId == rule.SectionId &&
            (l.Sample!.SampledAt ?? l.Sample.ReceivedAt) >= start && (l.Sample.SampledAt ?? l.Sample.ReceivedAt) < end &&
            l.RoomTestConfiguration!.Room!.GradeId == rule.GradeId &&
            (rule.RoomId == null || l.RoomTestConfiguration.RoomId == rule.RoomId) &&
            (rule.TestType == null || l.RoomTestConfiguration.TestType == rule.TestType));
        var touched = locations.Where(l => l.SampleId == sampleId);
        var roomQuery = sampleId == null ? locations : touched;
        var roomIds = roomQuery.Select(l => l.RoomTestConfiguration!.RoomId).Distinct();
        var count = 0;
        int? lastRoom = null;
        while (true)
        {
            var rooms = await roomIds.Where(r => lastRoom == null || r > lastRoom).OrderBy(r => r).Take(32).ToListAsync(ct);
            if (rooms.Count == 0) return count;
            foreach (var roomId in rooms)
            {
                var roomLocations = locations.Where(l => l.RoomTestConfiguration!.RoomId == roomId);

                for (var index = 0; index < versions.Count && versions[index].EffectiveFrom <= today; index++)
                {
                    var version = versions[index];
                    DateOnly? until = index + 1 < versions.Count ? versions[index + 1].EffectiveFrom : null;
                    var versionStart = EmStateService.StartOfLabDate(version.EffectiveFrom, clock);
                    var versionEnd = until is { } next && next <= today ? EmStateService.StartOfLabDate(next, clock) : end;
                    var seriesLocations = roomLocations.Where(l => (l.Sample!.SampledAt ?? l.Sample.ReceivedAt) >= versionStart &&
                        (l.Sample.SampledAt ?? l.Sample.ReceivedAt) < versionEnd);
                    if (sampleId != null)
                    {
                        var requestedLocations = seriesLocations.Where(l => l.SampleId == sampleId);
                        if (!await requestedLocations.AnyAsync(ct)) continue;
                        if (!unrestricted)
                            seriesLocations = seriesLocations.Where(l => requestedLocations.Any(t =>
                                t.RoomTestConfiguration!.TestType == l.RoomTestConfiguration!.TestType));
                    }
                    var rows = await seriesLocations.Select(l => new
                    {
                        l.Id, l.SampleId, l.Status, Count = l.CalculatedResult ?? l.CFUResult,
                        Date = l.Sample!.SampledAt ?? l.Sample.ReceivedAt, l.RoomTestConfiguration!.TestType
                    }).OrderBy(r => r.Date).ThenBy(r => r.Id).ToListAsync(ct);
                    var identities = rule.Type == EmTrendRuleType.RepeatOrganism
                        ? (await EmFloraService.Identities(db, seriesLocations).ToListAsync(ct)).ToLookup(r => r.LocationId)
                        : Enumerable.Empty<EmFloraReading>().ToLookup(r => r.LocationId);

                    foreach (var group in rows.GroupBy(r => unrestricted ? null : r.TestType))
                    {
                        var requested = group.Where(r => r.SampleId == sampleId).Select(r => r.Id).ToHashSet();
                        var points = group.Select(r => new EmTrendPoint(r.Id, DateOnly.FromDateTime(clock.ToLabLocal(r.Date)),
                            r.Status, r.Count, identities[r.Id].Select(i => new EmTrendIdentity(i.OrganismId, i.Genus)).ToArray())).ToArray();
                        var hits = EmTrendRuleEvaluator.Evaluate(version, new(points, sampleId == null ? today : null,
                            version.EffectiveFrom, until));
                        foreach (var hit in hits.Where(h => sampleId == null || rule.Type == EmTrendRuleType.ControlChart ||
                            h.ResultIds.Any(requested.Contains)))
                        {
                            if (await firings.FireAsync(version.Id, roomId, group.Key, hit, ct)) count++;
                        }
                    }
                }
            }
            lastRoom = rooms[^1];
        }
    }
}

public sealed class EmTrendRuleEvaluationException(int sectionId, Exception cause)
    : Exception("An environmental monitoring trend rule failed.", cause)
{
    public int SectionId { get; } = sectionId;
}
