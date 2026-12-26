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
    // What the signer attests to for each decision. The statement is not stored: the signature records the meaning
    // IdentificationConfirmed and a comment naming the decision, and every reader words it from that decision, so
    // signatures recorded before these statements existed read by their decision too. The signing window gets
    // the statements from the server and chooses one by the same rule the server uses to choose the decision.
    internal const string ConfirmSentence = "I confirm this identification decision.";
    internal const string RejectSentence = "I reject this identification decision.";
    internal const string ReplaceSentence = "I approve replacing the final identity of this isolate.";

    internal static string Sentence(IdentificationDecision decision) => decision switch
    {
        IdentificationDecision.Reject => RejectSentence,
        IdentificationDecision.ReplaceFinalIdentity => ReplaceSentence,
        _ => ConfirmSentence
    };

    // A comment the server did not write reads as the confirmation sentence.
    internal static string SentenceFor(string? comment) =>
        Sentence(Parse(comment)?.Decision ?? IdentificationDecision.Confirm);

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
