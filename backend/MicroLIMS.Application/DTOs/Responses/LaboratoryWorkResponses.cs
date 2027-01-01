using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Responses;

// Response types for prepared media, media evaluations, reference
// cryovials, incubations and review returns.

public class CryovialResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public string Code { get; init; } = null!;
    public int MaterialId { get; init; }
    public MaterialResponse? Material { get; init; }
    public int OrganismId { get; init; }
    public OrganismResponse? Organism { get; init; }
    public string OrganismNameSnapshot { get; init; } = null!;
    // The source lot's reference strain, copied at preparation (null when the lot had none).
    public int? ReferenceOrganismId { get; init; }
    public string? ReferenceOrganismCode { get; init; }
    public CultureCollection? CultureCollection { get; init; }
    public string? StrainNumber { get; init; }
    public string ManufacturerName { get; init; } = null!;
    public DateTime ExpiryDate { get; init; }
    public int NumberOfVialsPrepared { get; init; }
    public int VialsRemaining { get; init; }
    public string StorageCondition { get; init; } = null!;
    public int? StorageEquipmentId { get; init; }
    public bool PhysicalCheckConfirmed { get; init; }
    public string PhysicalCheckText { get; init; } = null!;
    public DateTime PreparedAt { get; init; }
    public int PreparedByUserId { get; init; }
    public ApprovalGateStatus ApprovalStatus { get; init; }
    public int? ApprovedByUserId { get; init; }
    public DateTime? ApprovedAt { get; init; }
    public bool IsDestroyed { get; init; }
    public bool IsExpired { get; init; }
    public List<IdentityConfirmationEntryResponse> IdentityConfirmations { get; init; } = new();
    public List<ThawEventResponse> ThawHistory { get; init; } = new();

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static CryovialResponse From(Cryovial e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        Version = e.Version,
        Code = e.Code,
        MaterialId = e.MaterialId,
        Material = e.Material is null ? null : MaterialResponse.From(e.Material, nowUtc),
        OrganismId = e.OrganismId,
        Organism = e.Organism is null ? null : OrganismResponse.From(e.Organism),
        OrganismNameSnapshot = e.OrganismNameSnapshot,
        ReferenceOrganismId = e.ReferenceOrganismId,
        ReferenceOrganismCode = e.ReferenceOrganism?.Code,
        CultureCollection = e.ReferenceOrganism?.CultureCollection,
        StrainNumber = e.ReferenceOrganism?.StrainNumber,
        ManufacturerName = e.ManufacturerName,
        ExpiryDate = e.ExpiryDate,
        NumberOfVialsPrepared = e.NumberOfVialsPrepared,
        VialsRemaining = e.VialsRemaining,
        StorageCondition = e.StorageCondition,
        StorageEquipmentId = e.StorageEquipmentId,
        PhysicalCheckConfirmed = e.PhysicalCheckConfirmed,
        PhysicalCheckText = e.PhysicalCheckText,
        PreparedAt = e.PreparedAt,
        PreparedByUserId = e.PreparedByUserId,
        ApprovalStatus = e.ApprovalStatus,
        ApprovedByUserId = e.ApprovedByUserId,
        ApprovedAt = e.ApprovedAt,
        IsDestroyed = e.IsDestroyed,
        IsExpired = CryovialThaw.EvaluateUsability(e.ApprovalStatus, e.IsDestroyed, e.ExpiryDate, e.VialsRemaining, nowUtc).IsExpired,
        IdentityConfirmations = e.IdentityConfirmations.Select(IdentityConfirmationEntryResponse.From).ToList(),
        ThawHistory = e.ThawHistory.Select(t => ThawEventResponse.From(t, nowUtc)).ToList(),
    };
}

public class IdentityConfirmationEntryResponse
{
    public int Id { get; init; }
    public int CryovialId { get; init; }
    public int MediaId { get; init; }
    public int IncubatorEquipmentId { get; init; }
    public DateTime IncubationStart { get; init; }
    public DateTime IncubationEnd { get; init; }
    public string ObservationText { get; init; } = null!;

