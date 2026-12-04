using System.Security.Cryptography;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record StabilityAttachmentResponse(int Id, string FileName, string ContentType, long SizeBytes,
    string Sha256, DateTime UploadedAtUtc);
public sealed record StabilityAttachmentUpload(StabilityAttachmentResponse Attachment, uint ReportVersion);
public sealed record StabilityAttachmentContent(string FileName, string ContentType, byte[] Bytes);

public sealed class StabilityReportAttachments(IMicroLimsDbContext db, StabilityAccess access,
    IFileStorageService storage, ILabClock clock)
{
    public async Task<StabilityAttachmentUpload> UploadAsync(int protocolId, string fileName, byte[] bytes,
        int actor, CancellationToken ct = default)
    {
        var name = Path.GetFileName(fileName.Replace('\\', '/'));
        if (name.Length > 255 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            DiscussionAttachmentPolicy.Validate([(name, bytes)]) is not null)
            throw InvalidAttachment();

        await access.RequirePermissionAsync(actor, PermissionConstants.StabilityManage, ct);
        var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
        await access.RequireSectionAsync(actor, protocol.SectionId, SectionAccess.Write, ct);
        var reportMeta = await db.StabilityReports.AsNoTracking().Where(r => r.ProtocolId == protocolId)
            .Select(r => new { r.Id, r.IssuedAtUtc, r.ConclusionSignatureId }).SingleOrDefaultAsync(ct)
            ?? throw Missing("draft report");
        RequireState(reportMeta.IssuedAtUtc is null && reportMeta.ConclusionSignatureId is null);
        var reportId = reportMeta.Id;

        // Stage the object before the database command, as for quality attachments.
        // Scope, report state and version are rechecked under the write lock.
        var key = await storage.SaveAsync($"stability/{reportId}/{Guid.NewGuid():N}_{name}", bytes);
        try
        {
            return await access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
            {
                await access.ProtocolAsync(protocolId, actor, SectionAccess.Write, ct);
                var report = await StabilityReportService.LoadForEditAsync(db, access, protocolId, ct);
                RequireState(report.Id == reportId && report.IssuedAtUtc is null && report.ConclusionSignatureId is null);
                var attachment = new StabilityReportAttachment
                {
                    ReportId = report.Id, OriginalFileName = name, StorageKey = key,
                    ContentType = DiscussionAttachmentPolicy.ContentTypeFor(name),
                    ContentSha256 = Convert.ToHexString(SHA256.HashData(bytes)), FileSizeBytes = bytes.LongLength,
                    UploadedByUserId = actor, UploadedAtUtc = clock.UtcNow.UtcDateTime
                };
                db.StabilityReportAttachments.Add(attachment);
                await db.SaveChangesAsync(ct);
                return new StabilityAttachmentUpload(new(attachment.Id, name, attachment.ContentType,
                    attachment.FileSizeBytes, attachment.ContentSha256, attachment.UploadedAtUtc), report.Version);
            }, ct);
        }
        catch
        {
            if (storage is IStorageDiagnostics diagnostics)
            {
                try { await diagnostics.DeleteAsync(key); }
                catch (Exception) { /* The upload failure remains the primary error. */ }
            }
            throw;
        }
    }

    public async Task<StabilityAttachmentContent> DownloadAsync(int protocolId, int attachmentId, int actor, CancellationToken ct = default)
    {
        var attachment = await access.ReadAsync(actor, async () =>
        {
            await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
            return await (from a in db.StabilityReportAttachments.AsNoTracking()
                          join r in db.StabilityReports.AsNoTracking() on a.ReportId equals r.Id
                          where a.Id == attachmentId && r.ProtocolId == protocolId
                          select new { a.OriginalFileName, a.ContentType, a.StorageKey, a.ContentSha256 }).SingleOrDefaultAsync(ct)
                ?? throw Missing("attachment");
        }, ct);
        ct.ThrowIfCancellationRequested();
        byte[] bytes;
        try { bytes = await storage.ReadAsync(attachment.StorageKey); }
        catch (StoredFileNotFoundException)
        {
            throw new BusinessRuleException(MessageCodes.DocumentFileReadFromStorageFailed,
                $"The document file could not be read from storage: {attachment.OriginalFileName}",
                new Dictionary<string, string> { ["message"] = attachment.OriginalFileName });
        }
        if (!string.Equals(Convert.ToHexString(SHA256.HashData(bytes)), attachment.ContentSha256, StringComparison.OrdinalIgnoreCase))
            throw new BusinessRuleException(MessageCodes.DocumentFileIntegrityDeliveryBlocked, "The attachment did not pass its integrity check.");
        return new(attachment.OriginalFileName, attachment.ContentType, bytes);
    }

    public static BusinessRuleException InvalidAttachment() =>
        new(MessageCodes.StabilityInvalid, "Choose a supported report attachment within the size limit.");
}
