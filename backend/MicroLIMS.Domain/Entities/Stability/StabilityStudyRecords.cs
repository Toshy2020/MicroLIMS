namespace MicroLIMS.Domain.Entities.Stability;

public sealed class ChamberExcursion
{
    public int Id { get; set; }
    public int EquipmentId { get; set; }
    public DateTime FromUtc { get; set; }
    public DateTime ToUtc { get; set; }
    public decimal ExtremeValue { get; set; }
    public string Description { get; set; } = string.Empty;
    public int RecordedByUserId { get; set; }
    public DateTime RecordedAtUtc { get; set; }
    public int DeviationRecordId { get; set; }
}

public sealed class StabilitySectionSetting : IVersionedEntity
{
    public int SectionId { get; set; }
    public int? StabilityReminderLeadWorkingDays { get; set; }
    public uint Version { get; set; }
}

public sealed class StabilityReport : IVersionedEntity
{
    public int Id { get; set; }
    public int ProtocolId { get; set; }
    public string Conclusion { get; set; } = string.Empty;
    public int? ConclusionByUserId { get; set; }
    public int? ConclusionSignatureId { get; set; }
    public int? ApprovedByUserId { get; set; }
    public int? ApprovalSignatureId { get; set; }
    public DateTime? IssuedAtUtc { get; set; }
    public string? SnapshotJson { get; set; }
    public uint Version { get; set; }
}

public sealed class StabilityReportAttachment
{
    public int Id { get; set; }
    public int ReportId { get; set; }
    public string OriginalFileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public long FileSizeBytes { get; set; }
    public string ContentSha256 { get; set; } = string.Empty;
    public string StorageKey { get; set; } = string.Empty;
    public int UploadedByUserId { get; set; }
    public DateTime UploadedAtUtc { get; set; }
}
