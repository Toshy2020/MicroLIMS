using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Responses;

public record HplcMethodMobilePhaseResponse(
    int Id, string Channel, int SolutionMasterId, string SolutionMasterName, decimal? RatioPercent);

public record HplcMethodGradientStepResponse(
    int Id, decimal TimeMin, decimal PercentA, decimal PercentB, decimal PercentC, decimal PercentD);

public record HplcMethodAnalyteResponse(
    int Id, int DisplayOrder, string Name, decimal? WavelengthNm,
    int StandardEntryId, string StandardEntryCode,
    decimal TheoreticalWeightStdMg, decimal TheoreticalWeightTestMg, int StandardInjections,
    decimal? SstMaxRsdPercent, decimal? SstMinResolution, decimal? SstMaxTailingFactor,
    decimal? SstMinTheoreticalPlates, decimal? SstMinRetentionFactor, decimal? SstMinSignalToNoise,
    decimal? SstMinPeakToValley, decimal? StandardDilution = null,
    decimal? StandardConcentrationUgPerMl = null,
    decimal? MacoLimit = null, MacoUnit? MacoUnit = null,
    // Set only on a retest: the swabbed area kept with this analyte's first limit, in place of the method's.
    decimal? SwabAreaCm2 = null);

public record HplcMethodImpurityResponse(
    int Id, int DisplayOrder, string Name, decimal? RelativeRetention, decimal CorrectionFactor);

public record HplcMethodOvenStepResponse(int Id, int StepNo, decimal? RateCPerMin, decimal TemperatureC, decimal HoldMin);

