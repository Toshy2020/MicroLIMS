using System.Globalization;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;

namespace MicroLIMS.Application.Services;

public record IdentityConfirmationRow(int MediaId, int IncubatorEquipmentId, DateTime IncubationStart, DateTime IncubationEnd, string ObservationText);
public record PrepareCryovialsRequest(
    int MaterialId, int NumberOfVialsPrepared, DateTime ExpiryDate, string StorageCondition, bool PhysicalCheckConfirmed, string PhysicalCheckText,
    List<IdentityConfirmationRow> Panel, int DiscsUsed, int UserId);

// Cryovial batches are prepared directly from a LyophilizedMicroorganism
// Material row (Inventory Materials Stock) - there is no separate
// reference-strain receiving step. Approval is a hard gate: an
// unapproved (or rejected/destroyed) batch cannot be used in GPT (see
// GptWorkflowEngine.EnsureCryovialApprovedAsync).
public class CryovialService
{
    private readonly IMicroLimsDbContext _db;
    private readonly MaterialService _materialService;
    private readonly SegregationOfDutiesGuard _segregationOfDuties;
    private readonly ReviewGateService _reviewGate;
    private readonly CryovialSummaryService _summary;
    private readonly RecordArchiveService _archive;
    private readonly TimeProvider _time;

    public CryovialService(IMicroLimsDbContext db, MaterialService materialService,
        SegregationOfDutiesGuard segregationOfDuties, ReviewGateService reviewGate,
        CryovialSummaryService summary, RecordArchiveService archive,
        TimeProvider? timeProvider = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _materialService = materialService;
        _segregationOfDuties = segregationOfDuties;
        _reviewGate = reviewGate;
        _summary = summary;
        _archive = archive;
    }

    // sectionIds: the caller's laboratory sections (null = unrestricted).
    public async Task<List<CryovialResponse>> GetAllAsync(IReadOnlyCollection<int>? sectionIds = null) =>
        (await _db.Cryovials.Include(c => c.Material).Include(c => c.Organism).Include(c => c.ReferenceOrganism).Include(c => c.IdentityConfirmations)
            .Where(c => sectionIds == null || sectionIds.Contains(c.Material!.SectionId))
            .OrderByDescending(c => c.Id).ToListAsync()).Select(c => CryovialResponse.From(c, _time.GetUtcNow().UtcDateTime)).ToList();

    public Task<CryovialResponse> PrepareCryovialsAsync(PrepareCryovialsRequest request) =>
        UnitOfWork.RunAsync(_db, async () => CryovialResponse.From(await PrepareCryovialsCoreAsync(request), _time.GetUtcNow().UtcDateTime));

