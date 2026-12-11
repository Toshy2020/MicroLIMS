using MicroLIMS.Domain.Entities;

namespace MicroLIMS.Application.Helpers;

// The incubation-to-step match shared by every reader that needs the workflow step an incubation ran on:
// the step of the test with the incubation's step name. One place, so the readers cannot disagree.
internal static class IncubationStepMatch
{
    public static TestWorkflowStep? StepFor(IReadOnlyList<TestWorkflowStep>? steps, Incubation incubation) =>
        steps?.FirstOrDefault(s => s.StepName == incubation.StepName);
}
