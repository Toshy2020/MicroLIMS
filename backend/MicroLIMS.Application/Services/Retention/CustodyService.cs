using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Labels;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Retention;

/// <summary>
/// Records append-only retained sample custody movements, withdrawals, quantity corrections,
/// overdue check-out reporting, and B1 barcode scan resolution.
/// </summary>
public sealed class CustodyService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scope,
    RetainedSampleService registerService,
    IScanResolveService scanResolve,
    ISystemSettingsReader? settings = null,
    IAuditEventService? audit = null,
    TimeProvider? timeProvider = null)
{
    private const string AuditEntityName = "RetainedSample";

    private readonly IMicroLimsDbContext _db = db ?? throw new ArgumentNullException(nameof(db));
    private readonly IUserSectionScopeService _scope = scope ?? throw new ArgumentNullException(nameof(scope));
    private readonly RetainedSampleService _register = registerService ?? throw new ArgumentNullException(nameof(registerService));
    private readonly IScanResolveService _scanResolve = scanResolve ?? throw new ArgumentNullException(nameof(scanResolve));
    private readonly ISystemSettingsReader? _settings = settings;
    private readonly IAuditEventService? _audit = audit;
    private readonly TimeProvider _time = timeProvider ?? TimeProvider.System;

    public Task<RetainedSampleDetailDto> MoveAsync(
        int id,
        RetainedSampleEventKind kind,
        MoveRetainedSampleRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => MoveCoreAsync(id, kind, request, expectedVersion, actingUserId, ct), ct);

    public Task<RetainedSampleDetailDto> WithdrawAsync(
        int id,
        WithdrawRetainedSampleRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => WithdrawCoreAsync(id, request, expectedVersion, actingUserId, ct), ct);

    public Task<RetainedSampleDetailDto> CorrectAsync(
        int id,
        CorrectRetainedSampleQuantityRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct = default) =>
        UnitOfWork.RunAsync(_db, () => CorrectCoreAsync(id, request, expectedVersion, actingUserId, ct), ct);

    public async Task<IReadOnlyList<RetainedSampleSummaryDto>> ListOutTooLongAsync(
        int actingUserId,
        CancellationToken ct = default)
    {
        if (_settings is null)
        {
            return Array.Empty<RetainedSampleSummaryDto>();
        }

        var rawHours = await _settings.GetStringAsync(SystemSettingKeys.RetainedSampleMaxOutHours, ct);
        if (string.IsNullOrWhiteSpace(rawHours))
        {
            return Array.Empty<RetainedSampleSummaryDto>();
        }

        if (!decimal.TryParse(rawHours.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var maxHours)
            || maxHours <= 0m)
        {
            return Array.Empty<RetainedSampleSummaryDto>();
        }

        var cutoffUtc = _time.GetUtcNow().UtcDateTime.AddHours(-(double)maxHours);
        var readable = await _scope.GetReadableSectionIdsAsync(actingUserId, ct);

        return await QueryOutTooLong(_db, readable, cutoffUtc).ToListAsync(ct);
    }

    internal static IQueryable<RetainedSampleSummaryDto> QueryOutTooLong(
        IMicroLimsDbContext db, IReadOnlyList<int>? readable, DateTime cutoffUtc) =>
        RetainedSampleService.ProjectSummary(RetentionHelpers.ReadableSamples(db, readable)
            .Where(r => r.Status == RetainedSampleStatus.Out
                        && r.LastCheckedOutAtUtc != null
                        && r.LastCheckedOutAtUtc <= cutoffUtc)
            .OrderBy(r => r.LastCheckedOutAtUtc));

    public async Task<RetentionScanMatchDto> ResolveScanAsync(
        string value,
        int actingUserId,
        CancellationToken ct = default)
    {
        ScanResolveResponse response;
        try
        {
            response = await _scanResolve.ResolveAsync(value, actingUserId, ct);
        }
        catch (BusinessRuleException ex) when (ex.Code is MessageCodes.LabelScanValueRequired or MessageCodes.LabelScanValueTooLong)
        {
            throw NotRetentionLabel();
        }
        if (response.Outcome != ScanOutcome.Found ||
            response.Match is not { EntityType: LabelEntityType.RetainedSample or LabelEntityType.StorageLocation })
        {
            throw NotRetentionLabel();
        }

        var m = response.Match;
        return new RetentionScanMatchDto(
            m.EntityType,
            m.Id,
            m.Code,
            m.DisplayName,
            m.Status,
            m.Usable,
            m.BlockedReason,
            m.NavigationTarget);
    }

    private static BusinessRuleException NotRetentionLabel() =>
        new(MessageCodes.RetentionScanNotRetentionEntity, "This label is not a retained sample / location");

    private async Task<RetainedSampleDetailDto> MoveCoreAsync(
        int id,
        RetainedSampleEventKind kind,
        MoveRetainedSampleRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (kind is not (RetainedSampleEventKind.PutAway
            or RetainedSampleEventKind.TakenOut
            or RetainedSampleEventKind.Returned
            or RetainedSampleEventKind.Transferred))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionCannotMoveDisposed,
                "Unsupported custody movement kind.");
        }

        var retained = await LoadAndAuthorizeWriteAsync(id, expectedVersion, actingUserId, ct);
        RetentionHelpers.EnsureCustodyOpen(retained);

        var now = _time.GetUtcNow().UtcDateTime;
        var previousStatus = retained.Status;
        var previousSection = retained.SectionId;
        var fromUserId = retained.LastCheckedOutByUserId;
        var fromLocationId = retained.LocationId;
        var fromPosition = retained.Position;
        int? toLocationId = null;
        string? toPosition = null;
        var reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();

        async Task<string?> PlaceAsync(int locationId, int sectionId, string? position)
        {
            var location = await RetentionHelpers.LoadPlacementLocationAsync(_db, _scope, actingUserId, locationId, ct);
            return await RetentionHelpers.ValidateAndNormalizePlacementAsync(_db, location, sectionId, retained.Id, position, ct);
        }

        switch (kind)
        {
            case RetainedSampleEventKind.PutAway:
                if (retained.Status != RetainedSampleStatus.InStorage)
                {
                    throw new BusinessRuleException(
                        MessageCodes.RetentionNotInStorage,
                        "Return the checked-out sample before placing it in storage.");
                }
                if (request.ToLocationId is not int putAwayLocId)
                {
                    throw new NotFoundException(
                        MessageCodes.RetentionLocationNotFound,
                        "Destination storage location is required.");
                }
                toLocationId = putAwayLocId;
                toPosition = await PlaceAsync(putAwayLocId, retained.SectionId, request.ToPosition);
                retained.LocationId = toLocationId;
                retained.Position = toPosition;
                break;

            case RetainedSampleEventKind.TakenOut:
                if (retained.Status != RetainedSampleStatus.InStorage)
                {
                    throw new BusinessRuleException(
                        MessageCodes.RetentionMustBeInStorage,
                        "Retained sample must be in storage to be taken out.");
                }
                retained.Status = RetainedSampleStatus.Out;
                retained.LastCheckedOutAtUtc = now;
                retained.LastCheckedOutByUserId = actingUserId;
                break;

            case RetainedSampleEventKind.Returned:
                if (retained.Status != RetainedSampleStatus.Out)
                {
                    throw new BusinessRuleException(
                        MessageCodes.RetentionNotOut,
                        "Retained sample is not currently checked out.");
                }

                var returnLocId = request.ToLocationId ?? retained.LocationId
                    ?? throw new NotFoundException(
                        MessageCodes.RetentionLocationNotFound,
                        "Destination storage location is required when returning this sample.");
                var returnRawPos = request.ToLocationId is not null ? request.ToPosition : (request.ToPosition ?? retained.Position);
                toLocationId = returnLocId;
                toPosition = await PlaceAsync(returnLocId, retained.SectionId, returnRawPos);

                retained.Status = RetainedSampleStatus.InStorage;
                retained.LocationId = toLocationId;
                retained.Position = toPosition;
                retained.LastCheckedOutAtUtc = null;
                retained.LastCheckedOutByUserId = null;
                break;

            case RetainedSampleEventKind.Transferred:
                if (retained.Status != RetainedSampleStatus.InStorage)
                {
                    throw new BusinessRuleException(
                        MessageCodes.RetentionMustBeInStorage,
                        "Retained sample must be in storage to be transferred.");
                }
                if (request.ToLocationId is not int transferLocId)
                {
                    throw new NotFoundException(
                        MessageCodes.RetentionLocationNotFound,
                        "Destination storage location is required.");
                }
                var toSectionId = request.ToSectionId
                    ?? throw new BusinessRuleException(MessageCodes.RetentionSectionRequired, "Select the destination laboratory.");
                await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, toSectionId, ct);
                toLocationId = transferLocId;
                toPosition = await PlaceAsync(transferLocId, toSectionId, request.ToPosition);
                retained.SectionId = toSectionId;
                retained.LocationId = toLocationId;
                retained.Position = toPosition;
                break;
        }

        _db.CurrentUserId = actingUserId;
        // A custody event advances the record version even when the destination is unchanged.
        _db.Entry(retained).Property(nameof(RetainedSample.LocationId)).IsModified = true;
        _db.RetainedSampleEvents.Add(new RetainedSampleEvent
        {
            RetainedSampleId = retained.Id,
            Kind = kind,
            ActorUserId = actingUserId,
            OccurredAtUtc = now,
            FromLocationId = fromLocationId,
            FromPosition = fromPosition,
            FromUserId = fromUserId,
            ToUserId = retained.LastCheckedOutByUserId,
            ToSectionId = kind == RetainedSampleEventKind.Transferred ? retained.SectionId : null,
            ToLocationId = toLocationId,
            ToPosition = toPosition,
            Reason = reason
        });

        await RecordAuditAsync(
            $"RetainedSample{kind}",
            AuditActionCategory.Other,
            retained.Id,
            retained.SampleId,
            reason: reason ?? $"Recorded custody movement {kind} for {retained.Number}.",
            changes:
            [
                new AuditFieldChange("LocationId", fromLocationId?.ToString(CultureInfo.InvariantCulture), retained.LocationId?.ToString(CultureInfo.InvariantCulture)),
                new AuditFieldChange("Position", fromPosition, retained.Position),
                new AuditFieldChange("Status", previousStatus.ToString(), retained.Status.ToString()),
                new AuditFieldChange("SectionId", previousSection.ToString(CultureInfo.InvariantCulture), retained.SectionId.ToString(CultureInfo.InvariantCulture))
            ],
            ct);

        await _db.SaveChangesAsync(ct);
        return await _register.GetByIdAsync(retained.Id, actingUserId, ct);
    }

    private async Task<RetainedSampleDetailDto> WithdrawCoreAsync(
        int id,
        WithdrawRetainedSampleRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (request.Quantity <= 0m)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionQuantityPositive,
                "Withdrawal quantity must be greater than zero.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionReasonRequired,
                "A reason is required when withdrawing from a retained sample.");
        }

        var retained = await LoadAndAuthorizeWriteAsync(id, expectedVersion, actingUserId, ct);
        RetentionHelpers.EnsureCustodyOpen(retained);

        if (request.Quantity > retained.RemainingQuantity)
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionInsufficientQuantity,
                $"Cannot withdraw more than remaining quantity ({retained.RemainingQuantity.ToString(CultureInfo.InvariantCulture)} {retained.Unit}).",
                new Dictionary<string, string>
                {
                    ["remaining"] = $"{retained.RemainingQuantity.ToString(CultureInfo.InvariantCulture)} {retained.Unit}"
                });
        }

        // Rule 3.2 Answer #3: check ONLY existence, Kind == Oos, and that it covers retained.SampleId.
        if (request.OosInvestigationId is int oosId)
        {
            var oos = await _db.OosInvestigations
                .AsNoTracking()
                .Where(o => o.Id == oosId)
                .Select(o => new { o.Id, o.Kind, o.SampleId })
                .FirstOrDefaultAsync(ct);

            if (oos is null || oos.Kind != OosInvestigationKind.Oos)
            {
                throw new NotFoundException(
                    MessageCodes.RetentionOosNotFound,
                    "Referenced OOS investigation was not found.");
            }

            if (oos.SampleId != retained.SampleId)
            {
                throw new BusinessRuleException(
                    MessageCodes.RetentionOosSampleMismatch,
                    "The referenced OOS investigation does not cover this sample.");
            }
        }

        var oldRemaining = retained.RemainingQuantity;
        var reason = request.Reason.Trim();
        var now = _time.GetUtcNow().UtcDateTime;

        _db.CurrentUserId = actingUserId;
        retained.RemainingQuantity = oldRemaining - request.Quantity;

        _db.RetainedSampleEvents.Add(new RetainedSampleEvent
        {
            RetainedSampleId = retained.Id,
            Kind = RetainedSampleEventKind.Withdrawn,
            ActorUserId = actingUserId,
            OccurredAtUtc = now,
            QuantityDelta = -request.Quantity,
            Purpose = reason,
            Reason = reason,
            OosInvestigationId = request.OosInvestigationId
        });

        await RecordAuditAsync(
            "RetainedSampleWithdrawn",
            AuditActionCategory.Other,
            retained.Id,
            retained.SampleId,
            reason: reason,
            changes:
            [
                new AuditFieldChange("RemainingQuantity", FormatQty(oldRemaining, retained.Unit), FormatQty(retained.RemainingQuantity, retained.Unit))
            ],
            ct);

        await _db.SaveChangesAsync(ct);
        return await _register.GetByIdAsync(retained.Id, actingUserId, ct);
    }

    private async Task<RetainedSampleDetailDto> CorrectCoreAsync(
        int id,
        CorrectRetainedSampleQuantityRequest request,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (request.NewRemainingQuantity < 0m || request.NewRemainingQuantity >= RetentionHelpers.MaxQuantityExclusive)
        {
            throw new BusinessRuleException(
                MessageCodes.SampleRetentionQuantityTooLarge,
                "Corrected remaining quantity must be between 0 and 1,000,000.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            throw new BusinessRuleException(
                MessageCodes.RetentionReasonRequired,
                "A reason is required to correct a retained sample quantity.");
        }

        var retained = await LoadAndAuthorizeWriteAsync(id, expectedVersion, actingUserId, ct);
        RetentionHelpers.EnsureCustodyOpen(retained);

        var oldRemaining = retained.RemainingQuantity;
        if (!await _db.RetainedSampleEvents.AsNoTracking().AnyAsync(
            e => e.Id == request.CorrectsEventId && e.RetainedSampleId == retained.Id, ct))
            throw new NotFoundException(MessageCodes.RetentionEventNotFound, "The custody event to correct was not found for this retained sample.");

        var delta = request.NewRemainingQuantity - oldRemaining;
        var reason = request.Reason.Trim();
        var now = _time.GetUtcNow().UtcDateTime;

        _db.CurrentUserId = actingUserId;
        retained.RemainingQuantity = request.NewRemainingQuantity;
        _db.Entry(retained).Property(nameof(RetainedSample.RemainingQuantity)).IsModified = true;

        _db.RetainedSampleEvents.Add(new RetainedSampleEvent
        {
            RetainedSampleId = retained.Id,
            Kind = RetainedSampleEventKind.Corrected,
            ActorUserId = actingUserId,
            OccurredAtUtc = now,
            QuantityDelta = delta,
            CorrectsEventId = request.CorrectsEventId,
            Reason = reason
        });

        await RecordAuditAsync(
            "RetainedSampleQuantityCorrected",
            AuditActionCategory.Other,
            retained.Id,
            retained.SampleId,
            reason: reason,
            changes:
            [
                new AuditFieldChange("RemainingQuantity", FormatQty(oldRemaining, retained.Unit), FormatQty(retained.RemainingQuantity, retained.Unit))
            ],
            ct);

        await _db.SaveChangesAsync(ct);
        return await _register.GetByIdAsync(retained.Id, actingUserId, ct);
    }

    private async Task<RetainedSample> LoadAndAuthorizeWriteAsync(
        int id,
        uint expectedVersion,
        int actingUserId,
        CancellationToken ct)
    {
        var retained = await _db.RetainedSamples
            .FirstOrDefaultAsync(r => r.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.RetentionSampleNotFound,
                "Retained sample not found.");

        await RetentionHelpers.EnsureSectionWriteAccessAsync(_scope, actingUserId, retained.SectionId, ct);
        RetentionHelpers.EnsureVersionMatches(retained, expectedVersion);
        return retained;
    }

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
        if (_audit is null)
        {
            return;
        }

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