    private async Task<Cryovial> PrepareCryovialsCoreAsync(PrepareCryovialsRequest request)
    {
        if (!request.PhysicalCheckConfirmed)
            throw new BusinessRuleException(
                MessageCodes.CryovialPhysicalCheckRequired,
                "Physical check confirmation against the organism reference description is required.");

        var material = await _db.Materials.Include(m => m.Organism).Include(m => m.ReferenceOrganism).FirstOrDefaultAsync(m => m.Id == request.MaterialId)
            ?? throw new BusinessRuleException(
                MessageCodes.MediaAdditiveMaterialNotFound,
                $"Material {request.MaterialId} not found.",
                new Dictionary<string, string> { ["materialId"] = request.MaterialId.ToString(CultureInfo.InvariantCulture) });

        if (material.MaterialType != MaterialType.LyophilizedMicroorganism)
            throw new BusinessRuleException(
                MessageCodes.CryovialMaterialNotLyophilized,
                $"Material {material.MaterialName} is not a Lyophilized Microorganism item.",
                new Dictionary<string, string> { ["materialName"] = material.MaterialName });

        if (material.OrganismId is null || material.Organism is null)
            throw new BusinessRuleException(
                MessageCodes.CryovialMaterialOrganismRequired,
                $"Set an Organism on material \"{material.MaterialName}\" (Inventory > Materials Stock) before preparing cryovials from it.",
                new Dictionary<string, string> { ["materialName"] = material.MaterialName });

        foreach (var row in request.Panel)
        {
            var media = await _db.Media.FirstOrDefaultAsync(m => m.Id == row.MediaId)
                ?? throw new BusinessRuleException(
                    MessageCodes.CryovialConfirmationMediaNotFound,
                    $"Media {row.MediaId} not found.",
                    new Dictionary<string, string> { ["mediaId"] = row.MediaId.ToString(CultureInfo.InvariantCulture) });
            if (!media.IsReleasedForUse || media.Status == MediaStatus.OutOfStock || media.Status == MediaStatus.QuarantineFailed)
                throw new BusinessRuleException(
                    MessageCodes.CryovialConfirmationMediaNotUsable,
                    $"Media lot {media.LotNumber} is not GPT-released, out of stock, or rejected - cannot be used for identity confirmation.",
                    new Dictionary<string, string> { ["lotNumber"] = media.LotNumber });
        }

        // Identity-confirmation media must be this section's own lots.
        await SectionMediaRule.EnsureLotsAsync(_db, request.Panel.Select(p => p.MediaId), material.SectionId);

        if (request.Panel.Count == 0)
            throw new BusinessRuleException(
                MessageCodes.CryovialIdentityConfirmationRequired,
                "At least one identity confirmation row is required.");

        // Guards + decrements the Material row in memory - not saved
        // until the SaveChangesAsync below, so a failure here leaves
        // both the stock and the cryovial batch untouched.
        await _materialService.ConsumeAsync(request.MaterialId, MaterialType.LyophilizedMicroorganism, request.DiscsUsed, request.UserId);

        // Same numbering as media lots (see PreparedLotNumber).
        var codePrefix = PreparedLotNumber.PrefixFor(material);

        var cryovial = new Cryovial
        {
            Code = await PreparedLotNumber.NextAsync(_db.Cryovials.Select(c => c.Code), codePrefix, _time.GetUtcNow().UtcDateTime),
            MaterialId = material.Id,
            OrganismId = material.OrganismId.Value,
            OrganismNameSnapshot = material.Organism.ScientificName,
            ReferenceOrganismId = material.ReferenceOrganismId,
            ReferenceOrganism = material.ReferenceOrganism,
            ManufacturerName = material.ManufacturerName,
            ExpiryDate = request.ExpiryDate,
            NumberOfVialsPrepared = request.NumberOfVialsPrepared,
            VialsRemaining = request.NumberOfVialsPrepared,
            StorageCondition = request.StorageCondition,
            PhysicalCheckConfirmed = request.PhysicalCheckConfirmed,
            PhysicalCheckText = request.PhysicalCheckText,
            ApprovalStatus = ApprovalGateStatus.PendingReview,
            PreparedByUserId = request.UserId
        };

        foreach (var row in request.Panel)
        {
            cryovial.IdentityConfirmations.Add(new IdentityConfirmationEntry
            {
                MediaId = row.MediaId, IncubatorEquipmentId = row.IncubatorEquipmentId,
                IncubationStart = row.IncubationStart, IncubationEnd = row.IncubationEnd, ObservationText = row.ObservationText
            });
        }

        _db.Cryovials.Add(cryovial);

        // Two batches prepared under the same code at the same moment both
        // pick the same next code. The unique index rejects the second
        // save, which then takes the code after the one that won. A second
        // clash in a row is reported rather than retried again.
        if (!await _db.TrySaveChangesAsync(UniqueIndexNames.CryovialCode))
        {
            cryovial.Code = await PreparedLotNumber.NextAsync(_db.Cryovials.Select(c => c.Code), codePrefix, _time.GetUtcNow().UtcDateTime);
            if (!await _db.TrySaveChangesAsync(UniqueIndexNames.CryovialCode))
                throw new BusinessRuleException(
                    MessageCodes.CryovialCodeClash,
                    $"Cryovial code {cryovial.Code} was taken by another preparation at the same moment. Nothing was saved - submit the preparation again.",
                    new Dictionary<string, string> { ["code"] = cryovial.Code });
        }

        return cryovial;
    }

    // A rejected batch is also destroyed - a batch whose identity
    // confirmation failed must not linger usable.
    //
    // The decision is signed (password re-verified) and logged, and the
    // approver may not be the person who prepared the batch: this gate is
    // the only thing standing between an unverified batch and every media
    // evaluation that will later challenge organisms from it.
    public Task<CryovialResponse> ApproveAsync(int cryovialId, bool approved, int userId, string password, string? comment, string? ipAddress) =>
        UnitOfWork.RunAsync(_db, async () => CryovialResponse.From(await ApproveCoreAsync(cryovialId, approved, userId, password, comment, ipAddress), _time.GetUtcNow().UtcDateTime));

