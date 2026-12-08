using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EvidencePhotos;

// Enforces required-photo configuration at reading/submission time and binds
// pre-save pending photos to the newly persisted reading inside the same
// database transaction. Voided photos never satisfy the requirement.
public sealed class PhotoRequirementService(IMicroLimsDbContext db)
{
    public const string PhotoRequiredMessage = "A photo of the plate is required for this step.";

    public async Task EnsureSatisfiedAsync(PhotoTarget target, CancellationToken ct = default)
    {
        switch (target)
        {
            case PhotoTarget.CountReading(var readingId):
            {
                var info = await db.CountTestReadings.AsNoTracking()
                    .Where(r => r.Id == readingId)
                    .Select(r => new { r.TestOrder!.TestCode, r.StepName })
                    .FirstOrDefaultAsync(ct);
                if (info is null) return;

                var required = await IsStepPhotoRequiredAsync(info.TestCode, info.StepName, ct);
                if (!required) return;

                var hasPhoto = await db.EvidencePhotos.AsNoTracking()
                    .AnyAsync(p => p.CountTestReadingId == readingId && p.VoidedAtUtc == null, ct);
                if (!hasPhoto)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
                break;
            }

            case PhotoTarget.StepResult(var stepResultId):
            {
                var info = await db.WorkflowStepResults.AsNoTracking()
                    .Where(r => r.Id == stepResultId)
                    .Select(r => new { r.TestOrder!.TestCode, r.StepName })
                    .FirstOrDefaultAsync(ct);
                if (info is null) return;

                var required = await IsStepPhotoRequiredAsync(info.TestCode, info.StepName, ct);
                if (!required) return;

                var hasPhoto = await db.EvidencePhotos.AsNoTracking()
                    .AnyAsync(p => p.WorkflowStepResultId == stepResultId && p.VoidedAtUtc == null, ct);
                if (!hasPhoto)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
                break;
            }

            case PhotoTarget.Location(var locationId, var stepName):
            {
                var info = await db.SampleLocations.AsNoTracking()
                    .Where(l => l.Id == locationId)
                    .Select(l => new { l.TestOrder!.TestCode })
                    .FirstOrDefaultAsync(ct);
                if (info is null) return;

                var trimmedStep = string.IsNullOrWhiteSpace(stepName) ? null : stepName.Trim();
                var required = trimmedStep is not null && await IsStepPhotoRequiredAsync(info.TestCode, trimmedStep, ct);
                if (!required) return;

                var hasPhoto = await db.EvidencePhotos.AsNoTracking()
                    .AnyAsync(p => p.SampleLocationId == locationId && p.VoidedAtUtc == null && p.StepName == trimmedStep, ct);
                if (!hasPhoto)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
                break;
            }

            case PhotoTarget.MediaChallenge(var challengeId):
            {
                var info = await db.MediaEvaluationChallenges.AsNoTracking()
                    .Where(c => c.Id == challengeId)
                    .Select(c => new
                    {
                        SectionId = c.MediaEvaluation!.Media!.Material!.SectionId,
                        c.MediaEvaluation!.EvaluationType
                    })
                    .FirstOrDefaultAsync(ct);
                if (info is null) return;

                await EnsureMediaChallengeAsync(challengeId, info.SectionId, info.EvaluationType, ct);
                break;
            }

            case PhotoTarget.Pending(var testOrderId, var stepName, var sampleLocationId, _):
            {
                var testCode = await db.TestOrders.AsNoTracking()
                    .Where(o => o.Id == testOrderId)
                    .Select(o => o.TestCode)
                    .FirstOrDefaultAsync(ct);
                if (testCode is null) return;

                var required = await IsStepPhotoRequiredAsync(testCode, stepName, ct);
                if (!required) return;

                var pending = await LoadPendingAsync(testOrderId, stepName, sampleLocationId, ct);
                if (!pending.Any(p => p.VoidedAtUtc == null))
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
                break;
            }
        }
    }

    public async Task<bool> IsStepPhotoRequiredAsync(string testCode, string? stepName, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(stepName))
            return false;

