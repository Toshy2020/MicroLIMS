using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using Scenario = MicroLIMS.Tests.IntegrationTests.RetentionDisposalScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RET-005")]
public sealed class RetentionRulePostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    public async Task Retention_end_month_end_clamps()
    {
        var w = await Scenario.SeedAsync(fixture);
        var sampleId = await w.AddSampleAsync(fixture);
        var rule = await CreateAsync(w, RetentionBasis.MonthsAfterReceipt, 1);
        var registered = await w.RegisterAsync(fixture, sampleId);
        await AssertScheduleAsync(w, registered.Id, rule.Id, new DateOnly(2026, 2, 28));
    }

    [PostgresFact]
    public async Task Expiry_basis_applies_item_override_and_leaves_null_without_expiry()
    {
        var w = await Scenario.SeedAsync(fixture);
        var expiry = new DateTime(2026, 5, 31, 8, 0, 0, DateTimeKind.Utc);
        var withExpiry = await w.AddSampleAsync(fixture, expiry);
        var withoutExpiry = await w.AddSampleAsync(fixture);
        var categoryRule = await CreateAsync(w, RetentionBasis.MonthsAfterReceipt, 1);
        var itemRule = await CreateAsync(w, RetentionBasis.MonthsAfterExpiry, 1, w.Item);
        var first = await w.RegisterAsync(fixture, withExpiry);
        var second = await w.RegisterAsync(fixture, withoutExpiry);
        await AssertScheduleAsync(w, first.Id, itemRule.Id, new DateOnly(2026, 6, 30));
        await AssertScheduleAsync(w, second.Id, itemRule.Id, null);

        await using var read = fixture.CreateDbContext();
        var rules = await Scenario.Rules(read).ListAsync(w.Head, w.Section);
        Assert.Equal(new[] { categoryRule.Id, itemRule.Id }.Order(), rules.Select(r => r.Id).Order());
        Assert.Empty(await Scenario.Rules(read).ListAsync(w.Outsider, null));
        Assert.Equal(itemRule, await Scenario.Rules(read).GetAsync(itemRule.Id, w.Head));
        await Assert.ThrowsAsync<NotFoundException>(() => Scenario.Rules(read).GetAsync(itemRule.Id, w.Outsider));
    }

    [PostgresFact]
    public async Task Rule_change_applies_only_to_new_registrations_until_reasoned_recalculation()
    {
        var w = await Scenario.SeedAsync(fixture);
        var firstId = await w.AddSampleAsync(fixture);
        var secondId = await w.AddSampleAsync(fixture);
        var thirdId = await w.AddSampleAsync(fixture);
        var rule = await CreateAsync(w, RetentionBasis.MonthsAfterReceipt, 1);
        var first = await w.RegisterAsync(fixture, firstId);
        var second = await w.RegisterAsync(fixture, secondId);

        // A checked-out sample is eligible for recalculation too.
        await using (var move = fixture.CreateDbContext(Scenario.Time))
            await TestServiceFactory.Custody(move, Scenario.Time).MoveAsync(second.Id, RetainedSampleEventKind.TakenOut,
                new(Reason: "Inspection"), second.Version, w.Head);

        RetentionRuleDto updated;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            updated = await Scenario.Rules(act).UpdateAsync(rule.Id, new(RetentionBasis.MonthsAfterReceipt, 2, true), rule.Version, w.Head);
        var third = await w.RegisterAsync(fixture, thirdId);
        await AssertScheduleAsync(w, first.Id, rule.Id, new DateOnly(2026, 2, 28));
        await AssertScheduleAsync(w, third.Id, rule.Id, new DateOnly(2026, 3, 31));

        const string reason = "Apply the approved revised schedule.";
        await using (var refused = fixture.CreateDbContext())
        {
            var service = Scenario.Rules(refused);
            await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
                service.RecalculateOpenAsync(rule.Id, reason, rule.Version, w.Head));
            await Assert.ThrowsAsync<NotFoundException>(() =>
                service.RecalculateOpenAsync(rule.Id, reason, updated.Version, w.Outsider));
            Assert.Equal(MessageCodes.RetentionReasonRequired, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.RecalculateOpenAsync(rule.Id, " ", updated.Version, w.Head))).Code);
        }
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            Assert.Equal(3, await Scenario.Rules(act).RecalculateOpenAsync(rule.Id, reason, updated.Version, w.Head));

        await using var verify = fixture.CreateDbContext();
        var saved = await verify.RetentionRules.AsNoTracking().SingleAsync(r => r.Id == rule.Id);
        Assert.Equal(2, saved.Months);
        Assert.Equal(updated.Version, saved.Version);
        await RetentionAuditAssert.UpdatedAsync(verify, nameof(RetentionRule), rule.Id, w.Head, "Months", 1, 2);
        foreach (var id in new[] { first.Id, second.Id, third.Id })
        {
            var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == id);
            Assert.Equal(new DateOnly(2026, 3, 31), row.RetentionEndDate);
            var evt = await verify.RetainedSampleEvents.AsNoTracking()
                .SingleAsync(e => e.RetainedSampleId == id && e.Kind == RetainedSampleEventKind.Corrected);
            Assert.Equal(reason, evt.Reason);
            Assert.Equal(w.Head, evt.ActorUserId);
            Assert.Equal(Scenario.Now.UtcDateTime, evt.OccurredAtUtc);
            await RetentionAuditAssert.CreatedAsync(verify, nameof(RetainedSampleEvent), evt.Id, w.Head, "Reason", reason);
            var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(RetainedSample)
                && a.EntityId == id.ToString() && a.Action == "Update" && a.Reason == reason);
            Assert.Equal(w.Head, audit.UserId);
            RetentionAuditAssert.Values(audit, "RetentionEndDate",
                id == third.Id ? "2026-03-31" : "2026-02-28", "2026-03-31");
        }
    }

    [PostgresFact]
    public async Task Invalid_duplicate_and_cross_section_rule_writes_are_refused()
    {
        var w = await Scenario.SeedAsync(fixture);
        var valid = await CreateAsync(w, RetentionBasis.MonthsAfterReceipt, 1);
        await using (var act = fixture.CreateDbContext())
        {
            var service = Scenario.Rules(act);
            var request = new CreateRetentionRuleRequest(w.Section, SampleCategory.FinishedProduct, null, RetentionBasis.MonthsAfterReceipt, 1);
            await Assert.ThrowsAsync<CodedAccessDeniedException>(() => service.CreateAsync(request, w.Outsider));
            Assert.Equal(MessageCodes.RetentionRuleInvalid, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.CreateAsync(request with { Months = 601 }, w.Head))).Code);
            Assert.Equal(MessageCodes.RetentionRuleDuplicate, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.CreateAsync(request, w.Head))).Code);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(valid.Id, await verify.RetentionRules.AsNoTracking().Where(r => r.SectionId == w.Section).Select(r => r.Id).SingleAsync());
        Assert.Single(await verify.AuditLogs.AsNoTracking().Where(a => a.UserId == w.Head && a.EntityName == nameof(RetentionRule)).ToListAsync());
    }

    [PostgresFact]
    public async Task Expiry_basis_uses_calendar_date_without_west_of_utc_timezone_shift()
    {
        var w = await Scenario.SeedAsync(fixture);
        var nyClock = new LabClock(Scenario.Time, LabClock.ResolveTimeZone("America/New_York"));
        var midMonthSample = await w.AddSampleAsync(fixture, new DateTime(2026, 6, 15, 0, 0, 0, DateTimeKind.Utc));
        var monthEndSample = await w.AddSampleAsync(fixture, new DateTime(2026, 5, 31, 0, 0, 0, DateTimeKind.Utc));
        var receiptSample = await w.AddSampleAsync(fixture, section: w.OtherSection);
        await using (var arrange = fixture.CreateDbContext())
        {
            var s = await arrange.Samples.SingleAsync(x => x.Id == receiptSample);
            s.ReceivedAt = new DateTime(2026, 6, 15, 2, 0, 0, DateTimeKind.Utc);
            await arrange.SaveChangesAsync();
        }

        var expiryRule = await CreateAsync(w, RetentionBasis.MonthsAfterExpiry, 12);
        RetentionRuleDto receiptRule;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            receiptRule = await new RetentionRuleService(act, new UserSectionScopeService(act), new PermissionService(act), nyClock)
                .CreateAsync(new(w.OtherSection, SampleCategory.FinishedProduct, null, RetentionBasis.MonthsAfterReceipt, 1), w.Outsider);

        RetainedSampleSummaryDto midMonthReg, monthEndReg, receiptReg;
        await using (var regDb = fixture.CreateDbContext(Scenario.Time))
        {
            var svc = new RetainedSampleService(regDb, new UserSectionScopeService(regDb), nyClock,
                new AuditEventService(regDb, new DatabaseSequenceHelper(regDb)), Scenario.Time);
            midMonthReg = (await svc.RegisterManualAsync(new(midMonthSample, 5, "g", null, null, w.Section), w.Head)).Summary;
            monthEndReg = (await svc.RegisterManualAsync(new(monthEndSample, 5, "g", null, null, w.Section), w.Head)).Summary;
            receiptReg = (await svc.RegisterManualAsync(new(receiptSample, 5, "g", null, null, w.OtherSection), w.Outsider)).Summary;
        }
        await AssertScheduleAsync(w, midMonthReg.Id, expiryRule.Id, new DateOnly(2027, 6, 15));

        RetentionRuleDto updated;
        await using (var updDb = fixture.CreateDbContext(Scenario.Time))
        {
            var rulesSvc = new RetentionRuleService(updDb, new UserSectionScopeService(updDb), new PermissionService(updDb), nyClock);
            updated = await rulesSvc.UpdateAsync(expiryRule.Id, new(RetentionBasis.MonthsAfterExpiry, 1, true), expiryRule.Version, w.Head);
            Assert.Equal(2, await rulesSvc.RecalculateOpenAsync(expiryRule.Id, "Verify month-end clamp", updated.Version, w.Head));
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(new DateOnly(2026, 6, 30),
            await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == monthEndReg.Id).Select(r => r.RetentionEndDate).SingleAsync());
        Assert.Equal(receiptRule.Id,
            await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == receiptReg.Id).Select(r => r.RetentionRuleId).SingleAsync());
        Assert.Equal(new DateOnly(2026, 7, 14),
            await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == receiptReg.Id).Select(r => r.RetentionEndDate).SingleAsync());
    }

    private async Task<RetentionRuleDto> CreateAsync(Scenario w, RetentionBasis basis, int months, int? item = null)
    {
        RetentionRuleDto rule;
        await using (var act = fixture.CreateDbContext(Scenario.Time))
            rule = await Scenario.Rules(act).CreateAsync(new(w.Section, SampleCategory.FinishedProduct, item, basis, months), w.Head);
        await using var verify = fixture.CreateDbContext();
        await RetentionAuditAssert.CreatedAsync(verify, nameof(RetentionRule), rule.Id, w.Head, "Months", months);
        return rule;
    }

    private async Task AssertScheduleAsync(Scenario w, int retainedId, int ruleId, DateOnly? expected)
    {
        await using var verify = fixture.CreateDbContext();
        var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == retainedId);
        Assert.Equal(ruleId, row.RetentionRuleId);
        Assert.Equal(expected, row.RetentionEndDate);
        await RetentionAuditAssert.CreatedAsync(verify, nameof(RetainedSample), retainedId, w.Head, "RetentionEndDate", expected);
    }
}
