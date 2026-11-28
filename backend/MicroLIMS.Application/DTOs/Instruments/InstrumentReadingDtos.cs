using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Instruments;

public record InstrumentReadingDto(
    int Id,
    int EquipmentId,
    string EquipmentCode,
    string EquipmentName,
    InstrumentReadingKind Kind,
    InstrumentRoute Route,
    int? AgentId,
    int? SubmittedByUserId,
    string RawSha256,
    int FormatVersionId,
    InstrumentParseStatus ParseStatus,
    string? ValueText,
    decimal? Value,
    string? Unit,
    string? InstrumentTimeText,
    DateTime ReceivedAtUtc,
    bool IsUsed,
    string? ErrorDetail = null);

public record SubmitInstrumentFrameRequest(
    int EquipmentId,
    string? FrameText = null,
    string? FrameBase64 = null);
