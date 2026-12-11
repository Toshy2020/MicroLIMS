using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.API.Controllers;

public sealed record ResultsPdfRequest(ResultRecordSearchRequest Filters, string Mode, int[]? RecordIds);
public sealed record MediaPdfRequest(MediaGptSearchRequest Filters, int[]? RecordIds, string? Mode = null);
public sealed record StrainsPdfRequest(ReferenceStrainSearchRequest Filters, int[]? RecordIds, string? Mode = null);

[ApiController]
[Authorize]
[Route("api/reporting")]
public sealed class LegacyReportExportsController(ReportingQueryService results, MediaGptReportService media,
    ReferenceStrainReportService strains, IUserSectionScopeService scopes, LegacyReportWriter writer,
    DataExportAuditService audit, ILabClock clock) : ControllerBase
{
    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);
    public int MaxResultsExportRows { get; init; } = ReportingController.MaxExportRows;

    [HttpPost("results/export/pdf")]
    public async Task<IActionResult> ExportResults(ResultsPdfRequest request, CancellationToken ct)
    {
        ValidateResultsRequest(request);
        var sectionIds = await scopes.GetReadableSectionIdsAsync(UserId, ct);
        var filters = request.Filters;
        List<ResultRecordResponse> rows;
        if (request.Mode == "all")
        {
            var export = await results.GetForExportAsync(filters, MaxResultsExportRows, sectionIds, ct);
            if (export.Exceeded) throw ReportRunner.TooManyRows(MaxResultsExportRows);
            rows = export.Items;
        }
        else if (request.Mode == "selected")
        {
            var selected = await LoadSelectedAsync(request.RecordIds, ids => results.GetSelectedAsync(ids, filters, sectionIds, ct));
            if (selected is null) return Forbid();
            rows = selected;
        }
        else
        {
            rows = (await results.SearchAsync(filters, sectionIds, ct)).Items;
        }

        var title = request.Mode switch
        {
            "all" => "Laboratory Results Export (All Matching)",
            "selected" => "Laboratory Results Export (Selected Records)",
            _ => "Laboratory Results Export"
        };
        var summary = request.Mode == "selected"
            ? $"Export of {rows.Count} Selected Record{(rows.Count == 1 ? "" : "s")}"
            : Describe(filters);
        var table = writer.Table("Results",
            ["Sample / Ref", "Category", "Item / Location", "Test", "Result", "Result Level", "Limits", "Status", "Analyst", "Approved By"],
            rows.Select(r => new[]
            {
                $"{r.ReferenceNumber}\n{writer.Timestamp(r.ResultEnteredAt)}", r.Category.ToString(),
                Lines(r.SubjectName, r.SubjectDetail), string.IsNullOrEmpty(r.TestDisplayName) ? r.TestCode : r.TestDisplayName,
                $"{r.ReportedValue} {r.Unit}".TrimEnd(), Level(r.ResultLevel),
                string.Join(" | ", new[] { Prefix("Spec", r.SpecLimit), Prefix("Alert", r.AlertLimit), Prefix("Action", r.ActionLimit) }
                    .Where(s => s.Length != 0)) is { Length: > 0 } limits ? limits : LegacyReportWriter.Blank,
                ReportingQueryService.DeriveApprovalStatus(r.SampleStatus), r.ResultEnteredByName,
                $"{r.ApprovedByName ?? LegacyReportWriter.Blank}\n{writer.Timestamp(r.ApprovedAt)}"
            }));
        return File(await writer.WriteAsync(UserId, title, summary, [table], rows.Count, "ResultsPdf", request, ct),
            "application/pdf", "laboratory-results.pdf");
    }

    [HttpPost("results/export/selected-csv")]
    [Authorize(Policy = PermissionConstants.DataExport)]
    public async Task<IActionResult> ExportSelectedCsv(ResultsPdfRequest request, CancellationToken ct)
    {
        ValidateResultsRequest(request);
        var sectionIds = await scopes.GetReadableSectionIdsAsync(UserId, ct);
        var rows = await LoadSelectedAsync(request.RecordIds, ids => results.GetSelectedAsync(ids, request.Filters, sectionIds, ct));
        if (rows is null) return Forbid();

        var log = await audit.LogListExportDtoAsync(UserId, "reports.results",
            JsonSerializer.Serialize(new { filters = request.Filters, recordIds = rows.Select(r => r.Id.ToString(CultureInfo.InvariantCulture)) }),
            rows.Count, ct);
        var data = new List<string[]>
        {
            new[] {"Exported by", log.ExportedBy},
            new[] {"Exported at", $"{Iso(log.ServerTimeUtc)} ({clock.LabTimeZone.Id})"},
            new[] {"List", "Laboratory Results"},
            new[] {"Filters", Describe(request.Filters)},
            new[] {"Rows", rows.Count.ToString(CultureInfo.InvariantCulture)},
            new[] {"Export ID", log.ExportId.ToString(CultureInfo.InvariantCulture)},
            new[] {"Date/Time", "Reference", "Subject", "Subject Detail", "Category", "Test Code", "Test Name", "Reported Value", "Unit",
                "Result Level", "Alert Limit", "Action Limit", "Spec Limit", "Status", "Analyst", "Approved By", "Approval Date"}
        };
        data.AddRange(rows.Select(r => new[]
        {
            Iso(r.ResultEnteredAt), r.ReferenceNumber, r.SubjectName, r.SubjectDetail ?? "", r.Category.ToString(), r.TestCode,
            string.IsNullOrEmpty(r.TestDisplayName) ? r.TestCode : r.TestDisplayName, r.ReportedValue, r.Unit ?? "",
            r.ResultLevel.ToString(), r.AlertLimit ?? "", r.ActionLimit ?? "", r.SpecLimit ?? "",
            ReportingQueryService.DeriveApprovalStatus(r.SampleStatus), r.ResultEnteredByName, r.ApprovedByName ?? "", Iso(r.ApprovedAt)
        }));
        var bytes = await ReportCsvWriter.WriteTableAsync(data, ct);
        return File(bytes, "text/csv; charset=utf-8",
            $"selected_laboratory_results_{clock.UtcNow:yyyy-MM-dd}.csv");
    }

    private static void ValidateResultsRequest(ResultsPdfRequest? request)
    {
        if (request is null || request.Filters is null || request.Mode is not ("page" or "selected" or "all"))
            throw ReportSpecValidator.Refuse(MessageCodes.Reports.InvalidShape, "Provide valid export filters and mode.");
    }

    private static bool ValidateSelectionRequest<TFilters>(TFilters? filters, int[]? recordIds, string? mode)
    {
        if (filters is null || mode is not (null or "page" or "selected"))
            throw ReportSpecValidator.Refuse(MessageCodes.Reports.InvalidShape, "Provide valid export filters and mode.");
        return mode == "selected" || (mode is null && recordIds is not null);
    }

    private async Task<List<T>?> LoadSelectedAsync<T>(int[]? recordIds, Func<int[], Task<List<T>>> loader)
    {
        if (recordIds is not { Length: > 0 })
            throw ReportSpecValidator.Refuse(MessageCodes.Reports.RecordIdsRequired, "Select at least one record to export.");
        var distinctIds = recordIds.Distinct().ToArray();
        if (distinctIds.Length > MaxResultsExportRows)
            throw ReportRunner.TooManyRows(MaxResultsExportRows);
        var rows = await loader(distinctIds);
        return rows.Count == distinctIds.Length ? rows : null;
    }

    [HttpPost("media-gpt/export/pdf")]
    public async Task<IActionResult> ExportMedia(MediaPdfRequest request, CancellationToken ct)
    {
        var selectedMode = ValidateSelectionRequest(request?.Filters, request?.RecordIds, request?.Mode);
        var sectionIds = await scopes.GetReadableSectionIdsAsync(UserId, ct);
        List<MediaGptListDto> rows;
        if (selectedMode)
        {
            var selected = await LoadSelectedAsync(request!.RecordIds, ids => media.GetSelectedAsync(ids, request.Filters, sectionIds, ct));
            if (selected is null) return Forbid();
            rows = selected;
        }
        else
        {
            rows = (await media.SearchAsync(request!.Filters, sectionIds, ct)).Items;
        }
        var table = writer.Table("Media and GPT",
            ["Lot Number", "Media Type", "Prep Date", "Expiry Date", "Evaluation Type", "Outcome", "Approval Status", "Prepared By", "Approved By"],
            rows.Select(r => new[]
            {
                r.LotNumber, r.MediaType, Day(r.PreparedAt), Day(r.ExpiryDate), r.EvaluationType, Lines(r.EvaluationOutcome ?? "Pending",
                    r.ChallengeCount > 0 ? $"{r.ConformedChallengeCount}/{r.ChallengeCount} Challenges Conform" : null),
                Lines(r.ApprovalStatus, r.IsReleasedForUse ? "Released" : null), r.PreparedByName,
                $"{r.ApprovedByName ?? LegacyReportWriter.Blank}\n{writer.Timestamp(r.ApprovedAt)}"
            }));
        var summary = selectedMode
            ? $"Export of {rows.Count} Selected Record{(rows.Count == 1 ? "" : "s")}"
            : $"Filters: {request.Filters.MediaType ?? "All Media Types"} | {request.Filters.EvaluationType?.ToString() ?? "All Evaluation Types"}";
        return File(await writer.WriteAsync(UserId, "Media & Growth Promotion Test (GPT) Report", summary, [table],
            rows.Count, "MediaGptPdf", request, ct), "application/pdf", "media-gpt.pdf");
    }

    [HttpPost("reference-strains/export/pdf")]
    public async Task<IActionResult> ExportStrains(StrainsPdfRequest request, CancellationToken ct)
    {
        var selectedMode = ValidateSelectionRequest(request?.Filters, request?.RecordIds, request?.Mode);
        var sectionIds = await scopes.GetReadableSectionIdsAsync(UserId, ct);
        List<ReferenceStrainListDto> rows;
        if (selectedMode)
        {
            var selected = await LoadSelectedAsync(request!.RecordIds, ids => strains.GetSelectedAsync(ids, request.Filters, sectionIds, ct));
            if (selected is null) return Forbid();
            rows = selected;
        }
        else
        {
            rows = (await strains.SearchAsync(request!.Filters, sectionIds, ct)).Items;
        }
        var table = writer.Table("Reference strains",
            ["Strain / ATCC", "Cryovial Code", "Manufacturer / Source", "Receipt Date", "Prep Date", "Expiry Date",
                "Vials (Rem / Prep)", "Storage", "Status", "Prepared By", "Approved By", "GPT Usage"],
            rows.Select(r => new[]
            {
                Lines(Lines(r.StrainName, string.IsNullOrEmpty(r.AtccNumber) ? null : $"ATCC {r.AtccNumber}"),
                    string.IsNullOrEmpty(r.StrainCode) ? null : $"{r.StrainCode} - {r.CultureCollection} {r.StrainNumber}".TrimEnd()),
                r.CryovialCode, Lines(r.ManufacturerName, string.IsNullOrEmpty(r.SourceMaterialBatchNumber) ? null : $"Batch: {r.SourceMaterialBatchNumber}"),
                Day(r.ReceiptDate), Day(r.PreparedAt), Day(r.ExpiryDate), $"{r.VialsRemaining} / {r.NumberOfVialsPrepared}", r.StorageCondition,
                Lines(r.ApprovalStatus, r.IsDestroyed ? "Destroyed" : null), r.PreparedByName,
                $"{r.ApprovedByName ?? LegacyReportWriter.Blank}\n{writer.Timestamp(r.ApprovedAt)}",
                r.DirectUsageCount.ToString(CultureInfo.InvariantCulture)
            }));
        var search = string.IsNullOrEmpty(request.Filters.Search) ? "All Strains" : $"Search: \"{request.Filters.Search}\"";
        var summary = selectedMode
            ? $"Export of {rows.Count} Selected Record{(rows.Count == 1 ? "" : "s")}"
            : $"Filters: {search} | {request.Filters.ApprovalStatus?.ToString() ?? "All Statuses"}";
        return File(await writer.WriteAsync(UserId, "Reference Microorganism Strains Report", summary, [table],
            rows.Count, "ReferenceStrainPdf", request, ct), "application/pdf", "reference-strains.pdf");
    }

    private static string Describe(ResultRecordSearchRequest filters)
    {
        var parts = new List<string>();
        if (!string.IsNullOrEmpty(filters.Search)) parts.Add($"Search: \"{filters.Search}\"");
        if (filters.Category is { } category) parts.Add($"Category: {category}");
        if (!string.IsNullOrEmpty(filters.TestCode)) parts.Add($"Test: {filters.TestCode}");
        if (filters.ResultLevel is { } level) parts.Add($"Level: {level}");
        if (!string.IsNullOrEmpty(filters.ApprovalStatus)) parts.Add($"Status: {filters.ApprovalStatus}");
        if (filters.FromDate.HasValue || filters.ToDate.HasValue)
            parts.Add($"Date Range: {filters.FromDate?.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) ?? "Start"} \u2013 {filters.ToDate?.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) ?? "Present"}");
        return parts.Count == 0 ? "All Active Results" : string.Join(" | ", parts);
    }

    private static string Day(DateTime date) => date == default ? LegacyReportWriter.Blank : date.ToString("dd MMM yyyy", CultureInfo.InvariantCulture);
    private static string Lines(string first, string? second) => string.IsNullOrEmpty(second) ? first : $"{first}\n{second}";
    private static string Prefix(string name, string? limit) => string.IsNullOrEmpty(limit) ? "" : $"{name}: {limit}";
    private static string Iso(DateTime? date) => date?.ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'", CultureInfo.InvariantCulture) ?? "";

    private static string Level(ResultLevel level) => level switch
    {
        ResultLevel.NotApplicable => LegacyReportWriter.Blank, ResultLevel.WithinLimit => "Within Limit", ResultLevel.AlertLevel => "Alert Level",
        ResultLevel.ActionLevel => "Action Level", ResultLevel.OutOfSpecification => "Out of Specification", _ => level.ToString()
    };
}

