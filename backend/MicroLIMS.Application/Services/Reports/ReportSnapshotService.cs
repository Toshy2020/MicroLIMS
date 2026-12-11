using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed record ReportSnapshotDto(
    int Id,
    int? ReportId,
    int? ScheduleId,
    string ReportName,
    string Dataset,
    int OwnerUserId,
    string OwnerName,
    DateTime RunAtUtc,
    string TimeZoneId,
    ReportSpec Spec,
    IReadOnlyList<string> RemovedFields,
    IReadOnlyList<FieldDef> Columns,
    IReadOnlyList<object?[]> Rows,
    int RowCount,
    bool SpecUnreadable = false);

public sealed class ReportSnapshotService(
    IMicroLimsDbContext db,
    ReportDatasetRegistry datasets,
    IUserSectionScopeService scopes,
    ILabClock clock)
{
    public async Task<ReportSnapshotDto> GetAsync(int userId, int id, CancellationToken ct = default)
    {
        var userActive = await db.Users.AsNoTracking()
            .AnyAsync(u => u.Id == userId && u.IsActive, ct);
        if (!userActive)
            throw NotFound();

        var access = await db.ScheduledReportSnapshots.AsNoTracking()
            .Where(s => s.Id == id)
            .Select(s => new
            {
                s.Id,
                s.OwnerUserId,
                s.RecipientUserIds,
                s.RecipientSectionIds
            })
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        var isOwner = access.OwnerUserId == userId;
        var isUserRecipient = access.RecipientUserIds.Contains(userId);
        var isSectionRecipient = false;
        if (!isOwner && !isUserRecipient && access.RecipientSectionIds.Length > 0)
        {
            var memberSections = await scopes.GetMemberSectionIdsAsync(userId, ct);
            isSectionRecipient = access.RecipientSectionIds.Any(memberSections.Contains);
        }

        if (!isOwner && !isUserRecipient && !isSectionRecipient)
            throw NotFound();

        var snapshot = await db.ScheduledReportSnapshots.AsNoTracking()
            .Where(s => s.Id == id)
            .Select(s => new
            {
                s.Id,
                s.ReportId,
                s.ScheduleId,
                s.ReportName,
                s.Dataset,
                s.OwnerUserId,
                OwnerName = s.Owner != null ? s.Owner.FullName : string.Empty,
                s.RunAtUtc,
                s.SpecJson,
                s.RowsJson
            })
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        if (!ReportSpecSanitizer.TryDeserializeSpec(snapshot.SpecJson, snapshot.Dataset, out var parsedSpec))
        {
            return new ReportSnapshotDto(
                snapshot.Id,
                snapshot.ReportId,
                snapshot.ScheduleId,
                snapshot.ReportName,
                snapshot.Dataset,
                snapshot.OwnerUserId,
                snapshot.OwnerName,
                snapshot.RunAtUtc,
                clock.LabTimeZone.Id,
                new ReportSpec { Dataset = snapshot.Dataset },
                [],
                [],
                [],
                0,
                SpecUnreadable: true);
        }

        var dataset = datasets.Resolve(parsedSpec.Dataset);
        var sanitized = ReportSpecSanitizer.StripRemovedFields(parsedSpec, dataset);
        var readableSections = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var decoded = ReportSnapshotPayload.Decompress(snapshot.RowsJson);
        HashSet<string>? visibleReaderKeys = null;
        if (dataset.ReaderGateKeyFields.Length > 0)
        {
            var storedKeys = ReportSnapshotPayload.ExtractGateKeys(dataset, decoded);
            visibleReaderKeys = await dataset.GetVisibleReaderRowKeysAsync(
                new ReportPrincipal(userId, readableSections),
                sanitized.Spec.IncludeHistory,
                clock,
                storedKeys,
                ct) ?? [];
        }

        var (columns, rows) = ReportSnapshotPayload.ProjectForReader(
            dataset, sanitized.Spec, decoded, readableSections, clock, visibleReaderKeys);

        return new ReportSnapshotDto(
            snapshot.Id,
            snapshot.ReportId,
            snapshot.ScheduleId,
            snapshot.ReportName,
            snapshot.Dataset,
            snapshot.OwnerUserId,
            snapshot.OwnerName,
            snapshot.RunAtUtc,
            clock.LabTimeZone.Id,
            sanitized.Spec,
            sanitized.RemovedFields,
            columns,
            rows,
            rows.Length);
    }

    private static NotFoundException NotFound() =>
        new(MessageCodes.Reports.SnapshotNotFound, "Report snapshot was not found.");
}
