using Xunit;
using Xunit.Abstractions;
using Xunit.Sdk;

[assembly: CollectionBehavior("MicroLIMS.Tests.Fixtures.PostgresCollectionFactory", "MicroLIMS.Tests")]
[assembly: TestCollectionOrderer("MicroLIMS.Tests.Fixtures.PostgresCollectionsFirstOrderer", "MicroLIMS.Tests")]

namespace MicroLIMS.Tests.Fixtures;

// Splits [Collection("PostgresDatabaseCollection")] into several collections that run side by side.
//
// xUnit runs the classes of one collection one after another, so a single collection kept one core busy and the
// others idle for most of the PostgreSQL run. Every part gets its own PostgresTestFixture and so its own database.
// Within a part nothing changes: its classes still share one database and still run one at a time (Rule 4.8).
// A class always lands in the same part, whatever filter is used, so a failure can be reproduced.
public sealed class PostgresCollectionFactory(ITestAssembly testAssembly, IMessageSink diagnosticMessageSink)
    : IXunitTestCollectionFactory
{
    public const string SharedCollection = "PostgresDatabaseCollection";

    // More parts than CI has cores, so that one slow part does not leave the other cores waiting at the end.
    private const int Parts = 8;

    private readonly CollectionPerClassTestCollectionFactory _inner = new(testAssembly, diagnosticMessageSink);
    private readonly Dictionary<int, ITestCollection> _parts = [];

    public string DisplayName => "collection-per-class, shared PostgreSQL collection split by class";

    public ITestCollection Get(ITypeInfo testClass)
    {
        var collection = _inner.Get(testClass);
        if (collection.DisplayName != SharedCollection)
            return collection;

        var part = PartOf(testClass.Name);
        lock (_parts)
        {
            if (!_parts.TryGetValue(part, out var split))
                _parts[part] = split = new TestCollection(testAssembly, collection.CollectionDefinition, $"{SharedCollection} {part + 1}");
            return split;
        }
    }

    // FNV-1a: string.GetHashCode differs from one process to the next.
    private static int PartOf(string className)
    {
        var hash = 2166136261u;
        foreach (var c in className)
            hash = unchecked((hash ^ c) * 16777619u);
        return (int)(hash % Parts);
    }
}

// The shared database collections take longest, so they start first and the short classes fill the gaps.
public sealed class PostgresCollectionsFirstOrderer : ITestCollectionOrderer
{
    public IEnumerable<ITestCollection> OrderTestCollections(IEnumerable<ITestCollection> testCollections) =>
        testCollections
            .OrderBy(c => c.DisplayName.StartsWith(PostgresCollectionFactory.SharedCollection, StringComparison.Ordinal) ? 0 : 1)
            .ThenBy(c => c.DisplayName, StringComparer.Ordinal);
}
