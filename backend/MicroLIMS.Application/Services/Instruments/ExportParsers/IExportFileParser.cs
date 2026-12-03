using System.Text.Json;

namespace MicroLIMS.Application.Services.Instruments.ExportParsers;

public sealed record ExportParseRow(
    int RowIndex,
    string? SampleName,
    string? Batch,
    string? TestOrderNumber,
    string? Analyte,
    string? ResultText,
    decimal? Result,
    string? Unit);

public sealed record ExportParseResult(
    bool Succeeded,
    IReadOnlyList<ExportParseRow> Rows,
    IReadOnlyList<string> Errors);

public interface IExportFileParser
{
    string ParserKey { get; }
    ExportParseResult Parse(byte[] file, JsonElement config);
}

public interface IExportFileParserRegistry
{
    IExportFileParser? Get(string parserKey);
}

public sealed class ExportFileParserRegistry : IExportFileParserRegistry
{
    private readonly Dictionary<string, IExportFileParser> _parsers;

    public ExportFileParserRegistry(IEnumerable<IExportFileParser> parsers)
    {
        ArgumentNullException.ThrowIfNull(parsers);
        _parsers = new Dictionary<string, IExportFileParser>(StringComparer.OrdinalIgnoreCase);
        foreach (var parser in parsers)
        {
            _parsers[parser.ParserKey] = parser;
        }
    }

    public IExportFileParser? Get(string parserKey)
    {
        if (string.IsNullOrWhiteSpace(parserKey))
            return null;

        return _parsers.GetValueOrDefault(parserKey.Trim());
    }
}
