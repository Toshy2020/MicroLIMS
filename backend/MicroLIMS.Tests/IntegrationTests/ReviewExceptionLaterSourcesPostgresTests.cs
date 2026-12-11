using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Lane 24 slice A: the three later sources. A manual value on a field that can come from an instrument (the
// sample's own values only: media and solutions are not covered), a competency override, and a photo added after its
// record was locked. All three are read-only facts; ticking them never creates a new exception, and a review that
// ticked them completes and stores a record of each kind.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-017")]
// Slice D adds [Trait("Requirement", "FS-REV-015")] once that FS entry exists (RequirementTagTests refuses an unknown ID).
public class ReviewExceptionLaterSourcesPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime T0 = new(2026, 12, 1, 14, 0, 0, DateTimeKind.Utc);
    private const string Password = ActionGuardScenarios.Password;
    private static readonly JsonSerializerOptions Camel = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private FixedTimeProvider Clock { get; } = new(new DateTimeOffset(T0));

    private static ValueProvenance Manual(string? reason) => new() { Source = ValueSource.Manual, ManualReason = reason };
    private static ValueProvenance Instrument() => new() { Source = ValueSource.Instrument };

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s)
    {
        await using var db = fixture.CreateDbContext();
        return await ReviewExceptionScenario.CreateFullService(db).ComputeAsync(s.SampleId, s.SectionId);
    }

    private static IEnumerable<ReviewException> Of(IEnumerable<ReviewException> all, ReviewExceptionKind kind) => all.Where(e => e.Kind == kind);

    // A weight-variation snapshot as the recorder writes it (typed record, camel case, enums as numbers).
    private static string WeightVariationJson(ValueProvenance first, ValueProvenance second) => JsonSerializer.Serialize(
        new WeightVariationCalculationData(
            DosageForm.Tablet, new WeightVariationConfigData(2, 80, 10, 250, 7.5m, 5, 2, 10, 20, 2, 3, 20, 3), true, 200m, null, 10m,
            [
                new WeightVariationUnitData(1, 1, 201.5m, null, null, 201.5m, 0.75m, true, WeightProvenance: first),
                new WeightVariationUnitData(1, 2, 199.8m, 210m, 10.2m, 199.8m, -0.1m, true, WeightProvenance: second, GrossProvenance: second, ShellProvenance: second)
            ],
            "Complies", []), Camel);

    [PostgresFact]
    public async Task Manual_value_shown_for_each_record_the_order_owns()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var equipment = await s.AddEquipmentAsync(null);

        var hplcOrder = await s.AddOrderAsync();
        var runId = await s.AddHplcRunAsync(hplcOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4),
            replicateWeightProvenance: Manual("Balance link down"), standardWeightProvenance: Manual("Typed from the printout"));
        var icpOrder = await s.AddOrderAsync();
        await s.AddIcpRunAsync(icpOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Cable unplugged"));
        var wvOrder = await s.AddOrderAsync();
        var wv = await s.AddAnalysisAsync(wvOrder, ResultStatus.WithinLimits, calculationJson: WeightVariationJson(Manual("Typed after the check"), Instrument()));

        var manual = Of(await ComputeAsync(s), ReviewExceptionKind.ManualValueEntered).OrderBy(e => e.TestOrderId).ToList();

        Assert.All(manual, e => Assert.Equal(ReviewExceptionGroup.Values, e.Group));
        Assert.Equal(4, manual.Count);

        // HPLC: one replicate weight and one standard weight (the run's standard, shown for the order on the run).
        var hplc = manual.Where(e => e.TestOrderId == hplcOrder).ToList();
        Assert.Equal(2, hplc.Count);
        var replicate = hplc.Single(e => e.Details["table"] == "HplcSampleReplicate");
        Assert.Equal("25.5", replicate.Details["value"]);
        Assert.Equal("mg", replicate.Details["unit"]);
        Assert.Equal("Balance link down", replicate.Details["reason"]);
        Assert.Equal("replicate 1 weight", replicate.Details["field"]);
        Assert.StartsWith("hplcSampleReplicate:", replicate.EvidenceRef);
        var standard = hplc.Single(e => e.Details["table"] == "HplcSstAnalyte");
        Assert.Equal("50.25", standard.Details["value"]);
        Assert.Equal("Typed from the printout", standard.Details["reason"]);
        Assert.Equal("Caffeine standard weight", standard.Details["field"]);
        Assert.True(runId > 0);

        var icp = Assert.Single(manual, e => e.TestOrderId == icpOrder);
        Assert.Equal("IcpRunSample", icp.Details["table"]);
        Assert.Equal("1.2345", icp.Details["value"]);
        Assert.Equal("g", icp.Details["unit"]);
        Assert.Equal("Cable unplugged", icp.Details["reason"]);

        // Weight variation: only the unit typed by hand, not the one read from the balance.
        var unit = Assert.Single(manual, e => e.TestOrderId == wvOrder);
        Assert.Equal("TestAnalysis", unit.Details["table"]);
        Assert.Equal(wv.AnalysisId.ToString(), unit.Details["rowId"]);
        Assert.Equal("Stage1.Unit[1].WeightMg", unit.Details["field"]);
        Assert.Equal("201.5", unit.Details["value"]);
        Assert.Equal("mg", unit.Details["unit"]);
        Assert.Equal("Typed after the check", unit.Details["reason"]);
        Assert.Equal(s.AnalystName, unit.Details["enteredBy"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-2).ToString("o"), unit.Details["enteredAtUtc"]);
        Assert.Equal($"testAnalysis:{wv.AnalysisId}", unit.EvidenceRef);
    }

    [PostgresFact]
    public async Task Titration_standard_in_conditions_and_uv_weights_are_each_shown_once_with_their_value()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        // The conditions and the result's calculation both carry the replicate weight: one exception, not two.
        const string conditions = """
            {"standard":{"entries":[{"weightMg":50.1,"weightProvenance":{"source":"Manual","manualReason":"Typed standard"}}]},
             "replicates":[{"replicateNo":1,"sampleWeightMg":300.5,"weightProvenance":{"source":"Manual","manualReason":"Titration typed"}}]}
            """;
        const string calculation = """
            {"standard":{"weightG":0.5012,"weightProvenance":{"source":"Manual","manualReason":"UV standard typed"}},
             "replicates":[{"replicateNo":2,"weightG":0.3,"weightProvenance":{"source":"Manual","manualReason":"Second typed"}},
                           {"replicateNo":3,"weightG":0.4,"weightProvenance":{"source":"Instrument","readingId":1}}],
             "replicateWeights":[{"replicateNo":1,"sampleWeightMg":300.5,"weightProvenance":{"source":"Manual","manualReason":"Titration typed"}}],
             "standardWeightProvenances":[{"source":"Manual","manualReason":"Typed standard"}]}
            """;
        var analysis = await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, calculationJson: calculation, conditionsJson: conditions);

        var manual = Of(await ComputeAsync(s), ReviewExceptionKind.ManualValueEntered).ToList();

        Assert.All(manual, e => Assert.Equal(analysis.AnalysisId.ToString(), e.Details["rowId"]));
        Assert.Equal(
            ["Replicate[1].Weight", "Replicate[2].Weight", "StandardWeight", "Standard[1].WeightMg"],
            manual.Select(e => e.Details["field"]).OrderBy(f => f, StringComparer.Ordinal));
        (string Value, string Unit) Read(string field) => (manual.Single(e => e.Details["field"] == field).Details["value"], manual.Single(e => e.Details["field"] == field).Details["unit"]);
        Assert.Equal(("300.5", "mg"), Read("Replicate[1].Weight"));
        Assert.Equal(("0.3", "g"), Read("Replicate[2].Weight"));
        Assert.Equal(("50.1", "mg"), Read("Standard[1].WeightMg"));
        Assert.Equal(("0.5012", "g"), Read("StandardWeight"));
    }

    [PostgresFact]
    public async Task Reported_weight_is_the_weight_not_the_gross()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var typed = new WeightVariationUnitData(1, 3, 200.1m, 215.4m, 15.3m, 200.1m, 0.1m, true,
            WeightProvenance: Manual("Typed weight"), GrossProvenance: Manual("Typed gross"));
        var json = JsonSerializer.Serialize(
            new WeightVariationCalculationData(DosageForm.HardCapsule, new WeightVariationConfigData(1, 80, 10, 250, 7.5m, 5, 2, 10, 20, 2, 3, 20, 3),
                null, 200m, 215m, 10m, [typed], "Complies", []), Camel);
        await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, calculationJson: json);

        var manual = Of(await ComputeAsync(s), ReviewExceptionKind.ManualValueEntered).ToDictionary(e => e.Details["field"]);

        Assert.Equal(2, manual.Count);
        Assert.Equal("200.1", manual["Stage1.Unit[3].WeightMg"].Details["value"]);
        Assert.Equal("Typed weight", manual["Stage1.Unit[3].WeightMg"].Details["reason"]);
        Assert.Equal("215.4", manual["Stage1.Unit[3].GrossMg"].Details["value"]);
        Assert.NotEqual(manual["Stage1.Unit[3].WeightMg"].Key, manual["Stage1.Unit[3].GrossMg"].Key);
    }

    [PostgresFact]
    public async Task Manual_value_absent_when_the_value_came_from_an_instrument_or_is_not_the_orders_own()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var equipment = await s.AddEquipmentAsync(null);

        var instrumentOrder = await s.AddOrderAsync();
        await s.AddHplcRunAsync(instrumentOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4),
            replicateWeightProvenance: Instrument(), standardWeightProvenance: Instrument());
        var icpOrder = await s.AddOrderAsync();
        await s.AddIcpRunAsync(icpOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Instrument());
        var wvOrder = await s.AddOrderAsync();
        await s.AddAnalysisAsync(wvOrder, ResultStatus.WithinLimits, calculationJson: WeightVariationJson(Instrument(), Instrument()));
        // An assignment that was withdrawn: the values on it are not this order's results.
        var removedOrder = await s.AddOrderAsync();
        await s.AddHplcRunAsync(removedOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4), removed: true,
            replicateWeightProvenance: Manual("Typed"), standardWeightProvenance: Manual("Typed"));
        var removedIcpOrder = await s.AddOrderAsync();
        await s.AddIcpRunAsync(removedIcpOrder, equipment, ReviewExceptionScenario.Now.AddHours(-4), removed: true, weightProvenance: Manual("Typed"));
        // A returned analysis (inactive) no longer stands as the order's result.
        var returnedOrder = await s.AddOrderAsync();
        await s.AddAnalysisAsync(returnedOrder, ResultStatus.WithinLimits, analysisActive: false, parameterActive: false,
            calculationJson: WeightVariationJson(Manual("Typed"), Manual("Typed")));
        // Another sample's order.
        var elsewhere = await s.AddOrderOnAnotherSampleAsync();
        await s.AddIcpRunAsync(elsewhere, equipment, ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Typed"));

        Assert.Empty(Of(await ComputeAsync(s), ReviewExceptionKind.ManualValueEntered));
    }

    [PostgresFact]
    public async Task Manual_value_without_a_reason_is_still_shown()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddIcpRunAsync(order, await s.AddEquipmentAsync(null), ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual(null));

        var e = Assert.Single(Of(await ComputeAsync(s), ReviewExceptionKind.ManualValueEntered));
        Assert.False(e.Details.ContainsKey("reason"));
        Assert.Contains("No reason recorded", e.Summary);
    }

    [PostgresFact]
    public async Task Competency_override_shown_whether_or_not_it_has_ended()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var open = await s.AddOrderAsync();
        var ended = await s.AddOrderAsync();
        var clean = await s.AddOrderAsync();
        var openId = await s.AddOverrideAsync(open, "Only qualified analyst on leave");
        var endedId = await s.AddOverrideAsync(ended, "Training in progress", ReviewExceptionScenario.Now.AddHours(-1), CompetencyOverrideEndReason.Reviewed);

        var found = Of(await ComputeAsync(s), ReviewExceptionKind.CompetencyOverrideUsed).OrderBy(e => e.TestOrderId).ToList();

        Assert.Equal([open, ended], found.Select(e => e.TestOrderId));
        Assert.DoesNotContain(found, e => e.TestOrderId == clean);
        Assert.All(found, e => Assert.Equal(ReviewExceptionGroup.ResultsHistory, e.Group));
        var first = found[0];
        Assert.Equal(s.AnalystName, first.Details["analyst"]);
        Assert.Equal("Only qualified analyst on leave", first.Details["reason"]);
        await using (var names = fixture.CreateDbContext())
        {
            var granter = await names.Users.AsNoTracking().Where(u => u.Id == s.OtherSectionMemberId).Select(u => u.FullName).SingleAsync();
            Assert.Equal(granter, first.Details["grantedBy"]);
        }
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-5).ToString("o"), first.Details["grantedAtUtc"]);
        Assert.False(first.Details.ContainsKey("endReason"));
        Assert.Equal($"competencyOverride:{openId}", first.EvidenceRef);
        Assert.Equal("Reviewed", found[1].Details["endReason"]);
        Assert.Equal($"competencyOverride:{endedId}", found[1].EvidenceRef);
    }

    [PostgresFact]
    public async Task Photo_added_later_shown_and_a_photo_added_on_time_is_not()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var onTime = await s.AddPhotoAsync(order, addedLater: false);
        var later = await s.AddPhotoAsync(order, addedLater: true, reason: "Forgot to upload the plate photo");

        var found = Assert.Single(Of(await ComputeAsync(s), ReviewExceptionKind.PhotoAddedLater));

        Assert.Equal(ReviewExceptionGroup.ResultsHistory, found.Group);
        Assert.Equal(order, found.TestOrderId);
        Assert.Equal("Forgot to upload the plate photo", found.Details["reason"]);
        Assert.Equal(s.AnalystName, found.Details["addedBy"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-1).ToString("o"), found.Details["addedAtUtc"]);
        Assert.Equal($"evidencePhoto:{later}", found.EvidenceRef);
        Assert.NotEqual($"evidencePhoto:{onTime}", found.EvidenceRef);
    }

    [PostgresFact]
    public async Task Nothing_shown_when_none_of_the_conditions_is_present()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddPhotoAsync(order, addedLater: false);

        var all = await ComputeAsync(s);

        Assert.DoesNotContain(all, e => e.Kind is ReviewExceptionKind.ManualValueEntered or ReviewExceptionKind.CompetencyOverrideUsed or ReviewExceptionKind.PhotoAddedLater);
    }

    [PostgresFact]
    public async Task Keys_are_stable_across_calls_and_change_with_the_value()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var equipment = await s.AddEquipmentAsync(null);
        var order = await s.AddOrderAsync();
        await s.AddIcpRunAsync(order, equipment, ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Typed"));
        await s.AddOverrideAsync(order);
        await s.AddPhotoAsync(order, addedLater: true, reason: "Late");

        var first = (await ComputeAsync(s)).Select(e => (e.Kind, e.Key)).ToList();
        var second = (await ComputeAsync(s)).Select(e => (e.Kind, e.Key)).ToList();

        Assert.Equal(first, second);
        Assert.Equal(3, first.Count);
        Assert.Equal(3, first.Select(k => k.Key).Distinct().Count());

        // The value of a typed weight is part of its key: a corrected value must be confirmed again.
        await using (var arrange = fixture.CreateDbContext())
        {
            var row = await arrange.IcpRunSamples.SingleAsync(x => x.TestOrderId == order);
            row.ActualWeightG = 2.5m;
            await arrange.SaveChangesAsync();
        }
        var after = await ComputeAsync(s);
        Assert.NotEqual(first.Single(k => k.Kind == ReviewExceptionKind.ManualValueEntered).Key, after.Single(e => e.Kind == ReviewExceptionKind.ManualValueEntered).Key);
        Assert.Equal(first.Single(k => k.Kind == ReviewExceptionKind.PhotoAddedLater).Key, after.Single(e => e.Kind == ReviewExceptionKind.PhotoAddedLater).Key);
    }

    [PostgresFact]
    public async Task Superseded_order_shows_none_of_the_three()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var equipment = await s.AddEquipmentAsync(null);
        var old = await s.AddOrderAsync(superseded: true);
        await s.AddIcpRunAsync(old, equipment, ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Typed"));
        await s.AddAnalysisAsync(old, ResultStatus.WithinLimits, calculationJson: WeightVariationJson(Manual("Typed"), Manual("Typed")));
        await s.AddOverrideAsync(old);
        await s.AddPhotoAsync(old, addedLater: true, reason: "Late");
        // A clean current order, so each source runs its queries rather than returning early with no current orders.
        var current = await s.AddOrderAsync();

        var found = await ComputeAsync(s);
        Assert.DoesNotContain(found, e => e.TestOrderId == old);
        Assert.Empty(found);
    }

    [PostgresFact]
    public async Task Ticking_still_creates_no_new_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddIcpRunAsync(order, await s.AddEquipmentAsync(null), ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Typed"));
        await s.AddOverrideAsync(order);
        await s.AddPhotoAsync(order, addedLater: true, reason: "Late");
        var before = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.Equal(3, before.Count);

        foreach (var key in before)
        {
            await using var act = fixture.CreateDbContext();
            await TestServiceFactory.ReviewExceptionTicks(act, Clock).SetAsync(s.SampleId, s.SectionId, key, s.ReviewerId, true, "Seen");
        }

        Assert.Equal(before, (await ComputeAsync(s)).Select(e => e.Key).ToList());
    }

    [PostgresFact]
    public async Task Review_completes_after_ticking_new_kinds()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddIcpRunAsync(order, await s.AddEquipmentAsync(null), ReviewExceptionScenario.Now.AddHours(-4), weightProvenance: Manual("Typed"));
        await s.AddOverrideAsync(order, endedAtUtc: ReviewExceptionScenario.Now.AddHours(-1), endReason: CompetencyOverrideEndReason.Reviewed);
        await s.AddPhotoAsync(order, addedLater: true, reason: "Late");
        await using (var arrange = fixture.CreateDbContext())
        {
            var reviewer = await arrange.Users.SingleAsync(u => u.Id == s.ReviewerId);
            reviewer.PasswordHash = TestPasswords.Hash(Password);
            var sample = await arrange.Samples.SingleAsync(x => x.Id == s.SampleId);
            sample.RetentionQuantity = 10m;
            sample.RetentionQuantityUnit = "g";
            await arrange.SaveChangesAsync();
        }
        var keys = (await ComputeAsync(s)).Select(e => e.Key).ToList();
        Assert.Equal(3, keys.Count);
        await ReviewExceptionTestHelper.TickAllAsync(() => fixture.CreateDbContext(), s.SampleId, s.SectionId, s.ReviewerId, Clock);

        await using (var act = fixture.CreateDbContext())
            await TestServiceFactory.SampleReview(act, Clock).CompleteReviewAsync(s.SampleId, s.ReviewerId, Password, "Reviewed", null, s.SectionId);

        await using var assertDb = fixture.CreateDbContext();
        var list = await assertDb.ReviewExceptionLists.AsNoTracking().SingleAsync(l => l.SampleId == s.SampleId);
        Assert.Equal(3, list.ExceptionCount);
        var records = await assertDb.ReviewExceptionRecords.AsNoTracking().Where(r => r.ReviewExceptionListId == list.Id).ToListAsync();
        Assert.Equal(
            [nameof(ReviewExceptionKind.CompetencyOverrideUsed), nameof(ReviewExceptionKind.ManualValueEntered), nameof(ReviewExceptionKind.PhotoAddedLater)],
            records.Select(r => r.Kind).OrderBy(k => k, StringComparer.Ordinal));
        Assert.Equal(keys.OrderBy(k => k, StringComparer.Ordinal), records.Select(r => r.Key).OrderBy(k => k, StringComparer.Ordinal));
        Assert.Equal(s.ReviewerId, list.ReviewerUserId);
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ReviewExceptionList) && a.SampleId == s.SampleId));
        Assert.True(await assertDb.SampleSectionSignoffs.AsNoTracking().AnyAsync(x => x.SampleId == s.SampleId && x.ReviewSignatureId != null));
    }
}
