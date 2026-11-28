using System.Text;
using System.Text.Json;

namespace MicroLIMS.Application.Services.Instruments.ExportParsers;

/// <summary>
/// Parses delimited RFC-4180 CSV export files using a configured header row and column mapping.
/// </summary>
public sealed class CsvMappedExportParser : IExportFileParser
{
    public string ParserKey => "csv-map";

    public ExportParseResult Parse(byte[] file, JsonElement config)
    {
        if (file is null || file.Length == 0)
            return ExportParserHelpers.Fail("Export file is empty.");

        if (config.ValueKind != JsonValueKind.Object)
            return ExportParserHelpers.Fail("CSV export configuration must be a JSON object.");

        var delimiter = ",";
        if (config.TryGetProperty("delimiter", out var delProp) && delProp.ValueKind != JsonValueKind.Null)
        {
            if (delProp.ValueKind != JsonValueKind.String || string.IsNullOrEmpty(delProp.GetString()))
                return ExportParserHelpers.Fail("Configuration property 'delimiter' must be a non-empty string.");
            delimiter = delProp.GetString()!;
        }

        var headerRow = 1;
        if (config.TryGetProperty("headerRow", out var hrProp) && hrProp.ValueKind != JsonValueKind.Null)
        {
            if (hrProp.ValueKind != JsonValueKind.Number || !hrProp.TryGetInt32(out headerRow) || headerRow < 1)
                return ExportParserHelpers.Fail("Configuration property 'headerRow' must be an integer greater than or equal to 1.");
        }

        if (!ExportParserHelpers.TryReadDecimalComma(config, out var decimalComma, out var dcError))
            return ExportParserHelpers.Fail(dcError!);

        if (!config.TryGetProperty("columns", out var columnsObj) || columnsObj.ValueKind != JsonValueKind.Object)
            return ExportParserHelpers.Fail("CSV export configuration requires a 'columns' object.");

        var configErrors = new List<string>();
        var sampleNameCol = ExportParserHelpers.ReadRequiredMappingString(columnsObj, "sampleName", configErrors);
        var analyteCol = ExportParserHelpers.ReadRequiredMappingString(columnsObj, "analyte", configErrors);
        var resultCol = ExportParserHelpers.ReadRequiredMappingString(columnsObj, "result", configErrors);
        if (configErrors.Count > 0)
            return new ExportParseResult(false, Array.Empty<ExportParseRow>(), configErrors);

        var batchCol = ExportParserHelpers.ReadOptionalMappingString(columnsObj, "batch");
        var testOrderCol = ExportParserHelpers.ReadOptionalMappingString(columnsObj, "testOrder");
        var unitCol = ExportParserHelpers.ReadOptionalMappingString(columnsObj, "unit");

        var text = ExportParserHelpers.DecodeUtf8(file);
        if (!TryParseCsvRecords(text, delimiter, out var records, out var csvError))
            return ExportParserHelpers.Fail(csvError!);

        if (headerRow > records.Count)
            return ExportParserHelpers.Fail($"Header row {headerRow} was not found (file contains {records.Count} row(s)).");

        var headerFields = records[headerRow - 1];
        var headerLookup = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var duplicateHeaders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var c = 0; c < headerFields.Count; c++)
        {
            var headerName = headerFields[c].Trim();
            if (headerName.Length == 0)
                continue;
            if (!headerLookup.TryAdd(headerName, c))
                duplicateHeaders.Add(headerName);
        }

        var missingErrors = new List<string>();
        int ResolveColumn(string colName, bool required)
        {
            if (duplicateHeaders.Contains(colName))
            {
                missingErrors.Add($"Header column '{colName}' appears more than once.");
                return -1;
            }
            if (!headerLookup.TryGetValue(colName, out var idx))
            {
                missingErrors.Add(required
                    ? $"Missing required column '{colName}' in CSV header."
                    : $"Configured column '{colName}' was not found in CSV header.");
                return -1;
            }
            return idx;
        }

