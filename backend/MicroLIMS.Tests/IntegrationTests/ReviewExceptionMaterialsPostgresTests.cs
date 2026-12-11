using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Materials and equipment source: every lot and instrument a test used is judged at the recorded time of use,
// with the expiry or due date that was in force then (from the audit trail), by lab calendar date. The source
// reads no clock: a "now" set years away changes nothing. Every row is real, in PostgreSQL.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-015")]
[Trait("Requirement", "FS-REV-013")]
public class ReviewExceptionMaterialsPostgresTests(PostgresTestFixture fixture)
{
    // Lab time is Africa/Cairo, UTC+2 in winter.
    private static DateTime Day(int month, int day) => new(2026, month, day, 0, 0, 0, DateTimeKind.Utc);
    private static DateTime At(int month, int day, int hour, int minute = 0, int second = 0) => new(2026, month, day, hour, minute, second, DateTimeKind.Utc);
    private static readonly DateTime Used = At(11, 26, 12);
    private static readonly DateTime FarDue = Day(12, 31).AddYears(5);

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s, ILabClock? clock = null, bool all = false)
    {
        await using var actDb = fixture.CreateDbContext();
        var list = await ReviewExceptionScenario.CreateFullService(actDb, clock).ComputeAsync(s.SampleId, s.SectionId);
        return all ? list : list.Where(e => e.Group == ReviewExceptionGroup.MaterialsEquipment).ToList();
    }

    // One order with a stage 1 incubation started at `start` on a medium lot expiring on `expiry`, in an incubator due on `incubatorDue`.
    private static async Task<(int Order, int Lot, int Incubator)> IncubatedOrderAsync(
        ReviewExceptionScenario s, DateTime expiry, DateTime? start = null, DateTime? incubatorDue = null)
    {
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order, lotExpiry: expiry);
        var incubator = await s.AddEquipmentAsync(incubatorDue ?? FarDue);
        await s.AddIncubationAsync(order, start ?? Used, null, mediaId: lot, incubatorId: incubator);
        return (order, lot, incubator);
    }

    // ---- expiry judged at the time of use ----

    [PostgresFact]
    public async Task Expiry_judged_at_time_of_use_not_now()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var (expiredBefore, expiredLot, _) = await IncubatedOrderAsync(s, expiry: Day(11, 20));
        var (expiredAfter, _, _) = await IncubatedOrderAsync(s, expiry: Day(11, 28));

        var first = await ComputeAsync(s);
        var farFuture = await ComputeAsync(s, ReviewExceptionScenario.LabClockAt(new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        var farPast = await ComputeAsync(s, ReviewExceptionScenario.LabClockAt(new DateTime(2001, 1, 1, 0, 0, 0, DateTimeKind.Utc)));

        var expired = Assert.Single(first);
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, expired.Kind);
        Assert.Equal(expiredBefore, expired.TestOrderId);
        Assert.Equal(ReviewExceptionGroup.MaterialsEquipment, expired.Group);
        Assert.Equal($"media:{expiredLot}", expired.EvidenceRef);
        Assert.Equal("6", expired.Details["daysOver"]);
        Assert.Equal(Day(11, 20).ToString("o"), expired.Details["expiryDate"]);
        Assert.Equal(Used.ToString("o"), expired.Details["usedAtUtc"]);
        Assert.Equal(first.Select(e => e.Key), farFuture.Select(e => e.Key));
        Assert.Equal(first.Select(e => e.Key), farPast.Select(e => e.Key));
    }

    [PostgresFact]
    public async Task A_later_change_of_the_expiry_does_not_change_the_answer_for_the_time_of_use()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var (expiredAtUse, lotExpiredAtUse, _) = await IncubatedOrderAsync(s, expiry: Day(11, 20));
        var (goodAtUse, lotGoodAtUse, _) = await IncubatedOrderAsync(s, expiry: Day(11, 28));
        var before = await ComputeAsync(s);

        // The expired lot is later given a long expiry; the good lot is later shortened to a date before the use.
        await s.ChangeMediaExpiryAsync(lotExpiredAtUse, Day(12, 31).AddYears(2));
        await s.ChangeMediaExpiryAsync(lotGoodAtUse, Day(11, 1));
        var after = await ComputeAsync(s);

        var exception = Assert.Single(after);
        Assert.Equal(expiredAtUse, exception.TestOrderId);
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, exception.Kind);
        Assert.Equal(Day(11, 20).ToString("o"), exception.Details["expiryDate"]);
        Assert.Equal("audit trail", exception.Details["valueSource"]);
        Assert.Equal(before.Single().Key, exception.Key);
        Assert.DoesNotContain(after, e => e.TestOrderId == goodAtUse);
    }

    [PostgresFact]
    public async Task Expiry_day_is_usable_the_whole_lab_day_and_the_next_lab_day_is_not()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        // Expiry date 26 November. Lab time is UTC+2, so the lab day 26 November ends at 21:59:59 UTC.
        var (onLastSecond, _, _) = await IncubatedOrderAsync(s, Day(11, 26), start: At(11, 26, 21, 59, 59));
        var (onNextLabDay, _, _) = await IncubatedOrderAsync(s, Day(11, 26), start: At(11, 26, 22, 0, 0));
        var (earlyOnTheDay, _, _) = await IncubatedOrderAsync(s, Day(11, 26), start: At(11, 26, 0, 0, 1));
        // 22:30 UTC is still 26 November by the UTC calendar but already 27 November in the lab.
        var (crossesMidnight, _, _) = await IncubatedOrderAsync(s, Day(11, 26), start: At(11, 26, 22, 30));

        var exceptions = await ComputeAsync(s);

        Assert.DoesNotContain(exceptions, e => e.TestOrderId == onLastSecond);
        Assert.DoesNotContain(exceptions, e => e.TestOrderId == earlyOnTheDay);
        var next = Assert.Single(exceptions, e => e.TestOrderId == onNextLabDay);
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, next.Kind);
        Assert.Equal("1", next.Details["daysOver"]);
        Assert.Equal("2026-11-27", next.Details["labDateOfUse"]);
        var crossed = Assert.Single(exceptions, e => e.TestOrderId == crossesMidnight);
        Assert.Equal("2026-11-27", crossed.Details["labDateOfUse"]);
        Assert.Equal(2, exceptions.Count);
    }

    // ---- near expiry ----

    [PostgresFact]
    public async Task Near_expiry_appears_only_when_the_setting_is_set_at_N_and_not_at_N_plus_one()
    {
        var withoutSetting = await ReviewExceptionScenario.CreateAsync(fixture);
        await IncubatedOrderAsync(withoutSetting, Day(11, 29));
        Assert.Empty(await ComputeAsync(withoutSetting));

        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        await s.AddSettingAsync(5);
        // Used on 26 November (lab date): expiry on 1 December is 5 days away, on 2 December 6.
        var (atN, _, _) = await IncubatedOrderAsync(s, Day(12, 1));
        var (beyondN, _, _) = await IncubatedOrderAsync(s, Day(12, 2));
        var (onExpiryDay, _, _) = await IncubatedOrderAsync(s, Day(11, 26));
        var (expired, _, _) = await IncubatedOrderAsync(s, Day(11, 25));

        var exceptions = await ComputeAsync(s);

        var near = Assert.Single(exceptions, e => e.TestOrderId == atN);
        Assert.Equal(ReviewExceptionKind.NearExpiryAtUse, near.Kind);
        Assert.Equal("5", near.Details["daysToExpiry"]);
        Assert.Equal("5", near.Details["nearExpiryDays"]);
        Assert.DoesNotContain(exceptions, e => e.TestOrderId == beyondN);
        Assert.Equal(ReviewExceptionKind.NearExpiryAtUse, Assert.Single(exceptions, e => e.TestOrderId == onExpiryDay).Kind);
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, Assert.Single(exceptions, e => e.TestOrderId == expired).Kind);
        Assert.Equal(3, exceptions.Count);
    }

    [PostgresFact]
    public async Task Near_expiry_setting_of_another_section_does_not_apply_and_equipment_is_never_near()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        await s.AddSettingAsync(30, s.OtherSectionId);
        // Incubator due 2 days after the use: a calibration is never "near", only overdue.
        await IncubatedOrderAsync(s, expiry: FarDue, incubatorDue: Day(11, 28));
        await IncubatedOrderAsync(s, Day(11, 28));

        Assert.Empty(await ComputeAsync(s));

        await s.AddSettingAsync(30);
        var exceptions = await ComputeAsync(s);
        Assert.Equal(ReviewExceptionKind.NearExpiryAtUse, Assert.Single(exceptions).Kind);
    }

    // ---- calibration ----

    [PostgresFact]
    public async Task Calibration_judged_with_due_date_in_force_at_use()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var incubator = await s.AddEquipmentAsync(Day(11, 20));
        await s.AddIncubationAsync(order, Used, null, incubatorId: incubator);
        // Recalibrated after the use: the new date must not hide what was true when the incubator was used.
        await s.ChangeEquipmentDueDateAsync(incubator, Day(12, 31).AddYears(2));

        var exception = Assert.Single(await ComputeAsync(s));

        Assert.Equal(ReviewExceptionKind.CalibrationOverdueAtUse, exception.Kind);
        Assert.Equal($"equipment:{incubator}", exception.EvidenceRef);
        Assert.Equal("6", exception.Details["daysOver"]);
        Assert.Equal(Day(11, 20).ToString("o"), exception.Details["dueDate"]);
        Assert.Equal("audit trail", exception.Details["valueSource"]);
    }

    [PostgresFact]
    public async Task In_calibration_at_use_but_overdue_now_gives_no_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var incubator = await s.AddEquipmentAsync(Day(12, 5));
        await s.AddIncubationAsync(order, Used, null, incubatorId: incubator);
        Assert.Empty(await ComputeAsync(s));

        // The due date later moves to before the use (a failed recalibration); the answer for the use stays.
        await s.ChangeEquipmentDueDateAsync(incubator, Day(11, 1));
        Assert.Empty(await ComputeAsync(s));
        Assert.Empty(await ComputeAsync(s, ReviewExceptionScenario.LabClockAt(new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc))));
    }

    [PostgresFact]
    public async Task Due_on_the_day_of_use_is_in_calibration_and_no_due_date_counts_as_in_calibration()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var dueToday = await s.AddOrderAsync();
        await s.AddIncubationAsync(dueToday, Used, null, incubatorId: await s.AddEquipmentAsync(Day(11, 26)));
        var noDueDate = await s.AddOrderAsync();
        await s.AddIncubationAsync(noDueDate, Used, null, incubatorId: await s.AddEquipmentAsync(null));
        var dueYesterday = await s.AddOrderAsync();
        await s.AddIncubationAsync(dueYesterday, Used, null, incubatorId: await s.AddEquipmentAsync(Day(11, 25)));

        var exceptions = await ComputeAsync(s);

        var only = Assert.Single(exceptions);
        Assert.Equal(dueYesterday, only.TestOrderId);
        Assert.Equal(ReviewExceptionKind.CalibrationOverdueAtUse, only.Kind);
        Assert.Equal("1", only.Details["daysOver"]);
    }

    [PostgresFact]
    public async Task Equipment_with_no_audit_rows_uses_its_current_value()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var overdue = await s.AddOrderAsync();
        var overdueIncubator = await s.AddEquipmentWithoutAuditAsync(Day(11, 20));
        await s.AddIncubationAsync(overdue, Used, null, incubatorId: overdueIncubator);
        var fine = await s.AddOrderAsync();
        await s.AddIncubationAsync(fine, Used, null, incubatorId: await s.AddEquipmentWithoutAuditAsync(Day(12, 20)));

        await using (var assertDb = fixture.CreateDbContext())
            Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == "Equipment" && a.EntityId == overdueIncubator.ToString()));

        var exceptions = await ComputeAsync(s);

        var exception = Assert.Single(exceptions);
        Assert.Equal(overdue, exception.TestOrderId);
        Assert.Equal(ReviewExceptionKind.CalibrationOverdueAtUse, exception.Kind);
        Assert.Equal("current record (never changed)", exception.Details["valueSource"]);
    }

    // ---- the value in force, from the audit trail ----

    [PostgresFact]
    public async Task Value_in_force_comes_from_the_latest_row_at_or_before_the_time_else_the_earliest_after()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var id = await s.AddEquipmentWithoutAuditAsync(Day(12, 31));
        string Json(DateTime? d) => d is null ? "{\"CalibrationDueDate\":null}" : $"{{\"CalibrationDueDate\":\"{d.Value:yyyy-MM-ddTHH:mm:ssZ}\"}}";
        // 1 Nov: set to 10 Nov. 10 Nov noon: moved to 20 Nov. 20 Nov noon: cleared (no due date).
        await s.AddRawAuditAsync("Equipment", id, Json(Day(10, 1)), Json(Day(11, 10)), At(11, 1, 8));
        await s.AddRawAuditAsync("Equipment", id, Json(Day(11, 10)), Json(Day(11, 20)), At(11, 10, 12));
        await s.AddRawAuditAsync("Equipment", id, Json(Day(11, 20)), Json(null), At(11, 20, 12));

        await using var db = fixture.CreateDbContext();
        async Task<RecordedValue> AtAsync(DateTime when) => await RecordedValueAt.GetAsync(db, "Equipment", id, "CalibrationDueDate", when, default);

        var before = await AtAsync(At(10, 15, 0));          // before every row: the previous value of the earliest row after
        var between = await AtAsync(At(11, 15, 0));         // after the second row: its new value
        var justBeforeRow = await AtAsync(At(11, 10, 11, 59));
        var exactlyAtRow = await AtAsync(At(11, 10, 12));   // a row at the very time counts as in force
        var cleared = await AtAsync(At(11, 25, 0));         // after the last row: no due date

        Assert.Equal(new RecordedValue(RecordedValueState.InForce, Day(10, 1)), before);
        Assert.Equal(new RecordedValue(RecordedValueState.InForce, Day(11, 20)), between);
        Assert.Equal(new RecordedValue(RecordedValueState.InForce, Day(11, 10)), justBeforeRow);
        Assert.Equal(new RecordedValue(RecordedValueState.InForce, Day(11, 20)), exactlyAtRow);
        Assert.Equal(new RecordedValue(RecordedValueState.InForce, null), cleared);
        Assert.Equal(RecordedValueState.NeverChanged, (await RecordedValueAt.GetAsync(db, "Equipment", id + 100_000, "CalibrationDueDate", Used, default)).State);
    }

    // ---- every kind of use ----

    [PostgresFact]
    public async Task Medium_lot_and_incubator_are_judged_at_the_incubation_start_and_stage_2_adds_only_its_incubator()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order, lotExpiry: Day(11, 20));
        var stage1Incubator = await s.AddEquipmentAsync(Day(11, 21));
        var stage2Incubator = await s.AddEquipmentAsync(Day(11, 22));
        await s.AddIncubationAsync(order, Used, Used.AddHours(30), mediaId: lot, incubatorId: stage1Incubator);
        // Stage 2 copies the parent's plate: the lot is judged once, from stage 1, at its start.
        await s.AddIncubationAsync(order, Used.AddHours(30), null, stageNumber: 2, mediaId: lot, incubatorId: stage2Incubator);

        var exceptions = await ComputeAsync(s);

        Assert.Equal(3, exceptions.Count);
        var medium = Assert.Single(exceptions, e => e.Kind == ReviewExceptionKind.ExpiredAtUse);
        Assert.Equal(Used.ToString("o"), medium.Details["usedAtUtc"]);
        Assert.Contains("medium lot", medium.Details["usedAs"]);
        var incubators = exceptions.Where(e => e.Kind == ReviewExceptionKind.CalibrationOverdueAtUse).ToList();
        var first = Assert.Single(incubators, e => e.EvidenceRef == $"equipment:{stage1Incubator}");
        Assert.Equal(Used.ToString("o"), first.Details["usedAtUtc"]);
        var second = Assert.Single(incubators, e => e.EvidenceRef == $"equipment:{stage2Incubator}");
        Assert.Equal(Used.AddHours(30).ToString("o"), second.Details["usedAtUtc"]);
    }

    [PostgresFact]
    public async Task Hplc_run_instrument_mobile_phases_and_sst_standards_are_judged_at_their_recorded_times()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var runStart = Used;
        var instrument = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.Hplc);
        var expiredPhase = await s.AddPreparationAsync(At(11, 25, 12));
        var goodPhase = await s.AddPreparationAsync(At(11, 30, 12));
        var expiredStandard = await s.AddMaterialLotAsync(Day(11, 22));
        var goodStandard = await s.AddMaterialLotAsync(Day(12, 22));
        // The standard is judged at the SST confirmation (an hour after the run started), not at the run start.
        await s.AddHplcRunAsync(order, instrument, runStart, [expiredPhase, goodPhase], [expiredStandard, goodStandard], sstConfirmedAt: runStart.AddHours(1));

        var exceptions = await ComputeAsync(s);

        Assert.Equal(3, exceptions.Count);
        Assert.Equal(runStart.ToString("o"), Assert.Single(exceptions, e => e.EvidenceRef == $"equipment:{instrument}").Details["usedAtUtc"]);
        var phase = Assert.Single(exceptions, e => e.EvidenceRef == $"solutionPreparation:{expiredPhase}");
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, phase.Kind);
        Assert.Equal(runStart.ToString("o"), phase.Details["usedAtUtc"]);
        var standard = Assert.Single(exceptions, e => e.EvidenceRef == $"material:{expiredStandard}");
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, standard.Kind);
        Assert.Equal(runStart.AddHours(1).ToString("o"), standard.Details["usedAtUtc"]);
        Assert.DoesNotContain(exceptions, e => e.EvidenceRef == $"solutionPreparation:{goodPhase}" || e.EvidenceRef == $"material:{goodStandard}");
    }

    [PostgresFact]
    public async Task Icp_run_instrument_and_calibration_standard_are_judged_at_their_recorded_times()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var instrument = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.IcpOes);
        var standard = await s.AddMaterialLotAsync(Day(11, 26));
        // Confirmed on the lab night of the 27th: one lab day past the standard's expiry, though the run started on the 26th.
        await s.AddIcpRunAsync(order, instrument, Used, standard, confirmedAt: At(11, 26, 22, 30));

        var exceptions = await ComputeAsync(s);

        Assert.Equal(2, exceptions.Count);
        var calibration = Assert.Single(exceptions, e => e.EvidenceRef == $"material:{standard}");
        Assert.Equal(ReviewExceptionKind.ExpiredAtUse, calibration.Kind);
        Assert.Equal("1", calibration.Details["daysOver"]);
        Assert.Equal(ReviewExceptionKind.CalibrationOverdueAtUse, Assert.Single(exceptions, e => e.EvidenceRef == $"equipment:{instrument}").Kind);
    }

    [PostgresFact]
    public async Task Analysis_equipment_is_judged_at_the_analysis_time_and_an_inactive_analysis_is_ignored()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var balance = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.Balance);
        var replacedBalance = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.Balance);
        var fine = await s.AddEquipmentAsync(Day(12, 20), EquipmentType.Balance);
        await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, equipmentId: balance, analysedAt: Used);
        await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, equipmentId: replacedBalance, analysedAt: Used, analysisActive: false, parameterActive: false);
        await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, equipmentId: fine, analysedAt: Used);

        var exception = Assert.Single(await ComputeAsync(s));

        Assert.Equal(ReviewExceptionKind.CalibrationOverdueAtUse, exception.Kind);
        Assert.Equal($"equipment:{balance}", exception.EvidenceRef);
        Assert.Equal(Used.ToString("o"), exception.Details["usedAtUtc"]);
    }

    [PostgresFact]
    public async Task A_run_sample_that_was_removed_is_ignored()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var hplcOrder = await s.AddOrderAsync();
        var icpOrder = await s.AddOrderAsync();
        var hplc = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.Hplc);
        var icp = await s.AddEquipmentAsync(Day(11, 20), EquipmentType.IcpOes);
        var phase = await s.AddPreparationAsync(At(11, 25, 12));
        var standard = await s.AddMaterialLotAsync(Day(11, 22));
        await s.AddHplcRunAsync(hplcOrder, hplc, Used, [phase], [standard], Used.AddHours(1), removed: true);
        await s.AddIcpRunAsync(icpOrder, icp, Used, standard, Used.AddHours(1), removed: true);

        Assert.Empty(await ComputeAsync(s));
    }

    [PostgresFact]
    public async Task Superseded_orders_and_orders_of_another_section_give_nothing()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var superseded = await s.AddOrderAsync(superseded: true);
        var other = await s.AddOrderAsync(s.OtherSectionId);
        var late = await s.AddEquipmentAsync(Day(11, 20));
        await s.AddIncubationAsync(superseded, Used, null, incubatorId: late);
        await s.AddIncubationAsync(other, Used, null, incubatorId: late);

        Assert.Empty(await ComputeAsync(s));
    }

    // ---- could not be checked ----

    [PostgresFact]
    public async Task No_incubator_on_an_incubation_could_not_be_checked()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var incubation = await s.AddIncubationAsync(order, Used, null);

        var exception = Assert.Single(await ComputeAsync(s));

        Assert.Equal(ReviewExceptionKind.CouldNotBeChecked, exception.Kind);
        Assert.Equal(ReviewExceptionGroup.MaterialsEquipment, exception.Group);
        Assert.Equal("incubator", exception.Details["missing"]);
        Assert.Equal($"incubation:{incubation}", exception.EvidenceRef);
    }

    [PostgresFact]
    public async Task Unconfirmed_sst_or_calibration_and_a_preparation_without_expiry_could_not_be_checked()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var hplcOrder = await s.AddOrderAsync();
        var icpOrder = await s.AddOrderAsync();
        var hplc = await s.AddEquipmentAsync(Day(12, 20), EquipmentType.Hplc);
        var icp = await s.AddEquipmentAsync(Day(12, 20), EquipmentType.IcpOes);
        var standard = await s.AddMaterialLotAsync(Day(12, 22));
        var openPreparation = await s.AddPreparationAsync(null);
        await s.AddHplcRunAsync(hplcOrder, hplc, Used, [openPreparation], [standard], sstConfirmedAt: null);
        await s.AddIcpRunAsync(icpOrder, icp, Used, standard, confirmedAt: null);

        var exceptions = await ComputeAsync(s);

        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionKind.CouldNotBeChecked, e.Kind));
        Assert.Equal(3, exceptions.Count);
        Assert.Contains(exceptions, e => e.EvidenceRef == $"solutionPreparation:{openPreparation}" && e.Details["missing"] == "expiry");
        Assert.Contains(exceptions, e => e.TestOrderId == hplcOrder && e.EvidenceRef == $"material:{standard}" && e.Details["missing"] == "timeOfUse");
        Assert.Contains(exceptions, e => e.TestOrderId == icpOrder && e.EvidenceRef == $"material:{standard}" && e.Details["missing"] == "timeOfUse");
    }

    [PostgresFact]
    public async Task A_lot_with_no_expiry_gives_no_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var instrument = await s.AddEquipmentAsync(Day(12, 20), EquipmentType.IcpOes);
        var salt = await s.AddMaterialLotAsync(null);
        await s.AddIcpRunAsync(order, instrument, Used, salt, confirmedAt: Used.AddHours(1));

        Assert.Empty(await ComputeAsync(s));
    }

    [PostgresFact]
    public async Task History_that_cannot_be_read_could_not_be_checked_and_is_never_guessed()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var unreadable = await s.AddOrderAsync();
        var unreadableIncubator = await s.AddEquipmentAsync(Day(12, 20));
        await s.AddIncubationAsync(unreadable, Used, null, incubatorId: unreadableIncubator);
        // The latest row before the use is not JSON; the current value (in calibration) must not be used instead.
        await s.AddRawAuditAsync("Equipment", unreadableIncubator, "{}", "this is not json", Used.AddHours(-1));

        var noProperty = await s.AddOrderAsync();
        var noPropertyIncubator = await s.AddEquipmentAsync(Day(12, 20));
        await s.AddIncubationAsync(noProperty, Used, null, incubatorId: noPropertyIncubator);
        // The latest row before the use holds the property as a number, not a date.
        await s.AddRawAuditAsync("Equipment", noPropertyIncubator, "{}", "{\"CalibrationDueDate\":12}", Used.AddHours(-2));

        var exceptions = await ComputeAsync(s);

        Assert.Equal(2, exceptions.Count);
        Assert.All(exceptions, e =>
        {
            Assert.Equal(ReviewExceptionKind.CouldNotBeChecked, e.Kind);
            Assert.Equal("history", e.Details["missing"]);
        });
        Assert.Contains(exceptions, e => e.TestOrderId == unreadable && e.EvidenceRef == $"equipment:{unreadableIncubator}");
        Assert.Contains(exceptions, e => e.TestOrderId == noProperty && e.EvidenceRef == $"equipment:{noPropertyIncubator}");
    }

    [PostgresFact]
    public async Task Key_is_stable_across_calls_and_differs_between_records()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        await IncubatedOrderAsync(s, Day(11, 20));
        var first = Assert.Single(await ComputeAsync(s));
        var again = Assert.Single(await ComputeAsync(s));

        Assert.Equal(first.Key, again.Key);
        Assert.Equal(64, first.Key.Length);

        // A different lot in another order has a different record id and order, hence a different key.
        await IncubatedOrderAsync(s, Day(11, 20));
        var keys = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.Equal(2, keys.Distinct().Count());
    }
}
