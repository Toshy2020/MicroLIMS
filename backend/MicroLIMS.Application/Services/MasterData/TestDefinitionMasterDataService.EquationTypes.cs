using MicroLIMS.Application.DTOs;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.MasterData;

public partial class TestDefinitionMasterDataService
{
    // Equation Types (REQ-FP-030/042)
    public IReadOnlyList<EquationTypeDto> GetEquationTypes()
    {
        var types = new[]
        {
            new EquationTypeDto(
                Code: nameof(EquationType.None),
                Name: "None",
                FormulaText: string.Empty,
                RequiredInputs: Array.Empty<string>()),
            new EquationTypeDto(
                Code: nameof(EquationType.SystemSuitability),
                Name: "System Suitability",
                FormulaText: "RSD <= MaxRSD, Resolution >= MinResolution, Tailing <= MaxTailing, Plates >= MinPlates",
                RequiredInputs: new[]
                {
                    "RsdPercent",
                    "Resolution",
                    "TailingFactor",
                    "TheoreticalPlates"
                }),
            new EquationTypeDto(
                Code: nameof(EquationType.Measurement),
                Name: "Numeric Measurement",
                FormulaText: "Mean, Min, Max, SD, RSD over replicate readings; evaluated against specification",
                RequiredInputs: new[] { "Readings" }),
            new EquationTypeDto(
                Code: nameof(EquationType.GravimetricLoss),
                Name: "Gravimetric % Loss",
                FormulaText: "% Loss = (W1 - W2) / W1 * 100",
                RequiredInputs: new[] { "W1", "W2" }),
            new EquationTypeDto(
                Code: nameof(EquationType.GravimetricResidue),
                Name: "Gravimetric % Residue",
                FormulaText: "% Residue = W2 / W1 * 100",
                RequiredInputs: new[] { "W1", "W2" }),
            new EquationTypeDto(
                Code: nameof(EquationType.Qualitative),
                Name: "Qualitative / Identification",
                FormulaText: "Conforms / Does Not Conform evaluated against expected text",
                RequiredInputs: new[] { "Conforms" }),
            new EquationTypeDto(
                Code: nameof(EquationType.UvSpectrophotometry),
                Name: "UV Spectrophotometry",
                FormulaText: "Assay against standard, specific absorbance assay/value, or absorbance limit",
                RequiredInputs: new[] { "Absorbance" })
        };
        return types;
    }
}