        var trimmed = stepName.Trim();
        return await db.TestWorkflowSteps.AsNoTracking()
            .Where(s => s.TestDefinition!.Code == testCode && s.StepName == trimmed)
            .Select(s => s.PhotoRequired)
            .FirstOrDefaultAsync(ct);
    }

    public async Task<List<EvidencePhoto>> LoadAndVerifyForNewCountReadingAsync(
        int testOrderId, string stepName, bool required, CancellationToken ct = default)
    {
        var pending = await LoadPendingWithoutLocationAsync(testOrderId, stepName, ct);
        var seenHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var bindable = pending
            .Where(p => p.VoidedAtUtc is null && seenHashes.Add(p.Sha256))
            .ToList();

        if (required && bindable.Count == 0)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
        return bindable;
    }

    public static void BindToCountReading(IEnumerable<EvidencePhoto> pending, int countTestReadingId)
    {
        var seenHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var photo in pending)
        {
            if (photo.VoidedAtUtc is not null || !seenHashes.Add(photo.Sha256))
                continue;
            photo.PendingTargetKey = null;
            photo.CountTestReadingId = countTestReadingId;
        }
    }

    public async Task<List<EvidencePhoto>> LoadAndVerifyForStepResultAsync(
        int testOrderId, string stepName, int? existingWorkflowStepResultId, bool required, CancellationToken ct = default)
    {
        var pending = await LoadPendingWithoutLocationAsync(testOrderId, stepName, ct);
        var activeHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var hasExistingActive = false;

        if (existingWorkflowStepResultId is int wsrId)
        {
            var boundHashes = await db.EvidencePhotos.AsNoTracking()
                .Where(p => p.WorkflowStepResultId == wsrId && p.VoidedAtUtc == null)
                .Select(p => p.Sha256)
                .ToListAsync(ct);
            foreach (var h in boundHashes)
            {
                activeHashes.Add(h);
                hasExistingActive = true;
            }
        }

        var bindable = new List<EvidencePhoto>();
        foreach (var photo in pending)
        {
            if (photo.VoidedAtUtc is null && activeHashes.Add(photo.Sha256))
                bindable.Add(photo);
        }

        var satisfied = bindable.Count > 0 || hasExistingActive;
        if (required && !satisfied)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);

        return bindable;
    }

    public static void BindToStepResult(IEnumerable<EvidencePhoto> pending, int workflowStepResultId)
    {
        var seenHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var photo in pending)
        {
            if (photo.VoidedAtUtc is not null || !seenHashes.Add(photo.Sha256))
                continue;
            photo.PendingTargetKey = null;
            photo.WorkflowStepResultId = workflowStepResultId;
        }
    }

    public async Task BindAndEnsureLocationAsync(
        int testOrderId, int sampleLocationId, string? stepName, bool required, CancellationToken ct = default)
    {
        var trimmedStep = string.IsNullOrWhiteSpace(stepName) ? null : stepName.Trim();
        var pending = trimmedStep is null
            ? new List<EvidencePhoto>()
            : await LoadPendingForLocationAsync(testOrderId, trimmedStep, sampleLocationId, ct);

        var boundCount = 0;
        if (pending.Count > 0)
        {
            var existingHashes = (await db.EvidencePhotos.AsNoTracking()
                .Where(p => p.SampleLocationId == sampleLocationId
                    && p.VoidedAtUtc == null
                    && (p.StepName ?? "") == (trimmedStep ?? ""))
                .Select(p => p.Sha256)
                .ToListAsync(ct))
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            foreach (var photo in pending)
            {
                if (photo.VoidedAtUtc is not null)
                    continue;
                if (existingHashes.Add(photo.Sha256))
                {
                    photo.PendingTargetKey = null;
                    photo.SampleLocationId = sampleLocationId;
                    boundCount++;
                }
            }
        }

        if (!required)
            return;

        var satisfied = boundCount > 0
            || (trimmedStep is not null && await db.EvidencePhotos.AsNoTracking()
                .AnyAsync(p => p.SampleLocationId == sampleLocationId
                    && p.VoidedAtUtc == null
                    && p.StepName == trimmedStep, ct));

        if (!satisfied)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);
    }

    public async Task<bool> EnsureMediaChallengeAsync(
        int mediaEvaluationChallengeId, int sectionId, EvaluationType evaluationType, CancellationToken ct = default)
    {
        var required = await db.MediaEvaluationPhotoSettings.AsNoTracking()
            .Where(s => s.SectionId == sectionId && s.EvaluationType == evaluationType)
            .Select(s => s.PhotoRequired)
            .FirstOrDefaultAsync(ct);

        if (!required)
            return false;

        var hasPhoto = await db.EvidencePhotos.AsNoTracking()
            .AnyAsync(p => p.MediaEvaluationChallengeId == mediaEvaluationChallengeId && p.VoidedAtUtc == null, ct);

        if (!hasPhoto)
            throw new BusinessRuleException(MessageCodes.EvidencePhotoRequired, PhotoRequiredMessage);

        return true;
    }

    private Task<List<EvidencePhoto>> LoadPendingAsync(int testOrderId, string stepName, int? sampleLocationId, CancellationToken ct) =>
        sampleLocationId is int locId
            ? LoadPendingForLocationAsync(testOrderId, stepName, locId, ct)
            : LoadPendingWithoutLocationAsync(testOrderId, stepName, ct);

    private async Task<List<EvidencePhoto>> LoadPendingWithoutLocationAsync(int testOrderId, string stepName, CancellationToken ct)
    {
        var trimmed = stepName.Trim();
        var exact = PhotoTarget.PendingPrefixWithoutLocation(testOrderId, trimmed);
        var platePrefix = $"{exact}:loc:0:";
        return await db.EvidencePhotos
            .Where(p => p.TestOrderId == testOrderId
                && p.VoidedAtUtc == null
                && p.PendingTargetKey != null
                && (p.PendingTargetKey == exact || p.PendingTargetKey.StartsWith(platePrefix)))
            .ToListAsync(ct);
    }

    private async Task<List<EvidencePhoto>> LoadPendingForLocationAsync(int testOrderId, string stepName, int sampleLocationId, CancellationToken ct)
    {
        var prefix = PhotoTarget.PendingPrefixForLocation(testOrderId, stepName, sampleLocationId);
        return await db.EvidencePhotos
            .Where(p => p.TestOrderId == testOrderId
                && p.VoidedAtUtc == null
                && p.PendingTargetKey != null
                && p.PendingTargetKey.StartsWith(prefix))
            .ToListAsync(ct);
    }
}
