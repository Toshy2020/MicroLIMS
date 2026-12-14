using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Review by exception, lane 24 slice B: the per-section near-expiry setting (Review.Configure, Section Head only)
// and the exception counts on the reviewer queue. Separate arrange / act / assert contexts throughout.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-018")]
[Trait("Requirement", "FS-REV-016")]
public class ReviewSettingsPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Now = ReviewExceptionScenario.Now;
    private readonly FixedTimeProvider _time = new(new DateTimeOffset(Now));

    private ReviewSettingsService Settings(MicroLimsDbContext db) =>
        new(db, new PermissionService(db), new UserSectionScopeService(db), ReviewExceptionScenario.LabClockAt(Now));

    // A user of the built-in role of that type (its real default grants) who is a member of the given section.
    private async Task<int> UserOfRoleAsync(RoleType type, int? sectionId, string label, int? roleId = null)
    {
        await using var db = fixture.CreateDbContext();
        var rid = roleId ?? await db.Roles.AsNoTracking().Where(r => r.Type == type).OrderBy(r => r.Id).Select(r => r.Id).FirstAsync();
        var uid = Guid.NewGuid().ToString("N")[..8];
        var user = new User { Username = $"rs_{label}_{uid}", FullName = $"RS {label} {uid}", PasswordHash = "x", RoleId = rid, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        if (sectionId is int section)
        {
            var department = await db.DocumentSections.AsNoTracking().Where(s => s.Id == section).Select(s => s.DepartmentId).SingleAsync();
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = department, SectionId = section });
            await db.SaveChangesAsync();
        }
        return user.Id;
    }

    // A Section Head role that also reads and configures every section (Sections.ConfigureAll).
    private async Task<int> HeadWithConfigureAllRoleAsync()
    {
        await using var db = fixture.CreateDbContext();
        var role = new Role { Type = RoleType.SectionHead, Name = $"RS head all {Guid.NewGuid():N}", IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();
        var codes = new[] { PermissionConstants.ReviewConfigure, PermissionConstants.SectionsConfigureAll };
        var permissions = await db.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        db.RolePermissions.AddRange(permissions.Select(id => new RolePermission { RoleId = role.Id, PermissionId = id }));
        await db.SaveChangesAsync();
        return role.Id;
    }

    private async Task<ReviewSectionSetting?> RowAsync(int sectionId)
    {
        await using var assertDb = fixture.CreateDbContext();
        return await assertDb.ReviewSectionSettings.AsNoTracking().SingleOrDefaultAsync(r => r.SectionId == sectionId);
    }

    // ---- the grant ----

    [PostgresFact]
    public async Task Default_installation_grants_Review_Configure_to_the_section_head_role_and_no_other_built_in_role()
    {
        await using var assertDb = fixture.CreateDbContext();
        // The built-in role of each type is the first one created for it; other tests add roles of their own.
        foreach (var type in new[] { RoleType.SystemAdministrator, RoleType.SectionHead, RoleType.Reviewer, RoleType.Analyst })
        {
            var roleId = await assertDb.Roles.AsNoTracking().Where(r => r.Type == type).OrderBy(r => r.Id).Select(r => r.Id).FirstAsync();
            var held = await assertDb.RolePermissions.AsNoTracking()
                .AnyAsync(rp => rp.RoleId == roleId && rp.Permission!.Code == PermissionConstants.ReviewConfigure);
            Assert.Equal(type == RoleType.SectionHead, held);
        }
        Assert.True(await assertDb.Permissions.AsNoTracking()
            .AnyAsync(p => p.Code == PermissionConstants.ReviewConfigure && p.IsEnforced));
    }

    // ---- saved and audited ----

    [PostgresFact]
    public async Task Head_saves_the_window_and_the_change_is_persisted_and_audited_with_old_and_new_values()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");

        ReviewSettingsDto first, second;
        await using (var actDb = fixture.CreateDbContext(_time))
            first = await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 14, null, head);
        await using (var actDb = fixture.CreateDbContext(_time))
            second = await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 30, first.Version, head);

        Assert.Equal(14, first.NearExpiryDays);
        Assert.Equal(30, second.NearExpiryDays);
        Assert.NotEqual(first.Version, second.Version);

        var row = await RowAsync(s.SectionId);
        Assert.NotNull(row);
        Assert.Equal(30, row.NearExpiryDays);
        Assert.Equal(head, row.UpdatedByUserId);
        Assert.Equal(Now, row.UpdatedAtUtc);
        Assert.Equal(second.Version, row.Version);

        await using var assertDb = fixture.CreateDbContext();
        var audits = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ReviewSectionSetting) && a.EntityId == row.Id.ToString())
            .OrderBy(a => a.Id).ToListAsync();
        Assert.Equal(new[] { "Create", "Update" }, audits.Select(a => a.Action));
        Assert.All(audits, a => Assert.Equal(head, a.UserId));
        Assert.All(audits, a => Assert.Equal(Now, a.Timestamp));
        Assert.Contains("\"NearExpiryDays\":14", audits[0].NewValue);
        Assert.Contains("\"NearExpiryDays\":14", audits[1].PreviousValue);
        Assert.Contains("\"NearExpiryDays\":30", audits[1].NewValue);
        Assert.Equal("Set the review near-expiry window to 30 days.", audits[1].Reason);
    }

    [PostgresFact]
    public async Task Get_reads_what_was_saved_and_a_section_with_nothing_saved_reads_as_off_at_version_zero()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");

        ReviewSettingsDto empty;
        await using (var actDb = fixture.CreateDbContext(_time))
            empty = await Settings(actDb).GetAsync(s.SectionId, head);
        await using (var actDb = fixture.CreateDbContext(_time))
            await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 7, null, head);
        ReviewSettingsDto saved;
        await using (var actDb = fixture.CreateDbContext(_time))
            saved = await Settings(actDb).GetAsync(s.SectionId, head);

        Assert.Null(empty.NearExpiryDays);
        Assert.Equal(0u, empty.Version);
        Assert.Equal(7, saved.NearExpiryDays);
        Assert.NotEqual(0u, saved.Version);
        Assert.Equal(Now, saved.UpdatedAtUtc);
        Assert.StartsWith("RS head", saved.UpdatedByName);
    }

    // ---- concurrency ----

    [PostgresFact]
    public async Task A_stale_version_is_refused_as_a_conflict_and_nothing_is_written()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");
        ReviewSettingsDto loaded;
        await using (var actDb = fixture.CreateDbContext(_time))
            loaded = await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 10, null, head);
        // Somebody else saves while the first user still holds the old version.
        await using (var actDb = fixture.CreateDbContext(_time))
            await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 20, loaded.Version, head);

        await using var staleDb = fixture.CreateDbContext(_time);
        var error = await Assert.ThrowsAsync<CodedConflictException>(() =>
            Settings(staleDb).SetNearExpiryDaysAsync(s.SectionId, 99, loaded.Version, head));
        Assert.Equal("Review.SettingsVersionStale", error.Code);

        // A missing version on an existing row is stale too.
        await using var missingDb = fixture.CreateDbContext(_time);
        await Assert.ThrowsAsync<CodedConflictException>(() =>
            Settings(missingDb).SetNearExpiryDaysAsync(s.SectionId, 99, null, head));

        Assert.Equal(20, (await RowAsync(s.SectionId))!.NearExpiryDays);
        await using var assertDb = fixture.CreateDbContext();
        Assert.DoesNotContain(await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(ReviewSectionSetting)).Select(a => a.NewValue).ToListAsync(),
            value => value != null && value.Contains("\"NearExpiryDays\":99"));
    }

    [PostgresFact]
    public async Task A_first_save_that_names_a_version_for_a_row_that_does_not_exist_is_a_conflict()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");

        await using var actDb = fixture.CreateDbContext(_time);
        await Assert.ThrowsAsync<CodedConflictException>(() =>
            Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 5, 12345u, head));

        Assert.Null(await RowAsync(s.SectionId));
    }

    // ---- validation ----

    [PostgresFact]
    public Task Out_of_range_values_are_refused_and_nothing_is_written() =>
        PostgresCases.RunAsync(new[] { 0, -3, 366, 100000 }, async days =>
        {
            var s = await ReviewExceptionScenario.CreateAsync(fixture);
            var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");

            await using var actDb = fixture.CreateDbContext(_time);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, days, null, head));

            Assert.Equal("Review.NearExpiryDaysInvalid", error.Code);
            Assert.Null(await RowAsync(s.SectionId));
        });

    [PostgresFact]
    public Task The_limits_themselves_are_accepted() =>
        PostgresCases.RunAsync(new[] { 1, 365 }, async days =>
        {
            var s = await ReviewExceptionScenario.CreateAsync(fixture);
            var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");

            await using (var actDb = fixture.CreateDbContext(_time))
                await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, days, null, head);

            Assert.Equal(days, (await RowAsync(s.SectionId))!.NearExpiryDays);
        });

    // ---- who may, and for which section ----

    [PostgresFact]
    public async Task A_head_of_another_section_gets_not_found_for_read_and_write_and_nothing_is_written()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var otherHead = await UserOfRoleAsync(RoleType.SectionHead, s.OtherSectionId, "otherhead");

        await using (var readDb = fixture.CreateDbContext(_time))
        {
            var read = await Assert.ThrowsAsync<NotFoundException>(() => Settings(readDb).GetAsync(s.SectionId, otherHead));
            Assert.Equal("Review.SettingsSectionNotFound", read.Code);
        }
        await using (var writeDb = fixture.CreateDbContext(_time))
        {
            var write = await Assert.ThrowsAsync<NotFoundException>(() =>
                Settings(writeDb).SetNearExpiryDaysAsync(s.SectionId, 10, null, otherHead));
            Assert.Equal("Review.SettingsSectionNotFound", write.Code);
        }

        Assert.Null(await RowAsync(s.SectionId));
    }

    [PostgresFact]
    public async Task A_head_with_Sections_ConfigureAll_may_set_any_section_and_an_unknown_section_is_not_found()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var roleId = await HeadWithConfigureAllRoleAsync();
        var head = await UserOfRoleAsync(RoleType.SectionHead, null, "headall", roleId);

        await using (var actDb = fixture.CreateDbContext(_time))
            await Settings(actDb).SetNearExpiryDaysAsync(s.OtherSectionId, 21, null, head);
        await using (var actDb = fixture.CreateDbContext(_time))
            await Assert.ThrowsAsync<NotFoundException>(() => Settings(actDb).GetAsync(int.MaxValue, head));

        var row = await RowAsync(s.OtherSectionId);
        Assert.Equal(21, row!.NearExpiryDays);
        Assert.Equal(head, row.UpdatedByUserId);
    }

    [PostgresFact]
    public async Task The_system_administrator_is_refused_even_though_the_role_configures_every_section()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);

        // ViewAllWithoutMembershipId is a user of the System Administrator role, which holds Sections.ConfigureAll.
        await using (var readDb = fixture.CreateDbContext(_time))
        {
            var read = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Settings(readDb).GetAsync(s.SectionId, s.ViewAllWithoutMembershipId));
            Assert.Equal("Review.ConfigureRequired", read.Code);
        }
        await using (var writeDb = fixture.CreateDbContext(_time))
        {
            var write = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                Settings(writeDb).SetNearExpiryDaysAsync(s.SectionId, 10, null, s.ViewAllWithoutMembershipId));
            Assert.Equal("Review.ConfigureRequired", write.Code);
        }

        Assert.Null(await RowAsync(s.SectionId));
    }

    [PostgresFact]
    public async Task Reviewer_and_analyst_members_of_the_section_are_refused()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);

        foreach (var user in new[] { s.ReviewerId, s.AnalystId })
        {
            await using var actDb = fixture.CreateDbContext(_time);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 10, null, user));
        }

        Assert.Null(await RowAsync(s.SectionId));
    }

    // ---- effect on the exception list ----

    [PostgresFact]
    public async Task Setting_the_window_empty_turns_near_expiry_off_and_the_next_compute_shows_none()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var head = await UserOfRoleAsync(RoleType.SectionHead, s.SectionId, "head");
        // A medium lot that expires on 1 December (lab date), used on 26 November: five days before its expiry.
        var used = new DateTime(2026, 11, 26, 12, 0, 0, DateTimeKind.Utc);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order, lotExpiry: new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc));
        var incubator = await s.AddEquipmentAsync(new DateTime(2031, 12, 31, 0, 0, 0, DateTimeKind.Utc));
        await s.AddIncubationAsync(order, used, null, mediaId: lot, incubatorId: incubator);

        async Task<IReadOnlyList<ReviewException>> ComputeAsync()
        {
            await using var actDb = fixture.CreateDbContext();
            return await ReviewExceptionScenario.CreateFullService(actDb).ComputeAsync(s.SampleId, s.SectionId);
        }

        Assert.Empty(await ComputeAsync());

        ReviewSettingsDto on;
        await using (var actDb = fixture.CreateDbContext(_time))
            on = await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, 10, null, head);
        Assert.Equal(ReviewExceptionKind.NearExpiryAtUse, Assert.Single(await ComputeAsync()).Kind);

        ReviewSettingsDto off;
        await using (var actDb = fixture.CreateDbContext(_time))
            off = await Settings(actDb).SetNearExpiryDaysAsync(s.SectionId, null, on.Version, head);

        Assert.Null(off.NearExpiryDays);
        Assert.Null((await RowAsync(s.SectionId))!.NearExpiryDays);
        Assert.Empty(await ComputeAsync());
        await using var assertDb = fixture.CreateDbContext();
        var audit = await assertDb.AuditLogs.AsNoTracking().OrderByDescending(a => a.Id).FirstAsync(a =>
            a.EntityName == nameof(ReviewSectionSetting) && a.Action == "Update");
        Assert.Equal("Turned the review near-expiry window off.", audit.Reason);
        Assert.Equal(head, audit.UserId);
    }

    // ---- queue counts ----

    [PostgresFact]
    public async Task Section_list_follows_configurable_scope_and_requires_review_configure()
    {
        var scenario = await ReviewExceptionScenario.CreateAsync(fixture);
        var restricted = await UserOfRoleAsync(RoleType.SectionHead, scenario.SectionId, "restricted");
        var unrestricted = await UserOfRoleAsync(RoleType.SectionHead, null, "all", await HeadWithConfigureAllRoleAsync());
        var refused = await UserOfRoleAsync(RoleType.SystemAdministrator, null, "admin");
        var retired = await ReviewExceptionScenario.CreateAsync(fixture);
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var section = await arrangeDb.DocumentSections.SingleAsync(s => s.Id == retired.SectionId);
            section.IsActive = false;
            await arrangeDb.SaveChangesAsync();
        }

        await using var actDb = fixture.CreateDbContext();
        var service = Settings(actDb);
        var assigned = await service.GetSectionsAsync(restricted);
        Assert.Equal(scenario.SectionId, Assert.Single(assigned).SectionId);
        var all = await service.GetSectionsAsync(unrestricted);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.GetSectionsAsync(refused));

        await using var assertDb = fixture.CreateDbContext();
        var expected = await assertDb.DocumentSections.AsNoTracking().Where(s => s.IsActive).OrderBy(s => s.Name).ThenBy(s => s.Id)
            .Select(s => new ConfigurableReviewSectionDto(s.Id, s.Name)).ToListAsync();
        Assert.Equal(expected, all);
        Assert.DoesNotContain(all, s => s.SectionId == retired.SectionId);
    }

    [PostgresFact]
    public async Task Section_head_queue_row_counts_its_exceptions_per_group_and_a_clean_row_counts_zero()
    {
        var dirty = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await dirty.AddOrderAsync();
        await dirty.AddAuditAsync(order, "Plate recounted after recheck");            // Values
        await dirty.AddReturnAsync(order, "Recount the plates");                       // Results and history
        var clean = await ReviewExceptionScenario.CreateAsync(fixture);
        await clean.AddOrderAsync();

        SectionHeadDashboardDto queue;
        await using (var actDb = fixture.CreateDbContext())
        {
            var dashboard = new DashboardService(actDb, new KpiService(actDb, _time), _time, ReviewExceptionScenario.CreateFullService(actDb));
            queue = await dashboard.GetSectionHeadDashboardAsync(new[] { dirty.SectionId, clean.SectionId });
        }

        var dirtyRow = Assert.Single(queue.ReviewQueueItems, r => r.SampleId == dirty.SampleId);
        Assert.Equal(2, dirtyRow.ExceptionCount);
        Assert.Equal(
            new[] { ("Values", 1), ("ResultsHistory", 1) },
            dirtyRow.ExceptionGroups.Select(g => (g.Group, g.Count)));

        var cleanRow = Assert.Single(queue.ReviewQueueItems, r => r.SampleId == clean.SampleId);
        Assert.Equal(0, cleanRow.ExceptionCount);
        Assert.Empty(cleanRow.ExceptionGroups);
    }

    [PostgresFact]
    public async Task Queue_row_counts_its_exceptions_per_group_and_a_clean_row_counts_zero()
    {
        var dirty = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await dirty.AddOrderAsync();
        await dirty.AddAuditAsync(order, "Plate recounted after recheck");            // Values
        await dirty.AddReturnAsync(order, "Recount the plates");                       // Results and history
        var clean = await ReviewExceptionScenario.CreateAsync(fixture);
        await clean.AddOrderAsync();

        ReviewerDashboardDto queue;
        await using (var actDb = fixture.CreateDbContext())
        {
            var dashboard = new DashboardService(actDb, new KpiService(actDb, _time), _time, ReviewExceptionScenario.CreateFullService(actDb));
            queue = await dashboard.GetReviewerDashboardAsync(dirty.ReviewerId, new[] { dirty.SectionId, clean.SectionId });
        }

        var dirtyRow = Assert.Single(queue.ReviewQueue, r => r.SampleId == dirty.SampleId);
        Assert.Equal(2, dirtyRow.ExceptionCount);
        Assert.Equal(
            new[] { ("Values", 1), ("ResultsHistory", 1) },
            dirtyRow.ExceptionGroups.Select(g => (g.Group, g.Count)));

        var cleanRow = Assert.Single(queue.ReviewQueue, r => r.SampleId == clean.SampleId);
        Assert.Equal(0, cleanRow.ExceptionCount);
        Assert.Empty(cleanRow.ExceptionGroups);
    }

    [PostgresFact]
    public async Task Queue_counts_come_from_the_review_exception_service_for_the_rows_own_section()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var inA = await s.AddOrderAsync();
        var inB = await s.AddOrderAsync(sectionId: s.OtherSectionId);
        await s.AddAuditAsync(inA, "Reason in section A");
        await s.AddAuditAsync(inB, "Reason in section B one");
        await s.AddAuditAsync(inB, "Reason in section B two");

        ReviewerDashboardDto queue;
        await using (var actDb = fixture.CreateDbContext())
        {
            var dashboard = new DashboardService(actDb, new KpiService(actDb, _time), _time, ReviewExceptionScenario.CreateFullService(actDb));
            queue = await dashboard.GetReviewerDashboardAsync(s.ReviewerId, new[] { s.SectionId, s.OtherSectionId });
        }

        Assert.Equal(1, Assert.Single(queue.ReviewQueue, r => r.SectionId == s.SectionId).ExceptionCount);
        Assert.Equal(2, Assert.Single(queue.ReviewQueue, r => r.SectionId == s.OtherSectionId).ExceptionCount);
    }

    // ---- paging ----

    // Thirty queued rows, the oldest first in the default queue order, each with one reasoned audit entry.
    private async Task<List<ReviewExceptionScenario>> ThirtyQueuedRowsAsync()
    {
        var rows = new List<ReviewExceptionScenario>();
        for (var i = 0; i < 30; i++)
        {
            var s = await ReviewExceptionScenario.CreateAsync(fixture);
            var order = await s.AddOrderAsync();
            await s.AddAuditAsync(order, $"Reason {i}");
            // Row i is i hours older than row 0, so the queue order (oldest first) is fixed.
            await using var db = fixture.CreateDbContext();
            await db.Samples.Where(x => x.Id == s.SampleId)
                .ExecuteUpdateAsync(x => x.SetProperty(p => p.ReceivedAt, Now.AddHours(-6 - i)));
            rows.Add(s);
        }
        return rows;
    }

    private async Task<(ReviewerDashboardDto Dashboard, List<(int SampleId, int SectionId)> Computed)> QueueAsync(
        List<ReviewExceptionScenario> rows, int page, int pageSize)
    {
        var recorder = new RecordingExceptionService();
        await using var actDb = fixture.CreateDbContext();
        recorder.Inner = ReviewExceptionScenario.CreateFullService(actDb);
        var dashboard = new DashboardService(actDb, new KpiService(actDb, _time), _time, recorder);
        var result = await dashboard.GetReviewerDashboardAsync(rows[0].ReviewerId, rows.Select(r => r.SectionId).ToArray(), page, pageSize);
        return (result, recorder.Computed);
    }

    private sealed class RecordingExceptionService : IReviewExceptionService
    {
        public IReviewExceptionService Inner { get; set; } = null!;
        public List<(int SampleId, int SectionId)> Computed { get; } = [];

        public Task<IReadOnlyList<ReviewException>> GetForReviewerAsync(int sampleId, int sectionId, int userId, CancellationToken ct = default) =>
            Inner.GetForReviewerAsync(sampleId, sectionId, userId, ct);

        public Task<IReadOnlyList<ReviewException>> ComputeAsync(int sampleId, int sectionId, CancellationToken ct = default)
        {
            Computed.Add((sampleId, sectionId));
            return Inner.ComputeAsync(sampleId, sectionId, ct);
        }
    }

    [PostgresFact]
    public async Task Queue_is_paged_in_default_order_with_the_total_and_counts_only_for_the_page_rows()
    {
        var rows = await ThirtyQueuedRowsAsync();
        var oldestFirst = Enumerable.Range(0, 30).Reverse().Select(i => rows[i].SampleId).ToList();

        var (first, firstComputed) = await QueueAsync(rows, 1, 25);
        var (second, secondComputed) = await QueueAsync(rows, 2, 25);
        var (beyond, beyondComputed) = await QueueAsync(rows, 3, 25);

        Assert.Equal(oldestFirst.Take(25), first.ReviewQueue.Select(r => r.SampleId));
        Assert.Equal(oldestFirst.Skip(25), second.ReviewQueue.Select(r => r.SampleId));
        Assert.Empty(beyond.ReviewQueue);
        Assert.All(new[] { first, second, beyond }, d => Assert.Equal(30, d.ReviewQueueTotalCount));
        Assert.All(new[] { first, second, beyond }, d => Assert.Equal(30, d.PendingReviewCount));
        Assert.Equal((1, 25), (first.ReviewQueuePage, first.ReviewQueuePageSize));
        Assert.Equal((2, 25), (second.ReviewQueuePage, second.ReviewQueuePageSize));
        // Counts were computed for the rows of the page and for no other row.
        Assert.Equal(first.ReviewQueue.Select(r => r.SampleId).Order(), firstComputed.Select(c => c.SampleId).Order());
        Assert.Equal(second.ReviewQueue.Select(r => r.SampleId).Order(), secondComputed.Select(c => c.SampleId).Order());
        Assert.Empty(beyondComputed);
        Assert.All(first.ReviewQueue.Concat(second.ReviewQueue), r => Assert.Equal(1, r.ExceptionCount));
    }

    [PostgresFact]
    public async Task Queue_page_size_is_capped_at_100_a_missing_size_is_the_default_and_the_page_is_at_least_1()
    {
        var rows = await ThirtyQueuedRowsAsync();

        var (huge, hugeComputed) = await QueueAsync(rows, 1, 100000);
        var (zero, zeroComputed) = await QueueAsync(rows, 0, 0);
        var (negative, _) = await QueueAsync(rows, -4, -5);
        var (one, oneComputed) = await QueueAsync(rows, 1, 1);
        var (defaults, _) = await QueueAsync(rows, 1, DashboardService.DefaultQueuePageSize);

        Assert.Equal(100, huge.ReviewQueuePageSize);
        Assert.Equal(30, huge.ReviewQueue.Count);
        Assert.Equal(30, hugeComputed.Count);
        // Paging.Normalize, the shared rule: a size of 0 or less means the default, never an empty page.
        Assert.Equal((1, 25), (zero.ReviewQueuePage, zero.ReviewQueuePageSize));
        Assert.Equal(25, zero.ReviewQueue.Count);
        Assert.Equal(25, zeroComputed.Count);
        Assert.Equal((1, 25), (negative.ReviewQueuePage, negative.ReviewQueuePageSize));
        Assert.Equal(1, one.ReviewQueuePageSize);
        Assert.Single(one.ReviewQueue);
        Assert.Single(oneComputed);
        Assert.Equal(25, defaults.ReviewQueue.Count);
        Assert.Equal(30, zero.ReviewQueueTotalCount);
    }
}
