using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Retention;

public sealed record StorageLocationDto(
    int Id,
    string Code,
    string Name,
    StorageLevel Level,
    int? ParentId,
    string? ParentCode,
    string? ParentName,
    int? EquipmentId,
    string? EquipmentCode,
    EquipmentOperationalStatus? EquipmentStatus,
    int? GridRows,
    int? GridColumns,
    int SectionId,
    string SectionName,
    bool IsActive,
    string? Notes,
    int OccupiedCount,
    uint Version,
    string? StorageCondition);

public sealed record CreateStorageLocationRequest(
    string Code,
    string Name,
    StorageLevel Level,
    int? ParentId = null,
    int? EquipmentId = null,
    int? GridRows = null,
    int? GridColumns = null,
    int? SectionId = null,
    string? Notes = null,
    string? StorageCondition = null);

public sealed record UpdateStorageLocationRequest(
    string Code,
    string Name,
    int? EquipmentId = null,
    int? GridRows = null,
    int? GridColumns = null,
    string? Notes = null,
    string? StorageCondition = null);

public sealed record DeactivateStorageLocationRequest(string? Reason = null);

public sealed record RetainedSampleSummaryDto(
    int Id,
    string Number,
    int SampleId,
    string SampleReferenceNumber,
    SampleCategory SampleCategory,
    string? ItemName,
    string? BatchNumber,
    string? ControlNumber,
    decimal InitialQuantity,
    decimal RemainingQuantity,
    string Unit,
    int? LocationId,
    string? LocationCode,
    string? LocationName,
    string? Position,
    RetainedSampleStatus Status,
    DateOnly? RetentionEndDate,
    DateTime? LastCheckedOutAtUtc,
    int? LastCheckedOutByUserId,
    string? LastCheckedOutByName,
    DateTime CreatedAtUtc,
    uint Version,
    int SectionId);

public sealed record RetainedSampleEventDto(
    int Id,
    RetainedSampleEventKind Kind,
    int ActorUserId,
    string ActorName,
    DateTime OccurredAtUtc,
    int? FromLocationId,
    string? FromLocationCode,
    string? FromPosition,
    int? ToLocationId,
    string? ToLocationCode,
    string? ToPosition,
    decimal? QuantityDelta,
    string? Reason,
    int? OosInvestigationId,
    string? OosNumber,
    int? FromUserId,
    int? ToUserId,
    int? ToSectionId,
    string? Purpose,
    int? CorrectsEventId);

public sealed record RetainedSampleDetailDto(
    RetainedSampleSummaryDto Summary,
    IReadOnlyList<RetainedSampleEventDto> Events);

public sealed record RegisterRetainedSampleRequest(
    int SampleId,
    decimal Quantity,
    string Unit,
    int? LocationId = null,
    string? Position = null,
    int? SectionId = null);

public sealed record MoveRetainedSampleRequest(
    int? ToLocationId = null,
    string? ToPosition = null,
    string? Reason = null,
    int? ToSectionId = null);

public sealed record WithdrawRetainedSampleRequest(
    decimal Quantity,
    string Reason,
    int? OosInvestigationId = null);

public sealed record CorrectRetainedSampleQuantityRequest(
    decimal NewRemainingQuantity,
    string Reason,
    int CorrectsEventId);

public sealed record RetentionScanResolveRequest(string Value);

public sealed record RetentionScanMatchDto(
    LabelEntityType EntityType,
    int Id,
    string Code,
    string DisplayName,
    string Status,
    bool Usable,
    string? BlockedReason,
    string NavigationTarget);

public sealed record RetentionSectionOptionDto(int Id, string Code, string Name);

public sealed record PagedRetentionResult<T>(
    IReadOnlyList<T> Items,
    int TotalCount,
    int Page,
    int PageSize);
