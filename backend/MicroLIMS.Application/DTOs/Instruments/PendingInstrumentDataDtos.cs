using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Instruments;

public sealed record PendingIngestItemDto(
    int IngestVersionId,
    int IngestId,
    int EquipmentId,
    string EquipmentCode,
    string SequenceName,
    int InjectionNumber,
    string ReportFileName,
    string ReportSha256,
    DateTime ReceivedAtUtc,
    string AcquiredAtLocalText,
    string ParserVersion,
    int RowCount,
    InstrumentIngestStatus Status);

public sealed record ExportMatchCandidateDto(
    int TestOrderId,
    int RunSampleId,
    string SampleNumber,
    string? BatchNumber,
    string TestCode,
    string MatchReason);

public sealed record ProposedExportRowDto(
    int RowIndex,
    string? SampleName,
    string? Batch,
    string? TestOrderNumber,
    string? Analyte,
    string? ResultText,
    decimal? Result,
    string? Unit,
    IReadOnlyList<ExportMatchCandidateDto> Candidates);

public sealed record AdoptExportRowConfirmation(
    int RowIndex,
    int TestOrderId,
    int ReplicateNo);

public sealed record AdoptExportRequest(
    string Password,
    IReadOnlyList<AdoptExportRowConfirmation> Confirmations);

public sealed record AdoptExportResultDto(
    int IngestVersionId,
    int AdoptedRowCount,
    InstrumentIngestStatus Status,
    string StatusReason);
