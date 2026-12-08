namespace MicroLIMS.API.BackgroundServices;

// Lets a deployment slow every polling worker down without a code change, for
// example a demo whose database bills for compute while it is awake and only
// sleeps after a few idle minutes. Workers:MinimumIntervalMinutes (default 0 =
// off) raises a worker's wait between passes to at least that many minutes; it
// never shortens a longer interval. Every worker in this folder passes its wait
// through Apply (WorkerIntervalsTests checks the source).
public static class WorkerIntervals
{
    public const string MinimumIntervalMinutesKey = "Workers:MinimumIntervalMinutes";

    public static TimeSpan Apply(TimeSpan interval, IConfiguration? configuration)
    {
        var minutes = configuration?.GetValue<int?>(MinimumIntervalMinutesKey);
        if (minutes is not > 0)
            return interval;

        var floor = TimeSpan.FromMinutes(minutes.Value);
        return interval < floor ? floor : interval;
    }
}
