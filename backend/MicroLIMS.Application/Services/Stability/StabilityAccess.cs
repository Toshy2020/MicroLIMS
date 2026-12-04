using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

public sealed class StabilityAccess(IMicroLimsDbContext db, PermissionService permissions, IUserSectionScopeService sections)
{
    internal async Task RequirePermissionAsync(int actor, string permission, CancellationToken ct)
    {
        if (!await permissions.UserHasPermissionAsync(actor, permission, ct))
            throw Denied();
    }

    internal async Task RequireSectionAsync(int actor, int sectionId, SectionAccess access, CancellationToken ct)
    {
        var scope = access switch
        {
            SectionAccess.Configure => await sections.GetConfigurableSectionIdsAsync(actor, ct),
            SectionAccess.Read => await ReadableSectionsAsync(actor, ct),
            _ => await sections.GetMemberSectionIdsAsync(actor, ct)
        };
        if (scope is not null && !scope.Contains(sectionId))
            throw Denied();
    }

    internal async Task<IReadOnlyList<int>?> ReadableSectionsAsync(int actor, CancellationToken ct)
    {
        var hasCrossSectionRole = await db.Users.AsNoTracking().AnyAsync(u => u.Id == actor && u.IsActive
            && u.Role != null && (u.Role.Type == RoleType.Qa || u.Role.Type == RoleType.RdManager), ct);
        return hasCrossSectionRole ? null : await sections.GetReadableSectionIdsAsync(actor, ct);
    }

    internal async Task<StabilityProtocol> ProtocolAsync(int id, int actor, SectionAccess scope, CancellationToken ct)
    {
        var query = scope == SectionAccess.Read ? db.StabilityProtocols.AsNoTracking() : db.StabilityProtocols.AsTracking();
        var protocol = await query.SingleOrDefaultAsync(p => p.Id == id, ct)
            ?? throw Missing("protocol");
        await RequireSectionAsync(actor, protocol.SectionId, scope, ct);
        return protocol;
    }

    // Keep multi-query protocol and inventory reads on one committed stability state.
    internal Task<T> ReadAsync<T>(int actor, Func<Task<T>> query, CancellationToken ct) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequirePermissionAsync(actor, PermissionConstants.StabilityView, ct);
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlAsync(
                    $"SELECT pg_advisory_xact_lock_shared({AdvisoryLockKeys.StabilityProtocol})", ct);
            return await query();
        }, ct);

    // Serialize related protocol, chamber and inventory mutations before any validation reads.
    internal Task<T> WriteAsync<T>(int actor, string permission, Func<Task<T>> command, CancellationToken ct) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            await RequirePermissionAsync(actor, permission, ct);
            await LockWritesAsync(db, ct);
            db.CurrentUserId = actor;
            try
            {
                return await command();
            }
            catch (DbUpdateConcurrencyException ex) when (ex is not StabilityConcurrencyException)
            {
                throw new StabilityConcurrencyException(ex);
            }
        }, ct);

    internal static async Task LockWritesAsync(IMicroLimsDbContext db, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.StabilityProtocol})", ct);
    }

    internal void RequireVersion(IVersionedEntity entity)
    {
        if (db.ExpectedVersion is null)
            throw new BusinessRuleException(MessageCodes.StabilityVersionRequired, "Provide the version of the stability record.");
        if (db.ExpectedVersion != entity.Version)
            throw new StabilityConcurrencyException();
    }

    internal static NotFoundException Missing(string record) =>
        new(MessageCodes.StabilityRecordNotFound, $"The stability {record} could not be found.");

    internal static CodedAccessDeniedException Denied() =>
        new(MessageCodes.StabilityAccessDenied, "You do not have access to this stability operation.");

    internal static string RequiredText(string? value, int maxLength, string field)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Trim().Length > maxLength)
            throw new BusinessRuleException(MessageCodes.StabilityInvalid, $"Provide a valid {field} (up to {maxLength} characters).");
        return value.Trim();
    }

    internal static void RequireState(bool allowed)
    {
        if (!allowed)
            throw new BusinessRuleException(MessageCodes.StabilityTransitionRefused, "This operation is unavailable in the current stability record state.");
    }

    internal static async Task<int> SignAsync(IMicroLimsDbContext db, IElectronicSignatureService signatures, int actor,
        string password, SignatureMeaning meaning, string entity, int id, uint version, string reason, string? ipAddress, CancellationToken ct)
    {
        try
        {
            var signature = await signatures.SignAsync(actor, password ?? string.Empty, meaning, entity, id, $"(v{version}) {reason}", ipAddress, ct);
            await db.SaveChangesAsync(ct);
            return signature.Id;
        }
        catch (SignatureVerificationException ex)
        {
            throw new BusinessRuleException(MessageCodes.StabilitySignatureRefused, ex.Message);
        }
    }
}

internal sealed class StabilityConcurrencyException(Exception? cause = null)
    : DbUpdateConcurrencyException("The stability record changed. Reload before submitting again.", cause), ICodedMessage
{
    public string Code => MessageCodes.StabilityVersionConflict;
    public IReadOnlyDictionary<string, string>? Parameters => null;
}