    private async Task<Cryovial> ApproveCoreAsync(int cryovialId, bool approved, int userId, string password, string? comment, string? ipAddress)
    {
        var cryovial = await _db.Cryovials.Include(c => c.ReferenceOrganism).FirstOrDefaultAsync(c => c.Id == cryovialId)
            ?? throw new NotFoundException(
                MessageCodes.CryovialNotFound,
                $"Cryovial {cryovialId} not found.",
                new Dictionary<string, string> { ["cryovialId"] = cryovialId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, cryovial);

        if (cryovial.ApprovalStatus != ApprovalGateStatus.PendingReview)
            throw new BusinessRuleException(
                MessageCodes.CryovialAlreadyDecided,
                $"Cryovial batch {cryovial.Code} has already been decided ({cryovial.ApprovalStatus}).",
                new Dictionary<string, string>
                {
                    ["code"] = cryovial.Code,
                    ["status"] = cryovial.ApprovalStatus.ToString()
                });

        if (await _segregationOfDuties.DidUserPrepareCryovialAsync(cryovialId, userId))
            throw new BusinessRuleException(
                MessageCodes.CryovialCannotApproveOwnBatch,
                "You cannot approve a cryovial batch you prepared.");

        // Signs first - if password verification fails, nothing below is
        // written (the signature, the event, and the state change below
        // commit together in the single SaveChangesAsync at the end).
        await _reviewGate.SignAndLogAsync(
            ReviewEntityTypes.Cryovial, cryovialId, userId, password,
            approved ? SignatureMeaning.Approved : SignatureMeaning.Rejected,
            ReviewWorkflowEventType.ApprovalDecisionMade, comment, ipAddress,
            approved ? ApprovalDecision.Approve : ApprovalDecision.Reject);

        cryovial.ApprovalStatus = approved ? ApprovalGateStatus.Approved : ApprovalGateStatus.Rejected;
        cryovial.ApprovedByUserId = userId;
        cryovial.ApprovedAt = _time.GetUtcNow().UtcDateTime;
        if (!approved) cryovial.IsDestroyed = true;

        await _db.SaveChangesAsync();

        // Freeze an immutable PDF of the batch record as decided.
        var document = await _summary.BuildReportDocumentAsync(cryovialId);
        if (document is not null)
            await _archive.ArchiveAsync(ReviewEntityTypes.Cryovial, cryovialId, document,
                approved ? "Cryovial batch approved" : "Cryovial batch rejected", userId);

        return cryovial;
    }

    // Stand-alone thaw (Cryovials pages). A vial can also be thawed from
    // inside a media evaluation (MediaEvaluationEngine.ThawAndSelectVialAsync);
    // either way the ThawEvent is what evaluation challenges link to, and
    // one thawed vial can serve any number of them.
    public async Task<ThawEventResponse> ThawVialAsync(int cryovialId, int userId, string? notes)
    {
        var cryovial = await _db.Cryovials.FirstOrDefaultAsync(c => c.Id == cryovialId)
            ?? throw new NotFoundException(
                MessageCodes.CryovialNotFound,
                $"Cryovial {cryovialId} not found.",
                new Dictionary<string, string> { ["cryovialId"] = cryovialId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, cryovial);

        var now = _time.GetUtcNow().UtcDateTime;
        var thaw = CryovialThaw.Record(_db, cryovial, userId, notes, now);
        await _db.SaveChangesAsync();
        return ThawEventResponse.From(thaw, now);
    }

    // Withdraws the whole batch: nothing more can be thawed from it, its
    // thawed vials can no longer be used, and every one of its vials -
    // thawed ones at once, regardless of the 24-hour window, and the ones
    // never thawed - becomes eligible for biological waste destruction
    // (BiologicalWasteDestructionService), which is where the physical
    // destruction is recorded and signed.
    //
    // It asks for a reason, kept on the audit row and on a timeline event.
    // Only a decided batch can be destroyed: a waiting one is rejected.
    public const int DestroyReasonMinLength = 5;
    public const int DestroyReasonMaxLength = 500;

    public Task DestroyAsync(int cryovialId, int userId, string password, string? reason, string? ipAddress) =>
        UnitOfWork.RunAsync(_db, () => DestroyCoreAsync(cryovialId, userId, password, reason, ipAddress));

    private async Task DestroyCoreAsync(int cryovialId, int userId, string password, string? reason, string? ipAddress)
    {
        var cryovial = await _db.Cryovials.FirstOrDefaultAsync(c => c.Id == cryovialId)
            ?? throw new NotFoundException(
                MessageCodes.CryovialNotFound,
                $"Cryovial {cryovialId} not found.",
                new Dictionary<string, string> { ["cryovialId"] = cryovialId.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, cryovial);

        var codeParameter = new Dictionary<string, string> { ["code"] = cryovial.Code };
        if (cryovial.IsDestroyed)
            throw new BusinessRuleException(
                MessageCodes.CryovialAlreadyDestroyed,
                $"Cryovial batch {cryovial.Code} has already been destroyed.",
                codeParameter);
        if (cryovial.ApprovalStatus == ApprovalGateStatus.PendingReview)
            throw new BusinessRuleException(
                MessageCodes.CryovialPendingCannotDestroy,
                $"Cryovial batch {cryovial.Code} is waiting for approval. Reject it instead of destroying it.",
                codeParameter);

        var trimmed = reason?.Trim() ?? string.Empty;
        if (trimmed.Length is < DestroyReasonMinLength or > DestroyReasonMaxLength)
            throw new BusinessRuleException(
                MessageCodes.CryovialDestroyReasonRequired,
                "A reason of 5 to 500 characters is required to destroy a cryovial batch.");

        // Signs after every refusal and before any change, so a wrong password writes nothing.
        await _reviewGate.SignAndLogAsync(
            ReviewEntityTypes.Cryovial, cryovialId, userId, password,
            SignatureMeaning.CryovialBatchWithdrawn,
            ReviewWorkflowEventType.BatchDestroyed, trimmed, ipAddress,
            timestamp: _time.GetUtcNow().UtcDateTime);

        cryovial.IsDestroyed = true;
        _db.SetNextAuditReason(cryovial, trimmed);

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();
    }

    // Used by GPT: a Cryovial batch can only supply challenge organisms if approved.
    public async Task<bool> IsCryovialApprovedAsync(int cryovialId) =>
        await _db.Cryovials.AnyAsync(c => c.Id == cryovialId && c.ApprovalStatus == ApprovalGateStatus.Approved && !c.IsDestroyed);

    public Task<CryovialResponse> MoveStorageAsync(int cryovialId, int userId, int? equipmentId, string? locationText, string reason) =>
        UnitOfWork.RunAsync(_db, () => MoveStorageCoreAsync(cryovialId, userId, equipmentId, locationText, reason));

    private async Task<CryovialResponse> MoveStorageCoreAsync(int cryovialId, int userId, int? equipmentId, string? locationText, string reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
            throw new BusinessRuleException(
                MessageCodes.CryovialStorageMoveReasonRequired,
                "A reason is required to move cryovial storage.");

        var hasEquipment = equipmentId.HasValue;
        var hasLocationText = !string.IsNullOrWhiteSpace(locationText);
        if ((hasEquipment && hasLocationText) || (!hasEquipment && !hasLocationText))
            throw new BusinessRuleException(
                MessageCodes.MediaStorageTargetInvalid,
                "Exactly one of EquipmentId or LocationText must be provided.");

        var cryovial = await _db.Cryovials
            .Include(c => c.Material)
            .Include(c => c.Organism)
            .Include(c => c.ReferenceOrganism)
            .Include(c => c.IdentityConfirmations)
            .Include(c => c.ThawHistory)
            .FirstOrDefaultAsync(c => c.Id == cryovialId)
            ?? throw new NotFoundException(
                MessageCodes.CryovialNotFound,
                $"Cryovial {cryovialId} not found.",
                new Dictionary<string, string> { ["cryovialId"] = cryovialId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, cryovial);

        if (cryovial.ApprovalStatus != ApprovalGateStatus.Approved)
            throw new BusinessRuleException(
                MessageCodes.CryovialNotApprovedCannotMove,
                $"Cryovial batch {cryovial.Code} is not approved - cannot move storage.",
                new Dictionary<string, string> { ["code"] = cryovial.Code });
        if (cryovial.IsDestroyed)
            throw new BusinessRuleException(
                MessageCodes.CryovialDestroyedCannotMove,
                $"Cryovial batch {cryovial.Code} has been destroyed and cannot be moved.",
                new Dictionary<string, string> { ["code"] = cryovial.Code });

        EquipmentInventory? equipment = null;
        string newLocation;

        if (hasEquipment)
        {
            equipment = await _db.EquipmentInventories.FirstOrDefaultAsync(e => e.Id == equipmentId!.Value)
                ?? throw new NotFoundException(
                    MessageCodes.MediaEquipmentNotFound,
                    $"Equipment {equipmentId!.Value} not found.",
                    new Dictionary<string, string> { ["equipmentId"] = equipmentId!.Value.ToString(CultureInfo.InvariantCulture) });

            if (equipment.Status != EquipmentOperationalStatus.InService)
                throw new BusinessRuleException(
                    MessageCodes.MediaEquipmentNotInService,
                    $"Equipment {equipment.Code} is not currently in service.",
                    new Dictionary<string, string> { ["code"] = equipment.Code });

            newLocation = $"{equipment.InstrumentType}, {equipment.ManufacturerName} ({equipment.Code})";
        }
        else
        {
            newLocation = locationText!.Trim();
        }

        var oldLocation = cryovial.StorageCondition;
        cryovial.StorageEquipmentId = equipmentId;
        cryovial.StorageCondition = newLocation;

        var comment = $"Cryovial storage location moved from \"{oldLocation}\" to \"{newLocation}\". Reason: {reason.Trim()}";
        await _reviewGate.LogEventAsync(
            ReviewEntityTypes.Cryovial,
            cryovialId,
            userId,
            ReviewWorkflowEventType.StorageLocationChanged,
            comment);

        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync();

        return CryovialResponse.From(cryovial, _time.GetUtcNow().UtcDateTime);
    }
}
