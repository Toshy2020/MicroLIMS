using System.Globalization;
using System.Linq.Expressions;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

public sealed class DisposalService(IMicroLimsDbContext db, IUserSectionScopeService scope, PermissionService permissions,
    ILabClock clock, IElectronicSignatureService signatures, CustodyService custody)
{
    private static readonly Expression<Func<DisposalRequest, DisposalRequestSummaryDto>> ToSummary =
        r => new DisposalRequestSummaryDto(r.Id, r.Number, r.SectionId, r.Status,
            r.RequestedByUserId, r.ApprovedByUserId, r.Version);

    internal static IQueryable<RetainedSampleSummaryDto> QueryDue(
        IMicroLimsDbContext db, IReadOnlyList<int>? readable, DateOnly today) =>
        RetainedSampleService.ProjectSummary(RetentionHelpers.ReadableSamples(db, readable)
            .Where(r => r.RetentionEndDate != null && r.RetentionEndDate <= today
                && (r.Status == RetainedSampleStatus.InStorage || r.Status == RetainedSampleStatus.Out))
            .OrderBy(r => r.RetentionEndDate).ThenBy(r => r.Id));

    public async Task<IReadOnlyList<RetainedSampleSummaryDto>> DueAsync(int actor, CancellationToken ct = default)
    {
        var sections = await ReadableSectionsAsync(actor, ct);
        return await QueryDue(db, sections, clock.LabToday).ToListAsync(ct);
    }

    internal static IQueryable<DisposalRequestSummaryDto> QueryRequests(
        IMicroLimsDbContext db, IReadOnlyList<int>? readable)
    {
        var ids = readable?.ToArray();
        var query = ids is null
            ? db.DisposalRequests.AsNoTracking()
            : db.DisposalRequests.AsNoTracking().Where(r => ids.Contains(r.SectionId));
        return query.OrderByDescending(r => r.Id).Select(ToSummary);
    }

    public async Task<PagedRetentionResult<DisposalRequestSummaryDto>> ListAsync(int actor, int page, int pageSize,
        CancellationToken ct = default)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, 50);
        var sections = await ReadableSectionsAsync(actor, ct);
        var query = ReadableRequests(sections);
        var total = await query.CountAsync(ct);
        var offset = (page - 1L) * pageSize;
        var items = offset >= total ? [] : await QueryRequests(db, sections)
            .Skip((int)offset).Take(pageSize).ToListAsync(ct);
        return new(items, total, page, pageSize);
    }

    public async Task<DisposalRequestDetailDto> GetAsync(int id, int actor, CancellationToken ct = default) =>
        await ReadDetailsAsync(ReadableRequests(await ReadableSectionsAsync(actor, ct)), id, ct);

    public Task<DisposalRequestDetailDto> CreateAsync(CreateDisposalRequest input, int actor, CancellationToken ct = default) =>
        WriteAsync(actor, PermissionConstants.RetentionManage, async () =>
        {
            await RetentionHelpers.EnsureSectionWriteAccessAsync(scope, actor, input.SectionId, ct);
            var request = new DisposalRequest
            {
                SectionId = input.SectionId,
                CreatedByUserId = actor,
                Number = await GenerateNumberAsync(ct),
                Status = DisposalRequestStatus.Draft
            };
            db.DisposalRequests.Add(request);
            if (input.RetainedSampleIds is { Count: > 0 } ids)
                await AddItemsCoreAsync(request, ids, actor, ct);
            return await SaveAndReadAsync(request, ct);
        }, ct);

    public Task<DisposalRequestDetailDto> AddItemsAsync(int id, IReadOnlyList<int> retainedSampleIds,
        uint version, int actor, CancellationToken ct = default) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionManage, async request =>
        {
            RequireState(request.Status == DisposalRequestStatus.Draft);
            await AddItemsCoreAsync(request, retainedSampleIds, actor, ct);
            Touch(request);
        }, ct);

    public Task<DisposalRequestDetailDto> RemoveItemAsync(int id, int retainedSampleId,
        uint version, int actor, CancellationToken ct = default) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionManage, request =>
        {
            RequireState(request.Status == DisposalRequestStatus.Draft);
            var item = FindItem(request, retainedSampleId);
            db.SetNextAuditReason(item, "Removed from draft disposal request.");
            db.DisposalRequestItems.Remove(item);
            Touch(request);
            return Task.CompletedTask;
        }, ct);

    public Task<DisposalRequestDetailDto> RequestAsync(int id, SignDisposalRequest input,
        uint version, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionManage, async request =>
        {
            RequireState(request.Status == DisposalRequestStatus.Draft);
            if (request.Items.Count == 0)
                throw new BusinessRuleException(MessageCodes.RetentionDisposalItemsRequired, "Select at least one retained sample.");
            foreach (var item in request.Items)
            {
                EnsureEligibleSample(request, item.RetainedSample);
                await DisposalLinkCheck.EnsureUnblockedAsync(db, item.RetainedSample.SampleId, ct);
            }

            var reason = RetentionHelpers.RequiredReason(input.Reason);
            request.RequestSignature = await SignAsync(request, actor, input.Password, SignatureMeaning.DisposalRequested, reason, ipAddress, ct);
            request.RequestedByUserId = actor;
            request.Status = DisposalRequestStatus.Requested;
            db.SetNextAuditReason(request, reason);
            var now = clock.UtcNow.UtcDateTime;
            foreach (var item in request.Items)
            {
                var retained = item.RetainedSample;
                item.PreviousStatus = retained.Status;
                retained.Status = RetainedSampleStatus.DisposalRequested;
                db.SetNextAuditReason(item, reason);
                AddEvent(request, retained, RetainedSampleEventKind.DisposalRequested, actor, now, reason);
            }
        }, ct);

    public Task<DisposalRequestDetailDto> ApproveAsync(int id, ApproveDisposalRequest input,
        uint version, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionApproveDisposal, async request =>
        {
            RequireState(request.Status == DisposalRequestStatus.Requested);
            if (request.RequestedByUserId is null
                || request.RequestedByUserId == actor
                || request.CreatedByUserId == actor
                || request.Items.Any(i => i.AddedByUserId == actor))
                throw new BusinessRuleException(MessageCodes.RetentionDisposalSelfApproval, "The requester cannot approve this disposal request.");

            var removals = input.Removals ?? [];
            if (removals.Select(r => r.RetainedSampleId).Distinct().Count() != removals.Count)
                throw ItemUnavailable();
            var toRemove = removals.Select(r => (Item: FindItem(request, r.RetainedSampleId),
                Reason: RetentionHelpers.RequiredReason(r.Reason))).ToList();
            var reason = RetentionHelpers.RequiredReason(input.Reason);
            var signedContent = BuildApprovalSignedContent(reason, toRemove);
            request.ApprovalSignature = await SignAsync(request, actor, input.Password, SignatureMeaning.DisposalApproved, signedContent, ipAddress, ct);
            request.ApprovedByUserId = actor;
            request.Status = DisposalRequestStatus.Approved;
            db.SetNextAuditReason(request, reason);

            if (toRemove.Count > 0 && db.Database.IsRelational())
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT set_config('app.disposal_approval', {request.Id.ToString(CultureInfo.InvariantCulture)}, true)", ct);

            foreach (var (item, removalReason) in toRemove)
            {
                RestoreStatus(item, removalReason);
                item.RemovedReason = removalReason;
                db.SetNextAuditReason(item, removalReason);
            }
            CloseIfComplete(request);
        }, ct, crossSection: true);

    public Task<DisposalRequestDetailDto> DisposeItemAsync(int id, DisposeRetainedSampleRequest input,
        uint version, int actor, CancellationToken ct = default) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionMove, async request =>
        {
            RequireState(request.Status == DisposalRequestStatus.Approved);
            var sampleId = await ResolveItemIdAsync(input, actor, ct);
            var item = FindItem(request, sampleId);
            var retained = item.RetainedSample;
            if (item.RemovedReason is not null || item.DisposedAtUtc.HasValue
                || retained.SectionId != request.SectionId || retained.Status != RetainedSampleStatus.DisposalRequested)
                throw ItemUnavailable();
            if (string.IsNullOrWhiteSpace(input.Method) || input.Method.Trim().Length > 1000)
                throw new BusinessRuleException(MessageCodes.RetentionDisposalMethodRequired, "Enter a disposal method of up to 1,000 characters.");

            await DisposalLinkCheck.EnsureUnblockedAsync(db, retained.SampleId, ct);
            var method = input.Method.Trim();
            var now = clock.UtcNow.UtcDateTime;
            item.Method = method;
            item.DisposedAtUtc = now;
            item.DisposedByUserId = actor;
            retained.Status = RetainedSampleStatus.Disposed;
            db.SetNextAuditReason(item, method);
            AddEvent(request, retained, RetainedSampleEventKind.Disposed, actor, now, method);
            if (CloseIfComplete(request))
                db.SetNextAuditReason(request, "All disposal items are complete.");
            else
                Touch(request);
        }, ct);

    public Task<DisposalRequestDetailDto> CancelAsync(int id, string reason, uint version, int actor, CancellationToken ct = default) =>
        EditAsync(id, version, actor, PermissionConstants.RetentionManage, request =>
        {
            RequireState(request.Status is DisposalRequestStatus.Draft or DisposalRequestStatus.Requested);
            var explanation = RetentionHelpers.RequiredReason(reason);
            if (request.Status == DisposalRequestStatus.Requested)
                foreach (var item in request.Items)
                    RestoreStatus(item, explanation);
            request.Status = DisposalRequestStatus.Cancelled;
            db.SetNextAuditReason(request, explanation);
            return Task.CompletedTask;
        }, ct);

    private async Task AddItemsCoreAsync(DisposalRequest request, IReadOnlyList<int> ids, int actor, CancellationToken ct)
    {
        if (ids.Count == 0)
            throw new BusinessRuleException(MessageCodes.RetentionDisposalItemsRequired, "Select at least one retained sample.");
        var distinctIds = ids.Distinct().ToArray();
        if (request.Items.Any(i => distinctIds.Contains(i.RetainedSampleId)))
            throw ItemUnavailable();
        var samples = await db.RetainedSamples.Where(r => distinctIds.Contains(r.Id) && r.SectionId == request.SectionId)
            .OrderBy(r => r.Id).ToListAsync(ct);
        if (samples.Count != distinctIds.Length)
            throw ItemUnavailable();

        foreach (var retained in samples)
        {
            EnsureEligibleSample(request, retained);
            await DisposalLinkCheck.EnsureUnblockedAsync(db, retained.SampleId, ct);
            request.Items.Add(new DisposalRequestItem { RetainedSampleId = retained.Id, RetainedSample = retained, AddedByUserId = actor });
        }
    }

    private static void EnsureEligibleSample(DisposalRequest request, RetainedSample retained)
    {
        if (retained.SectionId != request.SectionId || RetentionHelpers.IsDisposalLocked(retained.Status))
            throw ItemUnavailable();
    }

    private void RestoreStatus(DisposalRequestItem item, string reason)
    {
        RequireState(item.PreviousStatus is RetainedSampleStatus.InStorage or RetainedSampleStatus.Out
            && item.RetainedSample.Status == RetainedSampleStatus.DisposalRequested);
        item.RetainedSample.Status = item.PreviousStatus.GetValueOrDefault();
        db.SetNextAuditReason(item.RetainedSample, reason);
    }

    private static bool CloseIfComplete(DisposalRequest request)
    {
        if (request.Items.Any(i => i.DisposedAtUtc is null && i.RemovedReason is null))
            return false;
        request.Status = DisposalRequestStatus.Closed;
        return true;
    }

    private void AddEvent(DisposalRequest request, RetainedSample retained, RetainedSampleEventKind kind,
        int actor, DateTime atUtc, string reason)
    {
        var evt = new RetainedSampleEvent
        {
            RetainedSampleId = retained.Id, DisposalAuthorizationId = request.Id,
            Kind = kind, ActorUserId = actor, OccurredAtUtc = atUtc, Reason = reason,
            FromLocationId = retained.LocationId, FromPosition = retained.Position,
            FromUserId = retained.LastCheckedOutByUserId
        };
        db.RetainedSampleEvents.Add(evt);
        db.SetNextAuditReason(retained, reason);
        db.SetNextAuditReason(evt, reason);
    }

    private async Task<int> ResolveItemIdAsync(DisposeRetainedSampleRequest input, int actor, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(input.Scan) && input.RetainedSampleId is null)
        {
            var match = await custody.ResolveScanAsync(input.Scan, actor, ct);
            if (match.EntityType != LabelEntityType.RetainedSample)
                throw new BusinessRuleException(MessageCodes.RetentionScanNotRetentionEntity, "This label is not a retained sample / location");
            return match.Id;
        }
        if (string.IsNullOrWhiteSpace(input.Scan) && input.RetainedSampleId is int id)
            return id;

        throw new BusinessRuleException(MessageCodes.RetentionDisposalSelectSample, "Scan a retained-sample label or select a retained sample.");
    }

    private static string BuildApprovalSignedContent(string reason, IReadOnlyList<(DisposalRequestItem Item, string Reason)> removals)
    {
        if (removals.Count == 0)
            return reason;
        var items = string.Join("; ", removals.OrderBy(r => r.Item.RetainedSampleId)
            .Select(r => $"#{r.Item.RetainedSampleId}={JsonSerializer.Serialize(r.Reason)}"));
        return $"{reason} | Removals: [{items}]";
    }

    private async Task<ElectronicSignature> SignAsync(DisposalRequest request, int actor, string password,
        SignatureMeaning meaning, string reason, string? ipAddress, CancellationToken ct)
    {
        try
        {
            var comment = string.Create(CultureInfo.InvariantCulture, $"(v{request.Version}) {reason}");
            return await signatures.SignAsync(actor, password ?? string.Empty, meaning, nameof(DisposalRequest),
                request.Id, comment, ipAddress, ct);
        }
        catch (SignatureVerificationException ex)
        {
            throw new BusinessRuleException(MessageCodes.RetentionDisposalSignatureRefused, ex.Message);
        }
    }

    private Task<DisposalRequestDetailDto> EditAsync(int id, uint version, int actor, string permission,
        Func<DisposalRequest, Task> edit, CancellationToken ct, bool crossSection = false) =>
        WriteAsync(actor, permission, async () =>
        {
            var sections = crossSection
                ? (await scope.GetReadableSectionIdsAsync(actor, ct))?.ToArray()
                : (await scope.GetMemberSectionIdsAsync(actor, ct)).ToArray();
            var query = db.DisposalRequests.Where(r => r.Id == id);
            if (sections is not null)
                query = query.Where(r => sections.Contains(r.SectionId));
            var request = await query
                .Include(r => r.Items).ThenInclude(i => i.RetainedSample)
                .SingleOrDefaultAsync(ct) ?? throw Missing();
            RetentionHelpers.EnsureVersionMatches(request, version);
            await edit(request);
            var detail = await SaveAndReadAsync(request, ct);
            if (crossSection && db.Database.IsRelational())
                await db.Database.ExecuteSqlRawAsync("SET LOCAL app.disposal_approval TO DEFAULT", ct);
            return detail;
        }, ct);

    private Task<T> WriteAsync<T>(int actor, string permission, Func<Task<T>> command, CancellationToken ct) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RetentionHelpers.RequirePermissionAsync(permissions, actor, permission, ct);
            await RetentionHelpers.AcquireNumberLockAsync(db, AdvisoryLockKeys.DisposalRequest, ct);
            db.CurrentUserId = actor;
            try
            {
                return await command();
            }
            catch (DbUpdateConcurrencyException ex) when (ex is not RetentionConcurrencyException)
            {
                throw new RetentionConcurrencyException(ex);
            }
        }, ct);

    private async Task<string> GenerateNumberAsync(CancellationToken ct)
    {
        var prefix = string.Create(CultureInfo.InvariantCulture, $"DR-{clock.LabToday.Year:D4}-");
        var numbers = await db.DisposalRequests.AsNoTracking().Where(r => r.Number.StartsWith(prefix))
            .Select(r => r.Number).ToListAsync(ct);
        return RetentionHelpers.NextNumber(prefix, numbers, "D4");
    }

    private async Task<DisposalRequestDetailDto> SaveAndReadAsync(DisposalRequest request, CancellationToken ct)
    {
        await db.SaveChangesAsync(ct);
        return await ReadDetailsAsync(db.DisposalRequests.AsNoTracking(), request.Id, ct);
    }

    private IQueryable<DisposalRequest> ReadableRequests(IReadOnlyList<int>? readable)
    {
        var ids = readable?.ToArray();
        return ids is null ? db.DisposalRequests.AsNoTracking() : db.DisposalRequests.AsNoTracking().Where(r => ids.Contains(r.SectionId));
    }

    private async Task<IReadOnlyList<int>?> ReadableSectionsAsync(int actor, CancellationToken ct)
    {
        await RetentionHelpers.RequirePermissionAsync(permissions, actor, PermissionConstants.RetentionView, ct);
        return await scope.GetReadableSectionIdsAsync(actor, ct);
    }

    private async Task<DisposalRequestDetailDto> ReadDetailsAsync(IQueryable<DisposalRequest> visible, int id, CancellationToken ct)
    {
        var query = visible.Where(r => r.Id == id);
        var summary = await query.Select(ToSummary).SingleOrDefaultAsync(ct) ?? throw Missing();
        var items = await query.SelectMany(r => r.Items)
            .OrderBy(i => i.RetainedSampleId)
            .Select(i => new DisposalItemDto(i.RetainedSampleId, i.RetainedSample.Number, i.RemovedReason,
                i.DisposedAtUtc, i.DisposedByUserId, i.Method,
                i.RetainedSample.Sample != null ? i.RetainedSample.Sample.ReferenceNumber : string.Empty,
                i.RetainedSample.Sample != null && i.RetainedSample.Sample.Item != null ? i.RetainedSample.Sample.Item.Name : null,
                i.RetainedSample.Sample != null ? i.RetainedSample.Sample.BatchNumber : null,
                i.RetainedSample.RemainingQuantity, i.RetainedSample.Unit,
                i.RetainedSample.RetentionEndDate,
                // A draft item can be transferred away; the other laboratory's storage is not this reader's to see.
                i.RetainedSample.SectionId == summary.SectionId && i.RetainedSample.Location != null
                    ? i.RetainedSample.Location.Code : null,
                i.RetainedSample.SectionId == summary.SectionId ? i.RetainedSample.Position : null)).ToListAsync(ct);
        var signed = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == nameof(DisposalRequest) && s.EntityId == id
                && query.Any(r => r.RequestSignatureId == s.Id || r.ApprovalSignatureId == s.Id))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new { s.Id, s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature, s.Comment }).ToListAsync(ct);
        var manifestations = signed.Select(s => new DisposalSignatureDto(s.Id, s.UserFullNameSnapshot,
            new DateTimeOffset(DateTime.SpecifyKind(s.SignedAt, DateTimeKind.Utc), TimeSpan.Zero), s.MeaningOfSignature,
            ReportVocabulary.SignatureMeaning(s.MeaningOfSignature.ToString(), nameof(DisposalRequest)), s.Comment)).ToList();
        return new(summary, items, manifestations);
    }

    // Item-only edits advance the aggregate's version so a signer must review the updated draft.
    private void Touch(DisposalRequest request) => db.Entry(request).Property(r => r.Status).IsModified = true;

    private static DisposalRequestItem FindItem(DisposalRequest request, int retainedSampleId) =>
        request.Items.SingleOrDefault(i => i.RetainedSampleId == retainedSampleId) ?? throw ItemUnavailable();

    private static void RequireState(bool valid)
    {
        if (!valid)
            throw new BusinessRuleException(MessageCodes.RetentionDisposalState, "This action is unavailable in the current disposal request state.");
    }

    private static BusinessRuleException ItemUnavailable() =>
        new(MessageCodes.RetentionDisposalItemUnavailable, "A retained sample is unavailable for this disposal request.");

    private static NotFoundException Missing() =>
        new(MessageCodes.RetentionDisposalNotFound, "Disposal request not found.");
}
