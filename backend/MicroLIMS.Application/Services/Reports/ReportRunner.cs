using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed class ReportRunner(ReportDatasetRegistry registry, IUserSectionScopeService scopes, ILabClock clock)
{
    public const int PreviewRows = 100;

    public Task<ReportRunResult> PreviewAsync(ReportSpec spec, int userId, CancellationToken ct = default) =>
        ExecuteAsync(spec, userId, PreviewRows, preview: true, ct);

    public Task<ReportRunResult> RunAsync(ReportSpec spec, int userId, int maxRows, CancellationToken ct = default) =>
        ExecuteAsync(spec, userId, maxRows, preview: false, ct);

    private async Task<ReportRunResult> ExecuteAsync(ReportSpec spec, int userId, int maxRows, bool preview, CancellationToken ct)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(maxRows);
        var dataset = registry.Resolve(spec.Dataset);
        var sections = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var compiled = dataset.Compile(new ReportPrincipal(userId, sections), spec, clock);
        if (!preview && await compiled.Query.LongCountAsync(ct) > maxRows)
            throw TooManyRows(maxRows);

        // Capture one extra row to refuse growth between the count and the read.
        var limit = preview || maxRows == int.MaxValue ? maxRows : maxRows + 1;
        var rows = await compiled.Query.Take(limit).ToListAsync(ct);
        if (!preview && rows.Count > maxRows) throw TooManyRows(maxRows);
        return new ReportRunResult(spec, compiled.Columns, rows, clock.LabTimeZone.Id);
    }

    public static BusinessRuleException TooManyRows(int limit)
    {
        var max = limit.ToString("N0", CultureInfo.InvariantCulture);
        return new BusinessRuleException(MessageCodes.Reports.RowLimit,
            $"Narrow the filters to {max} rows or fewer.", new Dictionary<string, string> { ["max"] = max });
    }
}