public record HplcMethodResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public int SectionId { get; init; }
    public string? SectionName { get; init; }
    public string Name { get; init; } = null!;
    public string Abbreviation { get; init; } = null!;
    public DateTime EffectiveDate { get; init; }
    public bool IsActive { get; init; }

    public string ColumnDesignation { get; init; } = null!;
    public decimal ColumnLengthMm { get; init; }
    public decimal ColumnInternalDiameterMm { get; init; }
    public decimal? ParticleSizeUm { get; init; }
    public string? ColumnBrand { get; init; }
    public string? ColumnPartNumber { get; init; }
    public decimal? ColumnTemperatureC { get; init; }

    public ElutionMode ElutionMode { get; init; }
    public decimal? EquilibrationMin { get; init; }
    public decimal FlowRateMlPerMin { get; init; }

    public HplcDetectorType DetectorType { get; init; }
    public decimal InjectionVolumeUl { get; init; }
    public decimal RunTimeMin { get; init; }

    public HplcTechnique Technique { get; init; }
    public HplcResultMode ResultMode { get; init; }
    public decimal? FilmThicknessUm { get; init; }
    public CarrierGas? CarrierGas { get; init; }
    public decimal? SplitRatio { get; init; }
    public decimal? InletTemperatureC { get; init; }
    public decimal? DetectorTemperatureC { get; init; }
    public bool HeadspaceEnabled { get; init; }
    public decimal? HeadspaceEquilibrationTemperatureC { get; init; }
    public decimal? HeadspaceEquilibrationMin { get; init; }
    public decimal? HeadspaceTransferLineTemperatureC { get; init; }
    public decimal? SampleSolutionVolumeMl { get; init; }
    public List<HplcMethodOvenStepResponse> OvenSteps { get; init; } = new();

    public int DiluentSolutionId { get; init; }
    public string? DiluentSolutionName { get; init; }

    public List<HplcMethodMobilePhaseResponse> MobilePhases { get; init; } = new();
    public List<HplcMethodGradientStepResponse> GradientSteps { get; init; } = new();
    public List<HplcMethodAnalyteResponse> Analytes { get; init; } = new();

    public decimal? ReferenceSolutionPercent { get; init; }
    public decimal? DisregardLimitPercent { get; init; }
    public List<HplcMethodImpurityResponse> Impurities { get; init; } = new();
    public string? InternalStandardName { get; init; }

    public int? ProductItemId { get; init; }
    public string? ProductItemName { get; init; }
    public decimal? SwabAreaCm2 { get; init; }

    public int CreatedByUserId { get; init; }
    public DateTime CreatedAt { get; init; }
    public int LastModifiedByUserId { get; init; }
    public DateTime LastModifiedAt { get; init; }

    public static HplcMethodResponse From(HplcMethod m) => new()
    {
        Id = m.Id,
        Version = m.Version,
        SectionId = m.SectionId,
        SectionName = m.Section?.Name,
        Name = m.Name,
        Abbreviation = m.Abbreviation,
        EffectiveDate = m.EffectiveDate,
        IsActive = m.IsActive,
        ColumnDesignation = m.ColumnDesignation,
        ColumnLengthMm = m.ColumnLengthMm,
        ColumnInternalDiameterMm = m.ColumnInternalDiameterMm,
        ParticleSizeUm = m.ParticleSizeUm,
        ColumnBrand = m.ColumnBrand,
        ColumnPartNumber = m.ColumnPartNumber,
        ColumnTemperatureC = m.ColumnTemperatureC,
        ElutionMode = m.ElutionMode,
        EquilibrationMin = m.EquilibrationMin,
        FlowRateMlPerMin = m.FlowRateMlPerMin,
        DetectorType = m.DetectorType,
        InjectionVolumeUl = m.InjectionVolumeUl,
        RunTimeMin = m.RunTimeMin,
        Technique = m.Technique,
        ResultMode = m.ResultMode,
        FilmThicknessUm = m.FilmThicknessUm,
        CarrierGas = m.CarrierGas,
        SplitRatio = m.SplitRatio,
        InletTemperatureC = m.InletTemperatureC,
        DetectorTemperatureC = m.DetectorTemperatureC,
        HeadspaceEnabled = m.HeadspaceEnabled,
        HeadspaceEquilibrationTemperatureC = m.HeadspaceEquilibrationTemperatureC,
        HeadspaceEquilibrationMin = m.HeadspaceEquilibrationMin,
        HeadspaceTransferLineTemperatureC = m.HeadspaceTransferLineTemperatureC,
        SampleSolutionVolumeMl = m.SampleSolutionVolumeMl,
        OvenSteps = m.OvenSteps
            .OrderBy(s => s.StepNo)
            .Select(s => new HplcMethodOvenStepResponse(s.Id, s.StepNo, s.RateCPerMin, s.TemperatureC, s.HoldMin))
            .ToList(),
        DiluentSolutionId = m.DiluentSolutionId,
        DiluentSolutionName = m.DiluentSolution?.Name,
        MobilePhases = m.MobilePhases
            .OrderBy(p => p.Channel)
            .Select(p => new HplcMethodMobilePhaseResponse(
                p.Id, p.Channel, p.SolutionMasterId, p.SolutionMaster?.Name ?? string.Empty, p.RatioPercent))
            .ToList(),
        GradientSteps = m.GradientSteps
            .OrderBy(s => s.TimeMin)
            .Select(s => new HplcMethodGradientStepResponse(s.Id, s.TimeMin, s.PercentA, s.PercentB, s.PercentC, s.PercentD))
            .ToList(),
        Analytes = m.Analytes
            .OrderBy(a => a.DisplayOrder)
            .Select(a => new HplcMethodAnalyteResponse(
                a.Id, a.DisplayOrder, a.Name, a.WavelengthNm,
                a.StandardEntryId, a.StandardEntry?.Code ?? string.Empty,
                a.TheoreticalWeightStdMg, a.TheoreticalWeightTestMg, a.StandardInjections,
                a.SstMaxRsdPercent, a.SstMinResolution, a.SstMaxTailingFactor,
                a.SstMinTheoreticalPlates, a.SstMinRetentionFactor, a.SstMinSignalToNoise,
                a.SstMinPeakToValley, a.StandardDilution, a.StandardConcentrationUgPerMl,
                a.MacoLimit, a.MacoUnit))
            .ToList(),
        ReferenceSolutionPercent = m.ReferenceSolutionPercent,
        DisregardLimitPercent = m.DisregardLimitPercent,
        InternalStandardName = m.InternalStandardName,
        ProductItemId = m.ProductItemId,
        ProductItemName = m.ProductItem?.Name,
        SwabAreaCm2 = m.SwabAreaCm2,
        Impurities = m.Impurities
            .OrderBy(i => i.DisplayOrder)
            .Select(i => new HplcMethodImpurityResponse(i.Id, i.DisplayOrder, i.Name, i.RelativeRetention, i.CorrectionFactor))
            .ToList(),
        CreatedByUserId = m.CreatedByUserId,
        CreatedAt = m.CreatedAt,
        LastModifiedByUserId = m.LastModifiedByUserId,
        LastModifiedAt = m.LastModifiedAt,
    };
}
