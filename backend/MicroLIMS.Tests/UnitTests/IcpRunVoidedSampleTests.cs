using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using static MicroLIMS.Tests.UnitTests.IcpRunSampleTests;

namespace MicroLIMS.Tests.UnitTests;

// G88: one ICP run holds two samples and one of them is voided. The voided sample's row is read only; the run itself
// and the other row go on, and the run can still be completed. PostgreSQL, own database, separate contexts for
// arrange, act and assert (CLAUDE.md 4.1 / 4.3).
public class IcpRunVoidedSampleTests
{
    private sealed record World(IcpRunServiceTests.Scenario S, Fixture F, int RunId, int LiveRow, int VoidedRow, int VoidedSampleId);

    private static async Task<World> ArrangeAsync(PostgresTestFixture pg)
    {
        var arrange = pg.CreateDbContext();
        arrange.CurrentUserId = 1;
        var s = await IcpRunServiceTests.SeedAsync(arrange);
        var f = await SeedFixtureAsync(s);
        var live = await AddOrderAsync(f);
        var voided = await AddOrderAsync(f);
        var run = await ConfirmedRunAsync(s);
        run = await s.Service.AssignSamplesAsync(run.Id,
            new AssignIcpSamplesRequest(new List<int> { live.Id, voided.Id }, Password, null), s.UserId, null);
        return new(s, f, run.Id, run.Samples.Single(x => x.TestOrderId == live.Id).Id,
            run.Samples.Single(x => x.TestOrderId == voided.Id).Id, voided.SampleId);
    }

    // The same scenario on a new context: the service and the fixture's database are the only things that change.
    private static Fixture OnNew(World w, MicroLimsDbContext db, MicroLIMS.Application.Abstractions.Storage.IFileStorageService? storage = null)
    {
        db.CurrentUserId = w.S.UserId;
        var s = new IcpRunServiceTests.Scenario
        {
            Db = db, Section = w.S.Section, UserId = w.S.UserId, Equipment = w.S.Equipment, CalLot = w.S.CalLot,
            Service = TestServiceFactory.IcpRun(db, storage: storage, clock: IcpRunServiceTests.NewClock()),
        };
        return new Fixture { S = s, Definition = w.F.Definition, Item = w.F.Item, ZnId = w.F.ZnId, CaId = w.F.CaId };
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-012")]
    public async Task A_voided_sample_row_is_locked_and_the_run_and_the_other_row_go_on()
    {
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeAsync(pg);

        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            await TestServiceFactory.SampleCorrection(act).VoidAsync(w.VoidedSampleId, "Received in error", Password, w.S.UserId, null);
        }

        await using (var act = pg.CreateDbContext())
        {
            var f = OnNew(w, act);
            var entry = await Assert.ThrowsAsync<BusinessRuleException>(() => SaveAsync(f, w.VoidedRow, 0.5m, (w.F.ZnId, 10m)));
            Assert.Equal(MessageCodes.SampleClosedForChanges, entry.Code);
        }
        await using (var act = pg.CreateDbContext())
        {
            var f = OnNew(w, act);
            var removal = await Assert.ThrowsAsync<BusinessRuleException>(() => f.S.Service.RemoveSampleAsync(w.RunId, w.VoidedRow, "Not tested", w.S.UserId));
            Assert.Equal(MessageCodes.SampleClosedForChanges, removal.Code);
        }
        await using (var assert = pg.CreateDbContext())
            Assert.Equal(IcpRunSampleStatus.Assigned, (await assert.IcpRunSamples.AsNoTracking().SingleAsync(x => x.Id == w.VoidedRow)).Status);

        // the other row goes on
        await using (var act = pg.CreateDbContext())
            await SaveAsync(OnNew(w, act), w.LiveRow, 0.5m, (w.F.ZnId, 10m));
        await using (var assert = pg.CreateDbContext())
            Assert.NotEmpty(await assert.IcpSampleConcentrations.AsNoTracking().Where(c => c.IcpRunSampleId == w.LiveRow).ToListAsync());

        // and the run completes: the voided row cannot be submitted or removed, so it must not block the run
        await using (var act = pg.CreateDbContext())
            await OnNew(w, act).S.Service.RemoveSampleAsync(w.RunId, w.LiveRow, "Not tested", w.S.UserId);
        await using (var act = pg.CreateDbContext())
        {
            var done = await OnNew(w, act).S.Service.CompleteRunAsync(w.RunId, w.S.UserId);
            Assert.Equal(IcpRunStatus.Completed, done.Status);
        }
        await using (var assert = pg.CreateDbContext())
        {
            Assert.Equal(IcpRunStatus.Completed, (await assert.IcpRuns.AsNoTracking().SingleAsync(r => r.Id == w.RunId)).Status);
            Assert.Equal(IcpRunSampleStatus.Assigned, (await assert.IcpRunSamples.AsNoTracking().SingleAsync(x => x.Id == w.VoidedRow)).Status);
        }
    }

