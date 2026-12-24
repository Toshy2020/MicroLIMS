using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Shared.Messages;
using System.Globalization;

namespace MicroLIMS.Application.Workflows;

// Every workflow engine calls this to make a step transition, instead
// of updating TestOrder.CurrentStep directly - guarantees every
// transition is captured in WorkflowHistory (gap analysis #3, #9 review).
public static class WorkflowStateMachine
{
    // A test order in one of these states is closed: its record is final and
    // no bench, review or navigation step may move it again. The same set
    // SectionClosureService leaves alone. Reopening one would silently turn
    // an Approved test back into ResultEntered.
    private static readonly ApprovalStatus[] ClosedStatuses =
    {
        ApprovalStatus.Approved,
        ApprovalStatus.Rejected,
        ApprovalStatus.Voided,
        ApprovalStatus.Cancelled
    };

    // The same set for EF queries (copy it to a local array); code uses IsClosedStatus.
    public static IReadOnlyList<ApprovalStatus> ClosedStatusList => ClosedStatuses;

    public static bool IsClosedStatus(ApprovalStatus status) => ClosedStatuses.Contains(status);

    // Refuses a superseded or closed test before any workflow write.
    public static void EnsureOpen(TestOrder order)
    {
        if (order.IsSuperseded)
            throw new BusinessRuleException(
                MessageCodes.TestReplacedByRetest,
                $"Test {order.TestCode} has been replaced by a retest; its workflow can no longer change.",
                new Dictionary<string, string> { ["testCode"] = order.TestCode });

        if (IsClosedStatus(order.Status))
            throw new BusinessRuleException(
                MessageCodes.TestWorkflowLockedByStatus,
                $"Test {order.TestCode} is {order.Status}; its workflow can no longer change.",
                new Dictionary<string, string> { ["status"] = order.Status.ToString(), ["testCode"] = order.TestCode });
    }

    public static async Task<WorkflowStep> TransitionAsync(
        IMicroLimsDbContext db, TestOrder order, WorkflowStep toStep, int performedByUserId, string? note = null)
    {
        if (!Enum.IsDefined(toStep))
            throw new ArgumentOutOfRangeException(nameof(toStep), toStep, "Unknown workflow step.");

        EnsureOpen(order);

        var fromStep = order.CurrentStep;

        db.WorkflowHistories.Add(new WorkflowHistory
        {
            TestOrderId = order.Id,
            FromStep = fromStep,
            ToStep = toStep,
            Note = note,
            PerformedByUserId = performedByUserId
        });

        order.CurrentStep = toStep;

        // Keep the coarser ApprovalStatus roughly aligned with the
        // fine-grained WorkflowStep so existing Review/Approval logic
        // (which reads ApprovalStatus) keeps working.
        order.Status = toStep switch
        {
            WorkflowStep.Waiting => ApprovalStatus.Pending,
            WorkflowStep.Running => ApprovalStatus.InProgress,
            WorkflowStep.Incubating => ApprovalStatus.InProgress,
            WorkflowStep.Ready => ApprovalStatus.ResultEntered,
            WorkflowStep.Reviewed => ApprovalStatus.Reviewed,
            WorkflowStep.Approved => ApprovalStatus.Approved,
            _ => throw new ArgumentOutOfRangeException(nameof(toStep), toStep, "Unknown workflow step.")
        };

        await db.SaveChangesAsync();
        return toStep;
    }

    public static async Task<TestOrder> LoadOrThrowAsync(IMicroLimsDbContext db, int testOrderId)
    {
        return await db.TestOrders
            .Include(t => t.Incubations)
            .Include(t => t.Results)
            .FirstOrDefaultAsync(t => t.Id == testOrderId)
            ?? throw new NotFoundException(
                MessageCodes.TestOrderNotFound,
                $"Test order {testOrderId} not found.",
                new Dictionary<string, string> { ["testOrderId"] = testOrderId.ToString(CultureInfo.InvariantCulture) });
    }
}
