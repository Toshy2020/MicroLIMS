using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services;

public class AuditEventService : IAuditEventService
{
    private readonly IMicroLimsDbContext _db;
    private readonly IDatabaseSequenceHelper _sequenceHelper;
    private readonly TimeProvider _time;

    public AuditEventService(IMicroLimsDbContext db, IDatabaseSequenceHelper sequenceHelper, TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _sequenceHelper = sequenceHelper;
    }

    public async Task<AuditLog> RecordUserEventAsync(
        string actionCode,
        AuditActionCategory actionCategory,
        string recordType,
        int? documentMasterId = null,
        int? documentRevisionId = null,
        string? reason = null,
        Guid? correlationId = null,
        string? sourceContext = null,
        IEnumerable<AuditFieldChange>? changes = null,
        string? entityId = null,
        CancellationToken cancellationToken = default,
        int? sampleId = null)
    {
        var log = await StageUserEventCoreAsync(actionCode, actionCategory, recordType,
            documentMasterId, documentRevisionId, reason, correlationId, sourceContext, changes, entityId, cancellationToken, sampleId);
        await _db.SaveChangesAsync(cancellationToken);
        return log;
    }

    public Task<AuditLog> StageUserEventAsync(
        string actionCode, AuditActionCategory actionCategory, string recordType, string entityId,
        string reason, IEnumerable<AuditFieldChange> changes, int sampleId, CancellationToken cancellationToken) =>
        StageUserEventCoreAsync(actionCode, actionCategory, recordType, null, null, reason, null, null,
            changes, entityId, cancellationToken, sampleId);

    private async Task<AuditLog> StageUserEventCoreAsync(
        string actionCode, AuditActionCategory actionCategory, string recordType,
        int? documentMasterId, int? documentRevisionId, string? reason, Guid? correlationId,
        string? sourceContext, IEnumerable<AuditFieldChange>? changes, string? entityId,
        CancellationToken cancellationToken, int? sampleId)
    {
        var seqVal = await _sequenceHelper.GetNextSequenceValueAsync("audit_event_seq", cancellationToken);
        var eventUid = $"EVT-{seqVal:D7}";

        var log = new AuditLog
        {
            EventUid = eventUid,
            ActorType = ActorType.User,
            // Sample-scoped events carry the sample so audit search by sample finds them.
            SampleId = sampleId,
            SystemProcessName = null,
            ActionCode = actionCode,
            ActionCategory = actionCategory,
            EntityName = recordType,
            EntityId = entityId ?? documentMasterId?.ToString() ?? "unknown",
            Action = actionCode,
            Reason = reason,
            SourceContext = sourceContext,
            CorrelationId = correlationId,
            DocumentMasterId = documentMasterId,
            DocumentRevisionId = documentRevisionId,
            UserId = _db.CurrentUserId,
            Timestamp = _time.GetUtcNow().UtcDateTime
        };

        if (changes != null)
        {
            foreach (var chg in changes)
            {
                log.Changes.Add(new AuditEventChange
                {
                    FieldName = chg.FieldName,
                    PreviousValue = chg.PreviousValue,
                    NewValue = chg.NewValue
                });
            }
        }

        _db.AuditLogs.Add(log);
        return log;
    }

    public async Task<AuditLog> RecordSystemEventAsync(
        string systemProcessName,
        string actionCode,
        AuditActionCategory actionCategory,
        string recordType,
        int? documentMasterId = null,
        int? documentRevisionId = null,
        string? reason = null,
        Guid? correlationId = null,
        string? sourceContext = null,
        IEnumerable<AuditFieldChange>? changes = null,
        string? entityId = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(systemProcessName))
            throw new ArgumentException("System process name is required for system-initiated events.", nameof(systemProcessName));

        var seqVal = await _sequenceHelper.GetNextSequenceValueAsync("audit_event_seq", cancellationToken);
        var eventUid = $"EVT-{seqVal:D7}";

        var log = new AuditLog
        {
            EventUid = eventUid,
            ActorType = ActorType.System,
            SystemProcessName = systemProcessName,
            ActionCode = actionCode,
            ActionCategory = actionCategory,
            EntityName = recordType,
            EntityId = entityId ?? documentMasterId?.ToString() ?? "unknown",
            Action = actionCode,
            Reason = reason,
            SourceContext = sourceContext,
            CorrelationId = correlationId,
            DocumentMasterId = documentMasterId,
            DocumentRevisionId = documentRevisionId,
            UserId = null,
            Timestamp = _time.GetUtcNow().UtcDateTime
        };

        if (changes != null)
        {
            foreach (var chg in changes)
            {
                log.Changes.Add(new AuditEventChange
                {
                    FieldName = chg.FieldName,
                    PreviousValue = chg.PreviousValue,
                    NewValue = chg.NewValue
                });
            }
        }

        _db.AuditLogs.Add(log);
        await _db.SaveChangesAsync(cancellationToken);
        return log;
    }
}
