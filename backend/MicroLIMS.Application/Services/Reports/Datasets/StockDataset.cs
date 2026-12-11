using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public enum StockHistoryState { Current, Rejected }

public sealed class StockReportRow
{
    public int Id { get; init; }
    public string Material { get; init; } = string.Empty;
    public MaterialType MaterialType { get; init; }
    public string LotNumber { get; init; } = string.Empty;
    public string? StockId { get; init; }
    public DateTime ReceivedAt { get; init; }
    public DateTime? ExpiryDate { get; init; }
    public decimal QuantityRemaining { get; init; }
    public MaterialUnit Unit { get; init; }
    public ApprovalGateStatus? ApprovalStatus { get; init; }
    public StockStatus StockStatus { get; init; }
    public int SectionId { get; init; }
    public string Laboratory { get; init; } = string.Empty;
    public StockHistoryState HistoryState { get; init; }
}

public sealed class StockDataset(IMicroLimsDbContext db, ILabClock? clock = null) : IReportDataset<StockReportRow>
{
    private readonly ILabClock _clock = clock ?? LabClock.Default;

    public string Key => "stock";
    public string StableSortKey => "id";
    public string TestFieldKey => "material";
    public string HistoryFieldKey => "historyState";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("id", "Stock lot identifier", ReportFieldType.Number),
        new("material", "Material", ReportFieldType.Text),
        new("materialType", "Material type", ReportFieldType.Enum),
        new("lotNumber", "Lot number", ReportFieldType.Text),
        new("stockId", "Stock ID", ReportFieldType.Text),
        new("receivedAt", "Received at", ReportFieldType.DateTime),
        new("expiryDate", "Expiry date", ReportFieldType.DateTime),
        new("quantityRemaining", "Quantity remaining", ReportFieldType.Number, true, "unit"),
        new("unit", "Unit", ReportFieldType.Enum),
        new("approvalStatus", "Approval status", ReportFieldType.Enum),
        new("stockStatus", "Stock status", ReportFieldType.Enum),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("historyState", "History state", ReportFieldType.Enum),
    ]);

    public IQueryable<StockReportRow> Query(ReportPrincipal principal, bool includeHistory) =>
        Query(principal, includeHistory, _clock);

    public IQueryable<StockReportRow> Query(ReportPrincipal principal, bool includeHistory, ILabClock clock)
    {
        var materials = db.Materials.AsNoTracking();
        if (principal.ReadableSectionIds is { } sectionIds)
            materials = materials.Where(m => sectionIds.Contains(m.SectionId));

        var todayUtcMidnight = DateTime.SpecifyKind(clock.UtcNow.UtcDateTime.Date, DateTimeKind.Utc);
        var query = materials.Select(m => new StockReportRow
        {
            Id = m.Id,
            Material = m.MaterialName,
            MaterialType = m.MaterialType,
            LotNumber = m.MaterialType == MaterialType.WorkingStandard && m.Code != null && m.Code.Trim() != ""
                ? m.Code
                : m.BatchNumber,
            StockId = m.StockId,
            ReceivedAt = m.ReceivingDate,
            ExpiryDate = m.ExpiryDate,
            QuantityRemaining = m.QuantityRemaining,
            Unit = m.Unit,
            ApprovalStatus = m.ApprovalStatus,
            StockStatus = m.ExpiryDate.HasValue && m.ExpiryDate.Value < todayUtcMidnight ? StockStatus.Expired
                : m.QuantityRemaining <= 0 ? StockStatus.Depleted
                : StockStatus.InStock,
            SectionId = m.SectionId,
            Laboratory = m.Section != null ? m.Section.Name : string.Empty,
            HistoryState = m.ApprovalStatus == ApprovalGateStatus.Rejected ? StockHistoryState.Rejected : StockHistoryState.Current,
        });

        return includeHistory ? query : query.Where(r => r.HistoryState == StockHistoryState.Current);
    }
}
