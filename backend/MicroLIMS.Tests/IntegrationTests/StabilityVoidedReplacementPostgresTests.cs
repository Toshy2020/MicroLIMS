using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

// G89: a voided stability sample is replaced by a new pull row (or the time point is closed as missed); the earlier
// row is never touched and the report never uses the voided sample.
[Collection("PostgresDatabaseCollection")]
public sealed partial class StabilityVoidedReplacementPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);
    private const string LateReason = "Chamber door fault delayed the replacement pull.";

    private sealed record Study(World World, StabilityProtocolDetail Protocol, StabilityPlacementResponse Placement, StabilityPull Pull, int SampleId);

    // Month zero is pulled at the placement date; the window is [today, today + 2 days].
    private async Task<Study> VoidedAsync(int units = 10, bool expired = false)
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, units);
        var scheduled = Assert.Single(await _scenario.PullsAsync(placement.Id));
        if (expired)
        {
            // Placement needs a current calibration; it lapses afterwards.
            await using var lapse = fixture.CreateDbContext();
            (await lapse.Equipment.AsTracking().SingleAsync(e => e.Id == world.Chamber.Id)).CalibrationDueDate = When.UtcDateTime.AddDays(-1);
            await lapse.SaveChangesAsync();
        }
        var first = await _scenario.ActAsync(scheduled.Version, s => s.Pulls.PullAsync(scheduled.Id,
            new(world.Chamber.Id, 2, expired ? "Calibration due, study continues" : null, expired ? Password : null),
            expired ? world.Head.Id : world.Analyst.Id));
        var sampleId = Assert.IsType<int>(first.SampleId);
        await VoidSampleAsync(sampleId);
        return new(world, protocol, placement, await RowAsync(scheduled.Id), sampleId);
    }

    // A voided sample is read only: it is written open and voided last.
    private async Task VoidSampleAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext();
        (await db.Samples.AsTracking().SingleAsync(s => s.Id == sampleId)).Status = SampleStatus.Voided;
        await db.SaveChangesAsync();
    }

    private async Task ApproveSampleAsync(int sampleId)
    {
        await using var db = fixture.CreateDbContext();
        var sample = await db.Samples.AsTracking().SingleAsync(s => s.Id == sampleId);
        var order = await db.TestOrders.AsTracking().SingleAsync(o => o.SampleId == sampleId);
        order.Status = ApprovalStatus.Approved;
        sample.Status = SampleStatus.Approved;
        db.SampleSectionSignoffs.Add(new() { SampleId = sampleId, SectionId = order.SectionId, Status = SectionSignoffStatus.Approved });
        await db.SaveChangesAsync();
    }

    private async Task<StabilityPull> RowAsync(int id)
    {
        await using var read = fixture.CreateDbContext();
        return await read.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == id);
    }

    private async Task<List<StabilityPull>> RowsAsync(int placementId)
    {
        await using var read = fixture.CreateDbContext();
        return await read.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == placementId).OrderBy(p => p.Id).ToListAsync();
    }

    private Task<StabilityPullResponse> ReplaceAsync(Study s, int actor, ReplaceVoidedPullRequest? request = null, DateTimeOffset? at = null, uint? version = null) =>
        _scenario.ActAsync(version ?? s.Pull.Version, x => x.Pulls.ReplaceVoidedAsync(s.Pull.Id,
            request ?? new(s.World.Chamber.Id, 2), actor), at ?? When.AddDays(1));

    private Task<StabilityPullResponse> CloseAsync(Study s, int actor, string reason = "No units left in the chamber.", string password = Password,
        DateTimeOffset? at = null, uint? version = null) =>
        _scenario.ActAsync(version ?? s.Pull.Version, x => x.Pulls.CloseMissedAsync(s.Pull.Id, new(reason, password), actor), at ?? When.AddDays(1));

    private async Task AssertNoReplacementAsync(Study s)
    {
        var rows = await RowsAsync(s.Pull.PlacementId);
        var only = Assert.Single(rows);
        Assert.Equal(s.Pull.Version, only.Version);
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.StabilityPulls.AsNoTracking().AnyAsync(p => p.ReplacesPullId == s.Pull.Id));
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(g => g.EntityType == nameof(StabilityPull)
            && g.MeaningOfSignature >= SignatureMeaning.StabilityPullReplacedLate && g.UserId == s.World.Head.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Replace_inside_the_window_creates_a_new_row_and_sample_and_leaves_the_old_row_untouched()
    {
        var s = await VoidedAsync();
        var response = await ReplaceAsync(s, s.World.Analyst.Id);

        await using var check = fixture.CreateDbContext();
        var rows = await check.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == s.Pull.PlacementId).OrderBy(p => p.Id).ToListAsync();
        Assert.Equal(2, rows.Count);
        var old = rows[0];
        var replacement = rows[1];
        Assert.Equal(response.Id, replacement.Id);
        Assert.Equal(s.Pull.Version, old.Version);
        Assert.Equal(s.SampleId, old.SampleId);
        Assert.Equal(StabilityPullStatus.Pulled, old.Status);
        Assert.Equal(s.Pull.UnitsTaken, old.UnitsTaken);

        Assert.Equal(old.Id, replacement.ReplacesPullId);
        Assert.Equal(StabilityPullStatus.Pulled, replacement.Status);
        Assert.Equal(old.TimePointId, replacement.TimePointId);
        Assert.Equal(old.WindowEnd, replacement.WindowEnd);
        Assert.Equal(When.AddDays(1).UtcDateTime, replacement.PulledAtUtc);
        Assert.Equal(s.World.Analyst.Id, replacement.PulledByUserId);
        Assert.Equal(2, replacement.UnitsTaken);
        Assert.False(replacement.ReplacedLate);
        Assert.Null(replacement.DeviationRecordId);
        Assert.Null(replacement.ReplacementSignatureId);
        var sample = await check.Samples.AsNoTracking().SingleAsync(x => x.StabilityPullId == replacement.Id);
        Assert.NotEqual(s.SampleId, sample.Id);
        Assert.Equal(sample.Id, replacement.SampleId);
        Assert.Equal(SampleStatus.Voided, await check.Samples.AsNoTracking().Where(x => x.Id == s.SampleId).Select(x => x.Status).SingleAsync());
        await AuditAsync(check, nameof(StabilityPull), replacement.Id, s.World.Analyst.Id, "Create");
        var update = await AuditAsync(check, nameof(StabilityPull), replacement.Id, s.World.Analyst.Id, "Update");
        Assert.Contains(nameof(StabilityPull.SampleId), update.NewValue);
        await AuditAsync(check, nameof(Sample), sample.Id, s.World.Analyst.Id, "Create");

        // The units of the voided pull stay taken: 10 placed, 2 + 2 taken.
        var inventory = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(4, inventory.UnitsPulled);
        Assert.Equal(6, inventory.UnitsLeft);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Late_replacement_needs_manage_a_reason_and_the_password_then_keeps_the_real_date_and_links_a_deviation()
    {
        var s = await VoidedAsync();
        var late = When.AddDays(5);

        await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
            ReplaceAsync(s, s.World.Analyst.Id, new(s.World.Chamber.Id, 2, null, Password, LateReason), late));
        var noReason = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, null), late));
        Assert.Equal(MessageCodes.StabilityReplacementSignatureRequired, noReason.Code);
        var noPassword = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, null, LateReason), late));
        Assert.Equal(MessageCodes.StabilityReplacementSignatureRequired, noPassword.Code);
        var wrong = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, "wrong", LateReason), late));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrong.Code);
        await AssertNoReplacementAsync(s);
        await using (var none = fixture.CreateDbContext())
            Assert.False(await none.QualityRecords.AsNoTracking().AnyAsync(r => r.RaisedByUserId == s.World.Head.Id));

        var done = await ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, LateReason), late);

        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == done.Id);
        Assert.True(row.ReplacedLate);
        Assert.Equal(StabilityPullStatus.Pulled, row.Status);
        Assert.Equal(late.UtcDateTime, row.PulledAtUtc);
        Assert.Equal(LateReason, row.ReplacementReason);
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(g => g.Id == row.ReplacementSignatureId);
        Assert.Equal(SignatureMeaning.StabilityPullReplacedLate, signature.MeaningOfSignature);
        Assert.Equal(nameof(StabilityPull), signature.EntityType);
        Assert.Equal(row.Id, signature.EntityId);
        Assert.Equal(s.World.Head.Id, signature.UserId);
        Assert.Null(row.JustificationSignatureId);
        var deviation = await check.QualityRecords.AsNoTracking().Include(r => r.Links).SingleAsync(r => r.Id == row.DeviationRecordId);
        Assert.Equal(QualityRecordType.Deviation, deviation.Type);
        Assert.Equal(s.World.Head.Id, deviation.RaisedByUserId);
        Assert.Contains(deviation.Links, l => l.TargetType == QualityLinkTargetType.StabilityProtocol && l.TargetId == s.Protocol.Protocol.Id);
        Assert.Contains(deviation.Links, l => l.TargetType == QualityLinkTargetType.Item && l.TargetId == s.World.Item.Id);
        Assert.Contains(LateReason, deviation.Description);
        var update = await AuditAsync(check, nameof(StabilityPull), row.Id, s.World.Head.Id, "Update");
        Assert.Contains(nameof(StabilityPull.ReplacedLate), update.NewValue);
        await AuditAsync(check, nameof(QualityRecord), deviation.Id, s.World.Head.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Late_replacement_from_an_expired_chamber_records_both_reasons_with_one_password()
    {
        var s = await VoidedAsync(expired: true);
        var done = await ReplaceAsync(s, s.World.Head.Id,
            new(s.World.Chamber.Id, 2, "Calibration certificate pending", Password, LateReason), When.AddDays(5));

        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == done.Id);
        Assert.Equal("Calibration certificate pending", row.CalibrationJustification);
        Assert.Equal(LateReason, row.ReplacementReason);
        var meanings = await check.ElectronicSignatures.AsNoTracking().Where(g => g.EntityType == nameof(StabilityPull) && g.EntityId == row.Id)
            .Select(g => g.MeaningOfSignature).ToListAsync();
        Assert.Equal([SignatureMeaning.StabilityPullJustified, SignatureMeaning.StabilityPullReplacedLate], meanings.Order().ToArray());
        Assert.NotNull(row.JustificationSignatureId);
        Assert.NotNull(row.ReplacementSignatureId);
        Assert.NotNull(row.DeviationRecordId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Replace_refused_when_no_units_are_left_and_nothing_is_written()
    {
        var s = await VoidedAsync(units: 3);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(s, s.World.Analyst.Id));
        Assert.Equal(MessageCodes.StabilityInsufficientUnits, refused.Code);
        await AssertNoReplacementAsync(s);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(1, await check.Samples.AsNoTracking().CountAsync(x => x.ItemId == s.World.Item.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Close_as_missed_signs_links_a_deviation_and_takes_no_units()
    {
        var s = await VoidedAsync(units: 3);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => CloseAsync(s, s.World.Analyst.Id));
        var wrong = await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(s, s.World.Head.Id, password: "wrong"));
        Assert.Equal(MessageCodes.StabilitySignatureRefused, wrong.Code);
        await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(s, s.World.Head.Id, reason: "  "));
        await AssertNoReplacementAsync(s);

        var closed = await CloseAsync(s, s.World.Head.Id);

        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == closed.Id);
        Assert.Equal(StabilityPullStatus.Missed, row.Status);
        Assert.Equal(s.Pull.Id, row.ReplacesPullId);
        Assert.Null(row.SampleId);
        Assert.Null(row.UnitsTaken);
        Assert.Equal("No units left in the chamber.", row.ReplacementReason);
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(g => g.Id == row.ReplacementSignatureId);
        Assert.Equal(SignatureMeaning.StabilityPullClosedMissed, signature.MeaningOfSignature);
        Assert.Equal(row.Id, signature.EntityId);
        var deviation = await check.QualityRecords.AsNoTracking().Include(r => r.Links).SingleAsync(r => r.Id == row.DeviationRecordId);
        Assert.Contains(deviation.Links, l => l.TargetType == QualityLinkTargetType.StabilityProtocol && l.TargetId == s.Protocol.Protocol.Id);
        Assert.Equal(s.Pull.Version, (await RowAsync(s.Pull.Id)).Version);
        await AuditAsync(check, nameof(StabilityPull), row.Id, s.World.Head.Id, "Create");
        var inventory = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(2, inventory.UnitsPulled);
        Assert.Equal(1, inventory.UnitsLeft);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_pull_whose_sample_is_not_voided_or_is_already_replaced_is_refused_and_a_voided_replacement_can_be_replaced_again()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 10);
        var scheduled = Assert.Single(await _scenario.PullsAsync(placement.Id));
        await _scenario.ActAsync(scheduled.Version, x => x.Pulls.PullAsync(scheduled.Id, new(world.Chamber.Id, 2), world.Analyst.Id));
        var live = new Study(world, protocol, placement, await RowAsync(scheduled.Id), 0);
        foreach (var action in new Func<Task>[] { () => ReplaceAsync(live, world.Head.Id), () => CloseAsync(live, world.Head.Id) })
            Assert.Equal(MessageCodes.StabilityPullNotVoided, (await Assert.ThrowsAsync<BusinessRuleException>(action)).Code);
        await VoidSampleAsync(Assert.IsType<int>(live.Pull.SampleId));

        var first = await ReplaceAsync(live, world.Analyst.Id);
        var again = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(live, world.Analyst.Id));
        Assert.Equal(MessageCodes.StabilityPullAlreadyReplaced, again.Code);
        Assert.Equal(MessageCodes.StabilityPullAlreadyReplaced, (await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(live, world.Head.Id))).Code);
        Assert.Equal(2, (await RowsAsync(placement.Id)).Count);

        await VoidSampleAsync(Assert.IsType<int>(first.SampleId));
        var second = await ReplaceAsync(new Study(world, protocol, placement, await RowAsync(first.Id), 0), world.Analyst.Id);
        var rows = await RowsAsync(placement.Id);
        Assert.Equal([scheduled.Id, first.Id, second.Id], rows.Select(r => r.Id).ToArray());
        Assert.Equal([null, scheduled.Id, first.Id], rows.Select(r => r.ReplacesPullId).ToArray());

        // The results grid, the inventory flags and the units all use the current row.
        var grids = await _scenario.ActAsync(null, x => x.Results.GetResultsAsync(protocol.Protocol.Id, world.Head.Id));
        var cell = Assert.Single(Assert.Single(Assert.Single(grids).Rows).Cells);
        Assert.Equal(second.Id, cell.PullId);
        Assert.Equal(second.SampleId, cell.SampleId);
        var inventory = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id)));
        Assert.Equal(6, inventory.UnitsPulled);
        Assert.Equal(4, inventory.UnitsLeft);
        Assert.Equal([true, true, false], inventory.Pulls.OrderBy(p => p.Id).Select(p => p.IsReplaced).ToArray());
        var current = inventory.Pulls.Single(p => p.Id == second.Id);
        Assert.False(current.CanReplaceVoided);
        Assert.False(current.SampleVoided);
        Assert.Equal(first.SampleId, current.ReplacesSampleId);
        var middle = inventory.Pulls.Single(p => p.Id == first.Id);
        Assert.True(middle.SampleVoided);
        Assert.NotNull(middle.SampleReference);
        Assert.Equal(middle.SampleReference, current.ReplacesSampleReference);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task The_report_stays_blocked_until_the_voided_pull_is_replaced_and_decided_or_closed_as_missed()
    {
        var s = await VoidedAsync();
        var draft = await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Reports.CreateDraftAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        var signed = await _scenario.ActAsync(draft.Version, x => x.Reports.SignConclusionAsync(s.Protocol.Protocol.Id,
            new("Study reviewed against the limits.", Password), s.World.Head.Id));
        var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, blocked.Code);
        Assert.Contains($"pull {s.Pull.Id},", blocked.Parameters?["pulls"]);
        Assert.Contains("sample voided", blocked.Parameters?["pulls"]);

        // Replaced, but the replacement is not decided yet: the report stays blocked, now on the replacement.
        var replacement = await ReplaceAsync(s, s.World.Analyst.Id);
        var stillBlocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id)));
        Assert.Contains($"pull {replacement.Id},", stillBlocked.Parameters?["pulls"]);
        Assert.DoesNotContain($"pull {s.Pull.Id},", stillBlocked.Parameters?["pulls"]);

        await ApproveSampleAsync(Assert.IsType<int>(replacement.SampleId));
        var issued = await _scenario.ActAsync(signed.Version, x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
        var inventory = Assert.Single(issued.Snapshot.Inventory);
        var shown = inventory.Pulls.Single(p => p.Id == replacement.Id);
        Assert.Equal(s.Pull.Id, shown.ReplacesPullId);
        Assert.False(shown.ReplacedLate);
        Assert.NotNull(shown.ReplacesSampleReference);
        Assert.Equal(replacement.Id, Assert.Single(Assert.Single(Assert.Single(issued.Snapshot.Results).Rows).Cells).PullId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Closing_as_missed_frees_the_report_which_shows_the_gap()
    {
        var s = await VoidedAsync(units: 3);
        var closed = await CloseAsync(s, s.World.Head.Id);
        var draft = await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Reports.CreateDraftAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        var signed = await _scenario.ActAsync(draft.Version, x => x.Reports.SignConclusionAsync(s.Protocol.Protocol.Id,
            new("Study reviewed with one missed time point.", Password), s.World.Head.Id));
        var issued = await _scenario.ActAsync(signed.Version, x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
        var cell = Assert.Single(Assert.Single(Assert.Single(issued.Snapshot.Results).Rows).Cells);
        Assert.Equal(closed.Id, cell.PullId);
        Assert.Equal(StabilityPullStatus.Missed, cell.PullStatus);
        Assert.Empty(cell.Values);
        var shown = Assert.Single(issued.Snapshot.Inventory).Pulls.Single(p => p.Id == closed.Id);
        Assert.Equal(StabilityPullStatus.Missed, shown.Status);
        Assert.NotNull(shown.DeviationRecordId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_discontinued_protocol_refuses_a_new_pull_but_may_close_the_voided_pull_as_missed()
    {
        var s = await VoidedAsync();
        await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Protocols.DiscontinueAsync(s.Protocol.Protocol.Id,
            new(null, null, "Withdraw the product", Password), s.World.Approver.Id));
        // Discontinuing needs approver rights; the approver is not a section member with Pull, so close with the head.
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(s, s.World.Analyst.Id));
        Assert.Equal(MessageCodes.StabilityProtocolNotApproved, refused.Code);
        var closed = await CloseAsync(s, s.World.Head.Id);
        Assert.Equal(StabilityPullStatus.Missed, closed.Status);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Two_users_replacing_the_same_pull_at_once_give_one_new_row_and_one_clean_refusal()
    {
        var s = await VoidedAsync();
        var attempts = new[] { s.World.Analyst.Id, s.World.Head.Id }
            .Select(actor => Task.Run(async () =>
            {
                try { return (Ok: await ReplaceAsync(s, actor), Error: (Exception?)null); }
                catch (Exception ex) { return (Ok: null, Error: ex); }
            })).ToArray();
        var results = await Task.WhenAll(attempts);
        Assert.Single(results, r => r.Ok is not null);
        var failure = Assert.Single(results, r => r.Error is not null).Error;
        var refused = Assert.IsType<BusinessRuleException>(failure);
        Assert.Equal(MessageCodes.StabilityPullAlreadyReplaced, refused.Code);
        Assert.Equal(2, (await RowsAsync(s.Pull.PlacementId)).Count);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(2, await check.Samples.AsNoTracking().CountAsync(x => x.ItemId == s.World.Item.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task The_unique_index_is_a_backstop_against_a_second_replacement_of_the_same_pull()
    {
        var s = await VoidedAsync();
        await ReplaceAsync(s, s.World.Analyst.Id);
        await using var db = fixture.CreateDbContext();
        db.StabilityPulls.Add(new StabilityPull
        {
            PlacementId = s.Pull.PlacementId, TimePointId = s.Pull.TimePointId, TargetDate = s.Pull.TargetDate,
            WindowStart = s.Pull.WindowStart, WindowEnd = s.Pull.WindowEnd, Status = StabilityPullStatus.Missed, ReplacesPullId = s.Pull.Id
        });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_stale_version_and_another_section_are_refused_for_every_replacement_action()
    {
        var s = await VoidedAsync();
        var stale = s.Pull.Version - 1;
        var other = await new ActionGuardScenarios(fixture).SectionAsync();
        var outsider = await new ActionGuardScenarios(fixture).UserAsync(RoleType.SectionHead,
            [PermissionConstants.StabilityView, PermissionConstants.StabilityManage, PermissionConstants.StabilityPull], other);

        var conflict1 = await Assert.ThrowsAnyAsync<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(() => ReplaceAsync(s, s.World.Analyst.Id, version: stale));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(conflict1).Code);
        var conflict2 = await Assert.ThrowsAnyAsync<Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException>(() => CloseAsync(s, s.World.Head.Id, version: stale));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(conflict2).Code);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => ReplaceAsync(s, outsider.Id));
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => CloseAsync(s, outsider.Id));
        await AssertNoReplacementAsync(s);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Month_zero_release_sample_that_was_voided_is_replaced_by_linking_another_approved_sample()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 1);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var zero = (await _scenario.PullsAsync(placement.Id))[0];
        var batch = Assert.Single(protocol.Batches).BatchNumber;
        var testing = await new ActionGuardScenarios(fixture).SectionAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            (await arrange.TestDefinitions.SingleAsync(t => t.Code == world.ExtraCode)).SectionId = testing.Id;
            arrange.UserOrgMemberships.Add(new UserOrgMembership { UserId = world.Head.Id, SectionId = testing.Id, DepartmentId = testing.DepartmentId });
            await arrange.SaveChangesAsync();
        }
        var firstRelease = await ReleaseSampleAsync(world, testing.Id, batch);
        var secondRelease = await ReleaseSampleAsync(world, testing.Id, batch);
        await _scenario.ActAsync(zero.Version, x => x.Pulls.LinkTimeZeroAsync(zero.Id, new(firstRelease, Password), world.Head.Id));
        var linked = await RowAsync(zero.Id);

        // Report is open once the release sample is voided (the old rule let a voided link through).
        var notVoided = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(linked.Version,
            x => x.Pulls.ReplaceTimeZeroAsync(zero.Id, new(secondRelease, Password), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityPullNotVoided, notVoided.Code);
        await VoidSampleAsync(firstRelease);
        var pulls = await _scenario.PullsAsync(placement.Id);
        var draft = await _scenario.ActAsync(protocol.Protocol.Version, x => x.Reports.CreateDraftAsync(protocol.Protocol.Id, world.Head.Id));
        var signed = await _scenario.ActAsync(draft.Version, x => x.Reports.SignConclusionAsync(protocol.Protocol.Id, new("Reviewed.", Password), world.Head.Id));
        var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            x => x.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id)));
        Assert.Contains($"pull {zero.Id},", blocked.Parameters?["pulls"]);

        await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(linked.Version,
            x => x.Pulls.ReplaceTimeZeroAsync(zero.Id, new(secondRelease, "wrong"), world.Head.Id)));
        Assert.Equal(pulls.Length, (await RowsAsync(placement.Id)).Count);
        var replaced = await _scenario.ActAsync(linked.Version,
            x => x.Pulls.ReplaceTimeZeroAsync(zero.Id, new(secondRelease, Password), world.Head.Id));

        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == replaced.Id);
        Assert.Equal(StabilityPullStatus.LinkedTimeZero, row.Status);
        Assert.Equal(zero.Id, row.ReplacesPullId);
        Assert.Equal(secondRelease, row.SampleId);
        var signature = await check.ElectronicSignatures.AsNoTracking().SingleAsync(g => g.Id == row.TimeZeroSignatureId);
        Assert.Equal(SignatureMeaning.StabilityTimeZeroLinked, signature.MeaningOfSignature);
        Assert.Equal(row.Id, signature.EntityId);
        Assert.Equal(linked.Version, (await RowAsync(zero.Id)).Version);
        Assert.Equal(MessageCodes.StabilityPullAlreadyReplaced, (await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(linked.Version,
            x => x.Pulls.ReplaceTimeZeroAsync(zero.Id, new(secondRelease, Password), world.Head.Id)))).Code);
        await AuditAsync(check, nameof(StabilityPull), row.Id, world.Head.Id, "Update");
    }

    private async Task<int> ReleaseSampleAsync(World world, int testingSectionId, string batch)
    {
        var time = new FixedTime(When.AddDays(-1));
        int sampleId;
        await using (var receive = fixture.CreateDbContext(time))
        {
            var cause = await receive.CausesOfTesting.AsNoTracking().Where(c => c.IsActive && !c.RequiresTestSelection)
                .OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();
            var stage = await receive.ProductionStages.AsNoTracking().Where(s => s.Role == ProductionStageRole.Finished)
                .Select(s => s.Name).FirstAsync();
            var receiver = new ProductWorkflowEngine(receive, new ReferenceNumberGenerator(receive, time), time);
            var sample = await receiver.ReceiveAsync(new(world.Item.Id, cause, "2 units", world.Analyst.FullName, batch,
                Guid.NewGuid().ToString("N"), null, null, stage, world.Analyst.Id, [testingSectionId]));
            sampleId = sample.Id;
        }
        await using var approve = fixture.CreateDbContext();
        (await approve.Samples.AsTracking().SingleAsync(s => s.Id == sampleId)).Status = SampleStatus.Approved;
        await approve.SaveChangesAsync();
        return sampleId;
    }
}
