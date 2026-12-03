using System.Text.Json;
using System.Text.Json.Nodes;

namespace MicroLIMS.Application.Services.Erp;

internal static class ErpMonitorPayloadView
{
    public static string Filter(string type, string payloadJson)
    {
        if (string.IsNullOrWhiteSpace(payloadJson))
            return "{}";

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(payloadJson);
        }
        catch (JsonException)
        {
            return "{}";
        }

        using (document)
        {
            var root = document.RootElement;
            var fields = type switch
            {
                "MaterialMaster" => new[] { "materialNumber", "name", "sapCategory", "plant" },
                "InspectionLot" => ["inspectionLotNumber", "origin", "materialNumber", "batchNumber", "controlNumber",
                    "plant", "quantity", "unit", "supplier", "supplierBatch", "mfgDate", "expDate"],
                "InspectionLotCancelled" => ["inspectionLotNumber", "reason"],
                "UsageDecision" => ["inspectionLotNumber", "decisionCode", "decidedBy", "decidedAtUtc", "sampleNumber"],
                "Results" => ["inspectionLotNumber"],
                "Certificate" => ["inspectionLotNumber", "fileName", "sha256"],
                _ => []
            };
            // Project known schema fields only. Untrusted inbox JSON can contain arbitrary extra properties.
            var result = SelectScalars(root, fields);
            if (type == "Results" && root.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in root.EnumerateObject())
                {
                    if (prop.Name.Equals("results", StringComparison.OrdinalIgnoreCase) && prop.Value.ValueKind == JsonValueKind.Array)
                    {
                        var safeRows = new JsonArray();
                        foreach (var row in prop.Value.EnumerateArray())
                            safeRows.Add(SelectScalars(row, ["characteristic", "value", "unit", "specLimit", "conformance"]));
                        result["results"] = safeRows;
                        break;
                    }
                }
            }
            return result.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
        }
    }

    private static JsonObject SelectScalars(JsonElement value, string[] fields)
    {
        var selected = new JsonObject();
        if (value.ValueKind != JsonValueKind.Object)
            return selected;

        foreach (var field in value.EnumerateObject())
        {
            if (fields.Contains(field.Name, StringComparer.OrdinalIgnoreCase)
                && field.Value.ValueKind is not (JsonValueKind.Array or JsonValueKind.Object))
                selected[field.Name] = JsonNode.Parse(field.Value.GetRawText());
        }
        return selected;
    }
}
