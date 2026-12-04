using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Exceptions;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services;

public record RoleDetailDto(int Id, string Name, string? Description, string Type, bool IsSystemRole, bool IsActive, List<string> PermissionCodes)
{
    // The record's row version, sent back as If-Match with an edit.
    public uint Version { get; init; }
    // Administration + GxP pairs the role holds today ("A + B"); empty when it is clean.
    public List<string> SodConflicts { get; init; } = new();
}
public record PermissionDto(string Code, string Description, bool IsEnforced);
public record SodRulesDto(List<string> AdministrationCodes, List<string> GxpExecutionAndApprovalCodes);

// Role CRUD + permission-grant management. Plain create/update/delete
// rely on IMicroLimsDbContext.SaveChanges's automatic audit capture -
// the same convention ItemService/MasterDataController's CRUD already
// uses, with no custom AuditLog code. UpdatePermissionsAsync is the one
// exception: granting/revoking spans several RolePermission rows, so a
// single consolidated old-set/new-set entry is genuinely more useful
// than N generic per-row Create/Delete entries - the same reasoning
// UserService.ChangeRoleAsync/SetStatusAsync already apply to their own
// multi-field security-sensitive changes.
public class RoleService
{
    private readonly IMicroLimsDbContext _db;
    private readonly PermissionService _permissionService;
    private readonly AdministrationContinuityGuard _continuityGuard;
    private readonly IElectronicSignatureService _signatureService;
    private readonly TimeProvider _time;

    public RoleService(IMicroLimsDbContext db, PermissionService permissionService, TimeProvider? timeProvider = null, AdministrationContinuityGuard? continuityGuard = null, IElectronicSignatureService? signatureService = null)
    {
        _time = timeProvider ?? TimeProvider.System;
        _signatureService = signatureService ?? new ElectronicSignatureService(db, _time);
        _continuityGuard = continuityGuard ?? new AdministrationContinuityGuard(db);
        _db = db;
        _permissionService = permissionService;
    }

