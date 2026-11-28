using System.Text.Json;
using System.Text.RegularExpressions;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

/// <summary>
/// Configurable regex-based parser for custom balance and pH meter ASCII frames.
/// </summary>
public sealed class PatternFrameParser : IFrameParser
{
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromMilliseconds(100);

    public string ParserKey => "pattern";

    public FrameParseResult Parse(ReadOnlySpan<byte> frame, JsonElement config)
    {
        if (config.ValueKind != JsonValueKind.Object)
            return FrameParserHelpers.Unreadable("Pattern configuration must be a JSON object.");

        if (!config.TryGetProperty("regex", out var regexProp) ||
            regexProp.ValueKind != JsonValueKind.String ||
            regexProp.GetString() is not { Length: > 0 } pattern ||
            string.IsNullOrWhiteSpace(pattern))
        {
            return FrameParserHelpers.Unreadable("Pattern configuration is missing a valid 'regex' property.");
        }

        var decimalComma = false;
        if (config.TryGetProperty("decimalComma", out var decimalCommaProp))
        {
            if (decimalCommaProp.ValueKind == JsonValueKind.True)
                decimalComma = true;
            else if (decimalCommaProp.ValueKind is not (JsonValueKind.False or JsonValueKind.Null))
                return FrameParserHelpers.Unreadable("Invalid 'decimalComma' setting in pattern configuration.");
        }

        Regex regex;
        try
        {
            regex = new Regex(pattern, RegexOptions.CultureInvariant, RegexTimeout);
        }
        catch (ArgumentException)
        {
            return FrameParserHelpers.Unreadable("Configured regex pattern is invalid.");
        }

        var line = FrameParserHelpers.DecodeLine(frame);
        if (line is null)
            return FrameParserHelpers.Unreadable("Empty or multi-line frame.");

        Match match;
        try
        {
            match = regex.Match(line);
        }
        catch (RegexMatchTimeoutException)
        {
            return FrameParserHelpers.Unreadable("Configured regex timed out while parsing frame.");
        }

        if (!match.Success)
            return FrameParserHelpers.Unreadable("Frame did not match configured pattern.");

        var valueGroup = match.Groups["value"];
        if (!valueGroup.Success || string.IsNullOrWhiteSpace(valueGroup.Value))
            return FrameParserHelpers.Unreadable("Pattern match did not capture a 'value' group.");

        var valueText = valueGroup.Value.Trim();
        if (!FrameParserHelpers.TryParseDecimal(valueText, decimalComma, out var value))
            return FrameParserHelpers.Unreadable($"Captured value '{valueText}' is not a valid decimal number.");

        var unitGroup = match.Groups["unit"];
        var unit = unitGroup.Success && !string.IsNullOrWhiteSpace(unitGroup.Value)
            ? unitGroup.Value.Trim()
            : null;

        var stable = true;
        if (config.TryGetProperty("stableGroup", out var stableGroupProp) &&
            stableGroupProp.ValueKind == JsonValueKind.String &&
            stableGroupProp.GetString() is { Length: > 0 } stableGroupName &&
            !string.IsNullOrWhiteSpace(stableGroupName))
        {
            string? expectedStable = null;
            if (config.TryGetProperty("stableValue", out var stableValueProp) &&
                stableValueProp.ValueKind == JsonValueKind.String)
            {
                expectedStable = stableValueProp.GetString();
            }

            var actualStableGroup = match.Groups[stableGroupName];
            stable = actualStableGroup.Success &&
                     expectedStable is not null &&
                     string.Equals(actualStableGroup.Value, expectedStable, StringComparison.Ordinal);
        }

        var status = stable ? InstrumentParseStatus.Ok : InstrumentParseStatus.Unstable;
        return new FrameParseResult(status, valueText, value, unit, stable);
    }
}
