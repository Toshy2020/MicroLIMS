using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Stability;

public sealed record StabilityProtocolResponse(int Id, string Number, string Title, int ItemId, int SectionId, StabilityStudyType StudyType,
    string Reason, StabilityProtocolStatus Status, int? AuthoredByUserId, DateTime? AuthoredAtUtc, int? AuthorSignatureId,
    int? ApprovedByUserId, DateTime? ApprovedAtUtc, int? ApprovalSignatureId, string? DiscontinuedReason, uint Version)
{
    internal static StabilityProtocolResponse From(StabilityProtocol p) =>
        new(p.Id, p.Number, p.Title, p.ItemId, p.SectionId, p.StudyType, p.Reason, p.Status, p.AuthoredByUserId, p.AuthoredAtUtc,
            p.AuthorSignatureId, p.ApprovedByUserId, p.ApprovedAtUtc, p.ApprovalSignatureId, p.DiscontinuedReason, p.Version);
}

public sealed record StabilityAmendmentResponse(int Id, int ProtocolId, int Number, string Reason, AmendmentChange Change, StabilityAmendmentStatus Status,
    int? AuthoredByUserId, DateTime? AuthoredAtUtc, int? AuthorSignatureId, int? ApprovedByUserId, DateTime? ApprovedAtUtc, int? ApprovalSignatureId,
    uint Version)
{
    internal static StabilityAmendmentResponse From(StabilityAmendment a, AmendmentChange change) =>
        new(a.Id, a.ProtocolId, a.Number, a.Reason, change, a.Status, a.AuthoredByUserId, a.AuthoredAtUtc, a.AuthorSignatureId,
            a.ApprovedByUserId, a.ApprovedAtUtc, a.ApprovalSignatureId, a.Version);
}

public sealed record StabilityBatchResponse(int Id, string BatchNumber, DateOnly? MfgDate, DateOnly? ExpDate, string? BatchSize,
    string? PackagingDescription);

public sealed record StabilityConditionResponse(int Id, int StorageConditionId, string Pack, string? Orientation, int UnitsPerPullSpare)
{
    public string? ConditionLabel { get; init; }
}

public sealed record StabilityTimePointResponse(int Id, int StudyConditionId, int Months, int WindowDaysBefore, int WindowDaysAfter,
    int UnitsRequired, bool IsRemoved);

public sealed record StabilityTimePointTestResponse(int TimePointId, string TestCode);

public sealed record StabilityLimitSetResponse(int Id, int Sequence, int? CreatedByAmendmentId, DateTime EffectiveFromUtc);

public sealed record StabilityLimitResponse(int LimitSetId, SpecificationResponse Specification);

public sealed record StabilityDiscontinuationResponse(int Id, int ProtocolId, int? BatchId, int? StudyConditionId, string Reason,
    int SignatureId, DateTime StoppedAtUtc)
{
    internal static StabilityDiscontinuationResponse From(StabilityDiscontinuation s) =>
        new(s.Id, s.ProtocolId, s.BatchId, s.StudyConditionId, s.Reason, s.SignatureId, s.StoppedAtUtc);
}

public sealed record ChamberAssignmentResponse(int Id, int EquipmentId, int StorageConditionId, DateTime FromUtc, DateTime? ToUtc, uint EquipmentVersion)
{
    internal static ChamberAssignmentResponse From(ChamberConditionAssignment a, uint equipmentVersion) =>
        new(a.Id, a.EquipmentId, a.StorageConditionId, a.FromUtc, a.ToUtc, equipmentVersion);
}

public sealed record StabilityPlacementResponse(int Id, int ProtocolId, int BatchId, int StudyConditionId, int EquipmentId, int Units,
    DateOnly PlacementDate, uint Version)
{
    internal static StabilityPlacementResponse From(StabilityPlacement p) =>
        new(p.Id, p.ProtocolId, p.BatchId, p.StudyConditionId, p.EquipmentId, p.Units, p.PlacementDate, p.Version);
}

public sealed record StabilityMoveResponse(int Id, int PlacementId, int FromEquipmentId, int ToEquipmentId, int Units, string Reason, int MovedByUserId,
    DateTime MovedAtUtc, uint PlacementVersion)
{
    internal static StabilityMoveResponse From(StabilityUnitMove m, uint placementVersion) =>
        new(m.Id, m.PlacementId, m.FromEquipmentId, m.ToEquipmentId, m.Units, m.Reason, m.MovedByUserId, m.MovedAtUtc, placementVersion);
}

public sealed record StabilityPullResponse(int Id, int PlacementId, int TimePointId, DateOnly TargetDate, DateOnly WindowStart, DateOnly WindowEnd,
    StabilityPullStatus Status, int? LimitSetId, int? SampleId, int? PulledByUserId, DateTime? PulledAtUtc, int? UnitsTaken, int? EquipmentId,
    string? CalibrationJustification, int? JustificationSignatureId, int? TimeZeroSignatureId, int? DeviationRecordId, uint Version,
    bool CanPullNow, string? PullBlockedReason)
{
    // G89: replacement of a pull whose sample was voided. The earlier row is never changed; this row names it.
    public int? ReplacesPullId { get; init; }
    public string? ReplacementReason { get; init; }
    public int? ReplacementSignatureId { get; init; }
    public bool ReplacedLate { get; init; }
    public string? SampleReference { get; init; }
    public bool SampleVoided { get; init; }
    public bool IsReplaced { get; init; }
    // D2: the pull's own sample is fine, but the retest sample its result would use was voided.
    public bool RetestSampleVoided { get; init; }
    public string? VoidedRetestReference { get; init; }
    public string? ReplacesRetestReference { get; init; }
    public int? ReplacedByPullId { get; init; }
    public int? ReplacesSampleId { get; init; }
    public string? ReplacesSampleReference { get; init; }
    // Decided by the server; the screen shows the action only from these flags.
    public bool CanReplaceVoided { get; init; }
    public bool ReplaceNeedsLateReason { get; init; }
    public bool CanCloseMissed { get; init; }
    public string? ReplaceBlockedReason { get; init; }

    internal static StabilityPullResponse From(StabilityPull p, StabilityProtocolStatus protocol, DateOnly today)
    {
        var reason = StabilityPullEligibility.BlockedReason(p, protocol, today);
        return new(p.Id, p.PlacementId, p.TimePointId, p.TargetDate, p.WindowStart, p.WindowEnd, p.Status, p.LimitSetId, p.SampleId,
            p.PulledByUserId, p.PulledAtUtc, p.UnitsTaken, p.EquipmentId, p.CalibrationJustification, p.JustificationSignatureId,
            p.TimeZeroSignatureId, p.DeviationRecordId, p.Version, reason is null, reason)
        {
            ReplacesPullId = p.ReplacesPullId, ReplacementReason = p.ReplacementReason,
            ReplacementSignatureId = p.ReplacementSignatureId, ReplacedLate = p.ReplacedLate
        };
    }
}
