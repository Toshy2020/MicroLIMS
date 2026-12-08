using MicroLIMS.API.BackgroundServices;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// Workers:MinimumIntervalMinutes lets a deployment slow every polling worker
// down (for example a demo on a database billed for awake time). It only ever
// lengthens a wait, and every worker routes its wait through it.
public class WorkerIntervalsTests
{
    private static IConfiguration Config(string? minutes) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(minutes is null
                ? []
                : new Dictionary<string, string?> { [WorkerIntervals.MinimumIntervalMinutesKey] = minutes })
            .Build();

    [Theory]
    [InlineData(null)]
    [InlineData("0")]
    [InlineData("-5")]
    public void No_or_non_positive_floor_keeps_the_worker_interval(string? minutes)
    {
        Assert.Equal(TimeSpan.FromSeconds(30), WorkerIntervals.Apply(TimeSpan.FromSeconds(30), Config(minutes)));
    }

    [Fact]
    public void Missing_configuration_keeps_the_worker_interval()
    {
        Assert.Equal(TimeSpan.FromMinutes(5), WorkerIntervals.Apply(TimeSpan.FromMinutes(5), null));
    }

    [Fact]
    public void Floor_raises_a_shorter_interval()
    {
        Assert.Equal(TimeSpan.FromMinutes(60), WorkerIntervals.Apply(TimeSpan.FromSeconds(30), Config("60")));
        Assert.Equal(TimeSpan.FromMinutes(60), WorkerIntervals.Apply(TimeSpan.FromMinutes(5), Config("60")));
    }

    [Fact]
    public void Floor_never_shortens_a_longer_interval()
    {
        Assert.Equal(TimeSpan.FromHours(24), WorkerIntervals.Apply(TimeSpan.FromHours(24), Config("60")));
    }

    [Fact]
    public void Every_worker_routes_its_wait_through_the_floor()
    {
        var folder = Path.Combine(Backend(), "MicroLIMS.API", "BackgroundServices");
        var workers = Directory.EnumerateFiles(folder, "*Worker.cs").ToList();
        Assert.NotEmpty(workers);

        var missing = workers
            .Where(f => !File.ReadAllText(f).Contains("WorkerIntervals.Apply(", StringComparison.Ordinal))
            .Select(Path.GetFileName)
            .ToList();

        Assert.True(missing.Count == 0, "Workers that ignore Workers:MinimumIntervalMinutes: " + string.Join(", ", missing));
    }

    private static string Backend([System.Runtime.CompilerServices.CallerFilePath] string thisFile = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(thisFile)!, "..", ".."));
}
