using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Interfaces;

public record AuditFieldChange(string FieldName, string? PreviousValue, string? NewValue);

public interface IAuditEventService
{
    Task<AuditLog> RecordUserEventAsync(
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
        int? sampleId = null);

    Task<AuditLog> StageUserEventAsync(
        string actionCode, AuditActionCategory actionCategory, string recordType, string entityId,
        string reason, IEnumerable<AuditFieldChange> changes, int sampleId, CancellationToken cancellationToken) =>
        throw new NotSupportedException("This audit service does not support staging user events.");

    Task<AuditLog> RecordSystemEventAsync(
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
        CancellationToken cancellationToken = default);
}
