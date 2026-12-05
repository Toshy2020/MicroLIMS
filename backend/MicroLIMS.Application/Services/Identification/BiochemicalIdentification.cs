using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

internal static class BiochemicalIdentification
{
    internal static async Task<(string ResultText, string? Reason)> ValidateAsync(IMicroLimsDbContext db,
        int plateId, TestWorkflowStep step, TestWorkflowStep plateStep, IReadOnlyList<TestWorkflowStep> steps,
        string? resultText, bool detected, string? detectionReason, CancellationToken ct)
    {
        var laterInSegment = steps.Any(s => s.StepType == StepType.BiochemicalTest && s.StepOrder > step.StepOrder
            && WorkflowPlating.FindPrecedingStep(steps, s.StepOrder)?.Id == plateStep.Id);
        var isolates = db.Set<Isolate>().AsNoTracking()
            .Where(i => i.WorkflowStepResultId == plateId && i.VoidedAtUtc == null);
        var finals = await (
            from isolate in isolates
            join attempt in db.Set<IdentificationAttempt>().AsNoTracking() on isolate.FinalAttemptId equals (int?)attempt.Id
            where attempt.Status == IdentificationStatus.Accepted
            orderby isolate.Id
            select new
            {
                attempt.AnalystChoice, attempt.OrganismId, attempt.GenusOnly, attempt.ChosenGenus,
                Name = db.Organisms.AsNoTracking().Where(o => o.Id == attempt.OrganismId)
                    .Select(o => o.ScientificName).FirstOrDefault()
            }).ToListAsync(ct);

        if (laterInSegment && finals.Count == 0 && !await isolates.AnyAsync(ct))
            throw new BusinessRuleException(MessageCodes.IdentificationBiochemicalIsolateRequired,
                "Pick at least one isolate from this plate before submitting the biochemical step.");
        if (!laterInSegment && finals.Count == 0)
            throw new BusinessRuleException(MessageCodes.IdentificationBiochemicalFinalRequired,
                "Record a final identity for at least one isolate from this plate before submitting the last biochemical step.");

        if (string.IsNullOrWhiteSpace(resultText))
        {
            var names = finals.Select(f => f.AnalystChoice switch
            {
                IdentificationChoice.MorphologyOnly => "Gram/morphology only",
                IdentificationChoice.NotIdentified => "Not identified",
                IdentificationChoice.GenusOnly => f.ChosenGenus,
                _ => f.Name ?? f.GenusOnly
            }).Where(n => !string.IsNullOrWhiteSpace(n)).Distinct().ToArray();
            if (names.Length == 0)
                throw new WorkflowStepException(WorkflowErrorCodes.BiochemicalResultRequired, "A biochemical result is required.");
            resultText = string.Join("; ", names);
        }

        var targetFound = plateStep.TargetOrganismId is int target && finals.Any(f => f.OrganismId == target
            && f.AnalystChoice is null or IdentificationChoice.Accept);
        if (targetFound && !detected)
            throw new BusinessRuleException(MessageCodes.IdentificationBiochemicalTargetDetected,
                "An isolate was identified as the configured target. Not Detected cannot be submitted.");

        var reason = detectionReason?.Trim();
        if (detected && !targetFound && string.IsNullOrEmpty(reason))
            throw new BusinessRuleException(MessageCodes.IdentificationBiochemicalDetectionReasonRequired,
                "Enter a reason for reporting Detected without a final identity matching the configured target.");

        return (resultText, detected && !targetFound ? reason : null);
    }
}
