using MicroLIMS.API.Authorization;
using Microsoft.OpenApi;
using Swashbuckle.AspNetCore.SwaggerGen;

namespace MicroLIMS.API.Extensions;

public static class PublicV1OpenApi
{
    public const string DocumentName = "public-v1";
    private const string Prefix = "api/public/v1/";

    public static void Configure(SwaggerGenOptions options)
    {
        // Keep the existing development Swagger document alongside the public contract.
        options.SwaggerDoc("v1", new OpenApiInfo { Title = "MicroLIMS API", Version = "v1" });
        options.SwaggerDoc(DocumentName, new OpenApiInfo { Title = "MicroLIMS Public API", Version = "v1" });
        options.DocInclusionPredicate((name, api) =>
            name == DocumentName ? api.RelativePath?.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase) == true
                : api.GroupName == null || api.GroupName == name);
        options.DocumentFilter<PublicV1DocumentFilter>();
    }

    public static string Serialize(OpenApiDocument document)
    {
        using var output = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
        var writer = new OpenApiJsonWriter(output);
        document.SerializeAsV3(writer);
        return output.ToString();
    }

    public sealed class PublicV1DocumentFilter : IDocumentFilter
    {
        public void Apply(OpenApiDocument document, DocumentFilterContext context)
        {
            if (context.DocumentName != DocumentName) return;

            foreach (var path in document.Paths.Keys.Where(p => !p.StartsWith("/" + Prefix, StringComparison.OrdinalIgnoreCase)).ToList())
                document.Paths.Remove(path);

            document.Components ??= new OpenApiComponents();
            document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
            document.Components.SecuritySchemes["ClientKey"] = new OpenApiSecurityScheme
            {
                Type = SecuritySchemeType.ApiKey, In = ParameterLocation.Header, Name = ClientKeyDefaults.HeaderName
            };
            document.Security = [new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference("ClientKey", document)] = [] }];

            foreach (var item in document.Paths.Values)
            foreach (var operation in item.Operations?.Values ?? Enumerable.Empty<OpenApiOperation>())
            {
                if (operation.Parameters?.OfType<OpenApiParameter>().FirstOrDefault(p => p.Name == "changedSince") is { } since)
                    since.Description = "Inclusive lower bound on change time. Supply an ISO 8601 timestamp with Z or an explicit offset.";

                if (operation.Parameters?.OfType<OpenApiParameter>().FirstOrDefault(p => p.Name == "pageSize") is { } size)
                    size.Description = "Defaults to 25 and is capped at 100.";
            }

            if (document.Paths.TryGetValue("/api/public/v1/documents/{code}/file", out var documentFile)
                && documentFile.Operations?.TryGetValue(HttpMethod.Get, out var documentDownload) == true
                && documentDownload.Responses?.TryGetValue("200", out var documentResponse) == true
                && documentResponse is OpenApiResponse controlledPdf)
            {
                controlledPdf.Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/pdf"] = new() { Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" } }
                };
            }

            if (document.Paths.TryGetValue("/api/public/v1/kpis", out var kpis)
                && kpis.Operations?.TryGetValue(HttpMethod.Get, out var kpiOperation) == true)
            {
                foreach (var parameter in kpiOperation.Parameters?.OfType<OpenApiParameter>() ?? [])
                {
                    parameter.Required = true;
                    parameter.Description = parameter.Name == "month"
                        ? "UTC calendar month in YYYY-MM format."
                        : "Laboratory section identifier.";
                }
            }

            if (document.Paths.TryGetValue("/api/public/v1/samples/{number}/certificate", out var certificate)
                && certificate.Operations?.TryGetValue(HttpMethod.Get, out var download) == true
                && download.Responses?.TryGetValue("200", out var response) == true && response is OpenApiResponse pdf)
            {
                pdf.Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/pdf"] = new() { Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" } }
                };
                pdf.Headers = new Dictionary<string, IOpenApiHeader>
                {
                    ["X-Content-SHA256"] = new OpenApiHeader
                    {
                        Description = "SHA-256 of the archived PDF bytes, encoded as hexadecimal.",
                        Schema = new OpenApiSchema { Type = JsonSchemaType.String }
                    }
                };
            }
        }
    }
}
