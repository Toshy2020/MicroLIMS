using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports;

public sealed class ScheduledReportSnapshotRetentionService(
    IMicroLimsDbContext db,
    ILabClock clock,
    IOptions<ReportOptions> reportOptions)
{
    public const string WorkerProcessName = "ScheduledReportSnapshotRetentionWorker";
    private const int DeleteBatchSize = 100;
    private const int MaxBatchesPerCycle = 40;

    /// <summary>Test seam: fault-injection hook invoked before transaction commit; null in production.</summary>
    internal Func<CancellationToken, Task>? OnBeforeCommitAsync { get; set; }

    public async Task<int> PurgeExpiredAsync(CancellationToken ct = default)
    {
        var retentionDays = reportOptions.Value.SnapshotRetentionDays > 0
            ? reportOptions.Value.SnapshotRetentionDays
            : ReportOptions.DefaultSnapshotRetentionDays;

        var nowUtc = clock.UtcNow.UtcDateTime;
        var cutoffUtc = nowUtc.AddDays(-retentionDays);
        var correlationId = Guid.NewGuid();
        var deletedTotal = 0;

        for (var batchIndex = 0; batchIndex < MaxBatchesPerCycle; batchIndex++)
        {
            var deleted = await UnitOfWork.RunAsync(db, async () =>
            {
                db.CurrentUserId = null;
                db.CurrentSystemProcessName = WorkerProcessName;

                var batch = await db.ScheduledReportSnapshots.AsNoTracking()
                    .Where(s => s.RunAtUtc < cutoffUtc)
                    .OrderBy(s => s.RunAtUtc)
                    .ThenBy(s => s.Id)
                    .Take(DeleteBatchSize)
                    .Select(s => new
                    {
                        s.Id,
                        s.ReportId,
                        s.ReportName,
                        s.ScheduleId,
                        s.OwnerUserId,
                        s.RunAtUtc,
                        s.RowCount,
                        s.RecipientUserIds,
                        s.RecipientSectionIds,
                        s.RowsSha256
                    })
                    .ToListAsync(ct);

                if (batch.Count == 0)
                    return 0;

                var ids = batch.Select(s => s.Id).ToArray();
                if (db is DbContext efDb && efDb.Database.IsRelational())
                {
                    var affected = await db.ScheduledReportSnapshots
                        .Where(s => ids.Contains(s.Id))
                        .ExecuteDeleteAsync(ct);
                    if (affected != batch.Count)
                        throw new DbUpdateConcurrencyException(
                            $"Expected to delete {batch.Count} expired report snapshots, but deleted {affected}.");
                }
                else
                {
                    var toRemove = await db.ScheduledReportSnapshots
                        .Where(s => ids.Contains(s.Id))
                        .ToListAsync(ct);
                    db.ScheduledReportSnapshots.RemoveRange(toRemove);
                }

                foreach (var snapshot in batch)
                {
                    db.AuditLogs.Add(new AuditLog
                    {
                        EntityName = nameof(ScheduledReportSnapshot),
                        EntityId = snapshot.Id.ToString(CultureInfo.InvariantCulture),
                        Action = "Delete",
                        ActionCode = "ScheduledReportSnapshotPurged",
                        ActionCategory = AuditActionCategory.ImportExport,
                        UserId = null,
                        ActorType = ActorType.System,
                        SystemProcessName = WorkerProcessName,
                        Timestamp = nowUtc,
                        CorrelationId = correlationId,
                        PreviousValue = ReportSnapshotPayload.BuildAuditSummaryJson(
                            snapshot.Id,
                            snapshot.ReportId,
                            snapshot.ReportName,
                            snapshot.ScheduleId,
                            snapshot.OwnerUserId,
                            snapshot.RunAtUtc,
                            snapshot.RowCount,
                            snapshot.RecipientUserIds,
                            snapshot.RecipientSectionIds,
                            snapshot.RowsSha256),
                        NewValue = null
                    });
                }

                await db.SaveChangesAsync(ct);

                if (OnBeforeCommitAsync is not null)
                    await OnBeforeCommitAsync(ct);

                return batch.Count;
            }, ct);

            db.ChangeTracker.Clear();
            deletedTotal += deleted;

            if (deleted < DeleteBatchSize)
                break;
        }

        return deletedTotal;
    }
}
