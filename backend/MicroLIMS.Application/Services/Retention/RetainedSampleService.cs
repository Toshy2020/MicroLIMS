using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

/// <summary>
/// Registers and queries retained samples (at receipt, review, or manually).
/// </summary>
public sealed class RetainedSampleService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scope,
    ILabClock clock,
    IAuditEventService audit,
    TimeProvider? timeProvider = null)
{
    private const string AuditEntityName = "RetainedSample";

    private readonly IMicroLimsDbContext _db = db ?? throw new ArgumentNullException(nameof(db));
    private readonly IUserSectionScopeService _scope = scope ?? throw new ArgumentNullException(nameof(scope));
    private readonly TimeProvider _time = timeProvider ?? TimeProvider.System;
    private readonly ILabClock _clock = clock;
    private readonly IAuditEventService _audit = audit;

    public async Task<PagedRetentionResult<RetainedSampleSummaryDto>> ListAsync(
        int actingUserId,
        RetainedSampleStatus? status = null,
        int? locationId = null,
        string? search = null,
        int page = 1,
        int pageSize = 50,
        CancellationToken ct = default)
    {
        var (clampedPage, clampedSize) = Paging.Normalize(page, pageSize, 50);

        var readable = await _scope.GetReadableSectionIdsAsync(actingUserId, ct);
        var query = FilterRegister(_db, readable, status, locationId, search);
        var total = await query.CountAsync(ct);
        var items = await ProjectRegisterPage(query, clampedPage, clampedSize).ToListAsync(ct);

        return new PagedRetentionResult<RetainedSampleSummaryDto>(items, total, clampedPage, clampedSize);
    }

    internal static IQueryable<RetainedSample> FilterRegister(
        IMicroLimsDbContext db, IReadOnlyList<int>? readable, RetainedSampleStatus? status, int? locationId, string? search)
    {
        var query = RetentionHelpers.ReadableSamples(db, readable);

        if (status is not null)
        {
            query = query.Where(r => r.Status == status.Value);
        }

        if (locationId is not null)
        {
            query = query.Where(r => r.LocationId == locationId.Value);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            query = query.Where(r =>
                r.Number.ToLower().Contains(term)
                || (r.Sample != null && (
                    r.Sample.ReferenceNumber.ToLower().Contains(term)
                    || (r.Sample.BatchNumber != null && r.Sample.BatchNumber.ToLower().Contains(term))
                    || (r.Sample.Item != null && r.Sample.Item.Name.ToLower().Contains(term)))));
        }

        return query;
    }

    internal static IQueryable<RetainedSampleSummaryDto> ProjectRegisterPage(
        IQueryable<RetainedSample> query, int page, int pageSize) =>
        ProjectSummary(query
            .OrderByDescending(r => r.CreatedAtUtc)
            .ThenByDescending(r => r.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize));

    public async Task<RetainedSampleSummaryDto?> GetBySampleIdAsync(
        int sampleId,
        int actingUserId,
        CancellationToken ct = default)
    {
        var readable = await _scope.GetReadableSectionIdsAsync(actingUserId, ct);
        return await QueryBySample(_db, readable, sampleId).FirstOrDefaultAsync(ct);
    }

    internal static IQueryable<RetainedSampleSummaryDto> QueryBySample(
        IMicroLimsDbContext db, IReadOnlyList<int>? readable, int sampleId) =>
        ProjectSummary(RetentionHelpers.ReadableSamples(db, readable)
            .Where(r => r.SampleId == sampleId));

    public async Task<IReadOnlyList<RetentionSectionOptionDto>> GetWritableSectionsForSampleAsync(
        int sampleId,
        int actingUserId,
        CancellationToken ct = default)
    {
        var exists = await _db.Samples.AsNoTracking().AnyAsync(s => s.Id == sampleId, ct);
        if (!exists)
        {
            throw new NotFoundException(
                MessageCodes.SampleNotFound,
                $"Sample {sampleId} not found.",
                new Dictionary<string, string> { ["sampleId"] = sampleId.ToString(CultureInfo.InvariantCulture) });
        }

        try
        {
            await _scope.EnsureSampleAccessAsync(actingUserId, sampleId, ct, SectionAccess.Read);
        }
        catch (UnauthorizedAccessException)
        {
            throw new CodedAccessDeniedException(
                MessageCodes.RetentionAccessDenied,
                "This sample belongs to a laboratory section you are not assigned to.");
        }

        var members = await _scope.GetMemberSectionIdsAsync(actingUserId, ct);
        if (members.Count == 0)
        {
            return Array.Empty<RetentionSectionOptionDto>();
        }

        var sampleSections = await RetentionHelpers.GetSampleSectionIdsAsync(_db, sampleId, ct);
        var writableIds = sampleSections.Count > 0
            ? sampleSections.Intersect(members).ToArray()
            : members.ToArray();

        if (writableIds.Length == 0)
        {
            return Array.Empty<RetentionSectionOptionDto>();
        }

        return await QuerySectionsByIds(_db, writableIds).ToListAsync(ct);
    }

    internal static IQueryable<RetentionSectionOptionDto> QuerySectionsByIds(
        IMicroLimsDbContext db, IReadOnlyList<int> sectionIds)
    {
        var ids = sectionIds.ToArray();
        return db.DocumentSections.AsNoTracking()
            .Where(s => s.IsActive && ids.Contains(s.Id))
            .OrderBy(s => s.Name)
            .ThenBy(s => s.Id)
            .Select(s => new RetentionSectionOptionDto(s.Id, s.Code, s.Name));
    }

    public async Task<RetainedSampleDetailDto> GetByIdAsync(int id, int actingUserId, CancellationToken ct = default)
    {
        var sectionId = await _db.RetainedSamples.AsNoTracking().Where(r => r.Id == id)
            .Select(r => (int?)r.SectionId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.RetentionSampleNotFound, "Retained sample not found.");
        await RetentionHelpers.EnsureSectionReadAccessAsync(_scope, actingUserId, sectionId, ct);
        var summary = await ProjectSummary(_db.RetainedSamples.AsNoTracking().Where(r => r.Id == id && r.SectionId == sectionId))
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionSampleNotFound,
                "Retained sample not found.");

        var events = await _db.RetainedSampleEvents
            .AsNoTracking()
            .Where(e => e.RetainedSampleId == id && e.RetainedSample != null && e.RetainedSample.SectionId == sectionId)
            .OrderBy(e => e.OccurredAtUtc)
            .ThenBy(e => e.Id)
            .Select(e => new RetainedSampleEventDto(
                e.Id,
                e.Kind,
                e.ActorUserId,
                e.Actor != null ? e.Actor.FullName : string.Empty,
                e.OccurredAtUtc,
                e.FromLocationId,
                e.FromLocation != null ? e.FromLocation.Code : null,
                e.FromPosition,
                e.ToLocationId,
                e.ToLocation != null ? e.ToLocation.Code : null,
                e.ToPosition,
                e.QuantityDelta,
                e.Reason,
                e.OosInvestigationId,
                e.OosInvestigation != null ? e.OosInvestigation.Number : null,
                e.FromUserId, e.ToUserId, e.ToSectionId, e.Purpose, e.CorrectsEventId))
            .ToListAsync(ct);

        return new RetainedSampleDetailDto(summary, events);
    }

    public Task<RetainedSampleDetailDto> RegisterManualAsync(
        RegisterRetainedSampleRequest request,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            ArgumentNullException.ThrowIfNull(request);

            var sample = await _db.Samples
                .FirstOrDefaultAsync(s => s.Id == request.SampleId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.SampleNotFound,
                    $"Sample {request.SampleId} not found.",
                    new Dictionary<string, string> { ["sampleId"] = request.SampleId.ToString(CultureInfo.InvariantCulture) });

            try
            {
                await _scope.EnsureSampleAccessAsync(actingUserId, sample.Id, ct);
            }
            catch (UnauthorizedAccessException)
            {
                throw new CodedAccessDeniedException(
                    MessageCodes.RetentionAccessDenied,
                    "This sample belongs to a laboratory section you are not assigned to.");
            }

            var location = request.LocationId is int locationId
                ? await RetentionHelpers.LoadPlacementLocationAsync(_db, _scope, actingUserId, locationId, ct)
                : null;
            var sampleSections = await RetentionHelpers.GetSampleSectionIdsAsync(_db, sample.Id, ct);
            var members = await _scope.GetMemberSectionIdsAsync(actingUserId, ct);
            var eligible = sampleSections.Intersect(members).ToArray();
            var sectionId = request.SectionId ?? location?.SectionId
                ?? (eligible.Length == 1 ? eligible[0] : (int?)null)
                ?? throw new BusinessRuleException(MessageCodes.RetentionSectionRequired, "Select the laboratory that will own the retained sample.");
            await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, sectionId, ct);
            if (sampleSections.Count > 0 && !sampleSections.Contains(sectionId))
                throw new BusinessRuleException(MessageCodes.RetentionLocationSectionMismatch, "The laboratory must be one of the sample’s sections.");

            var canonicalUnit = RetentionHelpers.ValidateAndNormalizeQuantity(request.Quantity, request.Unit, out var qty);

            var number = await GenerateNumberAsync(ct);
            var alreadyExists = await _db.RetainedSamples
                .AsNoTracking()
                .AnyAsync(r => r.SampleId == sample.Id, ct);
            if (alreadyExists)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionAlreadyRegistered,
                    "A retained sample is already registered for this sample.");
            }

            string? normalizedPosition = null;
            if (location is not null)
            {
                normalizedPosition = await RetentionHelpers.ValidateAndNormalizePlacementAsync(
                    _db, location, sectionId, null, request.Position, ct);
            }
            else if (!string.IsNullOrWhiteSpace(request.Position))
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionPositionNotAllowed,
                    "A grid position requires a storage location.");
            }

            _db.CurrentUserId = actingUserId;
            var now = _time.GetUtcNow().UtcDateTime;
            var retained = new RetainedSample
            {
                Number = number,
                SampleId = sample.Id,
                SectionId = sectionId,
                InitialQuantity = qty,
                RemainingQuantity = qty,
                Unit = canonicalUnit,
                LocationId = request.LocationId,
                Position = normalizedPosition,
                Status = RetainedSampleStatus.InStorage,
                CreatedByUserId = actingUserId,
                CreatedAtUtc = now
            };

            await RetentionRuleService.ApplyRegistrationRuleAsync(_db, _clock, retained, sample, ct);
            _db.RetainedSamples.Add(retained);
            await _db.SaveChangesAsync(ct);

            _db.RetainedSampleEvents.Add(new RetainedSampleEvent
            {
                RetainedSampleId = retained.Id,
                Kind = RetainedSampleEventKind.Registered,
                ToSectionId = sectionId,
                ActorUserId = actingUserId,
                OccurredAtUtc = now,
                ToLocationId = request.LocationId,
                ToPosition = normalizedPosition,
                QuantityDelta = qty,
                Reason = "Registered manually."
            });

            await RecordAuditAsync(
                "RetainedSampleRegistered",
                AuditActionCategory.Other,
                retained.Id,
                sample.Id,
                reason: $"Registered retained sample {retained.Number} manually.",
                changes:
                [
                    new AuditFieldChange("Number", null, retained.Number),
                    new AuditFieldChange("InitialQuantity", null, FormatQty(qty, canonicalUnit))
                ],
                ct);

            await _db.SaveChangesAsync(ct);
            return await GetByIdAsync(retained.Id, actingUserId, ct);
        }, ct);

    internal async Task<int> ResolveReceiptSectionAsync(
        IReadOnlyList<int> targets, int? requestedSectionId, int userId, CancellationToken ct)
    {
        var physchem = await RetentionHelpers.FindPhyschemSectionAsync(_db, ct);
        if (physchem is int fp && targets.Contains(fp))
            return fp;
        if (targets.Count == 1)
            return targets[0];
        if (requestedSectionId is not int selected)
            throw new BusinessRuleException(MessageCodes.RetentionSectionRequired,
                "Select the laboratory that will own the retained sample.");
        if (!targets.Contains(selected))
            throw new BusinessRuleException(MessageCodes.RetentionLocationSectionMismatch,
                "The laboratory must be one of the sample’s sections.");
        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, userId, selected, ct);
        return selected;
    }

    /// <summary>
    /// Creates the retained sample row inside an active receipt transaction when optional
    /// retention quantity was supplied at receiving.
    /// </summary>
    internal async Task RegisterAtReceiptAsync(
        Sample sample,
        decimal quantity,
        string canonicalUnit,
        int sectionId,
        int actingUserId,
        CancellationToken ct)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        var number = await GenerateNumberAsync(ct);

        var retained = new RetainedSample
        {
            Number = number,
            SampleId = sample.Id,
                SectionId = sectionId,
            RegisteredAtReceipt = true,
            InitialQuantity = quantity,
            RemainingQuantity = quantity,
            Unit = canonicalUnit,
            Status = RetainedSampleStatus.InStorage,
            CreatedByUserId = actingUserId,
            CreatedAtUtc = now
        };

        _db.CurrentUserId = actingUserId;
        await RetentionRuleService.ApplyRegistrationRuleAsync(_db, _clock, retained, sample, ct);
        _db.RetainedSamples.Add(retained);
        await _db.SaveChangesAsync(ct);

        _db.RetainedSampleEvents.Add(new RetainedSampleEvent
        {
            RetainedSampleId = retained.Id,
            Kind = RetainedSampleEventKind.Registered,
            ToSectionId = sectionId,
            ActorUserId = actingUserId,
            OccurredAtUtc = now,
            QuantityDelta = quantity,
            Reason = "Registered at receipt."
        });

        await RecordAuditAsync(
            "RetainedSampleRegistered",
            AuditActionCategory.Other,
            retained.Id,
            sample.Id,
            reason: $"Registered retained sample {retained.Number} at receipt.",
            changes:
            [
                new AuditFieldChange("Number", null, retained.Number),
                new AuditFieldChange("InitialQuantity", null, FormatQty(quantity, canonicalUnit))
            ],
            ct);

        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Creates or adjusts the retained sample record inside an active review transaction.
    /// </summary>
    internal async Task RegisterFromReviewAsync(
        Sample sample,
        decimal quantity,
        string canonicalUnit,
        int sectionId,
        int actingUserId,
        string? comment,
        CancellationToken ct)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        var existing = await _db.RetainedSamples
            .FirstOrDefaultAsync(r => r.SampleId == sample.Id, ct);

        if (existing is null)
        {
            var number = await GenerateNumberAsync(ct);
            var retained = new RetainedSample
            {
                Number = number,
                SampleId = sample.Id,
                SectionId = sectionId,
                InitialQuantity = quantity,
                RemainingQuantity = quantity,
                Unit = canonicalUnit,
                Status = RetainedSampleStatus.InStorage,
                CreatedByUserId = actingUserId,
                CreatedAtUtc = now
            };

            await RetentionRuleService.ApplyRegistrationRuleAsync(_db, _clock, retained, sample, ct);
            _db.RetainedSamples.Add(retained);
            retained.Events.Add(new RetainedSampleEvent
            {
                Kind = RetainedSampleEventKind.Registered,
                ToSectionId = sectionId,
                ActorUserId = actingUserId,
                OccurredAtUtc = now,
                QuantityDelta = quantity,
                Reason = "Registered at sample review."
            });

            _db.SetNextAuditReason(retained, "Registered at sample review.");
            return;
        }

        if (existing.InitialQuantity == quantity && string.Equals(existing.Unit, canonicalUnit, StringComparison.Ordinal))
        {
            return;
        }

        RetentionHelpers.EnsureCustodyOpen(existing);
        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, existing.SectionId, ct);

        var hasWithdrawal = await _db.RetainedSampleEvents
            .AsNoTracking()
            .AnyAsync(e => e.RetainedSampleId == existing.Id && e.Kind == RetainedSampleEventKind.Withdrawn, ct);
        if (hasWithdrawal)
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionAlreadyInUse,
                "Retained sample already in use.");
        }

        if (string.IsNullOrWhiteSpace(comment))
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionChangeReasonRequired,
                "A reason is required to change an already-entered retention quantity.");
        }

        var oldRemaining = existing.RemainingQuantity;
        var oldInitial = existing.InitialQuantity;
        var oldUnit = existing.Unit;
        var reason = comment.Trim();

        existing.InitialQuantity = quantity;
        existing.RemainingQuantity = quantity;
        existing.Unit = canonicalUnit;

        _db.RetainedSampleEvents.Add(new RetainedSampleEvent
        {
            RetainedSampleId = existing.Id,
            Kind = RetainedSampleEventKind.Corrected,
            ActorUserId = actingUserId,
            OccurredAtUtc = now,
            QuantityDelta = quantity - oldRemaining,
            CorrectsEventId = await _db.RetainedSampleEvents.AsNoTracking()
                .Where(e => e.RetainedSampleId == existing.Id && e.Kind == RetainedSampleEventKind.Registered)
                .Select(e => (int?)e.Id).FirstOrDefaultAsync(ct),
            Reason = reason
        });

        _db.SetNextAuditReason(existing, reason);
        await _audit.StageUserEventAsync("RetainedSampleQuantityAdjusted", AuditActionCategory.Review, AuditEntityName,
                existing.Id.ToString(CultureInfo.InvariantCulture), reason,
                [
                    new AuditFieldChange("InitialQuantity", FormatQty(oldInitial, oldUnit), FormatQty(quantity, canonicalUnit)),
                    new AuditFieldChange("RemainingQuantity", FormatQty(oldRemaining, oldUnit), FormatQty(quantity, canonicalUnit))
                ], sample.Id, ct);
    }

    private Task<string> GenerateNumberAsync(CancellationToken ct) =>
        RetentionHelpers.GenerateNumberAsync(_db, _clock, ct);

    internal static IQueryable<RetainedSampleSummaryDto> ProjectSummary(IQueryable<RetainedSample> query) =>
        query.Select(r => new RetainedSampleSummaryDto(
            r.Id,
            r.Number,
            r.SampleId,
            r.Sample != null ? r.Sample.ReferenceNumber : string.Empty,
            r.Sample != null ? r.Sample.Category : default,
            r.Sample != null && r.Sample.Item != null ? r.Sample.Item.Name : null,
            r.Sample != null ? r.Sample.BatchNumber : null,
            r.Sample != null ? r.Sample.ControlNumber : null,
            r.InitialQuantity,
            r.RemainingQuantity,
            r.Unit,
            r.LocationId,
            r.Location != null ? r.Location.Code : null,
            r.Location != null ? r.Location.Name : null,
            r.Position,
            r.Status,
            r.RetentionEndDate,
            r.LastCheckedOutAtUtc,
            r.LastCheckedOutByUserId,
            r.LastCheckedOutBy != null ? r.LastCheckedOutBy.FullName : null,
            r.CreatedAtUtc,
            r.Version,
            r.SectionId));

    private static string FormatQty(decimal qty, string unit) =>
        string.Create(CultureInfo.InvariantCulture, $"{qty:0.######} {unit}");

    private async Task RecordAuditAsync(
        string action,
        AuditActionCategory category,
        int retainedSampleId,
        int sampleId,
        string reason,
        IEnumerable<AuditFieldChange> changes,
        CancellationToken ct)
    {
        await _audit.RecordUserEventAsync(
            action,
            category,
            AuditEntityName,
            reason: reason,
            changes: changes,
            entityId: retainedSampleId.ToString(CultureInfo.InvariantCulture),
            cancellationToken: ct,
            sampleId: sampleId);
    }
}
