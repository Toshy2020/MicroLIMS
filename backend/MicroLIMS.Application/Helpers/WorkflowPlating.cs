using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

internal static class WorkflowPlating
{
    internal static bool IsPlating(StepType type) => type is StepType.SelectivePlating or StepType.ConfirmatoryPlating;

    internal static TestWorkflowStep? FindPrecedingStep(IEnumerable<TestWorkflowStep> steps, int stepOrder) =>
        steps.Where(step => step.StepOrder < stepOrder && IsPlating(step.StepType))
            .MaxBy(step => step.StepOrder);
}
