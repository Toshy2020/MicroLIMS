using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SignatureMeaningsTests
{
    [Fact]
    public void Catalogue_matches_every_recorded_meaning()
    {
        var catalogue = new SignatureMeaningsController().Get().Data;
        Assert.NotNull(catalogue);
        var names = Enum.GetNames<SignatureMeaning>();
        Assert.Equal(names.Concat(ReportVocabulary.RecordSentenceKeys).Order(), catalogue.Keys.Order());
        foreach (var name in names)
            Assert.Equal(ReportVocabulary.SignatureMeaning(name), catalogue[name]);
        foreach (var key in ReportVocabulary.RecordSentenceKeys)
        {
            var parts = key.Split(':');
            Assert.Contains(parts[0], names);
            Assert.Equal(ReportVocabulary.SignatureMeaning(parts[0], parts[1]), catalogue[key]);
        }
    }

    private const string NotReleased = "I reject this record; it is not released for use.";

    [Theory]
    [InlineData("Approved", "WorkingStandardQualification", "I approve this working standard qualification and release the standard for analytical testing.")]
    [InlineData("Rejected", "WorkingStandardQualification", "I reject this working standard qualification.")]
    [InlineData("Rejected", "Media", NotReleased)]
    [InlineData("Rejected", "Material", NotReleased)]
    [InlineData("Rejected", "SolutionPreparation", NotReleased)]
    [InlineData("Rejected", "Cryovial", NotReleased)]
    [InlineData("Approved", "DocumentRevision", "I approve this document revision.")]
    [InlineData("Reviewed", "MasterDataImport", "I have verified this load against the approved source documents.")]
    public void Record_type_has_its_own_sentence(string meaning, string entityType, string sentence) =>
        Assert.Equal(sentence, ReportVocabulary.SignatureMeaning(meaning, entityType));

    [Theory]
    [InlineData("Approved", "Sample", "I approve the release of this record for its intended use.")]
    [InlineData("Approved", "Media", "I approve the release of this record for its intended use.")]
    [InlineData("Rejected", "Sample", "I reject this record; it does not conform to specification.")]
    [InlineData("Reviewed", "WorkingStandardQualification", "I have reviewed the test data and confirm it is complete and accurate.")]
    [InlineData("ResultRecorded", "WorkingStandardQualification", "I confirm that these results are complete and accurate, and I record them.")]
    [InlineData("Approved", null, "I approve the release of this record for its intended use.")]
    public void Other_records_read_as_the_meaning_alone(string meaning, string? entityType, string sentence) =>
        Assert.Equal(sentence, ReportVocabulary.SignatureMeaning(meaning, entityType));

    // Without a sentence of their own: retired values, or worded by the own-screen signing batch.
    private static readonly SignatureMeaning[] WithoutSentence =
    [
        SignatureMeaning.CalibrationRunPerformed, SignatureMeaning.CalibrationRunWithdrawn, SignatureMeaning.UserDeleted,
        SignatureMeaning.LaboratoryAdded, SignatureMeaning.MonitoringOccurrenceWindowChanged,
        SignatureMeaning.MonitoringDeviationClosed, SignatureMeaning.ErpCorrectionApproved, SignatureMeaning.ErpHeldMessageReleased,
    ];

    [Fact]
    public void Every_meaning_is_a_first_person_sentence_or_a_listed_exception()
    {
        foreach (var meaning in Enum.GetValues<SignatureMeaning>())
        {
            var text = ReportVocabulary.SignatureMeaning(meaning.ToString());
            if (WithoutSentence.Contains(meaning))
                Assert.Equal(ReportVocabulary.Humanize(meaning.ToString()), text);
            else
                Assert.True(text.StartsWith("I ", StringComparison.Ordinal) && text.EndsWith('.'), $"{meaning}: {text}");
        }
    }

    [Fact]
    public void Client_code_union_matches_the_domain_enum()
    {
        var source = File.ReadAllText(ClientPath());
        var union = Regex.Match(source, @"export type SignatureMeaningCode\s*=([^;]+);").Groups[1].Value;
        var codes = union.Split('|', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(literal => literal.Trim('"'));
        Assert.Equal(Enum.GetNames<SignatureMeaning>().Order(), codes.Order());
    }

    private static string ClientPath([CallerFilePath] string file = "") =>
        Path.Combine(Path.GetDirectoryName(file)!, "../../../frontend/src/services/signatureMeaningService.ts");
}
