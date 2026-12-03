using System.Text.Json;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Instruments.FrameParsers;

/// <summary>
/// Bridges <see cref="InstrumentFormatService.TestAsync"/> to the registered <see cref="IFrameParser"/> implementations.
/// </summary>
public sealed class FrameParserSampleTester : IInstrumentFormatSampleTester
{
    private readonly IFrameParserRegistry _registry;

    public FrameParserSampleTester(IFrameParserRegistry registry) => _registry = registry;

    public FormatSampleTestResult? TryEvaluate(int index, string parserKey, JsonElement config, ReadOnlySpan<byte> sample)
    {
        var parser = _registry.Get(parserKey);
        if (parser is null)
            return null;

        var result = parser.Parse(sample, config);
        return new FormatSampleTestResult(
            index,
            result.Status == InstrumentParseStatus.Ok,
            result.Status.ToString(),
            result.ValueText,
            result.Value,
            result.Unit,
            result.Stable,
            result.ErrorDetail);
    }
}
