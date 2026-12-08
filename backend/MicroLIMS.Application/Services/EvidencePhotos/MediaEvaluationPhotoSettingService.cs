using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EvidencePhotos;

public sealed class MediaEvaluationPhotoSettingService(
    IMicroLimsDbContext db,
    IUserSectionScopeService scope)
{
    private static readonly EvaluationType[] AllEvaluationTypes =
    [
        EvaluationType.GrowthPromotion,
        EvaluationType.IndicationInhibition,
        EvaluationType.EnrichmentCharacteristics
    ];

    public async Task<List<MediaEvaluationPhotoSettingDto>> GetSettingsAsync(
        int userId, int? sectionId = null, CancellationToken ct = default)
    {
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        var configurable = await scope.GetConfigurableSectionIdsAsync(userId, ct);
        var unrestricted = readable is null || configurable is null;
        var allowedIds = unrestricted
            ? null
            : readable!.Concat(configurable!).Distinct().ToHashSet();

        if (sectionId is int requestedId)
        {
            var exists = await db.DocumentSections.AsNoTracking()
                .AnyAsync(s => s.Id == requestedId && s.IsActive, ct);
            if (!exists)
                throw new NotFoundException(MessageCodes.UserSelectedSectionNotFoundOrInactive, "Selected laboratory section was not found or is inactive.");

            if (allowedIds is not null && !allowedIds.Contains(requestedId))
                throw new UnauthorizedAccessException("You are not a member of the selected laboratory section.");
        }

        var sectionsQuery = db.DocumentSections.AsNoTracking().Where(s => s.IsActive);
        if (sectionId is int targetId)
            sectionsQuery = sectionsQuery.Where(s => s.Id == targetId);
        else if (allowedIds is not null)
            sectionsQuery = sectionsQuery.Where(s => allowedIds.Contains(s.Id));

        var sections = await sectionsQuery
            .OrderBy(s => s.Name).ThenBy(s => s.Id)
            .Select(s => new { s.Id, s.Name })
            .ToListAsync(ct);

        if (sections.Count == 0)
            return [];

        var sectionIds = sections.Select(s => s.Id).ToArray();
        var settings = await db.MediaEvaluationPhotoSettings.AsNoTracking()
            .Where(s => sectionIds.Contains(s.SectionId))
            .ToDictionaryAsync(s => (s.SectionId, s.EvaluationType), ct);

        var result = new List<MediaEvaluationPhotoSettingDto>(sections.Count * AllEvaluationTypes.Length);
        foreach (var section in sections)
        {
            foreach (var evalType in AllEvaluationTypes)
            {
                settings.TryGetValue((section.Id, evalType), out var existing);
                result.Add(new MediaEvaluationPhotoSettingDto(
                    section.Id,
                    section.Name,
                    evalType,
                    existing?.PhotoRequired ?? false,
                    existing?.Version));
            }
        }

        return result;
    }

    public Task<MediaEvaluationPhotoSettingDto> UpsertSettingAsync(
        int userId, UpdateMediaEvaluationPhotoSettingRequest request, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            if (!Enum.IsDefined(typeof(EvaluationType), request.EvaluationType))
                throw new BusinessRuleException(MessageCodes.MediaEvaluationTypeRequired, "Valid evaluation type is required.");

            var sectionId = await scope.ResolveSectionForCreateAsync(userId, request.SectionId, ct, SectionAccess.Configure);

            var existing = await db.MediaEvaluationPhotoSettings
                .FirstOrDefaultAsync(s => s.SectionId == sectionId && s.EvaluationType == request.EvaluationType, ct);

            if (existing is not null)
            {
                RecordVersion.EnsureCurrent(db, existing);
                existing.PhotoRequired = request.PhotoRequired;
            }
            else
            {
                if (db.ExpectedVersion is uint expected && expected != 0)
                    throw new DbUpdateConcurrencyException($"MediaEvaluationPhotoSetting changed after the form was loaded (version {expected}, now 0).");

                existing = new MediaEvaluationPhotoSetting
                {
                    SectionId = sectionId,
                    EvaluationType = request.EvaluationType,
                    PhotoRequired = request.PhotoRequired
                };
                db.MediaEvaluationPhotoSettings.Add(existing);
            }

            db.CurrentUserId ??= userId;
            await db.SaveChangesAsync(ct);

            var sectionName = await db.DocumentSections.AsNoTracking()
                .Where(s => s.Id == sectionId)
                .Select(s => s.Name)
                .FirstAsync(ct);

            return new MediaEvaluationPhotoSettingDto(
                sectionId,
                sectionName,
                existing.EvaluationType,
                existing.PhotoRequired,
                existing.Version);
        }, ct);
}
