using System.Globalization;
using System.Text.Json;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Application.Services;

public record StartPreparationRequest(int SolutionMasterId, int? HplcMethodId);
// Material lines send MaterialId + QuantityUsed; PreparedSolution lines send SourcePreparationId
// (QuantityUsed optional, never deducted); Text lines send nothing.
public record PreparationComponentInput(int ComponentId, int? MaterialId, decimal? QuantityUsed, int? SourcePreparationId = null);
// The autoclave fields are required at completion when the recipe needs sterilization, and
// must be left null otherwise.
public record SavePreparationRequest(
    List<PreparationComponentInput> Components, decimal? FinalVolumeMl, decimal? MeasuredPh,
    int? AutoclaveEquipmentId = null, string? AutoclaveProgram = null, string? LoadType = null,
    decimal? AutoclaveTemperature = null, int? AutoclaveCycleTime = null, int? AutoclaveCycleNumber = null,
    CapturedValueInput? MeasuredPhCapture = null);
public record CompletePreparationRequest(string Password, string? Comment);
public record LotOption(int MaterialId, string BatchNumber, DateTime? ExpiryDate, decimal QuantityRemaining, MaterialUnit Unit, bool Usable, string? Reason, decimal? Purity);
public record SourcePreparationOption(int PreparationId, string? Code, DateTime? PreparedAt, DateTime? ExpiresAt, ApprovalGateStatus? ApprovalStatus, bool Usable, string? Reason);

// Solution Preparation area (HPLC chain S4, spec 4): prepares Mobile
// Phases, Diluents, Reagents, Neutralizers and Titrants from the Solution
// master against real Material stock lots (and, for the general types,
// against prepared bottles of other solutions - recorded, never deducted). Start snapshots the master (D7); Save records the
// picked lots and quantities; Complete is one signed SaveChangesAsync that
// deducts stock (MaterialService.ConsumeAsync), allocates a code
// (SolutionPreparationCode), sets an expiry and, when the recipe needs a
// release, leaves the record PendingReview (SolutionPreparationReleaseService
// decides it). Cancel/Discard close the
// record without restoring stock. ExpireDueAsync is called by
// SolutionPreparationExpiryWorker (API layer) every 5 minutes.
public class SolutionPreparationService
{
    private static readonly JsonSerializerOptions JsonOptions = SnapshotJson.Options;

    private readonly IMicroLimsDbContext _db;
    private readonly IUserSectionScopeService _scope;
    private readonly MaterialService _materials;
    private readonly IElectronicSignatureService _signatures;
    private readonly ILabClock _clock;
    private readonly CapturedValueService? _capturedValues;

    public SolutionPreparationService(
        IMicroLimsDbContext db,
        IUserSectionScopeService scope,
        MaterialService materials,
        IElectronicSignatureService signatures,
        ILabClock? clock = null,
        CapturedValueService? capturedValues = null)
    {
        _db = db;
        _scope = scope;
        _materials = materials;
        _signatures = signatures;
        _clock = clock ?? LabClock.Default;
        _capturedValues = capturedValues;
    }

    public async Task<List<SolutionPreparationListItem>> GetAllAsync(int userId, SolutionPreparationStatus? status, SolutionType? type, CancellationToken ct = default)
    {
        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var query = ListQuery();

        if (scope != null) query = query.Where(p => scope.Contains(p.SectionId));
        if (type.HasValue) query = query.Where(p => p.Type == type.Value);

        var rows = await query.OrderByDescending(p => p.StartedAt).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, ct);

