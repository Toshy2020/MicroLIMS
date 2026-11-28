using System.Text.Json;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

public sealed record FrameParseResult(
    InstrumentParseStatus Status,
    string? ValueText,
    decimal? Value,
    string? Unit,
    bool Stable,
    string? InstrumentTimeText = null,
    string? ErrorDetail = null);

public interface IFrameParser
{
    string ParserKey { get; }
    FrameParseResult Parse(ReadOnlySpan<byte> frame, JsonElement config);
}

public interface IFrameParserRegistry
{
    IFrameParser? Get(string parserKey);
}

public sealed class FrameParserRegistry : IFrameParserRegistry
{
    private readonly Dictionary<string, IFrameParser> _parsers;

    public FrameParserRegistry(IEnumerable<IFrameParser> parsers)
    {
        ArgumentNullException.ThrowIfNull(parsers);
        _parsers = new Dictionary<string, IFrameParser>(StringComparer.OrdinalIgnoreCase);
        foreach (var parser in parsers)
        {
            _parsers[parser.ParserKey] = parser;
        }
    }

    public IFrameParser? Get(string parserKey)
    {
        if (string.IsNullOrWhiteSpace(parserKey))
            return null;

        return _parsers.GetValueOrDefault(parserKey);
    }
}
