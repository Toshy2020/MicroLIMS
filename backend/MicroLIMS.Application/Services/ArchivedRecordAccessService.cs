using System.Text.Json.Serialization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

// One row of the archived-copy list as the viewer may see it. A viewer who cannot open the file
// gets only Id, EntityType, EntityId, GeneratedAt and CanDownload = false: the other members stay
// null and are left out of the JSON, because the reason, the person, the file name, the document
// id, the size and the hash all describe the decision or the content of the frozen report.
public sealed class ArchivedRecordListItem
{
    public int Id { get; init; }
    public string EntityType { get; init; } = null!;
    public int EntityId { get; init; }
    public DateTime GeneratedAt { get; init; }
    public bool CanDownload { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? DocumentId { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? FileName { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? SizeBytes { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ContentSha256 { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Reason { get; init; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? GeneratedByNameSnapshot { get; init; }
}

// Laboratory scope for archived copies (G47). The archived PDF of a Sample is the frozen report, so
// it carries the data of every laboratory the sample touched.
//   - the viewer can read ALL of the sample's laboratories, or holds Sections.ViewAll: list and download;
//   - the viewer can read SOME: the list says a copy exists, the download is refused (403);
//   - the viewer can read NONE, or no laboratory of the sample can be determined and the viewer does not
//     hold Sections.ViewAll: nothing is listed and a download answers the same 404 as an unknown id.
// Media and Cryovial archives are not decided here and behave as before. Public API and ERP readers use
// RecordArchiveService directly and are not affected.
public class ArchivedRecordAccessService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly RecordArchiveService _archive;

    public ArchivedRecordAccessService(IMicroLimsDbContext db, IUserSectionScopeService scope, RecordArchiveService archive)
    {
        _db = db;
        _scope = scope;
        _archive = archive;
    }

    private enum Access { Full, Partial, None }

    private static bool IsSample(string storedType) =>
        string.Equals(storedType, ReviewEntityTypes.Sample, StringComparison.OrdinalIgnoreCase);

    public async Task<List<ArchivedRecordListItem>> ListAsync(string entityType, int entityId, int userId, CancellationToken ct = default)
    {
        var rows = await _db.ArchivedRecords.AsNoTracking()
            .Where(a => a.EntityType == entityType && a.EntityId == entityId)
            .OrderByDescending(a => a.GeneratedAt).ThenByDescending(a => a.Id)
            .Select(a => new ArchivedRecordListItem
            {
                Id = a.Id, EntityType = a.EntityType, EntityId = a.EntityId, GeneratedAt = a.GeneratedAt, CanDownload = true,
                DocumentId = a.DocumentId, FileName = a.FileName, SizeBytes = a.SizeBytes, ContentSha256 = a.ContentSha256,
                Reason = a.Reason, GeneratedByNameSnapshot = a.GeneratedByNameSnapshot
            })
            .ToListAsync(ct);
        // Decided on the stored type, ignoring case, so an odd casing in a row fails closed.
        if (rows.Count == 0 || !rows.Any(r => IsSample(r.EntityType))) return rows;

        // One decision for the sample, not one per row.
        return await DecideAsync(entityId, userId, ct) switch
        {
            Access.Full => rows,
            Access.Partial => rows.Select(r => new ArchivedRecordListItem
            {
                Id = r.Id, EntityType = r.EntityType, EntityId = r.EntityId, GeneratedAt = r.GeneratedAt, CanDownload = false
            }).ToList(),
            _ => [],
        };
    }

    // null = not found (an unknown id, or a copy the viewer may not know exists). Throws
    // CodedAccessDeniedException for a viewer who reads some but not all of the sample's laboratories.
    // The stored file is read only after the decision.
    public async Task<(ArchivedRecordResponse Record, byte[] Bytes, bool IntegrityOk)?> OpenAsync(int archivedRecordId, int userId, CancellationToken ct = default)
    {
        var target = await _db.ArchivedRecords.AsNoTracking()
            .Where(a => a.Id == archivedRecordId)
            .Select(a => new { a.EntityType, a.EntityId })
            .FirstOrDefaultAsync(ct);
        if (target is null) return null;

        if (IsSample(target.EntityType))
        {
            switch (await DecideAsync(target.EntityId, userId, ct))
            {
                case Access.None:
                    return null;
                case Access.Partial:
                    throw new CodedAccessDeniedException(MessageCodes.ReportArchiveNeedsAllLaboratories,
                        "You need access to all of this sample's laboratories to open its archived copy.");
            }
        }

        return await _archive.ReadAsync(archivedRecordId, ct);
    }

    private async Task<Access> DecideAsync(int sampleId, int userId, CancellationToken ct)
    {
        var readable = await _scope.GetReadableSectionIdsAsync(userId, ct);
        if (readable is null) return Access.Full;

        var laboratories = await SampleLaboratoryScope.ResolveAsync(_db, sampleId, ct);
        if (laboratories.Count == 0) return Access.None;

        var readableCount = laboratories.Count(readable.Contains);
        if (readableCount == 0) return Access.None;
        return readableCount == laboratories.Count ? Access.Full : Access.Partial;
    }
}
