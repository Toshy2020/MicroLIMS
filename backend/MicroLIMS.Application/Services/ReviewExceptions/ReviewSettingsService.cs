using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// The settings of one laboratory section for the review exception list. An absent row reads as
// "everything off" at version 0.
public sealed record ConfigurableReviewSectionDto(int SectionId, string SectionName);

public sealed record ReviewSettingsDto(
    int SectionId, int? NearExpiryDays, DateTime? UpdatedAtUtc, string? UpdatedByName, uint Version);

// Per-section review settings (today: the near-expiry window). The caller must hold Review.Configure (Section
// Head; never the System Administrator) and may reach only the sections it can configure. A section outside
// that reach, and a section that does not exist, answer the same way (404) so the answer never says which.
public sealed class ReviewSettingsService(
    IMicroLimsDbContext db,
    PermissionService permissions,
    IUserSectionScopeService scope,
    ILabClock clock)
{
    public const int MinNearExpiryDays = 1;
    public const int MaxNearExpiryDays = 365;

    public async Task<List<ConfigurableReviewSectionDto>> GetSectionsAsync(int actingUserId, CancellationToken cancellationToken = default)
    {
        var ids = await ConfigurableSectionsAsync(actingUserId, cancellationToken);
        var sections = db.DocumentSections.AsNoTracking().Where(section => section.IsActive);
        if (ids is not null) sections = sections.Where(section => ids.Contains(section.Id));
        return await sections.OrderBy(section => section.Name).ThenBy(section => section.Id)
            .Select(section => new ConfigurableReviewSectionDto(section.Id, section.Name)).ToListAsync(cancellationToken);
    }

    public async Task<ReviewSettingsDto> GetAsync(int sectionId, int actingUserId, CancellationToken cancellationToken = default)
    {
        await RequireAsync(sectionId, actingUserId, cancellationToken);
        return await ReadAsync(sectionId, cancellationToken);
    }

    public async Task<ReviewSettingsDto> SetNearExpiryDaysAsync(
        int sectionId, int? nearExpiryDays, uint? expectedVersion, int actingUserId, CancellationToken cancellationToken = default)
    {
        await RequireAsync(sectionId, actingUserId, cancellationToken);

        if (nearExpiryDays is < MinNearExpiryDays or > MaxNearExpiryDays)
            throw new BusinessRuleException(MessageCodes.ReviewNearExpiryDaysInvalid,
                "The near-expiry window must be a whole number of days from 1 to 365, or empty to turn it off.");

        var auditReason = nearExpiryDays is int days
            ? $"Set the review near-expiry window to {days} days."
            : "Turned the review near-expiry window off.";

        return await UnitOfWork.RunAsync(db, async () =>
        {
            var row = await db.ReviewSectionSettings
                .FirstOrDefaultAsync(setting => setting.SectionId == sectionId, cancellationToken);
            // The version the caller loaded must be the current one; no row reads as version 0.
            if ((expectedVersion ?? 0u) != (row?.Version ?? 0u))
                throw new CodedConflictException(MessageCodes.ReviewSettingsVersionStale,
                    "The review settings changed after they were loaded. Reload and try again.");
            if (row is null)
            {
                row = new ReviewSectionSetting { SectionId = sectionId };
                db.ReviewSectionSettings.Add(row);
            }

            row.NearExpiryDays = nearExpiryDays;
            row.UpdatedAtUtc = clock.UtcNow.UtcDateTime;
            row.UpdatedByUserId = actingUserId;

            var previousActor = db.CurrentUserId;
            var previousReason = db.CurrentReason;
            db.CurrentUserId = actingUserId;
            db.CurrentReason = auditReason;
            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            finally
            {
                db.CurrentUserId = previousActor;
                db.CurrentReason = previousReason;
            }

            var updatedBy = await db.Users.AsNoTracking().Where(user => user.Id == actingUserId)
                .Select(user => (string?)user.FullName)
                .SingleOrDefaultAsync(cancellationToken);
            return new ReviewSettingsDto(sectionId, row.NearExpiryDays, row.UpdatedAtUtc, updatedBy, row.Version);
        }, cancellationToken);
    }

    private async Task<ReviewSettingsDto> ReadAsync(int sectionId, CancellationToken cancellationToken)
    {
        var setting = await db.ReviewSectionSettings.AsNoTracking()
            .Where(row => row.SectionId == sectionId)
            .Select(row => new ReviewSettingsDto(
                row.SectionId, row.NearExpiryDays, row.UpdatedAtUtc,
                row.UpdatedByUser == null ? null : row.UpdatedByUser.FullName, row.Version))
            .SingleOrDefaultAsync(cancellationToken);
        return setting ?? new ReviewSettingsDto(sectionId, null, null, null, 0u);
    }

    private async Task<IReadOnlyList<int>?> ConfigurableSectionsAsync(int actingUserId, CancellationToken cancellationToken)
    {
        if (!await permissions.UserHasPermissionAsync(actingUserId, PermissionConstants.ReviewConfigure, cancellationToken))
            throw new CodedAccessDeniedException(MessageCodes.ReviewConfigureRequired,
                "You do not have permission to change the review settings of a laboratory section.");

        // null means the caller may configure every section (Sections.ConfigureAll).
        return await scope.GetConfigurableSectionIdsAsync(actingUserId, cancellationToken);
    }

    private async Task RequireAsync(int sectionId, int actingUserId, CancellationToken cancellationToken)
    {
        var configurable = await ConfigurableSectionsAsync(actingUserId, cancellationToken);
        var reachable = configurable is null || configurable.Contains(sectionId);
        if (!reachable || !await db.DocumentSections.AsNoTracking().AnyAsync(section => section.Id == sectionId, cancellationToken))
            throw new NotFoundException(MessageCodes.ReviewSettingsSectionNotFound, "Laboratory section not found.");
    }
}
