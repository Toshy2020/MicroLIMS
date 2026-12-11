using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public sealed record ReportShareDto(int Id, int? SectionId, string? SectionName);

public sealed record SavedReportDto(
    int Id,
    uint Version,
    int OwnerUserId,
    string OwnerName,
    string Name,
    string Dataset,
    ReportSpec Spec,
    IReadOnlyList<string> RemovedFields,
    IReadOnlyList<ReportShareDto> Shares,
    bool IsMine,
    bool CanEdit,
    bool CanShare,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc,
    bool SpecUnreadable = false);

public sealed record SavedReportListResponse(
    IReadOnlyList<SavedReportDto> Mine,
    IReadOnlyList<SavedReportDto> SharedWithMe,
    bool MineTruncated = false,
    bool SharedTruncated = false);

public sealed record SaveReportRequest(string Name, ReportSpec Spec);
public sealed record UpdateSavedReportRequest(string? Name, ReportSpec? Spec);
public sealed record CopySavedReportRequest(string? Name = null);
public sealed record ShareSavedReportRequest(bool Everyone, int[]? SectionIds = null);
public sealed record UnshareSavedReportRequest(bool Everyone = false, int[]? SectionIds = null, bool All = false);

public sealed class SavedReportService(
    IMicroLimsDbContext db,
    ReportDatasetRegistry datasets,
    ReportRunner runner,
    ReportExportService exports,
    IUserSectionScopeService scopes,
    PermissionService permissions,
    ILabClock clock)
{
    public const int MaxNameLength = 200;
    public const int MaxListItems = 200;
    private const string OwnerNameIndex = "IX_SavedReports_OwnerUserId_Name";
    private const string ShareSectionIndex = UniqueIndexNames.ReportShareSection;
    private const string ShareEveryoneIndex = UniqueIndexNames.ReportShareEveryone;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    public async Task<SavedReportListResponse> ListAsync(int userId, CancellationToken ct = default)
    {
        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var canSharePermission = await permissions.UserHasPermissionAsync(userId, PermissionConstants.ReportsShare, ct);

        var mineRows = await ProjectRows(
            db.SavedReports.AsNoTracking()
                .Where(r => r.OwnerUserId == userId)
                .OrderByDescending(r => r.UpdatedAtUtc)
                .ThenByDescending(r => r.Id)
                .Take(MaxListItems + 1))
            .ToListAsync(ct);

        var sharedRows = await ProjectRows(
            QuerySharedWith(userId, readable)
                .OrderByDescending(r => r.UpdatedAtUtc)
                .ThenByDescending(r => r.Id)
                .Take(MaxListItems + 1))
            .ToListAsync(ct);

        var mineTruncated = mineRows.Count > MaxListItems;
        if (mineTruncated) mineRows.RemoveAt(MaxListItems);

        var sharedTruncated = sharedRows.Count > MaxListItems;
        if (sharedTruncated) sharedRows.RemoveAt(MaxListItems);

        return new SavedReportListResponse(
            mineRows.Select(r => ToDto(r, userId, canSharePermission)).ToArray(),
            sharedRows.Select(r => ToDto(r, userId, canSharePermission)).ToArray(),
            mineTruncated,
            sharedTruncated);
    }

    public async Task<SavedReportDto> GetAsync(int userId, int id, CancellationToken ct = default)
    {
        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var row = await ProjectRows(QueryVisible(userId, readable).Where(r => r.Id == id))
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        var canSharePermission = await permissions.UserHasPermissionAsync(userId, PermissionConstants.ReportsShare, ct);
        return ToDto(row, userId, canSharePermission);
    }

    public async Task<SavedReportDto> CreateAsync(int userId, SaveReportRequest request, CancellationToken ct = default)
    {
        if (request is null || request.Spec is null)
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid report columns, filters, groups, aggregates and sorts.");

        var cleanName = CleanName(request.Name);
        var dataset = datasets.Resolve(request.Spec.Dataset);
        ReportSpecValidator.Validate(request.Spec, dataset, clock.LabTimeZone);

        if (await db.SavedReports.AsNoTracking().AnyAsync(r => r.OwnerUserId == userId && r.Name == cleanName, ct))
            throw Refuse(MessageCodes.Reports.DuplicateName, "You already have a saved report with this name.");

        var now = clock.UtcNow.UtcDateTime;
        var entity = new SavedReport
        {
            OwnerUserId = userId,
            Name = cleanName,
            Dataset = dataset.Key,
            SpecJson = SerializeSpec(request.Spec),
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        db.SavedReports.Add(entity);
        await SaveHandlingDuplicateNameAsync(ct);

        return await GetAsync(userId, entity.Id, ct);
    }

    public async Task<SavedReportDto> UpdateAsync(int userId, int id, UpdateSavedReportRequest request, CancellationToken ct = default)
    {
        if (request is null || (request.Name is null && request.Spec is null))
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide a report name or specification to update.");

        var report = await LoadVisibleForOwnerMutationAsync(userId, id, includeShares: false, ct);
        RecordVersion.EnsureCurrent(db, report);

        if (request.Name is not null)
        {
            var cleanName = CleanName(request.Name);
            if (cleanName != report.Name &&
                await db.SavedReports.AsNoTracking().AnyAsync(r => r.OwnerUserId == userId && r.Name == cleanName && r.Id != id, ct))
            {
                throw Refuse(MessageCodes.Reports.DuplicateName, "You already have a saved report with this name.");
            }
            report.Name = cleanName;
        }

        if (request.Spec is not null)
        {
            var dataset = datasets.Resolve(request.Spec.Dataset);
            ReportSpecValidator.Validate(request.Spec, dataset, clock.LabTimeZone);
            report.Dataset = dataset.Key;
            report.SpecJson = SerializeSpec(request.Spec);
        }

        report.UpdatedAtUtc = clock.UtcNow.UtcDateTime;
        await SaveHandlingDuplicateNameAsync(ct);

        return await GetAsync(userId, report.Id, ct);
    }

    public async Task DeleteAsync(int userId, int id, CancellationToken ct = default)
    {
        var report = await LoadVisibleForOwnerMutationAsync(userId, id, includeShares: true, ct, includeSchedules: true);
        RecordVersion.EnsureCurrent(db, report);

        if (report.Shares.Count > 0)
            db.ReportShares.RemoveRange(report.Shares);

        foreach (var schedule in report.Schedules)
        {
            if (schedule.Recipients.Count > 0)
                db.ReportScheduleRecipients.RemoveRange(schedule.Recipients);
        }

        if (report.Schedules.Count > 0)
            db.ReportSchedules.RemoveRange(report.Schedules);

        db.SavedReports.Remove(report);
        await db.SaveChangesAsync(ct);
    }

    public async Task<SavedReportDto> CopyAsync(int userId, int id, CopySavedReportRequest? request = null, CancellationToken ct = default)
    {
        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var source = await QueryVisible(userId, readable)
            .Where(r => r.Id == id)
            .Select(r => new { r.Name, r.Dataset, r.SpecJson })
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        string cleanName;
        if (!string.IsNullOrWhiteSpace(request?.Name))
        {
            cleanName = CleanName(request.Name);
            if (await db.SavedReports.AsNoTracking().AnyAsync(r => r.OwnerUserId == userId && r.Name == cleanName, ct))
                throw Refuse(MessageCodes.Reports.DuplicateName, "You already have a saved report with this name.");
        }
        else
        {
            var existingNames = await db.SavedReports.AsNoTracking()
                .Where(r => r.OwnerUserId == userId)
                .Select(r => r.Name)
                .ToListAsync(ct);
            cleanName = NextCopyName(source.Name, existingNames.ToHashSet(StringComparer.Ordinal));
        }

        var now = clock.UtcNow.UtcDateTime;
        var copy = new SavedReport
        {
            OwnerUserId = userId,
            Name = cleanName,
            Dataset = source.Dataset,
            SpecJson = source.SpecJson,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        db.SavedReports.Add(copy);
        await SaveHandlingDuplicateNameAsync(ct);

        return await GetAsync(userId, copy.Id, ct);
    }

    public async Task<SavedReportDto> ShareAsync(int userId, int id, ShareSavedReportRequest request, CancellationToken ct = default)
    {
        if (!await permissions.UserHasPermissionAsync(userId, PermissionConstants.ReportsShare, ct))
            throw AccessDenied(MessageCodes.Reports.SharePermissionRequired, "You do not have permission to share reports.");

        var report = await LoadVisibleForOwnerMutationAsync(userId, id, includeShares: true, ct);
        RecordVersion.EnsureCurrent(db, report);

        if (request is null)
            throw Refuse(MessageCodes.Reports.ShareTargetRequired, "Choose at least one laboratory or everyone to share with.");

        var sectionIds = (request.SectionIds ?? []).Distinct().ToArray();
        if (!request.Everyone && sectionIds.Length == 0)
            throw Refuse(MessageCodes.Reports.ShareTargetRequired, "Choose at least one laboratory or everyone to share with.");

        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        if (request.Everyone && readable is not null)
            throw Refuse(MessageCodes.Reports.ShareEveryoneRequiresViewAll, "Sharing a report with everyone requires access to view all laboratories.");

        if (sectionIds.Length > 0)
        {
            var activeSections = await db.DocumentSections.AsNoTracking()
                .Where(s => sectionIds.Contains(s.Id) && s.IsActive)
                .Select(s => s.Id)
                .ToListAsync(ct);
            if (activeSections.Count != sectionIds.Length)
                throw Refuse(MessageCodes.Reports.ShareSectionNotFound, "The selected laboratory section was not found.");

            if (readable is not null && sectionIds.Any(sid => !readable.Contains(sid)))
                throw Refuse(MessageCodes.Reports.ShareSectionNotReadable, "You can only share a report with laboratories you can read.");
        }

        var changed = false;
        var addedShares = new List<ReportShare>();
        if (request.Everyone && !report.Shares.Any(s => s.SectionId is null))
        {
            var everyoneShare = new ReportShare { ReportId = report.Id, SectionId = null };
            db.ReportShares.Add(everyoneShare);
            addedShares.Add(everyoneShare);
            changed = true;
        }

        foreach (var sectionId in sectionIds)
        {
            if (report.Shares.Any(s => s.SectionId == sectionId)) continue;
            var sectionShare = new ReportShare { ReportId = report.Id, SectionId = sectionId };
            db.ReportShares.Add(sectionShare);
            addedShares.Add(sectionShare);
            changed = true;
        }

        if (changed)
        {
            report.UpdatedAtUtc = clock.UtcNow.UtcDateTime;
            try
            {
                if (!await db.TrySaveChangesAsync(ct, ShareSectionIndex, ShareEveryoneIndex))
                    DetachAfterShareRace(report, addedShares);
            }
            catch (DbUpdateException ex) when (IsReportShareUniqueViolation(ex))
            {
                DetachAfterShareRace(report, addedShares);
            }
        }

        return await GetAsync(userId, report.Id, ct);
    }

    public async Task<SavedReportDto> UnshareAsync(int userId, int id, UnshareSavedReportRequest? request = null, CancellationToken ct = default)
    {
        var report = await LoadVisibleForOwnerMutationAsync(userId, id, includeShares: true, ct);
        RecordVersion.EnsureCurrent(db, report);

        var all = request?.All ?? false;
        var everyone = request?.Everyone ?? false;
        var sectionIds = (request?.SectionIds ?? []).Distinct().ToArray();
        if (!all && !everyone && sectionIds.Length == 0)
            throw Refuse(MessageCodes.Reports.ShareTargetRequired, "Choose at least one laboratory or everyone to share with.");

        var toRemove = report.Shares
            .Where(s => all || (everyone && s.SectionId is null) || (s.SectionId is { } sid && sectionIds.Contains(sid)))
            .ToList();

        if (toRemove.Count > 0)
        {
            db.ReportShares.RemoveRange(toRemove);
            report.UpdatedAtUtc = clock.UtcNow.UtcDateTime;
            await db.SaveChangesAsync(ct);
        }

        return await GetAsync(userId, report.Id, ct);
    }

    public async Task<ReportRunResult> PreviewAsync(int userId, int id, CancellationToken ct = default)
    {
        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var row = await QueryVisible(userId, readable)
            .Where(r => r.Id == id)
            .Select(r => new { r.Dataset, r.SpecJson })
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        if (!TrySanitizeStoredSpec(row.Dataset, row.SpecJson, out var sanitized))
            throw SpecUnreadable();
        return await runner.PreviewAsync(sanitized!.Spec, userId, ct);
    }

    public async Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        int userId, int id, string format, CancellationToken ct = default)
    {
        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var row = await QueryVisible(userId, readable)
            .Where(r => r.Id == id)
            .Select(r => new { r.Name, r.Dataset, r.SpecJson })
            .SingleOrDefaultAsync(ct)
            ?? throw NotFound();

        if (!TrySanitizeStoredSpec(row.Dataset, row.SpecJson, out var sanitized))
            throw SpecUnreadable();
        return await exports.ExportAsync(sanitized!.Spec, format, userId, row.Name, ct);
    }

    private async Task<SavedReport> LoadVisibleForOwnerMutationAsync(
        int userId, int id, bool includeShares, CancellationToken ct, bool includeSchedules = false)
    {
        var query = db.SavedReports.AsQueryable();
        if (includeShares)
            query = query.Include(r => r.Shares);
        if (includeSchedules)
            query = query.Include(r => r.Schedules).ThenInclude(s => s.Recipients);

        var report = await query.SingleOrDefaultAsync(r => r.Id == id, ct);
        if (report is null)
            throw NotFound();

        if (report.OwnerUserId == userId)
            return report;

        var readable = await scopes.GetReadableSectionIdsAsync(userId, ct);
        var isSharedWithUser = await db.ReportShares.AsNoTracking()
            .AnyAsync(s => s.ReportId == id && (s.SectionId == null || readable == null || readable.Contains(s.SectionId.Value)), ct);

        if (!isSharedWithUser)
            throw NotFound();

        throw Refuse(MessageCodes.Reports.OwnerOnly, "Only the report owner can modify, share or delete this saved report.");
    }

    private IQueryable<SavedReport> QuerySharedWith(int userId, IReadOnlyList<int>? readable) =>
        readable is null
            ? db.SavedReports.AsNoTracking().Where(r => r.OwnerUserId != userId && r.Shares.Any())
            : db.SavedReports.AsNoTracking().Where(r =>
                r.OwnerUserId != userId &&
                r.Shares.Any(s => s.SectionId == null || readable.Contains(s.SectionId.Value)));

    private IQueryable<SavedReport> QueryVisible(int userId, IReadOnlyList<int>? readable) =>
        readable is null
            ? db.SavedReports.AsNoTracking().Where(r => r.OwnerUserId == userId || r.Shares.Any())
            : db.SavedReports.AsNoTracking().Where(r =>
                r.OwnerUserId == userId ||
                r.Shares.Any(s => s.SectionId == null || readable.Contains(s.SectionId.Value)));

    private static IQueryable<SavedReportRow> ProjectRows(IQueryable<SavedReport> query) =>
        query.Select(r => new SavedReportRow(
            r.Id,
            r.Version,
            r.OwnerUserId,
            r.Owner != null ? r.Owner.FullName : string.Empty,
            r.Name,
            r.Dataset,
            r.SpecJson,
            r.CreatedAtUtc,
            r.UpdatedAtUtc,
            r.Shares
                .OrderBy(s => s.SectionId == null ? 0 : 1)
                .ThenBy(s => s.Section != null ? s.Section.Name : string.Empty)
                .ThenBy(s => s.Id)
                .Select(s => new ReportShareDto(s.Id, s.SectionId, s.Section != null ? s.Section.Name : null))
                .ToList()));

    private SavedReportDto ToDto(SavedReportRow row, int userId, bool canSharePermission)
    {
        var isMine = row.OwnerUserId == userId;
        var readableSpec = TrySanitizeStoredSpec(row.Dataset, row.SpecJson, out var sanitized);
        return new SavedReportDto(
            row.Id,
            row.Version,
            row.OwnerUserId,
            row.OwnerName,
            row.Name,
            row.Dataset,
            readableSpec ? sanitized!.Spec : new ReportSpec { Dataset = row.Dataset },
            readableSpec ? sanitized!.RemovedFields : [],
            row.Shares,
            isMine,
            isMine,
            isMine && canSharePermission,
            row.CreatedAtUtc,
            row.UpdatedAtUtc,
            SpecUnreadable: !readableSpec);
    }

    private bool TrySanitizeStoredSpec(string datasetKey, string specJson, out SanitizedReportSpec? sanitized)
    {
        if (!TryDeserializeSpec(specJson, datasetKey, out var spec))
        {
            sanitized = null;
            return false;
        }

        var dataset = datasets.Resolve(datasetKey);
        sanitized = ReportSpecSanitizer.StripRemovedFields(spec, dataset);
        return true;
    }

    private static bool TryDeserializeSpec(string specJson, string datasetKey, out ReportSpec spec)
    {
        try
        {
            var parsed = JsonSerializer.Deserialize<ReportSpec>(specJson, Json);
            if (parsed is null)
            {
                spec = new ReportSpec { Dataset = datasetKey };
                return false;
            }

            spec = string.IsNullOrEmpty(parsed.Dataset) ? parsed with { Dataset = datasetKey } : parsed;
            return true;
        }
        catch (JsonException)
        {
            spec = new ReportSpec { Dataset = datasetKey };
            return false;
        }
    }

    private void DetachAfterShareRace(SavedReport report, List<ReportShare> addedShares)
    {
        foreach (var share in addedShares)
            db.Entry(share).State = EntityState.Detached;
        db.Entry(report).State = EntityState.Detached;
    }

    private static bool IsReportShareUniqueViolation(DbUpdateException ex)
    {
        var message = ex.InnerException?.Message ?? ex.Message;
        if (message.Contains(ShareSectionIndex, StringComparison.OrdinalIgnoreCase)
            || message.Contains(ShareEveryoneIndex, StringComparison.OrdinalIgnoreCase))
            return true;

        var constraint = ex.InnerException?.GetType().GetProperty("ConstraintName")?.GetValue(ex.InnerException) as string;
        return string.Equals(constraint, ShareSectionIndex, StringComparison.OrdinalIgnoreCase)
            || string.Equals(constraint, ShareEveryoneIndex, StringComparison.OrdinalIgnoreCase);
    }

    private static string SerializeSpec(ReportSpec spec) => JsonSerializer.Serialize(spec, Json);

    private static string CleanName(string? name)
    {
        var clean = name?.Trim() ?? string.Empty;
        if (clean.Length == 0)
            throw Refuse(MessageCodes.Reports.NameRequired, "Enter a name for the report.");
        if (clean.Length > MaxNameLength)
            throw Refuse(MessageCodes.Reports.NameTooLong, "A report name can be at most 200 characters.");
        return clean;
    }

    private static string NextCopyName(string sourceName, HashSet<string> existingNames)
    {
        for (var index = 1; ; index++)
        {
            var suffix = index == 1 ? " (copy)" : $" (copy {index})";
            var maxBaseLength = Math.Max(1, MaxNameLength - suffix.Length);
            var trimmedBase = sourceName.Trim();
            if (trimmedBase.Length > maxBaseLength)
                trimmedBase = trimmedBase[..maxBaseLength].TrimEnd();
            var candidate = trimmedBase + suffix;
            if (!existingNames.Contains(candidate))
                return candidate;
        }
    }

    private async Task SaveHandlingDuplicateNameAsync(CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when ((ex.InnerException?.Message ?? ex.Message).Contains(OwnerNameIndex, StringComparison.OrdinalIgnoreCase))
        {
            throw Refuse(MessageCodes.Reports.DuplicateName, "You already have a saved report with this name.");
        }
    }

    private static BusinessRuleException Refuse(string code, string message) => new(code, message);
    private static BusinessRuleException SpecUnreadable() => new(MessageCodes.Reports.SpecUnreadable, "This saved report's definition can no longer be read.");
    private static NotFoundException NotFound() => new(MessageCodes.Reports.SavedReportNotFound, "Saved report was not found.");
    private static CodedAccessDeniedException AccessDenied(string code, string message) => new(code, message);

    private sealed record SavedReportRow(
        int Id,
        uint Version,
        int OwnerUserId,
        string OwnerName,
        string Name,
        string Dataset,
        string SpecJson,
        DateTime CreatedAtUtc,
        DateTime UpdatedAtUtc,
        List<ReportShareDto> Shares);
}