    public async Task<RoleDetailDto?> GetByIdAsync(int id)
    {
        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == id);
        if (role is null) return null;
        var codes = await _permissionService.GetPermissionCodesForRoleAsync(id);
        return ToDto(role, codes);
    }

    // Codes in PermissionConstants.Hidden stay in the database but are never
    // shown or edited through the Roles API.
    private static List<string> Visible(IEnumerable<string> codes) =>
        codes.Where(c => !PermissionConstants.Hidden.Contains(c)).ToList();

    public async Task<List<PermissionDto>> GetAllPermissionsAsync()
    {
        // An array, not the IReadOnlySet itself: Npgsql cannot translate IReadOnlySet.Contains.
        var hidden = PermissionConstants.Hidden.ToArray();
        return await _db.Permissions.Where(p => !hidden.Contains(p.Code)).OrderBy(p => p.Code).Select(p => new PermissionDto(p.Code, p.Description, p.IsEnforced)).ToListAsync();
    }

    // baseType: which of the 4 RoleType values this role's holders are
    // treated as by the still-untouched [Authorize(Roles=...)] attributes
    // and the JWT Role claim - RoleType has no 5th "custom" value, and
    // widening it would ripple into DashboardController.CurrentRole and
    // every other Role.Type read-site this phase is explicitly not
    // touching. A new role is a fully distinct row (own permission
    // grants via RolePermission, enforced by any new policy-based
    // endpoint) that simply borrows an existing legacy bucket for
    // role-string compatibility. Pick the least-privileged bucket that
    // still makes sense for the role's intended use; it is not the same
    // thing as the role's actual (permission-based) access.
    public Task<RoleDetailDto> CreateAsync(string name, string? description, RoleType baseType, string? reason) =>
        UnitOfWork.RunAsync(_db, () => CreateCoreAsync(name, description, baseType, reason));

    private async Task<RoleDetailDto> CreateCoreAsync(string name, string? description, RoleType baseType, string? rawReason)
    {
        var reason = AdminActionReason.Require(rawReason, "create a role");
        if (string.IsNullOrWhiteSpace(name))
            throw new BusinessRuleException(MessageCodes.UserRoleNameRequired, "Role name is required.");

        // A new role copies its base system role's grants (below); refuse
        // before anything is saved if that copy would mix administration with GxP.
        var baseCodes = await _db.RolePermissions
            .Where(rp => rp.Role!.IsSystemRole && rp.Role.Type == baseType)
            .Select(rp => rp.Permission!.Code)
            .Distinct()
            .ToListAsync();
        var baseConflicts = SegregationOfDutiesRules.FindConflicts(baseCodes);
        if (baseConflicts.Count > 0)
            throw new SegregationOfDutiesViolationException(baseConflicts);
        // A role based on QA inherits its limits; refuse if the base grants already break them.
        var baseQaConflicts = SegregationOfDutiesRules.FindQaConflicts(baseType is RoleType.Qa or RoleType.RdManager, baseCodes);
        if (baseQaConflicts.Count > 0)
            throw IndependenceConflict(baseType, baseCodes, baseQaConflicts);

        _db.CurrentReason = reason;
        var role = new Role { Name = name, Description = description, Type = baseType, IsSystemRole = false, IsActive = true };
        _db.Roles.Add(role);
        await _db.SaveChangesAsync(); // automatic audit capture logs Action="Create" for this row, with the now-assigned Id

        // Endpoints authorize by permission, so a role with none could do
        // nothing. It starts with what its base system role has today; the
        // administrator narrows it on the Roles screen.
        var basePermissionIds = await _db.RolePermissions
            .Where(rp => rp.Role!.IsSystemRole && rp.Role.Type == baseType)
            .Select(rp => rp.PermissionId)
            .Distinct()
            .ToListAsync();
        foreach (var permissionId in basePermissionIds)
            _db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permissionId });
        if (basePermissionIds.Count > 0)
            await _db.SaveChangesAsync();

        return ToDto(role, await _permissionService.GetPermissionCodesForRoleAsync(role.Id));
    }

    public async Task<RoleDetailDto> UpdateAsync(int id, string name, string? description, string? reason)
    {
        var trimmedReason = AdminActionReason.Require(reason, "change a role");
        if (string.IsNullOrWhiteSpace(name))
            throw new BusinessRuleException(MessageCodes.UserRoleNameRequired, "Role name is required.");

        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.UserRoleNotFound,
                $"Role {id} not found.",
                new Dictionary<string, string> { ["roleId"] = id.ToString(CultureInfo.InvariantCulture) });
        RecordVersion.EnsureCurrent(_db, role);

        _db.CurrentReason = trimmedReason;
        role.Name = name;
        role.Description = description;
        await _db.SaveChangesAsync(); // automatic audit capture logs Action="Update" with the full before/after diff

        var codes = await _permissionService.GetPermissionCodesForRoleAsync(id);
        return ToDto(role, codes);
    }

    // Signed (D7): the administrator's password is re-verified and the
    // signature is linked to the deleted role's id.
    public Task DeleteAsync(int id, string? reason, int actingUserId, string? password, string? ipAddress = null) =>
        UnitOfWork.RunAsync(_db, () => DeleteCoreAsync(id, reason, actingUserId, password, ipAddress));

    private async Task DeleteCoreAsync(int id, string? rawReason, int actingUserId, string? password, string? ipAddress)
    {
        var reason = AdminActionReason.Require(rawReason, "delete a role");
        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.UserRoleNotFound,
                $"Role {id} not found.",
                new Dictionary<string, string> { ["roleId"] = id.ToString(CultureInfo.InvariantCulture) });

        if (role.IsSystemRole)
            throw new BusinessRuleException(MessageCodes.UserSystemRoleCannotDelete, "System roles cannot be deleted.");

        var inUseCount = await _db.Users.CountAsync(u => u.RoleId == id);
        if (inUseCount > 0)
            throw new BusinessRuleException(
                MessageCodes.UserRoleAssignedToUsers,
                $"Role '{role.Name}' is currently assigned to {inUseCount} user(s) and cannot be deleted.",
                new Dictionary<string, string>
                {
                    ["roleName"] = role.Name,
                    ["userCount"] = inUseCount.ToString(CultureInfo.InvariantCulture),
                });

        _db.CurrentUserId = actingUserId;
        _db.CurrentReason = reason;
        await _signatureService.SignAsync(actingUserId, password ?? string.Empty, SignatureMeaning.RoleDeleted,
            nameof(Role), id, $"Deleted role {role.Name}: {reason}", ipAddress);

        var grantedPermissions = await _db.RolePermissions.Where(rp => rp.RoleId == id).ToListAsync();
        _db.RolePermissions.RemoveRange(grantedPermissions);
        _db.Roles.Remove(role);
        await _db.SaveChangesAsync(); // automatic audit capture logs Action="Delete" for both the Role row and each removed RolePermission row
    }

    // Signed (D7): password re-entry; the signature is linked to the role.
    public Task<RoleDetailDto> UpdatePermissionsAsync(int id, List<string> permissionCodes, int actingUserId, string? reason, string? password, string? ipAddress = null) =>
        UnitOfWork.RunAsync(_db, () => UpdatePermissionsCoreAsync(id, permissionCodes, actingUserId, reason, password, ipAddress));

    private async Task<RoleDetailDto> UpdatePermissionsCoreAsync(int id, List<string> permissionCodes, int actingUserId, string? rawReason, string? password, string? ipAddress)
    {
        var reason = AdminActionReason.Require(rawReason, "change a role's permissions");
        var role = await _db.Roles.FirstOrDefaultAsync(r => r.Id == id)
            ?? throw new NotFoundException(
                MessageCodes.UserRoleNotFound,
                $"Role {id} not found.",
                new Dictionary<string, string> { ["roleId"] = id.ToString(CultureInfo.InvariantCulture) });

        // Mirrors the self-role-change block in UserService.ChangeRoleAsync.
        var actingUserRoleId = await _db.Users.AsNoTracking()
            .Where(u => u.Id == actingUserId)
            .Select(u => (int?)u.RoleId)
            .FirstOrDefaultAsync();
        if (actingUserRoleId == id)
            throw new BusinessRuleException(
                MessageCodes.UserCannotModifyOwnRolePermissions,
                "You cannot change the permissions of your own role.");

        var hiddenRequested = permissionCodes.Where(PermissionConstants.Hidden.Contains).Distinct().ToList();
        if (hiddenRequested.Count > 0)
            throw new BusinessRuleException(
                MessageCodes.UserPermissionCodesNotAssignable,
                $"Permission code(s) not available for assignment: {string.Join(", ", hiddenRequested)}.",
                new Dictionary<string, string> { ["codes"] = string.Join(", ", hiddenRequested) });

        var validCodes = await _db.Permissions.Select(p => p.Code).ToListAsync();
        var unknown = permissionCodes.Except(validCodes).ToList();
        if (unknown.Count > 0)
            throw new BusinessRuleException(
                MessageCodes.UserPermissionCodesUnknown,
                $"Unknown permission code(s): {string.Join(", ", unknown)}.",
                new Dictionary<string, string> { ["codes"] = string.Join(", ", unknown) });

        // Checked before the first grant/revoke, which each save on their own.
        // A save that removes the conflicts of an already-violating role passes.
        var sodConflicts = SegregationOfDutiesRules.FindConflicts(permissionCodes);
        if (sodConflicts.Count > 0)
            throw new SegregationOfDutiesViolationException(sodConflicts);

        var allCurrentCodes = await _permissionService.GetPermissionCodesForRoleAsync(id);
        // Hidden grants are not part of the edit: they stay exactly as they are.
        var preservedHidden = allCurrentCodes.Where(PermissionConstants.Hidden.Contains).ToList();
        var currentCodes = Visible(allCurrentCodes);

        // Quality Assurance independence: a QA-type role, or any role given a QA-only code, may
        // hold no laboratory, administration or configuration code. Hidden grants count, since
        // they stay on the role. Refused before the signature and before any grant is saved.
        var qaConflicts = SegregationOfDutiesRules.FindQaConflicts(role.Type is RoleType.Qa or RoleType.RdManager, permissionCodes.Concat(preservedHidden));
        if (qaConflicts.Count > 0)
            throw IndependenceConflict(role.Type, permissionCodes, qaConflicts);

        await _continuityGuard.EnsureAdministrableAfterAsync(AdministrationChange.RolePermissionsReplaced(id, permissionCodes.Concat(preservedHidden).ToList()));

        // Signs before the first grant/revoke (each of which saves): a wrong
        // password throws and no permission changes.
        _db.CurrentUserId = actingUserId;
        _db.CurrentReason = reason;
        await _signatureService.SignAsync(actingUserId, password ?? string.Empty, SignatureMeaning.RolePermissionsChanged,
            nameof(Role), id, $"Permissions of role {role.Name} changed: {reason}", ipAddress);

        var toGrant = permissionCodes.Except(currentCodes).ToList();
        var toRevoke = currentCodes.Except(permissionCodes).ToList();

        var permissionIdByCode = await _db.Permissions
            .Where(p => toGrant.Contains(p.Code) || toRevoke.Contains(p.Code))
            .ToDictionaryAsync(p => p.Code, p => p.Id);

        foreach (var code in toGrant)
            await _permissionService.GrantAsync(id, permissionIdByCode[code]);
        foreach (var code in toRevoke)
            await _permissionService.RevokeAsync(id, permissionIdByCode[code]);

        // Once per call, and only when a grant actually changed. Saved with
        // the audit entry below, i.e. after the grants and in the same
        // transaction (UnitOfWork), so a token can never be issued with the
        // new version but the old grants. Every access token issued from
        // this role's earlier grants stops validating (AccessTokenRevalidator).
        if (toGrant.Count > 0 || toRevoke.Count > 0)
            role.PermissionVersion++;

        // PermissionService.GrantAsync/RevokeAsync each call SaveChangesAsync
        // internally (see PermissionService), so this audit entry is
        // written and saved separately rather than batched with the
        // grant/revoke - it still captures the full before/after diff in
        // one record, which is what actually matters for "old value ->
        // new value, who, when".
        _db.AuditLogs.Add(new AuditLog
        {
            EntityName = nameof(Role),
            EntityId = id.ToString(),
            Action = "ROLE_PERMISSIONS_UPDATED",
            PreviousValue = JsonSerializer.Serialize(new { PermissionCodes = currentCodes }),
            NewValue = JsonSerializer.Serialize(new { PermissionCodes = permissionCodes, Granted = toGrant, Revoked = toRevoke }),
            Reason = reason,
            UserId = actingUserId,
            Timestamp = _time.GetUtcNow().UtcDateTime
        });
        await _db.SaveChangesAsync();

        return ToDto(role, permissionCodes);
    }

    private static BusinessRuleException IndependenceConflict(RoleType roleType, IEnumerable<string> codes, IReadOnlyCollection<string> conflicts)
    {
        var stability = roleType == RoleType.RdManager || codes.Contains(PermissionConstants.StabilityApprove);
        var joined = string.Join(", ", conflicts);
        return new BusinessRuleException(
            stability ? MessageCodes.StabilityRoleCannotHoldPermissions : MessageCodes.UserRoleQaCannotHoldPermissions,
            stability ? $"An independent stability approval role cannot hold: {joined}." : SegregationOfDutiesRules.DescribeQaConflicts(conflicts),
            new Dictionary<string, string> { ["conflicts"] = joined });
    }

    private static RoleDetailDto ToDto(Role r, List<string> permissionCodes) =>
        new(r.Id, r.Name, r.Description, r.Type.ToString(), r.IsSystemRole, r.IsActive, Visible(permissionCodes))
        {
            Version = r.Version,
            SodConflicts = SegregationOfDutiesRules.FindConflicts(permissionCodes).Select(SegregationOfDutiesRules.Describe).ToList()
        };

    public static SodRulesDto GetSodRules() => new(
        SegregationOfDutiesRules.AdministrationCodes.OrderBy(c => c, StringComparer.Ordinal).ToList(),
        SegregationOfDutiesRules.GxpExecutionAndApprovalCodes.OrderBy(c => c, StringComparer.Ordinal).ToList());

    public static List<string> GetQaForbiddenCodes() =>
        SegregationOfDutiesRules.QaForbiddenCodes.OrderBy(c => c, StringComparer.Ordinal).ToList();

    public async Task<List<RoleResponse>> GetAllAsync()
    {
        var roles = await _db.Roles.AsNoTracking().ToListAsync();
        var grants = await _db.RolePermissions.AsNoTracking()
            .Select(rp => new { rp.RoleId, rp.Permission!.Code })
            .ToListAsync();
        var codesByRole = grants.GroupBy(g => g.RoleId).ToDictionary(g => g.Key, g => g.Select(x => x.Code).ToList());
        return roles
            .Select(r => RoleResponse.From(r, codesByRole.TryGetValue(r.Id, out var codes) ? Visible(codes) : []))
            .ToList();
    }
}
