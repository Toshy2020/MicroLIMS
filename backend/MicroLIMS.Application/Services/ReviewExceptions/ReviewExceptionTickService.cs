using System.Data.Common;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// This reviewer's own tick on one item (Seen false: no active tick).
public sealed record ReviewExceptionTickDto(bool Seen, string? Comment, DateTime? TickedAtUtc);

// One exception with this reviewer's tick. Another reviewer's ticks are never part of it.
public sealed record ReviewExceptionItemDto(
    string Key, string Group, string Kind, int TestOrderId, string TestCode, string Summary,
    IReadOnlyDictionary<string, string> Details, string? EvidenceRef,
    bool Seen, string? Comment, DateTime? TickedAtUtc);

public sealed record ReviewExceptionListDto(IReadOnlyList<ReviewExceptionItemDto> Exceptions, int Total, int Seen);

public interface IReviewExceptionTickService
{
    // Scope-checked read: the section's exceptions with this user's active ticks. NotFoundException when the
    // sample, the section or the user's membership of it is missing.
    Task<ReviewExceptionListDto> GetAsync(int sampleId, int sectionId, int userId, CancellationToken ct = default);

    // Ticks (seen = true) or unticks (seen = false) one exception for this reviewer. Allowed only to a user who
    // could complete this section's review.
    Task<ReviewExceptionTickDto> SetAsync(int sampleId, int sectionId, string key, int userId, bool seen, string? comment, CancellationToken ct = default);
}

// The reviewer's "Seen" ticks. Each tick is a new row; unticking sets UntickedAtUtc and keeps the row.
internal sealed class ReviewExceptionTickService(
    IMicroLimsDbContext db, SampleReviewService review, IReviewExceptionService exceptions,
    IUserSectionScopeService scope, TimeProvider time) : IReviewExceptionTickService
{
    public const int MaxCommentLength = 1000;

    public async Task<ReviewExceptionListDto> GetAsync(int sampleId, int sectionId, int userId, CancellationToken ct = default)
    {
        var list = await exceptions.GetForReviewerAsync(sampleId, sectionId, userId, ct);
        var keys = list.Select(e => e.Key).ToList();
        var ticks = await db.ReviewExceptionTicks.AsNoTracking()
            .Where(t => t.SampleId == sampleId && t.SectionId == sectionId && t.ReviewerUserId == userId
                        && t.UntickedAtUtc == null && keys.Contains(t.Key))
            .Select(t => new { t.Key, t.Comment, t.TickedAtUtc })
            .ToListAsync(ct);
        var byKey = ticks.ToDictionary(t => t.Key, StringComparer.Ordinal);

        var items = list.Select(e =>
        {
            var seen = byKey.TryGetValue(e.Key, out var tick);
            return new ReviewExceptionItemDto(
                e.Key, e.Group.ToString(), e.Kind.ToString(), e.TestOrderId, e.TestCode, e.Summary, e.Details, e.EvidenceRef,
                seen, tick?.Comment, tick?.TickedAtUtc);
        }).ToList();
        return new ReviewExceptionListDto(items, items.Count, items.Count(i => i.Seen));
    }

    public Task<ReviewExceptionTickDto> SetAsync(
        int sampleId, int sectionId, string key, int userId, bool seen, string? comment, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, () => SetCoreAsync(sampleId, sectionId, key, userId, seen, comment, ct), ct);

    private async Task<ReviewExceptionTickDto> SetCoreAsync(
        int sampleId, int sectionId, string key, int userId, bool seen, string? comment, CancellationToken ct)
    {
        var sample = await db.Samples.AsNoTracking()
            .Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct) ?? throw NotFound(sampleId);

        // One refusal for every way the section is out of reach, as the read does.
        if (!SampleSectionRollup.SectionIds(sample).Contains(sectionId)
            || !(await scope.GetMemberSectionIdsAsync(userId, ct)).Contains(sectionId))
            throw NotFound(sampleId);

        // The same check completion applies: only a user who could complete this review may tick it.
        var (check, _) = await review.CheckCompleteReviewAsync(sample, userId, sectionId, ct);
        check.ThrowIfRefused();

        var trimmed = string.IsNullOrWhiteSpace(comment) ? null : comment.Trim();
        if (trimmed is { Length: > MaxCommentLength })
            throw new BusinessRuleException(MessageCodes.ReviewExceptionCommentTooLong,
                $"A tick comment cannot exceed {MaxCommentLength} characters.",
                new Dictionary<string, string> { ["max"] = MaxCommentLength.ToString(CultureInfo.InvariantCulture) });

        var now = time.GetUtcNow().UtcDateTime;
        var active = await db.ReviewExceptionTicks
            .Where(t => t.SampleId == sampleId && t.SectionId == sectionId && t.Key == key
                        && t.ReviewerUserId == userId && t.UntickedAtUtc == null)
            .FirstOrDefaultAsync(ct);

        if (!seen)
        {
            if (active is null) return new ReviewExceptionTickDto(false, null, null);
            db.CurrentUserId = userId;
            active.UntickedAtUtc = now;
            await SaveAsync(ct);
            return new ReviewExceptionTickDto(false, null, null);
        }

        var present = (await exceptions.ComputeAsync(sampleId, sectionId, ct)).Any(e => e.Key == key);
        if (!present)
            throw new BusinessRuleException(MessageCodes.ReviewExceptionNoLongerPresent,
                "This item is no longer on the review list.");

        if (active is not null && string.Equals(active.Comment, trimmed, StringComparison.Ordinal))
            return new ReviewExceptionTickDto(true, active.Comment, active.TickedAtUtc);

        db.CurrentUserId = userId;
        if (active is not null)
            active.UntickedAtUtc = now;
        var tick = new ReviewExceptionTick
        {
            SampleId = sampleId, SectionId = sectionId, Key = key, ReviewerUserId = userId,
            Comment = trimmed, TickedAtUtc = now
        };
        db.ReviewExceptionTicks.Add(tick);
        await SaveAsync(ct);
        return new ReviewExceptionTickDto(true, tick.Comment, tick.TickedAtUtc);
    }

    private async Task SaveAsync(CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is DbException { SqlState: "23505" })
        {
            // A parallel identical tick won: nothing was written for this request.
            throw new CodedConflictException(MessageCodes.ReviewExceptionTickConflict,
                "This item was just ticked by another request. Reload the list and try again.");
        }
    }

    private static NotFoundException NotFound(int sampleId) =>
        new(MessageCodes.SampleNotFound, $"Sample {sampleId} not found.",
            new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });
}
