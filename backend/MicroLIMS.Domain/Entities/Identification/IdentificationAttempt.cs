using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.Identification;

public class IdentificationAttempt : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int IsolateId { get; set; }
    public IdentificationMethod Method { get; set; }
    public string? ReportedName { get; set; }
    public int? OrganismId { get; set; }
    public string? GenusOnly { get; set; }
    public decimal? AppliedMinConfidence { get; set; }
    public int? ChosenByUserId { get; set; }
    public string? ChosenGenus { get; set; }
    public decimal? Confidence { get; set; }
    public string? ConfidenceText { get; set; }
    public IdentificationStatus Status { get; set; }
    public IdentificationChoice? AnalystChoice { get; set; }
    public string? ChoiceReason { get; set; }
    public int? ConfirmedByUserId { get; set; }
    public DateTime? ConfirmedAtUtc { get; set; }
    public int RecordedByUserId { get; set; }
    public DateTime RecordedAtUtc { get; set; }
    public string? RawSha256 { get; set; }
    public int? IngestVersionId { get; set; }
    public string? EntryReason { get; set; }
    public KitIdentification? Kit { get; set; }
    public VitekIdentification? Vitek { get; set; }
    public List<SimpleTestResult> SimpleTests { get; set; } = [];
}

public class KitIdentification
{
    public int Id { get; set; }
    public int IdentificationAttemptId { get; set; }
    public string KitName { get; set; } = string.Empty;
    public string KitLot { get; set; } = string.Empty;
    public string ProfileNumber { get; set; } = string.Empty;
    public decimal? PercentId { get; set; }
    public string? KitComment { get; set; }
}

public class VitekIdentification
{
    public int Id { get; set; }
    public int IdentificationAttemptId { get; set; }
    public string CardType { get; set; } = string.Empty;
    public string? Bionumber { get; set; }
    public decimal? Probability { get; set; }
}

public class SimpleTestResult
{
    public int Id { get; set; }
    public int IdentificationAttemptId { get; set; }
    public PhenotypicTestType TestType { get; set; }
    public string Result { get; set; } = string.Empty;
    public string? Morphology { get; set; }
}
