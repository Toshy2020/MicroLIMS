using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The receiving register's list query. Postgres-backed because every filter, count and sort runs as
// SQL. The test database is shared, so every query searches for the token of the samples it owns.
[Collection("PostgresDatabaseCollection")]
public class ReceivingRegisterQueryPostgresTests
{
    private const string ItemBased = "FinishedProduct,RawMaterial,PackagingMaterial";
    private readonly PostgresTestFixture _fixture;

    public ReceivingRegisterQueryPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    // Received: micro test. Mixed: both labs, Physicochemical already under review. Review: micro, under review.
    // Approved: micro, approved, OOS chain. Retest: the retest of Approved. Fp: Physicochemical only, under
    // approval. Water: a category the register does not list.
    private sealed record World(
        string Token, int Micro, int Fp, int MicroUser, int FpUser, string FpName,
        Sample Received, Sample Mixed, Sample Review, Sample Approved, Sample Retest, Sample FpOnly, Sample Water);

    private async Task<World> SeedAsync()
    {
        var token = "RG" + Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        await using var db = _fixture.CreateDbContext();
        var micro = await db.DocumentSections.AsNoTracking().SingleAsync(s => s.Code == "MICRO");
        var fp = await db.DocumentSections.AsNoTracking().SingleAsync(s => s.Code == "FP");
        var cause = await db.CausesOfTesting.AsNoTracking().OrderBy(c => c.Id).FirstAsync();
        var item = new Item { Code = token, Name = $"Item {token}", Category = SampleCategory.RawMaterial, IsActive = true };
        db.Items.Add(item);

        async Task<int> MemberAsync(DocumentSection section, string name)
        {
            var role = new Role { Type = RoleType.SectionHead, Name = $"{name}-{token}", IsActive = true };
            var user = new User { FullName = $"{name} {token}", Username = $"{name}{token}".ToLowerInvariant(), Role = role, PasswordHash = "x", IsActive = true };
            db.Users.Add(user);
            await db.SaveChangesAsync();
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = section.DepartmentId, SectionId = section.Id });
            await db.SaveChangesAsync();
            return user.Id;
        }

        var microUser = await MemberAsync(micro, "Alpha");
        var fpUser = await MemberAsync(fp, "Beta");

        var day = new DateTime(2026, 3, 1, 8, 0, 0, DateTimeKind.Utc);
        var next = 0;
        Sample New(string suffix, SampleStatus status, SampleCategory category, params (int Section, int? Analyst)[] tests)
        {
            var sample = new Sample
            {
                ReferenceNumber = $"{token}-{suffix}", Category = category, Item = item, Status = status,
                CauseOfTestingId = cause.Id, SampledBy = "Sampler", BatchNumber = $"B{suffix}{token}", ControlNumber = $"C{suffix}{token}",
                ReceivedByUserId = _fixture.SeededUserId, ReceivedAt = day.AddHours(next++),
                TestOrders = tests.Select((x, i) => new TestOrder { TestCode = $"T{i}{token}", SectionId = x.Section, AssignedAnalystId = x.Analyst }).ToList()
            };
            db.Samples.Add(sample);
            return sample;
        }

        var received = New("1", SampleStatus.Received, SampleCategory.RawMaterial, (micro.Id, null));
        var mixed = New("2", SampleStatus.InTesting, SampleCategory.FinishedProduct, (micro.Id, null), (fp.Id, fpUser));
        mixed.SectionSignoffs.Add(new SampleSectionSignoff { SectionId = fp.Id, Status = SectionSignoffStatus.UnderReview });
        var review = New("3", SampleStatus.UnderReview, SampleCategory.PackagingMaterial, (micro.Id, microUser));
        var approved = New("4", SampleStatus.Approved, SampleCategory.RawMaterial, (micro.Id, null));
        approved.OosGroupCode = $"OOS{token}";
        var retest = New("5", SampleStatus.Received, SampleCategory.RawMaterial, (micro.Id, null));
        retest.OriginSample = approved;
        var fpOnly = New("6", SampleStatus.UnderApproval, SampleCategory.RawMaterial, (fp.Id, null));
        var water = New("7", SampleStatus.Received, SampleCategory.Water, (micro.Id, null));
        await db.SaveChangesAsync();

        return new World(token, micro.Id, fp.Id, microUser, fpUser, fp.Name,
            received, mixed, review, approved, retest, fpOnly, water);
    }

    private static TestingWorkspaceFilterDto Register(World w) =>
        new() { Register = true, Categories = ItemBased, Search = w.Token, PageSize = 100 };

    private async Task<SamplePageDto> QueryAsync(TestingWorkspaceFilterDto filter, int? userId)
    {
        await using var db = _fixture.CreateDbContext();
        return await new TestingWorkspaceService(db, new UserSectionScopeService(db)).GetActiveSamplesAsync(filter, userId);
    }

    private static int[] Ids(SamplePageDto page) => page.Items.Select(i => i.SampleId).OrderBy(id => id).ToArray();

    private static int[] Ids(params Sample[] samples) => samples.Select(s => s.Id).OrderBy(id => id).ToArray();

    private static (int All, int Received, int InTesting, int UnderReview, int UnderApproval, int Approved) Counts(SamplePageDto page)
    {
        var c = Assert.IsType<RegisterStatusCountsDto>(page.StatusCounts);
        return (c.All, c.Received, c.InTesting, c.UnderReview, c.UnderApproval, c.Approved);
    }

    [PostgresFact]
    public async Task Scope_ALaboratoryNeitherSeesNorCountsAnothersSample()
    {
        var w = await SeedAsync();

        var micro = await QueryAsync(Register(w), w.MicroUser);
        Assert.Equal(Ids(w.Received, w.Mixed, w.Review, w.Approved, w.Retest), Ids(micro));
        Assert.Equal((5, 2, 1, 1, 0, 1), Counts(micro));
        Assert.Equal(5, micro.MatchingCount);
        Assert.All(micro.Items.SelectMany(i => i.AssignedTests), t => Assert.Equal(w.Micro, t.SectionId));

        // The Physicochemical member sees its own stage of the mixed sample.
        var fp = await QueryAsync(Register(w), w.FpUser);
        Assert.Equal(Ids(w.Mixed, w.FpOnly), Ids(fp));
        Assert.Equal((2, 0, 0, 1, 1, 0), Counts(fp));

        var all = await QueryAsync(Register(w), null);
        Assert.Equal(Ids(w.Received, w.Mixed, w.Review, w.Approved, w.Retest, w.FpOnly), Ids(all));
        Assert.Equal((6, 2, 1, 1, 1, 1), Counts(all));
    }

    [PostgresFact]
    public async Task Counts_CoverEveryPage_NotTheLoadedOne()
    {
        var w = await SeedAsync();
        var filter = Register(w);
        filter.PageSize = 2;

        var page = await QueryAsync(filter, w.MicroUser);

        Assert.Equal((5, 2, 1, 1, 0, 1), Counts(page));
        Assert.Equal(5, page.MatchingCount);
        Assert.Equal(4, page.TotalCount); // the retest travels with its original
    }

    [PostgresFact]
    public async Task StatusGroup_ListsExactlyTheRowsShowingThatStatus_ForEveryViewer()
    {
        var w = await SeedAsync();

        foreach (var viewer in new int?[] { w.MicroUser, w.FpUser, null })
        {
            var everything = await QueryAsync(Register(w), viewer);
            foreach (var status in new[] { "Received", "InTesting", "UnderReview", "UnderApproval", "Approved" })
            {
                var filter = Register(w);
                filter.StatusGroup = status;
                var group = await QueryAsync(filter, viewer);

                Assert.Equal(everything.Items.Where(i => i.Status == status).Select(i => i.SampleId).OrderBy(id => id), Ids(group));
                Assert.Equal(group.Items.Count, group.MatchingCount);
                // The tabs keep counting the whole set while one of them is open.
                Assert.Equal(Counts(everything), Counts(group));
            }
        }
    }

    [PostgresFact]
    public async Task Laboratory_KeepsOneLaboratorysSamples_WithoutNarrowingTheRow_AndNeverOutsideTheScope()
    {
        var w = await SeedAsync();
        var filter = Register(w);
        filter.LaboratoryId = w.Fp;

        var all = await QueryAsync(filter, null);
        Assert.Equal(Ids(w.Mixed, w.FpOnly), Ids(all));
        Assert.Equal((2, 0, 1, 0, 1, 0), Counts(all));
        Assert.Equal(2, all.Items.Single(i => i.SampleId == w.Mixed.Id).AssignedTests.Count);

        var outside = await QueryAsync(filter, w.MicroUser);
        Assert.Empty(outside.Items);
        Assert.Equal((0, 0, 0, 0, 0, 0), Counts(outside));

        filter.LaboratoryId = w.Micro;
        Assert.Equal(Ids(w.Received, w.Mixed, w.Review, w.Approved, w.Retest), Ids(await QueryAsync(filter, null)));
    }

    [PostgresFact]
    public async Task Categories_NarrowTheListAndTheCounts()
    {
        var w = await SeedAsync();

        var filter = Register(w);
        filter.Categories = "FinishedProduct,PackagingMaterial";
        var page = await QueryAsync(filter, null);
        Assert.Equal(Ids(w.Mixed, w.Review), Ids(page));
        Assert.Equal(2, page.StatusCounts!.All);

        filter.Categories = null;
        Assert.Contains(w.Water.Id, Ids(await QueryAsync(filter, null)));
    }

    [PostgresFact]
    public async Task Search_MatchesEachField_AndStaysInScope()
    {
        var w = await SeedAsync();

        async Task<int[]> FindAsync(string text, int? viewer = null)
        {
            var filter = Register(w);
            filter.Search = text;
            return Ids(await QueryAsync(filter, viewer));
        }

        Assert.Equal(Ids(w.Received), await FindAsync($"B1{w.Token}"));
        Assert.Equal(Ids(w.Review), await FindAsync($"C3{w.Token}".ToLowerInvariant()));
        Assert.Equal(Ids(w.Approved), await FindAsync($"OOS{w.Token}"));
        // The original's reference also finds its retest.
        Assert.Equal(Ids(w.Approved, w.Retest), await FindAsync($"{w.Token}-4"));
        Assert.Empty(await FindAsync($"B6{w.Token}", w.MicroUser));

        // The laboratory's name: other tests share the database, so only this test's rows are looked at.
        var filter = Register(w);
        filter.Search = w.FpName;
        filter.SortBy = "receivedAt";
        filter.SortDir = "desc";
        var named = Ids(await QueryAsync(filter, w.FpUser));
        Assert.Contains(w.Mixed.Id, named);
        Assert.DoesNotContain(w.Received.Id, Ids(await QueryAsync(filter, w.MicroUser)));
    }

    [PostgresFact]
    public async Task Paging_KeepsARetestWithItsOriginal_AndListsEverySampleOnce()
    {
        var w = await SeedAsync();
        var seen = new List<int>();
        var filter = Register(w);
        filter.PageSize = 1;
        filter.SortBy = "referenceNumber";
        filter.SortDir = "asc";

        for (var number = 1; number <= 5; number++)
        {
            filter.Page = number;
            var page = await QueryAsync(filter, null);
            Assert.Equal(5, page.TotalCount);
            if (page.Items[0].SampleId == w.Approved.Id)
                Assert.Equal(new[] { w.Approved.Id, w.Retest.Id }, page.Items.Select(i => i.SampleId));
            else
                Assert.Single(page.Items);
            seen.AddRange(page.Items.Select(i => i.SampleId));
        }

        Assert.Equal(Ids(w.Received, w.Mixed, w.Review, w.Approved, w.Retest, w.FpOnly), seen.OrderBy(id => id));

        // A retest whose original does not match stands as a row of its own.
        var alone = Register(w);
        alone.StatusGroup = "Received";
        var received = await QueryAsync(alone, null);
        Assert.Equal(Ids(w.Received, w.Retest), Ids(received));
        Assert.Equal(2, received.TotalCount);
    }

    [PostgresFact]
    public async Task PageSize_IsClampedTo100()
    {
        var w = await SeedAsync();
        var filter = Register(w);
        filter.PageSize = 100_000;

        Assert.Equal(100, (await QueryAsync(filter, null)).PageSize);
    }

    [PostgresFact]
    public async Task Sort_ByAssignedAnalyst_UsesTheNameInView()
    {
        var w = await SeedAsync();
        var filter = Register(w);
        filter.SortBy = "assignedTo";
        filter.SortDir = "asc";

        // Alpha (micro) then Beta (Physicochemical); unassigned rows after them.
        var all = await QueryAsync(filter, null);
        Assert.Equal(new[] { w.Review.Id, w.Mixed.Id }, all.Items.Take(2).Select(i => i.SampleId));

        // Out of scope the analyst is not in view, so the mixed sample sorts as unassigned.
        var micro = await QueryAsync(filter, w.MicroUser);
        Assert.Equal(new[] { w.Review.Id, w.Received.Id }, micro.Items.Take(2).Select(i => i.SampleId));
        Assert.Null(micro.Items.Single(i => i.SampleId == w.Mixed.Id).AssignedAnalystName);
    }

    [PostgresFact]
    public async Task WithoutRegister_TheListAnswersAsBefore()
    {
        var w = await SeedAsync();

        var page = await QueryAsync(new TestingWorkspaceFilterDto { Search = w.Token, PageSize = 100 }, null);

        Assert.Null(page.StatusCounts);
        Assert.Equal(7, page.TotalCount);
        Assert.Equal(7, page.MatchingCount);
        // The OOS code is a register search field only.
        Assert.Empty((await QueryAsync(new TestingWorkspaceFilterDto { Search = $"OOS{w.Token}" }, null)).Items);
    }
}
