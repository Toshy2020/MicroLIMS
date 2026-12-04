using System.Globalization;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Helpers;

namespace MicroLIMS.Application.Services.Stability;

internal static class StabilityReportDocument
{
    internal static ReportDocument Build(StabilityReportResponse report)
    {
        var snapshot = report.Snapshot;
        var protocol = snapshot.Protocol.Protocol;
        var document = new ReportDocument
        {
            Kind = "Stability study report", DocumentId = protocol.Number, Subtitle = protocol.Title,
            BadgeText = report.IssuedAtUtc is null ? "DRAFT" : "ISSUED",
            HeaderNote = report.IssuedAtUtc is DateTime issued ? AuditTrailReviewReportBuilder.FormatUtc(issued) : ""
        };
        document.Blocks.Add(new HeadingBlock { Text = "Protocol" });
        document.Blocks.Add(new ListBlock
        {
            Label = "Protocol",
            Rows = [("Study", protocol.StudyType.ToString()), ("Status", protocol.Status.ToString()),
                ("Item", protocol.ItemId.ToString(CultureInfo.InvariantCulture)), ("Reason", protocol.Reason)]
        });
        document.Blocks.Add(new HeadingBlock { Text = "Batches" });
        document.Blocks.Add(new ListBlock
        {
            Label = "Batches",
            Rows = snapshot.Protocol.Batches.Select(b => (b.BatchNumber,
                FormattableString.Invariant($"Manufactured {b.MfgDate:yyyy-MM-dd}, expires {b.ExpDate:yyyy-MM-dd}, {b.BatchSize} {b.PackagingDescription}"))).ToList()
        });
        document.Blocks.Add(new HeadingBlock { Text = "Amendments" });
        document.Blocks.Add(new ListBlock
        {
            Label = "Amendments",
            Rows = snapshot.Protocol.Amendments.Select(a => (FormattableString.Invariant($"Amendment {a.Number}"),
                $"{a.Status}: {a.Reason}")).ToList()
        });
        document.Blocks.Add(new HeadingBlock { Text = "Placements and inventory" });
        document.Blocks.Add(new ListBlock
        {
            Label = "Placements and inventory",
            Rows = snapshot.Inventory.SelectMany(p => p.Chambers.Select(c =>
                (FormattableString.Invariant($"Placement {p.PlacementId}, chamber {c.EquipmentId}"),
                    FormattableString.Invariant($"Placed {c.UnitsPlaced}, pulled {c.UnitsPulled}, moved in {c.UnitsMovedIn}, moved out {c.UnitsMovedOut}, left {c.UnitsLeft}")))).ToList()
        });
        foreach (var grid in snapshot.Results)
        {
            var table = new ReportTable
            {
                Columns = [new("Months", 0.10), new("Test", 0.23), new("Pull status", 0.15),
                    new("Result and limit", 0.32), new("Status / OOS", 0.20)]
            };
            var columns = grid.Columns.ToDictionary(c => c.TimePointId);
            foreach (var row in grid.Rows)
            foreach (var cell in row.Cells)
            foreach (var value in cell.Values.DefaultIfEmpty())
            {
                var status = cell.OosUnderInvestigation ? "OOS under investigation"
                    : cell.OosNumber is not null && cell.ResultStatus is not null ? ReportVocabulary.Humanize(cell.ResultStatus)
                    : value?.ResultStatus is { } resultStatus ? ReportVocabulary.Humanize(resultStatus)
                    : cell.ResultStatus is { } cellStatus ? ReportVocabulary.Humanize(cellStatus) : "";
                table.Rows.Add([columns[cell.TimePointId].Months.ToString(CultureInfo.InvariantCulture), row.TestName,
                    cell.PullStatus?.ToString() ?? "Unscheduled",
                    value is null ? "" : $"{value.Parameter} {value.Value} {value.Unit} {value.LimitText}".Trim(),
                    $"{status} {cell.OosNumber}".Trim()]);
            }
            if (table.Rows.Count > 0)
                document.Blocks.Add(new TableBlock { Label = $"{grid.Condition} / {grid.Batch}", Table = table });
        }
        var trends = Trends(snapshot).ToList();
        if (trends.Count > 0)
        {
            document.Blocks.Add(new HeadingBlock { Text = "Trends" });
            document.Blocks.AddRange(trends);
        }
        document.Blocks.Add(new HeadingBlock { Text = "Deviations" });
        document.Blocks.Add(new ListBlock { Label = "Deviations", Rows = snapshot.Deviations.Select(d => (d.Number, d.Title)).ToList() });
        document.Blocks.Add(new HeadingBlock { Text = "OOS investigations" });
        document.Blocks.Add(new ListBlock { Label = "OOS investigations",
            Rows = snapshot.Investigations.Select(i => (i.Number, (i.Conclusion?.ToString() ?? i.Status.ToString()))).ToList() });
        document.Blocks.Add(new HeadingBlock { Text = "Attachments" });
        document.Blocks.Add(new ListBlock { Label = "Attachments",
            Rows = snapshot.Attachments.Select(a => (a.FileName, FormattableString.Invariant($"{a.SizeBytes} bytes"))).ToList() });
        document.Blocks.Add(new HeadingBlock { Text = "Conclusion" });
        document.Blocks.Add(new ParagraphBlock { Text = report.Conclusion ?? "Pending" });
        document.Blocks.Add(new HeadingBlock { Text = "Signatures" });
        document.Blocks.Add(new SignatureBlock
        {
            Signatures = snapshot.Protocol.Signatures.Concat(snapshot.Inventory.SelectMany(i => i.Signatures))
                .Concat(snapshot.Results.SelectMany(g => g.Rows).SelectMany(r => r.Cells)
                    .Select(c => c.ReportableRetestSignature).OfType<StabilitySignature>())
                .Concat(report.Signatures).DistinctBy(s => s.Id).OrderBy(s => s.SignedAtUtc).ThenBy(s => s.Id)
                .Select(s => new SignatureEntry
                {
                    PrintedName = s.Signer, SignedAt = AuditTrailReviewReportBuilder.FormatUtc(s.SignedAtUtc),
                    Meaning = ReportVocabulary.SignatureMeaning(s.Meaning.ToString()), Comment = s.Comment
                }).ToList()
        });
        return document;
    }

