using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Tests.UnitTests;
using MicroLIMS.Tests.WorkflowTests;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.SopRevisionCapturePointsPostgresTests;

namespace MicroLIMS.Tests.IntegrationTests;

// G79: the incubation steps shared with count tests are refused on a closed test too. Each case runs its step on an
// open test first, so a refusal can only come from the closed status.
[Collection("PostgresDatabaseCollection")]
public sealed class ClosedTestCountStepPostgresTests(PostgresTestFixture fixture)
{
    private static readonly ApprovalStatus[] Closed = [ApprovalStatus.Voided, ApprovalStatus.Cancelled];
    private static readonly DateTimeOffset CapturedAt = new(2037, 2, 3, 4, 5, 6, TimeSpan.Zero);
    private readonly SopRevisionCapturePointsPostgresTests _seed = new(fixture);

    private TestWorkflowEngine Engine(MicroLimsDbContext db) => TestServiceFactory.TestWorkflow(db,
        sopCapture: new SopRevisionCapture(db, new ItemSopResolver(db), new FixedTimeProvider(CapturedAt)));

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Starting_the_incubation_of_a_count_test_is_refused()
    {
        var open = await NewAsync();
        await StartAsync(open);
        await using (var check = fixture.CreateDbContext())
            Assert.Single(await check.Incubations.AsNoTracking().Where(i => i.TestOrderId == open.Count.OrderId).ToListAsync());

        foreach (var status in Closed)
        {
            var c = await NewAsync();
            await CloseAsync(c.Count.OrderId, status);
            await RefusedAsync(c, status, () => StartAsync(c));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-005")]
    public async Task Recording_the_result_of_a_count_test_is_refused()
    {
        var open = await NewAsync(started: true);
        await RecordAsync(open);
        await using (var check = fixture.CreateDbContext())
            Assert.True(await check.CountTestReadings.AsNoTracking().AnyAsync(r => r.TestOrderId == open.Count.OrderId));

        foreach (var status in Closed)
        {
            var c = await NewAsync(started: true);
            await CloseAsync(c.Count.OrderId, status);
            await RefusedAsync(c, status, () => RecordAsync(c));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-009")]
    public async Task Overriding_the_minimum_duration_of_a_closed_test_is_refused()
    {
        var open = await NewAsync(started: true);
        await using (var act = Act()) await Engine(act).OverrideMinimumDurationAsync(open.Count.OrderId, open.Ctx.UserId);
        await using (var check = fixture.CreateDbContext())
            Assert.Equal(open.Ctx.UserId, (await check.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == open.Count.OrderId)).MinimumDurationOverriddenByUserId);

        foreach (var status in Closed)
        {
            var c = await NewAsync(started: true);
            await CloseAsync(c.Count.OrderId, status);
            await RefusedAsync(c, status, async () =>
            {
                await using var act = Act();
                await Engine(act).OverrideMinimumDurationAsync(c.Count.OrderId, c.Ctx.UserId);
            });
            await using var check = fixture.CreateDbContext();
            Assert.Null((await check.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == c.Count.OrderId)).MinimumDurationOverriddenByUserId);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task A_step_on_a_test_replaced_by_a_retest_is_refused()
    {
        var c = await NewAsync();
        await using (var db = fixture.CreateDbContext())
            await db.TestOrders.Where(o => o.Id == c.Count.OrderId).ExecuteUpdateAsync(set => set.SetProperty(o => o.IsSuperseded, true));
        var before = await SnapshotAsync(c.Count.OrderId);

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(c));

        Assert.Equal(MessageCodes.TestReplacedByRetest, error.Code);
        Assert.Equal(before, await SnapshotAsync(c.Count.OrderId));
    }

    private sealed record Scene(Ctx Ctx, Count Count);

    private async Task<Scene> NewAsync(bool started = false)
    {
        // Its own laboratory: other classes switch the competency gate on for the shared one.
        var ctx = await _seed.WithOwnSectionAsync(await _seed.NewScenarioAsync());
        var scene = new Scene(ctx, await _seed.AddCountOrderAsync(ctx));
        if (!started) return scene;
        await StartAsync(scene);
        await using var db = fixture.CreateDbContext();
        await IncubationTestClock.ElapseOpenIncubationsAsync(db, scene.Count.OrderId);
        return scene;
    }

    private async Task StartAsync(Scene c)
    {
        await using var act = Act();
        await Engine(act).SelectMediaAsync(c.Count.OrderId, c.Count.StepName, c.Count.MediaId, c.Count.IncubatorId, c.Ctx.UserId);
    }

    private async Task RecordAsync(Scene c)
    {
        await using var act = Act();
        await Engine(act).RecordResultAsync(c.Count.OrderId, c.Count.StepName, new CountTestPayload(["12", "14"], 1), c.Ctx.UserId);
    }

    private async Task RefusedAsync(Scene c, ApprovalStatus status, Func<Task> step)
    {
        var before = await SnapshotAsync(c.Count.OrderId);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(step);
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(status.ToString(), error.Parameters!["status"]);
        Assert.Equal(before, await SnapshotAsync(c.Count.OrderId));
    }

    private MicroLimsDbContext Act()
    {
        var db = fixture.CreateDbContext();
        db.CurrentUserId = fixture.SeededUserId;
        return db;
    }

    private async Task CloseAsync(int orderId, ApprovalStatus status)
    {
        await using var db = fixture.CreateDbContext();
        await db.TestOrders.Where(o => o.Id == orderId).ExecuteUpdateAsync(set => set.SetProperty(o => o.Status, status));
    }

    // Everything a step could write for the test, including the SOP capture and the audit rows.
    private async Task<string> SnapshotAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
        var incubations = await db.Incubations.AsNoTracking().Where(i => i.TestOrderId == orderId).OrderBy(i => i.Id)
            .Select(i => $"{i.Id}:{i.CompletedAt}:{i.MinimumDurationOverriddenByUserId}").ToListAsync();
        var readings = await db.CountTestReadings.AsNoTracking().CountAsync(r => r.TestOrderId == orderId);
        var results = await db.Results.AsNoTracking().CountAsync(r => r.TestOrderId == orderId);
        var histories = await db.WorkflowHistories.AsNoTracking().CountAsync(h => h.TestOrderId == orderId);
        var audits = await db.AuditLogs.AsNoTracking().CountAsync();
        return string.Join('|', order.Status, order.CurrentStep, order.SopCaptureStatus, string.Join(',', incubations), readings, results, histories, audits);
    }
}
