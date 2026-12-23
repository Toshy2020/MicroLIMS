using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using System.Runtime.CompilerServices;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IdentificationPostgresSetup;

namespace MicroLIMS.Tests.IntegrationTests;

// G76: the reported pathogen result follows the analyst's yes/no answer, never the presence of a text.
// A finished test takes no further biochemical result unless a reviewer returned it.
[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-PAT-011")]
public sealed class PathogenReportedResultPostgresTests(PostgresTestFixture fixture)
{
    private const string Biochemical = "Biochemical 2";
    private const string Reason = "Documented independent evidence";
    private readonly IdentificationPostgresSetup _setup = new(fixture);

    [PostgresFact]
    public async Task Reported_result_follows_the_recorded_answer_not_the_text()
    {
        await PostgresCases.RunAsync(new[] { false, true }, async detected =>
        {
            var s = await ReadyForBiochemicalAsync();
            await SubmitAsync(s, detected);

            await using var check = fixture.CreateDbContext();
            var step = await check.WorkflowStepResults.AsNoTracking()
                .SingleAsync(r => r.TestOrderId == s.Order && r.StepType == StepType.BiochemicalTest);
            Assert.Equal(detected, step.BiochemicalOrganismDetected);
            Assert.Equal("Recorded observation", step.BiochemicalResultText);
            Assert.Equal(WorkflowStep.Ready, (await check.TestOrders.AsNoTracking().SingleAsync(o => o.Id == s.Order)).CurrentStep);

            var result = await check.Results.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order);
            Assert.Equal(detected ? "Detected" : "NotDetected", result.RawValue);
            var record = await check.ResultRecords.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order);
            Assert.Equal(detected ? "Detected" : "Not Detected", record.ReportedValue);
            Assert.Equal(step.Id, record.SourceId);

            await AuditAsync(check, nameof(WorkflowStepResult), step.Id, s.Actor, "Create");
            await AuditAsync(check, nameof(Result), result.Id, s.Actor, "Create");
            var reported = await AuditAsync(check, nameof(ResultRecord), record.Id, s.Actor, "Create");
            Assert.Contains(record.ReportedValue, reported.NewValue);
        });
    }

    [PostgresFact]
    public async Task Row_without_a_stored_answer_keeps_the_detected_result_it_was_finalised_with()
    {
        var s = await ReadyForBiochemicalAsync();
        await SubmitAsync(s, detected: false);
        await using (var arrange = fixture.CreateDbContext())
            await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.Order && r.StepType == StepType.BiochemicalTest)
                .ExecuteUpdateAsync(set => set.SetProperty(r => r.BiochemicalOrganismDetected, (bool?)null));

        await using (var act = _setup.Act(s.Actor))
        {
            await TestServiceFactory.ResultProjection(act).UpsertFromPathogenResultAsync(s.Order);
            await act.SaveChangesAsync();
        }

        await using var check = fixture.CreateDbContext();
        Assert.Equal("Detected", (await check.ResultRecords.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order)).ReportedValue);
    }

    [PostgresFact]
    public async Task Finished_test_refuses_another_biochemical_result_and_records_nothing()
    {
        var s = await ReadyForBiochemicalAsync();
        await SubmitAsync(s, detected: false);
        var before = await SnapshotAsync(s);

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => SubmitAsync(s, detected: true));

        Assert.Equal(MessageCodes.TestWorkflowAlreadyAtStep, error.Code);
        Assert.Equal(before, await SnapshotAsync(s));
    }

    [PostgresFact]
    public async Task Two_contradicting_submissions_at_the_same_time_leave_one_result()
    {
        var s = await ReadyForBiochemicalAsync();

        var outcomes = await Task.WhenAll(new[] { false, true }.Select(async detected =>
        {
            try { await SubmitAsync(s, detected); return null; }
            catch (BusinessRuleException ex) { return ex.Code; }
        }));

        Assert.Single(outcomes, code => code is null);
        Assert.Single(outcomes, code => code == MessageCodes.TestWorkflowAlreadyAtStep);
        await using var check = fixture.CreateDbContext();
        var step = await check.WorkflowStepResults.AsNoTracking()
            .SingleAsync(r => r.TestOrderId == s.Order && r.StepType == StepType.BiochemicalTest);
        var result = await check.Results.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order);
        Assert.Equal(step.BiochemicalOrganismDetected == true ? "Detected" : "NotDetected", result.RawValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task Submitted_as_detected_takes_a_biochemical_result_only_after_the_reviewer_returned_it()
    {
        var s = await _setup.SeedAsync(legacy: true, confirmatory: true, separateLocationOrder: true);
        await MakeFinalAsync(s);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).SubmitConfirmatoryObservationsAsync(s.Order, "Plate A",
                [new ConfirmatoryObservationInput(s.ConfirmatoryMaterial, GrowthObservation.GrowthConforming)], s.Actor);
        await ConfirmIdentityAsync(s);
        await using (var act = _setup.Act(s.Actor))
            await Workflow(act).RecordAnalystDecisionAsync(s.Order, AnalystDecision.SubmitAsDetected, s.Actor);
        var before = await SnapshotAsync(s);

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => SubmitAsync(s, detected: false));

        Assert.Equal(MessageCodes.TestWorkflowAlreadyAtStep, error.Code);
        Assert.Equal(before, await SnapshotAsync(s));
        await using (var check = fixture.CreateDbContext())
        {
            // The reviewer still sees that no biochemical confirmation was done.
            Assert.True((await check.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.Id == s.Plating)).SkippedBiochemical);
            Assert.Equal("Detected", (await check.ResultRecords.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order)).ReportedValue);
        }

        var reviewer = await _setup.AddActorAsync(s, RoleType.SectionHead);
        await using (var act = _setup.Act(reviewer))
            await Workflow(act).RecordBiochemicalReviewDecisionAsync(s.Plating, approve: false, "Confirm it", reviewer);
        await using (var check = fixture.CreateDbContext())
            Assert.Equal("Pending Confirmation", (await check.ResultRecords.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order)).ReportedValue);
        await SubmitAsync(s, detected: false);

        await using var final = fixture.CreateDbContext();
        Assert.Equal("Not Detected", (await final.ResultRecords.AsNoTracking().SingleAsync(r => r.TestOrderId == s.Order)).ReportedValue);
        Assert.Equal(new[] { "Detected", "NotDetected" }, await final.Results.AsNoTracking()
            .Where(r => r.TestOrderId == s.Order).OrderBy(r => r.Id).Select(r => r.RawValue).ToListAsync());
    }

    [PostgresFact]
    public async Task Mismatch_script_lists_only_affected_records_and_changes_nothing()
    {
        var healthy = await ReadyForBiochemicalAsync();
        await SubmitAsync(healthy, detected: false);
        var wrongReport = await ReadyForBiochemicalAsync();
        await SubmitAsync(wrongReport, detected: false);
        var unfinished = await ReadyForBiochemicalAsync();
        await SubmitAsync(unfinished, detected: false);
        var positive = await ReadyForBiochemicalAsync();
        await SubmitAsync(positive, detected: true);
        var returned = await ReadyForBiochemicalAsync();
        await SubmitAsync(returned, detected: false);
        await using (var arrange = fixture.CreateDbContext())
        {
            await arrange.ResultRecords.Where(r => r.TestOrderId == returned.Order)
                .ExecuteUpdateAsync(set => set.SetProperty(r => r.ReportedValue, "Pending Confirmation"));
            await arrange.TestOrders.Where(o => o.Id == returned.Order)
                .ExecuteUpdateAsync(set => set.SetProperty(o => o.CurrentStep, WorkflowStep.Incubating));
            // Stored states the script has to find.
            await arrange.ResultRecords.Where(r => r.TestOrderId == wrongReport.Order)
                .ExecuteUpdateAsync(set => set.SetProperty(r => r.ReportedValue, "Detected"));
            await arrange.TestOrders.Where(o => o.Id == unfinished.Order)
                .ExecuteUpdateAsync(set => set.SetProperty(o => o.CurrentStep, WorkflowStep.Incubating));
        }
        var script = await File.ReadAllTextAsync(ScriptPath());
        var listed = new List<HashSet<int>>();
        int[] seeded = [healthy.Order, wrongReport.Order, unfinished.Order, positive.Order, returned.Order];
        var before = await StoredAsync(seeded);

        await using (var connection = new NpgsqlConnection(fixture.TestConnectionString))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(script, connection);
            await using var reader = await command.ExecuteReaderAsync();
            do
            {
                if (reader.FieldCount == 0) continue;
                var orders = new HashSet<int>();
                while (await reader.ReadAsync()) orders.Add(reader.GetInt32(reader.GetOrdinal("test_order_id")));
                listed.Add(orders);
            } while (await reader.NextResultAsync());
        }

        Assert.Equal(2, listed.Count);
        Assert.Equal([wrongReport.Order], listed[0].Intersect(seeded));
        Assert.Equal([unfinished.Order], listed[1].Intersect(seeded));
        Assert.Equal(before, await StoredAsync(seeded));
        Assert.Contains("BEGIN TRANSACTION READ ONLY;", script);
    }

    private async Task<Scenario> ReadyForBiochemicalAsync()
    {
        var s = await _setup.SeedAsync(legacy: true, submitPlating: true, separateLocationOrder: true);
        await MakeFinalAsync(s);
        await ConfirmIdentityAsync(s);
        return s;
    }

    private async Task MakeFinalAsync(Scenario s)
    {
        await using var arrange = fixture.CreateDbContext();
        var definitionId = await arrange.TestWorkflowSteps.Where(x => x.Id == s.PlateStep).Select(x => x.TestDefinitionId).SingleAsync();
        await arrange.TestWorkflowSteps.Where(x => x.TestDefinitionId == definitionId && x.StepName == Biochemical)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.IsFinalStep, true));
    }

    private async Task ConfirmIdentityAsync(Scenario s)
    {
        var isolate = await _setup.CreateAsync(s, plating: true);
        var head = await _setup.AddActorAsync(s, RoleType.SectionHead);
        AttemptDto choice;
        await using (var act = _setup.Act(s.Actor))
        {
            var attempt = await Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
            choice = await _setup.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Reviewed result", null), s.Actor);
        }
        await using var sign = _setup.Act(head);
        await _setup.Acceptance(sign).ConfirmAsync(choice.Id, isolate.Version, new(true, Password, null, choice.Version, null), head);
    }

    private async Task SubmitAsync(Scenario s, bool detected)
    {
        await using var act = _setup.Act(s.Actor);
        await Workflow(act).SubmitBiochemicalAsync(s.Order, Biochemical, "Recorded observation", null, detected, s.Actor,
            detectionReason: detected ? Reason : null);
    }

    private async Task<string> SnapshotAsync(Scenario s)
    {
        await using var db = fixture.CreateDbContext();
        var steps = await db.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == s.Order).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.SkippedBiochemical}:{r.RequiresBiochemical}:{r.BiochemicalOrganismDetected}").ToListAsync();
        var results = await db.Results.AsNoTracking().Where(r => r.TestOrderId == s.Order).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.RawValue}").ToListAsync();
        var records = await db.ResultRecords.AsNoTracking().Where(r => r.TestOrderId == s.Order).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.ReportedValue}:{r.SourceId}").ToListAsync();
        var histories = await db.WorkflowHistories.AsNoTracking().CountAsync(h => h.TestOrderId == s.Order);
        var audits = await db.AuditLogs.AsNoTracking().CountAsync(a => a.UserId == s.Actor);
        return $"{string.Join(',', steps)}|{string.Join(',', results)}|{string.Join(',', records)}|{histories}|{audits}";
    }

    private async Task<List<string>> StoredAsync(int[] orders)
    {
        await using var db = fixture.CreateDbContext();
        return await db.ResultRecords.AsNoTracking().Where(r => orders.Contains(r.TestOrderId)).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.ReportedValue}:{r.TestOrder!.CurrentStep}").ToListAsync();
    }

    private static string ScriptPath([CallerFilePath] string thisFile = "") => Path.GetFullPath(Path.Combine(
        Path.GetDirectoryName(thisFile)!, "..", "..", "..", "scripts", "2026-12-23-list-pathogen-result-mismatches.sql"));
}