    public static IdentityConfirmationEntryResponse From(IdentityConfirmationEntry e) => new()
    {
        Id = e.Id,
        CryovialId = e.CryovialId,
        MediaId = e.MediaId,
        IncubatorEquipmentId = e.IncubatorEquipmentId,
        IncubationStart = e.IncubationStart,
        IncubationEnd = e.IncubationEnd,
        ObservationText = e.ObservationText,
    };
}

public class ThawEventResponse
{
    public int Id { get; init; }
    public int CryovialId { get; init; }
    public DateTime ThawedAt { get; init; }
    public int ThawedByUserId { get; init; }
    public string? Notes { get; init; }
    public bool IsExpired { get; init; }

    public static ThawEventResponse From(ThawEvent e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        CryovialId = e.CryovialId,
        ThawedAt = e.ThawedAt,
        ThawedByUserId = e.ThawedByUserId,
        Notes = e.Notes,
        IsExpired = CryovialThaw.IsThawedVialExpired(e.ThawedAt, nowUtc),
    };
}

// A vial already thawed out of a cryovial batch that a media evaluation
// challenge can use - see MediaEvaluationService.GetThawedVialOptionsAsync.
public class ThawedVialOptionResponse
{
    public int ThawEventId { get; init; }
    public int CryovialId { get; init; }
    public string CryovialCode { get; init; } = null!;
    public DateTime ThawedAt { get; init; }
    public int ThawedByUserId { get; init; }
    public string ThawedByName { get; init; } = null!;
    public string? Notes { get; init; }
    public List<string> UsedInMediaLots { get; init; } = new();
}

public class MediaResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public int MaterialId { get; init; }
    public MaterialResponse? Material { get; init; }
    public string LotNumber { get; init; } = null!;
    public string ManufacturerLot { get; init; } = null!;
    public string ManufacturerName { get; init; } = null!;
    public decimal TotalWeight { get; init; }
    public string TotalVolume { get; init; } = null!;
    public int? AutoclaveEquipmentId { get; init; }
    public EquipmentResponse? AutoclaveEquipment { get; init; }
    public string AutoclaveProgram { get; init; } = null!;
    public string LoadType { get; init; } = null!;
    public decimal Temperature { get; init; }
    public int CycleTime { get; init; }
    public int CycleNumber { get; init; }
    public decimal Ph { get; init; }
    public DateTime ExpiryDate { get; init; }
    public DateTime PreparedAt { get; init; }
    public int PreparedByUserId { get; init; }
    public MediaStatus Status { get; init; }
    public ApprovalGateStatus ApprovalStatus { get; init; }
    public int? ApprovedByUserId { get; init; }
    public DateTime? ApprovedAt { get; init; }
    public bool IsReleasedForUse { get; init; }
    // The server's answer to "is this lot expired", so no screen compares dates with the browser clock.
    public bool IsExpired { get; init; }
    public List<MediaAdditiveResponse> Additives { get; init; } = new();
    public ValueProvenanceDto? TotalWeightProvenance { get; init; }
    public ValueProvenanceDto? PhProvenance { get; init; }

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static MediaResponse From(Media e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        Version = e.Version,
        MaterialId = e.MaterialId,
        Material = e.Material is null ? null : MaterialResponse.From(e.Material, nowUtc),
        LotNumber = e.LotNumber,
        ManufacturerLot = e.ManufacturerLot,
        ManufacturerName = e.ManufacturerName,
        TotalWeight = e.TotalWeight,
        TotalVolume = e.TotalVolume,
        AutoclaveEquipmentId = e.AutoclaveEquipmentId,
        AutoclaveEquipment = e.AutoclaveEquipment is null ? null : EquipmentResponse.From(e.AutoclaveEquipment),
        AutoclaveProgram = e.AutoclaveProgram,
        LoadType = e.LoadType,
        Temperature = e.Temperature,
        CycleTime = e.CycleTime,
        CycleNumber = e.CycleNumber,
        Ph = e.Ph,
        ExpiryDate = e.ExpiryDate,
        PreparedAt = e.PreparedAt,
        PreparedByUserId = e.PreparedByUserId,
        Status = e.Status,
        ApprovalStatus = e.ApprovalStatus,
        ApprovedByUserId = e.ApprovedByUserId,
        ApprovedAt = e.ApprovedAt,
        IsReleasedForUse = e.IsReleasedForUse,
        IsExpired = e.Status == MediaStatus.Expired || BatchSelectMediaRules.IsMediaExpiredAt(e.ExpiryDate, nowUtc),
        Additives = e.Additives.OrderBy(a => a.Order).Select(a => new MediaAdditiveResponse
        {
            Kind = a.Kind, Name = a.Name, Code = a.Code, Quantity = a.Quantity, Unit = a.Unit
        }).ToList(),
        TotalWeightProvenance = CapturedValueMapper.ToDto(e.TotalWeightProvenance),
        PhProvenance = CapturedValueMapper.ToDto(e.PhProvenance),
    };
}

