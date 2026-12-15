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
        Assert.Equal(names.Order(), catalogue.Keys.Order());
        foreach (var name in names)
            Assert.Equal(ReportVocabulary.SignatureMeaning(name), catalogue[name]);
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
