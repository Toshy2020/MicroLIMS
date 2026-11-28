using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Application.DTOs.Instruments;

public sealed record CapturedValueInput(
    decimal? Value,
    string? Unit,
    int? ReadingId,
    int? EquipmentId,
    string? ManualReason);

public sealed record CapturedFieldSpec(
    InstrumentReadingKind Kind,
    string TargetUnit,
    int SectionId);

public sealed record ValueProvenanceDto(
    ValueSource Source,
    int? ReadingId,
    int? EquipmentId,
    InstrumentRoute? Route,
    string? ManualReason);

public static class CapturedValueMapper
{
    public static ValueProvenanceDto? ToDto(ValueProvenance? provenance) =>
        provenance is null
            ? null
            : new ValueProvenanceDto(
                provenance.Source,
                provenance.ReadingId,
                provenance.EquipmentId,
                provenance.Route,
                provenance.ManualReason);
}

public sealed record BalanceCheckWeightDto(
    int Id,
    decimal Nominal,
    string Unit,
    BalanceCheckLimitType LimitType,
    decimal Limit,
    int DisplayOrder);

public sealed record BalanceCheckConfigDto(
    int Id,
    uint Version,
    int EquipmentId,
    string EquipmentCode,
    string EquipmentName,
    bool DailyCheckEnabled,
    decimal? MinimumWeight,
    string? MinimumWeightUnit,
    int UpdatedByUserId,
    DateTime? UpdatedAtUtc,
    IReadOnlyList<BalanceCheckWeightDto> Weights);

public sealed record BalanceCheckWeightInput(
    decimal Nominal,
    string Unit,
    BalanceCheckLimitType LimitType,
    decimal Limit,
    int DisplayOrder);

public sealed record SaveBalanceCheckConfigRequest(
    bool DailyCheckEnabled,
    decimal? MinimumWeight,
    string? MinimumWeightUnit,
    IReadOnlyList<BalanceCheckWeightInput> Weights);

public sealed record RecordBalanceCheckWeightInput(
    int WeightId,
    CapturedValueInput Input);

public sealed record RecordBalanceCheckRequest(
    IReadOnlyList<RecordBalanceCheckWeightInput> Weights,
    string Password);

public sealed record BalanceCheckResultDto(
    int Id,
    int WeightId,
    decimal Nominal,
    string NominalUnit,
    BalanceCheckLimitType LimitType,
    decimal Limit,
    decimal Value,
    string Unit,
    ValueProvenanceDto Provenance,
    bool Passed);

public sealed record BalanceCheckRecordDto(
    int Id,
    int EquipmentId,
    string EquipmentCode,
    string EquipmentName,
    DateOnly LabDate,
    int PerformedByUserId,
    string PerformedByName,
    int SignatureId,
    bool Passed,
    DateTime RecordedAtUtc,
    IReadOnlyList<BalanceCheckResultDto> Results);
