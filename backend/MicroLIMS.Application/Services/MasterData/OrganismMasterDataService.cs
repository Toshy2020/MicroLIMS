using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using System.Globalization;

namespace MicroLIMS.Application.Services.MasterData;

// Master data: organism. Behind OrganismMasterDataController
// (api/masterdata/...); the controller only maps HTTP to these calls.
public class OrganismMasterDataService
{
    private readonly IMicroLimsDbContext _db;

    public OrganismMasterDataService(IMicroLimsDbContext db)
    {
        _db = db;
    }

    public Task<List<OrganismResponse>> GetOrganismsAsync(CancellationToken cancellationToken = default) =>
        _db.Organisms.AsNoTracking().OrderBy(o => o.ScientificName).Select(o => new OrganismResponse
        {
            Id = o.Id, Version = o.Version, ScientificName = o.ScientificName, Genus = o.Genus,
            AtccNumber = o.AtccNumber, CommonName = o.CommonName, Description = o.Description
        }).ToListAsync(cancellationToken);

    private static string? NormalizeGenus(string? raw)
    {
        var genus = raw?.Trim();
        if (genus?.Length > 200)
            throw new BusinessRuleException(MessageCodes.OrganismGenusTooLong, "Genus must be 200 characters or fewer.");
        return string.IsNullOrEmpty(genus) ? null : genus;
    }

