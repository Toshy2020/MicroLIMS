using System.Text;
using MicroLIMS.Application.Helpers;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

public class CsvExportTests
{
    [Fact]
    public void Encode_escapes_formulas_and_quotes_while_preserving_numeric_cells()
    {
        var csv = CsvExport.Encode(["Label", "Value", "Optional"], [["=1+2,\"x\"", -2.5, null]]);
        Assert.Equal("Label,Value,Optional\r\n\"'=1+2,\"\"x\"\"\",-2.5,\r\n", Encoding.UTF8.GetString(csv));
    }

    [Fact]
    public void Shared_escape_preserves_competency_matrix_whitespace_handling()
    {
        Assert.Equal("\tlabel", CsvExport.Escape("\tlabel"));
        Assert.Equal("\"\rlabel\"", CsvExport.Escape("\rlabel"));
        var csv = CsvExport.Encode(["Label"], [["\tlabel"], ["\rlabel"]]);
        Assert.Equal("Label\r\n'\tlabel\r\n\"'\rlabel\"\r\n", Encoding.UTF8.GetString(csv));
    }
}
