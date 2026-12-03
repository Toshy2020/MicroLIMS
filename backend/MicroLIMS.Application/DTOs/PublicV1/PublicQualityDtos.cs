using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.PublicV1;

public sealed record PublicOosInvestigation(string Number, string Sample, IReadOnlyList<string> Tests,
    OosInvestigationStatus Status, int? Phase, OosConclusion? Conclusion);

public sealed record PublicQualityRecord(string Number, QualityRecordType Type, string Status,
    string? Classification, string? Laboratory, DateTime RaisedAtUtc, DateOnly? DueDate);

public sealed record PublicDocument(string Code, string Title, string Revision, DateTime? EffectiveDateUtc);
