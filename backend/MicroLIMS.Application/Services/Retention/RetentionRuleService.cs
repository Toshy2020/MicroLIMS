using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

public sealed class RetentionRuleService(IMicroLimsDbContext db, IUserSectionScopeService scope,
    PermissionService permissions, ILabClock clock)
{
    private static readonly Expression<Func<RetentionRule, RetentionRuleDto>> ToDto =
        r => new RetentionRuleDto(r.Id, r.SectionId, r.Category, r.ItemId, r.Basis, r.Months, r.IsActive, r.Version);

    internal static IQueryable<RetentionRuleDto> QueryRules(IMicroLimsDbContext db, int[] members, int? sectionId)
    {
        var query = db.RetentionRules.AsNoTracking().Where(r => members.Contains(r.SectionId));
        if (sectionId is not null)
            query = query.Where(r => r.SectionId == sectionId.Value);
        return query
            .OrderBy(r => r.SectionId).ThenBy(r => r.Category).ThenBy(r => r.ItemId).ThenBy(r => r.Id)
            .Select(ToDto);
    }

    public async Task<IReadOnlyList<RetentionRuleDto>> ListAsync(int actor, int? sectionId, CancellationToken ct = default)
    {
        var members = await MembersAsync(actor, ct);
        if (sectionId.HasValue)
            EnsureMember(members, sectionId.Value);
        return await QueryRules(db, members, sectionId).ToListAsync(ct);
    }

    public async Task<RetentionRuleDto> GetAsync(int id, int actor, CancellationToken ct = default)
    {
        var members = await MembersAsync(actor, ct);
        return await db.RetentionRules.AsNoTracking().Where(r => r.Id == id && members.Contains(r.SectionId))
            .Select(ToDto).SingleOrDefaultAsync(ct) ?? throw Missing();
    }

    public Task<RetentionRuleDto> CreateAsync(CreateRetentionRuleRequest request, int actor, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            EnsureMember(await MembersAsync(actor, ct), request.SectionId);
            ValidateSchedule(request.Basis, request.Months);
            if (!Enum.IsDefined(request.Category) || (request.ItemId is int itemId
                && !await db.Items.AsNoTracking().AnyAsync(i => i.Id == itemId && i.Category == request.Category, ct)))
                throw InvalidRule();

            var rule = new RetentionRule
            {
                SectionId = request.SectionId, Category = request.Category, ItemId = request.ItemId,
                Basis = request.Basis, Months = request.Months, IsActive = request.IsActive
            };
            db.CurrentUserId = actor;
            db.RetentionRules.Add(rule);
            await SaveAsync(ct);
            return await GetAsync(rule.Id, actor, ct);
        }, ct);

    public Task<RetentionRuleDto> UpdateAsync(int id, UpdateRetentionRuleRequest request,
        uint version, int actor, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var rule = await LoadForWriteAsync(id, version, await MembersAsync(actor, ct), ct);
            ValidateSchedule(request.Basis, request.Months);
            rule.Basis = request.Basis;
            rule.Months = request.Months;
            rule.IsActive = request.IsActive;
            db.CurrentUserId = actor;
            await SaveAsync(ct);
            return await GetAsync(id, actor, ct);
        }, ct);

    public Task<int> RecalculateOpenAsync(int id, string reason, uint version, int actor, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var members = await MembersAsync(actor, ct);
            // Serialize recalculation with updates to the rule whose version is being applied.
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT 1 FROM "RetentionRules" WHERE "Id" = {id} AND "SectionId" = ANY ({members}) FOR UPDATE
                    """, ct);
            var rule = await LoadForWriteAsync(id, version, members, ct);
            var explanation = RetentionHelpers.RequiredReason(reason);
            var samples = await (from retained in db.RetainedSamples
                join sample in db.Samples on retained.SampleId equals sample.Id
                where retained.RetentionRuleId == id && members.Contains(retained.SectionId)
                    && (retained.Status == RetainedSampleStatus.InStorage || retained.Status == RetainedSampleStatus.Out)
                select new { Retained = retained, sample.ReceivedAt, sample.ExpDate }).ToListAsync(ct);
            db.CurrentUserId = actor;
            var now = clock.UtcNow.UtcDateTime;
            foreach (var row in samples)
            {
                var retained = row.Retained;
                retained.RetentionEndDate = CalculateEndDate(clock, rule.Basis, rule.Months, row.ReceivedAt, row.ExpDate);
                db.SetNextAuditReason(retained, explanation);
                // Record the recalculation, including runs that confirm the original date.
                db.Entry(retained).Property(r => r.RetentionEndDate).IsModified = true;
                var correction = new RetainedSampleEvent
                {
                    RetainedSampleId = retained.Id, Kind = RetainedSampleEventKind.Corrected,
                    Reason = explanation, ActorUserId = actor, OccurredAtUtc = now
                };
                db.RetainedSampleEvents.Add(correction);
                db.SetNextAuditReason(correction, explanation);
            }
            await SaveAsync(ct);
            return samples.Count;
        }, ct);

    internal static async Task ApplyRegistrationRuleAsync(IMicroLimsDbContext db, ILabClock clock,
        RetainedSample retained, Sample sample, CancellationToken ct)
    {
        var rule = await db.RetentionRules.AsNoTracking()
            .Where(r => r.IsActive && r.SectionId == retained.SectionId && r.Category == sample.Category
                && (r.ItemId == null || r.ItemId == sample.ItemId))
            .OrderByDescending(r => r.ItemId != null)
            .Select(r => new { r.Id, r.Basis, r.Months }).FirstOrDefaultAsync(ct);
        if (rule is null)
            return;
        retained.RetentionRuleId = rule.Id;
        retained.RetentionEndDate = CalculateEndDate(clock, rule.Basis, rule.Months, sample.ReceivedAt, sample.ExpDate);
    }

    internal static DateOnly? CalculateEndDate(ILabClock clock, RetentionBasis basis, int months,
        DateTime receivedAt, DateTime? expDate) =>
        basis switch
        {
            RetentionBasis.MonthsAfterReceipt => DateOnly.FromDateTime(clock.ToLabLocal(receivedAt)).AddMonths(months),
            RetentionBasis.MonthsAfterExpiry => expDate is DateTime exp ? DateOnly.FromDateTime(exp).AddMonths(months) : null,
            _ => null
        };

    private async Task<int[]> MembersAsync(int actor, CancellationToken ct)
    {
        await RetentionHelpers.RequirePermissionAsync(permissions, actor, PermissionConstants.RetentionManage, ct);
        return (await scope.GetMemberSectionIdsAsync(actor, ct)).ToArray();
    }

    private static void EnsureMember(int[] members, int sectionId)
    {
        if (!members.Contains(sectionId))
            throw RetentionHelpers.AccessDenied();
    }

    private async Task<RetentionRule> LoadForWriteAsync(int id, uint version, int[] members, CancellationToken ct)
    {
        var rule = await db.RetentionRules.SingleOrDefaultAsync(r => r.Id == id && members.Contains(r.SectionId), ct);
        if (rule is null)
            throw Missing();
        if (rule.Version != version)
            throw new RetentionConcurrencyException();
        return rule;
    }

    private async Task SaveAsync(CancellationToken ct)
    {
        try
        {
            if (!await db.TrySaveChangesAsync(ct, "IX_RetentionRules_SectionId_Category", "IX_RetentionRules_SectionId_Category_ItemId"))
                throw new BusinessRuleException(MessageCodes.RetentionRuleDuplicate, "An active rule already exists for this category or item.");
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new RetentionConcurrencyException(ex);
        }
    }

    private static void ValidateSchedule(RetentionBasis basis, int months)
    {
        if (!Enum.IsDefined(basis) || months is < 1 or > 600)
            throw InvalidRule();
    }

    private static BusinessRuleException InvalidRule() =>
        new(MessageCodes.RetentionRuleInvalid, "Choose a valid category, item, retention basis, and a period of 1 to 600 months.");

    private static NotFoundException Missing() => new(MessageCodes.RetentionRuleNotFound, "Retention rule not found.");
}
