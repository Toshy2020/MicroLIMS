using System.Data.Common;
using System.Globalization;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Imaging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EvidencePhotos;

public sealed class EvidencePhotoService
{
    public const int ReasonMinLength = 10;
    public const int ReasonMaxLength = 1000;
    public const int CaptionMaxLength = 200;
    public const int DeviceCapturedAtMaxLength = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly IFileStorageService _storage;
    private readonly IPhotoDerivatives _derivatives;
    private readonly EvidencePhotoFileValidator _validator;
    private readonly IUserSectionScopeService _scope;
    private readonly ICompetencyGuard _competency;
    private readonly ISopRevisionCapture _sopCapture;
    private readonly IAuditEventService _audit;
    private readonly TimeProvider _time;
    private readonly ILogger<EvidencePhotoService> _logger;

    public EvidencePhotoService(
        IMicroLimsDbContext db,
        IFileStorageService storage,
        IPhotoDerivatives derivatives,
        EvidencePhotoFileValidator validator,
        IUserSectionScopeService scope,
        ICompetencyGuard competency,
        ISopRevisionCapture sopCapture,
        IAuditEventService audit,
        TimeProvider time,
        ILogger<EvidencePhotoService> logger)
    {
        _db = db;
        _storage = storage;
        _derivatives = derivatives;
        _validator = validator;
        _scope = scope;
        _competency = competency;
        _sopCapture = sopCapture;
        _audit = audit;
        _time = time;
        _logger = logger;
    }

