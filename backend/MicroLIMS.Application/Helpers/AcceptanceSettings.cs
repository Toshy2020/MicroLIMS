using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

// The settings, outside the specification rows, that decide whether a result passes. They are part of the
// limit kept with a result (see FirstResultLimits). Settings that only say how a test is done - replicate
// counts, conditions, tare, calculation factors, system suitability - are not here and stay current.
public sealed record DefinitionAcceptance(
    MeasurementEvaluationBasis? EvaluationBasis,
    decimal? TitrationMaxRsdPercent,
    decimal? DissolutionS1Offset,
    decimal? DissolutionS2MinOffset,
    decimal? DissolutionS3MinOffset,
    decimal? DissolutionS3MaxBelowS2Min,
    int? DisintegrationStage1Units,
    int? DisintegrationStage2Units,
    int? DisintegrationMaxStage1Failures,
    int? DisintegrationMinPassTotal,
    int? WvUnitCount,
    decimal? WvTabletBand1MaxMg,
    decimal? WvTabletBand1Percent,
    decimal? WvTabletBand2MaxMg,
    decimal? WvTabletBand2Percent,
    decimal? WvTabletBand3Percent,
    int? WvTabletMaxOutside,
    decimal? WvCapsuleInnerPercent,
    decimal? WvCapsuleOuterPercent,
    int? WvCapsuleS1MaxOutside,
    int? WvCapsuleS1MaxForRetest,
    int? WvCapsuleS2ExtraUnits,
    int? WvCapsuleS2MaxOutside)
{
    public static DefinitionAcceptance From(TestDefinition d) => new(
        d.EvaluationBasis, d.TitrationMaxRsdPercent,
        d.DissolutionS1Offset, d.DissolutionS2MinOffset, d.DissolutionS3MinOffset, d.DissolutionS3MaxBelowS2Min,
        d.DisintegrationStage1Units, d.DisintegrationStage2Units, d.DisintegrationMaxStage1Failures, d.DisintegrationMinPassTotal,
        d.WvUnitCount, d.WvTabletBand1MaxMg, d.WvTabletBand1Percent, d.WvTabletBand2MaxMg, d.WvTabletBand2Percent,
        d.WvTabletBand3Percent, d.WvTabletMaxOutside, d.WvCapsuleInnerPercent, d.WvCapsuleOuterPercent,
        d.WvCapsuleS1MaxOutside, d.WvCapsuleS1MaxForRetest, d.WvCapsuleS2ExtraUnits, d.WvCapsuleS2MaxOutside);

    // Only for a definition that is not tracked: the kept values must never be saved to the test itself.
    // A kept null means the engine default applied then, so it replaces a value configured since.
    public void ApplyTo(TestDefinition d)
    {
        d.EvaluationBasis = EvaluationBasis;
        d.TitrationMaxRsdPercent = TitrationMaxRsdPercent;
        d.DissolutionS1Offset = DissolutionS1Offset;
        d.DissolutionS2MinOffset = DissolutionS2MinOffset;
        d.DissolutionS3MinOffset = DissolutionS3MinOffset;
        d.DissolutionS3MaxBelowS2Min = DissolutionS3MaxBelowS2Min;
        d.DisintegrationStage1Units = DisintegrationStage1Units;
        d.DisintegrationStage2Units = DisintegrationStage2Units;
        d.DisintegrationMaxStage1Failures = DisintegrationMaxStage1Failures;
        d.DisintegrationMinPassTotal = DisintegrationMinPassTotal;
        d.WvUnitCount = WvUnitCount;
        d.WvTabletBand1MaxMg = WvTabletBand1MaxMg;
        d.WvTabletBand1Percent = WvTabletBand1Percent;
        d.WvTabletBand2MaxMg = WvTabletBand2MaxMg;
        d.WvTabletBand2Percent = WvTabletBand2Percent;
        d.WvTabletBand3Percent = WvTabletBand3Percent;
        d.WvTabletMaxOutside = WvTabletMaxOutside;
        d.WvCapsuleInnerPercent = WvCapsuleInnerPercent;
        d.WvCapsuleOuterPercent = WvCapsuleOuterPercent;
        d.WvCapsuleS1MaxOutside = WvCapsuleS1MaxOutside;
        d.WvCapsuleS1MaxForRetest = WvCapsuleS1MaxForRetest;
        d.WvCapsuleS2ExtraUnits = WvCapsuleS2ExtraUnits;
        d.WvCapsuleS2MaxOutside = WvCapsuleS2MaxOutside;
    }
}

public sealed record KeptAnalyte(int Id, string Name, decimal? MacoLimit, MacoUnit? MacoUnit, decimal? SwabAreaCm2 = null);
public sealed record KeptImpurity(int Id, string Name);

// From the HPLC method version of the result: per analyte the cleaning-residue limit (MACO, its unit and
// the swabbed area it is expressed over), the disregard limit of related substances, and the names that
// carry the kept specification rows over to a later method version.
public sealed record MethodAcceptance(
    decimal? DisregardLimitPercent,
    List<KeptAnalyte> Analytes,
    List<KeptImpurity> Impurities)
{
    public static MethodAcceptance From(HplcMethodResponse m) => new(
        m.DisregardLimitPercent,
        m.Analytes.Select(a => new KeptAnalyte(a.Id, a.Name, a.MacoLimit, a.MacoUnit, a.SwabAreaCm2 ?? m.SwabAreaCm2)).ToList(),
        m.Impurities.Select(i => new KeptImpurity(i.Id, i.Name)).ToList());

    // False only for a stored record that does not name the disregard limit; the version's then applies.
    [JsonIgnore]
    public bool NamesDisregardLimit { get; init; } = true;
}

public sealed record AcceptanceSettings(DefinitionAcceptance Definition, MethodAcceptance? Method = null)
{
    // The definition settings as they were stored; null for settings not read from storage.
    [JsonIgnore]
    public JsonObject? Stored { get; init; }

    // The kept settings over the test as it is configured now: a setting the stored record does not name
    // keeps the configured value, an explicit null stays null.
    public DefinitionAcceptance DefinitionOver(TestDefinition current)
    {
        if (Stored is null) return Definition;
        var merged = JsonSerializer.SerializeToNode(DefinitionAcceptance.From(current))!.AsObject();
        foreach (var (name, value) in Stored) merged[name] = value?.DeepClone();
        return merged.Deserialize<DefinitionAcceptance>()!;
    }
}
