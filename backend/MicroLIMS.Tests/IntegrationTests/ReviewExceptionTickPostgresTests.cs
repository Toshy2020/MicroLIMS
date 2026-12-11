using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Slice A of F6b: a reviewer's "Seen" ticks. A tick is a regulated working record (automatic audit capture), so
// the persisted row and its audit entry are both asserted, each from a fresh DbContext.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-016")]
[Trait("Requirement", "FS-REV-014")]
public class ReviewExceptionTickPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime T0 = new(2026, 12, 1, 14, 0, 0, DateTimeKind.Utc);

    private FixedTimeProvider Clock { get; } = new(new DateTimeOffset(T0));

    // A sample with one out-of-specification reading, so exactly one exception is on the section's list.
    private async Task<(ReviewExceptionScenario Scenario, int OrderId, string Key)> SeedWithOneExceptionAsync()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddReadingAsync(order, ResultStatus.OutOfSpecification);
        var key = (await ComputeAsync(s)).Single().Key;
        return (s, order, key);
    }

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        return await ReviewExceptionScenario.CreateFullService(db).ComputeAsync(s.SampleId, s.SectionId);
    }

    private async Task<ReviewExceptionTickDto> SetAsync(
        ReviewExceptionScenario s, string key, int userId, bool seen, string? comment = null)
    {
        await using var actDb = fixture.CreateDbContext();
        return await TestServiceFactory.ReviewExceptionTicks(actDb, Clock).SetAsync(s.SampleId, s.SectionId, key, userId, seen, comment);
    }

    private async Task<ReviewExceptionListDto> GetAsync(ReviewExceptionScenario s, int userId)
    {
        await using var db = fixture.CreateDbContext();
        return await TestServiceFactory.ReviewExceptionTicks(db, Clock).GetAsync(s.SampleId, s.SectionId, userId);
    }

    private async Task<List<ReviewExceptionTick>> RowsAsync(ReviewExceptionScenario s)
    {
        await using var assertDb = fixture.CreateDbContext();
        return await assertDb.ReviewExceptionTicks.AsNoTracking()
            .Where(t => t.SampleId == s.SampleId).OrderBy(t => t.Id).ToListAsync();
    }

    // A second reviewer of section A, who did none of its tests.
    private async Task<int> AddSecondReviewerAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        var role = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.Reviewer).OrderBy(r => r.Id).FirstAsync();
        var departmentId = await db.DocumentSections.AsNoTracking().Where(x => x.Id == s.SectionId).Select(x => x.DepartmentId).SingleAsync();
        var uid = Guid.NewGuid().ToString("N")[..8];
        var user = new User { Username = $"re_rev2_{uid}", FullName = $"RE reviewer2 {uid}", PasswordHash = "x", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = departmentId, SectionId = s.SectionId });
        await db.SaveChangesAsync();
        return user.Id;
    }

    [PostgresFact]
    public async Task Tick_saved_and_listed()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        var result = await SetAsync(s, key, s.ReviewerId, seen: true, comment: "  Checked against the raw plate record.  ");

        Assert.True(result.Seen);
        var rows = await RowsAsync(s);
        var row = Assert.Single(rows);
        Assert.Equal(key, row.Key);
        Assert.Equal(s.ReviewerId, row.ReviewerUserId);
        Assert.Equal(s.SectionId, row.SectionId);
        Assert.Equal("Checked against the raw plate record.", row.Comment);
        Assert.Equal(T0, row.TickedAtUtc);
        Assert.Null(row.UntickedAtUtc);

        await using (var assertDb = fixture.CreateDbContext())
        {
            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReviewExceptionTick) && a.EntityId == row.Id.ToString() && a.Action == "Create");
            Assert.Equal(s.ReviewerId, audit.UserId);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(key, audit.NewValue);
            Assert.Contains("Checked against the raw plate record.", audit.NewValue);
        }

        var list = await GetAsync(s, s.ReviewerId);
        var item = Assert.Single(list.Exceptions);
        Assert.True(item.Seen);
        Assert.Equal("Checked against the raw plate record.", item.Comment);
        Assert.Equal(T0, item.TickedAtUtc);
        Assert.Equal(1, list.Total);
        Assert.Equal(1, list.Seen);
    }

    [PostgresFact]
    public async Task Blank_comment_is_stored_as_null()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "   ");

        Assert.Null(Assert.Single(await RowsAsync(s)).Comment);
    }

    [PostgresFact]
    public async Task Untick_sets_unticked_time_and_keeps_the_row()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "ok");
        Clock.SetUtcNow(new DateTimeOffset(T0.AddMinutes(10)));

        var result = await SetAsync(s, key, s.ReviewerId, seen: false);

        Assert.False(result.Seen);
        var row = Assert.Single(await RowsAsync(s));
        Assert.Equal(T0, row.TickedAtUtc);
        Assert.Equal(T0.AddMinutes(10), row.UntickedAtUtc);
        Assert.Equal("ok", row.Comment);

        await using (var assertDb = fixture.CreateDbContext())
        {
            var update = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReviewExceptionTick) && a.EntityId == row.Id.ToString() && a.Action == "Update");
            Assert.Equal(s.ReviewerId, update.UserId);
            Assert.Contains("UntickedAtUtc", update.NewValue);
        }

        var list = await GetAsync(s, s.ReviewerId);
        Assert.False(Assert.Single(list.Exceptions).Seen);
        Assert.Equal(0, list.Seen);
    }

    [PostgresFact]
    public async Task Untick_without_a_tick_is_a_no_op()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        var result = await SetAsync(s, key, s.ReviewerId, seen: false);

        Assert.False(result.Seen);
        Assert.Empty(await RowsAsync(s));
    }

    [PostgresFact]
    public async Task Retick_adds_a_new_row()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "first");
        Clock.SetUtcNow(new DateTimeOffset(T0.AddMinutes(5)));
        await SetAsync(s, key, s.ReviewerId, seen: false);
        Clock.SetUtcNow(new DateTimeOffset(T0.AddMinutes(9)));

        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "second");

        var rows = await RowsAsync(s);
        Assert.Equal(2, rows.Count);
        Assert.Equal(T0.AddMinutes(5), rows[0].UntickedAtUtc);
        Assert.Equal("first", rows[0].Comment);
        Assert.Null(rows[1].UntickedAtUtc);
        Assert.Equal("second", rows[1].Comment);
        Assert.Equal(T0.AddMinutes(9), rows[1].TickedAtUtc);
        Assert.NotEqual(rows[0].Id, rows[1].Id);

        await using var assertDb = fixture.CreateDbContext();
        Assert.Equal(2, await assertDb.AuditLogs.AsNoTracking()
            .CountAsync(a => a.EntityName == nameof(ReviewExceptionTick) && a.Action == "Create"
                             && (a.EntityId == rows[0].Id.ToString() || a.EntityId == rows[1].Id.ToString())));
    }

    [PostgresFact]
    public async Task Same_comment_again_is_a_no_op_and_a_new_comment_replaces_the_active_row()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "same");
        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "same");
        Assert.Single(await RowsAsync(s));

        Clock.SetUtcNow(new DateTimeOffset(T0.AddMinutes(3)));
        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "changed");

        var rows = await RowsAsync(s);
        Assert.Equal(2, rows.Count);
        Assert.Equal(T0.AddMinutes(3), rows[0].UntickedAtUtc);
        Assert.Equal("same", rows[0].Comment);
        Assert.Null(rows[1].UntickedAtUtc);
        Assert.Equal("changed", rows[1].Comment);
    }

    [PostgresFact]
    public async Task Ticks_are_per_reviewer()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        var second = await AddSecondReviewerAsync(s);

        await SetAsync(s, key, s.ReviewerId, seen: true, comment: "mine");

        var other = await GetAsync(s, second);
        var otherItem = Assert.Single(other.Exceptions);
        Assert.False(otherItem.Seen);
        Assert.Null(otherItem.Comment);
        Assert.Equal(0, other.Seen);

        await SetAsync(s, key, second, seen: true, comment: "theirs");
        Assert.Equal(2, (await RowsAsync(s)).Count(r => r.UntickedAtUtc is null));
        Assert.Equal("mine", Assert.Single((await GetAsync(s, s.ReviewerId)).Exceptions).Comment);
        Assert.Equal("theirs", Assert.Single((await GetAsync(s, second)).Exceptions).Comment);

        // Unticking one reviewer's tick leaves the other's active.
        await SetAsync(s, key, s.ReviewerId, seen: false);
        Assert.True(Assert.Single((await GetAsync(s, second)).Exceptions).Seen);
    }

    [PostgresFact]
    public async Task User_who_performed_a_test_of_the_section_cannot_tick()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.AnalystId, seen: true));

        Assert.Equal(MessageCodes.SampleCannotReviewTested, ex.Code);
        Assert.Empty(await RowsAsync(s));
    }

    [PostgresFact]
    public async Task Non_member_and_view_all_without_membership_are_refused_with_not_found()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        await Assert.ThrowsAsync<NotFoundException>(() => SetAsync(s, key, s.OtherSectionMemberId, seen: true));
        await Assert.ThrowsAsync<NotFoundException>(() => SetAsync(s, key, s.ViewAllWithoutMembershipId, seen: true));
        await Assert.ThrowsAsync<NotFoundException>(() => GetAsync(s, s.OtherSectionMemberId));

        Assert.Empty(await RowsAsync(s));
    }

    [PostgresFact]
    public async Task Section_not_on_the_sample_is_refused_with_not_found()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        await using var actDb = fixture.CreateDbContext();

        await Assert.ThrowsAsync<NotFoundException>(() =>
            TestServiceFactory.ReviewExceptionTicks(actDb, Clock).SetAsync(s.SampleId, s.OtherSectionId, key, s.OtherSectionMemberId, true, null));
    }

    [PostgresFact]
    public async Task Section_not_under_review_refuses_a_tick_and_an_untick()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();
        await SetAsync(s, key, s.ReviewerId, seen: true);
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            arrangeDb.SampleSectionSignoffs.Add(new SampleSectionSignoff
            {
                SampleId = s.SampleId, SectionId = s.SectionId, Status = SectionSignoffStatus.UnderApproval
            });
            await arrangeDb.SaveChangesAsync();
        }

        await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.ReviewerId, seen: true, comment: "late"));
        await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.ReviewerId, seen: false));

        var row = Assert.Single(await RowsAsync(s));
        Assert.Null(row.UntickedAtUtc);
        Assert.Null(row.Comment);
    }

    [PostgresFact]
    public async Task Order_not_ready_refuses_a_tick()
    {
        var (s, orderId, key) = await SeedWithOneExceptionAsync();
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var order = await arrangeDb.TestOrders.SingleAsync(o => o.Id == orderId);
            order.CurrentStep = WorkflowStep.Running;
            await arrangeDb.SaveChangesAsync();
        }

        await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.ReviewerId, seen: true));

        Assert.Empty(await RowsAsync(s));
    }

    [PostgresFact]
    public async Task Unknown_or_vanished_key_is_refused_with_no_longer_present()
    {
        var (s, orderId, key) = await SeedWithOneExceptionAsync();

        var unknown = await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, new string('a', 64), s.ReviewerId, seen: true));
        Assert.Equal(MessageCodes.ReviewExceptionNoLongerPresent, unknown.Code);

        // The exception vanishes: the reading that caused it is replaced by an unproblematic active one.
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            foreach (var reading in await arrangeDb.CountTestReadings.Where(r => r.TestOrderId == orderId).ToListAsync())
                reading.IsActive = false;
            await arrangeDb.SaveChangesAsync();
        }
        var vanished = await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.ReviewerId, seen: true));
        Assert.Equal(MessageCodes.ReviewExceptionNoLongerPresent, vanished.Code);

        Assert.Empty(await RowsAsync(s));
    }

    [PostgresFact]
    public async Task Untick_is_allowed_after_the_exception_is_gone()
    {
        var (s, orderId, key) = await SeedWithOneExceptionAsync();
        await SetAsync(s, key, s.ReviewerId, seen: true);
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            foreach (var reading in await arrangeDb.CountTestReadings.Where(r => r.TestOrderId == orderId).ToListAsync())
                reading.IsActive = false;
            await arrangeDb.SaveChangesAsync();
        }
        Assert.DoesNotContain(await ComputeAsync(s), e => e.Key == key);

        await SetAsync(s, key, s.ReviewerId, seen: false);

        Assert.NotNull(Assert.Single(await RowsAsync(s)).UntickedAtUtc);
    }

    [PostgresFact]
    public async Task Comment_over_1000_characters_is_refused_and_exactly_1000_is_kept()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => SetAsync(s, key, s.ReviewerId, seen: true, comment: new string('x', 1001)));
        Assert.Equal(MessageCodes.ReviewExceptionCommentTooLong, ex.Code);
        Assert.Empty(await RowsAsync(s));

        await SetAsync(s, key, s.ReviewerId, seen: true, comment: new string('y', 1000));
        Assert.Equal(1000, Assert.Single(await RowsAsync(s)).Comment!.Length);
    }

    [PostgresFact]
    public async Task Parallel_double_tick_gives_a_coded_conflict_and_one_active_row()
    {
        var (s, _, key) = await SeedWithOneExceptionAsync();

        // Sixteen identical ticks at once, each on its own DbContext. Whoever loses the race meets the unique index.
        var outcomes = await Task.WhenAll(Enumerable.Range(0, 16).Select(async _ =>
        {
            try
            {
                await SetAsync(s, key, s.ReviewerId, seen: true, comment: "race");
                return (Exception?)null;
            }
            catch (Exception ex)
            {
                return ex;
            }
        }));

        Assert.All(outcomes, ex =>
        {
            if (ex is null) return;
            var conflict = Assert.IsType<CodedConflictException>(ex);
            Assert.Equal(MessageCodes.ReviewExceptionTickConflict, conflict.Code);
        });
        Assert.Contains(outcomes, ex => ex is null);
        var rows = await RowsAsync(s);
        Assert.Equal(1, rows.Count(r => r.UntickedAtUtc is null));
        Assert.Equal(1, rows.Count);
    }

    [PostgresFact]
    public async Task Ticking_creates_no_new_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var a = await s.AddOrderAsync();
        var b = await s.AddOrderAsync();
        await s.AddReadingAsync(a, ResultStatus.OutOfSpecification);
        await s.AddReadingAsync(b, ResultStatus.AlertLimitExceeded);
        await s.AddReturnAsync(b, "Recount");
        var before = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.True(before.Count >= 3);

        foreach (var key in before)
            await SetAsync(s, key, s.ReviewerId, seen: true, comment: "Seen and understood");

        var after = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.Equal(before, after);

        // The tick's audit rows carry neither a test order nor a reason, so they cannot feed the Values source.
        await using var assertDb = fixture.CreateDbContext();
        var audits = await assertDb.AuditLogs.AsNoTracking().Where(l => l.EntityName == nameof(ReviewExceptionTick) && l.SampleId == s.SampleId).ToListAsync();
        Assert.Equal(before.Count, audits.Count);
        Assert.All(audits, l =>
        {
            Assert.Null(l.TestOrderId);
            Assert.Null(l.Reason);
        });
    }
}
