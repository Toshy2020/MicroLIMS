using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Erp;

public sealed record ErpOutboundAgentMessageDto(
    long Id,
    Guid MessageGuid,
    string Type,
    string? InspectionLotNumber,
    int? SampleId,
    string PayloadJson,
    DateTime CreatedAtUtc,
    string? AttachmentFileName,
    string? AttachmentSha256,
    string? AttachmentBase64);

public sealed record ErpOutboundConfirmDto(
    Guid MessageGuid,
    IntegrationOutboxStatus Status,
    DateTime DeliveredAtUtc);

public sealed record ErpOutboxRetryDto(
    long Id,
    Guid MessageGuid,
    IntegrationOutboxStatus Status,
    int Attempts,
    DateTime NextAttemptAtUtc);

public sealed record ReleaseHeldOutboxMessageRequest(
    string QaUsername,
    string QaPassword,
    string Reason);

public sealed record ErpOutboxReleaseDto(
    long Id,
    Guid MessageGuid,
    IntegrationOutboxStatus Status,
    int Attempts,
    DateTime NextAttemptAtUtc,
    bool PayloadRebuilt);

public sealed record CloseManualCorrectionTaskRequest(string Comment);

public sealed record ErpManualCorrectionTaskDto(
    int Id,
    uint Version,
    int SampleId,
    string InspectionLotNumber,
    DateTime CreatedAtUtc,
    int CreatedByUserId,
    string Reason,
    int? ClosedByUserId,
    DateTime? ClosedAtUtc,
    string? ClosedComment);
