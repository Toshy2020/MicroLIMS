using System.Text;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using UglyToad.PdfPig;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed partial class StabilityResultsAndReportPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);
    private readonly ActionGuardScenarios _seed = new(fixture);
    private const string Conclusion = "Study results reviewed against protocol limits.";

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    [Trait("Requirement", "FS-STB-010")]
    public async Task Grid_includes_each_pull_status_and_the_approved_original()
    {
        var (world, protocol, pulls) = await PlaceAsync(0, 1, 2, 3, 4);
        var sampleId = await PullAsync(world, pulls[0]);
        await RecordAsync(sampleId, world.Analyst.Id, "7.5");
        await using (var arrange = fixture.CreateDbContext())
        {
            var cancelled = await arrange.StabilityPulls.SingleAsync(p => p.Id == pulls[1].Id);
            cancelled.Status = StabilityPullStatus.Cancelled;
            var missed = await arrange.StabilityPulls.SingleAsync(p => p.Id == pulls[2].Id);
            missed.Status = StabilityPullStatus.Missed;
            var linked = await arrange.StabilityPulls.SingleAsync(p => p.Id == pulls[3].Id);
            linked.Status = StabilityPullStatus.LinkedTimeZero;
            linked.SampleId = sampleId;
            await arrange.SaveChangesAsync();
        }

        var grid = Assert.Single(await _scenario.ActAsync(null, s => s.Results.GetResultsAsync(protocol.Protocol.Id, world.Head.Id)));
        var row = Assert.Single(grid.Rows);
        Assert.Equal(world.TestCode, row.TestCode);
        Assert.Equal([StabilityPullStatus.Pulled, StabilityPullStatus.Cancelled, StabilityPullStatus.Missed,
            StabilityPullStatus.LinkedTimeZero, StabilityPullStatus.Scheduled], row.Cells.Select(c => c.PullStatus));
        Assert.Equal([0, 1, 2, 3, 4], grid.Columns.Select(c => c.Months));
        Assert.Equal("7.5", Assert.Single(row.Cells[0].Values).Value);
        Assert.Equal(sampleId, row.Cells[3].SampleId);
        Assert.Empty(row.Cells[4].Values);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_never_shows_invalidated_value()
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var sampleId = await PullAsync(world, Assert.Single(pulls));
        await RecordAsync(sampleId, world.Analyst.Id, "99", invalidated: true);
        Assert.Empty((await CellAsync(world, protocol)).Values);
        await RecordAsync(sampleId, world.Analyst.Id, "2.5");
        var value = Assert.Single((await CellAsync(world, protocol)).Values);
        Assert.Equal("2.5", value.Value);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_shows_reportable_retest_for_oos_time_point()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        var cell = await CellAsync(world, protocol);
        Assert.Equal("4", Assert.Single(cell.Values).Value);
        Assert.Equal(retestId, cell.SampleId);
        Assert.Equal(oos.Number, cell.OosNumber);
        var manifestation = Assert.IsType<StabilitySignature>(cell.ReportableRetestSignature);
        Assert.Equal(world.Head.FullName, manifestation.Signer);
        Assert.Equal(SignatureMeaning.OosRetestPlanApproved, manifestation.Meaning);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(cell.PullId, await check.Samples.AsNoTracking().Where(s => s.Id == retestId)
            .Select(s => s.StabilityPullId).SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public Task Grid_cell_follows_coa_rule_for_open_confirmed_and_invalidated_oos() =>
        PostgresCases.RunAsync(new OosConclusion?[] { null, OosConclusion.Confirmed, OosConclusion.Invalidated }, async conclusion =>
        {
            var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: conclusion == OosConclusion.Invalidated);
            if (conclusion is { } decided) await ConcludeAsync(world, oos, decided);
            var cell = await CellAsync(world, protocol);
            var value = Assert.Single(cell.Values);
            Assert.Equal(oos.Number, cell.OosNumber);
            Assert.Equal(conclusion is null, cell.OosUnderInvestigation);
            Assert.Equal(conclusion == OosConclusion.Invalidated ? retestId : oos.SampleId, cell.SampleId);
            Assert.Equal(conclusion == OosConclusion.Invalidated ? "4" : "99", value.Value);
            if (conclusion is null) Assert.Equal(StabilityResultsService.UnderInvestigation, cell.ResultStatus);
            if (conclusion == OosConclusion.Confirmed) Assert.Equal(nameof(ResultStatus.OutOfSpecification), cell.ResultStatus);
            if (conclusion == OosConclusion.Invalidated)
            {
                Assert.Equal(nameof(ResultStatus.WithinLimits), cell.ResultStatus);
                Assert.Equal(nameof(ResultStatus.WithinLimits), value.ResultStatus);
            }
        });

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_does_not_show_unapproved_or_rejected_reportable_retest()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: false);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);

        var unapproved = await CellAsync(world, protocol);
        Assert.Empty(unapproved.Values);
        Assert.Equal(StabilityResultsService.RetestPending, unapproved.ResultStatus);
        Assert.Equal(oos.Number, unapproved.OosNumber);
        Assert.False(unapproved.OosUnderInvestigation);
        Assert.Empty((await _scenario.ActAsync(null, s => s.Results.GetTrendAsync(protocol.Protocol.Id, world.TestCode, world.Head.Id))).Points);
        var csv = Encoding.UTF8.GetString(await _scenario.ActAsync(null, s => s.Results.ExportCsvAsync(protocol.Protocol.Id, world.Head.Id)));
        var csvRow = Assert.Single(ParseCsv(csv), r => r["Test"] == world.TestCode);
        Assert.Equal("", csvRow["Reported value"]);
        Assert.Equal(StabilityResultsService.RetestPending, csvRow["Test status"]);
        Assert.Equal(oos.Number, csvRow["OOS number"]);
        var report = await _scenario.ActAsync(null, s => s.Reports.GetAsync(protocol.Protocol.Id, world.Head.Id));
        Assert.Empty(Assert.Single(Assert.Single(Assert.Single(report.Snapshot.Results).Rows).Cells).Values);

        await using (var reject = fixture.CreateDbContext(new FixedTime(When)))
        {
            var sample = await reject.Samples.SingleAsync(s => s.Id == retestId);
            var order = await reject.TestOrders.SingleAsync(o => o.SampleId == retestId);
            var signoff = await reject.SampleSectionSignoffs.SingleAsync(s => s.SampleId == retestId && s.SectionId == order.SectionId);
            sample.Status = SampleStatus.Rejected;
            order.Status = ApprovalStatus.Rejected;
            signoff.Status = SectionSignoffStatus.Rejected;
            await reject.SaveChangesAsync();
        }

        var rejected = await CellAsync(world, protocol);
        Assert.Empty(rejected.Values);
        Assert.Equal(StabilityResultsService.RetestPending, rejected.ResultStatus);
        Assert.Equal(oos.Number, rejected.OosNumber);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_shows_retest_own_open_oos_with_its_number_and_state()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: false);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);

        var secondOosNumber = $"OOS-{Guid.NewGuid():N}"[..20];
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var order = await arrange.TestOrders.SingleAsync(o => o.SampleId == retestId);
            var existing = await arrange.Results.Where(r => r.TestOrderId == order.Id).ToListAsync();
            foreach (var r in existing) r.InvalidatedAt = When.UtcDateTime;
            arrange.Results.Add(new()
            {
                TestOrderId = order.Id, EnteredByUserId = world.Analyst.Id, EnteredAt = When.UtcDateTime, RawValue = "88"
            });
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = secondOosNumber, SampleId = retestId, SectionId = world.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.PhaseOne, OpenedAtUtc = When.UtcDateTime, OpenedByUserId = world.Head.Id,
                TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = order.Id, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            });
            await arrange.SaveChangesAsync();
        }

        var cell = await CellAsync(world, protocol);
        Assert.Equal("88", Assert.Single(cell.Values).Value);
        Assert.Equal(retestId, cell.SampleId);
        Assert.Equal(secondOosNumber, cell.OosNumber);
        Assert.True(cell.OosUnderInvestigation);
        Assert.Equal(StabilityResultsService.UnderInvestigation, cell.ResultStatus);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_shows_approved_non_oos_retest_replacement()
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var originId = await PullAsync(world, Assert.Single(pulls));
        await RecordAsync(originId, world.Analyst.Id, "7.5", approve: false);
        int originOrderId;
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            if (!await arrange.CausesOfTesting.AnyAsync(c => c.Name == "Retest"))
                arrange.CausesOfTesting.Add(new() { Name = "Retest", IsActive = true });
            await arrange.SaveChangesAsync();
            originOrderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == originId).Select(o => o.Id).SingleAsync();
        }
        await using (var decide = fixture.CreateDbContext(new FixedTime(When)))
        {
            decide.CurrentUserId = world.Head.Id;
            await TestServiceFactory.SampleApproval(decide).DecideAsync(originId, world.Head.Id, Password,
                ApprovalDecision.RetestRetainedSample, "Non-OOS retest", null,
                selectedTestOrderIds: [originOrderId], sectionId: world.Section.Id);
        }

        int replacementId;
        await using (var read = fixture.CreateDbContext())
            replacementId = await read.Samples.AsNoTracking().Where(s => s.OriginSampleId == originId).Select(s => s.Id).SingleAsync();

        await RecordAsync(replacementId, world.Analyst.Id, "6.25", approve: false);
        var pending = await CellAsync(world, protocol);
        Assert.Empty(pending.Values);
        Assert.Equal(StabilityResultsService.RetestPending, pending.ResultStatus);

        // Arranged like every other grid result (RecordAsync writes results without measurement entries,
        // which the real approval service requires): mark the replacement's order, sign-off and sample approved.
        await using (var approve = fixture.CreateDbContext(new FixedTime(When)))
        {
            var order = await approve.TestOrders.SingleAsync(o => o.SampleId == replacementId);
            order.Status = ApprovalStatus.Approved;
            (await approve.Samples.SingleAsync(s => s.Id == replacementId)).Status = SampleStatus.Approved;
            (await approve.SampleSectionSignoffs.SingleAsync(s => s.SampleId == replacementId && s.SectionId == order.SectionId))
                .Status = SectionSignoffStatus.Approved;
            await approve.SaveChangesAsync();
        }

        var approved = await CellAsync(world, protocol);
        var approvedValue = Assert.Single(approved.Values);
        Assert.Equal("6.25", approvedValue.Value);
        Assert.Equal(nameof(ResultStatus.WithinLimits), approvedValue.ResultStatus);
        Assert.Equal(replacementId, approved.SampleId);
        Assert.Null(approved.OosNumber);
        Assert.False(approved.OosUnderInvestigation);
        Assert.Equal(nameof(ResultStatus.WithinLimits), approved.ResultStatus);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_uses_unified_result_status_vocabulary_for_single_multi_and_oos_cells()
    {
        var (world, protocol, pulls) = await PlaceAsync(0, 1, 2, 3);
        var singleSampleId = await PullAsync(world, pulls[0]);
        await RecordAnalysisAsync(singleSampleId, world.Analyst.Id, approve: true,
            ("Assay", 98.5m, "98.5 %", "%", "NLT 95 %", ResultStatus.AlertLimitExceeded));

        var multiPassingSampleId = await PullAsync(world, pulls[1], When.AddMonths(1));
        await RecordAnalysisAsync(multiPassingSampleId, world.Analyst.Id, approve: true,
            ("Assay", 99.1m, "99.1 %", "%", "95 - 105 %", ResultStatus.WithinLimits),
            ("Water", 1.2m, "1.2 %", "%", "NMT 2.0 %", ResultStatus.WithinLimits));

        var multiFailingSampleId = await PullAsync(world, pulls[2], When.AddMonths(2));
        await RecordAnalysisAsync(multiFailingSampleId, world.Analyst.Id, approve: true,
            ("Assay", 99.0m, "99.0 %", "%", "95 - 105 %", ResultStatus.WithinLimits),
            ("Impurity", 0.45m, "0.45 %", "%", "NMT 0.30 %", ResultStatus.AlertLimitExceeded));

        var oosSampleId = await PullAsync(world, pulls[3], When.AddMonths(3));
        await RecordAnalysisAsync(oosSampleId, world.Analyst.Id, approve: false,
            ("Assay", 82.0m, "82.0 %", "%", "95 - 105 %", ResultStatus.OutOfSpecification));
        var oosNumber = $"OOS-{Guid.NewGuid():N}"[..20];
        int oosId;
        int causeId;
        uint oosVersion;
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var cause = new OosCauseCategory { Name = $"Cause-{oosNumber}", IsActive = true };
            arrange.OosCauseCategories.Add(cause);
            var sample = await arrange.Samples.SingleAsync(s => s.Id == oosSampleId);
            sample.OosGroupCode = oosNumber;
            var orderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == oosSampleId).Select(o => o.Id).SingleAsync();
            var inv = new OosInvestigation
            {
                Number = oosNumber, SampleId = oosSampleId, SectionId = world.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.PhaseTwo, OpenedAtUtc = When.UtcDateTime, OpenedByUserId = world.Head.Id,
                TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            };
            arrange.OosInvestigations.Add(inv);
            await arrange.SaveChangesAsync();
            var signed = await new ElectronicSignatureService(arrange, new FixedTime(When)).SignAsync(world.Head.Id, Password,
                SignatureMeaning.OosPhaseOneConcluded, nameof(OosInvestigation), inv.Id, null, null);
            await arrange.SaveChangesAsync();
            inv.PhaseOneSignatureId = signed.Id;
            inv.PhaseOneSignedAtUtc = signed.SignedAt;
            inv.PhaseOneSignedByUserId = world.Head.Id;
            await arrange.SaveChangesAsync();
            oosId = inv.Id;
            causeId = cause.Id;
            oosVersion = inv.Version;
        }

        var grids = await _scenario.ActAsync(null, s => s.Results.GetResultsAsync(protocol.Protocol.Id, world.Head.Id));
        var cells = Assert.Single(Assert.Single(grids).Rows).Cells;
        Assert.Equal(4, cells.Count);

        Assert.Equal(nameof(ResultStatus.AlertLimitExceeded), Assert.Single(cells[0].Values).ResultStatus);
        Assert.Equal(nameof(ResultStatus.AlertLimitExceeded), cells[0].ResultStatus);

        Assert.All(cells[1].Values, v => Assert.Equal(nameof(ResultStatus.WithinLimits), v.ResultStatus));
        Assert.Equal(nameof(ResultStatus.WithinLimits), cells[1].ResultStatus);

        Assert.Equal([nameof(ResultStatus.WithinLimits), nameof(ResultStatus.AlertLimitExceeded)],
            cells[2].Values.Select(v => v.ResultStatus));
        Assert.Equal(nameof(ResultStatus.OutOfSpecification), cells[2].ResultStatus);

        Assert.Equal(nameof(ResultStatus.OutOfSpecification), Assert.Single(cells[3].Values).ResultStatus);
        Assert.Equal(StabilityResultsService.UnderInvestigation, cells[3].ResultStatus);

        await ConcludeAsync(world, new(oosId, oosSampleId, oosNumber, causeId, oosVersion), OosConclusion.Confirmed);
        var confirmedGrids = await _scenario.ActAsync(null, s => s.Results.GetResultsAsync(protocol.Protocol.Id, world.Head.Id));
        var confirmedOosCell = Assert.Single(Assert.Single(confirmedGrids).Rows).Cells[3];
        Assert.Equal(nameof(ResultStatus.OutOfSpecification), Assert.Single(confirmedOosCell.Values).ResultStatus);
        Assert.Equal(nameof(ResultStatus.OutOfSpecification), confirmedOosCell.ResultStatus);

        var csv = Encoding.UTF8.GetString(await _scenario.ActAsync(null, s => s.Results.ExportCsvAsync(protocol.Protocol.Id, world.Head.Id)));
        var csvRows = ParseCsv(csv).Where(r => r["Test"] == world.TestCode).ToList();
        Assert.All(csvRows, r =>
        {
            Assert.DoesNotContain(r["Parameter status"], new[] { "Conforms", "DoesNotConform", "NoResult" });
            Assert.DoesNotContain(r["Test status"], new[] { "Conforms", "DoesNotConform", "NoResult" });
        });
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Grid_shows_no_value_for_phase_one_invalidated_oos_without_replacement()
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var sampleId = await PullAsync(world, Assert.Single(pulls));
        var performer = await _seed.UserAsync(RoleType.Analyst, [PermissionConstants.OosContribute, ..ActionGuardScenarios.AnalystCodes], world.Section);
        await RecordAsync(sampleId, performer.Id, "99", approve: false);
        var oosNumber = $"OOS-{Guid.NewGuid():N}"[..20];
        int invId;
        int causeId;
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var cause = new OosCauseCategory { Name = $"LabError-{oosNumber}", IsActive = true };
            arrange.OosCauseCategories.Add(cause);
            var orderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == sampleId).Select(o => o.Id).SingleAsync();
            var inv = new OosInvestigation
            {
                Number = oosNumber, SampleId = sampleId, SectionId = world.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.PhaseOne, OpenedAtUtc = When.UtcDateTime, OpenedByUserId = world.Head.Id,
                TemplateSnapshotJson = """{"items":[{"phase":1,"key":"check"}]}""",
                Results = [new() { TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            };
            arrange.OosInvestigations.Add(inv);
            await arrange.SaveChangesAsync();
            invId = inv.Id;
            causeId = cause.Id;
        }
        await using (var act = fixture.CreateDbContext(new FixedTime(When)))
            await TestServiceFactory.OosInvestigation(act).AddAnalystStatementAsync(invId, "Analyst error confirmed", performer.Id);
        await using (var act = fixture.CreateDbContext(new FixedTime(When)))
            await TestServiceFactory.OosInvestigation(act).AnswerChecklistAsync(invId, 1, "check", OosChecklistAnswer.Yes, null, performer.Id);
        uint version;
        await using (var read = fixture.CreateDbContext())
            version = await read.OosInvestigations.AsNoTracking().Where(i => i.Id == invId).Select(i => i.Version).SingleAsync();
        await using (var act = fixture.CreateDbContext(new FixedTime(When)))
            await TestServiceFactory.OosInvestigation(act).SignPhaseOneAsync(invId,
                new(OosPhaseOneAssessment.LaboratoryErrorConfirmed, causeId, "Lab dilution error", Password),
                version, world.Head.Id, null);

        var cell = await CellAsync(world, protocol);
        Assert.Empty(cell.Values);
        Assert.Equal(oosNumber, cell.OosNumber);
        Assert.True(cell.OosUnderInvestigation);
        Assert.Equal(StabilityResultsService.UnderInvestigation, cell.ResultStatus);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    [Trait("Requirement", "FS-STB-010")]
    public async Task Trend_returns_numeric_points_and_limits_for_each_limit_set()
    {
        var (world, protocol, pulls) = await PlaceAsync(0, 1);
        var first = await PullAsync(world, pulls[0]);
        await RecordAsync(first, world.Analyst.Id, "4");
        int limitId;
        await using (var read = fixture.CreateDbContext())
            limitId = await read.Specifications.AsNoTracking()
                .Where(s => s.StabilityLimitSetId != null && s.ItemId == world.Item.Id && s.TestCode == world.TestCode)
                .Select(s => s.Id).SingleAsync();
        var amendment = await _scenario.AuthorChangeAsync(world, protocol,
            new(Limits: [new(limitId, new UpdateSpecificationRequest(world.TestCode, Unit: "mg", ParameterName: "Value",
                LimitType: LimitType.NotMoreThan, UpperLimit: 5m))]));
        await _scenario.ActAsync(amendment.Version, s => s.Amendments.ApproveAmendmentAsync(amendment.Id, Password, world.Approver.Id));
        var second = await PullAsync(world, pulls[1], When.AddMonths(1));
        await RecordAsync(second, world.Analyst.Id, "3");
        var trend = await _scenario.ActAsync(null, s => s.Results.GetTrendAsync(protocol.Protocol.Id, world.TestCode, world.Head.Id));
        Assert.Equal([4m, 3m], trend.Points.Select(p => p.Value));
        Assert.Equal([10m, 5m], trend.Limits.Select(l => l.Upper));
        Assert.Equal(trend.Limits.Select(l => (int?)l.LimitSetId), trend.Points.Select(p => p.LimitSetId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Export_logs_the_complete_scoped_results_csv()
    {
        var (world, protocol, _) = await PlaceAsync(0, 1, 2, 3);
        var bytes = await _scenario.ActAsync(null, s => s.Results.ExportCsvAsync(protocol.Protocol.Id, world.Head.Id));
        var csv = Encoding.UTF8.GetString(bytes);
        var csvRows = ParseCsv(csv);
        Assert.Equal(4, csvRows.Count);
        Assert.All(csvRows, r =>
        {
            Assert.Equal(world.TestCode, r["Test"]);
            Assert.Equal("Scheduled", r["Pull status"]);
        });
        Assert.Equal(["0", "1", "2", "3"], csvRows.Select(r => r["Months"]));
        await using var verify = fixture.CreateDbContext();
        var log = await verify.DataExportLogs.AsNoTracking().SingleAsync(e => e.UserId == world.Head.Id && e.ExportType == "StabilityResultsCsv");
        Assert.Equal(4, log.RowCount);
        Assert.Contains(protocol.Protocol.Id.ToString(), log.FilterJson);
        await AuditAsync(verify, nameof(DataExportLog), log.Id, world.Head.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_refuses_and_lists_scheduled_and_undecided_pulls()
    {
        var (world, protocol, pulls) = await PlaceAsync(0, 1);
        await PullAsync(world, pulls[0]);
        var signed = await SignAsync(world, protocol);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, refused.Code);
        foreach (var pull in pulls)
            Assert.Contains($"pull {pull.Id},", refused.Parameters?["pulls"]);
        await AssertUnissuedAsync(world, protocol, signed);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Conclusion_signer_cannot_approve_even_with_approval_permission()
    {
        var (world, protocol, _) = await PlaceAsync(0);
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(3));
        var dual = await _seed.UserAsync(RoleType.SectionHead, [PermissionConstants.StabilityManage, PermissionConstants.StabilityView,
            PermissionConstants.StabilityApprove], world.Section);
        var signed = await SignAsync(world, protocol, dual.Id);

        var refused = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, dual.Id)));
        Assert.Equal(MessageCodes.StabilityIndependentApprovalRequired, refused.Code);
        await AssertUnissuedAsync(world, protocol, signed);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Report_requires_current_version_correct_password_and_signed_conclusion_before_approval()
    {
        var (world, protocol, _) = await PlaceAsync(0);
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(3));
        var id = protocol.Protocol.Id;
        var draft = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Reports.CreateDraftAsync(id, world.Head.Id));
        var staleDraft = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
            _scenario.ActAsync(protocol.Protocol.Version - 1, s => s.Reports.CreateDraftAsync(id, world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(staleDraft).Code);
        var staleUpload = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
            _scenario.ActAsync(draft.Version - 1, s => s.Attachments.UploadAsync(id, "stale.txt", "stale"u8.ToArray(), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(staleUpload).Code);
        var outOfOrder = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(draft.Version,
            s => s.Reports.ApproveAsync(id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, outOfOrder.Code);
        var wrong = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(draft.Version,
            s => s.Reports.SignConclusionAsync(id, new(Conclusion, "wrong"), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrong.Code);
        var staleConclusion = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(draft.Version - 1,
            s => s.Reports.SignConclusionAsync(id, new(Conclusion, Password), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(staleConclusion).Code);
        await AssertUnissuedAsync(world, protocol, draft);

        var signed = await _scenario.ActAsync(draft.Version,
            s => s.Reports.SignConclusionAsync(id, new(Conclusion, Password), world.Head.Id));
        var stale = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(draft.Version,
            s => s.Reports.ApproveAsync(id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(stale).Code);
        var noPermission = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(id, Password, world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityAccessDenied, noPermission.Code);
        var wrongApproval = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(id, "wrong", world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrongApproval.Code);
        await AssertUnissuedAsync(world, protocol, signed);
        await using var verify = fixture.CreateDbContext();
        var reportId = Assert.IsType<int>(signed.Id);
        await AuditAsync(verify, nameof(StabilityReport), reportId, world.Head.Id, "Create");
        var conclusionAudit = await AuditAsync(verify, nameof(StabilityReport), reportId, world.Head.Id, "Update");
        Assert.Equal(Conclusion, conclusionAudit.Reason);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_freezes_the_snapshot_completes_the_study_and_prints_signatures()
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var sampleId = await PullAsync(world, Assert.Single(pulls));
        await RecordAsync(sampleId, world.Analyst.Id, "4.25");
        var signed = await SignAsync(world, protocol);
        var issued = await _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id));
        await RecordAsync(sampleId, world.Analyst.Id, "8.75");

        var report = await _scenario.ActAsync(null, s => s.Reports.GetAsync(protocol.Protocol.Id, world.Head.Id));
        Assert.Equal("4.25", Assert.Single(Assert.Single(Assert.Single(report.Snapshot.Results).Rows).Cells[0].Values).Value);
        Assert.Equal("8.75", Assert.Single((await CellAsync(world, protocol)).Values).Value);
        Assert.Equal(When.UtcDateTime, issued.IssuedAtUtc);
        Assert.Equal(2, report.Signatures.Count);
        Assert.Contains($"(v{signed.Version})", report.Signatures.Single(s => s.Meaning == SignatureMeaning.StabilityReportApproved).Comment);
        var bytes = await _scenario.ActAsync(null, s => s.Reports.GetPdfAsync(protocol.Protocol.Id, world.Head.Id));
        using var pdf = PdfDocument.Open(bytes);
        var text = string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
        Assert.Contains(world.Head.FullName, text);
        Assert.Contains(world.Approver.FullName, text);
        Assert.Contains("I sign the conclusion of this stability report.", text);
        Assert.Contains("I approve this stability report.", text);
        Assert.Contains("TRENDS", text);
        Assert.Contains("Months", text);
        Assert.Contains("2036-09-08 10:00 UTC", text);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(StabilityProtocolStatus.Completed, await check.StabilityProtocols.AsNoTracking()
            .Where(p => p.Id == protocol.Protocol.Id).Select(p => p.Status).SingleAsync());
        await AuditAsync(check, nameof(StabilityReport), Assert.IsType<int>(issued.Id), world.Approver.Id, "Update");
        await AuditAsync(check, nameof(StabilityProtocol), protocol.Protocol.Id, world.Approver.Id, "Update");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Issued_report_and_attachments_reject_update_delete_and_truncate()
    {
        var (world, protocol, _) = await PlaceAsync(0);
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(3));
        var draft = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Reports.CreateDraftAsync(protocol.Protocol.Id, world.Head.Id));
        var files = new TestStorage();
        StabilityAttachmentUpload uploaded;
        await using (var act = fixture.CreateDbContext(new FixedTime(When)))
        {
            act.ExpectedVersion = draft.Version;
            uploaded = await new StabilityTestServices(act, new FixedTime(When), storage: files).Attachments.UploadAsync(
                protocol.Protocol.Id, "evaluation.txt", "Independent evaluation"u8.ToArray(), world.Head.Id);
        }
        var signed = await _scenario.ActAsync(uploaded.ReportVersion, s =>
            s.Reports.SignConclusionAsync(protocol.Protocol.Id, new(Conclusion, Password), world.Head.Id));
        var issued = await _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id));
        var id = Assert.IsType<int>(issued.Id);
        var attachmentId = uploaded.Attachment.Id;
        await AssertDatabaseRejectsAsync($"""UPDATE "StabilityReports" SET "Conclusion" = 'changed' WHERE "Id" = {id}""");
        await AssertDatabaseRejectsAsync($"""DELETE FROM "StabilityReports" WHERE "Id" = {id}""");
        await AssertDatabaseRejectsAsync("""TRUNCATE "StabilityReports" CASCADE""", "Table StabilityReports is append-only");
        await AssertDatabaseRejectsAsync($"""UPDATE "StabilityReportAttachments" SET "OriginalFileName" = 'changed' WHERE "Id" = {attachmentId}""");
        await AssertDatabaseRejectsAsync($"""DELETE FROM "StabilityReportAttachments" WHERE "Id" = {attachmentId}""");
        await AssertDatabaseRejectsAsync("""TRUNCATE "StabilityReportAttachments" CASCADE""", "Table StabilityReportAttachments is append-only");
        await AssertDatabaseRejectsAsync($"""
            INSERT INTO "StabilityReportAttachments" ("ReportId", "OriginalFileName", "ContentType", "StorageKey", "UploadedAtUtc",
                "UploadedByUserId", "ContentSha256", "FileSizeBytes")
            SELECT "ReportId", 'late.txt', "ContentType", "StorageKey", "UploadedAtUtc", "UploadedByUserId", "ContentSha256", "FileSizeBytes"
            FROM "StabilityReportAttachments" WHERE "Id" = {attachmentId}
            """);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(Conclusion, await check.StabilityReports.AsNoTracking().Where(r => r.Id == id).Select(r => r.Conclusion).SingleAsync());
        var evidence = Assert.Single(issued.Snapshot.Attachments);
        Assert.Equal(attachmentId, evidence.Id);
        await AuditAsync(check, nameof(StabilityReportAttachment), attachmentId, world.Head.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_refuses_when_batch_unplaced_or_zero_placements_and_discontinued_keeps_status()
    {
        var world = await _scenario.SeedAsync();
        var created = await _scenario.CreateAsync(world);
        var saved = await _scenario.ActAsync(created.Version, s => s.Protocols.SaveDraftAsync(created.Id,
            new([new("B1-" + world.Item.Code, Today.AddMonths(-1), Today.AddYears(2), "100", "Blister"),
                 new("B2-" + world.Item.Code, Today.AddMonths(-1), Today.AddYears(2), "100", "Blister")],
                [new(world.StorageId, "Blister", "Upright", 1, [_scenario.Point(world, 0)])]), world.Head.Id));
        var authored = await _scenario.AuthorAsync(world, saved);
        var approved = await _scenario.ApproveAsync(world, authored);
        var detail = await _scenario.ActAsync(null, s => s.Protocols.GetAsync(approved.Id, world.Head.Id));
        await _scenario.AssignAsync(world, world.Chamber);

        var zeroDraft = await _scenario.ActAsync(detail.Protocol.Version, s => s.Reports.CreateDraftAsync(detail.Protocol.Id, world.Head.Id));
        var zeroSigned = await _scenario.ActAsync(zeroDraft.Version, s => s.Reports.SignConclusionAsync(detail.Protocol.Id, new(Conclusion, Password), world.Head.Id));
        var zeroRefused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(zeroSigned.Version,
            s => s.Reports.ApproveAsync(detail.Protocol.Id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, zeroRefused.Code);
        Assert.Contains("B1-" + world.Item.Code, zeroRefused.Parameters?["pulls"]);
        Assert.Contains("B2-" + world.Item.Code, zeroRefused.Parameters?["pulls"]);

        var firstBatch = detail.Batches.Single(b => b.BatchNumber == "B1-" + world.Item.Code);
        await _scenario.ActAsync(detail.Protocol.Version, s => s.Placements.PlaceAsync(detail.Protocol.Id,
            new(firstBatch.Id, Assert.Single(detail.Conditions).Id, world.Chamber.Id, 3, Today), world.Analyst.Id));
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(3));

        var partialRefused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(zeroSigned.Version,
            s => s.Reports.ApproveAsync(detail.Protocol.Id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, partialRefused.Code);
        Assert.DoesNotContain("B1-" + world.Item.Code, partialRefused.Parameters?["pulls"]);
        Assert.Contains("B2-" + world.Item.Code, partialRefused.Parameters?["pulls"]);
        await AssertUnissuedAsync(world, detail, zeroSigned);

        await _scenario.ActAsync(detail.Protocol.Version, s => s.Protocols.DiscontinueAsync(detail.Protocol.Id,
            new(null, null, "Stop study early", Password), world.Approver.Id));
        var issued = await _scenario.ActAsync(zeroSigned.Version,
            s => s.Reports.ApproveAsync(detail.Protocol.Id, Password, world.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(StabilityProtocolStatus.Discontinued, await check.StabilityProtocols.AsNoTracking()
            .Where(p => p.Id == detail.Protocol.Id).Select(p => p.Status).SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Attachments_refused_after_conclusion_signed_by_service_and_trigger()
    {
        var (world, protocol, _) = await PlaceAsync(0);
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(3));
        var draft = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Reports.CreateDraftAsync(protocol.Protocol.Id, world.Head.Id));
        var files = new TestStorage();
        StabilityAttachmentUpload uploaded;
        await using (var act = fixture.CreateDbContext(new FixedTime(When)))
        {
            act.ExpectedVersion = draft.Version;
            uploaded = await new StabilityTestServices(act, new FixedTime(When), storage: files).Attachments.UploadAsync(
                protocol.Protocol.Id, "pre.txt", "Before signature"u8.ToArray(), world.Head.Id);
        }
        var reportId = Assert.IsType<int>(draft.Id);
        await using (var checkPre = fixture.CreateDbContext())
            Assert.False(await checkPre.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.EntityName == nameof(StabilityReport) && a.EntityId == reportId.ToString() && a.Action == "Update"));

        var signed = await _scenario.ActAsync(uploaded.ReportVersion, s =>
            s.Reports.SignConclusionAsync(protocol.Protocol.Id, new(Conclusion, Password), world.Head.Id));
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(async () =>
        {
            await using var act = fixture.CreateDbContext(new FixedTime(When));
            act.ExpectedVersion = signed.Version;
            await new StabilityTestServices(act, new FixedTime(When), storage: files).Attachments.UploadAsync(
                protocol.Protocol.Id, "late.txt", "After signature"u8.ToArray(), world.Head.Id);
        });
        Assert.Equal(MessageCodes.StabilityTransitionRefused, refused.Code);

        await AssertDatabaseRejectsAsync($"""
            INSERT INTO "StabilityReportAttachments" ("ReportId", "OriginalFileName", "ContentType", "StorageKey", "UploadedAtUtc",
                "UploadedByUserId", "ContentSha256", "FileSizeBytes")
            SELECT "ReportId", 'late.txt', "ContentType", "StorageKey", "UploadedAtUtc", "UploadedByUserId", "ContentSha256", "FileSizeBytes"
            FROM "StabilityReportAttachments" WHERE "Id" = {uploaded.Attachment.Id}
            """);

        await using var verify = fixture.CreateDbContext();
        Assert.Single(await verify.StabilityReportAttachments.AsNoTracking().Where(a => a.ReportId == reportId).ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    [Trait("Requirement", "FS-STB-010")]
    public async Task Every_results_and_report_operation_enforces_section_scope()
    {
        var (world, protocol, _) = await PlaceAsync(0);
        var signed = await SignAsync(world, protocol);
        var outsider = await _seed.UserAsync(RoleType.SectionHead, [PermissionConstants.StabilityView,
            PermissionConstants.StabilityManage, PermissionConstants.StabilityApprove], await _seed.SectionAsync());
        var id = protocol.Protocol.Id;
        Func<StabilityTestServices, Task>[] operations =
        [
            s => s.Results.GetResultsAsync(id, outsider.Id),
            s => s.Results.GetTrendAsync(id, world.TestCode, outsider.Id),
            s => s.Results.ExportCsvAsync(id, outsider.Id),
            s => s.Reports.GetAsync(id, outsider.Id),
            s => s.Reports.GetPdfAsync(id, outsider.Id),
            s => s.Reports.CreateDraftAsync(id, outsider.Id),
            s => s.Reports.SignConclusionAsync(id, new(Conclusion, Password), outsider.Id),
            s => s.Reports.ApproveAsync(id, Password, outsider.Id),
            s => s.Attachments.UploadAsync(id, "note.txt", "restricted"u8.ToArray(), outsider.Id),
            s => s.Attachments.DownloadAsync(id, 1, outsider.Id)
        ];
        foreach (var operation in operations)
        {
            var exception = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(signed.Version, async s =>
            {
                await operation(s);
                return true;
            }));
            Assert.Equal(MessageCodes.StabilityAccessDenied, exception.Code);
        }
        await AssertUnissuedAsync(world, protocol, signed);
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.DataExportLogs.AsNoTracking().AnyAsync(x => x.UserId == outsider.Id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(x => x.UserId == outsider.Id && x.EntityName == nameof(StabilityReport)));
    }

    // After an invalidated OOS the origin sample is decided; the arranged fixture leaves it under approval.
    private async Task DecideOriginAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext();
        (await db.Samples.AsTracking().SingleAsync(s => s.Id == sampleId)).Status = SampleStatus.Approved;
        await db.SaveChangesAsync();
    }

    private async Task VoidDirectAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext();
        (await db.Samples.AsTracking().SingleAsync(s => s.Id == sampleId)).Status = SampleStatus.Voided;
        await db.SaveChangesAsync();
    }

    // G89 D2: the retest sample whose result the report would use is voided -> the report is blocked like a voided pulled
    // sample, the pull can be replaced, and nothing of the old sample or its retests is used afterwards.
    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_reportable_retest_blocks_the_report_until_the_pull_is_replaced()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        Assert.Equal("4", Assert.Single((await CellAsync(world, protocol)).Values).Value);
        await DecideOriginAsync(oos.SampleId);
        await VoidDirectAsync(retestId);

        var pullRow = Assert.Single(Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        Assert.False(pullRow.SampleVoided);
        Assert.True(pullRow.RetestSampleVoided);
        Assert.True(pullRow.CanReplaceVoided);
        Assert.True(pullRow.CanCloseMissed);
        var signed = await SignAsync(world, protocol);
        var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, blocked.Code);
        Assert.Contains("retest sample", blocked.Message);
        Assert.Contains("was voided", blocked.Message);
        await AssertUnissuedAsync(world, protocol, signed);

        var replacement = await _scenario.ActAsync(pullRow.Version, s => s.Pulls.ReplaceVoidedAsync(pullRow.Id,
            new(world.Chamber.Id, 1), world.Analyst.Id), When.AddDays(1));
        await RecordAsync(Assert.IsType<int>(replacement.SampleId), world.Analyst.Id, "5");
        var after = await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id));
        var rows = Assert.Single(after).Pulls;
        Assert.Equal(replacement.Id, rows.Single(p => p.Id == pullRow.Id).ReplacedByPullId);
        Assert.False(rows.Single(p => p.Id == pullRow.Id).CanReplaceVoided);
        var cell = await CellAsync(world, protocol);
        Assert.Equal("5", Assert.Single(cell.Values).Value);
        Assert.Equal(replacement.SampleId, cell.SampleId);
        Assert.Null(cell.OosNumber);
        var issued = await _scenario.ActAsync(signed.Version, s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
        // D1: the investigation of the old sample is still listed, with its number.
        Assert.Contains(issued.Snapshot.Investigations, i => i.Number == oos.Number);
        var text = string.Join(" ", StabilityReportDocument.Build(issued).Blocks.OfType<MicroLIMS.Application.Abstractions.Pdf.ListBlock>()
            .SelectMany(b => b.Rows).Select(r => r.Left + " " + r.Right));
        Assert.Contains("Retest sample", text);
        Assert.Contains("was voided and the pull replaced", text);
        Assert.Equal(pullRow.VoidedRetestReference, issued.Snapshot.Investigations.Single(i => i.Number == oos.Number).VoidedRetestReference);
        var values = issued.Snapshot.Results.SelectMany(g => g.Rows).SelectMany(r => r.Cells).SelectMany(c => c.Values).Select(v => v.Value).ToList();
        Assert.Equal(["5"], values);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_retest_the_report_would_not_use_does_not_block_while_a_valid_reportable_one_exists()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        int other;
        await using (var read = fixture.CreateDbContext())
            other = await read.Samples.AsNoTracking().Where(s => s.OriginSampleId == oos.SampleId && s.Id != retestId).Select(s => s.Id).SingleAsync();
        await DecideOriginAsync(oos.SampleId);
        await VoidDirectAsync(other);

        var row = Assert.Single(Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        Assert.False(row.RetestSampleVoided);
        Assert.False(row.CanReplaceVoided);
        Assert.Equal("4", Assert.Single((await CellAsync(world, protocol)).Values).Value);
        var signed = await SignAsync(world, protocol);
        var issued = await _scenario.ActAsync(signed.Version, s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
    }

    private async Task<(World World, StabilityProtocolDetail Protocol, StabilityPull[] Pulls)> PlaceAsync(params int[] months)
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, months);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 3 * months.Length);
        return (world, protocol, await _scenario.PullsAsync(placement.Id));
    }

    private async Task<int> PullAsync(World world, StabilityPull pull, DateTimeOffset? at = null)
    {
        var result = await _scenario.ActAsync(pull.Version,
            s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), world.Analyst.Id), at);
        return Assert.IsType<int>(result.SampleId);
    }

    private async Task RecordAsync(int sampleId, int analyst, string value, bool invalidated = false, bool approve = true)
    {
        await using var arrange = fixture.CreateDbContext(new FixedTime(When));
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        var order = await arrange.TestOrders.SingleAsync(o => o.SampleId == sampleId);
        order.Status = approve ? ApprovalStatus.Approved : ApprovalStatus.Reviewed;
        sample.Status = approve ? SampleStatus.Approved : SampleStatus.UnderApproval;
        var signoff = await arrange.SampleSectionSignoffs.SingleOrDefaultAsync(s => s.SampleId == sample.Id && s.SectionId == order.SectionId);
        if (signoff is null)
        {
            signoff = new() { SampleId = sample.Id, SectionId = order.SectionId };
            arrange.SampleSectionSignoffs.Add(signoff);
        }
        signoff.Status = approve ? SectionSignoffStatus.Approved : SectionSignoffStatus.UnderApproval;
        arrange.Results.Add(new()
        {
            TestOrderId = order.Id, EnteredByUserId = analyst, EnteredAt = When.UtcDateTime, RawValue = value,
            InvalidatedAt = invalidated ? When.UtcDateTime : null, InvalidatedByUserId = invalidated ? analyst : null,
            InvalidationReason = invalidated ? "Retired after session reset" : null
        });
        await arrange.SaveChangesAsync();
    }

    private async Task RecordAnalysisAsync(int sampleId, int analyst, bool approve,
        params (string Parameter, decimal NumericValue, string Display, string Unit, string Limit, ResultStatus Status)[] parameters)
    {
        var time = new FixedTime(When);
        await using var arrange = fixture.CreateDbContext(time);
        var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
        var order = await arrange.TestOrders.SingleAsync(o => o.SampleId == sampleId);
        order.Status = approve ? ApprovalStatus.Approved : ApprovalStatus.Reviewed;
        sample.Status = approve ? SampleStatus.Approved : SampleStatus.UnderApproval;
        var signoff = await arrange.SampleSectionSignoffs.SingleOrDefaultAsync(s => s.SampleId == sample.Id && s.SectionId == order.SectionId);
        if (signoff is null)
        {
            signoff = new() { SampleId = sample.Id, SectionId = order.SectionId };
            arrange.SampleSectionSignoffs.Add(signoff);
        }
        signoff.Status = approve ? SectionSignoffStatus.Approved : SectionSignoffStatus.UnderApproval;
        var sig = await new ElectronicSignatureService(arrange, time).SignAsync(analyst, Password,
            SignatureMeaning.Reviewed, nameof(TestOrder), order.Id, null, null);
        await arrange.SaveChangesAsync();
        var analysis = new TestAnalysis
        {
            TestOrderId = order.Id,
            AnalysisType = WorkflowType.Measurement,
            AnalysedAt = When.UtcDateTime,
            EnteredByUserId = analyst,
            EnteredAt = When.UtcDateTime,
            SignatureId = sig.Id,
            ParameterResults = parameters.Select(p => new ParameterResult
            {
                TestOrderId = order.Id,
                ParameterName = p.Parameter,
                ReportedValue = p.NumericValue,
                ReportedDisplay = p.Display,
                Unit = p.Unit,
                SpecLimit = p.Limit,
                ComparisonStatus = p.Status
            }).ToList()
        };
        arrange.TestAnalyses.Add(analysis);
        await arrange.SaveChangesAsync();
    }

    private static List<Dictionary<string, string>> ParseCsv(string csv)
    {
        var lines = csv.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);
        var headers = SplitCsvLine(lines[0]);
        return lines.Skip(1).Select(line =>
        {
            var fields = SplitCsvLine(line);
            return headers.Select((h, i) => (h, i < fields.Count ? fields[i] : ""))
                .ToDictionary(x => x.h, x => x.Item2);
        }).ToList();
    }

    private static List<string> SplitCsvLine(string line)
    {
        var fields = new List<string>();
        var current = new StringBuilder();
        var inQuotes = false;
        for (var i = 0; i < line.Length; i++)
        {
            var c = line[i];
            if (inQuotes)
            {
                if (c == '"' && i + 1 < line.Length && line[i + 1] == '"')
                {
                    current.Append('"');
                    i++;
                }
                else if (c == '"')
                    inQuotes = false;
                else
                    current.Append(c);
            }
            else if (c == '"')
                inQuotes = true;
            else if (c == ',')
            {
                fields.Add(current.ToString());
                current.Clear();
            }
            else
                current.Append(c);
        }
        fields.Add(current.ToString());
        return fields;
    }

    private async Task<(World World, StabilityProtocolDetail Protocol, OosFixture Oos, int RetestId)> ArrangeOosAsync(bool approveRetests = false)
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var sampleId = await PullAsync(world, Assert.Single(pulls));
        await RecordAsync(sampleId, world.Analyst.Id, "99", approve: false);
        var reviewer = await _seed.ReviewerAsync(world.Section);
        var one = await _seed.AnalystAsync(world.Section);
        var two = await _seed.AnalystAsync(world.Section);
        var time = new FixedTime(When);
        var number = $"OOS-{Guid.NewGuid():N}"[..20];
        int causeId;
        int orderId;
        int investigationId;
        uint version;
        await using (var arrange = fixture.CreateDbContext(time))
        {
            if (!await arrange.CausesOfTesting.AnyAsync(c => c.Name == "Retest"))
                arrange.CausesOfTesting.Add(new() { Name = "Retest", IsActive = true });
            var cause = new OosCauseCategory { Name = $"Cause {number}", IsActive = true };
            arrange.OosCauseCategories.Add(cause);
            var sample = await arrange.Samples.SingleAsync(s => s.Id == sampleId);
            sample.OosGroupCode = number;
            orderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == sampleId).Select(o => o.Id).SingleAsync();
            var investigation = new OosInvestigation
            {
                Number = number, SampleId = sampleId, SectionId = world.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.PhaseTwo, OpenedAtUtc = When.UtcDateTime, OpenedByUserId = reviewer.Id,
                TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            };
            arrange.OosInvestigations.Add(investigation);
            await arrange.SaveChangesAsync();
            var signed = await new ElectronicSignatureService(arrange, time).SignAsync(world.Head.Id, Password,
                SignatureMeaning.OosPhaseOneConcluded, nameof(OosInvestigation), investigation.Id, null, null);
            await arrange.SaveChangesAsync();
            investigation.PhaseOneSignatureId = signed.Id;
            investigation.PhaseOneSignedAtUtc = signed.SignedAt;
            investigation.PhaseOneSignedByUserId = world.Head.Id;
            await arrange.SaveChangesAsync();
            version = investigation.Version;
            investigationId = investigation.Id;
            causeId = cause.Id;
        }
        OosRetestPlanDto plan;
        await using (var draft = fixture.CreateDbContext(time))
            plan = await OosRetestPlanPostgresTests.Service(draft).DraftAsync(investigationId,
                new(OosRetestSource.NewSample, 2, [orderId], [one.Id, two.Id], "Use protocol limits.", null, 2),
                version, world.Head.Id);
        await using (var sign = fixture.CreateDbContext(time))
            await OosRetestPlanPostgresTests.Service(sign).SignAndCreateAsync(plan.Id, Password, plan.InvestigationVersion, world.Head.Id, null);

        int selected;
        int other;
        await using (var read = fixture.CreateDbContext())
        {
            selected = Assert.IsType<int>(await read.OosRetestPlans.AsNoTracking().Where(p => p.Id == plan.Id)
                .Select(p => p.ReportableSampleId).SingleAsync());
            other = await read.OosRetestPlanSamples.AsNoTracking().Where(l => l.PlanId == plan.Id && l.SampleId != selected)
                .Select(l => l.SampleId).SingleAsync();
            version = await read.OosInvestigations.AsNoTracking().Where(i => i.Id == investigationId).Select(i => i.Version).SingleAsync();
        }
        await RecordAsync(other, one.Id, "7", approve: approveRetests);
        await RecordAsync(selected, two.Id, "4", approve: approveRetests);
        return (world, protocol, new(investigationId, sampleId, number, causeId, version), selected);
    }

    private async Task ConcludeAsync(World world, OosFixture oos, OosConclusion conclusion)
    {
        await using var act = fixture.CreateDbContext(new FixedTime(When));
        await TestServiceFactory.OosInvestigation(act).ConcludeAsync(oos.Id,
            new(conclusion, oos.CauseId, "Review completed.", "Investigation conclusion", Password), oos.Version, world.Head.Id, null);
    }

    private async Task<StabilityResultCell> CellAsync(World world, StabilityProtocolDetail protocol)
    {
        var grids = await _scenario.ActAsync(null, s => s.Results.GetResultsAsync(protocol.Protocol.Id, world.Head.Id));
        return Assert.Single(Assert.Single(Assert.Single(grids).Rows).Cells);
    }

    private async Task<StabilityReportResponse> SignAsync(World world, StabilityProtocolDetail protocol, int? actor = null)
    {
        var draft = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Reports.CreateDraftAsync(protocol.Protocol.Id, world.Head.Id));
        return await _scenario.ActAsync(draft.Version, s =>
            s.Reports.SignConclusionAsync(protocol.Protocol.Id, new(Conclusion, Password), actor ?? world.Head.Id));
    }

    private async Task AssertUnissuedAsync(World world, StabilityProtocolDetail protocol, StabilityReportResponse before)
    {
        await using var verify = fixture.CreateDbContext();
        var saved = await verify.StabilityReports.AsNoTracking().SingleAsync(r => r.Id == before.Id);
        Assert.Equal(before.Version, saved.Version);
        Assert.Null(saved.IssuedAtUtc);
        Assert.Null(saved.SnapshotJson);
        Assert.Null(saved.ApprovalSignatureId);
        Assert.Equal(StabilityProtocolStatus.Approved, await verify.StabilityProtocols.AsNoTracking()
            .Where(p => p.Id == protocol.Protocol.Id).Select(p => p.Status).SingleAsync());
        Assert.False(await verify.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == nameof(StabilityReport)
            && s.EntityId == saved.Id && s.MeaningOfSignature == SignatureMeaning.StabilityReportApproved));
    }

    private async Task AssertDatabaseRejectsAsync(string sql, string? truncateMessage = null)
    {
        await using var act = fixture.CreateDbContext();
        await using var tx = await act.Database.BeginTransactionAsync();
        var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(sql));
        if (truncateMessage is null) Assert.Equal("55000", error.SqlState);
        else Assert.Contains(truncateMessage, error.MessageText);
        await tx.RollbackAsync();
    }

    private sealed record OosFixture(int Id, int SampleId, string Number, int CauseId, uint Version);

    private sealed class TestStorage : IFileStorageService
    {
        private readonly Dictionary<string, byte[]> _files = new();

        public Task<string> SaveAsync(string path, byte[] bytes)
        {
            _files.Add(path, bytes);
            return Task.FromResult(path);
        }

        public Task<byte[]> ReadAsync(string path) => Task.FromResult(_files[path]);
    }
}
