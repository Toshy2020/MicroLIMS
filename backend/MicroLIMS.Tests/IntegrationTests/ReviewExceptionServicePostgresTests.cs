using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-014")]
[Trait("Requirement", "FS-REV-012")]
public class ReviewExceptionServicePostgresTests(PostgresTestFixture fixture)
{
    private async Task<(ReviewExceptionScenario Scenario, int OrderA, int OrderB)> SeedTwoSectionsAsync()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var a = await s.AddOrderAsync();
        await s.AddReadingAsync(a, ResultStatus.OutOfSpecification);
        var b = await s.AddOrderAsync(sectionId: s.OtherSectionId);
        await s.AddReadingAsync(b, ResultStatus.ActionLimitExceeded);
        return (s, a, b);
    }

    [PostgresFact]
    public async Task Keys_stable_across_calls_and_list_in_set_order()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var second = await s.AddOrderAsync();
        var first = await s.AddOrderAsync();
        await s.AddReadingAsync(second, ResultStatus.AlertLimitExceeded);
        await s.AddReadingAsync(second, ResultStatus.WithinLimits, active: false, reported: "3");
        await s.AddReadingAsync(first, ResultStatus.OutOfSpecification);
        await s.AddReturnAsync(first, "Recount");
        await s.AddAuditAsync(first, "Reason text");

        IReadOnlyList<ReviewException> one, two;
        await using (var actDb = fixture.CreateDbContext())
            one = await ReviewExceptionScenario.CreateService(actDb).ComputeAsync(s.SampleId, s.SectionId);
        await using (var actDb = fixture.CreateDbContext())
            two = await ReviewExceptionScenario.CreateService(actDb).ComputeAsync(s.SampleId, s.SectionId);

        Assert.Equal(5, one.Count);
        Assert.Equal(one.Select(e => e.Key), two.Select(e => e.Key));
        Assert.Equal(one.Count, one.Select(e => e.Key).Distinct().Count());
        Assert.Equal(
            one.OrderBy(e => e.TestOrderId).ThenBy(e => e.Group).ThenBy(e => e.Kind).ThenBy(e => e.Key, StringComparer.Ordinal).Select(e => e.Key),
            one.Select(e => e.Key));
        Assert.Equal(new[] { second, first }.Order().First(), one[0].TestOrderId);
        Assert.Equal(ReviewExceptionGroup.Values, one.First(e => e.TestOrderId == first).Group);
    }

    [PostgresFact]
    public async Task Reviewer_in_the_section_gets_only_that_sections_exceptions()
    {
        var (s, orderA, orderB) = await SeedTwoSectionsAsync();

        await using var actDb = fixture.CreateDbContext();
        var exceptions = await ReviewExceptionScenario.CreateService(actDb).GetForReviewerAsync(s.SampleId, s.SectionId, s.ReviewerId);

        var only = Assert.Single(exceptions);
        Assert.Equal(orderA, only.TestOrderId);
        Assert.Equal(ReviewExceptionKind.OutOfSpecification, only.Kind);
        Assert.DoesNotContain(exceptions, e => e.TestOrderId == orderB);
    }

    [PostgresFact]
    public async Task Reviewer_not_a_member_of_the_section_is_refused()
    {
        var (s, _, _) = await SeedTwoSectionsAsync();

        await using var actDb = fixture.CreateDbContext();
        var ex = await Assert.ThrowsAsync<NotFoundException>(() =>
            ReviewExceptionScenario.CreateService(actDb).GetForReviewerAsync(s.SampleId, s.SectionId, s.OtherSectionMemberId));
        Assert.Equal(MessageCodes.SampleNotFound, ex.Code);

        // The same user may read the section they do belong to.
        await using var okDb = fixture.CreateDbContext();
        var own = await ReviewExceptionScenario.CreateService(okDb).GetForReviewerAsync(s.SampleId, s.OtherSectionId, s.OtherSectionMemberId);
        Assert.Single(own);
    }

    [PostgresFact]
    public async Task User_with_view_all_but_no_membership_is_refused()
    {
        var (s, _, _) = await SeedTwoSectionsAsync();

        // The role really does read every section: otherwise this test would prove nothing.
        await using (var checkDb = fixture.CreateDbContext())
        {
            var scope = new MicroLIMS.Application.Services.UserSectionScopeService(checkDb);
            Assert.Null(await scope.GetReadableSectionIdsAsync(s.ViewAllWithoutMembershipId));
            Assert.Empty(await scope.GetMemberSectionIdsAsync(s.ViewAllWithoutMembershipId));
        }

        await using var actDb = fixture.CreateDbContext();
        await Assert.ThrowsAsync<NotFoundException>(() =>
            ReviewExceptionScenario.CreateService(actDb).GetForReviewerAsync(s.SampleId, s.SectionId, s.ViewAllWithoutMembershipId));
    }

    [PostgresFact]
    public async Task Section_not_on_the_sample_is_refused_even_for_its_member()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddReadingAsync(order, ResultStatus.OutOfSpecification);

        await using var actDb = fixture.CreateDbContext();
        await Assert.ThrowsAsync<NotFoundException>(() =>
            ReviewExceptionScenario.CreateService(actDb).GetForReviewerAsync(s.SampleId, s.OtherSectionId, s.OtherSectionMemberId));
    }

    [PostgresFact]
    public async Task Missing_sample_is_refused_by_both_reads()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);

        await using var actDb = fixture.CreateDbContext();
        var service = ReviewExceptionScenario.CreateService(actDb);
        await Assert.ThrowsAsync<NotFoundException>(() => service.GetForReviewerAsync(int.MaxValue, s.SectionId, s.ReviewerId));
        await Assert.ThrowsAsync<NotFoundException>(() => service.ComputeAsync(int.MaxValue, s.SectionId));
    }

    [PostgresFact]
    public async Task A_source_that_throws_makes_the_whole_call_throw()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddReadingAsync(order, ResultStatus.OutOfSpecification);

        await using var actDb = fixture.CreateDbContext();
        var service = new ReviewExceptionService(actDb, new MicroLIMS.Application.Services.UserSectionScopeService(actDb),
            new IReviewExceptionSource[] { new ResultsHistorySource(actDb), new FailingSource() });

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => service.ComputeAsync(s.SampleId, s.SectionId));
        Assert.Equal("source failed", ex.Message);
    }

    private sealed class FailingSource : IReviewExceptionSource
    {
        public Task<IReadOnlyList<ReviewException>> GetAsync(ReviewExceptionContext context, CancellationToken ct) =>
            throw new InvalidOperationException("source failed");
    }
}
