using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Migrations;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

public class GrantReportsBuildMigrationPostgresTests
{
    private const string Prior = "20261211100026_ReviewConfigurePermission";
    private const string Current = "20261215080000_GrantReportsBuildToAllBuiltInRoles";
    private const string Process = "Migration GrantReportsBuildToAllBuiltInRoles";
    private const string Code = PermissionConstants.ReportsBuild;

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-017")]
    public Task Upgrade_and_replay_only_change_the_two_missing_system_grants() =>
        ScratchPostgresDatabase.RunAsync(async connection =>
        {
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                await arrange.Database.MigrateAsync(Prior);
                foreach (var type in Enum.GetValues<RoleType>())
                    if (!await arrange.Roles.AnyAsync(r => r.Type == type && r.IsSystemRole))
                        arrange.Roles.Add(new Role { Type = type, Name = $"Built-in {type}", IsSystemRole = true });
                arrange.Roles.Add(new Role { Type = RoleType.RdManager, Name = "Custom research role", IsSystemRole = false });
                await arrange.SaveChangesAsync();

                var head = await arrange.Roles.SingleAsync(r => r.Type == RoleType.SectionHead && r.IsSystemRole);
                var build = await arrange.Permissions.SingleAsync(p => p.Code == Code);
                if (!await arrange.RolePermissions.AnyAsync(rp => rp.RoleId == head.Id && rp.PermissionId == build.Id))
                {
                    arrange.RolePermissions.Add(new RolePermission { RoleId = head.Id, PermissionId = build.Id });
                    await arrange.SaveChangesAsync();
                }
            }

            Dictionary<int, int> versions;
            int[] targets;
            int[] initialHolders;
            await using (var before = ScratchPostgresDatabase.NewContext(connection))
            {
                versions = await before.Roles.AsNoTracking().ToDictionaryAsync(r => r.Id, r => r.PermissionVersion);
                targets = await before.Roles.AsNoTracking().Where(r => r.IsSystemRole &&
                    (r.Type == RoleType.SystemAdministrator || r.Type == RoleType.RdManager)).Select(r => r.Id).ToArrayAsync();
                Assert.Equal(2, targets.Length);
                initialHolders = await Holders(before);
                Assert.Empty(initialHolders.Intersect(targets));
            }

            await using (var act = ScratchPostgresDatabase.NewContext(connection))
                await act.Database.MigrateAsync(Current);
            await Verify(1, "Granted");

            await using (var replay = ScratchPostgresDatabase.NewContext(connection))
            {
                await using var transaction = await replay.Database.BeginTransactionAsync();
                foreach (var operation in new GrantReportsBuildToAllBuiltInRoles().UpOperations.Cast<SqlOperation>())
                    await replay.Database.ExecuteSqlRawAsync(operation.Sql);
                await transaction.CommitAsync();
            }
            await Verify(1, "Granted");

            await using (var rollback = ScratchPostgresDatabase.NewContext(connection))
                await rollback.Database.MigrateAsync(Prior);
            await Verify(2, "Revoked");

            // A site may already have assigned Reports.Build before Up. A second upgrade/rollback
            // must keep that assignment even though an older migration audit exists for this role.
            var preGranted = targets[0];
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                var permission = await arrange.Permissions.AsNoTracking().SingleAsync(p => p.Code == Code);
                arrange.RolePermissions.Add(new RolePermission { RoleId = preGranted, PermissionId = permission.Id });
                await arrange.SaveChangesAsync();
            }
            await using (var upgrade = ScratchPostgresDatabase.NewContext(connection))
                await upgrade.Database.MigrateAsync(Current);
            await using (var rollback = ScratchPostgresDatabase.NewContext(connection))
                await rollback.Database.MigrateAsync(Prior);
            await using (var check = ScratchPostgresDatabase.NewContext(connection))
                Assert.Equal(initialHolders.Append(preGranted).Order(), await Holders(check));

            async Task Verify(int bumps, string delta)
            {
                await using var check = ScratchPostgresDatabase.NewContext(connection);
                Assert.Equal((bumps == 1 ? initialHolders.Concat(targets) : initialHolders).Order(), await Holders(check));
                foreach (var role in await check.Roles.AsNoTracking().ToListAsync())
                    Assert.Equal(versions[role.Id] + (targets.Contains(role.Id) ? bumps : 0), role.PermissionVersion);
                var process = bumps == 1 ? Process : Process + " (Down)";
                var audits = await check.AuditLogs.AsNoTracking().Where(a => a.SystemProcessName == process).ToListAsync();
                Assert.Equal(targets.Select(id => id.ToString()).Order(), audits.Select(a => a.EntityId).Order());
                foreach (var row in audits)
                {
                    Assert.Equal("ROLE_PERMISSIONS_UPDATED", row.Action);
                    Assert.Equal("Role", row.EntityName);
                    Assert.Equal(ActorType.System, row.ActorType);
                    Assert.Equal(0, row.UserId);
                    using var old = JsonDocument.Parse(Assert.IsType<string>(row.PreviousValue));
                    using var next = JsonDocument.Parse(Assert.IsType<string>(row.NewValue));
                    Assert.Equal(bumps == 2, old.RootElement.GetProperty("PermissionCodes").EnumerateArray().Any(e => e.GetString() == Code));
                    Assert.Equal(bumps == 1, next.RootElement.GetProperty("PermissionCodes").EnumerateArray().Any(e => e.GetString() == Code));
                    Assert.Equal(Code, Assert.Single(next.RootElement.GetProperty(delta).EnumerateArray()).GetString());
                }
            }
        });

    private static Task<int[]> Holders(MicroLimsDbContext db) =>
        db.RolePermissions.AsNoTracking().Where(rp => rp.Permission!.Code == Code)
            .Select(rp => rp.RoleId).Order().ToArrayAsync();
}
