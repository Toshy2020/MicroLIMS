using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Instruments;

public record InstrumentFormatSummaryDto(
    int Id,
    uint Version,
    string Name,
    InstrumentFormatKind Kind,
    bool IsActive,
    int LatestVersionNo,
    string LatestParserKey,
    DateTime CreatedAtUtc);

public record InstrumentFormatVersionDto(
    int Id,
    int VersionNo,
    string ParserKey,
    string ConfigJson,
    int CreatedByUserId,
    DateTime CreatedAtUtc);

public record InstrumentFormatDetailDto(
    int Id,
    uint Version,
    string Name,
    InstrumentFormatKind Kind,
    bool IsActive,
    DateTime CreatedAtUtc,
    int CreatedByUserId,
    InstrumentFormatVersionDto LatestVersion,
    IReadOnlyList<InstrumentFormatVersionDto> Versions);

public record SaveInstrumentFormatRequest(
    int? Id,
    string Name,
    InstrumentFormatKind Kind,
    string ParserKey,
    string ConfigJson,
    bool IsActive = true);

public record FormatTestDraft(
    InstrumentFormatKind Kind,
    string ParserKey,
    string ConfigJson);

public record FormatSampleTestResult(
    int Index,
    bool Succeeded,
    string Status,
    string? ValueText,
    decimal? Value,
    string? Unit,
    bool? Stable,
    string? Error);

public record TestInstrumentFormatRequest(
    InstrumentFormatKind Kind,
    string ParserKey,
    string ConfigJson,
    IReadOnlyList<string>? Samples = null,
    IReadOnlyList<string>? Base64Samples = null);
