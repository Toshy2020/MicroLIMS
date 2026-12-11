using MicroLIMS.Application.Interfaces;

namespace MicroLIMS.Application.Services.Reports;

public interface IReportDataset
{
    string Key { get; }
    IReadOnlyList<FieldDef> Fields { get; }
    string StableSortKey { get; }
    string[] StableSortKeys => [StableSortKey];
    string? TestFieldKey { get; }
    string? HistoryFieldKey => null;
    Type RowType { get; }
    string[] ReaderGateKeyFields => [];
    CompiledReport Compile(ReportPrincipal principal, ReportSpec spec, ILabClock clock);
    Task<HashSet<string>?> GetVisibleReaderRowKeysAsync(
        ReportPrincipal principal,
        bool includeHistory,
        ILabClock clock,
        IReadOnlyList<string?[]> storedKeys,
        CancellationToken ct) => Task.FromResult<HashSet<string>?>(null);
}

public interface IReportDataset<TRow> : IReportDataset
{
    IQueryable<TRow> Query(ReportPrincipal principal, bool includeHistory);
    IQueryable<TRow> Query(ReportPrincipal principal, bool includeHistory, ILabClock clock) =>
        Query(principal, includeHistory);
    Type IReportDataset.RowType => typeof(TRow);
    CompiledReport IReportDataset.Compile(ReportPrincipal principal, ReportSpec spec, ILabClock clock) =>
        new ReportQueryCompiler(this).Compile(Query(principal, spec.IncludeHistory, clock), spec, clock);
}

public sealed class ReportDatasetRegistry(IEnumerable<IReportDataset> datasets)
{
    private readonly IReadOnlyDictionary<string, IReportDataset> _datasets = datasets.ToDictionary(d => d.Key);
    public IReadOnlyList<ReportDatasetInfo> List() => _datasets.Values.Select(d => new ReportDatasetInfo(d.Key, d.Fields)).ToArray();
    public IReportDataset Resolve(string key) => key is not null && _datasets.TryGetValue(key, out var dataset)
        ? dataset
        : throw ReportSpecValidator.Refuse(MicroLIMS.Shared.Messages.MessageCodes.Reports.UnknownDataset, "Choose a known report dataset.");
}