public class MediaAdditiveResponse
{
    public MediaAdditiveKind Kind { get; init; }
    public string Name { get; init; } = string.Empty;
    public string Code { get; init; } = string.Empty;
    public decimal Quantity { get; init; }
    public string Unit { get; init; } = string.Empty;
}

public class MediaEvaluationResponse
{
    public int Id { get; init; }
    public int MediaId { get; init; }
    public MediaResponse? Media { get; init; }
    public EvaluationType EvaluationType { get; init; }
    public MediaEvaluationStatus Status { get; init; }
    public EvaluationOutcome? Outcome { get; init; }
    public DateTime AssignedAt { get; init; }
    public DateTime? CompletedAt { get; init; }
    public int? CompletedByUserId { get; init; }
    public List<MediaEvaluationChallengeResponse> Challenges { get; init; } = new();

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static MediaEvaluationResponse From(MediaEvaluation e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        MediaId = e.MediaId,
        Media = e.Media is null ? null : MediaResponse.From(e.Media, nowUtc),
        EvaluationType = e.EvaluationType,
        Status = e.Status,
        Outcome = e.Outcome,
        AssignedAt = e.AssignedAt,
        CompletedAt = e.CompletedAt,
        CompletedByUserId = e.CompletedByUserId,
        Challenges = e.Challenges.Select(c => MediaEvaluationChallengeResponse.From(c, nowUtc)).ToList(),
    };
}

public class MediaEvaluationChallengeResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public int MediaEvaluationId { get; init; }
    public int OrganismId { get; init; }
    public OrganismResponse? Organism { get; init; }
    public int? CryovialId { get; init; }
    public CryovialResponse? Cryovial { get; init; }
    public int? ThawEventId { get; init; }
    public ThawEventResponse? ThawEvent { get; init; }
    public int? LyophilizedDiskId { get; init; }
    public MaterialResponse? LyophilizedDisk { get; init; }
    public ChallengeRole? ChallengeRole { get; init; }
    public string InitialInoculum { get; init; } = null!;
    public int? IncubationId { get; init; }
    public IncubationResponse? Incubation { get; init; }
    public decimal? OldMediaCount { get; init; }
    public decimal? NewMediaCount { get; init; }
    public decimal? RecoveryPercent { get; init; }
    public int? ReferenceMediaId { get; init; }
    public MediaResponse? ReferenceMedia { get; init; }
    public string? ReferenceMediaLabel { get; init; }
    public bool? GrowthObserved { get; init; }
    public string? ObservedDescription { get; init; }
    public string? ExpectedDescription { get; init; }
    public bool? IsTurbid { get; init; }
    public EvaluationOutcome? Outcome { get; init; }
    public DateTime? ReadAt { get; init; }
    public int? ReadByUserId { get; init; }
    public bool IsReadyToRead { get; init; }
    public DateTime? EarliestReadingAt { get; init; }

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static MediaEvaluationChallengeResponse From(MediaEvaluationChallenge e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        Version = e.Version,
        MediaEvaluationId = e.MediaEvaluationId,
        OrganismId = e.OrganismId,
        Organism = e.Organism is null ? null : OrganismResponse.From(e.Organism),
        CryovialId = e.CryovialId,
        Cryovial = e.Cryovial is null ? null : CryovialResponse.From(e.Cryovial, nowUtc),
        ThawEventId = e.ThawEventId,
        ThawEvent = e.ThawEvent is null ? null : ThawEventResponse.From(e.ThawEvent, nowUtc),
        LyophilizedDiskId = e.LyophilizedDiskId,
        LyophilizedDisk = e.LyophilizedDisk is null ? null : MaterialResponse.From(e.LyophilizedDisk, nowUtc),
        ChallengeRole = e.ChallengeRole,
        InitialInoculum = e.InitialInoculum,
        IncubationId = e.IncubationId,
        Incubation = e.Incubation is null ? null : IncubationResponse.From(e.Incubation, nowUtc),
        OldMediaCount = e.OldMediaCount,
        NewMediaCount = e.NewMediaCount,
        RecoveryPercent = e.RecoveryPercent,
        ReferenceMediaId = e.ReferenceMediaId,
        ReferenceMedia = e.ReferenceMedia is null ? null : MediaResponse.From(e.ReferenceMedia, nowUtc),
        ReferenceMediaLabel = e.ReferenceMediaLabel,
        GrowthObserved = e.GrowthObserved,
        ObservedDescription = e.ObservedDescription,
        ExpectedDescription = e.ExpectedDescription,
        IsTurbid = e.IsTurbid,
        Outcome = e.Outcome,
        ReadAt = e.ReadAt,
        ReadByUserId = e.ReadByUserId,
        IsReadyToRead = MediaEvaluationEngine.IsReadyToRead(e.Incubation, nowUtc),
        EarliestReadingAt = e.Incubation?.ExpectedReadingAt,
    };
}

