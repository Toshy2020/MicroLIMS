using System.Text.Json;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

/// <summary>
/// Parser for Mettler Toledo Standard Interface Command Set (MT-SICS) ASCII frames.
/// </summary>
public sealed class MtSicsFrameParser : IFrameParser
{
    public string ParserKey => "mt-sics";

    public FrameParseResult Parse(ReadOnlySpan<byte> frame, JsonElement config)
    {
        var line = FrameParserHelpers.DecodeLine(frame);
        if (line is null)
            return FrameParserHelpers.Unreadable("Empty or multi-line MT-SICS frame.");

        var tokens = line.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0)
            return FrameParserHelpers.Unreadable("Empty MT-SICS frame.");

        if (tokens.Length == 1)
        {
            return tokens[0] switch
            {
                "ES" => new FrameParseResult(InstrumentParseStatus.DeviceError, null, null, null, false, ErrorDetail: "MT-SICS syntax error (ES)."),
                "ET" => new FrameParseResult(InstrumentParseStatus.DeviceError, null, null, null, false, ErrorDetail: "MT-SICS transmission error (ET)."),
                "EL" => new FrameParseResult(InstrumentParseStatus.DeviceError, null, null, null, false, ErrorDetail: "MT-SICS logical error (EL)."),
                _ => FrameParserHelpers.Unreadable("Unrecognized MT-SICS frame.")
            };
        }

        if (tokens[0] is not ("S" or "SI"))
            return FrameParserHelpers.Unreadable("Unrecognized MT-SICS command prefix.");

        if (tokens.Length == 2)
        {
            return tokens[1] switch
            {
                "I" => new FrameParseResult(InstrumentParseStatus.Unstable, null, null, null, false),
                "+" => new FrameParseResult(InstrumentParseStatus.Overload, null, null, null, false),
                "-" => new FrameParseResult(InstrumentParseStatus.Underload, null, null, null, false),
                _ => FrameParserHelpers.Unreadable("Malformed MT-SICS status frame.")
            };
        }

        if (tokens[1] is not ("S" or "D"))
            return FrameParserHelpers.Unreadable("Unrecognized MT-SICS stability flag.");

        var stable = tokens[1] == "S";
        var status = stable ? InstrumentParseStatus.Ok : InstrumentParseStatus.Unstable;

        string valueText;
        string unit;
        if (tokens.Length == 4)
        {
            valueText = tokens[2];
            unit = tokens[3];
        }
        else if (tokens.Length == 5 && tokens[2] is ("+" or "-") && tokens[3][0] is not ('+' or '-'))
        {
            valueText = tokens[2] + tokens[3];
            unit = tokens[4];
        }
        else
        {
            return FrameParserHelpers.Unreadable("Malformed MT-SICS measurement frame.");
        }

        if (!FrameParserHelpers.TryParseDecimal(valueText, allowDecimalComma: false, out var value))
            return FrameParserHelpers.Unreadable($"Invalid MT-SICS numeric value '{valueText}'.");

        return new FrameParseResult(status, valueText, value, unit, stable);
    }
}
