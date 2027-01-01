using MicroLIMS.Application.DTOs.DocumentControl;

namespace MicroLIMS.Application.Interfaces.DocumentControl;

public interface IDocumentAuditService
{
    Task<DocumentAuditResponse> SearchAuditLogsAsync(DocumentAuditFilterRequest filter, int userId, CancellationToken cancellationToken = default);
    Task<List<DocumentAuditItemDto>> GetRecordAuditHistoryAsync(int documentMasterId, int? revisionId, int userId, CancellationToken cancellationToken = default);
    Task<(byte[] Content, string ContentType, string FileName, bool Truncated)> ExportAuditTrailAsync(DocumentAuditFilterRequest filter, int userId, CancellationToken cancellationToken = default);
}