    // S3 (G88): an evidence upload stores its file between two saves; a void must not commit between them and leave a "pending" record.
    [PostgresFact]
    [Trait("Requirement", "FS-INS-012")]
    public async Task EvidenceUpload_RacingAVoid_WaitsForTheUpload_AndLeavesNoPendingRecord()
    {
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeAsync(pg);
        var storage = new VoidingStorage(pg, w.VoidedSampleId, new InMemoryFileStorageService());

        int evidenceId;
        await using (var act = pg.CreateDbContext())
        {
            var f = OnNew(w, act, storage);
            var dto = await f.S.Service.UploadEvidenceAsync(w.RunId, w.VoidedRow, IcpEvidenceContext.Sample, IcpEvidenceKind.SampleReport,
                "sample.pdf", "application/pdf", new MemoryStream([0x25, 0x50, 0x44, 0x46, 0x2D]), w.S.UserId);
            evidenceId = dto.Id;
        }
        Assert.True(await storage.VoidFinished.WaitAsync(TimeSpan.FromSeconds(60)));

        await using var assert = pg.CreateDbContext();
        Assert.NotEqual("pending", (await assert.IcpEvidences.AsNoTracking().SingleAsync(e => e.Id == evidenceId)).FilePath);
        Assert.Equal(SampleStatus.Voided, await assert.Samples.AsNoTracking().Where(x => x.Id == w.VoidedSampleId).Select(x => x.Status).SingleAsync());
    }

    // G88: the weight provenance is an owned value; changing only it is a write to its run row, so to the sample.
    [PostgresFact]
    [Trait("Requirement", "FS-INS-012")]
    public async Task OnlyTheOwnedWeightProvenanceOfARow_CannotChange_OnAVoidedSample()
    {
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeAsync(pg);
        await using (var arrange = pg.CreateDbContext())
        {
            arrange.CurrentUserId = w.S.UserId;
            var row = await arrange.IcpRunSamples.SingleAsync(x => x.Id == w.VoidedRow);
            row.WeightProvenance = new MicroLIMS.Domain.ValueObjects.ValueProvenance { Source = ValueSource.Manual, ManualReason = "first" };
            await arrange.SaveChangesAsync();
        }
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            await TestServiceFactory.SampleCorrection(act).VoidAsync(w.VoidedSampleId, "Received in error", Password, w.S.UserId, null);
        }

        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var row = await act.IcpRunSamples.SingleAsync(x => x.Id == w.VoidedRow);
            row.WeightProvenance!.ManualReason = "second";
            act.ChangeTracker.DetectChanges();
            Assert.Equal(EntityState.Unchanged, act.Entry(row).State);
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync());
            Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        }

        await using var assert = pg.CreateDbContext();
        Assert.Equal("first", (await assert.IcpRunSamples.AsNoTracking().SingleAsync(x => x.Id == w.VoidedRow)).WeightProvenance!.ManualReason);
    }
}
