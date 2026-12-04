using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class StabilitySchemaPostgresTests(PostgresTestFixture fixture)
{
    internal static readonly DateTimeOffset When = new(2041, 12, 31, 23, 30, 0, TimeSpan.Zero);
    internal sealed class FixedClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => When;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public async Task Limit_set_specification_refuses_update_delete_and_truncate()
    {
        var graph = await ArrangeApprovedAsync();
        int id;
        await using (var arrange = fixture.CreateDbContext())
        {
            var spec = new Specification
            {
                ItemId = graph.Protocol.ItemId, TestCode = graph.TestCode, ParameterName = "Protocol limit",
                StabilityLimitSetId = graph.LimitSet.Id, LimitType = LimitType.NotMoreThan, UpperLimit = 10m
            };
            arrange.Specifications.Add(spec);
            await arrange.SaveChangesAsync();
            id = spec.Id;
        }

        await RejectAsync($"""UPDATE "Specifications" SET "UpperLimit" = 20 WHERE "Id" = {id}""");
        await RejectAsync($"""DELETE FROM "Specifications" WHERE "Id" = {id}""");
        await RejectTruncateAsync("Specifications");

        await using var check = fixture.CreateDbContext();
        var saved = await check.Specifications.AsNoTracking().SingleAsync(s => s.Id == id);
        Assert.Equal(10m, saved.UpperLimit);
        Assert.Equal(graph.LimitSet.Id, saved.StabilityLimitSetId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public async Task Protocol_stages_reject_update_delete_and_truncate_while_routine_stages_stay_editable()
    {
        var graph = await ArrangeApprovedAsync();
        int protocolStageId;
        int routineStageId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var protocol = Stage(graph.LimitSet.Id);
            var routine = Stage(null);
            arrange.AddRange(protocol, routine);
            await arrange.SaveChangesAsync();
            protocolStageId = Assert.Single(protocol.Stages).Id;
            routineStageId = Assert.Single(routine.Stages).Id;
        }

        await RejectAsync($"""UPDATE "SpecificationStages" SET "StageLabel" = 'Changed' WHERE "Id" = {protocolStageId}""");
        await RejectAsync($"""DELETE FROM "SpecificationStages" WHERE "Id" = {protocolStageId}""");
        await RejectTruncateAsync("SpecificationStages");

        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = fixture.SeededUserId;
            var stage = await act.SpecificationStages.SingleAsync(s => s.Id == routineStageId);
            stage.StageLabel = "Changed routine stage";
            await act.SaveChangesAsync();
        }
        await using (var read = fixture.CreateDbContext())
            Assert.Equal("Changed routine stage", await read.SpecificationStages.AsNoTracking()
                .Where(s => s.Id == routineStageId).Select(s => s.StageLabel).SingleAsync());
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = fixture.SeededUserId;
            act.SpecificationStages.Remove(await act.SpecificationStages.SingleAsync(s => s.Id == routineStageId));
            await act.SaveChangesAsync();
        }

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.SpecificationStages.AsNoTracking().AnyAsync(s => s.Id == routineStageId));
        Assert.Equal("Original", await check.SpecificationStages.AsNoTracking()
            .Where(s => s.Id == protocolStageId).Select(s => s.StageLabel).SingleAsync());
        var audits = await check.AuditLogs.AsNoTracking().Where(a =>
            a.EntityName == nameof(SpecificationStage) && a.EntityId == routineStageId.ToString()).ToListAsync();
        var update = Assert.Single(audits, a => a.Action == "Update");
        var delete = Assert.Single(audits, a => a.Action == "Delete");
        Assert.Equal(fixture.SeededUserId, update.UserId);
        Assert.Equal(fixture.SeededUserId, delete.UserId);
        Assert.Contains("Original", update.PreviousValue);
        Assert.Contains("Changed routine stage", update.NewValue);
        Assert.Contains("Changed routine stage", delete.PreviousValue);
        Assert.Null(delete.NewValue);

        Specification Stage(int? setId) => new()
        {
            ItemId = graph.Protocol.ItemId, TestCode = graph.TestCode, ParameterName = "Stage test",
            StabilityLimitSetId = setId, LimitType = LimitType.NotMoreThan, UpperLimit = 10m,
            Stages = [new SpecificationStage { StageNumber = 1, StageLabel = "Original", AcceptanceCriteriaText = "Original criteria" }]
        };
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public Task Approved_protocol_child_refuses_update_delete_and_truncate() =>
        PostgresCases.RunAsync(new[] { "StabilityBatches", "StabilityStudyConditions", "StabilityTimePoints", "StabilityTimePointTests" },
            AssertChildProtectedAsync);

    private async Task AssertChildProtectedAsync(string table)
    {
        var graph = await ArrangeApprovedAsync();
        var (key, id) = table switch
        {
            "StabilityBatches" => ("Id", graph.Batch.Id),
            "StabilityStudyConditions" => ("Id", graph.Condition.Id),
            "StabilityTimePoints" => ("Id", graph.Point.Id),
            _ => ("TimePointId", graph.Point.Id)
        };
        await RejectAsync($"""UPDATE "{table}" SET "{key}" = "{key}" WHERE "{key}" = {id}""");
        await RejectAsync($"""DELETE FROM "{table}" WHERE "{key}" = {id}""");
        await RejectTruncateAsync(table);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public async Task Set_local_requires_an_approved_amendment_for_the_same_protocol()
    {
        var graph = await ArrangeApprovedAsync();
        var other = await ArrangeApprovedAsync();
        var update = $"""UPDATE "StabilityBatches" SET "BatchNumber" = 'Revised' WHERE "Id" = {graph.Batch.Id}""";
        await RejectAsync(update, graph.DraftAmendmentId.ToString());
        await RejectAsync(update, other.ApprovedAmendmentId.ToString());
        await RejectAsync(update, "invalid");
        await using (var act = fixture.CreateDbContext())
        {
            await using var tx = await act.Database.BeginTransactionAsync();
            await act.Database.ExecuteSqlAsync($"SELECT set_config('app.stability_amendment', {graph.ApprovedAmendmentId.ToString()}, true)");
            Assert.Equal(1, await act.Database.ExecuteSqlRawAsync(update));
            await tx.CommitAsync();
        }

        await RejectAsync(update);
        await using var check = fixture.CreateDbContext();
        Assert.Equal("Revised", await check.StabilityBatches.AsNoTracking()
            .Where(b => b.Id == graph.Batch.Id).Select(b => b.BatchNumber).SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public async Task Concurrent_protocol_inserts_allocate_distinct_numbers_in_the_lab_year()
    {
        var graph = await ArrangeApprovedAsync();
        var clock = new FixedClock();
        var labClock = new LabClock(clock, LabClock.ResolveTimeZone("Africa/Cairo"));
        Task<StabilityProtocol> InsertAsync(MicroLimsDbContext act) =>
            new StabilityProtocolNumbering(act, labClock).InsertAsync(new StabilityProtocol
            {
                Title = "Concurrent stability draft", Reason = "Check numbering",
                ItemId = graph.Protocol.ItemId, SectionId = fixture.SeededSectionId
            });

        await using var first = fixture.CreateDbContext(clock);
        await using var second = fixture.CreateDbContext(clock);
        first.CurrentUserId = second.CurrentUserId = fixture.SeededUserId;
        await using var transaction = await first.Database.BeginTransactionAsync();
        var firstDraft = await InsertAsync(first);
        // While the first insert is uncommitted, a second database session must be unable
        // to take the lock. This assertion would fail even if a lucky race hid a missing lock.
        var acquired = await second.Database.SqlQuery<bool>(
            $"""SELECT pg_try_advisory_xact_lock({AdvisoryLockKeys.StabilityProtocol}) AS "Value" """).SingleAsync();
        Assert.False(acquired);
        var secondInsert = InsertAsync(second);
        await transaction.CommitAsync();
        var drafts = new[] { firstDraft, await secondInsert };
        await using var check = fixture.CreateDbContext();
        var ids = drafts.Select(p => p.Id).ToArray();
        var saved = await check.StabilityProtocols.AsNoTracking().Where(p => ids.Contains(p.Id))
            .OrderBy(p => p.Number).ToListAsync();
        Assert.Equal(new[] { "STB-2042-001", "STB-2042-002" }, saved.Select(p => p.Number));
        foreach (var protocol in saved)
        {
            Assert.Equal(StabilityProtocolStatus.Draft, protocol.Status);
            Assert.Equal(graph.Protocol.ItemId, protocol.ItemId);
            Assert.NotEqual(0u, protocol.Version);
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(StabilityProtocol) && a.EntityId == protocol.Id.ToString() && a.Action == "Create");
            Assert.Equal(fixture.SeededUserId, audit.UserId);
            Assert.Equal(When.UtcDateTime, audit.Timestamp);
            Assert.Null(audit.PreviousValue);
            Assert.Contains(protocol.Number, audit.NewValue);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-003")]
    public async Task Item_delete_refuses_item_referenced_by_protocol_without_deleting_or_auditing()
    {
        var graph = await ArrangeApprovedAsync();
        var id = graph.Protocol.ItemId;
        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                new ItemService(act).DeleteAsync(id, "Remove unused test item", fixture.SeededUserId));
            Assert.Equal(MessageCodes.ItemCannotDeleteStabilityProtocol, error.Code);
        }

        await using var check = fixture.CreateDbContext();
        Assert.True(await check.Items.AsNoTracking().AnyAsync(i => i.Id == id));
        Assert.True(await check.StabilityProtocols.AsNoTracking().AnyAsync(p => p.Id == graph.Protocol.Id && p.ItemId == id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(Item) && a.EntityId == id.ToString() && a.Action == "Delete"));
    }

    private async Task RejectAsync(string sql, string? amendment = null)
    {
        await using var act = fixture.CreateDbContext();
        await using var tx = await act.Database.BeginTransactionAsync();
        if (amendment is not null)
            await act.Database.ExecuteSqlAsync($"SELECT set_config('app.stability_amendment', {amendment}, true)");

        var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(sql));
        Assert.Equal("55000", error.SqlState);
    }

    private async Task RejectTruncateAsync(string table)
    {
        await using var act = fixture.CreateDbContext();
        await using var tx = await act.Database.BeginTransactionAsync();
        // The identifiers come from the fixed list of protected tables in this suite.
        var command = $"""TRUNCATE TABLE "{table}" CASCADE""";
        var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(command));
        Assert.Contains($"Table {table} is append-only", error.MessageText);
    }

    internal sealed record Graph(StabilityProtocol Protocol, StabilityBatch Batch, StabilityStudyCondition Condition,
        StabilityTimePoint Point, StabilityLimitSet LimitSet, string TestCode, int DraftAmendmentId, int ApprovedAmendmentId);

    private async Task<Graph> ArrangeApprovedAsync()
    {
        await using var arrange = fixture.CreateDbContext();
        var suffix = Guid.NewGuid().ToString("N")[..12];
        var item = new Item { Code = "FP-" + suffix, Name = "Stability schema " + suffix, Category = SampleCategory.FinishedProduct };
        arrange.Items.Add(item);
        await arrange.SaveChangesAsync();
        return await SeedProtocolAsync(arrange, item.Id, fixture.SeededSectionId, "TEST-" + suffix);
    }

    internal static async Task<Graph> SeedProtocolAsync(MicroLimsDbContext arrange, int itemId, int sectionId, string testCode)
    {
        var protocol = new StabilityProtocol
        {
            Number = "STB-2026-" + Guid.NewGuid().ToString("N")[..12], Title = "Stability schema",
            Reason = "Verify persisted protocol controls", ItemId = itemId, SectionId = sectionId,
            Status = StabilityProtocolStatus.Approved
        };
        arrange.StabilityProtocols.Add(protocol);
        await arrange.SaveChangesAsync();
        var storageId = await arrange.StorageConditions.AsNoTracking().Where(c => c.Code == "25-60").Select(c => c.Id).SingleAsync();
        var batch = new StabilityBatch { ProtocolId = protocol.Id, BatchNumber = "Original" };
        var condition = new StabilityStudyCondition { ProtocolId = protocol.Id, StorageConditionId = storageId, Pack = "Blister" };
        var set = new StabilityLimitSet { ProtocolId = protocol.Id, Sequence = 1, EffectiveFromUtc = When.UtcDateTime };
        var draft = new StabilityAmendment { ProtocolId = protocol.Id, Number = 1, Reason = "Draft amendment" };
        var approved = new StabilityAmendment
        {
            ProtocolId = protocol.Id, Number = 2, Reason = "Approved amendment", Status = StabilityAmendmentStatus.Approved
        };
        arrange.AddRange(batch, condition, set, draft, approved);
        await arrange.SaveChangesAsync();
        var point = new StabilityTimePoint { StudyConditionId = condition.Id, Months = 1, UnitsRequired = 2 };
        arrange.StabilityTimePoints.Add(point);
        await arrange.SaveChangesAsync();
        arrange.StabilityTimePointTests.Add(new StabilityTimePointTest { TimePointId = point.Id, TestCode = testCode });
        await arrange.SaveChangesAsync();
        return new Graph(protocol, batch, condition, point, set, testCode, draft.Id, approved.Id);
    }
}
