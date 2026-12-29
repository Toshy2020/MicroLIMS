using System.Globalization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EvidencePhotos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Workflows;

public record RecordResultRequest(
    int ChallengeId, int UserId,
    decimal? OldMediaCount, decimal? NewMediaCount, // GrowthPromotion
    int? ReferenceMediaId, string? ReferenceMediaLabel, // GrowthPromotion - exactly one of these two
    bool? GrowthObserved, // Inhibition
    string? ObservedDescription, bool? ManualConform, // Indication - manual judgment, no auto string-matching (see below)
    bool? IsTurbid); // EnrichmentCharacteristics

// Media preparation -> auto-assigned MediaEvaluation -> pick a thawed
// cryovial vial (or thaw one) / lyophilized disk -> record incubation
// -> record result(s) -> Conform/NonConform. The
// three mechanics (recovery %, inhibition/indication, turbid/clear) are
// carried over unchanged from the old GptWorkflowEngine:
//  - GrowthPromotion: recovery% = new/old*100 vs the MediaType's
//    RecoveryPercentMin/Max band, inclusive.
//  - IndicationInhibition/Inhibition: Conform if no growth observed.
//  - IndicationInhibition/Indication: Conform is a manual analyst
//    judgment (ExpectedDescription is shown for reference only - the
//    old engine never auto-compared observed vs. expected text, so this
//    preserves that exactly rather than inventing a new matching rule).
//  - EnrichmentCharacteristics: Conform if turbid.
public interface IMediaEvaluationEngine
{
    Task SelectThawedVialAsync(int challengeId, int thawEventId, int userId);
    Task<ThawEvent> ThawAndSelectVialAsync(int challengeId, int cryovialId, int userId, string? notes = null);
    Task SelectLyophilizedDiskAsync(int challengeId, int materialId, int userId);
    Task<Incubation> RecordIncubationAsync(int challengeId, int incubatorEquipmentId, int userId);
    Task<MediaEvaluationChallenge> RecordResultAsync(RecordResultRequest request);
}

public class MediaEvaluationEngine : IMediaEvaluationEngine
{
    private readonly IMicroLimsDbContext _db;
    private readonly MaterialService _materialService;
    private readonly IUserSectionScopeService _scope;
    private readonly TimeProvider _time;
    private readonly PhotoRequirementService _photoRequirement;

    public MediaEvaluationEngine(IMicroLimsDbContext db, MaterialService materialService, IUserSectionScopeService scope, TimeProvider? timeProvider = null, PhotoRequirementService? photoRequirement = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _db = db;
        _materialService = materialService;
        _scope = scope;
        _photoRequirement = photoRequirement ?? new PhotoRequirementService(db);
    }

    // Single rule shared by RecordResultAsync and MediaEvaluationChallengeResponse.
    public static bool IsReadyToRead(Incubation? incubation, DateTime nowUtc) =>
        incubation is not null
        && (!incubation.ExpectedReadingAt.HasValue || nowUtc >= incubation.ExpectedReadingAt.Value);

    // Links the challenge to a vial already thawed out of an approved,
    // unexpired batch of the challenge's organism, within 24 hours of its
    // thaw and not yet destroyed. A thawed vial is not
    // tied to one media lot or media type - the same ThawEvent can supply
    // any number of challenges, so nothing is consumed here.
    public async Task SelectThawedVialAsync(int challengeId, int thawEventId, int userId)
    {
        var challenge = await LoadChallengeAsync(challengeId);

        var thaw = await _db.ThawEvents
            .Include(t => t.Cryovial!).ThenInclude(c => c.Material)
            .Include(t => t.DestructionItem)
            .FirstOrDefaultAsync(t => t.Id == thawEventId)
            ?? throw new NotFoundException(
                MessageCodes.CryovialThawedVialNotFound,
                $"Thawed vial {thawEventId} not found.",
                new Dictionary<string, string> { ["thawEventId"] = thawEventId.ToString(CultureInfo.InvariantCulture) });

        await EnsureCryovialFitsChallengeAsync(challenge, thaw.Cryovial!);
        CryovialThaw.EnsureThawedVialUsable(thaw, _time.GetUtcNow().UtcDateTime);

        LinkThawedVial(challenge, thaw);
        await _db.SaveChangesAsync();
    }

    // For when no suitable thawed vial exists yet: thaws one vial out of
    // the batch (same gate and VialsRemaining decrement as the stand-alone
    // CryovialService.ThawVialAsync) and links this challenge to it in one
    // step. The new vial is then offered to every other challenge for the
    // same organism, in this evaluation or any other.
    public Task<ThawEvent> ThawAndSelectVialAsync(int challengeId, int cryovialId, int userId, string? notes = null) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            var challenge = await LoadChallengeAsync(challengeId);

