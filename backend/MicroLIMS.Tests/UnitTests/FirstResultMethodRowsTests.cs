using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// A retest on a later method version: the kept specification rows follow their analyte and impurity by name.
public class FirstResultMethodRowsTests
{
    private static HplcMethodResponse Version(params (int Id, string Name)[] impurities) => new()
    {
        DisregardLimitPercent = 1m,
        Analytes = [new HplcMethodAnalyteResponse(20, 1, "Paracetamol", null, 1, "S", 0m, 0m, 5, null, null, null, null, null, null, null)],
        Impurities = impurities.Select((i, n) => new HplcMethodImpurityResponse(i.Id, n + 1, i.Name, null, 1m)).ToList()
    };

    private static Specification Row(int? impurityId, decimal upper) => new()
    {
        HplcMethodAnalyteId = impurityId is null ? 20 : 10, HplcMethodImpurityId = impurityId, UpperLimit = upper,
        RelatedSubstanceRow = impurityId is null ? RelatedSubstanceRow.Total : RelatedSubstanceRow.Named
    };

    [Fact]
    public void Kept_rows_move_to_the_new_ids_and_only_new_names_take_the_rows_in_force()
    {
        var kept = new MethodAcceptance(0.1m, [new KeptAnalyte(10, "Paracetamol", null, null)],
            [new KeptImpurity(1, "Impurity A"), new KeptImpurity(2, "Impurity B")]);
        var version = Version((31, "impurity a "), (33, "Impurity C"));
        var keptRows = new[] { Row(1, 0.2m), Row(2, 0.3m) };
        var inForce = new[]
        {
            new Specification { HplcMethodAnalyteId = 20, HplcMethodImpurityId = 31, UpperLimit = 9m },
            new Specification { HplcMethodAnalyteId = 20, HplcMethodImpurityId = 33, UpperLimit = 0.5m }
        };

        var rows = FirstResultLimits.ForMethodRows(keptRows, inForce, version, kept);

        Assert.Equal([(31, 0.2m), (33, 0.5m)], rows.Select(r => (r.HplcMethodImpurityId!.Value, r.UpperLimit!.Value)));
        Assert.All(rows, r => Assert.Equal(20, r.HplcMethodAnalyteId));
        Assert.Equal(0.1m, FirstResultLimits.ForMethod(version, kept).DisregardLimitPercent);
    }

    [Fact]
    public void A_renamed_principal_keeps_the_named_impurity_limit_and_leaves_nothing_without_a_row()
    {
        var kept = new MethodAcceptance(0.1m, [new KeptAnalyte(10, "Old name", null, null)], [new KeptImpurity(1, "Impurity A")]);
        var version = Version((31, "Impurity A"));
        var keptRows = new[]
        {
            new Specification { HplcMethodAnalyteId = 10, HplcMethodImpurityId = 1, UpperLimit = 0.2m, RelatedSubstanceRow = RelatedSubstanceRow.Named },
            new Specification { HplcMethodAnalyteId = 10, UpperLimit = 1m, RelatedSubstanceRow = RelatedSubstanceRow.Total }
        };
        var inForce = new[]
        {
            new Specification { HplcMethodAnalyteId = 20, HplcMethodImpurityId = 31, UpperLimit = 9m, RelatedSubstanceRow = RelatedSubstanceRow.Named },
            new Specification { HplcMethodAnalyteId = 20, UpperLimit = 2m, RelatedSubstanceRow = RelatedSubstanceRow.Total }
        };

        var rows = FirstResultLimits.ForMethodRows(keptRows, inForce, version, kept);

        Assert.Equal([(20, 31, 0.2m), (20, null, 2m)],
            rows.Select(r => (r.HplcMethodAnalyteId!.Value, r.HplcMethodImpurityId, r.UpperLimit!.Value)));
    }

    [Fact]
    public void A_stored_record_without_a_setting_keeps_the_configured_value_and_an_explicit_null_stays_null()
    {
        var settings = FirstResultLimits.ReadSettings(
            "{\"Definition\":{\"DisintegrationStage1Units\":null,\"WvUnitCount\":10},\"Method\":{}}")!;
        var current = new TestDefinition { DisintegrationStage1Units = 6, WvUnitCount = 20, TitrationMaxRsdPercent = 2m };

        var definition = settings.DefinitionOver(current);

        Assert.Null(definition.DisintegrationStage1Units);
        Assert.Equal(10, definition.WvUnitCount);
        Assert.Equal(2m, definition.TitrationMaxRsdPercent);
        var version = Version((31, "Impurity A"));
        Assert.Equal(1m, FirstResultLimits.ForMethod(version, settings.Method!).DisregardLimitPercent);
    }
}
