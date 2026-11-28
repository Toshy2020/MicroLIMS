using System.Globalization;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Services.Instruments.ExportParsers;

namespace MicroLIMS.Application.Services.Instruments;

public sealed record ExportMatchCandidateInput(
    int TestOrderId,
    int RunSampleId,
    string SampleNumber,
    string? BatchNumber,
    string? OrderNumber,
    string TestCode);

/// <summary>
/// Pure helper proposing candidate test orders on an open run for parsed export file rows.
/// Never auto-selects when multiple candidates match (e.g. shared batch numbers).
/// </summary>
public static class InjectionMatcher
{
    public static IReadOnlyList<ProposedExportRowDto> Match(
        IReadOnlyList<ExportParseRow> rows,
        IReadOnlyList<ExportMatchCandidateInput> candidates)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(candidates);

        var result = new List<ProposedExportRowDto>(rows.Count);
        foreach (var row in rows)
        {
            var matched = FindCandidates(row, candidates);
            result.Add(new ProposedExportRowDto(
                row.RowIndex,
                row.SampleName,
                row.Batch,
                row.TestOrderNumber,
                row.Analyte,
                row.ResultText,
                row.Result,
                row.Unit,
                matched));
        }

        return result;
    }

    public static IReadOnlyList<ExportMatchCandidateDto> FindCandidates(
        ExportParseRow row,
        IReadOnlyList<ExportMatchCandidateInput> candidates)
    {
        var initial = new List<(ExportMatchCandidateInput Candidate, string Reason)>();
        var sampleName = row.SampleName?.Trim();
        var batch = row.Batch?.Trim();

        foreach (var c in candidates)
        {
            var sampleMatched = !string.IsNullOrEmpty(sampleName) &&
                                !string.IsNullOrWhiteSpace(c.SampleNumber) &&
                                sampleName.Contains(c.SampleNumber.Trim(), StringComparison.OrdinalIgnoreCase);

            var batchMatched = !string.IsNullOrEmpty(batch) &&
                               !string.IsNullOrWhiteSpace(c.BatchNumber) &&
                               string.Equals(batch, c.BatchNumber.Trim(), StringComparison.OrdinalIgnoreCase);

            if (!sampleMatched && !batchMatched)
                continue;

            var reason = (sampleMatched, batchMatched) switch
            {
                (true, true) => "SampleName, Batch",
                (true, false) => "SampleName",
                _ => "Batch"
            };
            initial.Add((c, reason));
        }

        var testOrderNumber = row.TestOrderNumber?.Trim();
        if (!string.IsNullOrEmpty(testOrderNumber))
        {
            initial = initial.Where(item =>
                (!string.IsNullOrWhiteSpace(item.Candidate.OrderNumber) &&
                 string.Equals(item.Candidate.OrderNumber.Trim(), testOrderNumber, StringComparison.OrdinalIgnoreCase)) ||
                string.Equals(item.Candidate.TestCode, testOrderNumber, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(item.Candidate.TestOrderId.ToString(CultureInfo.InvariantCulture), testOrderNumber, StringComparison.OrdinalIgnoreCase))
                .ToList();
        }

        return initial
            .Select(item => new ExportMatchCandidateDto(
                item.Candidate.TestOrderId,
                item.Candidate.RunSampleId,
                item.Candidate.SampleNumber,
                item.Candidate.BatchNumber,
                item.Candidate.TestCode,
                item.Reason))
            .ToList();
    }
}