public class IncubationResponse
{
    public int Id { get; init; }
    public int? TestOrderId { get; init; }
    public int StepNumber { get; init; }
    public string StepName { get; init; } = null!;
    public DateTime StartedAt { get; init; }
    public DateTime? CompletedAt { get; init; }
    public int? CompletedByUserId { get; init; }
    public string? Outcome { get; init; }
    public int? MediaId { get; init; }
    public MediaResponse? Media { get; init; }
    public int? IncubatorEquipmentId { get; init; }
    public EquipmentResponse? IncubatorEquipment { get; init; }
    public string? Temperature { get; init; }
    public string? Duration { get; init; }
    public DateTime? ExpectedReadingAt { get; init; }
    public DateTime? IncubationStartUtc { get; init; }
    public DateTime? IncubationEndUtc { get; init; }
    public DateTime? WindowReceivedAtUtc { get; init; }
    public int? StartedByUserId { get; init; }
    public int? ParentIncubationId { get; init; }
    public int StageNumber { get; init; }
    public int? MinimumDurationOverriddenByUserId { get; init; }
    public DateTime? MinimumDurationOverriddenAt { get; init; }
    public bool IsIncubationComplete { get; init; }

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static IncubationResponse From(Incubation e, DateTime nowUtc) => new()
    {
        Id = e.Id,
        TestOrderId = e.TestOrderId,
        StepNumber = e.StepNumber,
        StepName = e.StepName,
        StartedAt = e.StartedAt,
        CompletedAt = e.CompletedAt,
        CompletedByUserId = e.CompletedByUserId,
        Outcome = e.Outcome,
        MediaId = e.MediaId,
        Media = e.Media is null ? null : MediaResponse.From(e.Media, nowUtc),
        IncubatorEquipmentId = e.IncubatorEquipmentId,
        IncubatorEquipment = e.IncubatorEquipment is null ? null : EquipmentResponse.From(e.IncubatorEquipment),
        Temperature = e.Temperature,
        Duration = e.Duration,
        ExpectedReadingAt = e.ExpectedReadingAt,
        IncubationStartUtc = e.IncubationStartUtc,
        IncubationEndUtc = e.IncubationEndUtc,
        WindowReceivedAtUtc = e.WindowReceivedAtUtc,
        StartedByUserId = e.StartedByUserId,
        ParentIncubationId = e.ParentIncubationId,
        StageNumber = e.StageNumber,
        MinimumDurationOverriddenByUserId = e.MinimumDurationOverriddenByUserId,
        MinimumDurationOverriddenAt = e.MinimumDurationOverriddenAt,
        IsIncubationComplete = e.IsIncubationCompleteAt(nowUtc),
    };
}

public class TestReturnEventResponse
{
    public int Id { get; init; }
    public int TestOrderId { get; init; }
    public int ReviewerUserId { get; init; }
    public int? AssignedAnalystId { get; init; }
    public string? Reason { get; init; }
    public DateTime ReturnedAt { get; init; }

