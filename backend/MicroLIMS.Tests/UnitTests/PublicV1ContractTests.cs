using System.Text.Json.Nodes;
using MicroLIMS.API.Controllers.PublicApi;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Builder;
using Swashbuckle.AspNetCore.Swagger;
using Xunit;
using Xunit.Abstractions;

namespace MicroLIMS.Tests.UnitTests;

public sealed class PublicV1ContractTests(ITestOutputHelper output)
{
    [Fact]
    public async Task OpenApi_v1_contract_is_unchanged()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Services.AddControllers().AddApplicationPart(typeof(PublicV1Controller).Assembly)
            .AddJsonOptions(options => ApiJsonOptions.Configure(options.JsonSerializerOptions));
        builder.Services.AddSwaggerGen(PublicV1OpenApi.Configure);
        await using var app = builder.Build();
        app.MapControllers();
        var swagger = app.Services.GetRequiredService<ISwaggerProvider>();
        var generated = PublicV1OpenApi.Serialize(swagger.GetSwagger(PublicV1OpenApi.DocumentName));

        var baseline = Path.Combine(AppContext.BaseDirectory, "Contracts", "public-api-v1.json");
        var expected = JsonNode.Parse(File.ReadAllText(baseline));
        var actual = JsonNode.Parse(generated);
        Assert.NotNull(actual?["paths"]?["/api/public/v1/samples"]?["get"]?["responses"]?["200"]);
        foreach (var endpoint in new[] { "oos-investigations", "quality-records", "documents", "documents/{code}/file", "kpis" })
            Assert.NotNull(actual?["paths"]?[$"/api/public/v1/{endpoint}"]?["get"]?["responses"]?["200"]);
        AssertContains(expected, actual, "$");

        if (!JsonNode.DeepEquals(expected, actual))
        {
            var generatedPath = Path.Combine(AppContext.BaseDirectory, "public-api-v1.generated.json");
            File.WriteAllText(generatedPath, generated + Environment.NewLine);
            output.WriteLine($"Public v1 has compatible additions. Review {generatedPath} and update backend/MicroLIMS.API/Contracts/public-api-v1.json.");
        }
    }

    private static void AssertContains(JsonNode? expected, JsonNode? actual, string path)
    {
        switch (expected)
        {
            case JsonObject properties:
                var actualProperties = Assert.IsType<JsonObject>(actual);
                foreach (var (name, value) in properties)
                {
                    Assert.True(actualProperties.TryGetPropertyValue(name, out var candidate),
                        $"Removed or renamed public v1 member at {path}.{name}.");
                    AssertContains(value, candidate, $"{path}.{name}");
                }
                break;
            case JsonArray elements:
                var actualElements = Assert.IsType<JsonArray>(actual);
                foreach (var element in elements)
                {
                    var candidate = element is JsonObject parameter && parameter["name"] is { } name
                        ? actualElements.OfType<JsonObject>().FirstOrDefault(p =>
                            JsonNode.DeepEquals(name, p["name"]) && JsonNode.DeepEquals(parameter["in"], p["in"]))
                        : actualElements.FirstOrDefault(n => JsonNode.DeepEquals(element, n));
                    Assert.True(candidate is not null || element is null && actualElements.Contains(null),
                        $"Removed or renamed public v1 array member at {path}: {element}.");
                    AssertContains(element, candidate, $"{path}[]");
                }
                break;
            default:
                Assert.True(JsonNode.DeepEquals(expected, actual),
                    $"Changed public v1 contract value at {path}. Expected {expected}, got {actual}.");
                break;
        }
    }
}
