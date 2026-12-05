using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Identification;

public sealed record CreateIsolateRequest(int? WorkflowStepResultId, int? SampleLocationId,
    string? Medium, string? PlateRef, string ColonyDescription);
public sealed record SubCultureRequest(string? Medium, string? PlateRef, string ColonyDescription);
public sealed record VoidIsolateRequest(string Reason);
public sealed record KitIdentificationRequest(string KitName, string KitLot, string ProfileNumber,
    string ReportedName, decimal? PercentId, string? KitComment);
public sealed record VitekManualRequest(string CardType, string? Bionumber, string ReportedName,
    decimal? Probability, string? ConfidenceText, string Reason);
public sealed record SimpleTestRequest(PhenotypicTestType? TestType, string Result, string? Morphology);
public sealed record SimpleIdentificationRequest(string? ReportedName, IReadOnlyList<SimpleTestRequest?>? Tests);
