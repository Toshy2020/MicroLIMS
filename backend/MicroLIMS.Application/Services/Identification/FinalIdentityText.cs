using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Identification;

// The single rule that turns a final attempt into its identity text. The queue/detail reads and the
// sample report both project the raw facts and call this, so they cannot drift apart.
internal static class FinalIdentityText
{
    internal const string MorphologyOnly = "Gram/morphology only";
    internal const string NotIdentified = "Not identified";

    // Species or genus the final attempt names; null when the choice names no organism.
    internal static string? OrganismOrGenus(IdentificationChoice? choice, string? chosenGenus, string? genusOnly,
        string? mappedScientificName) =>
        choice == IdentificationChoice.GenusOnly ? chosenGenus
        : choice is null or IdentificationChoice.Accept ? mappedScientificName ?? genusOnly
        : null;

    // Text shown on a report: the organism or genus, or the label of the choice that names none.
    internal static string? Display(IdentificationChoice? choice, string? organismOrGenus) => choice switch
    {
        IdentificationChoice.MorphologyOnly => MorphologyOnly,
        IdentificationChoice.NotIdentified => NotIdentified,
        _ => organismOrGenus
    };
}