    public static TestReturnEventResponse From(TestReturnEvent e) => new()
    {
        Id = e.Id,
        TestOrderId = e.TestOrderId,
        ReviewerUserId = e.ReviewerUserId,
        AssignedAnalystId = e.AssignedAnalystId,
        Reason = e.Reason,
        ReturnedAt = e.ReturnedAt,
    };
}

// One sampling location of a test order, with its limits resolved from the
// location's own override or its room / machine part / water point
// configuration.
public record TestOrderLocationResponse(
    int Id,
    string LocationType,
    string LocationName,
    string? GradeClassification,
    string? AlertLimit,
    string? ActionLimit,
    string? SpecLimit,
    decimal? CFUResult,
    decimal? CalculatedResult,
    string? ReportedResult,
    string? RawReadings,
    ResultStatus? Status,
    DateTime? EnteredAt,
    bool LimitOfFirstResult = false)
{
    // A location still to be entered shows the limit it will be judged against (FirstResultLimits).
    public static TestOrderLocationResponse From(SampleLocation l, LocationLimit limit) => From(l) with
    {
        AlertLimit = l.AlertLimit ?? limit.AlertLimit,
        ActionLimit = l.ActionLimit ?? limit.ActionLimit,
        SpecLimit = l.SpecLimit ?? limit.SpecText,
        LimitOfFirstResult = limit.OfFirstResult
    };

    public static TestOrderLocationResponse From(SampleLocation l) => new(
        l.Id,
        l.LocationType.ToString(),
        l.RoomTestConfiguration?.Room?.Name ?? l.MachinePartConfiguration?.MachinePart?.Name ?? l.WaterSamplingPoint?.Code ?? string.Empty,
        l.RoomTestConfiguration?.Room?.GradeClassification,
        l.AlertLimit ?? l.RoomTestConfiguration?.AlertLimit ?? l.MachinePartConfiguration?.AlertLimit ?? l.SamplingConfiguration?.AlertLimit,
        l.ActionLimit ?? l.RoomTestConfiguration?.ActionLimit ?? l.MachinePartConfiguration?.ActionLimit ?? l.SamplingConfiguration?.ActionLimit,
        l.SpecLimit ?? l.RoomTestConfiguration?.SpecLimit ?? l.MachinePartConfiguration?.SpecLimit ?? l.SamplingConfiguration?.SpecLimit,
        l.CFUResult,
        l.CalculatedResult,
        l.ReportedResult,
        l.RawReadings,
        l.Status,
        l.EnteredAt);
}

// A recorded sample preparation (Start Testing).
public record SamplePreparationResponse(
    int Id,
    int SampleId,
    decimal Amount,
    string Technique,
    decimal? FiltrationVolume,
    decimal? WashingVolume,
    string Diluent,
    string Neutralizer,
    int PreparedByUserId,
    DateTime PreparedAt,
    int? SourceConfigurationId,
    bool WasConfirmedFromConfig,
    PreparationMaterialSource? DiluentSource,
    int? DiluentMediaId,
    int? DiluentSolutionPreparationId,
    int? DiluentMaterialId,
    string? DiluentLotCode,
    PreparationMaterialSource? NeutralizerSource,
    int? NeutralizerMediaId,
    int? NeutralizerSolutionPreparationId,
    int? NeutralizerMaterialId,
    string? NeutralizerLotCode,
    // True when the diluent or neutralizer was recorded without a master behind it (legacy
    // configuration): no lot is on file for it.
    bool NeedsMaterialMapping)
{
    public static SamplePreparationResponse From(SamplePreparation p) => new(
        p.Id, p.SampleId, p.Amount, p.Technique, p.FiltrationVolume, p.WashingVolume,
        p.Diluent, p.Neutralizer, p.PreparedByUserId, p.PreparedAt,
        p.SourceConfigurationId, p.WasConfirmedFromConfig,
        p.DiluentSource, p.DiluentMediaId, p.DiluentSolutionPreparationId, p.DiluentMaterialId, p.DiluentLotCode,
        p.NeutralizerSource, p.NeutralizerMediaId, p.NeutralizerSolutionPreparationId, p.NeutralizerMaterialId, p.NeutralizerLotCode,
        p.DiluentSource is null || p.NeutralizerSource is null);
}