            var cryovial = await _db.Cryovials.Include(c => c.Material)
                .FirstOrDefaultAsync(c => c.Id == cryovialId)
                ?? throw new NotFoundException(
                    MessageCodes.CryovialNotFound,
                    $"Cryovial {cryovialId} not found.",
                    new Dictionary<string, string> { ["cryovialId"] = cryovialId.ToString(CultureInfo.InvariantCulture) });

            // Validate the fit before thawing, so a wrong pick never
            // costs a vial.
            await EnsureCryovialFitsChallengeAsync(challenge, cryovial);

            var thaw = CryovialThaw.Record(_db, cryovial, userId, notes, _time.GetUtcNow().UtcDateTime);
            LinkThawedVial(challenge, thaw);
            await _db.SaveChangesAsync();
            return thaw;
        });

    private async Task<MediaEvaluationChallenge> LoadChallengeAsync(int challengeId)
    {
        var challenge = await _db.MediaEvaluationChallenges.Include(c => c.Organism)
            .FirstOrDefaultAsync(c => c.Id == challengeId)
            ?? throw new NotFoundException(
                MessageCodes.MediaChallengeNotFound,
                $"Challenge {challengeId} not found.",
                new Dictionary<string, string> { ["challengeId"] = challengeId.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, challenge);
        if (challenge.Outcome is not null)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeResultAlreadyRecorded,
                "This challenge already has a recorded result - its organism source can no longer change.");
        return challenge;
    }

    // Same section as the evaluated lot, batch usable, organism matches.
    private async Task EnsureCryovialFitsChallengeAsync(MediaEvaluationChallenge challenge, Cryovial cryovial)
    {
        if (cryovial.Material!.SectionId != await EvaluatedLotSectionAsync(challenge.MediaEvaluationId))
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeCryovialWrongSection,
                $"Cryovial batch {cryovial.Code} belongs to another laboratory section and cannot challenge this media lot.",
                new Dictionary<string, string> { ["code"] = cryovial.Code });

        CryovialThaw.EnsureUsable(cryovial, _time.GetUtcNow().UtcDateTime);

        if (cryovial.OrganismId != challenge.OrganismId)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeCryovialWrongOrganism,
                $"Cryovial batch {cryovial.Code} is {cryovial.OrganismNameSnapshot}, not {challenge.Organism?.ScientificName}.",
                new Dictionary<string, string>
                {
                    ["code"] = cryovial.Code,
                    ["actual"] = cryovial.OrganismNameSnapshot,
                    ["expected"] = challenge.Organism?.ScientificName ?? string.Empty
                });
    }

    private static void LinkThawedVial(MediaEvaluationChallenge challenge, ThawEvent thaw)
    {
        challenge.CryovialId = thaw.CryovialId;
        challenge.ThawEvent = thaw; // EF sets ThawEventId on save - a just-thawed vial has no id yet
        challenge.LyophilizedDiskId = null; // mutually exclusive with a disk source
    }

    // Alternative to a thawed cryovial vial - uses the raw LyophilizedMicroorganism
    // Material directly instead of a prepared Cryovial batch. No approval-gate
    // workflow to check (disks don't have one, unlike Cryovials) - organism
    // match, not expired, and quantity remaining are the only requirements.
    public async Task SelectLyophilizedDiskAsync(int challengeId, int materialId, int userId)
    {
        var challenge = await _db.MediaEvaluationChallenges.Include(c => c.Organism)
            .FirstOrDefaultAsync(c => c.Id == challengeId)
            ?? throw new NotFoundException(
                MessageCodes.MediaChallengeNotFound,
                $"Challenge {challengeId} not found.",
                new Dictionary<string, string> { ["challengeId"] = challengeId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, challenge);

        if (challenge.LyophilizedDiskId == materialId)
            return; // already selected - no new disc to consume

        await _scope.EnsureMaterialAccessAsync(userId, materialId);

        var material = await _db.Materials.Include(m => m.Organism).FirstOrDefaultAsync(m => m.Id == materialId)
            ?? throw new NotFoundException(
                MessageCodes.MediaAdditiveMaterialNotFound,
                $"Material {materialId} not found.",
                new Dictionary<string, string> { ["materialId"] = materialId.ToString(CultureInfo.InvariantCulture) });

        if (material.SectionId != await EvaluatedLotSectionAsync(challenge.MediaEvaluationId))
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeDiskWrongSection,
                $"Material {material.MaterialName} belongs to another laboratory section and cannot challenge this media lot.",
                new Dictionary<string, string> { ["materialName"] = material.MaterialName });

        if (material.MaterialType != MaterialType.LyophilizedMicroorganism)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeDiskInvalidType,
                $"Material {material.MaterialName} is not a lyophilized microorganism disk.",
                new Dictionary<string, string> { ["materialName"] = material.MaterialName });
        if (material.OrganismId != challenge.OrganismId)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeDiskWrongOrganism,
                $"Material {material.MaterialName} is {material.Organism?.ScientificName ?? "a different organism"}, not {challenge.Organism?.ScientificName}.",
                new Dictionary<string, string>
                {
                    ["materialName"] = material.MaterialName,
                    ["actual"] = material.Organism?.ScientificName ?? "a different organism",
                    ["expected"] = challenge.Organism?.ScientificName ?? string.Empty
                });
        if (material.ExpiryDate.HasValue && material.ExpiryDate.Value.Date < _time.GetUtcNow().UtcDateTime.Date)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeDiskExpired,
                $"Material {material.MaterialName} (batch {material.BatchNumber}) is expired and cannot be used.",
                new Dictionary<string, string>
                {
                    ["materialName"] = material.MaterialName,
                    ["batchNumber"] = material.BatchNumber
                });
        if (material.QuantityRemaining <= 0)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeDiskOutOfStock,
                $"Material {material.MaterialName} (batch {material.BatchNumber}) has no quantity remaining.",
                new Dictionary<string, string>
                {
                    ["materialName"] = material.MaterialName,
                    ["batchNumber"] = material.BatchNumber
                });

        // Unlike a thawed cryovial vial (already taken out of its batch by
        // an explicit thaw and reusable across challenges - see
        // SelectThawedVialAsync above), a raw disk has no separate "prepare"
        // step: choosing one here IS the moment of physical consumption,
        // so exactly one disc comes out of Materials Stock right now.
        await _materialService.ConsumeAsync(materialId, MaterialType.LyophilizedMicroorganism, 1m, userId);

        challenge.LyophilizedDiskId = materialId;
        challenge.CryovialId = null; // mutually exclusive with a cryovial source
        challenge.ThawEventId = null;
        challenge.ThawEvent = null;
        await _db.SaveChangesAsync();
    }

    // Temperature/Duration hard-locked from the Media's product - never
    // client-supplied, same rule as CountTestWorkflowEngine.
    public Task<Incubation> RecordIncubationAsync(int challengeId, int incubatorEquipmentId, int userId) =>
        UnitOfWork.RunAsync(_db, () => RecordIncubationCoreAsync(challengeId, incubatorEquipmentId, userId));

    private async Task<Incubation> RecordIncubationCoreAsync(int challengeId, int incubatorEquipmentId, int userId)
    {
        var challenge = await _db.MediaEvaluationChallenges
            .Include(c => c.MediaEvaluation!).ThenInclude(e => e.Media!).ThenInclude(m => m.Material)
            .FirstOrDefaultAsync(c => c.Id == challengeId)
            ?? throw new NotFoundException(
                MessageCodes.MediaChallengeNotFound,
                $"Challenge {challengeId} not found.",
                new Dictionary<string, string> { ["challengeId"] = challengeId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, challenge);

        var evaluation = challenge.MediaEvaluation!;
        var config = await GetCanonicalConfigAsync(evaluation.Media!);

        var condition = config.IncubationCondition
            ?? throw new BusinessRuleException(
                MessageCodes.MediaConfigurationMissingIncubation,
                $"Media Configuration for lot \"{evaluation.Media!.LotNumber}\" is missing an incubation condition.",
                new Dictionary<string, string> { ["lotNumber"] = evaluation.Media!.LotNumber });

        var startedAt = _time.GetUtcNow().UtcDateTime;
        var incubation = new Incubation
        {
            StepName = "MediaEvaluation",
            MediaId = evaluation.MediaId,
            IncubatorEquipmentId = incubatorEquipmentId,
            StartedAt = startedAt,
            StartedByUserId = userId,
            Temperature = $"{condition.TemperatureMin}-{condition.TemperatureMax}",
            Duration = $"{condition.IncubationMinHours}-{condition.IncubationMaxHours}",
            // The Duration's minimum is a hard gate, not a suggestion -
            // RecordResultAsync refuses to record a result before this
            // time, so a result can never be entered right after
            // incubation is set up.
            ExpectedReadingAt = startedAt.AddHours(condition.IncubationMinHours)
        };
        _db.Incubations.Add(incubation);
        await _db.SaveChangesAsync();

        challenge.IncubationId = incubation.Id;
        if (evaluation.Status == MediaEvaluationStatus.Assigned)
            evaluation.Status = MediaEvaluationStatus.InProgress;
        await _db.SaveChangesAsync();

        return incubation;
    }

    public async Task<MediaEvaluationChallenge> RecordResultAsync(RecordResultRequest request)
    {
        var challenge = await _db.MediaEvaluationChallenges
            .Include(c => c.MediaEvaluation!).ThenInclude(e => e.Challenges)
            .Include(c => c.MediaEvaluation!).ThenInclude(e => e.Media!).ThenInclude(m => m.Material)
            .Include(c => c.Incubation)
            .FirstOrDefaultAsync(c => c.Id == request.ChallengeId)
            ?? throw new BusinessRuleException(
                MessageCodes.MediaChallengeNotFound,
                $"Challenge {request.ChallengeId} not found.",
                new Dictionary<string, string> { ["challengeId"] = request.ChallengeId.ToString(CultureInfo.InvariantCulture) });

        RecordVersion.EnsureCurrent(_db, challenge);

        var evaluation = challenge.MediaEvaluation!;
        var config = await GetCanonicalConfigAsync(evaluation.Media!);

        // The incubation period is a hard gate, not a suggestion - a
        // result can't be recorded until the canonical incubation
        // duration has actually elapsed since incubation was set up.
        if (challenge.Incubation is null)
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeIncubationRequired,
                "Incubation must be recorded before a result can be entered.");
        if (!IsReadyToRead(challenge.Incubation, _time.GetUtcNow().UtcDateTime))
            throw new BusinessRuleException(
                MessageCodes.MediaChallengeIncubationInProgress,
                $"Incubation is still in progress - earliest reading time is {challenge.Incubation.ExpectedReadingAt:yyyy-MM-dd HH:mm} UTC.",
                new Dictionary<string, string> { ["earliest"] = challenge.Incubation.ExpectedReadingAt?.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) ?? string.Empty });

        switch (evaluation.EvaluationType, challenge.ChallengeRole)
        {
            case (EvaluationType.GrowthPromotion, _):
                if (request.OldMediaCount is null || request.NewMediaCount is null)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeCountsRequired,
                        "Old and new media counts are required.");
                if (request.OldMediaCount == 0)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeOldCountZero,
                        "Old media count cannot be zero - recovery% cannot be calculated.");

                var hasLinkedReference = request.ReferenceMediaId.HasValue;
                var hasFreeTextReference = !string.IsNullOrWhiteSpace(request.ReferenceMediaLabel);
                if (hasLinkedReference == hasFreeTextReference)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeReferenceLotRequired,
                        "A reference lot is required - either a linked prior lot or a free-text description, not both or neither.");

                if (hasLinkedReference)
                {
                    var referenceSection = await _db.Media.Where(m => m.Id == request.ReferenceMediaId!.Value)
                        .Select(m => (int?)m.Material!.SectionId).FirstOrDefaultAsync();
                    if (referenceSection is null)
                        throw new BusinessRuleException(
                            MessageCodes.MediaChallengeReferenceLotNotFound,
                            $"Reference media lot {request.ReferenceMediaId} not found.",
                            new Dictionary<string, string> { ["referenceMediaId"] = request.ReferenceMediaId!.Value.ToString(CultureInfo.InvariantCulture) });
                    if (referenceSection != await EvaluatedLotSectionAsync(challenge.MediaEvaluationId))
                        throw new BusinessRuleException(
                            MessageCodes.MediaChallengeReferenceLotWrongSection,
                            $"Reference media lot {request.ReferenceMediaId} belongs to another laboratory section.",
                            new Dictionary<string, string> { ["referenceMediaId"] = request.ReferenceMediaId!.Value.ToString(CultureInfo.InvariantCulture) });
                }

                var recovery = Math.Round(request.NewMediaCount.Value / request.OldMediaCount.Value * 100, 1);
                challenge.OldMediaCount = request.OldMediaCount;
                challenge.NewMediaCount = request.NewMediaCount;
                challenge.RecoveryPercent = recovery;
                challenge.ReferenceMediaId = hasLinkedReference ? request.ReferenceMediaId : null;
                challenge.ReferenceMediaLabel = hasFreeTextReference ? request.ReferenceMediaLabel!.Trim() : null;
                challenge.Outcome = !config.RecoveryPercentMin.HasValue
                    || (recovery >= config.RecoveryPercentMin && recovery <= config.RecoveryPercentMax)
                    ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform;
                break;

            case (EvaluationType.IndicationInhibition, ChallengeRole.Inhibition):
                if (request.GrowthObserved is null)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeGrowthObservedRequired,
                        "Growth observed is required.");
                challenge.GrowthObserved = request.GrowthObserved;
                challenge.Outcome = request.GrowthObserved == false ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform;
                break;

            case (EvaluationType.IndicationInhibition, ChallengeRole.Indication):
                if (request.ObservedDescription is null || request.ManualConform is null)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeIndicationJudgmentRequired,
                        "Observed description and a Conform/NonConform judgment are required.");
                challenge.ObservedDescription = request.ObservedDescription;
                challenge.Outcome = request.ManualConform.Value ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform;
                break;

            case (EvaluationType.EnrichmentCharacteristics, _):
                if (request.IsTurbid is null)
                    throw new BusinessRuleException(
                        MessageCodes.MediaChallengeTurbidClearRequired,
                        "Turbid/clear is required.");
                challenge.IsTurbid = request.IsTurbid;
                challenge.Outcome = request.IsTurbid == true ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform;
                break;

            default:
                throw new BusinessRuleException(
                    MessageCodes.MediaChallengeUnrecognizedEvaluationType,
                    "This challenge has no recognized evaluation type / challenge role combination.");
        }

        challenge.ReadAt = _time.GetUtcNow().UtcDateTime;
        challenge.ReadByUserId = request.UserId;
        challenge.PhotoRequiredAtReading = await _photoRequirement.EnsureMediaChallengeAsync(
            challenge.Id, evaluation.Media!.Material!.SectionId, evaluation.EvaluationType);

        // The per-challenge incubation ends the moment its result is
        // read - each challenge owns exactly one Incubation row (set up
        // in RecordIncubationAsync above), so closing it here is safe
        // even while sibling challenges on the same evaluation are still
        // incubating.
        challenge.Incubation!.CompletedAt = challenge.ReadAt;
        challenge.Incubation.CompletedByUserId = request.UserId;

        // A completed evaluation QUALIFIES a lot; it no longer releases
        // it. On Conform the lot stays at ApprovalStatus.PendingReview
        // awaiting a Section Head signature (MediaReleaseService.
        // DecideAsync) - deliberately, so no one person can both produce
        // a lot and put it into routine testing. On NonConform the lot
        // is quarantined outright and never reaches the approval queue.
        if (evaluation.Challenges.All(c => c.Outcome.HasValue))
        {
            evaluation.Status = MediaEvaluationStatus.Completed;
            evaluation.Outcome = evaluation.Challenges.All(c => c.Outcome == EvaluationOutcome.Conform)
                ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform;
            evaluation.CompletedAt = _time.GetUtcNow().UtcDateTime;
            evaluation.CompletedByUserId = request.UserId;

            if (evaluation.Outcome == EvaluationOutcome.NonConform)
                evaluation.Media!.Status = MediaStatus.QuarantineFailed;
        }

        await _db.SaveChangesAsync();
        return challenge;
    }

    // Exactly one MediaConfiguration exists per product (unique on MediaProductId).
    // Includes IncubationCondition so evaluation incubation parameters can be read.
    private async Task<MediaConfiguration> GetCanonicalConfigAsync(Media media)
    {
        var productId = media.Material?.MediaProductId
            ?? throw new BusinessRuleException(
                MessageCodes.MediaLotNotLinkedToProduct,
                $"Media lot \"{media.LotNumber}\" is not linked to a configured media product.",
                new Dictionary<string, string> { ["lotNumber"] = media.LotNumber });

        return await _db.MediaConfigurations
            .Include(c => c.IncubationCondition)
            .Where(c => c.MediaProductId == productId)
            .OrderBy(c => c.Id)
            .FirstOrDefaultAsync()
            ?? throw new BusinessRuleException(
                MessageCodes.MediaLotConfigurationMissing,
                $"No Media Configuration exists for media lot \"{media.LotNumber}\".",
                new Dictionary<string, string> { ["lotNumber"] = media.LotNumber });
    }

    // The section of the lot under evaluation (the section of the material
    // it was prepared from): everything used to challenge it - cryovial,
    // lyophilized disk, reference lot - must come from the same section.
    private Task<int> EvaluatedLotSectionAsync(int evaluationId) =>
        _db.MediaEvaluations.Where(e => e.Id == evaluationId).Select(e => e.Media!.Material!.SectionId).FirstAsync();
}
