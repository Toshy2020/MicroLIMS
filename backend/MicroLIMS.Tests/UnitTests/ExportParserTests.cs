using System.Text;
using System.Text.Json;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Instruments.ExportParsers;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ExportParserTests
{
    private readonly CsvMappedExportParser _csv = new();
    private readonly XmlMappedExportParser _xml = new();

    private static JsonElement Config(string json) => JsonDocument.Parse(json).RootElement;

    private static byte[] Bytes(string text) => Encoding.UTF8.GetBytes(text);

    [Fact]
    public void Registry_ResolvesParsersCaseInsensitively()
    {
        var registry = new ExportFileParserRegistry([_csv, _xml]);

        Assert.Same(_csv, registry.Get("csv-map"));
        Assert.Same(_csv, registry.Get("CSV-MAP"));
        Assert.Same(_xml, registry.Get("xml-map"));
        Assert.Same(_xml, registry.Get("XML-MAP"));
        Assert.Null(registry.Get("unknown"));
        Assert.Null(registry.Get(""));
    }

    [Fact]
    public void Csv_ParsesQuotedFieldsHeaderOffsetAndTrimsHeaders()
    {
        var csv = """"
                  Instrument Export v2.1
                  Generated 2026-11-28
                   Sample Name , Batch , Test Order , Analyte , Area , Unit
                  "FP2611001, Vial 1","B-100","","Paracetamol",12345.670,"mAU*s"
                  "FP2611002 ""Reinj""","B-200","TO-42","Caffeine",890.5,
                  """";

        var cfg = Config("""
                         {
                           "delimiter": ",",
                           "headerRow": 3,
                           "columns": {
                             "sampleName": "Sample Name",
                             "batch": "Batch",
                             "testOrder": "Test Order",
                             "analyte": "Analyte",
                             "result": "Area",
                             "unit": "Unit"
                           }
                         }
                         """);

        var res = _csv.Parse(Bytes(csv), cfg);

        Assert.True(res.Succeeded);
        Assert.Empty(res.Errors);
        Assert.Equal(2, res.Rows.Count);

        Assert.Equal(1, res.Rows[0].RowIndex);
        Assert.Equal("FP2611001, Vial 1", res.Rows[0].SampleName);
        Assert.Equal("B-100", res.Rows[0].Batch);
        Assert.Null(res.Rows[0].TestOrderNumber);
        Assert.Equal("Paracetamol", res.Rows[0].Analyte);
        Assert.Equal("12345.670", res.Rows[0].ResultText);
        Assert.Equal(12345.670m, res.Rows[0].Result);
        Assert.Equal("mAU*s", res.Rows[0].Unit);

        Assert.Equal(2, res.Rows[1].RowIndex);
        Assert.Equal("FP2611002 \"Reinj\"", res.Rows[1].SampleName);
        Assert.Equal("TO-42", res.Rows[1].TestOrderNumber);
        Assert.Equal(890.5m, res.Rows[1].Result);
        Assert.Null(res.Rows[1].Unit);
    }

    [Theory]
    [InlineData("12,34", false, false, null)]
    [InlineData("12,34", true, true, "12.34")]
    [InlineData("1.234,56", true, false, null)]
    [InlineData("1,234,56", true, false, null)]
    public void Csv_EnforcesDecimalCommaRules(
        string rawResult,
        bool decimalComma,
        bool expectedSucceeded,
        string? expectedDecimal)
    {
        var csv = $"Sample;Analyte;Result\nFP001;Zn;{rawResult}\n";
        var cfg = Config($$"""
                           {
                             "delimiter": ";",
                             "headerRow": 1,
                             "decimalComma": {{(decimalComma ? "true" : "false")}},
                             "columns": {
                               "sampleName": "Sample",
                               "analyte": "Analyte",
                               "result": "Result"
                             }
                           }
                           """);

        var res = _csv.Parse(Bytes(csv), cfg);

        Assert.Equal(expectedSucceeded, res.Succeeded);
        Assert.Single(res.Rows);
        Assert.Equal(rawResult, res.Rows[0].ResultText);
        if (expectedDecimal is null)
        {
            Assert.Null(res.Rows[0].Result);
            Assert.NotEmpty(res.Errors);
        }
        else
        {
            Assert.Equal(decimal.Parse(expectedDecimal, System.Globalization.CultureInfo.InvariantCulture), res.Rows[0].Result);
        }
    }

    [Fact]
    public void Csv_MissingRequiredColumnOrHeaderRow_FailsCleanly()
    {
        var csv = "Sample,Analyte\nFP001,Zn\n";
        var cfg = Config("""
                         {
                           "delimiter": ",",
                           "headerRow": 1,
                           "columns": { "sampleName": "Sample", "analyte": "Analyte", "result": "Area" }
                         }
                         """);

        var res = _csv.Parse(Bytes(csv), cfg);
        Assert.False(res.Succeeded);
        Assert.Contains(res.Errors, e => e.Contains("Area"));

        var badHeaderCfg = Config("""
                                  {
                                    "delimiter": ",",
                                    "headerRow": 10,
                                    "columns": { "sampleName": "Sample", "analyte": "Analyte", "result": "Analyte" }
                                  }
                                  """);
        var badHeaderRes = _csv.Parse(Bytes(csv), badHeaderCfg);
        Assert.False(badHeaderRes.Succeeded);
        Assert.Contains(badHeaderRes.Errors, e => e.Contains("Header row 10"));
    }

    [Fact]
    public void Xml_ParsesXPathRowsAndRespectsDecimalComma()
    {
        var xml = """
                  <?xml version="1.0" encoding="utf-8"?>
                  <Export>
                    <Injection batch="B-1">
                      <SampleName>FP2611009_A</SampleName>
                      <TestOrder>ICP-ZN</TestOrder>
                      <Element>Zn</Element>
                      <Concentration unit="mg/L">9,875</Concentration>
                    </Injection>
                  </Export>
                  """;

        var cfgComma = Config("""
                              {
                                "rowXPath": "//Injection",
                                "decimalComma": true,
                                "fields": {
                                  "sampleName": "SampleName",
                                  "batch": "@batch",
                                  "testOrder": "TestOrder",
                                  "analyte": "Element",
                                  "result": "Concentration",
                                  "unit": "Concentration/@unit"
                                }
                              }
                              """);

        var ok = _xml.Parse(Bytes(xml), cfgComma);
        Assert.True(ok.Succeeded);
        var row = Assert.Single(ok.Rows);
        Assert.Equal("FP2611009_A", row.SampleName);
        Assert.Equal("B-1", row.Batch);
        Assert.Equal("ICP-ZN", row.TestOrderNumber);
        Assert.Equal("Zn", row.Analyte);
        Assert.Equal("9,875", row.ResultText);
        Assert.Equal(9.875m, row.Result);
        Assert.Equal("mg/L", row.Unit);

        var cfgDot = Config("""
                            {
                              "rowXPath": "//Injection",
                              "decimalComma": false,
                              "fields": {
                                "sampleName": "SampleName",
                                "analyte": "Element",
                                "result": "Concentration"
                              }
                            }
                            """);

        var refused = _xml.Parse(Bytes(xml), cfgDot);
        Assert.False(refused.Succeeded);
        Assert.NotEmpty(refused.Errors);
    }

    [Fact]
    public void Xml_ProhibitsDtdAndXxePayloads()
    {
        var xxe = """
                  <?xml version="1.0"?>
                  <!DOCTYPE foo [
                    <!ENTITY xxe SYSTEM "file:///etc/passwd">
                  ]>
                  <Export>
                    <Row>
                      <SampleName>&xxe;</SampleName>
                      <Analyte>Zn</Analyte>
                      <Result>1.0</Result>
                    </Row>
                  </Export>
                  """;

        var cfg = Config("""
                         {
                           "rowXPath": "//Row",
                           "fields": {
                             "sampleName": "SampleName",
                             "analyte": "Analyte",
                             "result": "Result"
                           }
                         }
                         """);

        var res = _xml.Parse(Bytes(xxe), cfg);

        Assert.False(res.Succeeded);
        Assert.Empty(res.Rows);
        Assert.Contains(res.Errors, e => e.Contains("DTD", StringComparison.OrdinalIgnoreCase) || e.Contains("XML", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void InjectionMatcher_MatchesByReferenceBatchAndNarrowsByTestOrder()
    {
        var candidates = new List<ExportMatchCandidateInput>
        {
            new(10, 100, "FP2611001", "BATCH-A", "10", "HPLC-ASSAY"),
            new(11, 101, "FP2611002", "BATCH-B", "11", "HPLC-ASSAY"),
            new(12, 102, "FP2611003", "BATCH-B", "12", "HPLC-IMP")
        };

        var rows = new List<ExportParseRow>
        {
            new(1, "Inj_FP2611001_Rep1", null, null, "Analyte", "100", 100m, null),
            new(2, "SampleX", "batch-b", null, "Analyte", "200", 200m, null),
            new(3, "SampleX", "BATCH-B", "HPLC-IMP", "Analyte", "300", 300m, null)
        };

        var matched = InjectionMatcher.Match(rows, candidates);

        Assert.Single(matched[0].Candidates);
        Assert.Equal(10, matched[0].Candidates[0].TestOrderId);

        // Ambiguous batch returns BOTH candidates.
        Assert.Equal(2, matched[1].Candidates.Count);
        Assert.Equal([11, 12], matched[1].Candidates.Select(c => c.TestOrderId).ToArray());

        // TestOrderNumber narrows the batch match to the matching test order.
        Assert.Single(matched[2].Candidates);
        Assert.Equal(12, matched[2].Candidates[0].TestOrderId);
    }
}
