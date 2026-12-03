using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

public class RequirementTagTests
{
    private static readonly Regex ValidId = new(@"\A(?:FS-[A-Z]{3}-[0-9]{3}|FS-1[a-d]-[0-9]{3}|DC-URS-[0-9]{3})\z");

    [Fact]
    public void Every_requirement_tag_names_an_existing_fs_entry()
    {
        Assert.Empty(UnknownTags(CollectAssemblyTags(), ReadDocumentIds()));
    }

    // Guards the reader itself: an empty id set would make the check above pass vacuously.
    [Fact]
    public void Document_ids_include_known_fs_and_document_control_entries()
    {
        var ids = ReadDocumentIds();
        Assert.Contains("FS-MIC-001", ids);
        Assert.Contains("DC-URS-001", ids);
    }

    [Fact]
    public void Requirement_tag_values_are_well_formed()
    {
        Assert.Empty(CollectAssemblyTags().SelectMany(tag => tag.Ids
            .Where(id => !ValidId.IsMatch(id)).Select(id => $"{tag.Test}: {id}")));
    }

    [Fact]
    public void Export_requirement_tags()
    {
        var path = Environment.GetEnvironmentVariable("MICROLIMS_RTM_TAGS_PATH");
        if (string.IsNullOrEmpty(path))
            return;

        path = Path.GetFullPath(path, FindRepoRoot());
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tags = CollectAssemblyTags();
        var options = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            WriteIndented = true
        };
        var json = JsonSerializer.Serialize(tags, options);
        File.WriteAllText(path, json);
        Assert.Equal(json, File.ReadAllText(path));
    }

    [Fact]
    public void Unknown_requirement_tag_is_detected_and_fixture_is_excluded()
    {
        var tag = Assert.Single(CollectTags([typeof(UnknownTagFixture)]));
        Assert.Equal(new[] { "FS-ZZZ-999" }, tag.Ids);
        Assert.Equal("unit", tag.Kind);
        Assert.Equal(new[] { $"{typeof(UnknownTagFixture).FullName}.{nameof(UnknownTagFixture.Example)}: FS-ZZZ-999" },
            UnknownTags([tag], ReadDocumentIds()));
        Assert.DoesNotContain(CollectAssemblyTags(), candidate => candidate.Test == tag.Test);
    }

    private static string[] UnknownTags(IEnumerable<Tag> tags, HashSet<string> knownIds) =>
        tags.SelectMany(tag => tag.Ids.Where(id => !knownIds.Contains(id))
            .Select(id => $"{tag.Test}: {id}")).ToArray();

    private static Tag[] CollectAssemblyTags() =>
        CollectTags(typeof(RequirementTagTests).Assembly.GetTypes()
            .Where(type => type.FullName != typeof(UnknownTagFixture).FullName));

    private static Tag[] CollectTags(IEnumerable<Type> types)
    {
        var tags = new List<Tag>();
        foreach (var type in types.Where(type => type.IsClass && !type.IsAbstract))
        {
            var classIds = RequirementTraits(type.GetCustomAttributesData());
            foreach (var method in type.GetMethods())
            {
                var attributes = method.GetCustomAttributesData();
                if (!attributes.Any(attribute => typeof(FactAttribute).IsAssignableFrom(attribute.AttributeType)))
                    continue;

                var ids = classIds.Concat(RequirementTraits(attributes))
                    .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
                if (ids.Length == 0)
                    continue;

                var postgres = attributes.Any(attribute =>
                    attribute.AttributeType == typeof(PostgresFactAttribute) ||
                    attribute.AttributeType == typeof(PostgresTheoryAttribute));
                tags.Add(new Tag($"{type.FullName}.{method.Name}", postgres ? "postgres" : "unit", ids));
            }
        }
        return tags.OrderBy(tag => tag.Test, StringComparer.Ordinal).ToArray();
    }

    private static IEnumerable<string> RequirementTraits(IEnumerable<CustomAttributeData> attributes) =>
        attributes.Where(attribute => attribute.AttributeType == typeof(TraitAttribute) &&
            attribute.ConstructorArguments[0].Value is "Requirement")
            .Select(attribute => attribute.ConstructorArguments[1].Value as string ?? "");

    private static HashSet<string> ReadDocumentIds()
    {
        var documents = Path.Combine(FindRepoRoot(), "documents");
        var fsIds = Directory.EnumerateFiles(Path.Combine(documents, "FunctionalSpecification"), "*.md")
            .SelectMany(file => Regex.Matches(File.ReadAllText(file), @"(?m)^###[ \t]+(FS-[A-Z]{3}-[0-9]{3})[ \t]*\r?$")
                .Select(match => match.Groups[1].Value));
        var dcIds = Directory.EnumerateFiles(Path.Combine(documents, "DocumentControl"), "*.md", SearchOption.AllDirectories)
            .SelectMany(file => Regex.Matches(File.ReadAllText(file), @"(?<![\w-])(?:FS-1[a-d]-[0-9]{3}|DC-URS-[0-9]{3})(?![\w-])")
                .Select(match => match.Value));
        return fsIds.Concat(dcIds).ToHashSet(StringComparer.Ordinal);
    }

    // The source file's own folder comes first: local builds may put the assembly outside the
    // repository (--artifacts-path), as the other architecture tests also assume.
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string thisFile = "")
    {
        foreach (var start in new[] { Path.GetDirectoryName(thisFile), AppContext.BaseDirectory, Directory.GetCurrentDirectory(),
            Environment.GetEnvironmentVariable("GITHUB_WORKSPACE") })
        {
            if (string.IsNullOrEmpty(start))
                continue;
            for (var dir = new DirectoryInfo(start); dir is not null; dir = dir.Parent)
                if (File.Exists(Path.Combine(dir.FullName, "improvement-roadmap.md")))
                    return dir.FullName;
        }

        throw new DirectoryNotFoundException("Could not find improvement-roadmap.md above the test assembly or working directory.");
    }

    private sealed record Tag(string Test, string Kind, string[] Ids);

#pragma warning disable xUnit1000 // Reflection fixture deliberately excluded from xUnit discovery.
    [Trait("Requirement", "FS-ZZZ-999")]
    private sealed class UnknownTagFixture
    {
        [Fact]
        public void Example() => throw new InvalidOperationException("Reflection fixture must never be executed.");
    }
#pragma warning restore xUnit1000
}
