using System.Globalization;

namespace MicroLIMS.Application.Services.Identification;

public enum IdentificationDecision
{
    Confirm,
    Reject,
    ReplaceFinalIdentity
}

// The server-written comment of an identification signature: "[decision] (vN) free text". One class
// writes it and reads it back (signed decision and bound attempt version), so the two cannot diverge.
internal static class IdentificationSignatureComment
{
    private static readonly (IdentificationDecision Decision, string Label)[] Labels =
    [
        (IdentificationDecision.Confirm, "Confirm"),
        (IdentificationDecision.Reject, "Reject"),
        (IdentificationDecision.ReplaceFinalIdentity, "Replace final identity")
    ];

    internal static string Format(IdentificationDecision decision, uint attemptVersion, string? comment) =>
        $"[{Label(decision)}] (v{attemptVersion.ToString(CultureInfo.InvariantCulture)}) {comment}";

    // Database prefixes of every decision, for filtering signatures in SQL.
    internal static IReadOnlyList<string> Prefixes { get; } =
        Labels.Select(l => $"[{l.Label}] (v").ToList();

    internal static (IdentificationDecision Decision, uint Version)? Parse(string? comment)
    {
        if (comment is null)
            return null;
        foreach (var (decision, label) in Labels)
        {
            var prefix = $"[{label}] (v";
            if (!comment.StartsWith(prefix, StringComparison.Ordinal))
                continue;
            var rest = comment.AsSpan(prefix.Length);
            var end = rest.IndexOf(')');
            return end > 0 && uint.TryParse(rest[..end], NumberStyles.None, CultureInfo.InvariantCulture, out var version)
                ? (decision, version) : null;
        }

        return null;
    }

    private static string Label(IdentificationDecision decision) => Labels.Single(l => l.Decision == decision).Label;
}
