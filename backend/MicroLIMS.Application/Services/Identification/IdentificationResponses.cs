using System.Linq.Expressions;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Identification;

public sealed record IsolateDto(int Id, string Number, int TestOrderId, int? WorkflowStepResultId,
    int? SampleLocationId, int? ParentIsolateId, string? Medium, string? PlateRef, string ColonyDescription,
    int PickedByUserId, DateTime PickedAtUtc, DateTime? VoidedAtUtc, int? VoidedByUserId, string? VoidReason,
    int? FinalAttemptId, uint Version)
{
    internal static readonly Expression<Func<Isolate, IsolateDto>> Projection = i => new IsolateDto(
        i.Id, i.Number, i.TestOrderId, i.WorkflowStepResultId, i.SampleLocationId, i.ParentIsolateId,
        i.Medium, i.PlateRef, i.ColonyDescription, i.PickedByUserId, i.PickedAtUtc, i.VoidedAtUtc,
        i.VoidedByUserId, i.VoidReason, i.FinalAttemptId, i.Version);

    internal static readonly Func<Isolate, IsolateDto> From = Projection.Compile();
}

public sealed record KitDetails(string KitName, string KitLot, string ProfileNumber, decimal? PercentId, string? KitComment);
public sealed record VitekDetails(string CardType, string? Bionumber, decimal? Probability);
public sealed record SimpleTestDetails(PhenotypicTestType TestType, string Result, string? Morphology);

public sealed record AttemptDto(int Id, int IsolateId, IdentificationMethod Method, string? ReportedName, int? OrganismId,
    string? GenusOnly, decimal? Confidence, string? ConfidenceText, IdentificationStatus Status,
    IdentificationChoice? AnalystChoice, string? ChoiceReason, int? ConfirmedByUserId, DateTime? ConfirmedAtUtc,
    int RecordedByUserId, DateTime RecordedAtUtc, string? RawSha256, int? IngestVersionId, string? EntryReason,
    KitDetails? Kit, VitekDetails? Vitek, IReadOnlyList<SimpleTestDetails> SimpleTests,
    decimal? AppliedMinConfidence, int? ChosenByUserId, string? ChosenGenus, uint Version)
{
    internal static readonly Expression<Func<IdentificationAttempt, AttemptDto>> Projection = a => new AttemptDto(
        a.Id, a.IsolateId, a.Method, a.ReportedName, a.OrganismId, a.GenusOnly, a.Confidence, a.ConfidenceText,
        a.Status, a.AnalystChoice, a.ChoiceReason, a.ConfirmedByUserId, a.ConfirmedAtUtc, a.RecordedByUserId,
        a.RecordedAtUtc, a.RawSha256, a.IngestVersionId, a.EntryReason,
        a.Kit == null ? null : new KitDetails(a.Kit.KitName, a.Kit.KitLot, a.Kit.ProfileNumber, a.Kit.PercentId, a.Kit.KitComment),
        a.Vitek == null ? null : new VitekDetails(a.Vitek.CardType, a.Vitek.Bionumber, a.Vitek.Probability),
        a.SimpleTests.OrderBy(t => t.Id).Select(t => new SimpleTestDetails(t.TestType, t.Result, t.Morphology)).ToList(),
        a.AppliedMinConfidence, a.ChosenByUserId, a.ChosenGenus, a.Version);

    internal static readonly Func<IdentificationAttempt, AttemptDto> From = Projection.Compile();
}

public sealed record IsolateDetails(IsolateDto Isolate, IReadOnlyList<AttemptDto> Attempts);