        var sampleNameIdx = ResolveColumn(sampleNameCol!, required: true);
        var analyteIdx = ResolveColumn(analyteCol!, required: true);
        var resultIdx = ResolveColumn(resultCol!, required: true);
        var batchIdx = batchCol is not null ? ResolveColumn(batchCol, required: false) : -1;
        var testOrderIdx = testOrderCol is not null ? ResolveColumn(testOrderCol, required: false) : -1;
        var unitIdx = unitCol is not null ? ResolveColumn(unitCol, required: false) : -1;

        if (missingErrors.Count > 0)
            return new ExportParseResult(false, Array.Empty<ExportParseRow>(), missingErrors);

        var rows = new List<ExportParseRow>();
        var rowErrors = new List<string>();
        var dataRowIndex = 0;

        for (var r = headerRow; r < records.Count; r++)
        {
            var record = records[r];
            if (record.All(string.IsNullOrWhiteSpace))
                continue;

            dataRowIndex++;

            static string? Cell(IReadOnlyList<string> rec, int idx)
            {
                if (idx < 0 || idx >= rec.Count) return null;
                var val = rec[idx].Trim();
                return val.Length == 0 ? null : val;
            }

            var sampleName = Cell(record, sampleNameIdx);
            var batch = Cell(record, batchIdx);
            var testOrder = Cell(record, testOrderIdx);
            var analyte = Cell(record, analyteIdx);
            var rawResult = Cell(record, resultIdx);
            var unit = Cell(record, unitIdx);

            if (sampleName is null)
                rowErrors.Add($"Row {dataRowIndex}: missing value for required column '{sampleNameCol}'.");
            if (analyte is null)
                rowErrors.Add($"Row {dataRowIndex}: missing value for required column '{analyteCol}'.");

            if (!ExportParserHelpers.TryParseResult(dataRowIndex, rawResult, decimalComma, out var resultText, out var result, out var numError))
                rowErrors.Add(numError!);

            rows.Add(new ExportParseRow(dataRowIndex, sampleName, batch, testOrder, analyte, resultText, result, unit));
        }

        return new ExportParseResult(rowErrors.Count == 0, rows, rowErrors);
    }

    private static bool TryParseCsvRecords(
        string text,
        string delimiter,
        out List<List<string>> records,
        out string? error)
    {
        records = new List<List<string>>();
        error = null;

        var currentRecord = new List<string>();
        var field = new StringBuilder();
        var inQuotes = false;
        var fieldStarted = false;
        var i = 0;

        while (i < text.Length)
        {
            var ch = text[i];

            if (inQuotes)
            {
                if (ch == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"')
                    {
                        field.Append('"');
                        i += 2;
                        continue;
                    }

                    inQuotes = false;
                    i++;
                    continue;
                }

                field.Append(ch);
                i++;
                continue;
            }

            if (!fieldStarted && ch == '"')
            {
                inQuotes = true;
                fieldStarted = true;
                i++;
                continue;
            }

            if (MatchesDelimiter(text, i, delimiter))
            {
                currentRecord.Add(field.ToString());
                field.Clear();
                fieldStarted = false;
                i += delimiter.Length;
                continue;
            }

            if (ch == '\r' || ch == '\n')
            {
                currentRecord.Add(field.ToString());
                field.Clear();
                fieldStarted = false;
                records.Add(currentRecord);
                currentRecord = new List<string>();

                if (ch == '\r' && i + 1 < text.Length && text[i + 1] == '\n')
                    i += 2;
                else
                    i++;
                continue;
            }

            field.Append(ch);
            fieldStarted = true;
            i++;
        }

        if (inQuotes)
        {
            error = "Unterminated quoted field in CSV.";
            return false;
        }

        if (fieldStarted || currentRecord.Count > 0)
        {
            currentRecord.Add(field.ToString());
            records.Add(currentRecord);
        }

        return true;
    }

    private static bool MatchesDelimiter(string text, int index, string delimiter) =>
        delimiter.Length == 1
            ? text[index] == delimiter[0]
            : index + delimiter.Length <= text.Length &&
              string.CompareOrdinal(text, index, delimiter, 0, delimiter.Length) == 0;
}
