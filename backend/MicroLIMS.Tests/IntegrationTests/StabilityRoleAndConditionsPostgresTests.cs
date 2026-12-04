using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Migrations;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class StabilityRoleAndConditionsPostgresTests(PostgresTestFixture fixture)
{
    [PostgresFact]
    [Trait("Requirement", "FS-STB-001")]
    public Task Upgrading_provisions_the_RdManager_with_exact_grants_and_audit() =>
        ScratchPostgresDatabase.RunAsync(async connection =>
        {
            const string name = "AddRdManagerRoleAndStabilityPermissions";
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                var migrations = arrange.Database.GetMigrations().ToList();
                var migration = migrations.FindIndex(m => m.EndsWith(name, StringComparison.Ordinal));
                Assert.True(migration > 0);
                await arrange.GetService<IMigrator>().MigrateAsync(migrations[migration - 1]);
                arrange.Roles.Add(new Role { Name = "Section Head", Type = RoleType.SectionHead, IsSystemRole = true, IsActive = true });
                await arrange.SaveChangesAsync();
                DbSeeder.SeedPermissionsAndGrants(arrange);
            }

            await using (var act = ScratchPostgresDatabase.NewContext(connection))
                await act.GetService<IMigrator>().MigrateAsync(name);

            await using var check = ScratchPostgresDatabase.NewContext(connection);
            var role = await check.Roles.AsNoTracking().SingleAsync(r => r.Type == RoleType.RdManager);
            Assert.Equal("R&D Manager", role.Name);
            Assert.True(role.IsSystemRole);
            Assert.True(role.IsActive);
            Assert.True(role.PermissionVersion > 1);
            string[] expected =
            [
                "Dashboards.LabOverview", "Discussions.View", "Kpi.View", "Messages.Use",
                "Samples.TrackAll", "Sections.ViewAll", "Stability.Approve", "Stability.View"
            ];
            var grants = await check.RolePermissions.AsNoTracking().Where(r => r.RoleId == role.Id)
                .Select(r => r.Permission!.Code).ToListAsync();
            Assert.Equal(expected, grants.Order(StringComparer.Ordinal));
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.EntityName == nameof(Role) && a.EntityId == role.Id.ToString() && a.Action == "ROLE_PERMISSIONS_UPDATED");
            Assert.Equal(0, audit.UserId);
            Assert.Equal(ActorType.System, audit.ActorType);
            Assert.Contains(name, audit.SystemProcessName);
            using var before = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
            using var after = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
            Assert.Empty(before.RootElement.GetProperty("PermissionCodes").EnumerateArray());
            Assert.Equal(expected, after.RootElement.GetProperty("PermissionCodes").EnumerateArray()
                .Select(e => e.GetString()).Order(StringComparer.Ordinal));
        });

    [PostgresFact]
    [Trait("Requirement", "FS-STB-001")]
    public Task Independent_stability_roles_refuse_every_forbidden_code() =>
        PostgresCases.RunAsync(new[] { RoleType.RdManager, RoleType.Reviewer }, AssertForbiddenCodesAsync);

    private async Task AssertForbiddenCodesAsync(RoleType roleType)
    {
        int roleId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var role = new Role { Name = Guid.NewGuid().ToString("N"), Type = roleType, IsActive = true };
            arrange.Roles.Add(role);
            await arrange.SaveChangesAsync();
            roleId = role.Id;
        }

        foreach (var forbidden in SegregationOfDutiesRules.QaForbiddenCodes)
        {
            await using var act = fixture.CreateDbContext();
            var service = new RoleService(act, new PermissionService(act));
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.UpdatePermissionsAsync(
                roleId, roleType == RoleType.RdManager ? [forbidden] : [PermissionConstants.StabilityApprove, forbidden],
                fixture.SeededUserId, "Verify stability approval independence", "unused"));
            Assert.Contains(forbidden, error.Message);
        }

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.RolePermissions.AsNoTracking().AnyAsync(p => p.RoleId == roleId));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(Role) && a.EntityId == roleId.ToString() && a.Action != "Create"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-002")]
    public async Task Conditions_are_seeded_once_with_the_approved_tolerances()
    {
        string[] presetCodes = ["-20C", "25-60", "30-65", "30-75", "40-75", "5C"];
        Dictionary<int, uint> originalVersions;
        await using (var arrange = fixture.CreateDbContext())
            originalVersions = await arrange.StorageConditions.AsNoTracking().Where(c => presetCodes.Contains(c.Code))
                .ToDictionaryAsync(c => c.Id, c => c.Version);

        await using (var act = fixture.CreateDbContext())
            Assert.Equal(0, await act.Database.ExecuteSqlRawAsync(AddRdManagerRoleAndStabilityPermissions.SeedStorageConditionsSql));

        await using var read = fixture.CreateDbContext();
        var rows = await read.StorageConditions.AsNoTracking().Where(c => presetCodes.Contains(c.Code)).ToListAsync();
        Assert.All(rows, c =>
        {
            Assert.True(c.IsActive);
            Assert.Equal(originalVersions[c.Id], c.Version);
        });
        var ids = rows.Select(c => c.Id.ToString()).ToArray();
        var audits = await read.AuditLogs.AsNoTracking().Where(a =>
            a.EntityName == nameof(StorageCondition) && a.Action == "Create" && ids.Contains(a.EntityId)).ToListAsync();
        foreach (var id in ids)
        {
            var audit = Assert.Single(audits, a => a.EntityId == id);
            Assert.Equal(ActorType.System, audit.ActorType);
            Assert.Equal(0, audit.UserId);
            Assert.Equal("Migration AddRdManagerRoleAndStabilityPermissions", audit.SystemProcessName);
        }
        Assert.Equal(new (string, decimal, decimal, decimal?, decimal?)[]
        {
            ("-20C", -20, 5, null, null), ("25-60", 25, 2, 60, 5), ("30-65", 30, 2, 65, 5),
            ("30-75", 30, 2, 75, 5), ("40-75", 40, 2, 75, 5), ("5C", 5, 3, null, null)
        }, rows.OrderBy(c => c.Code, StringComparer.Ordinal).Select(c =>
            (c.Code, c.TemperatureC, c.TemperatureToleranceC, c.RelativeHumidityPct, c.RelativeHumidityTolerancePct)));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-002")]
    public async Task Condition_edit_by_non_approver_is_refused()
    {
        var (_, condition) = await ArrangeConditionAsync(used: false);
        await using (var act = fixture.CreateDbContext())
        {
            var service = new StorageConditionService(act, new PermissionService(act));
            var error = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                service.UpdateAsync(fixture.SeededControllerUserId, condition.Id, Change(condition)));
            Assert.Equal(MessageCodes.StabilityAccessDenied, error.Code);
        }
        await using var check = fixture.CreateDbContext();
        Assert.Equal(condition.Name, await check.StorageConditions.AsNoTracking()
            .Where(c => c.Id == condition.Id).Select(c => c.Name).SingleAsync());
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityName == nameof(StorageCondition) && a.EntityId == condition.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-002")]
    public async Task Used_condition_cannot_be_edited_but_can_be_deactivated_with_audit()
    {
        var (actor, condition) = await ArrangeConditionAsync(used: true);
        await using (var act = fixture.CreateDbContext())
        {
            var service = new StorageConditionService(act, new PermissionService(act));
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.UpdateAsync(actor, condition.Id, Change(condition)));
            Assert.Equal(MessageCodes.StabilityConditionInUse, error.Code);
        }
        var clock = new StabilitySchemaPostgresTests.FixedClock();
        await using (var act = fixture.CreateDbContext(clock))
        {
            act.ExpectedVersion = condition.Version;
            await new StorageConditionService(act, new PermissionService(act)).SetActiveAsync(actor, condition.Id, false);
        }
        await using (var stale = fixture.CreateDbContext())
        {
            stale.ExpectedVersion = condition.Version;
            var service = new StorageConditionService(stale, new PermissionService(stale));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => service.SetActiveAsync(actor, condition.Id, true));
        }

        await using (var reactivate = fixture.CreateDbContext())
        {
            var service = new StorageConditionService(reactivate, new PermissionService(reactivate));
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.SetActiveAsync(actor, condition.Id, true));
            Assert.Equal(MessageCodes.StabilityConditionInUse, error.Code);
        }

        await using var check = fixture.CreateDbContext();
        var saved = await check.StorageConditions.AsNoTracking().SingleAsync(c => c.Id == condition.Id);
        Assert.Equal(condition.Name, saved.Name);
        Assert.Equal(condition.TemperatureC, saved.TemperatureC);
        Assert.NotEqual(condition.Version, saved.Version);
        Assert.False(saved.IsActive);
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(StorageCondition) && a.EntityId == condition.Id.ToString() && a.Action == "Update");
        Assert.Equal(actor, audit.UserId);
        Assert.Equal(StabilitySchemaPostgresTests.When.UtcDateTime, audit.Timestamp);
        Assert.Contains("IsActive", audit.PreviousValue);
        Assert.Contains("IsActive", audit.NewValue);
    }

    private static SaveStorageConditionRequest Change(StorageCondition condition) =>
        new(condition.Code, "Changed condition", 20m, 2m, null, null);

    private async Task<(int Actor, StorageCondition Condition)> ArrangeConditionAsync(bool used)
    {
        var suffix = Guid.NewGuid().ToString("N")[..12];
        await using var arrange = fixture.CreateDbContext();
        var role = new Role { Type = RoleType.RdManager, Name = suffix, IsActive = true };
        var condition = new StorageCondition { Code = suffix, Name = "Test condition", TemperatureC = 25m, TemperatureToleranceC = 2m };
        arrange.AddRange(role, condition);
        await arrange.SaveChangesAsync();
        var permissionId = await arrange.Permissions.AsNoTracking().Where(p => p.Code == PermissionConstants.StabilityApprove).Select(p => p.Id).SingleAsync();
        var user = new User { Username = "rd_" + suffix, FullName = "R&D approver", IsActive = true, RoleId = role.Id, PasswordHash = "unused" };
        arrange.AddRange(user, new RolePermission { RoleId = role.Id, PermissionId = permissionId });
        if (used)
        {
            var item = new Item { Code = suffix, Name = suffix, Category = SampleCategory.FinishedProduct };
            arrange.Items.Add(item);
            await arrange.SaveChangesAsync();
            var graph = await StabilitySchemaPostgresTests.SeedProtocolAsync(arrange, item.Id, fixture.SeededSectionId, "TEST-" + suffix);
            arrange.StabilityStudyConditions.Add(new StabilityStudyCondition
            {
                ProtocolId = graph.Protocol.Id, StorageConditionId = condition.Id, Pack = "Carton"
            });
        }
        await arrange.SaveChangesAsync();
        return (user.Id, condition);
    }
}

public class StabilityRoleAndConditionsEnumTests
{
    [Fact]
    public void Stability_chamber_is_appended_to_equipment_type()
    {
        Assert.Equal((int)EquipmentType.Caliper + 1, (int)EquipmentType.StabilityChamber);
        Assert.Equal(26, (int)EquipmentType.StabilityChamber);
    }
}