    public async Task<EvidencePhotoDto> UploadAsync(
        PhotoTarget target,
        byte[] content,
        string fileName,
        string contentType,
        string? caption,
        string? deviceCapturedAtText,
        string? addedLaterReason,
        int userId,
        CancellationToken ct = default)
    {
        var normalizedCaption = NormalizeOptionalText(caption, CaptionMaxLength, MessageCodes.EvidencePhotoCaptionTooLong, "Photo caption cannot exceed 200 characters.");
        var normalizedDeviceTime = NormalizeOptionalText(deviceCapturedAtText, DeviceCapturedAtMaxLength, MessageCodes.EvidencePhotoDeviceTimeTooLong, "Device capture timestamp text cannot exceed 100 characters.");

        var bytes = content ?? Array.Empty<byte>();
        var prefix = bytes.Length <= 16 ? bytes : bytes[..16];
        var validationError = _validator.ValidateCoded(fileName, contentType, bytes.LongLength, prefix);
        if (validationError is not null)
            throw BusinessRuleException.FromDetails([validationError]);

        var resolved = await ResolveTargetAsync(target, userId, forWrite: true, captureSop: false, ct);
        var trimmedAddedLaterReason = ValidateAddedLaterReason(addedLaterReason, resolved.IsLocked);

        var sha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var existingBeforeStorage = await FindDuplicateAsync(sha256, target, resolved, ct);
        if (existingBeforeStorage is not null)
            return await ToDtoAsync(existingBeforeStorage, ct);

        var (displayBytes, thumbBytes) = _derivatives.Create(bytes);

        var nowUtc = _time.GetUtcNow().UtcDateTime;
        var guid = Guid.NewGuid().ToString("N");
        var ext = EvidencePhotoFileValidator.NormalizeExtension(fileName);
        var normalizedContentType = EvidencePhotoFileValidator.NormalizeContentType(contentType);

        var originalKey = await _storage.SaveAsync($"evidence-photos/{nowUtc:yyyy}/{guid}/{sha256}{ext}", bytes);
        var displayKey = await _storage.SaveAsync($"evidence-photos/{nowUtc:yyyy}/{guid}/{sha256}-display.jpg", displayBytes);
        var thumbKey = await _storage.SaveAsync($"evidence-photos/{nowUtc:yyyy}/{guid}/{sha256}-thumb.jpg", thumbBytes);

        try
        {
            var inserted = await UnitOfWork.RunAsync(_db, async () =>
            {
                var txResolved = await ResolveTargetAsync(target, userId, forWrite: true, captureSop: true, ct);
                var txAddedLaterReason = ValidateAddedLaterReason(addedLaterReason, txResolved.IsLocked);

                var duplicate = await FindDuplicateAsync(sha256, target, txResolved, ct);
                if (duplicate is not null)
                    return duplicate;

                var photo = new EvidencePhoto
                {
                    TestOrderId = txResolved.TestOrderId,
                    MediaEvaluationId = txResolved.MediaEvaluationId,
                    CountTestReadingId = txResolved.CountTestReadingId,
                    WorkflowStepResultId = txResolved.WorkflowStepResultId,
                    SampleLocationId = txResolved.SampleLocationId,
                    MediaEvaluationChallengeId = txResolved.MediaEvaluationChallengeId,
                    PendingTargetKey = txResolved.PendingTargetKey,
                    StepName = txResolved.StepName,
                    Caption = normalizedCaption,
                    OriginalStorageKey = originalKey,
                    DisplayStorageKey = displayKey,
                    ThumbStorageKey = thumbKey,
                    Sha256 = sha256,
                    SizeBytes = bytes.LongLength,
                    ContentType = normalizedContentType,
                    DeviceCapturedAtText = normalizedDeviceTime,
                    UploadedByUserId = userId,
                    UploadedAtUtc = nowUtc,
                    AddedLater = txResolved.IsLocked,
                    AddedLaterReason = txAddedLaterReason
                };

                _db.CurrentUserId ??= userId;
                var auditReason = CombineReasons(txAddedLaterReason, txResolved.AuditReason);
                if (auditReason is not null)
                    _db.SetNextAuditReason(photo, auditReason);

                _db.EvidencePhotos.Add(photo);
                await _db.SaveChangesAsync(ct);
                return photo;
            }, ct);

            return await ToDtoAsync(inserted, ct);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex,
                "Concurrent duplicate evidence photo upload detected for Sha256 {Sha256}; orphaned storage keys {OriginalKey}, {DisplayKey}, {ThumbKey}.",
                sha256, originalKey, displayKey, thumbKey);
            var existing = await FindDuplicateAsync(sha256, target, resolved, ct);
            if (existing is not null)
                return await ToDtoAsync(existing, ct);
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex,
                "Evidence photo persistence failed for Sha256 {Sha256}; storage keys {OriginalKey}, {DisplayKey}, {ThumbKey} may be orphaned.",
                sha256, originalKey, displayKey, thumbKey);
            throw;
        }
    }

    public async Task<List<EvidencePhotoDto>> ListAsync(PhotoTarget target, int userId, CancellationToken ct = default)
    {
        var resolved = await ResolveTargetAsync(target, userId, forWrite: false, captureSop: false, ct);

        IQueryable<EvidencePhoto> query = _db.EvidencePhotos.AsNoTracking();
        query = resolved switch
        {
            { CountTestReadingId: int id } => query.Where(p => p.CountTestReadingId == id),
            { WorkflowStepResultId: int id } => query.Where(p => p.WorkflowStepResultId == id),
            { SampleLocationId: int id, StepName: not null } => query.Where(p => p.SampleLocationId == id && p.StepName == resolved.StepName),
            { SampleLocationId: int id } => query.Where(p => p.SampleLocationId == id),
            { MediaEvaluationChallengeId: int id } => query.Where(p => p.MediaEvaluationChallengeId == id),
            { PendingTargetKey: string key, PendingListPrefix: string prefix } =>
                query.Where(p => p.TestOrderId == resolved.TestOrderId
                    && p.PendingTargetKey != null
                    && (p.PendingTargetKey == key || p.PendingTargetKey.StartsWith(prefix))),
            { PendingTargetKey: string key } => query.Where(p => p.PendingTargetKey == key),
            _ => query.Where(_ => false)
        };

        var rows = await query
            .OrderBy(p => p.UploadedAtUtc)
            .ThenBy(p => p.Id)
            .ToListAsync(ct);

        return await ToDtosAsync(rows, ct);
    }

    public async Task<IReadOnlyList<EvidencePhotoDto>> ListForSampleAsync(int sampleId, int userId, CancellationToken ct = default)
    {
        await _scope.EnsureSampleAccessAsync(userId, sampleId, ct, SectionAccess.Read);
        var readableIds = await _scope.GetReadableSectionIdsAsync(userId, ct);

        IQueryable<TestOrder> orderQuery = _db.TestOrders.AsNoTracking().Where(o => o.SampleId == sampleId);
        if (readableIds is not null)
            orderQuery = orderQuery.Where(o => readableIds.Contains(o.SectionId));

        var orderIds = await orderQuery.Select(o => o.Id).ToListAsync(ct);
        if (orderIds.Count == 0)
            return [];

        var rows = await _db.EvidencePhotos.AsNoTracking()
            .Where(p => p.TestOrderId != null && orderIds.Contains(p.TestOrderId.Value))
            .OrderBy(p => p.UploadedAtUtc)
            .ThenBy(p => p.Id)
            .ToListAsync(ct);

        return await ToDtosAsync(rows, ct);
    }

    public async Task<(byte[] Bytes, string ContentType)> GetDisplayAsync(int photoId, int userId, CancellationToken ct = default)
    {
        var photo = await LoadReadablePhotoAsync(photoId, userId, ct);
        var bytes = await ReadStorageAsync(photo.DisplayStorageKey);
        return (bytes, "image/jpeg");
    }

    public async Task<(byte[] Bytes, string ContentType)> GetThumbAsync(int photoId, int userId, CancellationToken ct = default)
    {
        var photo = await LoadReadablePhotoAsync(photoId, userId, ct);
        var bytes = await ReadStorageAsync(photo.ThumbStorageKey);
        return (bytes, "image/jpeg");
    }

    public async Task<(byte[] Bytes, string ContentType, string DownloadFileName)> GetOriginalAsync(int photoId, int userId, CancellationToken ct = default)
    {
        var photo = await LoadReadablePhotoAsync(photoId, userId, ct);
        var bytes = await ReadStorageAsync(photo.OriginalStorageKey);

        var actualHash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (!string.Equals(actualHash, photo.Sha256, StringComparison.OrdinalIgnoreCase))
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoIntegrityFailed,
                "Evidence photo integrity verification failed: stored hash does not match file content.");
        }

        int? sampleId = photo.TestOrderId is int orderId
            ? await _db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => (int?)o.SampleId).FirstOrDefaultAsync(ct)
            : null;

        var ext = ExtensionForContentType(photo.ContentType, photo.OriginalStorageKey);
        var downloadFileName = $"evidence-photo-{photo.Id}{ext}";

        _db.CurrentUserId ??= userId;
        await _audit.RecordUserEventAsync(
            actionCode: "EvidencePhotoOriginalDownloaded",
            actionCategory: AuditActionCategory.Document,
            recordType: nameof(EvidencePhoto),
            reason: $"Downloaded original evidence photo #{photo.Id}",
            sourceContext: "EvidencePhotos",
            changes:
            [
                new AuditFieldChange("Sha256", null, photo.Sha256),
                new AuditFieldChange("FileName", null, downloadFileName)
            ],
            entityId: photo.Id.ToString(CultureInfo.InvariantCulture),
            cancellationToken: ct,
            sampleId: sampleId);

        return (bytes, photo.ContentType, downloadFileName);
    }

    public async Task<EvidencePhotoDto> VoidAsync(int photoId, string reason, int userId, CancellationToken ct = default)
    {
        var trimmedReason = reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length < ReasonMinLength || trimmedReason.Length > ReasonMaxLength)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoVoidReasonRequired,
                "A reason of 10 to 1000 characters is required to void an evidence photo.");
        }

        var updated = await UnitOfWork.RunAsync(_db, async () =>
        {
            var photo = await _db.EvidencePhotos.FirstOrDefaultAsync(p => p.Id == photoId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.EvidencePhotoNotFound,
                    $"Evidence photo {photoId} was not found.",
                    new Dictionary<string, string> { ["photoId"] = photoId.ToString(CultureInfo.InvariantCulture) });

            string? competencyAuditReason = null;
            if (photo.TestOrderId is int orderId)
            {
                await _scope.EnsureTestOrderAccessAsync(userId, orderId, ct, SectionAccess.Write);
                competencyAuditReason = await RequireTestOrderCompetencyAndSopAsync(userId, orderId, captureSop: true, ct);
            }
            else if (photo.MediaEvaluationId is int evalId)
            {
                await _scope.EnsureMediaEvaluationAccessAsync(userId, evalId, ct, SectionAccess.Write);
                await EnsureMediaEvaluationOpenAsync(evalId, ct);
            }

            if (photo.VoidedAtUtc is not null)
            {
                throw new BusinessRuleException(
                    MessageCodes.EvidencePhotoAlreadyVoided,
                    "This evidence photo has already been voided.");
            }

            photo.VoidedAtUtc = _time.GetUtcNow().UtcDateTime;
            photo.VoidedByUserId = userId;
            photo.VoidReason = trimmedReason;

            _db.CurrentUserId ??= userId;
            var auditReason = CombineReasons(trimmedReason, competencyAuditReason);
            if (auditReason is not null)
                _db.SetNextAuditReason(photo, auditReason);

            await _db.SaveChangesAsync(ct);
            return photo;
        }, ct);

        return await ToDtoAsync(updated, ct);
    }

    private async Task<EvidencePhoto> LoadReadablePhotoAsync(int photoId, int userId, CancellationToken ct)
    {
        var photo = await _db.EvidencePhotos.AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == photoId, ct)
            ?? throw new NotFoundException(
                MessageCodes.EvidencePhotoNotFound,
                $"Evidence photo {photoId} was not found.",
                new Dictionary<string, string> { ["photoId"] = photoId.ToString(CultureInfo.InvariantCulture) });

        if (photo.TestOrderId is int orderId)
            await _scope.EnsureTestOrderAccessAsync(userId, orderId, ct, SectionAccess.Read);
        else if (photo.MediaEvaluationId is int evalId)
            await _scope.EnsureMediaEvaluationAccessAsync(userId, evalId, ct, SectionAccess.Read);

        return photo;
    }

    private async Task<byte[]> ReadStorageAsync(string storageKey)
    {
        try
        {
            return await _storage.ReadAsync(storageKey);
        }
        catch (StoredFileNotFoundException)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoFileMissing,
                "The stored evidence photo file could not be retrieved.");
        }
    }

    private async Task<ResolvedTarget> ResolveTargetAsync(PhotoTarget target, int userId, bool forWrite, bool captureSop, CancellationToken ct)
    {
        var access = forWrite ? SectionAccess.Write : SectionAccess.Read;

        switch (target)
        {
            case PhotoTarget.CountReading(var readingId):
            {
                if (readingId <= 0)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var reading = await _db.CountTestReadings.AsNoTracking()
                    .Where(r => r.Id == readingId)
                    .Select(r => new { r.Id, r.TestOrderId, r.StepName })
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

                await _scope.EnsureTestOrderAccessAsync(userId, reading.TestOrderId, ct, access);
                string? auditReason = forWrite
                    ? await RequireTestOrderCompetencyAndSopAsync(userId, reading.TestOrderId, captureSop, ct)
                    : null;

                return new ResolvedTarget(reading.TestOrderId, null, reading.Id, null, null, null, null, null, reading.StepName, IsLocked: true, auditReason);
            }

            case PhotoTarget.StepResult(var stepResultId):
            {
                if (stepResultId <= 0)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var result = await _db.WorkflowStepResults.AsNoTracking()
                    .Where(r => r.Id == stepResultId)
                    .Select(r => new { r.Id, r.TestOrderId, r.StepName, r.StepType, r.ConfirmatoryResult })
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

                await _scope.EnsureTestOrderAccessAsync(userId, result.TestOrderId, ct, access);
                string? auditReason = forWrite
                    ? await RequireTestOrderCompetencyAndSopAsync(userId, result.TestOrderId, captureSop, ct)
                    : null;

                var isLocked = !(result.StepType == StepType.ConfirmatoryPlating && result.ConfirmatoryResult is null);
                return new ResolvedTarget(result.TestOrderId, null, null, result.Id, null, null, null, null, result.StepName, isLocked, auditReason);
            }

            case PhotoTarget.Location(var locationId, var stepName):
            {
                if (locationId <= 0)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var trimmedStep = string.IsNullOrWhiteSpace(stepName) ? null : stepName.Trim();
                if (trimmedStep is not null && trimmedStep.Length > 150)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var loc = await _db.SampleLocations.AsNoTracking()
                    .Where(l => l.Id == locationId)
                    .Select(l => new { l.Id, l.TestOrderId, l.EnteredAt, l.Status, TestCode = l.TestOrder!.TestCode })
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

                var steps = await _db.TestWorkflowSteps.AsNoTracking()
                    .Where(s => s.TestDefinition!.Code == loc.TestCode)
                    .Select(s => new { s.StepName, s.StepType })
                    .ToListAsync(ct);

                StepType? matchedStepType = null;
                if (trimmedStep is not null)
                {
                    var matchedStep = steps.FirstOrDefault(s => s.StepName == trimmedStep)
                        ?? throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");
                    matchedStepType = matchedStep.StepType;
                }
                else if (forWrite && steps.Count > 1)
                {
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");
                }

                await _scope.EnsureTestOrderAccessAsync(userId, loc.TestOrderId, ct, access);
                string? auditReason = forWrite
                    ? await RequireTestOrderCompetencyAndSopAsync(userId, loc.TestOrderId, captureSop, ct)
                    : null;

                var isLocked = await IsLocationReadingRecordedAsync(loc.Id, loc.TestOrderId, loc.EnteredAt, loc.Status, matchedStepType, ct);

                return new ResolvedTarget(loc.TestOrderId, null, null, null, loc.Id, null, null, null, trimmedStep, isLocked, auditReason);
            }

            case PhotoTarget.MediaChallenge(var challengeId):
            {
                if (challengeId <= 0)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var challenge = await _db.MediaEvaluationChallenges.AsNoTracking()
                    .Where(c => c.Id == challengeId)
                    .Select(c => new { c.Id, c.MediaEvaluationId, c.ReadAt, EvalStatus = c.MediaEvaluation!.Status })
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

                await _scope.EnsureMediaEvaluationAccessAsync(userId, challenge.MediaEvaluationId, ct, access);
                if (forWrite && challenge.EvalStatus == MediaEvaluationStatus.Completed)
                {
                    throw new BusinessRuleException(
                        MessageCodes.EvidencePhotoMediaEvaluationCompleted,
                        "Photos cannot be added or voided after the media evaluation is completed.");
                }

                return new ResolvedTarget(null, challenge.MediaEvaluationId, null, null, null, challenge.Id, null, null, null, challenge.ReadAt is not null, null);
            }

            case PhotoTarget.Pending(var testOrderId, var stepName, var sampleLocationId, var plateKey):
            {
                var pendingKey = PhotoTarget.BuildPendingKey(testOrderId, stepName, sampleLocationId, plateKey);
                var trimmedStep = stepName.Trim();

                var order = await _db.TestOrders.AsNoTracking()
                    .Where(o => o.Id == testOrderId)
                    .Select(o => new { o.Id, o.TestCode })
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

                var stepType = await _db.TestWorkflowSteps.AsNoTracking()
                    .Where(s => s.TestDefinition!.Code == order.TestCode && s.StepName == trimmedStep)
                    .Select(s => (StepType?)s.StepType)
                    .FirstOrDefaultAsync(ct);
                if (stepType is null)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                var location = sampleLocationId is int locId
                    ? await _db.SampleLocations.AsNoTracking()
                        .Where(l => l.Id == locId && l.TestOrderId == order.Id)
                        .Select(l => new { l.Id, l.EnteredAt, l.Status })
                        .SingleOrDefaultAsync(ct)
                    : null;
                if (sampleLocationId is not null && location is null)
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");

                await _scope.EnsureTestOrderAccessAsync(userId, order.Id, ct, access);
                string? auditReason = forWrite
                    ? await RequireTestOrderCompetencyAndSopAsync(userId, order.Id, captureSop, ct)
                    : null;

                // Binding consumes all plate keys under the same step and location prefix.
                if (forWrite && (location is not null
                    ? await IsLocationReadingRecordedAsync(location.Id, order.Id, location.EnteredAt, location.Status, stepType, ct)
                    : await _db.CountTestReadings.AsNoTracking().AnyAsync(r => r.TestOrderId == order.Id && r.StepName == trimmedStep, ct)
                        || await _db.WorkflowStepResults.AsNoTracking().AnyAsync(r => r.TestOrderId == order.Id && r.StepName == trimmedStep
                            && (r.StepType != StepType.ConfirmatoryPlating || r.ConfirmatoryResult != null), ct)))
                {
                    throw new BusinessRuleException(MessageCodes.EvidencePhotoPendingTargetAlreadyRecorded,
                        "This reading is already saved. Add the photo to the saved reading and provide a reason.");
                }

                var pendingListPrefix = string.IsNullOrWhiteSpace(plateKey)
                    ? (sampleLocationId is int lid
                        ? PhotoTarget.PendingPrefixForLocation(order.Id, trimmedStep, lid)
                        : $"{pendingKey}:loc:0:")
                    : null;

                return new ResolvedTarget(order.Id, null, null, null, null, null, pendingKey, pendingListPrefix, trimmedStep, IsLocked: false, auditReason);
            }

            default:
                throw new BusinessRuleException(MessageCodes.EvidencePhotoInvalidTarget, "The evidence photo target is invalid or incomplete.");
        }
    }

    private async Task<bool> IsLocationReadingRecordedAsync(
        int locationId, int orderId, DateTime? enteredAt, ResultStatus? status, StepType? stepType, CancellationToken ct)
    {
        if (enteredAt is null) return false;
        if (stepType != StepType.ConfirmatoryPlating || status != ResultStatus.PendingConfirmation) return true;

        return await _db.ConfirmatoryPlateObservations.AsNoTracking()
            .AnyAsync(p => p.SampleLocationId == locationId && p.LocationPathogenObservation!.TestOrderId == orderId, ct);
    }

    private async Task<string?> RequireTestOrderCompetencyAndSopAsync(int userId, int testOrderId, bool captureSop, CancellationToken ct)
    {
        await EnsureOrderAndSectionOpenAsync(testOrderId, ct);
        var decision = await _competency.EnsureAllowedAsync(userId, testOrderId, ct);
        if (captureSop)
        {
            var order = await _db.TestOrders.FirstOrDefaultAsync(o => o.Id == testOrderId, ct);
            if (order is not null)
                await _sopCapture.CaptureIfNeededAsync(order, ct);
        }
        return decision.RecordingAuditReason;
    }

    private async Task EnsureOrderAndSectionOpenAsync(int testOrderId, CancellationToken ct)
    {
        var orderInfo = await _db.TestOrders.AsNoTracking()
            .Where(o => o.Id == testOrderId)
            .Select(o => new { o.SampleId, o.SectionId, o.Status, SampleStatus = o.Sample!.Status })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.EvidencePhotoTargetNotFound, "The target reading for this evidence photo was not found.");

        ClosedSampleGuard.EnsureOpen(orderInfo.SampleStatus);

        if (orderInfo.Status is ApprovalStatus.Approved or ApprovalStatus.Rejected or ApprovalStatus.Cancelled or ApprovalStatus.Voided)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoSectionClosed,
                "Photos cannot be added or voided after the laboratory section has been approved or closed.");
        }

        var signoffStatus = await _db.SampleSectionSignoffs.AsNoTracking()
            .Where(s => s.SampleId == orderInfo.SampleId && s.SectionId == orderInfo.SectionId)
            .Select(s => (SectionSignoffStatus?)s.Status)
            .FirstOrDefaultAsync(ct);

        if (signoffStatus is SectionSignoffStatus.Approved or SectionSignoffStatus.Rejected
            or SectionSignoffStatus.Cancelled or SectionSignoffStatus.Voided)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoSectionClosed,
                "Photos cannot be added or voided after the laboratory section has been approved or closed.");
        }
    }

    private async Task EnsureMediaEvaluationOpenAsync(int evaluationId, CancellationToken ct)
    {
        var status = await _db.MediaEvaluations.AsNoTracking()
            .Where(e => e.Id == evaluationId)
            .Select(e => (MediaEvaluationStatus?)e.Status)
            .FirstOrDefaultAsync(ct);

        if (status == MediaEvaluationStatus.Completed)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoMediaEvaluationCompleted,
                "Photos cannot be added or voided after the media evaluation is completed.");
        }
    }

    private async Task<EvidencePhoto?> FindDuplicateAsync(string sha256, PhotoTarget target, ResolvedTarget resolved, CancellationToken ct)
    {
        IQueryable<EvidencePhoto> query = _db.EvidencePhotos.AsNoTracking()
            .Where(p => p.Sha256 == sha256 && p.VoidedAtUtc == null);

        switch (resolved)
        {
            case { CountTestReadingId: int id }:
                query = query.Where(p => p.CountTestReadingId == id);
                break;

            case { WorkflowStepResultId: int id }:
                if (!resolved.IsLocked && resolved.TestOrderId is int wsrOrderId && resolved.StepName is string wsrStepName)
                {
                    var exact = PhotoTarget.PendingPrefixWithoutLocation(wsrOrderId, wsrStepName);
                    var platePrefix = $"{exact}:loc:0:";
                    query = query.Where(p => p.WorkflowStepResultId == id
                        || (p.TestOrderId == wsrOrderId
                            && p.PendingTargetKey != null
                            && (p.PendingTargetKey == exact || p.PendingTargetKey.StartsWith(platePrefix))));
                }
                else
                {
                    query = query.Where(p => p.WorkflowStepResultId == id);
                }
                break;

            case { SampleLocationId: int id }:
                if (!resolved.IsLocked && resolved.TestOrderId is int locOrderId && resolved.StepName is string locStepName)
                {
                    var locPrefix = PhotoTarget.PendingPrefixForLocation(locOrderId, locStepName, id);
                    query = query.Where(p => (p.SampleLocationId == id && (p.StepName ?? "") == locStepName)
                        || (p.TestOrderId == locOrderId && p.PendingTargetKey != null && p.PendingTargetKey.StartsWith(locPrefix)));
                }
                else
                {
                    query = query.Where(p => p.SampleLocationId == id && (p.StepName ?? "") == (resolved.StepName ?? ""));
                }
                break;

            case { MediaEvaluationChallengeId: int id }:
                query = query.Where(p => p.MediaEvaluationChallengeId == id);
                break;

            case { PendingTargetKey: string key }:
                if (target is PhotoTarget.Pending(var pendingOrderId, var pendingStepName, var sampleLocationId, _))
                {
                    var trimmedStep = pendingStepName.Trim();
                    if (sampleLocationId is int locId)
                    {
                        var locPrefix = PhotoTarget.PendingPrefixForLocation(pendingOrderId, pendingStepName, locId);
                        query = query.Where(p => p.TestOrderId == pendingOrderId
                            && ((p.PendingTargetKey != null && p.PendingTargetKey.StartsWith(locPrefix))
                                || (p.SampleLocationId == locId && p.StepName == trimmedStep)));
                    }
                    else
                    {
                        var exact = PhotoTarget.PendingPrefixWithoutLocation(pendingOrderId, pendingStepName);
                        var platePrefix = $"{exact}:loc:0:";
                        query = query.Where(p => p.TestOrderId == pendingOrderId
                            && ((p.PendingTargetKey != null && (p.PendingTargetKey == exact || p.PendingTargetKey.StartsWith(platePrefix)))
                                || (p.WorkflowStepResultId != null
                                    && p.StepName == trimmedStep
                                    && p.WorkflowStepResult!.StepType == StepType.ConfirmatoryPlating
                                    && p.WorkflowStepResult.ConfirmatoryResult == null)));
                    }
                }
                else
                {
                    query = query.Where(p => p.PendingTargetKey == key);
                }
                break;

            default:
                query = query.Where(_ => false);
                break;
        }

        return await query.OrderBy(p => p.Id).FirstOrDefaultAsync(ct);
    }

    private static string? ValidateAddedLaterReason(string? addedLaterReason, bool isLocked)
    {
        var trimmed = string.IsNullOrWhiteSpace(addedLaterReason) ? null : addedLaterReason.Trim();
        if (isLocked)
        {
            if (trimmed is null || trimmed.Length < ReasonMinLength || trimmed.Length > ReasonMaxLength)
            {
                throw new BusinessRuleException(
                    MessageCodes.EvidencePhotoAddedLaterReasonRequired,
                    "A reason of 10 to 1000 characters is required when adding a photo after the reading is recorded.");
            }
            return trimmed;
        }

        if (trimmed is not null)
        {
            throw new BusinessRuleException(
                MessageCodes.EvidencePhotoAddedLaterReasonUnexpected,
                "An added-later reason cannot be supplied before the reading is recorded.");
        }

        return null;
    }

    private static string? CombineReasons(string? primary, string? secondary)
    {
        if (string.IsNullOrEmpty(primary))
            return string.IsNullOrEmpty(secondary) ? null : secondary;
        return string.IsNullOrEmpty(secondary) ? primary : $"{primary} | {secondary}";
    }

    private async Task<EvidencePhotoDto> ToDtoAsync(EvidencePhoto photo, CancellationToken ct) =>
        (await ToDtosAsync([photo], ct))[0];

    private async Task<List<EvidencePhotoDto>> ToDtosAsync(IReadOnlyList<EvidencePhoto> photos, CancellationToken ct)
    {
        if (photos.Count == 0)
            return [];

        var userIds = photos.Select(p => p.UploadedByUserId)
            .Concat(photos.Where(p => p.VoidedByUserId.HasValue).Select(p => p.VoidedByUserId!.Value))
            .Distinct()
            .ToArray();

        var names = await _db.Users.AsNoTracking()
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        return photos.Select(p => new EvidencePhotoDto(
            p.Id,
            p.TestOrderId,
            p.MediaEvaluationId,
            p.CountTestReadingId,
            p.WorkflowStepResultId,
            p.SampleLocationId,
            p.MediaEvaluationChallengeId,
            p.PendingTargetKey,
            p.StepName,
            p.Caption,
            p.Sha256,
            p.SizeBytes,
            p.ContentType,
            p.DeviceCapturedAtText,
            p.UploadedByUserId,
            names.GetValueOrDefault(p.UploadedByUserId, "Unknown"),
            p.UploadedAtUtc,
            p.AddedLater,
            p.AddedLaterReason,
            p.VoidedAtUtc,
            p.VoidedByUserId,
            p.VoidedByUserId.HasValue ? names.GetValueOrDefault(p.VoidedByUserId.Value, "Unknown") : null,
            p.VoidReason)).ToList();
    }

    private static string? NormalizeOptionalText(string? value, int maxLength, string code, string message)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;
        var trimmed = value.Trim();
        if (trimmed.Length > maxLength)
            throw new BusinessRuleException(code, message);
        return trimmed;
    }

    private static string ExtensionForContentType(string contentType, string storageKey)
    {
        var ext = Path.GetExtension(storageKey);
        if (!string.IsNullOrEmpty(ext))
            return ext;
        return contentType.ToLowerInvariant() switch
        {
            "image/png" => ".png",
            "image/webp" => ".webp",
            _ => ".jpg"
        };
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        if (ex.InnerException is DbException dbEx && dbEx.SqlState == "23505")
            return true;
        var msg = ex.InnerException?.Message ?? ex.Message;
        return msg.Contains("23505", StringComparison.Ordinal) || msg.Contains("IX_EvidencePhotos_", StringComparison.Ordinal);
    }

    private sealed record ResolvedTarget(
        int? TestOrderId,
        int? MediaEvaluationId,
        int? CountTestReadingId,
        int? WorkflowStepResultId,
        int? SampleLocationId,
        int? MediaEvaluationChallengeId,
        string? PendingTargetKey,
        string? PendingListPrefix,
        string? StepName,
        bool IsLocked,
        string? AuditReason);
}
