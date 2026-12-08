using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EvidencePhotos;

public abstract record PhotoTarget
{
    public sealed record CountReading(int CountTestReadingId) : PhotoTarget;
    public sealed record StepResult(int WorkflowStepResultId) : PhotoTarget;
    public sealed record Location(int SampleLocationId, string? StepName = null) : PhotoTarget;
    public sealed record MediaChallenge(int MediaEvaluationChallengeId) : PhotoTarget;
    public sealed record Pending(int TestOrderId, string StepName, int? SampleLocationId = null, string? PlateKey = null) : PhotoTarget;

    public static string BuildPendingKey(int testOrderId, string stepName, int? sampleLocationId = null, string? plateKey = null)
    {
        if (testOrderId <= 0)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

        var trimmedStep = stepName?.Trim() ?? string.Empty;
        if (string.IsNullOrEmpty(trimmedStep) || trimmedStep.Length > 150)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

        var trimmedPlate = string.IsNullOrWhiteSpace(plateKey) ? null : plateKey.Trim();
        var key = sampleLocationId is null && trimmedPlate is null
            ? $"order:{testOrderId}:step:{trimmedStep}"
            : $"order:{testOrderId}:step:{trimmedStep}:loc:{sampleLocationId ?? 0}:plate:{trimmedPlate ?? string.Empty}";

        if (key.Length > 200)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

        return key;
    }

    public static string PendingPrefixWithoutLocation(int testOrderId, string stepName) =>
        $"order:{testOrderId}:step:{stepName.Trim()}";

    public static string PendingPrefixForLocation(int testOrderId, string stepName, int sampleLocationId) =>
        $"order:{testOrderId}:step:{stepName.Trim()}:loc:{sampleLocationId}:";
}
