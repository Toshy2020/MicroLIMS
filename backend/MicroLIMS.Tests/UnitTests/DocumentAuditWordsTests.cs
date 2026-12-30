using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// The audit tables show plain words (documentControl.json, "auditWords"). Every action code and field name the
// document control services write must have them; an unknown one would reach a user as the raw code.
public class DocumentAuditWordsTests
{
    private static string Root([CallerFilePath] string thisFile = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(thisFile)!, "..", "..", ".."));

    private static readonly string Source = string.Join("\n", Directory
        .GetFiles(Path.Combine(Root(), "backend", "MicroLIMS.Application", "Services", "DocumentControl"), "*.cs")
        .Select(File.ReadAllText));

    private static IEnumerable<string> All(string text, string pattern) =>
        Regex.Matches(text, pattern).Select(m => m.Groups[1].Value);

    private static List<string> WrittenCodes() =>
        All(Source, @"(?:actionCode:|ActionCode\s*=|auditAction\s*=)\s*\$?""(\w+?)_?(?:\{\w+\})?""")
            .Concat(All(Source, @"CloseTaskAsync\(nameof\(\w+\),\s*""(\w+)"""))
            .Concat(All(Source, @"var actionCode =([\s\S]*?);").SelectMany(s => All(s, @"""(\w+)""")))
            .Distinct().ToList();

    private static HashSet<string> Words(string group)
    {
        using var json = JsonDocument.Parse(File.ReadAllText(
            Path.Combine(Root(), "frontend", "src", "locales", "en", "documentControl.json")));
        return json.RootElement.GetProperty("auditWords").GetProperty(group)
            .EnumerateObject().Select(p => p.Name).ToHashSet();
    }

    [Fact]
    public void Every_written_action_code_has_words()
    {
        var codes = WrittenCodes();
        Assert.True(codes.Count > 70, $"Only {codes.Count} action codes were read from the services.");
        // A code passed some other way would slip past the patterns above.
        var others = All(Source, @"actionCode:\s*([A-Za-z][\w.]*)\s*,")
            .Except(new[] { "actionCode", "auditAction", "target.ActionCode", "AuditTrailExportedActionCode" });
        Assert.Empty(others);

        Assert.Empty(codes.Except(Words("actions")));
    }

    [Fact]
    public void Every_written_field_name_has_words()
    {
        var fields = All(Source, @"(?:new AuditFieldChange\(|new\()\s*""([A-Z]\w+)""\s*,").Distinct().ToList();
        Assert.True(fields.Count > 90, $"Only {fields.Count} field names were read from the services.");

        Assert.Empty(fields.Except(Words("fields")));
    }
}
