using MicroLIMS.Application.Abstractions.Live;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

// The first person to record on a test nobody holds becomes its analyst. Called by every recording path after the
// competency guard and before it saves, so the assignment is saved - or rolled back - with the record itself.
// Someone who cannot be assigned tests (AnalystAssignmentRules) still records as before; the test stays unassigned.
internal static class FirstRecorderAssignment
{
    internal static async Task ApplyAsync(
        IMicroLimsDbContext db, IUserSectionScopeService scope, TestOrder order, int userId, DateTime nowUtc, CancellationToken ct)
    {
        // Never replaces an analyst. An outsourced test is done by the external laboratory.
        if (order.AssignedAnalystId is not null || order.OutsourcedToLab is not null || order.IsSuperseded) return;
        if (!await db.Users.AsNoTracking().AnyAsync(u => u.Id == userId && u.Role != null, ct)) return;

        var (check, user) = await AnalystAssignmentRules.CheckAssignableAsync(db, scope, userId, userId, [order.SectionId], nowUtc, ct);
        if (!check.Allowed) return;

        var sample = order.Sample ?? await db.Samples.FirstAsync(s => s.Id == order.SampleId, ct);
        db.AuditLogs.Add(SampleAssignmentService.BuildAssignmentAudit(sample, order, TestReleaseRules.TakenAction,
            $"{order.TestCode}: Unassigned", $"{order.TestCode}: {user.FullName}", userId, nowUtc));
        order.AssignedAnalystId = userId;
        await CompetencyOverrideLifecycle.EndAsync(db, [order], nowUtc, CompetencyOverrideEndReason.Reassigned, ct);
        db.QueueSignal(LiveSignalKinds.Counters, $"section:{order.SectionId}");
        db.QueueSignal(LiveSignalKinds.Record, $"testOrder:{order.Id}");
        db.QueueSignal(LiveSignalKinds.Record, $"sample:{order.SampleId}");
        db.QueueSignal(LiveSignalKinds.MyWork, $"user:{userId}");
    }
}
