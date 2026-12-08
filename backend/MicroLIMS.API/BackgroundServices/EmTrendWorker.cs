using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.BackgroundJobs;
using MicroLIMS.Application.Services.EmAnalytics;

namespace MicroLIMS.API.BackgroundServices;

public sealed class EmTrendWorker(IServiceScopeFactory scopes, TimeProvider time, IBackgroundJobRunRecorder recorder,
    IConfiguration? configuration = null) : BackgroundService
{
    public const string ProcessName = EmTrendFiringService.ProcessName;
    private DateOnly? _lastNightlyDate;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(WorkerIntervals.Apply(TimeSpan.FromMinutes(5), configuration), time);
        try
        {
            do
            {
                await ScheduledJobPass.RunAsync(recorder, EmTrendFiringService.ProcessName, RunPassAsync, stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    public async Task<int?> RunPassAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var clock = scope.ServiceProvider.GetRequiredService<ILabClock>();
        var db = scope.ServiceProvider.GetRequiredService<IMicroLimsDbContext>();
        var today = clock.LabToday;
        var notifier = scope.ServiceProvider.GetRequiredService<EmTrendNotifier>();
        var deliveries = await db.EmTrendNotificationDeliveries.AsNoTracking()
            .Where(d => d.DeliveredAtUtc == null && d.Attempts < 5).OrderBy(d => d.Id).Take(100)
            .Select(d => d.Id).ToListAsync(ct);
        foreach (var delivery in deliveries)
            await notifier.DeliverAsync(delivery, ct);
        var pending = await db.EmTrendEvaluationRequests.AsNoTracking()
            .Where(r => r.DoneAtUtc == null && r.Attempts < 5).OrderBy(r => r.Id).Take(100)
            .Select(r => r.Id).ToListAsync(ct);
        var count = 0;
        foreach (var id in pending)
        {
            await using var requestScope = scopes.CreateAsyncScope();
            var processor = requestScope.ServiceProvider.GetRequiredService<EmTrendRequestProcessor>();
            if (await processor.ProcessAsync(id, ct)) count++;
        }
        if (_lastNightlyDate != today)
        {
            var evaluator = scope.ServiceProvider.GetRequiredService<EmTrendEvaluationService>();
            count += await evaluator.EvaluateAsync(null, ct);
            _lastNightlyDate = today;
        }
        return count;
    }
}

public sealed class EmTrendRequestProcessor(IMicroLimsDbContext db, ILabClock clock, EmTrendEvaluationService evaluation,
    EmTrendNotifier notifier, ILogger<EmTrendRequestProcessor> logger)
{
    public async Task<bool> ProcessAsync(int id, CancellationToken ct)
    {
        db.CurrentSystemProcessName = EmTrendFiringService.ProcessName;
        var pending = await db.EmTrendEvaluationRequests.AsNoTracking()
            .Where(r => r.Id == id && r.DoneAtUtc == null && r.Attempts < 5)
            .Select(r => new { r.SampleId, r.Attempts }).SingleOrDefaultAsync(ct);
        if (pending is null) return false;

        Exception? failure = null;
        try
        {
            await evaluation.EvaluateAsync(pending.SampleId, ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            failure = ex;
            logger.LogError(ex, "EM trend evaluation request {RequestId} failed on attempt {Attempt}.", id, pending.Attempts + 1);
        }

        var sections = failure is EmTrendRuleEvaluationException ruleFailure ? [ruleFailure.SectionId] :
            failure != null && pending.Attempts == 4 ? await evaluation.MatchingSectionsAsync(pending.SampleId, ct) : new List<int>();
        return await UnitOfWork.RunAsync(db, async () =>
        {
            await LockAsync(ct);
            var request = await db.EmTrendEvaluationRequests.SingleOrDefaultAsync(r => r.Id == id, ct);
            if (request is null || request.DoneAtUtc != null || request.Attempts != pending.Attempts) return false;
            request.Attempts++;
            request.LastError = (failure is EmTrendRuleEvaluationException ? failure.InnerException : failure)?.GetType().Name;
            if (failure == null)
                request.DoneAtUtc = clock.UtcNow.UtcDateTime;
            else if (request.Attempts == 5)
                foreach (var section in sections)
                    notifier.Enqueue(db, section, id, request.SampleId, null, clock.UtcNow.UtcDateTime);

            await db.SaveChangesAsync(ct);
            return failure == null;
        }, ct);
    }

    private Task LockAsync(CancellationToken ct) =>
        db.Database.IsRelational()
            ? db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.EmTrendExecution})", ct)
            : Task.CompletedTask;
}
