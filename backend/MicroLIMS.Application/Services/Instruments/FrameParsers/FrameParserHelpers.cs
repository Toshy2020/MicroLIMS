using System.Globalization;
using System.Text;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

internal static class FrameParserHelpers
{
    private const NumberStyles DecimalStyles = NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint;

    public static string? DecodeLine(ReadOnlySpan<byte> frame)
    {
        if (frame.IsEmpty)
            return null;

        var text = Encoding.UTF8.GetString(frame).TrimEnd('\r', '\n');
        if (string.IsNullOrWhiteSpace(text) || text.AsSpan().IndexOfAny('\r', '\n', '\0') >= 0)
            return null;

        return text;
    }

    public static bool TryParseDecimal(string valueText, bool allowDecimalComma, out decimal value)
    {
        value = default;
        if (string.IsNullOrWhiteSpace(valueText))
            return false;

        if (!valueText.Equals(valueText.Trim(), StringComparison.Ordinal))
            return false;

        if (valueText.AsSpan().IndexOfAny(' ', '\t') >= 0)
            return false;

        var hasDigit = false;
        foreach (var ch in valueText)
        {
            if (char.IsAsciiDigit(ch))
            {
                hasDigit = true;
                break;
            }
        }
        if (!hasDigit)
            return false;

        var normalized = valueText;
        if (valueText.Contains(','))
        {
            if (!allowDecimalComma)
                return false;

            // Reject ambiguous thousands separators (mixed '.' and ',') or multiple commas.
            if (valueText.Contains('.') || valueText.Count(c => c == ',') > 1)
                return false;

            normalized = valueText.Replace(',', '.');
        }

        return decimal.TryParse(normalized, DecimalStyles, CultureInfo.InvariantCulture, out value);
    }

    public static FrameParseResult Unreadable(string errorDetail) =>
        new(InstrumentParseStatus.Unreadable, null, null, null, false, ErrorDetail: errorDetail);
}
