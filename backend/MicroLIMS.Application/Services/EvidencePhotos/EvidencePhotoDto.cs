using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.EvidencePhotos;

public sealed record EvidencePhotoDto(
    int Id,
    int? TestOrderId,
    int? MediaEvaluationId,
    int? CountTestReadingId,
    int? WorkflowStepResultId,
    int? SampleLocationId,
    int? MediaEvaluationChallengeId,
    string? PendingTargetKey,
    string? StepName,
    string? Caption,
    string Sha256,
    long SizeBytes,
    string ContentType,
    string? DeviceCapturedAtText,
    int UploadedByUserId,
    string UploadedByName,
    DateTime UploadedAtUtc,
    bool AddedLater,
    string? AddedLaterReason,
    DateTime? VoidedAtUtc,
    int? VoidedByUserId,
    string? VoidedByName,
    string? VoidReason);

public sealed record VoidEvidencePhotoRequest(string Reason);

public sealed record MediaEvaluationPhotoSettingDto(
    int SectionId,
    string SectionName,
    EvaluationType EvaluationType,
    bool PhotoRequired,
    uint? Version);

public sealed record UpdateMediaEvaluationPhotoSettingRequest(
    int? SectionId,
    EvaluationType EvaluationType,
    bool PhotoRequired);
