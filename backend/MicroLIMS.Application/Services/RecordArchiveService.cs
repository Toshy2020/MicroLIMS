using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;

namespace MicroLIMS.Application.Services;

// Freezes a rendered PDF of a record at the moment its final decision is
// signed, stores the bytes, and records a SHA-256 of them so the archive
// is tamper-evident.
//
// Archiving must never be able to undo a decision that has already been
// signed: if rendering or disk IO fails, the failure is logged and the
// decision stands. A missing archive is a recoverable gap (it can be cut
// again); a rolled-back approval after the signature was written would be
// a far worse outcome.
public class RecordArchiveService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IPdfGenerator _pdfGenerator;
    private readonly IFileStorageService _storage;
    private readonly ILogger<RecordArchiveService> _logger;
    private readonly TimeProvider _time;
    private readonly PendingArchiveFiles? _pendingFiles;

    public RecordArchiveService(IMicroLimsDbContext db, IPdfGenerator pdfGenerator, IFileStorageService storage,
        ILogger<RecordArchiveService> logger, TimeProvider? timeProvider = null, PendingArchiveFiles? pendingFiles = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _pdfGenerator = pdfGenerator;
        _storage = storage;
        _logger = logger;
        _pendingFiles = pendingFiles;
    }

    public async Task<ArchivedRecord?> ArchiveAsync(
        string entityType, int entityId, ReportDocument document, string reason, int userId, int? customerId = null, CancellationToken ct = default)
    {
        string? path = null;
        ArchivedRecord? archived = null;
        try
        {
            var bytes = await _pdfGenerator.GenerateReportAsync(document);

            var safeId = new string(document.DocumentId.Select(c => char.IsLetterOrDigit(c) ? c : '-').ToArray());
            var fileName = $"{entityType}_{safeId}_{_time.GetUtcNow().UtcDateTime:yyyyMMddHHmmss}.pdf";
            // Each attempt owns its key, even when two archives share a display filename.
            path = await _storage.SaveAsync($"archives/{Guid.NewGuid():N}/{fileName}", bytes);

            var performedByName = await _db.Users
                .AsNoTracking().Where(u => u.Id == userId)
                .Select(u => u.FullName)
                .FirstOrDefaultAsync(ct) ?? "Unknown";

            archived = new ArchivedRecord
            {
                EntityType = entityType,
                EntityId = entityId,
                CustomerId = customerId,
                DocumentId = document.DocumentId,
                FileName = fileName,
                StoragePath = path,
                SizeBytes = bytes.LongLength,
                ContentSha256 = Convert.ToHexString(SHA256.HashData(bytes)),
                Reason = reason,
                GeneratedByUserId = userId,
                GeneratedByNameSnapshot = performedByName,
                GeneratedAt = _time.GetUtcNow().UtcDateTime
            };

            _db.ArchivedRecords.Add(archived);
            await _db.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex,
                "Failed to archive {EntityType} {EntityId} ({DocumentId}) after: {Reason}. " +
                "The decision itself stands - the archived copy can be regenerated.",
                entityType, entityId, document.DocumentId, reason);
            if (path is not null)
            {
                if (archived is not null)
                {
                    try
                    {
                        _db.Entry(archived).State = EntityState.Detached;
                    }
                    catch (Exception trackingError)
                    {
                        _logger.LogError(trackingError, "Failed to detach unpersisted archive for {StoragePath}.", path);
                    }
                }

                await PendingArchiveFiles.DeleteBestEffortAsync(_storage, path, _logger);
            }

            return null;
        }
        if (_db.Database.CurrentTransaction is not null)
        {
            if (_pendingFiles is null)
                _logger.LogWarning("No scope-end cleanup is available for archive file {StoragePath}.", path);
            else
                _pendingFiles.Register(path);
        }

        return archived;
    }

    public async Task<List<ArchivedRecordResponse>> GetForEntityAsync(string entityType, int entityId) =>
        (await _db.ArchivedRecords
            .Where(a => a.EntityType == entityType && a.EntityId == entityId)
            .OrderByDescending(a => a.GeneratedAt)
            .ToListAsync()).Select(ArchivedRecordResponse.From).ToList();

    // Reads an archived file back and re-hashes it. A mismatch means the
    // stored file no longer matches what was signed for.
    public async Task<(ArchivedRecordResponse Record, byte[] Bytes, bool IntegrityOk)?> ReadAsync(int archivedRecordId, CancellationToken ct = default)
    {
        var record = await _db.ArchivedRecords.AsNoTracking().FirstOrDefaultAsync(a => a.Id == archivedRecordId, ct);
        if (record is null) return null;

        var bytes = await _storage.ReadAsync(record.StoragePath);
        var ok = Convert.ToHexString(SHA256.HashData(bytes)) == record.ContentSha256;
        if (!ok)
            _logger.LogError("Archived record {Id} ({DocumentId}) failed its integrity check - stored bytes do not match the recorded SHA-256.",
                record.Id, record.DocumentId);

        return (ArchivedRecordResponse.From(record), bytes, ok);
    }
}
