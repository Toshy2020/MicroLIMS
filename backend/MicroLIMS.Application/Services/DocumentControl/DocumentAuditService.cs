using MicroLIMS.Application.Helpers;
using System.Text;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services.DocumentControl;

public class DocumentAuditService : IDocumentAuditService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _auditEventService;
    private readonly IDocumentAuthorizationService _authService;
    private readonly TimeProvider _time;

    public DocumentAuditService(
        IMicroLimsDbContext db,
        IAuditEventService auditEventService,
        IDocumentAuthorizationService authService,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _auditEventService = auditEventService;
        _authService = authService;
    }

    public async Task<DocumentAuditResponse> SearchAuditLogsAsync(DocumentAuditFilterRequest filter, int userId, CancellationToken cancellationToken = default)
    {
        var canQuery = await _authService.CanQueryGlobalAuditAsync(userId);
        if (!canQuery)
            throw new UnauthorizedAccessException("You do not have permission to query the global audit trail.");

        var query = BuildAuditQuery(filter);

        var totalCount = await query.CountAsync(cancellationToken);
        var (page, pageSize) = Paging.Normalize(filter.Page, filter.PageSize, defaultPageSize: 50);

        var logs = await query
            .OrderByDescending(a => a.Timestamp)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        var userIds = logs.Where(l => l.UserId.HasValue).Select(l => l.UserId!.Value).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, cancellationToken);

        var items = await WithDocumentLabelsAsync(logs.Select(l => MapToItemDto(l, userMap)).ToList(), cancellationToken: cancellationToken);
        var totalPages = (int)Math.Ceiling(totalCount / (double)pageSize);

        return new DocumentAuditResponse(items, totalCount, page, pageSize, totalPages);
    }

    public async Task<List<DocumentAuditItemDto>> GetRecordAuditHistoryAsync(int documentMasterId, int? revisionId, int userId, CancellationToken cancellationToken = default)
    {
        var canView = await _authService.CanViewRecordAuditAsync(documentMasterId, userId);
        if (!canView)
            throw new UnauthorizedAccessException("You do not have permission to view audit history for this document.");

        var query = _db.AuditLogs
            .Include(a => a.Changes)
            .AsNoTracking()
            .Where(a => a.DocumentMasterId == documentMasterId);

        if (revisionId.HasValue)
        {
            query = query.Where(a => a.DocumentRevisionId == revisionId.Value);
        }

        var logs = await query
            .OrderByDescending(a => a.Timestamp)
            .ToListAsync(cancellationToken);

        var userIds = logs.Where(l => l.UserId.HasValue).Select(l => l.UserId!.Value).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, cancellationToken);

        return await WithDocumentLabelsAsync(logs.Select(l => MapToItemDto(l, userMap)).ToList(), cancellationToken: cancellationToken);
    }

    private async Task<List<DocumentAuditItemDto>> WithDocumentLabelsAsync(List<DocumentAuditItemDto> items, CancellationToken cancellationToken = default)
    {
        var masterIds = items.Where(i => i.DocumentMasterId.HasValue).Select(i => i.DocumentMasterId!.Value).Distinct().ToList();
        var revisionIds = items.Where(i => i.DocumentRevisionId.HasValue).Select(i => i.DocumentRevisionId!.Value).Distinct().ToList();
        var codes = await _db.DocumentMasters.AsNoTracking()
            .Where(m => masterIds.Contains(m.Id))
            .Select(m => new { m.Id, m.CompanyDocumentCode })
            .ToDictionaryAsync(m => m.Id, m => m.CompanyDocumentCode, cancellationToken: cancellationToken);
        var numbers = await _db.DocumentRevisions.AsNoTracking()
            .Where(r => revisionIds.Contains(r.Id))
            .Select(r => new { r.Id, r.RevisionNumber })
            .ToDictionaryAsync(r => r.Id, r => r.RevisionNumber, cancellationToken: cancellationToken);

        return items.Select(i => i with
        {
            DocumentCode = i.DocumentMasterId is int m ? codes.GetValueOrDefault(m) : null,
            RevisionNumber = i.DocumentRevisionId is int r ? numbers.GetValueOrDefault(r) : null
        }).ToList();
    }

    public async Task<(byte[] Content, string ContentType, string FileName, bool Truncated)> ExportAuditTrailAsync(DocumentAuditFilterRequest filter, int userId, CancellationToken cancellationToken = default)
    {
        var canQuery = await _authService.CanQueryGlobalAuditAsync(userId);
        if (!canQuery)
            throw new UnauthorizedAccessException("You do not have permission to export the audit trail.");

        var query = BuildAuditQuery(filter);
        var logs = await query
            .OrderByDescending(a => a.Timestamp)
            .Take(ExportRowLimit + 1)
            .ToListAsync(cancellationToken);
        var truncated = logs.Count > ExportRowLimit;
        if (truncated)
            logs.RemoveAt(ExportRowLimit);

        var userIds = logs.Where(l => l.UserId.HasValue).Select(l => l.UserId!.Value).Distinct().ToList();
        var userMap = await _db.Users
            .Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, cancellationToken);

        var sb = new StringBuilder();
        sb.AppendLine("EventUid,TimestampUTC,ActorType,User,SystemProcess,ActionCode,ActionCategory,RecordType,EntityId,DocumentMasterId,DocumentRevisionId,Reason,Changes");

        foreach (var log in logs)
        {
            string userName = "";
            if (log.UserId.HasValue && userMap.TryGetValue(log.UserId.Value, out var name))
                userName = name;
            else if (log.UserId.HasValue)
                userName = $"User #{log.UserId}";

            var userStr = EscapeCsv(userName);
            var changesStr = EscapeCsv(string.Join("; ", log.Changes.Select(c => $"{c.FieldName}: '{c.PreviousValue}' -> '{c.NewValue}'")));

            sb.AppendLine($"{log.EventUid},{log.Timestamp:O},{log.ActorType},{userStr},{EscapeCsv(log.SystemProcessName)},{log.ActionCode},{log.ActionCategory},{EscapeCsv(log.EntityName)},{EscapeCsv(log.EntityId)},{log.DocumentMasterId},{log.DocumentRevisionId},{EscapeCsv(log.Reason)},{changesStr}");
        }

        // Record export in audit trail (DC-URS-131: audit trail export is itself an audited action)
        await _auditEventService.RecordUserEventAsync(
            actionCode: AuditTrailExportedActionCode,
            actionCategory: AuditActionCategory.Security,
            recordType: nameof(AuditLog),
            reason: $"Exported {logs.Count} audit records to CSV.",
            changes: new List<AuditFieldChange>
            {
                new("ExportedRecordCount", null, logs.Count.ToString())
            }, cancellationToken: cancellationToken);

        var bytes = Encoding.UTF8.GetBytes(sb.ToString());
        var fileName = $"audit_trail_{_time.GetUtcNow().UtcDateTime:yyyyMMdd_HHmmss}.csv";
        return (bytes, "text/csv", fileName, truncated);
    }

    // The global trail is a Document Control screen, so it only shows rows
    // about Document Control records. The automatic change capture writes
    // rows for these entities without a DocumentMasterId (configuration,
    // keywords, curricula...), hence the entity list as well as the id.
    private static readonly string[] DocumentControlEntityNames =
    {
        nameof(DocumentAcknowledgementRecord), nameof(DocumentApprovalTask), nameof(DocumentDepartment),
        nameof(DocumentEscalationRecord), nameof(DocumentKeyword), nameof(DocumentMaster),
        nameof(DocumentMasterAssignment), nameof(DocumentNumberingConfiguration), nameof(DocumentReviewFinding),
        nameof(DocumentReviewTask), nameof(DocumentRevision), nameof(DocumentRoleCurriculum),
        nameof(DocumentRoleCurriculumItem), nameof(DocumentSection), nameof(DocumentTrainingAssignment),
        nameof(DocumentTrainingConfiguration), nameof(DocumentType), nameof(PeriodicReviewFinding),
        nameof(PeriodicReviewTask), nameof(RevisionChangeItem), nameof(RevisionFile),
        nameof(RevisionImpactAssessment), nameof(ConfigurationSetting)
    };

    internal const int ExportRowLimit = 5000;

    private const string AuditTrailExportedActionCode = "AuditTrailExported";

    private IQueryable<AuditLog> BuildAuditQuery(DocumentAuditFilterRequest filter)
    {
        var query = _db.AuditLogs
            .Include(a => a.Changes)
            .AsNoTracking()
            .Where(a => a.DocumentMasterId != null
                     || DocumentControlEntityNames.Contains(a.EntityName)
                     || (a.EntityName == nameof(AuditLog) && a.ActionCode == AuditTrailExportedActionCode));

        if (filter.DateFrom.HasValue)
        {
            var from = AsUtc(filter.DateFrom.Value);
            query = query.Where(a => a.Timestamp >= from);
        }

        if (filter.DateTo.HasValue)
        {
            var to = AsUtc(filter.DateTo.Value);
            // A plain date (no time zone) includes that whole UTC day; an instant with a time zone is that instant.
            if (filter.DateTo.Value.Kind == DateTimeKind.Unspecified && to.TimeOfDay == TimeSpan.Zero)
            {
                var before = to.AddDays(1);
                query = query.Where(a => a.Timestamp < before);
            }
            else
            {
                query = query.Where(a => a.Timestamp <= to);
            }
        }

        if (filter.UserId.HasValue)
            query = query.Where(a => a.UserId == filter.UserId.Value);

        if (filter.ActionCategory.HasValue)
            query = query.Where(a => a.ActionCategory == filter.ActionCategory.Value);

        if (!string.IsNullOrWhiteSpace(filter.ActionCode))
            query = query.Where(a => a.ActionCode == filter.ActionCode.Trim());

        if (!string.IsNullOrWhiteSpace(filter.RecordType))
            query = query.Where(a => a.EntityName == filter.RecordType.Trim());

        if (filter.DocumentMasterId.HasValue)
            query = query.Where(a => a.DocumentMasterId == filter.DocumentMasterId.Value);

        if (filter.DocumentRevisionId.HasValue)
            query = query.Where(a => a.DocumentRevisionId == filter.DocumentRevisionId.Value);

        if (!string.IsNullOrWhiteSpace(filter.SearchTerm))
        {
            var term = filter.SearchTerm.Trim().ToLower();
            query = query.Where(a => (a.EventUid != null && a.EventUid.ToLower().Contains(term)) ||
                                     (a.ActionCode != null && a.ActionCode.ToLower().Contains(term)) ||
                                     (a.Action != null && a.Action.ToLower().Contains(term)) ||
                                     (a.Reason != null && a.Reason.ToLower().Contains(term)) ||
                                     (a.EntityName != null && a.EntityName.ToLower().Contains(term)) ||
                                     (a.EntityId != null && a.EntityId.ToLower().Contains(term)));
        }

        return query;
    }

    private static DateTime AsUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };

    private static DocumentAuditItemDto MapToItemDto(AuditLog log, Dictionary<int, string> userMap)
    {
        string? userName = null;
        if (log.UserId.HasValue && userMap.TryGetValue(log.UserId.Value, out var name))
            userName = name;
        else if (log.UserId.HasValue)
            userName = $"User #{log.UserId}";

        return new DocumentAuditItemDto(
            log.Id,
            log.EventUid,
            log.Timestamp,
            log.ActorType,
            log.UserId,
            userName,
            log.SystemProcessName,
            log.Action,
            log.ActionCode,
            log.ActionCategory,
            log.EntityName,
            log.EntityId,
            log.Reason,
            log.SourceContext,
            log.CorrelationId,
            log.DocumentMasterId,
            log.DocumentRevisionId,
            log.Changes.Select(c => new AuditEventChangeDto(c.FieldName, c.PreviousValue, c.NewValue)).ToList()
        );
    }

    private static string EscapeCsv(string? value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        if (value.Contains(',') || value.Contains('"') || value.Contains('\n') || value.Contains('\r'))
        {
            return $"\"{value.Replace("\"", "\"\"")}\"";
        }
        return value;
    }
}
