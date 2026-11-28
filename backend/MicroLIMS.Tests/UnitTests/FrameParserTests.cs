using System.Globalization;
using System.Text;
using System.Text.Json;
using MicroLIMS.Application.Services.Instruments.FrameParsers;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class FrameParserTests
{
    private static readonly JsonElement EmptyConfig = JsonDocument.Parse("{}").RootElement;

    private readonly MtSicsFrameParser _mtSics = new();
    private readonly SbiFrameParser _sbi = new();
    private readonly PatternFrameParser _pattern = new();

    private static byte[] Bytes(string text) => Encoding.UTF8.GetBytes(text);

    private static JsonElement Config(string json) => JsonDocument.Parse(json).RootElement;

    private static decimal Dec(string s) => decimal.Parse(s, CultureInfo.InvariantCulture);

    [Fact]
    public void InstrumentParseStatus_EnumNamesAndNumbers_AreFrozen()
    {
        var actual = Enum.GetValues<InstrumentParseStatus>()
            .Select(v => (Name: v.ToString(), Value: (int)v))
            .OrderBy(v => v.Value)
            .ToArray();

        var expected = new (string Name, int Value)[]
        {
            ("Ok", 1),
            ("Unstable", 2),
            ("Unreadable", 3),
            ("Overload", 4),
            ("Underload", 5),
            ("DeviceError", 6),
        };

        Assert.Equal(expected, actual);
    }

    [Fact]
    public void FrameParserRegistry_ResolvesCaseInsensitively()
    {
        var registry = new FrameParserRegistry([_mtSics, _sbi, _pattern]);

        Assert.Same(_mtSics, registry.Get("mt-sics"));
        Assert.Same(_mtSics, registry.Get("MT-SICS"));
        Assert.Same(_sbi, registry.Get("SBI"));
        Assert.Same(_pattern, registry.Get("Pattern"));
        Assert.Null(registry.Get("unknown"));
        Assert.Null(registry.Get(""));
        Assert.Null(registry.Get("   "));
    }

    [Theory]
    [InlineData("S S      12.3456 g\r\n", "12.3456", "12.3456", "g")]
    [InlineData("S S      12.3400 g\r\n", "12.3400", "12.3400", "g")]
    [InlineData("S S     -0.5432 mg\n", "-0.5432", "-0.5432", "mg")]
    [InlineData("S S     +1.0000 kg\r\n", "+1.0000", "1.0000", "kg")]
    [InlineData("S S     - 12.3456 g\r\n", "-12.3456", "-12.3456", "g")]
    [InlineData("S S     + 0.2500 g", "+0.2500", "0.2500", "g")]
    [InlineData("SI S     12.3456 g\r\n", "12.3456", "12.3456", "g")]
    public void MtSics_StableWeight_ParsesExactValueAndUnit(
        string raw, string expectedText, string expectedDecimal, string expectedUnit)
    {
        var result = _mtSics.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Ok, result.Status);
        Assert.True(result.Stable);
        Assert.Equal(expectedText, result.ValueText);
        Assert.Equal(Dec(expectedDecimal), result.Value);
        Assert.Equal(expectedUnit, result.Unit);
    }

    [Theory]
    [InlineData("S D      12.3450 g\r\n", "12.3450", "12.3450", "g")]
    [InlineData("S D     - 0.1250 mg\r\n", "-0.1250", "-0.1250", "mg")]
    [InlineData("SI D     12.3450 g\r\n", "12.3450", "12.3450", "g")]
    public void MtSics_DynamicWeight_ReturnsUnstableWithValue(
        string raw, string expectedText, string expectedDecimal, string expectedUnit)
    {
        var result = _mtSics.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Unstable, result.Status);
        Assert.False(result.Stable);
        Assert.Equal(expectedText, result.ValueText);
        Assert.Equal(Dec(expectedDecimal), result.Value);
        Assert.Equal(expectedUnit, result.Unit);
    }

    [Theory]
    [InlineData("S I\r\n", InstrumentParseStatus.Unstable)]
    [InlineData("SI I\r\n", InstrumentParseStatus.Unstable)]
    [InlineData("S +\r\n", InstrumentParseStatus.Overload)]
    [InlineData("SI +\r\n", InstrumentParseStatus.Overload)]
    [InlineData("S -\r\n", InstrumentParseStatus.Underload)]
    [InlineData("SI -\r\n", InstrumentParseStatus.Underload)]
    [InlineData("ES\r\n", InstrumentParseStatus.DeviceError)]
    [InlineData("ET\r\n", InstrumentParseStatus.DeviceError)]
    [InlineData("EL\r\n", InstrumentParseStatus.DeviceError)]
    public void MtSics_StatusAndErrorFrames_MapToExpectedStatus(string raw, InstrumentParseStatus expectedStatus)
    {
        var result = _mtSics.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(expectedStatus, result.Status);
        Assert.False(result.Stable);
        Assert.Null(result.Value);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   \r\n")]
    [InlineData("GARBAGE")]
    [InlineData("S S 12.34")]
    [InlineData("S S 12.34 g extra")]
    [InlineData("S S --12.34 g")]
    public void MtSics_MalformedFrames_ReturnUnreadable(string raw)
    {
        var result = _mtSics.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Unreadable, result.Status);
        Assert.False(result.Stable);
        Assert.Null(result.Value);
    }

    [Theory]
    [InlineData("+  123.456 g  \r\n", "+123.456", "123.456", "g")]
    [InlineData("   123.450 mg \r\n", "123.450", "123.450", "mg")]
    [InlineData("-  123.456 g  \r\n", "-123.456", "-123.456", "g")]
    [InlineData("   -12.345 kg \r\n", "-12.345", "-12.345", "kg")]
    [InlineData("N     +  123.456 g  \r\n", "+123.456", "123.456", "g")]
    [InlineData("G        123.456 ct \r\n", "123.456", "123.456", "ct")]
    [InlineData("T     -   12.340 mg \r\n", "-12.340", "-12.340", "mg")]
    [InlineData("Stat     100.000 pcs\r\n", "100.000", "100.000", "pcs")]
    public void Sbi_Stable16And22CharFrames_ParseExactValueAndUnit(
        string raw, string expectedText, string expectedDecimal, string expectedUnit)
    {
        var result = _sbi.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Ok, result.Status);
        Assert.True(result.Stable);
        Assert.Equal(expectedText, result.ValueText);
        Assert.Equal(Dec(expectedDecimal), result.Value);
        Assert.Equal(expectedUnit, result.Unit);
    }

    [Theory]
    [InlineData("+  123.456    \r\n", "+123.456", "123.456")]
    [InlineData("-   12.345    \r\n", "-12.345", "-12.345")]
    [InlineData("N     +  123.456    \r\n", "+123.456", "123.456")]
    [InlineData("G     -   12.345", "-12.345", "-12.345")]
    public void Sbi_BlankUnitField_ReturnsUnstableWithValue(
        string raw, string expectedText, string expectedDecimal)
    {
        var result = _sbi.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Unstable, result.Status);
        Assert.False(result.Stable);
        Assert.Equal(expectedText, result.ValueText);
        Assert.Equal(Dec(expectedDecimal), result.Value);
        Assert.Null(result.Unit);
    }

    [Theory]
    [InlineData("H\r\n", InstrumentParseStatus.Overload)]
    [InlineData("High\r\n", InstrumentParseStatus.Overload)]
    [InlineData("         H    \r\n", InstrumentParseStatus.Overload)]
    [InlineData("N           High    \r\n", InstrumentParseStatus.Overload)]
    [InlineData("L\r\n", InstrumentParseStatus.Underload)]
    [InlineData("Low\r\n", InstrumentParseStatus.Underload)]
    [InlineData("         L    \r\n", InstrumentParseStatus.Underload)]
    [InlineData("N            Low    \r\n", InstrumentParseStatus.Underload)]
    [InlineData("Err 01\r\n", InstrumentParseStatus.DeviceError)]
    [InlineData("Err   02\r\n", InstrumentParseStatus.DeviceError)]
    [InlineData("      Err 01  \r\n", InstrumentParseStatus.DeviceError)]
    [InlineData("Stat  Err   02\r\n", InstrumentParseStatus.DeviceError)]
    public void Sbi_SpecialStatusFrames_MapToExpectedStatus(string raw, InstrumentParseStatus expectedStatus)
    {
        var result = _sbi.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(expectedStatus, result.Status);
        Assert.False(result.Stable);
        Assert.Null(result.Value);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   \r\n")]
    [InlineData("GARBAGE DATA THAT IS TOO LONG FOR SBI")]
    [InlineData("+  123.456Xg  \r\n")]
    [InlineData("+  12 3.45 g  \r\n")]
    public void Sbi_MalformedFrames_ReturnUnreadable(string raw)
    {
        var result = _sbi.Parse(Bytes(raw), EmptyConfig);

        Assert.Equal(InstrumentParseStatus.Unreadable, result.Status);
        Assert.False(result.Stable);
        Assert.Null(result.Value);
    }

    [Fact]
    public void Pattern_NamedGroupsAndPhMeterFrame_ParseCleanly()
    {
        var phConfig = Config("""{ "regex": "^(?<unit>pH)\\s*=\\s*(?<value>[+-]?\\d+(?:\\.\\d+)?)$" }""");
        var phResult = _pattern.Parse(Bytes("pH = 7.01\r\n"), phConfig);

        Assert.Equal(InstrumentParseStatus.Ok, phResult.Status);
        Assert.True(phResult.Stable);
        Assert.Equal("7.01", phResult.ValueText);
        Assert.Equal(7.01m, phResult.Value);
        Assert.Equal("pH", phResult.Unit);

        var balanceConfig = Config("""{ "regex": "^(?<st>[SD])\\s+(?<value>[+-]?\\d+(?:\\.\\d+)?)\\s+(?<unit>\\w+)$", "stableGroup": "st", "stableValue": "S" }""");

        var stableResult = _pattern.Parse(Bytes("S  45.6700 mg\r\n"), balanceConfig);
        Assert.Equal(InstrumentParseStatus.Ok, stableResult.Status);
        Assert.True(stableResult.Stable);
        Assert.Equal("45.6700", stableResult.ValueText);
        Assert.Equal(45.6700m, stableResult.Value);
        Assert.Equal("mg", stableResult.Unit);

        var unstableResult = _pattern.Parse(Bytes("D  45.6700 mg\r\n"), balanceConfig);
        Assert.Equal(InstrumentParseStatus.Unstable, unstableResult.Status);
        Assert.False(unstableResult.Stable);
        Assert.Equal("45.6700", unstableResult.ValueText);
        Assert.Equal(45.6700m, unstableResult.Value);
        Assert.Equal("mg", unstableResult.Unit);
    }

    [Fact]
    public void Pattern_InvalidConfigOrTimeout_ReturnsUnreadable()
    {
        Assert.Equal(InstrumentParseStatus.Unreadable, _pattern.Parse(Bytes("12.34 g"), EmptyConfig).Status);
        Assert.Equal(InstrumentParseStatus.Unreadable, _pattern.Parse(Bytes("12.34 g"), Config("""{ "regex": "[unclosed" }""")).Status);
        Assert.Equal(InstrumentParseStatus.Unreadable, _pattern.Parse(Bytes("12.34 g"), Config("""{ "regex": "^(?<other>\\d+)$" }""")).Status);

        var catastrophic = Config("""{ "regex": "^(?<value>(a+)+)$" }""");
        var timeoutResult = _pattern.Parse(Bytes("aaaaaaaaaaaaaaaaaaaaaaaaaaaa!"), catastrophic);

        Assert.Equal(InstrumentParseStatus.Unreadable, timeoutResult.Status);
        Assert.False(timeoutResult.Stable);
        Assert.Null(timeoutResult.Value);
    }

    [Fact]
    public void Pattern_DecimalComma_RejectsAmbiguousSeparators()
    {
        var commaConfig = Config("""{ "regex": "^(?<value>[0-9.,+-]+)\\s*(?<unit>\\w+)?$", "decimalComma": true }""");

        var multipleCommas = _pattern.Parse(Bytes("1,234,567 g"), commaConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, multipleCommas.Status);
        Assert.Null(multipleCommas.Value);

        var mixedSeparators = _pattern.Parse(Bytes("1.234,56 g"), commaConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, mixedSeparators.Status);
        Assert.Null(mixedSeparators.Value);
    }

    [Fact]
    public void Frame_with_comma_decimal_refused_or_parsed_exactly()
    {
        const string commaMtSicsFrame = "S S      12,3456 g";

        var mtSicsResult = _mtSics.Parse(Bytes(commaMtSicsFrame), EmptyConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, mtSicsResult.Status);
        Assert.Null(mtSicsResult.Value);

        var sbiResultFromMtSics = _sbi.Parse(Bytes(commaMtSicsFrame), EmptyConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, sbiResultFromMtSics.Status);
        Assert.Null(sbiResultFromMtSics.Value);

        var sbiResult = _sbi.Parse(Bytes("+  12,3456 g  \r\n"), EmptyConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, sbiResult.Status);
        Assert.Null(sbiResult.Value);

        var patternDefaultConfig = Config("""{ "regex": "^S\\s+S\\s+(?<value>[0-9.,+-]+)\\s+(?<unit>\\w+)$" }""");
        var patternDefaultResult = _pattern.Parse(Bytes(commaMtSicsFrame), patternDefaultConfig);
        Assert.Equal(InstrumentParseStatus.Unreadable, patternDefaultResult.Status);
        Assert.Null(patternDefaultResult.Value);

        var patternCommaConfig = Config("""{ "regex": "^S\\s+S\\s+(?<value>[0-9.,+-]+)\\s+(?<unit>\\w+)$", "decimalComma": true }""");
        var patternCommaResult = _pattern.Parse(Bytes(commaMtSicsFrame), patternCommaConfig);
        Assert.Equal(InstrumentParseStatus.Ok, patternCommaResult.Status);
        Assert.True(patternCommaResult.Stable);
        Assert.Equal("12,3456", patternCommaResult.ValueText);
        Assert.Equal(12.3456m, patternCommaResult.Value);
        Assert.Equal("g", patternCommaResult.Unit);
    }
}