public sealed class LegacyReportWriter(IPdfGenerator pdf, DataExportAuditService audit, IMicroLimsDbContext db, ILabClock clock)
{
    public const string Blank = "\u2014";

    public TableBlock Table(string label, string[] columns, IEnumerable<string[]> rows) =>
        new()
        {
            Label = label,
            Table = new ReportTable
            {
                Columns = columns.Select(name => new TableColumn(name, 1d / columns.Length)).ToList(),
                Rows = rows.Select(row => row.ToList()).ToList()
            }
        };

    public string Timestamp(DateTime? date) => date is { } value
        ? TimeZoneInfo.ConvertTime(new DateTimeOffset(DateTime.SpecifyKind(value, DateTimeKind.Utc)), clock.LabTimeZone)
            .ToString("dd MMM yyyy HH:mm zzz", CultureInfo.InvariantCulture)
        : Blank;

    public async Task<byte[]> WriteAsync<T>(int userId, string title, string criteria, IReadOnlyList<ReportBlock> blocks,
        int count, string exportType, T request, CancellationToken ct)
    {
        var name = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.FullName).SingleOrDefaultAsync(ct);
        var document = new ReportDocument
        {
            Landscape = true, GeneratedAtUtc = clock.UtcNow.UtcDateTime, Kind = "MicroLIMS", DocumentId = title,
            Blocks = [new ParagraphBlock { Text = criteria }, new ParagraphBlock { Text = $"Generated by: {name ?? "Authorized User"} | Generated: {Timestamp(clock.UtcNow.UtcDateTime)} ({clock.LabTimeZone.Id}) | Rows: {count}" }, .. blocks]
        };
        var content = await pdf.GenerateReportAsync(document);
        ct.ThrowIfCancellationRequested();
        await audit.LogExportAsync(userId, JsonSerializer.Serialize(request), count, exportType, ct);
        return content;
    }
}
