using MicroLIMS.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

// Replaces the (never-written) GPT tests - GptWorkflowEngine had no
// dedicated test file to port, so this covers the three Media
// Evaluation mechanics fresh: auto-assignment on media preparation,
// cryovial selection, locked incubation, and the release gate.
public class MediaEvaluationEngineTests
{
    private static MicroLimsDbContext NewDb()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        var db = new MicroLimsDbContext(options);
        TestServiceFactory.AssignUserToMicroSection(db, 1);
        return db;
    }

    private static async Task<(Media media, MediaEvaluation evaluation)> PrepareMediaWithEvaluation(
        MicroLimsDbContext db, MediaClass mediaClass, string materialName, List<MediaConfigurationChallenge> specs,
        decimal? recoveryMin = 50, decimal? recoveryMax = 200)
    {
        var microSec = TestServiceFactory.EnsureMicroSection(db);
        var safeCode = (materialName.Length >= 2 && materialName.Length <= 10 && !materialName.Contains(' '))
            ? materialName
            : "MED" + Math.Abs(materialName.GetHashCode() % 10000).ToString("D4");
        var product = await MediaProductTestData.CreateOrGetAsync(db, materialName, safeCode);

        var material = new Material
        {
            SectionId = microSec.Id,
            MaterialType = MaterialType.DehydratedMedia, MaterialName = materialName, ManufacturerName = "Himedia",
            BatchNumber = "LOT-1", ReceivingDate = DateTime.UtcNow.AddDays(-5), ExpiryDate = DateTime.UtcNow.AddYears(1),
            Code = product.Code, Location = "Micro Lab", QuantityReceived = 500, QuantityRemaining = 500, Unit = MaterialUnit.Gram,
            MediaProductId = product.Id
        };
        var autoclave = new Equipment { Name = "Autoclave 1", Code = "AUT-01", Type = EquipmentType.Autoclave };
        db.Materials.Add(material);
        db.Equipment.Add(autoclave);

        var evaluationType = mediaClass switch
        {
            MediaClass.GeneralAgar => EvaluationType.GrowthPromotion,
            MediaClass.SelectiveAgar or MediaClass.SelectiveBroth => EvaluationType.IndicationInhibition,
            MediaClass.GeneralBroth => EvaluationType.EnrichmentCharacteristics,
            _ => throw new InvalidOperationException($"Unhandled media class {mediaClass}.")
        };
        db.MediaConfigurations.Add(new MediaConfiguration
        {
            MediaProductId = product.Id,
            Name = materialName, EvaluationType = evaluationType,
            IncubationCondition = MediaProductTestData.Condition(product),
            RecoveryPercentMin = recoveryMin, RecoveryPercentMax = recoveryMax,
            Challenges = specs
        });
        await db.SaveChangesAsync();

        db.MaterialDocuments.Add(new MaterialDocument
        {
            MaterialId = material.Id,
            DocumentType = MaterialDocumentType.COA,
            OriginalFileName = "COA.pdf",
            StorageKey = "test/coa.pdf",
            FileExtension = ".pdf",
            ContentType = "application/pdf",
            FileSizeBytes = 1024,
            ContentSha256 = "HASH",
            UploadedByUserId = 1,
            Status = MaterialDocumentStatus.Current
        });
        await db.SaveChangesAsync();

        var service = TestServiceFactory.MediaPreparation(db);
        var request = new PrepareMediaRequest(
            material.Id, TotalWeight: 100m, TotalVolume: "500 ml", AutoclaveEquipmentId: autoclave.Id,
            AutoclaveProgram: "A", LoadType: "agar", Temperature: 121m, CycleTime: 15, CycleNumber: 1,
            Ph: 7.2m, ExpiryDate: DateTime.UtcNow.AddMonths(6), UserId: 1);
        var prepared = await service.PrepareAsync(request);
        var media = await db.Media.SingleAsync(m => m.Id == prepared.Id);

        var evaluation = await db.MediaEvaluations.Include(e => e.Challenges).FirstAsync(e => e.MediaId == media.Id);
        return (media, evaluation);
    }

    // Records incubation then backdates ExpectedReadingAt into the past,
    // simulating the incubation period having already elapsed - real
    // tests of the "not before incubation ends" gate backdate
    // differently (see RecordResultAsync_BeforeIncubationPeriodElapses_Throws).
    private static async Task<Incubation> RecordAndFastForwardIncubation(MicroLimsDbContext db, MediaEvaluationEngine engine, int challengeId)
    {
        var incubation = await engine.RecordIncubationAsync(challengeId, incubatorEquipmentId: 1, userId: 1);
        incubation.ExpectedReadingAt = DateTime.UtcNow.AddMinutes(-1);
        await db.SaveChangesAsync();
        return incubation;
    }

    private static async Task<int> GetOrCreateOrganismIdAsync(MicroLimsDbContext db, string scientificName)
    {
        var existing = await db.Organisms.FirstOrDefaultAsync(o => o.ScientificName == scientificName);
        if (existing != null) return existing.Id;
        var organism = new Organism { ScientificName = scientificName };
        db.Organisms.Add(organism);
        await db.SaveChangesAsync();
        return organism.Id;
    }

    private static async Task<Cryovial> SeedApprovedCryovial(MicroLimsDbContext db, string organismName)
    {
        var organismId = await GetOrCreateOrganismIdAsync(db, organismName);
        var material = new Material
        {
            SectionId = TestServiceFactory.EnsureMicroSection(db).Id,
            MaterialType = MaterialType.LyophilizedMicroorganism, MaterialName = organismName, ManufacturerName = "Tody",
            BatchNumber = "LB1", ReceivingDate = DateTime.UtcNow.AddDays(-5), ExpiryDate = DateTime.UtcNow.AddYears(1),
            Location = "Freezer", QuantityReceived = 10, QuantityRemaining = 10, Unit = MaterialUnit.Disc, OrganismId = organismId
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();

        var cryovial = new Cryovial
        {
            Code = "CV01", MaterialId = material.Id, OrganismId = organismId, OrganismNameSnapshot = organismName, ManufacturerName = "Tody",
            ExpiryDate = DateTime.UtcNow.AddYears(1), NumberOfVialsPrepared = 5, VialsRemaining = 5,
            ApprovalStatus = ApprovalGateStatus.Approved
        };
        db.Cryovials.Add(cryovial);
        await db.SaveChangesAsync();
        return cryovial;
    }

    [Fact]
    [Trait("Requirement", "FS-MED-002")]
    public async Task PrepareAsync_AutoAssignsEvaluationAndChallengesFromMatchingSpecs()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId, InitialInoculum = "10^2" } };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);

        Assert.Equal(EvaluationType.GrowthPromotion, evaluation.EvaluationType);
        Assert.Equal(MediaEvaluationStatus.Assigned, evaluation.Status);
        Assert.Single(evaluation.Challenges);
        Assert.Equal(ecoliId, evaluation.Challenges[0].OrganismId);
        Assert.Equal("10^2", evaluation.Challenges[0].InitialInoculum);
        Assert.False(media.IsReleasedForUse);
    }

    [Fact]
    public async Task PrepareAsync_NoMatchingSpecs_CreatesEvaluationWithZeroChallenges_DoesNotThrow()
    {
        await using var db = NewDb();
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", new List<MediaConfigurationChallenge>());

        Assert.Empty(evaluation.Challenges);
        Assert.Equal(MediaEvaluationStatus.Assigned, evaluation.Status);
    }

    [Fact]
    [Trait("Requirement", "FS-MED-006")]
    [Trait("Requirement", "FS-MED-007")]
    public async Task GrowthPromotion_RecoveryInBand_ConformsAndReleasesMedia()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        var incubation = await engine.RecordIncubationAsync(challenge.Id, incubatorEquipmentId: 1, userId: 1);
        Assert.Equal("30-35", incubation.Temperature);
        Assert.Equal("24-48", incubation.Duration);
        Assert.Equal(incubation.StartedAt.AddHours(24), incubation.ExpectedReadingAt);

        var afterIncubation = await db.MediaEvaluations.FindAsync(evaluation.Id);
        Assert.Equal(MediaEvaluationStatus.InProgress, afterIncubation!.Status);

        // Incubation period hasn't elapsed yet - reading is refused.
        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));

        incubation.ExpectedReadingAt = DateTime.UtcNow.AddMinutes(-1); // simulate time elapsed
        await db.SaveChangesAsync();

        var result = await engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null));

        Assert.Equal(EvaluationOutcome.Conform, result.Outcome);
        Assert.Equal(95.0m, result.RecoveryPercent);
        Assert.Null(result.ReferenceMediaId);
        Assert.Equal("Prior lot TSA/03/26", result.ReferenceMediaLabel);

        // Conform qualifies the lot but does NOT release it - the lot
        // waits at PendingReview for a Section Head signature.
        var reloadedMedia = await db.Media.FindAsync(media.Id);
        Assert.False(reloadedMedia!.IsReleasedForUse);
        Assert.Equal(ApprovalGateStatus.PendingReview, reloadedMedia.ApprovalStatus);

        var completedEval = await db.MediaEvaluations.FindAsync(evaluation.Id);
        Assert.Equal(MediaEvaluationStatus.Completed, completedEval!.Status);
        Assert.Equal(EvaluationOutcome.Conform, completedEval.Outcome);
    }

    [Fact]
    [Trait("Requirement", "FS-MED-008")]
    public async Task GrowthPromotion_RecoveryOutOfBand_NonConformsAndDoesNotReleaseMedia()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var result = await engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 10, // 10% recovery, below the 50 band
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null));

        Assert.Equal(EvaluationOutcome.NonConform, result.Outcome);

        // A failed evaluation quarantines the lot outright - it never
        // reaches the Section Head's release queue.
        var reloadedMedia = await db.Media.FindAsync(media.Id);
        Assert.False(reloadedMedia!.IsReleasedForUse);
        Assert.Equal(MediaStatus.QuarantineFailed, reloadedMedia.Status);

        var completedEval = await db.MediaEvaluations.FindAsync(evaluation.Id);
        Assert.Equal(EvaluationOutcome.NonConform, completedEval!.Outcome);
    }

    [Fact]
    public async Task GrowthPromotion_ZeroOldMediaCount_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 0, NewMediaCount: 5,
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        Assert.Contains("cannot be zero", ex.Message);
    }

    [Fact]
    public async Task RecordResultAsync_GrowthPromotion_LinkedReferenceMedia_Persists()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var priorSpecs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var (priorMedia, _) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA-Prior", priorSpecs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var result = await engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: priorMedia.Id, ReferenceMediaLabel: null,
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null));

        Assert.Equal(priorMedia.Id, result.ReferenceMediaId);
        Assert.Null(result.ReferenceMediaLabel);
    }

    [Fact]
    public async Task RecordResultAsync_GrowthPromotion_NeitherReferenceProvided_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: null, ReferenceMediaLabel: null,
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        Assert.Contains("reference lot is required", ex.Message);
    }

    [Fact]
    public async Task RecordResultAsync_GrowthPromotion_BothReferenceProvided_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var priorSpecs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var (priorMedia, _) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA-Prior", priorSpecs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: priorMedia.Id, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        Assert.Contains("reference lot is required", ex.Message);
    }

    [Fact]
    public async Task RecordResultAsync_BeforeIncubationRecorded_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        Assert.Contains("Incubation must be recorded", ex.Message);
    }

    [Fact]
    [Trait("Requirement", "FS-MED-007")]
    public async Task RecordResultAsync_BeforeIncubationPeriodElapses_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        // Incubation just started - incubation duration (24h) has not elapsed.
        await engine.RecordIncubationAsync(challenge.Id, incubatorEquipmentId: 1, userId: 1);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: 100, NewMediaCount: 95,
            ReferenceMediaId: null, ReferenceMediaLabel: "Prior lot TSA/03/26",
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        Assert.Contains("earliest reading time", ex.Message);
    }

    [Fact]
    [Trait("Requirement", "FS-MED-007")]
    public async Task IndicationInhibition_BothChallengesMustConformToReleaseMedia()
    {
        await using var db = NewDb();
        var salmonellaId = await GetOrCreateOrganismIdAsync(db, "Salmonella");
        var specs = new List<MediaConfigurationChallenge>
        {
            new() { OrganismId = salmonellaId, ChallengeRole = ChallengeRole.Inhibition, InitialInoculum = "10^3" },
            new() { OrganismId = salmonellaId, ChallengeRole = ChallengeRole.Indication, ExpectedDescription = "Black centered colonies", InitialInoculum = "10^2" }
        };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.SelectiveAgar, "XLD", specs);
        Assert.Equal(2, evaluation.Challenges.Count);

        var inhibChallenge = evaluation.Challenges.Single(c => c.ChallengeRole == ChallengeRole.Inhibition);
        var indicChallenge = evaluation.Challenges.Single(c => c.ChallengeRole == ChallengeRole.Indication);
        Assert.Equal("10^3", inhibChallenge.InitialInoculum); // config-driven snapshot, not a hardcoded rule
        Assert.Equal("10^2", indicChallenge.InitialInoculum);
        Assert.Equal("Black centered colonies", indicChallenge.ExpectedDescription);

        var cryovial = await SeedApprovedCryovial(db, "Salmonella");
        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        var thaw = await engine.ThawAndSelectVialAsync(inhibChallenge.Id, cryovial.Id, userId: 1);
        await engine.SelectThawedVialAsync(indicChallenge.Id, thaw.Id, userId: 1); // same thawed vial serves both
        await RecordAndFastForwardIncubation(db, engine, inhibChallenge.Id);
        await RecordAndFastForwardIncubation(db, engine, indicChallenge.Id);

        // Inhibition: no growth observed = Conform.
        await engine.RecordResultAsync(new RecordResultRequest(
            inhibChallenge.Id, UserId: 1, OldMediaCount: null, NewMediaCount: null,
            ReferenceMediaId: null, ReferenceMediaLabel: null,
            GrowthObserved: false, ObservedDescription: null, ManualConform: null, IsTurbid: null));

        // Evaluation not complete until both challenges have an outcome.
        var stillInProgress = await db.MediaEvaluations.FindAsync(evaluation.Id);
        Assert.Equal(MediaEvaluationStatus.InProgress, stillInProgress!.Status);

        // Indication: manual analyst judgment, not auto string matching.
        await engine.RecordResultAsync(new RecordResultRequest(
            indicChallenge.Id, UserId: 1, OldMediaCount: null, NewMediaCount: null,
            ReferenceMediaId: null, ReferenceMediaLabel: null,
            GrowthObserved: null, ObservedDescription: "Black centered colonies observed", ManualConform: true, IsTurbid: null));

        var completedEval = await db.MediaEvaluations.FindAsync(evaluation.Id);
        Assert.Equal(MediaEvaluationStatus.Completed, completedEval!.Status);
        Assert.Equal(EvaluationOutcome.Conform, completedEval.Outcome);

        // Qualified, awaiting the release signature - not released yet.
        var reloadedMedia = await db.Media.FindAsync(media.Id);
        Assert.False(reloadedMedia!.IsReleasedForUse);
        Assert.Equal(ApprovalGateStatus.PendingReview, reloadedMedia.ApprovalStatus);
    }

    [Fact]
    public async Task IndicationInhibition_InhibitionGrowthObserved_NonConforms()
    {
        await using var db = NewDb();
        var salmonellaId = await GetOrCreateOrganismIdAsync(db, "Salmonella");
        var specs = new List<MediaConfigurationChallenge>
        {
            new() { OrganismId = salmonellaId, ChallengeRole = ChallengeRole.Inhibition }
        };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.SelectiveAgar, "XLD", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "Salmonella");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var result = await engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: null, NewMediaCount: null,
            ReferenceMediaId: null, ReferenceMediaLabel: null,
            GrowthObserved: true, ObservedDescription: null, ManualConform: null, IsTurbid: null));

        Assert.Equal(EvaluationOutcome.NonConform, result.Outcome);
        var reloadedMedia = await db.Media.FindAsync(media.Id);
        Assert.False(reloadedMedia!.IsReleasedForUse);
    }

    [Fact]
    public async Task EnrichmentCharacteristics_Turbid_Conforms_Clear_NonConforms()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (media, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralBroth, "TSB", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await RecordAndFastForwardIncubation(db, engine, challenge.Id);

        var result = await engine.RecordResultAsync(new RecordResultRequest(
            challenge.Id, UserId: 1, OldMediaCount: null, NewMediaCount: null,
            ReferenceMediaId: null, ReferenceMediaLabel: null,
            GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: true));

        Assert.Equal(EvaluationOutcome.Conform, result.Outcome);

        // Qualified, awaiting the release signature - not released yet.
        var reloadedMedia = await db.Media.FindAsync(media.Id);
        Assert.False(reloadedMedia!.IsReleasedForUse);
        Assert.Equal(ApprovalGateStatus.PendingReview, reloadedMedia.ApprovalStatus);
    }

    [Fact]
    [Trait("Requirement", "FS-MED-005")]
    public async Task ThawAndSelectVialAsync_OrganismMismatch_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "Staphylococcus aureus");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1));
    }

    [Fact]
    [Trait("Requirement", "FS-MED-005")]
    public async Task ThawAndSelectVialAsync_UnapprovedCryovial_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        cryovial.ApprovalStatus = ApprovalGateStatus.PendingReview;
        await db.SaveChangesAsync();

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1));
    }

    private static async Task<Material> SeedLyophilizedDiskMaterial(MicroLimsDbContext db, string organismName, DateTime? expiryDate = null, decimal quantityRemaining = 5)
    {
        var organismId = await GetOrCreateOrganismIdAsync(db, organismName);
        var material = new Material
        {
            SectionId = TestServiceFactory.EnsureMicroSection(db).Id,
            MaterialType = MaterialType.LyophilizedMicroorganism, MaterialName = organismName, ManufacturerName = "ATCC",
            BatchNumber = "DISK-1", ReceivingDate = DateTime.UtcNow.AddDays(-5), ExpiryDate = expiryDate ?? DateTime.UtcNow.AddYears(1),
            Location = "Freezer", QuantityReceived = 5, QuantityRemaining = quantityRemaining, Unit = MaterialUnit.Disc, OrganismId = organismId
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();

        // SelectLyophilizedDiskAsync now consumes through MaterialService,
        // which gates LyophilizedMicroorganism consumption on a Current COA
        // (same requirement CryovialService.PrepareCryovialsAsync already
        // had) - every disk-selection test needs one on file.
        db.MaterialDocuments.Add(new MaterialDocument
        {
            MaterialId = material.Id,
            DocumentType = MaterialDocumentType.COA,
            OriginalFileName = "COA.pdf",
            StorageKey = "test/coa.pdf",
            FileExtension = ".pdf",
            ContentType = "application/pdf",
            FileSizeBytes = 1024,
            ContentSha256 = "HASH",
            UploadedByUserId = 1,
            Status = MaterialDocumentStatus.Current
        });
        await db.SaveChangesAsync();

        return material;
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_Valid_SetsSourceAndClearsCryovial()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1);

        var reloaded = await db.MediaEvaluationChallenges.FindAsync(challenge.Id);
        Assert.Equal(disk.Id, reloaded!.LyophilizedDiskId);
        Assert.Null(reloaded.CryovialId); // mutually exclusive - picking the disk cleared the earlier cryovial pick
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_Valid_DecrementsMaterialStock()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli", quantityRemaining: 5);

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1);

        var reloadedMaterial = await db.Materials.FindAsync(disk.Id);
        Assert.Equal(4m, reloadedMaterial!.QuantityRemaining);
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_SameDiskReselected_DoesNotDoubleConsume()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli", quantityRemaining: 5);

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1);
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1); // redundant re-save of the same disk

        var reloadedMaterial = await db.Materials.FindAsync(disk.Id);
        Assert.Equal(4m, reloadedMaterial!.QuantityRemaining);
    }

    private static MediaEvaluationEngine NewEngine(MicroLimsDbContext db) =>
        new(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));

    [Fact]
    [Trait("Requirement", "FS-CRY-005")]
    public async Task ThawAndSelectVialAsync_RecordsThawEvent_DecrementsBatch_AndLinksChallenge()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");

        var thaw = await NewEngine(db).ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1, notes: "for TSA GPT");

        var reloaded = await db.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challenge.Id);
        Assert.Equal(cryovial.Id, reloaded.CryovialId);
        Assert.Equal(thaw.Id, reloaded.ThawEventId);
        var stored = await db.ThawEvents.AsNoTracking().SingleAsync();
        Assert.Equal(cryovial.Id, stored.CryovialId);
        Assert.Equal(1, stored.ThawedByUserId);
        Assert.Equal("for TSA GPT", stored.Notes);
        Assert.Equal(4, (await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovial.Id)).VialsRemaining);
    }

    [Fact]
    public async Task OneThawedVial_ServesChallengesOnDifferentMediaTypes_WithoutConsumingMoreVials()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, tsa) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var (_, broth) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralBroth, "TSB",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var engine = NewEngine(db);

        var thaw = await engine.ThawAndSelectVialAsync(tsa.Challenges[0].Id, cryovial.Id, userId: 1);
        await engine.SelectThawedVialAsync(broth.Challenges[0].Id, thaw.Id, userId: 1);

        var linked = await db.MediaEvaluationChallenges.AsNoTracking().Where(c => c.ThawEventId == thaw.Id).ToListAsync();
        Assert.Equal(2, linked.Count);
        Assert.All(linked, c => Assert.Equal(cryovial.Id, c.CryovialId));
        Assert.Single(db.ThawEvents);
        Assert.Equal(4, (await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovial.Id)).VialsRemaining);
    }

    [Fact]
    public async Task ThawAndSelectVialAsync_OrganismMismatch_DoesNotThawAVial()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var cryovial = await SeedApprovedCryovial(db, "Staphylococcus aureus");

        await Assert.ThrowsAsync<BusinessRuleException>(() => NewEngine(db).ThawAndSelectVialAsync(evaluation.Challenges[0].Id, cryovial.Id, userId: 1));

        Assert.Empty(db.ThawEvents);
        Assert.Equal(5, (await db.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovial.Id)).VialsRemaining);
    }

    [Fact]
    public async Task ThawAndSelectVialAsync_NoVialsRemaining_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        cryovial.VialsRemaining = 0;
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => NewEngine(db).ThawAndSelectVialAsync(evaluation.Challenges[0].Id, cryovial.Id, userId: 1));
        Assert.Contains("No vials remaining", ex.Message);
    }

    [Fact]
    public async Task SelectThawedVialAsync_OrganismMismatch_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var saureusId = await GetOrCreateOrganismIdAsync(db, "Staphylococcus aureus");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId }, new() { OrganismId = saureusId } });
        var ecoliChallenge = evaluation.Challenges.Single(c => c.OrganismId == ecoliId);
        var saureusChallenge = evaluation.Challenges.Single(c => c.OrganismId == saureusId);
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var engine = NewEngine(db);
        var thaw = await engine.ThawAndSelectVialAsync(ecoliChallenge.Id, cryovial.Id, userId: 1);

        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectThawedVialAsync(saureusChallenge.Id, thaw.Id, userId: 1));
    }

    [Fact]
    public async Task SelectThawedVialAsync_BatchExpiredSinceThaw_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId }, new() { OrganismId = ecoliId, InitialInoculum = "10^3" } });
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var engine = NewEngine(db);
        var thaw = await engine.ThawAndSelectVialAsync(evaluation.Challenges[0].Id, cryovial.Id, userId: 1);
        cryovial.ExpiryDate = DateTime.UtcNow.AddDays(-1);
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectThawedVialAsync(evaluation.Challenges[1].Id, thaw.Id, userId: 1));
        Assert.Contains("expired", ex.Message);
    }

    private sealed class MovableClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public async Task ThawedVial_OlderThan24Hours_IsNoLongerOfferedOrSelectable()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId }, new() { OrganismId = ecoliId, InitialInoculum = "10^3" } });
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var clock = new MovableClock();
        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db), clock);
        var service = new MediaEvaluationService(db, engine, clock);
        var thaw = await engine.ThawAndSelectVialAsync(evaluation.Challenges[0].Id, cryovial.Id, userId: 1);

        clock.Now = clock.Now.AddHours(23);
        Assert.Single(await service.GetThawedVialOptionsAsync(evaluation.Challenges[1].Id));

        clock.Now = clock.Now.AddHours(2);
        Assert.Empty(await service.GetThawedVialOptionsAsync(evaluation.Challenges[1].Id));
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectThawedVialAsync(evaluation.Challenges[1].Id, thaw.Id, userId: 1));
        Assert.Contains("due for destruction", ex.Message);
    }

    [Fact]
    [Trait("Requirement", "FS-CRY-006")]
    public async Task ThawedVial_OfAWithdrawnBatch_CannotBeUsed()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId }, new() { OrganismId = ecoliId, InitialInoculum = "10^3" } });
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var engine = NewEngine(db);
        var thaw = await engine.ThawAndSelectVialAsync(evaluation.Challenges[0].Id, cryovial.Id, userId: 1);
        var signer = new User
        {
            Username = "withdrawer", FullName = "Batch Withdrawer", PasswordHash = TestPasswords.Hash("Signer123!"),
            IsActive = true, Role = new Role { Type = RoleType.SectionHead, Name = "Section Head" }
        };
        db.Users.Add(signer);
        await db.SaveChangesAsync();
        await TestServiceFactory.Cryovial(db).DestroyAsync(cryovial.Id, signer.Id, "Signer123!", "Batch contaminated", null);

        Assert.Empty(await new MediaEvaluationService(db, engine).GetThawedVialOptionsAsync(evaluation.Challenges[1].Id));
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectThawedVialAsync(evaluation.Challenges[1].Id, thaw.Id, userId: 1));
        Assert.Contains("withdrawn", ex.Message);
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_AfterThawedVial_ClearsVialLink()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli");
        var engine = NewEngine(db);

        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1);

        var reloaded = await db.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challenge.Id);
        Assert.Equal(disk.Id, reloaded.LyophilizedDiskId);
        Assert.Null(reloaded.CryovialId);
        Assert.Null(reloaded.ThawEventId);
    }

    [Fact]
    public async Task GetThawedVialOptionsAsync_ListsMatchingThawedVials_WithTheLotsTheyServed()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var (tsaLot, tsa) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var (_, broth) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralBroth, "TSB",
            new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } });
        var ecoliVials = await SeedApprovedCryovial(db, "E. coli");
        var engine = NewEngine(db);
        var service = new MediaEvaluationService(db, engine);

        Assert.Empty(await service.GetThawedVialOptionsAsync(broth.Challenges[0].Id)); // nothing thawed yet

        var thaw = await engine.ThawAndSelectVialAsync(tsa.Challenges[0].Id, ecoliVials.Id, userId: 1);

        var option = Assert.Single(await service.GetThawedVialOptionsAsync(broth.Challenges[0].Id));
        Assert.Equal(thaw.Id, option.ThawEventId);
        Assert.Equal(ecoliVials.Code, option.CryovialCode);
        Assert.Equal(new[] { tsaLot.LotNumber }, option.UsedInMediaLots);
    }

    [Fact]
    public async Task ThawAndSelectVialAsync_AfterDiskSelected_ClearsDisk()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var cryovial = await SeedApprovedCryovial(db, "E. coli");
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1);
        await engine.ThawAndSelectVialAsync(challenge.Id, cryovial.Id, userId: 1);

        var reloaded = await db.MediaEvaluationChallenges.FindAsync(challenge.Id);
        Assert.Equal(cryovial.Id, reloaded!.CryovialId);
        Assert.Null(reloaded.LyophilizedDiskId);
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_OrganismMismatch_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var disk = await SeedLyophilizedDiskMaterial(db, "Staphylococcus aureus");

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1));
    }

    [Fact]
    [Trait("Requirement", "FS-MED-005")]
    public async Task SelectLyophilizedDiskAsync_Expired_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli", expiryDate: DateTime.UtcNow.AddDays(-1));

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1));
        Assert.Contains("expired", ex.Message);
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_NoQuantityRemaining_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var disk = await SeedLyophilizedDiskMaterial(db, "E. coli", quantityRemaining: 0);

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectLyophilizedDiskAsync(challenge.Id, disk.Id, userId: 1));
        Assert.Contains("no quantity remaining", ex.Message);
    }

    [Fact]
    public async Task SelectLyophilizedDiskAsync_WrongMaterialType_Throws()
    {
        await using var db = NewDb();
        var ecoliId = await GetOrCreateOrganismIdAsync(db, "E. coli");
        var specs = new List<MediaConfigurationChallenge> { new() { OrganismId = ecoliId } };
        var (_, evaluation) = await PrepareMediaWithEvaluation(db, MediaClass.GeneralAgar, "TSA", specs);
        var challenge = evaluation.Challenges[0];
        var material = new Material
        {
            SectionId = TestServiceFactory.EnsureMicroSection(db).Id,
            MaterialType = MaterialType.DehydratedMedia, MaterialName = "TSA", ManufacturerName = "Himedia",
            BatchNumber = "LOT-1", ReceivingDate = DateTime.UtcNow.AddDays(-5), ExpiryDate = DateTime.UtcNow.AddYears(1),
            Location = "Micro Lab", QuantityReceived = 500, QuantityRemaining = 500, Unit = MaterialUnit.Gram
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();

        var engine = new MediaEvaluationEngine(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new UserSectionScopeService(db));
        await Assert.ThrowsAsync<BusinessRuleException>(() => engine.SelectLyophilizedDiskAsync(challenge.Id, material.Id, userId: 1));
    }
}
