using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// G88: one HPLC run holds two samples and one of them is voided. The voided sample's row is read only; the run itself
// and the other row go on, and the run can still be completed. PostgreSQL, own database, separate contexts for
// arrange, act and assert (CLAUDE.md 4.1 / 4.3).
public partial class HplcRunServiceTests
{
    private sealed record VoidedRunWorld(Scenario S, AssayFixture F, int RunId, int LiveRow, int VoidedRow, int VoidedSampleId, int LiveOrderId);

    private static async Task<VoidedRunWorld> ArrangeVoidedRunAsync(PostgresTestFixture pg)
    {
        var (_, clock) = NewClock(SepFirst);
        await using var arrange = pg.CreateDbContext();
        arrange.CurrentUserId = 1;
        var s = await SeedScenarioAsync(arrange, clock);
        var f = await SeedAssayAsync(arrange, s);
        var live = await AddAssayOrderAsync(arrange, s, f, batch: "B-LIVE");
        var voided = await AddAssayOrderAsync(arrange, s, f, batch: "B-VOID");
        var (service, run) = await StartPassedRunAsync(arrange, clock, s);
        var assigned = await service.AssignSamplesAsync(run.Id, new List<int> { live.Id, voided.Id }, s.UserId);
        return new(s, f, run.Id, assigned.Samples.Single(x => x.TestOrderId == live.Id).Id,
            assigned.Samples.Single(x => x.TestOrderId == voided.Id).Id, voided.SampleId, live.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-005")]
    public async Task VoidedSample_RowIsLocked_AndTheRunAndTheOtherRowGoOn()
    {
        var (_, clock) = NewClock(SepFirst);
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeVoidedRunAsync(pg);

        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            await TestServiceFactory.SampleCorrection(act).VoidAsync(w.VoidedSampleId, "Received in error", Password, w.S.UserId, null);
        }

        // the screen is told which row is voided, so it can show the reason and still offer "Complete run"
        await using (var read = pg.CreateDbContext())
        {
            read.CurrentUserId = w.S.UserId;
            var run = await TestServiceFactory.HplcRun(read, clock: clock).GetRunAsync(w.RunId, w.S.UserId);
            Assert.True(run.Samples.Single(x => x.Id == w.VoidedRow).SampleVoided);
            Assert.False(run.Samples.Single(x => x.Id == w.LiveRow).SampleVoided);
        }

        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var entry = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.HplcRun(act, clock: clock)
                .SaveReplicatesAsync(w.VoidedRow, Replicates(w.F.Analyte.Id, (50m, 1000m), (50m, 1000m)), w.S.UserId));
            Assert.Equal(MessageCodes.SampleClosedForChanges, entry.Code);
        }
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var removal = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.HplcRun(act, clock: clock)
                .RemoveSampleAsync(w.RunId, w.VoidedRow, "Not tested", w.S.UserId));
            Assert.Equal(MessageCodes.SampleClosedForChanges, removal.Code);
        }
        await using (var assert = pg.CreateDbContext())
        {
            Assert.Equal(HplcRunSampleStatus.Assigned, (await assert.HplcRunSamples.AsNoTracking().SingleAsync(x => x.Id == w.VoidedRow)).Status);
            Assert.Empty(await assert.HplcSampleReplicates.AsNoTracking().Where(r => r.HplcRunSampleId == w.VoidedRow).ToListAsync());
        }

        // the other row goes on
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            await TestServiceFactory.HplcRun(act, clock: clock)
                .SaveReplicatesAsync(w.LiveRow, Replicates(w.F.Analyte.Id, (50m, 1000m), (50m, 1000m)), w.S.UserId);
        }
        await using (var assert = pg.CreateDbContext())
            Assert.Equal(2, await assert.HplcSampleReplicates.AsNoTracking().CountAsync(r => r.HplcRunSampleId == w.LiveRow));

        // and the run completes: the voided row can be neither submitted nor removed, so it must not block the run
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            await TestServiceFactory.HplcRun(act, clock: clock).RemoveSampleAsync(w.RunId, w.LiveRow, "Not tested", w.S.UserId);
        }
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var done = await TestServiceFactory.HplcRun(act, clock: clock).CompleteRunAsync(w.RunId, w.S.UserId);
            Assert.Equal(HplcRunStatus.Completed, done.Status);
        }
        await using (var assert = pg.CreateDbContext())
        {
            Assert.Equal(HplcRunStatus.Completed, (await assert.HplcRuns.AsNoTracking().SingleAsync(r => r.Id == w.RunId)).Status);
            Assert.Equal(HplcRunSampleStatus.Assigned, (await assert.HplcRunSamples.AsNoTracking().SingleAsync(x => x.Id == w.VoidedRow)).Status);
        }
    }

    // S3 (G88): an evidence upload stores its file between two saves; a void must not commit between them and leave a "pending" record.
    [PostgresFact]
    [Trait("Requirement", "FS-INS-005")]
    public async Task EvidenceUpload_RacingAVoid_WaitsForTheUpload_AndLeavesNoPendingRecord()
    {
        var (_, clock) = NewClock(SepFirst);
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeVoidedRunAsync(pg);
        var storage = new VoidingStorage(pg, w.VoidedSampleId, new InMemoryFileStorageService());

        int evidenceId;
        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var dto = await TestServiceFactory.HplcRun(act, storage: storage, clock: clock).UploadEvidenceAsync(
                w.RunId, w.VoidedRow, HplcEvidenceContext.Sample, HplcEvidenceKind.SampleReport, "sample.pdf", "application/pdf", PdfBytes(), w.S.UserId);
            evidenceId = dto.Id;
        }
        Assert.True(await storage.VoidFinished.WaitAsync(TimeSpan.FromSeconds(60)));

        await using var assert = pg.CreateDbContext();
        var row = await assert.HplcEvidences.AsNoTracking().SingleAsync(e => e.Id == evidenceId);
        Assert.NotEqual("pending", row.FilePath);
        Assert.Equal(SampleStatus.Voided, await assert.Samples.AsNoTracking().Where(x => x.Id == w.VoidedSampleId).Select(x => x.Status).SingleAsync());
    }

    // G88: the weight provenance is an owned value; changing only it is a write to its replicate, so to the sample.
    [PostgresFact]
    [Trait("Requirement", "FS-INS-005")]
    public async Task OnlyTheOwnedWeightProvenanceOfAReplicate_CannotChange_OnAVoidedSample()
    {
        var (_, clock) = NewClock(SepFirst);
        await using var pg = new PostgresTestFixture();
        await pg.InitializeAsync();
        var w = await ArrangeVoidedRunAsync(pg);
        await using (var arrange = pg.CreateDbContext())
        {
            arrange.CurrentUserId = w.S.UserId;
            await TestServiceFactory.HplcRun(arrange, clock: clock)
                .SaveReplicatesAsync(w.VoidedRow, Replicates(w.F.Analyte.Id, (50m, 1000m)), w.S.UserId);
        }
        await using (var arrange = pg.CreateDbContext())
        {
            arrange.CurrentUserId = w.S.UserId;
            var replicate = await arrange.HplcSampleReplicates.SingleAsync(r => r.HplcRunSampleId == w.VoidedRow);
            replicate.WeightProvenance = new MicroLIMS.Domain.ValueObjects.ValueProvenance { Source = ValueSource.Manual, ManualReason = "first" };
            await arrange.SaveChangesAsync();
        }
        await using (var act = pg.CreateDbContext())
        {
            await TestServiceFactory.SampleCorrection(act).VoidAsync(w.VoidedSampleId, "Received in error", Password, w.S.UserId, null);
        }

        await using (var act = pg.CreateDbContext())
        {
            act.CurrentUserId = w.S.UserId;
            var replicate = await act.HplcSampleReplicates.SingleAsync(r => r.HplcRunSampleId == w.VoidedRow);
            replicate.WeightProvenance!.ManualReason = "second";
            act.ChangeTracker.DetectChanges();
            Assert.Equal(EntityState.Unchanged, act.Entry(replicate).State);
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync());
            Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        }

        await using var assert = pg.CreateDbContext();
        Assert.Equal("first", (await assert.HplcSampleReplicates.AsNoTracking().SingleAsync(r => r.HplcRunSampleId == w.VoidedRow)).WeightProvenance!.ManualReason);
    }
}
