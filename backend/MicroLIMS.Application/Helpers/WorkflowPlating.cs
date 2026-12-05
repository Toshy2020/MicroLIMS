using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

internal static class WorkflowPlating
{
    // A plating result counts as read once its observation is recorded: the selective-plating observation,
    // or the confirmatory result with at least one plate observation. The one definition for every caller.
    internal static readonly Expression<Func<WorkflowStepResult, bool>> HasReading = r =>
        r.StepType == StepType.SelectivePlating
            ? r.SelectivePlatingObservation != null
            : r.StepType == StepType.ConfirmatoryPlating && r.ConfirmatoryResult != null && r.ConfirmatoryObservations.Any();

    internal static bool IsPlating(StepType type) => type is StepType.SelectivePlating or StepType.ConfirmatoryPlating;

    internal static IQueryable<WorkflowStepResult> PrecedingResults(IMicroLimsDbContext db,
        int orderId, TestWorkflowStep plate) =>
        db.WorkflowStepResults.Where(r => r.TestOrderId == orderId && r.StepName == plate.StepName
            && r.StepType == plate.StepType).OrderByDescending(r => r.Id);

    internal static TestWorkflowStep? FindPrecedingStep(IEnumerable<TestWorkflowStep> steps, int stepOrder) =>
        FindPrecedingStep(steps, stepOrder, step => step.StepOrder, step => step.StepType);

    internal static T? FindPrecedingStep<T>(IEnumerable<T> steps, int stepOrder,
        Func<T, int> position, Func<T, StepType> type) where T : class =>
        steps.Where(step => position(step) < stepOrder && IsPlating(type(step))).MaxBy(position);
}
