namespace MicroLIMS.Application.DTOs;

// Shared receiving request for Product / Raw Material / Packaging Material.
public record ReceiveItemBasedSampleRequest(
    int ItemId,
    int CauseOfTestingId,
    string SampleQuantity,
    string SampledBy,
    string BatchNumber,
    string ControlNumber,
    DateTime? MfgDate,
    DateTime? ExpDate,
    string? ProductionStage,
    List<int>? TargetSectionIds,
    string? Grade = null,
    int? CustomerId = null,
    decimal? RetentionQuantity = null,
    string? RetentionQuantityUnit = null,
    int? RetentionSectionId = null);

// Chosen while receiving: what "Prepare" would otherwise be asked for. Absent means "choose later"; an empty
// list of locations is refused. The tests it creates start unassigned.
public record ReceiveWaterPreparation(
    List<int>? WaterSamplingPointIds,
    string? StorageCondition = null,
    int? StorageTimeHours = null,
    List<int>? MonitoringOccurrenceIds = null);

public record ReceiveEMPreparation(
    List<int>? RoomTestConfigurationIds,
    List<int>? MonitoringOccurrenceIds = null);

public record ReceiveAfterCleaningPreparation(
    List<int>? MachinePartConfigurationIds,
    List<int>? MonitoringOccurrenceIds = null);

public record ReceiveWaterRequest(
    int WaterDepartmentId,
    int CauseOfTestingId,
    string SampleQuantity,
    string SampledBy,
    string ControlNumber,
    DateTime? SampledAt = null,
    int? LabSectionId = null,
    ReceiveWaterPreparation? Preparation = null);

public record ReceiveEMRequest(
    int DepartmentId,
    int CauseOfTestingId,
    string SampledBy,
    string ControlNumber,
    DateTime? SampledAt = null,
    ReceiveEMPreparation? Preparation = null);

public record ReceiveAfterCleaningRequest(
    int MachineId,
    int CauseOfTestingId,
    string SampledBy,
    string ControlNumber,
    string? PreviousProductName = null,
    string? PreviousProductBatchNumber = null,
    DateTime? SampledAt = null,
    int? LabSectionId = null,
    int? PreviousProductItemId = null,
    List<string>? Techniques = null,
    ReceiveAfterCleaningPreparation? Preparation = null);

public sealed record BatchReceiveRequest(
    string Category,
    IReadOnlyList<ReceiveItemBasedSampleRequest>? Items,
    IReadOnlyList<ReceiveWaterRequest>? Water,
    IReadOnlyList<ReceiveEMRequest>? Em,
    IReadOnlyList<ReceiveAfterCleaningRequest>? AfterCleaning);

public sealed record BatchReceivedSample(int Row, int SampleId, string ReferenceNumber, IReadOnlyList<string> Warnings, string PreparationStatus);

public sealed record BatchReceiveResult(IReadOnlyList<BatchReceivedSample> Samples);