    public async Task<OrganismResponse> CreateOrganismAsync(CreateOrganismRequest request, CancellationToken cancellationToken = default)
    {
        if (await _db.Organisms.AnyAsync(o => o.ScientificName.ToLower() == request.ScientificName.ToLower(), cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.OrganismDuplicateScientificName,
                $"Organism \"{request.ScientificName}\" already exists in the Organism list.",
                new Dictionary<string, string> { ["scientificName"] = request.ScientificName });

        await EnsureAtccUniqueAsync(request.AtccNumber, excludeId: null, cancellationToken);

        var entity = new Organism { ScientificName = request.ScientificName, AtccNumber = request.AtccNumber, CommonName = request.CommonName, Description = request.Description, Genus = NormalizeGenus(request.Genus) };
        _db.Organisms.Add(entity);
        await _db.SaveChangesAsync(cancellationToken);
        return OrganismResponse.From(entity);
    }

    public async Task<OrganismResponse> UpdateOrganismAsync(int id, UpdateOrganismRequest request, CancellationToken cancellationToken = default)
    {
        var entity = await _db.Organisms.FirstOrDefaultAsync(o => o.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.OrganismSpeciesNotFound,
                $"Organism {id} not found.",
                new Dictionary<string, string> { ["organismId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, entity);

        if (await _db.Organisms.AnyAsync(o => o.Id != id && o.ScientificName.ToLower() == request.ScientificName.ToLower(), cancellationToken))
            throw new BusinessRuleException(
                MessageCodes.OrganismDuplicateScientificName,
                $"Organism \"{request.ScientificName}\" already exists in the Organism list.",
                new Dictionary<string, string> { ["scientificName"] = request.ScientificName });

        await EnsureAtccUniqueAsync(request.AtccNumber, excludeId: id, cancellationToken);

        entity.ScientificName = request.ScientificName;
        entity.AtccNumber = request.AtccNumber;
        entity.CommonName = request.CommonName;
        entity.Description = request.Description;
        entity.Genus = NormalizeGenus(request.Genus);
        await _db.SaveChangesAsync(cancellationToken);
        return OrganismResponse.From(entity);
    }

    // The legacy ATCC number is unique (filtered unique index); report a clash
    // by name instead of as a raw database error.
    private async Task EnsureAtccUniqueAsync(string? atccNumber, int? excludeId, CancellationToken cancellationToken)
    {
        var atcc = string.IsNullOrWhiteSpace(atccNumber) ? null : atccNumber.Trim().ToLower();
        if (atcc == null) return;
        var clash = await _db.Organisms.FirstOrDefaultAsync(o => o.Id != excludeId && o.AtccNumber != null && o.AtccNumber.Trim().ToLower() == atcc, cancellationToken);
        if (clash != null)
            throw new BusinessRuleException(
                MessageCodes.OrganismAtccNumberInUse,
                $"ATCC number \"{atccNumber!.Trim()}\" is already used by organism \"{clash.ScientificName}\".",
                new Dictionary<string, string> { ["atccNumber"] = atccNumber!.Trim(), ["organism"] = clash.ScientificName });
    }

    // Blocked (not a raw FK error) if any MediaConfigurationChallenge,
    // MediaEvaluationChallenge, Cryovial, Material, test-step target
    // organism or reference strain still references this organism - all
    // are Restrict FKs (see OrganismConfiguration and friends), same
    // "guard with a clear message" pattern as ItemService.DeleteAsync.
    public async Task<object> DeleteOrganismAsync(int id, CancellationToken cancellationToken = default)
    {
        var entity = await _db.Organisms.FirstOrDefaultAsync(o => o.Id == id, cancellationToken)
            ?? throw new NotFoundException(
                MessageCodes.OrganismSpeciesNotFound,
                $"Organism {id} not found.",
                new Dictionary<string, string> { ["organismId"] = id.ToString(CultureInfo.InvariantCulture) });

        var configChallengeCount = await _db.MediaConfigurationChallenges.CountAsync(c => c.OrganismId == id, cancellationToken);
        var challengeCount = await _db.MediaEvaluationChallenges.CountAsync(c => c.OrganismId == id, cancellationToken);
        var cryovialCount = await _db.Cryovials.CountAsync(c => c.OrganismId == id, cancellationToken);
        var materialCount = await _db.Materials.CountAsync(m => m.OrganismId == id, cancellationToken);
        var targetStepCount = await _db.TestWorkflowSteps.CountAsync(s => s.TargetOrganismId == id, cancellationToken);
        var strainCount = await _db.ReferenceOrganisms.CountAsync(r => r.OrganismId == id, cancellationToken);
        var attemptCount = await _db.Set<IdentificationAttempt>().CountAsync(a => a.OrganismId == id, cancellationToken);
        if (await _db.Set<OrganismNameMapping>().AsNoTracking().AnyAsync(m => m.OrganismId == id, cancellationToken))
            throw new BusinessRuleException(MessageCodes.IdentificationOrganismMappingInUse,
                "This organism is used by an identification mapping.");
        var totalUses = configChallengeCount + challengeCount + cryovialCount + materialCount + targetStepCount + strainCount + attemptCount;

        if (totalUses > 0)
            throw new BusinessRuleException(
                MessageCodes.OrganismCannotDeleteReferenced,
                $"Cannot delete '{entity.ScientificName}' - it is referenced by {totalUses} record(s) " +
                $"(Media Configuration Challenges: {configChallengeCount}, Media Evaluation Challenges: {challengeCount}, Cryovials: {cryovialCount}, Materials: {materialCount}, Test Master target organism steps: {targetStepCount}, Reference organisms: {strainCount}). The total includes identification attempts.",
                new Dictionary<string, string>
                {
                ["name"] = entity.ScientificName,
                ["totalUses"] = totalUses.ToString(CultureInfo.InvariantCulture),
                ["configChallengeCount"] = configChallengeCount.ToString(CultureInfo.InvariantCulture),
                ["challengeCount"] = challengeCount.ToString(CultureInfo.InvariantCulture),
                ["cryovialCount"] = cryovialCount.ToString(CultureInfo.InvariantCulture),
                ["materialCount"] = materialCount.ToString(CultureInfo.InvariantCulture),
                ["targetStepCount"] = targetStepCount.ToString(CultureInfo.InvariantCulture),
                ["strainCount"] = strainCount.ToString(CultureInfo.InvariantCulture)
                });

        _db.Organisms.Remove(entity);
        await _db.SaveChangesAsync(cancellationToken);
        return new { };
    }
}
