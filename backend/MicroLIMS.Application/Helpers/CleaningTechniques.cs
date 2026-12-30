using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Helpers;

// The one place that decides which after-cleaning technique a test belongs to.
public static class CleaningTechniques
{
    public const string Uv = "UV";
    public const string Hplc = "HPLC";
    public const string Icp = "ICP";
    public const string Other = "Other";

    public static readonly string[] Allowed = [Uv, Hplc, Icp, Other];

    // The expected result the after-cleaning limit form pre-fills for a UV scan.
    private const string UvScanExpectedResult = "No peaks";

    // A test without a stored group is a UV scan, as it was before the group existed.
    public static string Of(WorkflowType workflowType, CleaningGroup? group) =>
        workflowType switch
        {
            WorkflowType.HplcMethodAssay => Hplc,
            WorkflowType.IcpMethodAssay => Icp,
            _ => group == CleaningGroup.OtherTest ? Other : Uv
        };

    // Only physicochemical tests that are not HPLC or ICP method assays carry a group.
    public static bool HasGroup(string? sectionCode, WorkflowType workflowType) =>
        string.Equals(sectionCode, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase)
        && workflowType is not (WorkflowType.HplcMethodAssay or WorkflowType.IcpMethodAssay);

    // An "Other test" whose part limit is still the qualitative UV-scan limit: it must be
    // corrected before a sample can be prepared with it.
    public static bool StillExpectsUvScanResult(MachinePartConfiguration config, WorkflowType workflowType, CleaningGroup? group) =>
        Of(workflowType, group) == Other
        && config.LimitType == LimitType.Qualitative
        // The result is judged against the expected text; the specification text speaks only when that is empty.
        && IsUvScanResult(string.IsNullOrWhiteSpace(config.ExpectedResultText) ? config.SpecLimit : config.ExpectedResultText);

    // "No  peaks." is the same result as "No peaks".
    private static bool IsUvScanResult(string? text)
    {
        var words = string.Join(' ', (text ?? string.Empty).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (words.EndsWith('.')) words = words[..^1].TrimEnd();
        return string.Equals(words, UvScanExpectedResult, StringComparison.OrdinalIgnoreCase);
    }

    // What a screen is told about a test: a technique only for a physicochemical test.
    public static string? Answer(string? sectionCode, WorkflowType workflowType, CleaningGroup? group) =>
        string.Equals(sectionCode, PhyschemAreas.SectionCode, StringComparison.OrdinalIgnoreCase)
            ? Of(workflowType, group)
            : null;

    public static string Normalize(IEnumerable<string>? techniques)
    {
        if (techniques == null)
            throw new BusinessRuleException(
                MessageCodes.MonitoringCleaningTechniqueRequired,
                "At least one cleaning technique is required.");

        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in techniques)
        {
            if (string.IsNullOrWhiteSpace(raw)) continue;
            var trimmed = raw.Trim();
            var match = Allowed.FirstOrDefault(a => string.Equals(a, trimmed, StringComparison.OrdinalIgnoreCase))
                ?? throw new BusinessRuleException(
                    MessageCodes.CalculationInvalidCleaningTechnique,
                    $"Invalid cleaning technique '{trimmed}'. Allowed techniques are UV, HPLC, ICP, Other.",
                    new Dictionary<string, string> { ["technique"] = trimmed });
            set.Add(match);
        }

        if (set.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.MonitoringCleaningTechniqueRequired,
                "At least one cleaning technique is required.");

        return string.Join(",", Allowed.Where(set.Contains));
    }
}
