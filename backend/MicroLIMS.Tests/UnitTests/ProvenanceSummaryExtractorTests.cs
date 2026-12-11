using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// The sample summary's provenance extractor, and the value-reading entry point the review exceptions use. The
// summary output must not change; the entry point adds only the value stored beside each provenance.
public class ProvenanceSummaryExtractorTests
{
    private const string Manual = """{"source":1,"manualReason":"Typed"}""";
    private const string Instrument = """{"source":2,"readingId":7}""";

    private static AnalysisDetailDto Analysis(WorkflowType type, string? conditions, params string?[] calculations) => new()
    {
        AnalysisType = type,
        ConditionsJson = conditions,
        ParameterResults = calculations.Select(c => new ParameterResultDetailDto { CalculationJson = c }).ToList()
    };

    private static string Units() => $$"""
        {"units":[{"stage":1,"unitIndex":3,"weightMg":200.1,"grossMg":215.4,"shellMg":15.3,
                   "weightProvenance":{{Manual}},"grossProvenance":{{Instrument}},"shellProvenance":{{Manual}}}]}
        """;

    [Fact]
    public void Summary_keeps_its_keys_counts_and_order()
    {
        var summary = ProvenanceSummaryExtractor.Extract(Analysis(WorkflowType.UvSpectrophotometry, null,
            $$"""{"replicates":[{"replicateNo":1,"weightG":0.2,"weightProvenance":{{Manual}}}]}""",
            $$"""{"replicates":[{"replicateNo":1,"weightG":0.3,"weightProvenance":{{Instrument}}}]}"""));

        Assert.NotNull(summary);
        Assert.Equal(["Param[1].Replicate[1].Weight", "Param[2].Replicate[1].Weight"], summary.Entries.Select(e => e.FieldKey));
        Assert.Equal((2, 1, 1, 0), (summary.TotalCount, summary.InstrumentCount, summary.ManualCount, summary.InstrumentOcrCount));
        Assert.Equal("Typed", summary.Entries[0].ManualReason);
        Assert.Null(ProvenanceSummaryExtractor.Extract(Analysis(WorkflowType.Titration, "{}", "{}")));
        Assert.Null(ProvenanceSummaryExtractor.Extract(null));
    }

    [Fact]
    public void Reported_value_is_the_one_named_by_the_field_not_a_longer_name_that_contains_it()
    {
        var found = ProvenanceSummaryExtractor.ReadEntries(null, [Units()], WorkflowType.Titration);

        var weight = found.Single(f => f.Entry.FieldKey == "Stage1.Unit[3].WeightMg");
        Assert.Equal(("200.1", "mg"), (weight.Value, weight.Unit));
        var gross = found.Single(f => f.Entry.FieldKey == "Stage1.Unit[3].GrossMg");
        Assert.Equal("215.4", gross.Value);
        Assert.Equal("15.3", found.Single(f => f.Entry.FieldKey == "Stage1.Unit[3].ShellMg").Value);
    }

    [Fact]
    public void Titration_standard_in_conditions_is_read_once_with_its_value()
    {
        var conditions = $$"""
            {"standard":{"entries":[{"weightMg":50.1,"weightProvenance":{{Manual}}}]},
             "replicates":[{"replicateNo":1,"sampleWeightMg":300.5,"weightProvenance":{{Manual}}}]}
            """;
        var calculation = $$"""
            {"replicateWeights":[{"replicateNo":1,"sampleWeightMg":300.5,"weightProvenance":{{Manual}}}],
             "standardWeightProvenances":[{{Manual}}]}
            """;

        var found = ProvenanceSummaryExtractor.ReadEntries(conditions, [calculation], WorkflowType.Titration);

        Assert.Equal(["Standard[1].WeightMg", "Replicate[1].Weight"], found.Select(f => f.Entry.FieldKey));
        Assert.Equal("50.1", found[0].Value);
        Assert.Equal(("300.5", "mg"), (found[1].Value, found[1].Unit));
    }

    // Found by the F6 gate: snapshots whose lists hold plain numbers (not objects) made the review exception
    // list and the reviewer dashboard throw. They carry no provenance, so they give no entries.
    [Fact]
    public void Lists_of_plain_numbers_give_no_entries_and_do_not_throw()
    {
        var calculation = """
            {"replicates":[1.5,2.5],"replicateWeights":[300.5,301.2],"units":[1,2],
             "standard":{"entries":[50.1]},"standardWeightProvenances":[7]}
            """;

        var found = ProvenanceSummaryExtractor.ReadEntries(calculation, [calculation], WorkflowType.Titration);

        Assert.Empty(found);
        Assert.Null(ProvenanceSummaryExtractor.Extract(Analysis(WorkflowType.Titration, calculation, calculation)));
    }

    [Fact]
    public void Entry_without_a_stored_value_has_none()
    {
        var found = ProvenanceSummaryExtractor.ReadEntries(null, [$$"""{"standardWeightProvenances":[{{Manual}}]}"""], WorkflowType.Titration);

        var entry = Assert.Single(found);
        Assert.Null(entry.Value);
        Assert.Null(entry.Unit);
    }

    // The UV and titration recorders write the source as a word (SnapshotJson.Options). Reading it as a number only
    // would drop the whole document.
    [Fact]
    public void Source_written_as_a_word_is_read()
    {
        var found = ProvenanceSummaryExtractor.ReadEntries(null,
            ["""{"replicates":[{"replicateNo":1,"weightG":0.2,"weightProvenance":{"source":"Manual","manualReason":"Typed"}}]}"""],
            WorkflowType.UvSpectrophotometry);

        var entry = Assert.Single(found);
        Assert.Equal(ValueSource.Manual, entry.Entry.Source);
        Assert.Equal(("0.2", "g"), (entry.Value, entry.Unit));
    }
}
