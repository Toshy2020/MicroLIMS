using System.Text.RegularExpressions;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

public class SpecificationReadersTests
{
    private static readonly Regex Access = new(@"\.\s*Specifications\b");
    private static readonly Regex Marker = new(@"\A\s*\.\s*(?:(?:AsQueryable|AsNoTracking|AsTracking)\s*\(\s*\)\s*\.\s*)*(?:Routine|AllScopes)\s*\(\s*\)");
    private static readonly Regex Mutation = new(@"\A\s*\.\s*(?:Add|AddRange|Remove|RemoveRange)\s*\(");
    private static readonly Regex NonCode = new(
        """(?s)/\*.*?\*/|//[^\r\n]*|"{3,}.*?"{3,}|@"(?:""|[^"])*"|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'""");

    [Fact]
    [Trait("Requirement", "FS-STB-004")]
    public void Specification_queries_must_select_a_scope()
    {
        var backend = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(ThisFile())!, "..", ".."));
        var offenders = new List<string>();
        foreach (var project in new[] { "MicroLIMS.Application", "MicroLIMS.API" })
        {
            var root = Path.Combine(backend, project);
            foreach (var file in Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories))
            {
                var path = Path.GetRelativePath(root, file).Replace('\\', '/');
                if (path.StartsWith("obj/") || path.StartsWith("bin/") ||
                    path == "Services/SpecificationLookup.cs" || path.StartsWith("Services/Stability/"))
                    continue;

                offenders.AddRange(UnmarkedAccesses(File.ReadAllText(file), path).Select(line => $"{project}/{path}:{line}"));
            }
        }

        Assert.True(offenders.Count == 0, "Route each specification query through Routine(), AllScopes(), or SpecificationLookup:\n" +
            string.Join("\n", offenders));
    }

    [Fact]
    public void Guard_catches_unmarked_dbsets_and_navigation_even_beside_a_marked_query()
    {
        const string source = """
            var a = db.Specifications.Routine().ToList();
            var b = db.Specifications.AsNoTracking().ToList();
            var c = db.Items.Include(i => i.Specifications);
            var d = item.Specifications.AsQueryable().Routine().ToList();
            var e = item.Specifications.ToList();
            var f = db.Specifications.AsNoTracking().AllScopes().Any();
            var g = item.Specifications.AsQueryable().AllScopes().Count();
            var h = db.Specifications.Count();
            // db.Specifications.ToList();
            var name = "db.Specifications";
            """;

        Assert.Equal(new[] { 2, 3, 5, 8 }, UnmarkedAccesses(source, "Example.cs"));
    }

    private static IEnumerable<int> UnmarkedAccesses(string source, string path)
    {
        var code = NonCode.Replace(source, match =>
            new string(match.Value.Select(ch => ch is '\r' or '\n' ? ch : ' ').ToArray()));
        foreach (Match access in Access.Matches(code))
        {
            var tail = code[(access.Index + access.Length)..];
            if (Marker.IsMatch(tail) || Mutation.IsMatch(tail))
                continue;

            // Copy flags are booleans, not EF navigations.
            if (path == "Services/MasterData/MasterDataCopyService.cs" &&
                code.AsSpan(0, access.Index).EndsWith("copyFrom", StringComparison.Ordinal))
                continue;

            yield return code[..access.Index].Count(ch => ch == '\n') + 1;
        }
    }

    private static string ThisFile([System.Runtime.CompilerServices.CallerFilePath] string path = "") => path;
}
