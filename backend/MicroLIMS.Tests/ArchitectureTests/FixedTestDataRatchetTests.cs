using System.Text.RegularExpressions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

// CLAUDE.md Rule 4.8. Classes that use the shared PostgreSQL fixture write into one database per
// run, so a fixed literal for a code, name, user name, e-mail, lot or batch number collides as soon
// as another test uses the same value, and the test fails or passes depending on order. Past
// examples: two tests creating laboratories with the same name, and a QA signer left behind by
// one class breaking another.
//
// New values must be unique per test: TestData.Unique("LAB") or an interpolated $"...{uid}" string.
// The literals written before this rule are counted per file in fixed-test-data-baseline.txt.
// A file's count may only go down: a new literal fails this test, and a removed one asks you to
// lower the file's number so the gain cannot be lost.
public class FixedTestDataRatchetTests
{
    private const string BaselineFile = "fixed-test-data-baseline.txt";

    // A plain (non-interpolated) string assigned to a column that is usually unique.
    private static readonly Regex FixedLiteral = new(
        @"\b(?:Code|Name|Username|UserName|Email|LotNumber|BatchNumber)\s*=\s*""",
        RegexOptions.Compiled);

    // The fixture type (constructor or collection fixture) or the shared collection attribute,
    // on a line that is not a using directive or a comment.
    private static readonly Regex UsesDatabaseFixture = new(
        @"^(?!\s*(using\b|//))[^\r\n]*(PostgresTestFixture|\[Collection\(\s*""PostgresDatabaseCollection"")",
        RegexOptions.Compiled | RegexOptions.Multiline);

    private static string ArchitectureDirectory([System.Runtime.CompilerServices.CallerFilePath] string thisFile = "") =>
        Path.GetDirectoryName(thisFile)!;

    private static string TestsDirectory() => Path.GetFullPath(Path.Combine(ArchitectureDirectory(), ".."));

    public static int CountFixedLiterals(string source)
    {
        if (!UsesDatabaseFixture.IsMatch(source)) return 0;
        var count = 0;
        foreach (var line in source.Split('\n'))
        {
            var trimmed = line.TrimStart();
            if (trimmed.StartsWith("//", StringComparison.Ordinal) || trimmed.StartsWith("*", StringComparison.Ordinal)) continue;
            count += FixedLiteral.Matches(line).Count;
        }
        return count;
    }

    private static Dictionary<string, int> CurrentCounts()
    {
        var root = TestsDirectory();
        var sep = Path.DirectorySeparatorChar;
        return Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{sep}obj{sep}") && !f.Contains($"{sep}bin{sep}"))
            .Select(f => (Path: Path.GetRelativePath(root, f).Replace('\\', '/'), Count: CountFixedLiterals(File.ReadAllText(f))))
            .Where(x => x.Count > 0)
            .ToDictionary(x => x.Path, x => x.Count, StringComparer.Ordinal);
    }

    private static Dictionary<string, int> Baseline() =>
        File.ReadAllLines(Path.Combine(ArchitectureDirectory(), BaselineFile))
            .Select(l => l.Trim())
            .Where(l => l.Length > 0 && !l.StartsWith('#'))
            .Select(l => l.Split(' ', 2, StringSplitOptions.RemoveEmptyEntries))
            .ToDictionary(p => p[0], p => int.Parse(p[1]), StringComparer.Ordinal);

    [Fact]
    public void No_file_adds_fixed_test_data_to_the_shared_database()
    {
        var current = CurrentCounts();
        var baseline = Baseline();

        var added = current
            .Where(c => c.Value > baseline.GetValueOrDefault(c.Key))
            .Select(c => $"{c.Key}: {c.Value} fixed values, the baseline allows {baseline.GetValueOrDefault(c.Key)}")
            .ToList();

        Assert.True(added.Count == 0,
            "Fixed codes/names written into the shared PostgreSQL test database collide between tests. " +
            "Use TestData.Unique(\"PREFIX\") or an interpolated value with a per-test suffix (CLAUDE.md Rule 4.8):\n" +
            string.Join("\n", added));
    }

    [Fact]
    public void The_baseline_is_lowered_when_fixed_test_data_is_removed()
    {
        var current = CurrentCounts();
        var stale = Baseline()
            .Where(b => current.GetValueOrDefault(b.Key) < b.Value)
            .Select(b => current.TryGetValue(b.Key, out var now)
                ? $"{b.Key} {now}   (was {b.Value})"
                : $"{b.Key}   (remove the line: no fixed values left)")
            .ToList();

        Assert.True(stale.Count == 0,
            $"Fewer fixed values than ArchitectureTests/{BaselineFile} says. Lower these lines so the gain cannot be lost:\n" +
            string.Join("\n", stale));
    }

    [Fact]
    public void Detector_counts_only_plain_literals_in_database_test_classes()
    {
        const string db = "[Collection(\"PostgresDatabaseCollection\")]\npublic class A {\n" +
                          "  var l = new Laboratory { Code = \"LAB1\", Name = \"Lab one\" };\n" +
                          "  var u = new User { Username = $\"qa_{uid}\", Email = TestData.Unique(\"m\") };\n" +
                          "  // Name = \"commented\"\n" +
                          "  var b = new Batch { BatchNumber = \"B-1\" };\n}\n";
        const string notDb = "public class B {\n  var l = new Laboratory { Code = \"LAB1\" };\n}\n";
        const string fixtureOnlyInUsing = "using X.PostgresTestFixture;\npublic class C { var x = new T { Name = \"n\" }; }\n";

        Assert.Equal(3, CountFixedLiterals(db));
        Assert.Equal(0, CountFixedLiterals(notDb));
        Assert.Equal(0, CountFixedLiterals(fixtureOnlyInUsing));
    }

    [Fact]
    public void Unique_values_differ_and_keep_codes_upper_case()
    {
        var a = TestData.Unique("LAB");
        var b = TestData.Unique("LAB");

        Assert.NotEqual(a, b);
        Assert.StartsWith("LAB", a);
        Assert.Equal(11, a.Length);
        Assert.Equal(a.ToUpperInvariant(), a);
        Assert.Matches("^Water lab [0-9a-f]{8}$", TestData.Unique("Water lab "));
        Assert.Throws<ArgumentOutOfRangeException>(() => TestData.Unique("x", 2));
    }
}
