using System.Collections;
using System.Globalization;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using System.Xml.XPath;

namespace MicroLIMS.Application.Services.Instruments.ExportParsers;

/// <summary>
/// Parses XML export files using configured XPath expressions with DTD/XXE prohibited.
/// </summary>
public sealed class XmlMappedExportParser : IExportFileParser
{
    public string ParserKey => "xml-map";

    public ExportParseResult Parse(byte[] file, JsonElement config)
    {
        if (file is null || file.Length == 0)
            return ExportParserHelpers.Fail("Export file is empty.");

        if (config.ValueKind != JsonValueKind.Object)
            return ExportParserHelpers.Fail("XML export configuration must be a JSON object.");

        if (!config.TryGetProperty("rowXPath", out var rowXPathProp) ||
            rowXPathProp.ValueKind != JsonValueKind.String ||
            string.IsNullOrWhiteSpace(rowXPathProp.GetString()))
        {
            return ExportParserHelpers.Fail("XML export configuration requires a non-empty 'rowXPath' property.");
        }
        var rowXPath = rowXPathProp.GetString()!.Trim();

        if (!ExportParserHelpers.TryReadDecimalComma(config, out var decimalComma, out var dcError))
            return ExportParserHelpers.Fail(dcError!);

        if (!config.TryGetProperty("fields", out var fieldsObj) || fieldsObj.ValueKind != JsonValueKind.Object)
            return ExportParserHelpers.Fail("XML export configuration requires a 'fields' object.");

        var configErrors = new List<string>();
        var sampleNamePath = ExportParserHelpers.ReadRequiredMappingString(fieldsObj, "sampleName", configErrors);
        var analytePath = ExportParserHelpers.ReadRequiredMappingString(fieldsObj, "analyte", configErrors);
        var resultPath = ExportParserHelpers.ReadRequiredMappingString(fieldsObj, "result", configErrors);
        if (configErrors.Count > 0)
            return new ExportParseResult(false, Array.Empty<ExportParseRow>(), configErrors);

        var batchPath = ExportParserHelpers.ReadOptionalMappingString(fieldsObj, "batch");
        var testOrderPath = ExportParserHelpers.ReadOptionalMappingString(fieldsObj, "testOrder");
        var unitPath = ExportParserHelpers.ReadOptionalMappingString(fieldsObj, "unit");

        XDocument doc;
        try
        {
            using var ms = new MemoryStream(file, writable: false);
            var settings = new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null
            };
            using var reader = XmlReader.Create(ms, settings);
            doc = XDocument.Load(reader, LoadOptions.None);
        }
        catch (XmlException ex)
        {
            return ExportParserHelpers.Fail($"Invalid or prohibited XML: {ex.Message}");
        }

        List<XElement> rowElements;
        try
        {
            rowElements = doc.XPathSelectElements(rowXPath).ToList();
        }
        catch (XPathException ex)
        {
            return ExportParserHelpers.Fail($"Invalid rowXPath '{rowXPath}': {ex.Message}");
        }

        if (rowElements.Count == 0)
            return ExportParserHelpers.Fail($"No XML elements matched rowXPath '{rowXPath}'.");

        var rows = new List<ExportParseRow>(rowElements.Count);
        var rowErrors = new List<string>();

        for (var i = 0; i < rowElements.Count; i++)
        {
            var rowIndex = i + 1;
            var el = rowElements[i];

            if (!TryEvaluateField(el, sampleNamePath!, out var sampleName, out var sampleErr))
                return ExportParserHelpers.Fail(sampleErr!);
            if (!TryEvaluateField(el, analytePath!, out var analyte, out var analyteErr))
                return ExportParserHelpers.Fail(analyteErr!);
            if (!TryEvaluateField(el, resultPath!, out var rawResult, out var resultErr))
                return ExportParserHelpers.Fail(resultErr!);

            string? batch = null;
            if (batchPath is not null && !TryEvaluateField(el, batchPath, out batch, out var batchErr))
                return ExportParserHelpers.Fail(batchErr!);

            string? testOrder = null;
            if (testOrderPath is not null && !TryEvaluateField(el, testOrderPath, out testOrder, out var orderErr))
                return ExportParserHelpers.Fail(orderErr!);

            string? unit = null;
            if (unitPath is not null && !TryEvaluateField(el, unitPath, out unit, out var unitErr))
                return ExportParserHelpers.Fail(unitErr!);

            if (sampleName is null)
                rowErrors.Add($"Row {rowIndex}: missing required field '{sampleNamePath}'.");
            if (analyte is null)
                rowErrors.Add($"Row {rowIndex}: missing required field '{analytePath}'.");
            if (rawResult is null)
                rowErrors.Add($"Row {rowIndex}: missing required field '{resultPath}'.");

            if (!ExportParserHelpers.TryParseResult(rowIndex, rawResult, decimalComma, out var resultText, out var result, out var numError))
                rowErrors.Add(numError!);

            rows.Add(new ExportParseRow(rowIndex, sampleName, batch, testOrder, analyte, resultText, result, unit));
        }

        return new ExportParseResult(rowErrors.Count == 0, rows, rowErrors);
    }

    private static bool TryEvaluateField(XElement context, string xpath, out string? value, out string? error)
    {
        value = null;
        error = null;
        object? evaluated;
        try
        {
            evaluated = context.XPathEvaluate(xpath);
        }
        catch (XPathException ex)
        {
            error = $"Invalid field XPath '{xpath}': {ex.Message}";
            return false;
        }

        string? raw = evaluated switch
        {
            string s => s,
            double d => d.ToString(CultureInfo.InvariantCulture),
            bool b => b ? "true" : "false",
            IEnumerable seq => ExtractFirstText(seq),
            _ => evaluated?.ToString()
        };

        var trimmed = raw?.Trim();
        value = string.IsNullOrEmpty(trimmed) ? null : trimmed;
        return true;
    }

    private static string? ExtractFirstText(IEnumerable sequence)
    {
        foreach (var item in sequence)
        {
            var text = item switch
            {
                XElement el => el.Value,
                XAttribute attr => attr.Value,
                XText txt => txt.Value,
                XObject obj => obj.ToString(),
                _ => item?.ToString()
            };
            if (!string.IsNullOrWhiteSpace(text))
                return text;
        }

        return null;
    }
}