    private static IEnumerable<TrendBlock> Trends(StabilityReportSnapshot snapshot)
    {
        var data = from grid in snapshot.Results
                   from row in grid.Rows
                   from cell in row.Cells
                   from result in cell.Values
                   where result.NumericValue.HasValue
                   select new
                   {
                       grid.StudyConditionId, grid.Condition, grid.Batch, row.TestCode, row.TestName,
                       result.Parameter, result.Unit, cell.LimitSetId,
                       Point = new ReportTrendPoint(grid.Columns.First(c => c.TimePointId == cell.TimePointId).Months,
                           result.NumericValue.GetValueOrDefault())
                   };
        foreach (var group in data.GroupBy(p => (p.StudyConditionId, p.Condition, p.TestCode, p.TestName, p.Parameter, p.Unit)))
        {
            var (_, condition, testCode, testName, parameter, unit) = group.Key;
            var series = group.GroupBy(p => p.Batch).Select(g => new ReportTrendSeries(g.Key, g.Select(p => p.Point).ToList())).ToList();
            foreach (var set in group.Where(p => p.LimitSetId.HasValue).GroupBy(p => p.LimitSetId.GetValueOrDefault()))
            {
                var sequence = snapshot.Protocol.LimitSets.First(s => s.Id == set.Key).Sequence;
                var months = set.Select(p => p.Point.Month).Distinct().ToList();
                var limits = snapshot.Protocol.Limits.Where(l => l.LimitSetId == set.Key && l.Specification.TestCode == testCode
                    && (parameter == null || l.Specification.ParameterName == parameter));
                foreach (var limit in limits)
                {
                    var spec = limit.Specification;
                    var label = FormattableString.Invariant($"Limit set {sequence}, {spec.ParameterName}");
                    var (lower, upper) = StabilityResultsService.TrendBounds(spec.LimitType, spec.SpecLimit, spec.LowerLimit,
                        spec.UpperLimit, spec.Target, spec.Tolerance, spec.ToleranceMode);
                    if (lower is decimal lowerValue)
                        series.Add(new($"{label}, lower", months.Select(m => new ReportTrendPoint(m, lowerValue)).ToList(), IsLimit: true));
                    if (upper is decimal upperValue)
                        series.Add(new($"{label}, upper", months.Select(m => new ReportTrendPoint(m, upperValue)).ToList(), IsLimit: true));
                }
            }
            yield return new TrendBlock
            {
                Title = string.IsNullOrWhiteSpace(parameter) ? $"{condition} / {testName}" : $"{condition} / {testName} / {parameter}",
                Unit = unit, Series = series
            };
        }
    }
}
