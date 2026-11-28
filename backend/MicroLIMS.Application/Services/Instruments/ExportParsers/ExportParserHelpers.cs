using System.Text;
using System.Text.Json;
using MicroLIMS.Application.Services.Instruments.FrameParsers;

namespace MicroLIMS.Application.Services.Instruments.ExportParsers;

internal static class ExportParserHelpers
{
    public static ExportParseResult Fail(params string[] errors) =>
        new(false, Array.Empty<ExportParseRow>(), errors);

    public static string DecodeUtf8(byte[] file)
    {
        var text = Encoding.UTF8.GetString(file);
        return text.Length > 0 && text[0] == '\uFEFF' ? text[1..] : text;
    }

    public static bool TryReadDecimalComma(JsonElement config, out bool decimalComma, out string? error)
    {
        decimalComma = false;
        error = null;
        if (!config.TryGetProperty("decimalComma", out var prop) || prop.ValueKind == JsonValueKind.Null)
            return true;

        if (prop.ValueKind == JsonValueKind.True)
        {
            decimalComma = true;
            return true;
        }

        if (prop.ValueKind == JsonValueKind.False)
            return true;

        error = "Configuration property 'decimalComma' must be a boolean.";
        return false;
    }

    public static string? ReadRequiredMappingString(JsonElement mappingObj, string key, List<string> errors)
    {
        if (!mappingObj.TryGetProperty(key, out var prop) || prop.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(prop.GetString()))
        {
            errors.Add($"Missing required mapping for '{key}'.");
            return null;
        }

        return prop.GetString()!.Trim();
    }

    public static string? ReadOptionalMappingString(JsonElement mappingObj, string key)
    {
        if (!mappingObj.TryGetProperty(key, out var prop) || prop.ValueKind != JsonValueKind.String)
            return null;

        var trimmed = prop.GetString()?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }

    public static bool TryParseResult(
        int rowIndex,
        string? rawResult,
        bool decimalComma,
        out string? resultText,
        out decimal? result,
        out string? error)
    {
        if (string.IsNullOrWhiteSpace(rawResult))
        {
            resultText = null;
            result = null;
            error = null;
            return true;
        }

        resultText = rawResult.Trim();
        if (!FrameParserHelpers.TryParseDecimal(resultText, decimalComma, out var parsed))
        {
            result = null;
            error = $"Row {rowIndex}: invalid numeric result '{resultText}'.";
            return false;
        }

        result = parsed;
        error = null;
        return true;
    }
}