        return status.HasValue ? items.Where(i => i.EffectiveStatus == status.Value).ToList() : items;
    }

    public async Task<SolutionPreparationResponse> GetByIdAsync(int id, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct, SectionAccess.Read);
        return await BuildResponseAsync(prep, ct);
    }

    public async Task<SolutionPreparationResponse> StartAsync(StartPreparationRequest r, int userId, CancellationToken ct = default)
    {
        var solution = await LoadSolutionForSnapshotAsync(r.SolutionMasterId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SolutionMasterNotFound,
                $"Solution master {r.SolutionMasterId} not found.",
                new Dictionary<string, string> { ["solutionMasterId"] = r.SolutionMasterId.ToString(CultureInfo.InvariantCulture) });

        var scope = await _scope.GetMemberSectionIdsAsync(userId, ct);
        if (scope != null && !scope.Contains(solution.SectionId))
            throw new NotFoundException(
                MessageCodes.SolutionMasterNotFound,
                $"Solution master {r.SolutionMasterId} not found.",
                new Dictionary<string, string> { ["solutionMasterId"] = r.SolutionMasterId.ToString(CultureInfo.InvariantCulture) });

        if (!solution.IsActive)
            throw new BusinessRuleException(
                MessageCodes.SolutionMasterInactive,
                $"Solution \"{solution.Name}\" is inactive.",
                new Dictionary<string, string> { ["name"] = solution.Name });

        HplcMethod? method = null;
        if (solution.Type == SolutionType.MobilePhase)
        {
            if (!r.HplcMethodId.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.SolutionHplcMethodRequired,
                    "An HPLC method is required to start a mobile phase preparation.");

            method = await _db.HplcMethods.Include(m => m.MobilePhases)
                .FirstOrDefaultAsync(m => m.Id == r.HplcMethodId.Value, ct)
                ?? throw new NotFoundException(
                    MessageCodes.SolutionHplcMethodNotFound,
                    $"HPLC method {r.HplcMethodId} not found.",
                    new Dictionary<string, string> { ["hplcMethodId"] = r.HplcMethodId.Value.ToString(CultureInfo.InvariantCulture) });

            if (method.SectionId != solution.SectionId)
                throw new BusinessRuleException(
                    MessageCodes.SolutionHplcMethodWrongLab,
                    "The HPLC method belongs to another laboratory.");

            if (!method.IsActive)
                throw new BusinessRuleException(
                    MessageCodes.SolutionHplcMethodInactive,
                    $"HPLC method \"{method.Name}\" is inactive.",
                    new Dictionary<string, string> { ["name"] = method.Name });

            if (!method.MobilePhases.Any(mp => mp.SolutionMasterId == solution.Id))
                throw new BusinessRuleException(
                    MessageCodes.SolutionHplcMethodDoesNotUseMobilePhase,
                    "That method does not use this mobile phase.");
        }
        else if (r.HplcMethodId.HasValue)
        {
            throw new BusinessRuleException(
                MessageCodes.SolutionHplcMethodOnlyForMobilePhase,
                "An HPLC method only applies to mobile phase preparations.");
        }

        var snapshotJson = JsonSerializer.Serialize(SolutionMasterResponse.From(solution), JsonOptions);
        var startedAt = _clock.UtcNow.UtcDateTime;

        var prep = new SolutionPreparation
        {
            SectionId = solution.SectionId,
            SolutionMasterId = solution.Id,
            Type = solution.Type,
            RecipeSnapshotJson = snapshotJson,
            HplcMethodId = method?.Id,
            Status = SolutionPreparationStatus.InProgress,
            StartedByUserId = userId,
            StartedAt = startedAt,
        };

        var order = 1;
        foreach (var c in solution.Components.OrderBy(c => c.Order))
        {
            prep.Components.Add(new SolutionPreparationComponent
            {
                Order = order++,
                Kind = c.Kind,
                MaterialMasterEntryId = c.MaterialMasterEntryId,
                SourceSolutionMasterId = c.SourceSolutionMasterId,
                Text = c.Text,
                EntryCode = c.MaterialMasterEntry?.Code ?? string.Empty,
                EntryName = c.Kind == SolutionComponentKind.PreparedSolution
                    ? c.SourceSolutionMaster?.Name ?? string.Empty
                    : c.MaterialMasterEntry?.Name ?? string.Empty,
                RecipeQuantity = c.Quantity,
                RecipeUnit = c.Unit,
            });
        }

        prep.StatusHistory.Add(new SolutionPreparationStatusHistory
        {
            FromStatus = null,
            ToStatus = SolutionPreparationStatus.InProgress,
            ChangedByUserId = userId,
            ChangedAt = startedAt,
        });

        _db.CurrentUserId = userId;
        _db.SolutionPreparations.Add(prep);
        await _db.SaveChangesAsync(ct);

        return await GetByIdAsync(prep.Id, userId, ct);
    }

    public async Task<SolutionPreparationResponse> SaveAsync(int id, SavePreparationRequest r, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct);

        if (prep.Status != SolutionPreparationStatus.InProgress)
            throw new BusinessRuleException(
                MessageCodes.SolutionPreparationClosed,
                "This preparation is closed.");

        var today = _clock.LabToday;
        var now = _clock.UtcNow.UtcDateTime;
        var snapshot = ReadSnapshot(prep);

        foreach (var input in r.Components)
        {
            var component = prep.Components.FirstOrDefault(c => c.Id == input.ComponentId)
                ?? throw new BusinessRuleException(
                    MessageCodes.SolutionComponentNotInPreparation,
                    $"Component {input.ComponentId} does not belong to this preparation.",
                    new Dictionary<string, string> { ["componentId"] = input.ComponentId.ToString(CultureInfo.InvariantCulture) });

            if (component.Kind == SolutionComponentKind.Text)
            {
                if (input.MaterialId.HasValue || input.SourcePreparationId.HasValue || input.QuantityUsed.HasValue)
                    throw new BusinessRuleException(
                        MessageCodes.SolutionTextLineNothingToPick,
                        "A text line has nothing to pick.");
                continue;
            }

            if (component.Kind == SolutionComponentKind.PreparedSolution)
            {
                if (input.MaterialId.HasValue)
                    throw new BusinessRuleException(
                        MessageCodes.SolutionComponentRequiresPreparedBottle,
                        $"{component.EntryName} is a prepared solution: pick a prepared bottle, not a stock lot.",
                        new Dictionary<string, string> { ["entryName"] = component.EntryName });

                if (!input.SourcePreparationId.HasValue)
                {
                    component.SourcePreparationId = null;
                    component.QuantityUsed = null;
                    continue;
                }

                if (input.QuantityUsed.HasValue && input.QuantityUsed.Value <= 0)
                    throw new BusinessRuleException(
                        MessageCodes.SolutionComponentQuantityInvalid,
                        $"Quantity used for \"{component.EntryName}\" must be greater than zero.",
                        new Dictionary<string, string> { ["entryName"] = component.EntryName });

                var source = await _db.SolutionPreparations.AsNoTracking().FirstOrDefaultAsync(p => p.Id == input.SourcePreparationId.Value, ct)
                    ?? throw new NotFoundException(
                        MessageCodes.SolutionPreparationNotFound,
                        $"Solution preparation {input.SourcePreparationId} not found.",
                        new Dictionary<string, string> { ["preparationId"] = input.SourcePreparationId.Value.ToString(CultureInfo.InvariantCulture) });

                var sourceCheck = CheckSource(source, component, prep.SectionId, now);
                if (!sourceCheck.Usable)
                    throw new BusinessRuleException(
                        MessageCodes.SolutionComponentPreparationUnusable,
                        $"{component.EntryName} (preparation {source.Code}): {sourceCheck.Reason}",
                        new Dictionary<string, string>
                        {
                            ["entryName"] = component.EntryName,
                            ["code"] = source.Code ?? string.Empty,
                            ["reason"] = sourceCheck.Reason ?? string.Empty
                        });

                component.SourcePreparationId = source.Id;
                component.QuantityUsed = input.QuantityUsed;
                continue;
            }

            if (input.SourcePreparationId.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.SolutionComponentRequiresStockLot,
                    $"{component.EntryName} is a stock material: pick a lot, not a prepared bottle.",
                    new Dictionary<string, string> { ["entryName"] = component.EntryName });

            if (!input.MaterialId.HasValue)
            {
                component.MaterialId = null;
                component.QuantityUsed = null;
                continue;
            }

            if (input.QuantityUsed.HasValue && input.QuantityUsed.Value <= 0)
                throw new BusinessRuleException(
                    MessageCodes.SolutionComponentQuantityInvalid,
                    $"Quantity used for \"{component.EntryName}\" must be greater than zero.",
                    new Dictionary<string, string> { ["entryName"] = component.EntryName });

            var lot = await _db.Materials.FirstOrDefaultAsync(m => m.Id == input.MaterialId.Value, ct)
                ?? throw new NotFoundException(
                    MessageCodes.MediaAdditiveMaterialNotFound,
                    $"Material {input.MaterialId} not found.",
                    new Dictionary<string, string> { ["materialId"] = input.MaterialId.Value.ToString(CultureInfo.InvariantCulture) });

            if (lot.SectionId != prep.SectionId)
                throw new BusinessRuleException(
                    MessageCodes.SolutionLotWrongLab,
                    $"Lot \"{lot.LotLabel}\" belongs to another laboratory.",
                    new Dictionary<string, string> { ["lotLabel"] = lot.LotLabel });

            var check = LotUsability.Check(lot, component.MaterialMasterEntryId!.Value, input.QuantityUsed, today);
            if (!check.Usable)
                throw new BusinessRuleException(
                    MessageCodes.SolutionComponentLotUnusable,
                    $"{component.EntryName} (lot {lot.LotLabel}): {check.Reason}",
                    new Dictionary<string, string>
                    {
                        ["entryName"] = component.EntryName,
                        ["lotLabel"] = lot.LotLabel,
                        ["reason"] = check.Reason ?? string.Empty
                    });

            component.MaterialId = lot.Id;
            component.QuantityUsed = input.QuantityUsed;
        }

        if (r.FinalVolumeMl.HasValue && r.FinalVolumeMl.Value <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionFinalVolumeInvalid,
                "Final volume must be greater than zero.");

        decimal? resolvedPh = null;
        ValueProvenance? resolvedPhProvenance = null;
        int? phReadingId = null;

        if (r.MeasuredPhCapture is not null || r.MeasuredPh.HasValue)
        {
            if (_capturedValues is not null)
            {
                (resolvedPh, resolvedPhProvenance, phReadingId) = await _capturedValues.ResolveFieldWithoutUseAsync(
                    r.MeasuredPhCapture,
                    r.MeasuredPh,
                    new CapturedFieldSpec(InstrumentReadingKind.Ph, "pH", prep.SectionId),
                    ct);
            }
            else
            {
                resolvedPh = r.MeasuredPhCapture?.Value ?? r.MeasuredPh;
            }

            if (resolvedPh.HasValue && (resolvedPh.Value < 0 || resolvedPh.Value > 14))
                throw new BusinessRuleException(
                    MessageCodes.SolutionMeasuredPhOutOfRange,
                    "Measured pH must be between 0 and 14.");
        }

        await ApplySterilizationAsync(prep, snapshot, r, ct);

        await UnitOfWork.RunAsync(_db, async () =>
        {
            prep.FinalVolumeMl = r.FinalVolumeMl;
            prep.MeasuredPh = resolvedPh;
            prep.MeasuredPhProvenance = resolvedPhProvenance;

            _db.CurrentUserId = userId;
            await _db.SaveChangesAsync(ct);

            if (_capturedValues is not null && phReadingId.HasValue)
            {
                await _capturedValues.RecordReadingUsesAsync(
                    [(phReadingId.Value, nameof(SolutionPreparation), prep.Id, nameof(SolutionPreparation.MeasuredPh))],
                    userId,
                    ct);
            }
        }, ct);

        return await GetByIdAsync(id, userId, ct);
    }

    public async Task<List<LotOption>> GetLotOptionsAsync(int id, int componentId, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct, SectionAccess.Read);

        var component = prep.Components.FirstOrDefault(c => c.Id == componentId)
            ?? throw new NotFoundException(
                MessageCodes.SolutionComponentNotFoundOnPreparation,
                $"Component {componentId} not found on this preparation.",
                new Dictionary<string, string> { ["componentId"] = componentId.ToString(CultureInfo.InvariantCulture) });

        if (component.Kind != SolutionComponentKind.Material)
            throw new BusinessRuleException(
                MessageCodes.SolutionComponentNotStockMaterial,
                $"{component.EntryName} is not a stock material.",
                new Dictionary<string, string> { ["entryName"] = component.EntryName });

        var today = _clock.LabToday;
        var lots = await _db.Materials.AsNoTracking()
            .Where(m => m.SectionId == prep.SectionId && m.MaterialMasterEntryId == component.MaterialMasterEntryId)
            .OrderBy(m => m.ExpiryDate)
            .ToListAsync(ct);

        return lots.Select(lot =>
        {
            var check = LotUsability.Check(lot, component.MaterialMasterEntryId!.Value, component.QuantityUsed, today);
            return new LotOption(lot.Id, lot.LotLabel, lot.ExpiryDate, lot.QuantityRemaining, lot.Unit, check.Usable, check.Reason, lot.Purity);
        }).ToList();
    }

    // Prepared bottles of the component's source recipe, usable or not (with the
    // reason), for the PreparedSolution picker. Valid = same laboratory, Prepared and
    // unexpired, and released when the source recipe needs a release.
    public async Task<List<SourcePreparationOption>> GetSourcePreparationsAsync(int id, int componentId, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct, SectionAccess.Read);

        var component = prep.Components.FirstOrDefault(c => c.Id == componentId)
            ?? throw new NotFoundException(
                MessageCodes.SolutionComponentNotFoundOnPreparation,
                $"Component {componentId} not found on this preparation.",
                new Dictionary<string, string> { ["componentId"] = componentId.ToString(CultureInfo.InvariantCulture) });

        if (component.Kind != SolutionComponentKind.PreparedSolution)
            throw new BusinessRuleException(
                MessageCodes.SolutionComponentNotPreparedSolution,
                $"{component.EntryName} is not a prepared solution.",
                new Dictionary<string, string> { ["entryName"] = component.EntryName });

        var now = _clock.UtcNow.UtcDateTime;
        var candidates = await _db.SolutionPreparations.AsNoTracking()
            .Where(p => p.SectionId == prep.SectionId && p.SolutionMasterId == component.SourceSolutionMasterId
                && p.Code != null
                && (p.Status == SolutionPreparationStatus.Prepared || p.Status == SolutionPreparationStatus.Expired))
            .OrderByDescending(p => p.PreparedAt)
            .ToListAsync(ct);

        return candidates.Select(p =>
        {
            var check = CheckSource(p, component, prep.SectionId, now);
            return new SourcePreparationOption(p.Id, p.Code, p.PreparedAt, p.ExpiresAt, p.ApprovalStatus, check.Usable, check.Reason);
        }).ToList();
    }

    // One SaveChangesAsync: signs first (a wrong password must leave
    // nothing else persisted - ElectronicSignatureService.SignAsync's
    // failure path saves its own audit row immediately, so nothing may be
    // mutated before it succeeds), then consumes stock and allocates the
    // code. A code clash is reported, not retried (Review Focus: "one
    // succeeds, the other gets the clash message and can sign again").
    public async Task<SolutionPreparationResponse> CompleteAsync(int id, CompletePreparationRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct);

        if (prep.Status != SolutionPreparationStatus.InProgress)
            throw new BusinessRuleException(
                MessageCodes.SolutionPreparationClosed,
                "This preparation is closed.");

        if (prep.Components.Any(c => c.Kind == SolutionComponentKind.Material && (!c.MaterialId.HasValue || !c.QuantityUsed.HasValue)))
            throw new BusinessRuleException(
                MessageCodes.SolutionComponentLotAndQuantityRequired,
                "Every component needs a lot and a quantity before completion.");

        if (prep.Components.Any(c => c.Kind == SolutionComponentKind.PreparedSolution && !c.SourcePreparationId.HasValue))
            throw new BusinessRuleException(
                MessageCodes.SolutionComponentPreparedBottleRequired,
                "Every prepared solution component needs a prepared bottle before completion.");

        if (!prep.FinalVolumeMl.HasValue)
            throw new BusinessRuleException(
                MessageCodes.SolutionFinalVolumeRequired,
                "Final volume is required before completion.");

        var snapshot = ReadSnapshot(prep);

        if (snapshot.PhTarget.HasValue)
        {
            if (!prep.MeasuredPh.HasValue)
                throw new BusinessRuleException(
                    MessageCodes.SolutionMeasuredPhRequired,
                    "Measured pH is required before completion.");

            if (snapshot.PhTolerance.HasValue)
            {
                var diff = Math.Abs(prep.MeasuredPh.Value - snapshot.PhTarget.Value);
                if (diff > snapshot.PhTolerance.Value)
                    throw new BusinessRuleException(
                        MessageCodes.SolutionMeasuredPhOutOfTolerance,
                        $"Measured pH {prep.MeasuredPh.Value} is outside {snapshot.PhTarget.Value} ± {snapshot.PhTolerance.Value}.",
                        new Dictionary<string, string>
                        {
                            ["measured"] = prep.MeasuredPh.Value.ToString(CultureInfo.InvariantCulture),
                            ["target"] = snapshot.PhTarget.Value.ToString(CultureInfo.InvariantCulture),
                            ["tolerance"] = snapshot.PhTolerance.Value.ToString(CultureInfo.InvariantCulture)
                        });
            }
        }

        await ValidateSterilizationAsync(prep, snapshot, ct);

        var today = _clock.LabToday;
        var picks = new List<(SolutionPreparationComponent Component, Material Lot)>();
        foreach (var component in prep.Components.Where(c => c.Kind == SolutionComponentKind.Material))
        {
            var lot = await _db.Materials.FirstOrDefaultAsync(m => m.Id == component.MaterialId!.Value, ct)
                ?? throw new BusinessRuleException(
                    MessageCodes.SolutionSelectedLotMissing,
                    $"{component.EntryName}: the selected lot no longer exists.",
                    new Dictionary<string, string> { ["entryName"] = component.EntryName });

            var check = LotUsability.Check(lot, component.MaterialMasterEntryId!.Value, component.QuantityUsed, today);
            if (!check.Usable)
                throw new BusinessRuleException(
                    MessageCodes.SolutionComponentLotUnusable,
                    $"{component.EntryName} (lot {lot.LotLabel}): {check.Reason}",
                    new Dictionary<string, string>
                    {
                        ["entryName"] = component.EntryName,
                        ["lotLabel"] = lot.LotLabel,
                        ["reason"] = check.Reason ?? string.Empty
                    });

            picks.Add((component, lot));
        }

        // Prepared bottles are re-checked (they may have expired or been rejected since
        // they were picked) but never deducted.
        var nowCheck = _clock.UtcNow.UtcDateTime;
        foreach (var component in prep.Components.Where(c => c.Kind == SolutionComponentKind.PreparedSolution))
        {
            var source = await _db.SolutionPreparations.AsNoTracking().FirstOrDefaultAsync(p => p.Id == component.SourcePreparationId!.Value, ct)
                ?? throw new BusinessRuleException(
                    MessageCodes.SolutionSelectedPreparationMissing,
                    $"{component.EntryName}: the selected preparation no longer exists.",
                    new Dictionary<string, string> { ["entryName"] = component.EntryName });

            var check = CheckSource(source, component, prep.SectionId, nowCheck);
            if (!check.Usable)
                throw new BusinessRuleException(
                    MessageCodes.SolutionComponentPreparationUnusable,
                    $"{component.EntryName} (preparation {source.Code}): {check.Reason}",
                    new Dictionary<string, string>
                    {
                        ["entryName"] = component.EntryName,
                        ["code"] = source.Code ?? string.Empty,
                        ["reason"] = check.Reason ?? string.Empty
                    });
        }

        // Signs first - see the method comment. Only after this succeeds
        // does anything below mutate tracked state.
        var signature = await _signatures.SignAsync(
            userId, r.Password, SignatureMeaning.PreparationConfirmed, "SolutionPreparation", prep.Id, r.Comment, ip);

        foreach (var (component, lot) in picks)
        {
            await _materials.ConsumeAsync(lot.Id, lot.MaterialType, component.QuantityUsed!.Value, userId);
        }

        var nowUtc = _clock.UtcNow.UtcDateTime;
        var labLocal = _clock.ToLabLocal(nowUtc);
        var methodAbbreviation = prep.Type == SolutionType.MobilePhase ? prep.HplcMethod?.Abbreviation : null;
        var head = SolutionPreparationCode.Head(prep.Type, methodAbbreviation);
        prep.Code = await SolutionPreparationCode.NextAsync(
            _db.SolutionPreparations.Where(p => p.Code != null).Select(p => p.Code!), head, labLocal, ct);

        prep.PreparedByUserId = userId;
        prep.PreparedAt = nowUtc;
        prep.ExpiresAt = ShelfLifeExpiry(nowUtc, snapshot.ShelfLifeValue, snapshot.ShelfLifeUnit);
        prep.Status = SolutionPreparationStatus.Prepared;
        prep.Signature = signature;
        prep.ApprovalStatus = snapshot.ReleaseRequired ? ApprovalGateStatus.PendingReview : null;

        prep.StatusHistory.Add(new SolutionPreparationStatusHistory
        {
            FromStatus = SolutionPreparationStatus.InProgress,
            ToStatus = SolutionPreparationStatus.Prepared,
            ChangedByUserId = userId,
            ChangedAt = nowUtc,
            Reason = r.Comment,
        });

        _db.CurrentUserId = userId;
        if (!await _db.TrySaveChangesAsync(UniqueIndexNames.SolutionPreparationCode))
            throw new BusinessRuleException(
                MessageCodes.SolutionCodeClash,
                "Another preparation took that code at the same moment - sign again.");

        return await GetByIdAsync(id, userId, ct);
    }

    public async Task<SolutionPreparationResponse> CancelAsync(int id, string reason, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct);

        if (prep.Status != SolutionPreparationStatus.InProgress)
            throw new BusinessRuleException(
                MessageCodes.SolutionPreparationClosed,
                "This preparation is closed.");

        var trimmedReason = ValidateReason(reason);
        var now = _clock.UtcNow.UtcDateTime;

        prep.Status = SolutionPreparationStatus.Cancelled;
        prep.StatusHistory.Add(new SolutionPreparationStatusHistory
        {
            FromStatus = SolutionPreparationStatus.InProgress,
            ToStatus = SolutionPreparationStatus.Cancelled,
            ChangedByUserId = userId,
            ChangedAt = now,
            Reason = trimmedReason,
        });

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(ct);

        return await GetByIdAsync(id, userId, ct);
    }

    public async Task<SolutionPreparationResponse> DiscardAsync(int id, string reason, int userId, CancellationToken ct = default)
    {
        var prep = await LoadPrepAsync(id, ct);
        await EnsureAccessAsync(prep, userId, ct);

        var now = _clock.UtcNow.UtcDateTime;
        if (SolutionPreparationResponse.EffectiveStatusOf(prep, now) != SolutionPreparationStatus.Prepared)
            throw new BusinessRuleException(
                MessageCodes.SolutionPreparationClosed,
                "This preparation is closed.");

        var trimmedReason = ValidateReason(reason);

        prep.Status = SolutionPreparationStatus.Discarded;
        prep.StatusHistory.Add(new SolutionPreparationStatusHistory
        {
            FromStatus = SolutionPreparationStatus.Prepared,
            ToStatus = SolutionPreparationStatus.Discarded,
            ChangedByUserId = userId,
            ChangedAt = now,
            Reason = trimmedReason,
        });

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(ct);

        return await GetByIdAsync(id, userId, ct);
    }

    // Prepared + unexpired (and released, when the recipe needs a release - a
    // PendingReview or Rejected preparation is not offered), for the given solution (and, for a mobile
    // phase, the method it was prepared for). S6 (HPLC workspace) uses
    // this to offer preparations for a run's mobile phase channels.
    public async Task<List<SolutionPreparationListItem>> GetAvailableAsync(int userId, int solutionMasterId, int? hplcMethodId, CancellationToken ct = default)
    {
        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var now = _clock.UtcNow.UtcDateTime;

        var query = ListQuery().Where(p =>
            p.SolutionMasterId == solutionMasterId
            && p.Status == SolutionPreparationStatus.Prepared
            && (!p.ExpiresAt.HasValue || p.ExpiresAt.Value > now)
            && (p.ApprovalStatus == null || p.ApprovalStatus == ApprovalGateStatus.Approved));

        if (scope != null) query = query.Where(p => scope.Contains(p.SectionId));
        if (hplcMethodId.HasValue) query = query.Where(p => p.HplcMethodId == hplcMethodId.Value);

        var rows = await query.OrderByDescending(p => p.PreparedAt).ToListAsync(ct);
        return await ToListItemsAsync(rows, ct);
    }

    // Prepared solutions that can be picked as a media additive (or any other free pick): general
    // types (Diluent, Reagent, Neutralizer), Prepared and unexpired, released when the recipe needs
    // release, in the caller's readable sections (optionally one section).
    public async Task<List<SolutionPreparationListItem>> GetUsableAsync(int userId, int? sectionId, CancellationToken ct = default)
    {
        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var now = _clock.UtcNow.UtcDateTime;

        var query = ListQuery().Where(p =>
            (p.Type == SolutionType.Diluent || p.Type == SolutionType.Reagent || p.Type == SolutionType.Neutralizer)
            && p.Status == SolutionPreparationStatus.Prepared
            && (!p.ExpiresAt.HasValue || p.ExpiresAt.Value > now)
            && (p.ApprovalStatus == null || p.ApprovalStatus == ApprovalGateStatus.Approved));

        if (scope != null) query = query.Where(p => scope.Contains(p.SectionId));
        if (sectionId.HasValue) query = query.Where(p => p.SectionId == sectionId.Value);

        var rows = await query.OrderByDescending(p => p.PreparedAt).ToListAsync(ct);
        return await ToListItemsAsync(rows, ct);
    }

    // Traceability: which preparations consumed a given stock lot (Material
    // lot view "Consumed by preparations" list).
    public async Task<List<SolutionPreparationListItem>> GetByLotAsync(int materialId, int userId, CancellationToken ct = default)
    {
        var scope = await _scope.GetReadableSectionIdsAsync(userId, ct);
        var query = ListQuery().Where(p => p.Components.Any(c => c.MaterialId == materialId));

        if (scope != null) query = query.Where(p => scope.Contains(p.SectionId));

        var rows = await query.OrderByDescending(p => p.StartedAt).ToListAsync(ct);
        return await ToListItemsAsync(rows, ct);
    }

    // SolutionPreparationExpiryWorker calls this every 5 minutes. Every
    // read also treats Prepared && ExpiresAt <= now as Expired, so this
    // only matters for what a plain Status filter sees, not correctness.
    public async Task<int> ExpireDueAsync(CancellationToken ct = default)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var due = await _db.SolutionPreparations
            .Where(p => p.Status == SolutionPreparationStatus.Prepared && p.ExpiresAt != null && p.ExpiresAt <= now)
            .ToListAsync(ct);

        if (due.Count == 0) return 0;

        foreach (var p in due)
        {
            p.Status = SolutionPreparationStatus.Expired;
            _db.SolutionPreparationStatusHistories.Add(new SolutionPreparationStatusHistory
            {
                SolutionPreparationId = p.Id,
                FromStatus = SolutionPreparationStatus.Prepared,
                ToStatus = SolutionPreparationStatus.Expired,
                ChangedByUserId = null,
                ChangedAt = now,
                Reason = "Expired automatically",
            });
        }

        _db.CurrentUserId = null;
        await _db.SaveChangesAsync(ct);
        return due.Count;
    }

    public readonly record struct SolutionUsabilityCheck(
        SolutionPreparationStatus EffectiveStatus,
        ApprovalGateStatus? ApprovalStatus)
    {
        public bool IsUsable =>
            EffectiveStatus == SolutionPreparationStatus.Prepared
            && ApprovalStatus is null or ApprovalGateStatus.Approved;
    }

    public static SolutionUsabilityCheck EvaluateUsability(SolutionPreparation source, DateTime nowUtc) =>
        new(SolutionPreparationResponse.EffectiveStatusOf(source, nowUtc), source.ApprovalStatus);

    public static SolutionMasterResponse? TryReadSnapshot(string? recipeSnapshotJson)
    {
        if (string.IsNullOrWhiteSpace(recipeSnapshotJson))
            return null;

        return JsonSerializer.Deserialize<SolutionMasterResponse>(recipeSnapshotJson, JsonOptions);
    }

    private static SolutionMasterResponse ReadSnapshot(SolutionPreparation prep) =>
        TryReadSnapshot(prep.RecipeSnapshotJson)
            ?? throw new BusinessRuleException(
                MessageCodes.SolutionSnapshotUnreadable,
                "The preparation's recipe snapshot could not be read.");

    // A prepared bottle may stand in for a PreparedSolution line when it is a Prepared,
    // unexpired preparation of the line's source recipe in the same laboratory, and is
    // released when its recipe needs a release (ApprovalStatus null = no release needed).
    private static LotCheck CheckSource(SolutionPreparation source, SolutionPreparationComponent component, int sectionId, DateTime nowUtc)
    {
        if (source.SectionId != sectionId)
            return new(false, "Preparation belongs to another laboratory.");
        if (source.SolutionMasterId != component.SourceSolutionMasterId)
            return new(false, $"Preparation is not a preparation of {component.EntryName}.");

        var usability = EvaluateUsability(source, nowUtc);
        if (usability.EffectiveStatus == SolutionPreparationStatus.Expired)
            return new(false, $"Expired on {source.ExpiresAt:yyyy-MM-dd}.");
        if (usability.EffectiveStatus != SolutionPreparationStatus.Prepared)
            return new(false, $"Preparation is {usability.EffectiveStatus}.");

        if (usability.ApprovalStatus == ApprovalGateStatus.PendingReview)
            return new(false, "Preparation is awaiting release.");
        if (usability.ApprovalStatus == ApprovalGateStatus.Rejected)
            return new(false, "Preparation was rejected.");

        return new(true, null);
    }

    private static bool HasSterilizationFields(SavePreparationRequest r) =>
        r.AutoclaveEquipmentId.HasValue || !string.IsNullOrWhiteSpace(r.AutoclaveProgram) || !string.IsNullOrWhiteSpace(r.LoadType)
        || r.AutoclaveTemperature.HasValue || r.AutoclaveCycleTime.HasValue || r.AutoclaveCycleNumber.HasValue;

    // Stores the autoclave record from a Save. Values given are checked here too, so a
    // bad one is reported when entered; completeness is checked at completion.
    private async Task ApplySterilizationAsync(SolutionPreparation prep, SolutionMasterResponse snapshot, SavePreparationRequest r, CancellationToken ct)
    {
        if (!snapshot.SterilizationRequired)
        {
            if (HasSterilizationFields(r))
                throw new BusinessRuleException(
                    MessageCodes.SolutionSterilizationNotRequired,
                    "This solution does not require sterilization; the autoclave record must be empty.");

            prep.AutoclaveEquipmentId = null;
            prep.AutoclaveProgram = null;
            prep.LoadType = null;
            prep.AutoclaveTemperature = null;
            prep.AutoclaveCycleTime = null;
            prep.AutoclaveCycleNumber = null;
            return;
        }

        var program = string.IsNullOrWhiteSpace(r.AutoclaveProgram) ? null : r.AutoclaveProgram.Trim();
        var loadType = string.IsNullOrWhiteSpace(r.LoadType) ? null : r.LoadType.Trim();
        if (program is { Length: > 100 })
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveProgramTooLong,
                "Autoclave program cannot exceed 100 characters.");
        if (loadType is { Length: > 100 })
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveLoadTypeTooLong,
                "Load type cannot exceed 100 characters.");
        if (r.AutoclaveTemperature is <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveTemperatureInvalid,
                "Autoclave temperature must be greater than zero.");
        if (r.AutoclaveCycleTime is <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveCycleTimeInvalid,
                "Autoclave cycle time must be greater than zero.");
        if (r.AutoclaveCycleNumber is <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveCycleNumberInvalid,
                "Autoclave cycle number must be greater than zero.");

        if (r.AutoclaveEquipmentId.HasValue
            && !await _db.Equipment.AnyAsync(e => e.Id == r.AutoclaveEquipmentId.Value && e.Type == EquipmentType.Autoclave, ct))
            throw new BusinessRuleException(
                MessageCodes.MediaInvalidAutoclave,
                "Selected equipment is not a valid autoclave.");

        prep.AutoclaveEquipmentId = r.AutoclaveEquipmentId;
        prep.AutoclaveProgram = program;
        prep.LoadType = loadType;
        prep.AutoclaveTemperature = r.AutoclaveTemperature;
        prep.AutoclaveCycleTime = r.AutoclaveCycleTime;
        prep.AutoclaveCycleNumber = r.AutoclaveCycleNumber;
    }

    // Completion gate: a recipe that needs sterilization needs the whole autoclave record.
    private async Task ValidateSterilizationAsync(SolutionPreparation prep, SolutionMasterResponse snapshot, CancellationToken ct)
    {
        if (!snapshot.SterilizationRequired) return;

        if (!prep.AutoclaveEquipmentId.HasValue || string.IsNullOrWhiteSpace(prep.AutoclaveProgram) || string.IsNullOrWhiteSpace(prep.LoadType)
            || !prep.AutoclaveTemperature.HasValue || !prep.AutoclaveCycleTime.HasValue || !prep.AutoclaveCycleNumber.HasValue)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveRecordRequired,
                "The autoclave record (equipment, program, load type, temperature, cycle time and cycle number) is required before completion.");

        if (!await _db.Equipment.AnyAsync(e => e.Id == prep.AutoclaveEquipmentId.Value && e.Type == EquipmentType.Autoclave, ct))
            throw new BusinessRuleException(
                MessageCodes.MediaInvalidAutoclave,
                "Selected equipment is not a valid autoclave.");

        if (prep.AutoclaveTemperature.Value <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveTemperatureInvalid,
                "Autoclave temperature must be greater than zero.");
        if (prep.AutoclaveCycleTime.Value <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveCycleTimeInvalid,
                "Autoclave cycle time must be greater than zero.");
        if (prep.AutoclaveCycleNumber.Value <= 0)
            throw new BusinessRuleException(
                MessageCodes.SolutionAutoclaveCycleNumberInvalid,
                "Autoclave cycle number must be greater than zero.");
    }

    private static DateTime ShelfLifeExpiry(DateTime preparedAtUtc, int shelfLifeValue, ShelfLifeUnit unit) =>
        unit == ShelfLifeUnit.Hours ? preparedAtUtc.AddHours(shelfLifeValue) : preparedAtUtc.AddDays(shelfLifeValue);

    private static string ValidateReason(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(
                MessageCodes.SolutionReasonRequired,
                "A reason is required.");
        var trimmed = reason.Trim();
        if (trimmed.Length > 500)
            throw new BusinessRuleException(
                MessageCodes.SolutionReasonTooLong,
                "Reason cannot exceed 500 characters.");
        return trimmed;
    }

    private async Task EnsureAccessAsync(SolutionPreparation prep, int userId, CancellationToken ct, SectionAccess access = SectionAccess.Write)
    {
        var scope = await _scope.GetSectionIdsAsync(userId, access, ct);
        if (scope != null && !scope.Contains(prep.SectionId))
            throw new NotFoundException(
                MessageCodes.SolutionPreparationNotFound,
                $"Solution preparation {prep.Id} not found.",
                new Dictionary<string, string> { ["preparationId"] = prep.Id.ToString(CultureInfo.InvariantCulture) });
    }

    private async Task<SolutionPreparation> LoadPrepAsync(int id, CancellationToken ct) =>
        await _db.SolutionPreparations
            .Include(p => p.Section)
            .Include(p => p.SolutionMaster)
            .Include(p => p.HplcMethod)
            .Include(p => p.AutoclaveEquipment)
            .Include(p => p.Components).ThenInclude(c => c.Material)
            .Include(p => p.Components).ThenInclude(c => c.SourcePreparation)
            .Include(p => p.StatusHistory)
            .FirstOrDefaultAsync(p => p.Id == id, ct)
            ?? throw new NotFoundException(
                MessageCodes.SolutionPreparationNotFound,
                $"Solution preparation {id} not found.",
                new Dictionary<string, string> { ["preparationId"] = id.ToString(CultureInfo.InvariantCulture) });

    private async Task<SolutionMaster?> LoadSolutionForSnapshotAsync(int id, CancellationToken ct) =>
        await _db.SolutionMasters
            .Include(s => s.Section)
            .Include(s => s.PhAdjustingEntry)
            .Include(s => s.StandardEntry)
            .Include(s => s.ReferenceSolution)
            .Include(s => s.Components).ThenInclude(c => c.MaterialMasterEntry)
            .Include(s => s.Components).ThenInclude(c => c.SourceSolutionMaster)
            .FirstOrDefaultAsync(s => s.Id == id, ct);

    private IQueryable<SolutionPreparation> ListQuery() =>
        _db.SolutionPreparations
            .Include(p => p.SolutionMaster)
            .Include(p => p.HplcMethod)
            .Include(p => p.Components)
            .AsNoTracking();

    private async Task<List<SolutionPreparationListItem>> ToListItemsAsync(List<SolutionPreparation> rows, CancellationToken ct)
    {
        var now = _clock.UtcNow.UtcDateTime;
        var userIds = rows.Where(p => p.PreparedByUserId.HasValue).Select(p => p.PreparedByUserId!.Value).Distinct().ToList();
        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        return rows.Select(p => new SolutionPreparationListItem(
            p.Id, p.Code, p.Type, p.SolutionMaster?.Name ?? string.Empty, p.HplcMethod?.Abbreviation,
            SolutionPreparationResponse.EffectiveStatusOf(p, now), p.PreparedAt, p.ExpiresAt,
            p.PreparedByUserId.HasValue && names.TryGetValue(p.PreparedByUserId.Value, out var n) ? n : null,
            p.ApprovalStatus))
            .ToList();
    }

    private async Task<SolutionPreparationResponse> BuildResponseAsync(SolutionPreparation prep, CancellationToken ct)
    {
        var userIds = new HashSet<int> { prep.StartedByUserId };
        if (prep.PreparedByUserId.HasValue) userIds.Add(prep.PreparedByUserId.Value);
        if (prep.ReleasedByUserId.HasValue) userIds.Add(prep.ReleasedByUserId.Value);
        foreach (var h in prep.StatusHistory)
            if (h.ChangedByUserId.HasValue) userIds.Add(h.ChangedByUserId.Value);

        var names = await _db.Users.Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        CurrentFactorDto? currentFactor = null;
        if (prep.Type == SolutionType.Titrant)
        {
            var standardizations = await _db.TitrantStandardizations.AsNoTracking()
                .Where(x => x.SolutionPreparationId == prep.Id)
                .ToListAsync(ct);
            currentFactor = TitrantStandardizationService.ComputeCurrentFactor(standardizations, _clock.UtcNow.UtcDateTime);
        }

        return SolutionPreparationResponse.From(prep, names, _clock.UtcNow.UtcDateTime, currentFactor);
    }
}
