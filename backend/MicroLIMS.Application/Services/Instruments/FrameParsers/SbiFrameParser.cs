using System.Text.Json;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

/// <summary>
/// Parser for Sartorius Balance Interface (SBI) ASCII frames.
/// Source: Sartorius Balance Interface (SBI) Communication / Data Output Format
/// (16-character and 22-character ASCII line formats terminated by CR LF).
/// </summary>
public sealed class SbiFrameParser : IFrameParser
{
    private const int PayloadLength16 = 14;
    private const int PayloadLength22 = 20;
    private const int IdPrefixLength = 6;
    private const int NumericFieldLength = 10;

    public string ParserKey => "sbi";

    public FrameParseResult Parse(ReadOnlySpan<byte> frame, JsonElement config)
    {
        var line = FrameParserHelpers.DecodeLine(frame);
        if (line is null)
            return FrameParserHelpers.Unreadable("Empty or multi-line SBI frame.");

        if (TryParseSpecialStatus(line.Trim(), out var specialResult))
            return specialResult;

        if (line.Length is > IdPrefixLength and <= PayloadLength22 &&
            TryParseSpecialStatus(line[IdPrefixLength..].Trim(), out specialResult))
        {
            return specialResult;
        }

        string weightBlock;
        if (line.Length is >= NumericFieldLength and <= PayloadLength16)
        {
            weightBlock = line;
        }
        else if (line.Length is >= IdPrefixLength + NumericFieldLength and <= PayloadLength22)
        {
            weightBlock = line[IdPrefixLength..];
        }
        else
        {
            return FrameParserHelpers.Unreadable("SBI frame length does not match 16-character or 22-character format.");
        }

        var numericField = weightBlock[..NumericFieldLength];
        string? unit = null;

        if (weightBlock.Length > NumericFieldLength)
        {
            if (weightBlock[NumericFieldLength] != ' ')
                return FrameParserHelpers.Unreadable("Missing SBI space separator at position 11.");

            var trimmedUnit = weightBlock[(NumericFieldLength + 1)..].TrimEnd(' ');
            if (trimmedUnit.Length > 0)
            {
                if (trimmedUnit.Any(char.IsWhiteSpace))
                    return FrameParserHelpers.Unreadable($"Invalid SBI unit field '{trimmedUnit}'.");

                unit = trimmedUnit;
            }
        }

        if (!TryNormalizeSbiNumericField(numericField, out var valueText) ||
            !FrameParserHelpers.TryParseDecimal(valueText, allowDecimalComma: false, out var value))
        {
            return FrameParserHelpers.Unreadable($"Invalid SBI numeric value '{numericField}'.");
        }

        // Per Sartorius SBI specification, stability is indicated by unit presence in positions 12-14.
        var stable = unit is not null;
        var status = stable ? InstrumentParseStatus.Ok : InstrumentParseStatus.Unstable;

        return new FrameParseResult(status, valueText, value, unit, stable);
    }

    private static bool TryNormalizeSbiNumericField(string numericField, out string valueText)
    {
        valueText = string.Empty;
        if (numericField.Contains(','))
            return false;

        var trimmed = numericField.Trim();
        if (trimmed.Length == 0)
            return false;

        if (trimmed[0] is '+' or '-')
        {
            var digits = trimmed[1..].TrimStart(' ');
            if (digits.Length == 0 || digits[0] is '+' or '-')
                return false;

            valueText = trimmed[0] + digits;
            return true;
        }

        valueText = trimmed;
        return true;
    }

    private static bool TryParseSpecialStatus(string text, out FrameParseResult result)
    {
        if (text is "H" or "High")
        {
            result = new FrameParseResult(InstrumentParseStatus.Overload, null, null, null, false);
            return true;
        }

        if (text is "L" or "Low")
        {
            result = new FrameParseResult(InstrumentParseStatus.Underload, null, null, null, false);
            return true;
        }

        if (text == "Err" || text.StartsWith("Err ", StringComparison.Ordinal) || text.StartsWith("Err\t", StringComparison.Ordinal))
        {
            result = new FrameParseResult(InstrumentParseStatus.DeviceError, null, null, null, false, ErrorDetail: text);
            return true;
        }

        result = null!;
        return false;
    }
}
