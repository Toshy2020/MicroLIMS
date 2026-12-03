using System.Security.Cryptography;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.PublicV1;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed class PublicV1QualityQuery(IMicroLimsDbContext db, PublicApiScope scope, IFileStorageService storage,
    DataExportAuditService audit, KpiDashboardService dashboard)
{
    public async Task<PublicPage<PublicOosInvestigation>?> InvestigationsAsync(PublicApiPrincipal principal,
        DateTimeOffset? changedSince, int? sectionId, int page, int pageSize, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Quality);
        if (!await AllowsSectionAsync(sections, sectionId, ct)) return null;

        var query = db.OosInvestigations.AsNoTracking().Where(i => i.Kind == OosInvestigationKind.Oos
            && (sectionId == null || i.SectionId == sectionId)
            && sections.Any(s => s == null || s == i.SectionId));
        if (changedSince is { } since)
        {
            var utc = since.UtcDateTime;
            var changes = Changes(nameof(OosInvestigation), utc);
            query = query.Where(i => i.OpenedAtUtc >= utc || i.PhaseOneSignedAtUtc >= utc || i.ConcludedAtUtc >= utc
                || changes.Any(a => a.EntityId == i.Id.ToString())
                || i.Results.Any(r => r.AddedAtUtc >= utc || r.InvalidatedAtUtc >= utc));
        }

        return await PageAsync(query.OrderBy(i => i.Id).Select(i => new PublicOosInvestigation(i.Number,
            db.Samples.Where(s => s.Id == i.SampleId).Select(s => s.ReferenceNumber).First(),
            i.Results.OrderBy(r => r.Id).Select(r => db.TestOrders.Where(o => o.Id == r.TestOrderId)
                .Select(o => o.TestCode).First()).ToList(),
            i.Status,
            i.Status == OosInvestigationStatus.Concluded ? null : i.Status == OosInvestigationStatus.PhaseTwo ? 2 : 1,
            i.Conclusion)), page, pageSize, ct);
    }

    public async Task<PublicPage<PublicQualityRecord>?> RecordsAsync(PublicApiPrincipal principal,
        DateTimeOffset? changedSince, QualityRecordType? type, int? sectionId, int page, int pageSize, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Quality);
        if (!await AllowsSectionAsync(sections, sectionId, ct)) return null;

        var query = db.QualityRecords.AsNoTracking().Where(r => (type == null || r.Type == type)
            && (sectionId == null || r.SectionId == sectionId)
            && sections.Any(s => s == null || s == r.SectionId));
        if (changedSince is { } since)
        {
            var utc = since.UtcDateTime;
            var changes = db.AuditLogs.AsNoTracking().Where(a => a.Timestamp >= utc &&
                (a.EntityName == nameof(QualityRecord) || a.EntityName == nameof(DeviationDetail)
                || a.EntityName == nameof(CapaDetail) || a.EntityName == nameof(ChangeControlDetail)
                || a.EntityName == nameof(ComplaintDetail)));
            var classifications = Changes(nameof(QualityClassification), utc);
            var laboratories = Changes(nameof(DocumentSection), utc);
            query = query.Where(r => r.RaisedAtUtc >= utc || changes.Any(a => a.EntityId == r.Id.ToString())
                || (r.ClassificationId != null && classifications.Any(a => a.EntityId == r.ClassificationId.Value.ToString()))
                || (r.SectionId != null && laboratories.Any(a => a.EntityId == r.SectionId.Value.ToString())));
        }

        return await PageAsync(query.OrderBy(r => r.Id).Select(r => new PublicQualityRecord(r.Number, r.Type,
            r.IsCancelled ? "Cancelled" :
                r.DeviationDetail != null ? r.DeviationDetail.Status.ToString() :
                r.CapaDetail != null ? r.CapaDetail.Status.ToString() :
                r.ChangeControlDetail != null ? r.ChangeControlDetail.Status.ToString() :
                r.ComplaintDetail != null ? r.ComplaintDetail.Status.ToString() : "Unknown",
            db.QualityClassifications.Where(c => c.Id == r.ClassificationId).Select(c => c.Name).FirstOrDefault(),
            db.DocumentSections.Where(s => s.Id == r.SectionId).Select(s => s.Name).FirstOrDefault(),
            r.RaisedAtUtc, r.DueDate)), page, pageSize, ct);
    }

    public async Task<PublicPage<PublicDocument>?> DocumentsAsync(PublicApiPrincipal principal,
        DateTimeOffset? changedSince, int? sectionId, int page, int pageSize, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Documents);
        if (!await AllowsSectionAsync(sections, sectionId, ct)) return null;

        var query = EffectiveDocuments(sections).Where(r => sectionId == null
            || r.DocumentMaster.SectionId == sectionId || r.DocumentMaster.Sections.Any(s => s.SectionId == sectionId));
        if (changedSince is { } since)
        {
            var utc = since.UtcDateTime;
            var masters = Changes(nameof(DocumentMaster), utc);
            var revisions = Changes(nameof(DocumentRevision), utc);
            query = query.Where(r => r.EffectiveDate >= utc || r.CreatedAt >= utc || r.DocumentMaster.ModifiedAt >= utc
                || masters.Any(a => a.EntityId == r.DocumentMasterId.ToString())
                || revisions.Any(a => a.EntityId == r.Id.ToString()));
        }

        return await PageAsync(query.OrderBy(r => r.Id).Select(r => new PublicDocument(r.DocumentMaster.CompanyDocumentCode,
            r.DocumentMaster.Title, r.RevisionNumber, r.EffectiveDate)), page, pageSize, ct);
    }

    public async Task<(byte[] Bytes, string FileName)?> DownloadAsync(PublicApiPrincipal principal, string code, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.DocumentFiles);
        var normalizedCode = code.ToLowerInvariant();
        var file = await EffectiveDocuments(sections).Where(r => r.DocumentMaster.CompanyDocumentCode.ToLower() == normalizedCode)
            .SelectMany(r => r.Files.Where(f => f.IsActive && f.FileRole == FileRole.ControlledPdf
                && (r.ControlledPdfFileId == null || r.ControlledPdfFileId == f.Id))
                .OrderByDescending(f => f.FileVersion).ThenByDescending(f => f.Id).Take(1))
            .Select(f => new { f.Id, f.DocumentRevisionId, f.FileName, f.StorageKey, f.ContentSha256 })
            .SingleOrDefaultAsync(ct);
        if (file is null) return null;

        byte[] bytes;
        try
        {
            bytes = await storage.ReadAsync(file.StorageKey);
        }
        catch (StoredFileNotFoundException)
        {
            return null;
        }

        var hash = Convert.ToHexString(SHA256.HashData(bytes));
        if (!hash.Equals(file.ContentSha256, StringComparison.OrdinalIgnoreCase)) return null;

        await audit.LogPublicDocumentAsync(principal, code, file.DocumentRevisionId, file.Id, hash, ct);
        return (bytes, file.FileName);
    }

    public async Task<KpiDashboardDto?> KpisAsync(PublicApiPrincipal principal, DateOnly month, int sectionId, CancellationToken ct)
    {
        var sections = scope.AllowedSections(principal, PublicApiResource.Kpis);
        if (!await AllowsSectionAsync(sections, sectionId, ct)
            || !await db.DocumentSections.AsNoTracking().AnyAsync(s => s.Id == sectionId && s.IsActive, ct))
            return null;

        return await dashboard.GetSectionDashboardAsync(sectionId, month, month.AddMonths(1).AddDays(-1), ct);
    }

    private IQueryable<DocumentRevision> EffectiveDocuments(IQueryable<int?> sections) =>
        db.DocumentRevisions.AsNoTracking().Where(r => r.RevisionStatus == DocumentRevisionStatus.Effective
            && r.DocumentMaster.RecordStatus == DocumentRecordStatus.Active
            && r.DocumentMaster.CurrentEffectiveRevisionId == r.Id
            && sections.Any(s => s == null || s == r.DocumentMaster.SectionId
                || r.DocumentMaster.Sections.Any(link => link.SectionId == s)));

    private IQueryable<AuditLog> Changes(string entityName, DateTime utc) =>
        db.AuditLogs.AsNoTracking().Where(a => a.EntityName == entityName && a.Timestamp >= utc);

    private static Task<bool> AllowsSectionAsync(IQueryable<int?> sections, int? sectionId, CancellationToken ct) =>
        sections.AnyAsync(s => sectionId == null || s == null || s == sectionId, ct);

    private static async Task<PublicPage<T>> PageAsync<T>(IQueryable<T> query, int page, int pageSize, CancellationToken ct)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 25);
        var total = await query.CountAsync(ct);
        var offset = (page - 1L) * pageSize;
        var items = offset >= total ? [] : await query.Skip((int)offset).Take(pageSize).ToListAsync(ct);
        return new(items, page, pageSize, total);
    }
}
