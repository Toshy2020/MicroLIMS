using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;

namespace MicroLIMS.Tests;

// Ticks every review exception of a section as the reviewer, through the real tick service (the same check, audit
// and storage a reviewer's own tick goes through). For tests that complete a review and are not about review
// exceptions: call it before completion only where the seeded data produces exceptions. It is harmless when the
// list is empty. Returns the number of exceptions ticked.
internal static class ReviewExceptionTestHelper
{
    // A null sectionId picks the sample's only section under review, as completion does. ownsContexts is true when the
    // factory returns a new context each time (disposed here); false when it hands back one shared instance.
    public static async Task<int> TickAllAsync(
        Func<MicroLimsDbContext> dbFactory, int sampleId, int? sectionId, int reviewerId,
        TimeProvider? time = null, string? comment = null, bool ownsContexts = true, CancellationToken ct = default)
    {
        var section = await ResolveSectionAsync(dbFactory, sampleId, sectionId, reviewerId, ownsContexts, ct);

        IReadOnlyList<ReviewException> exceptions;
        var computeDb = dbFactory();
        try
        {
            var scope = new UserSectionScopeService(computeDb);
            var service = ReviewExceptionServiceCollectionExtensions.CreateDefault(computeDb, scope, LabClock.Default);
            exceptions = await service.ComputeAsync(sampleId, section, ct);
        }
        finally
        {
            if (ownsContexts) await computeDb.DisposeAsync();
        }

        foreach (var exception in exceptions)
        {
            var actDb = dbFactory();
            try
            {
                await TestServiceFactory.ReviewExceptionTicks(actDb, time)
                    .SetAsync(sampleId, section, exception.Key, reviewerId, seen: true, comment, ct);
            }
            finally
            {
                if (ownsContexts) await actDb.DisposeAsync();
            }
        }
        return exceptions.Count;
    }

    private static async Task<int> ResolveSectionAsync(
        Func<MicroLimsDbContext> dbFactory, int sampleId, int? sectionId, int reviewerId, bool ownsContexts, CancellationToken ct)
    {
        if (sectionId is int given) return given;
        var db = dbFactory();
        try
        {
            var sample = await db.Samples.AsNoTracking().Include(s => s.TestOrders).Include(s => s.SectionSignoffs)
                .SingleAsync(s => s.Id == sampleId, ct);
            var scope = await new UserSectionScopeService(db).GetMemberSectionIdsAsync(reviewerId, ct);
            var (check, section) = SampleSectionRollup.CheckSection(
                sample, null, SectionSignoffStatus.UnderReview, scope, "The sample has no section under review.");
            check.ThrowIfRefused();
            return section;
        }
        finally
        {
            if (ownsContexts) await db.DisposeAsync();
        }
    }
}
