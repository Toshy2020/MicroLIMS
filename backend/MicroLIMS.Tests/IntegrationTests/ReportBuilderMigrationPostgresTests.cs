using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Migrations;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

public class ReportBuilderMigrationPostgresTests
{
    private const string Prior = "20261208070031_AddEvidencePhotos";
    private const string Current = "20261208080000_AddReportBuilder";

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-017")]
    [Trait("Requirement", "FS-RPT-018")]
    [Trait("Requirement", "FS-RPT-019")]
    [Trait("Requirement", "FS-RPT-025")]
    [Trait("Requirement", "FS-RPT-026")]
    public Task Migration_grants_are_idempotent_and_down_only_revokes_report_grants() =>
        ScratchPostgresDatabase.RunAsync(async connection =>
        {
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                await arrange.Database.GetService<IMigrator>().MigrateAsync(Prior);
                foreach (var type in Enum.GetValues<RoleType>())
                    arrange.Roles.Add(new Role { Name = $"Report migration {type}", Type = type, IsSystemRole = true, IsActive = true });
                await arrange.SaveChangesAsync();
            }

            await using (var act = ScratchPostgresDatabase.NewContext(connection))
                await act.Database.GetService<IMigrator>().MigrateAsync(Current);

            int version;
            string headId;
            int auditCount;
            var codes = new[] { PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare };
            await using (var assertDb = ScratchPostgresDatabase.NewContext(connection))
            {
                var permissions = await assertDb.Permissions.AsNoTracking()
                    .Where(p => codes.Contains(p.Code))
                    .Select(p => new { p.Code, p.IsEnforced })
                    .ToListAsync();
                Assert.Equal(2, permissions.Count);
                Assert.All(permissions, p => Assert.True(p.IsEnforced));

                Assert.Equal(1, await TableCountAsync(connection, "SavedReports"));
                Assert.Equal(1, await TableCountAsync(connection, "ReportShares"));
                Assert.Equal(1, await TableCountAsync(connection, "ReportSchedules"));
                Assert.Equal(1, await TableCountAsync(connection, "ReportScheduleRecipients"));
                Assert.Equal(1, await TableCountAsync(connection, "ScheduledReportSnapshots"));

                var grants = await assertDb.RolePermissions.AsNoTracking()
                    .Where(rp => codes.Contains(rp.Permission!.Code))
                    .Select(rp => new { rp.Role!.Type, rp.Permission!.Code })
                    .ToListAsync();
                Assert.Equal(new[] { RoleType.SectionHead, RoleType.Reviewer, RoleType.Analyst, RoleType.QcManager, RoleType.Qa },
                    grants.Where(g => g.Code == PermissionConstants.ReportsBuild).Select(g => g.Type).Order());
                Assert.Equal(new[] { RoleType.SectionHead, RoleType.QcManager, RoleType.Qa },
                    grants.Where(g => g.Code == PermissionConstants.ReportsShare).Select(g => g.Type).Order());
                var head = await assertDb.Roles.AsNoTracking().SingleAsync(r => r.Name == "Report migration SectionHead");
                headId = head.Id.ToString(System.Globalization.CultureInfo.InvariantCulture);
                version = head.PermissionVersion;
                var audit = await assertDb.AuditLogs.AsNoTracking()
                    .Where(a => a.SystemProcessName == "Migration:AddReportBuilder").OrderBy(a => a.Id).ToListAsync();
                auditCount = audit.Count;
                Assert.Equal(3, version);
                Assert.Equal(8, auditCount);
                var headAudit = audit.Where(a => a.EntityId == headId).ToArray();
                Assert.Equal(2, headAudit.Length);
                Assert.All(headAudit, row =>
                {
                    Assert.Equal("Role", row.EntityName);
                    Assert.Equal("ROLE_PERMISSIONS_UPDATED", row.Action);
                    Assert.Equal(0, row.UserId);
                    Assert.NotNull(row.PreviousValue);
                    Assert.NotNull(row.NewValue);
                });
                Assert.Contains(PermissionConstants.ReportsBuild, Delta(headAudit[0].NewValue, "Granted"));
                Assert.Contains(PermissionConstants.ReportsShare, Delta(headAudit[1].NewValue, "Granted"));
            }

            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                await using var transaction = await act.Database.BeginTransactionAsync();
                foreach (var operation in new AddReportBuilder().UpOperations.OfType<SqlOperation>())
                {
                    await using var command = act.Database.GetDbConnection().CreateCommand();
                    command.Transaction = Microsoft.EntityFrameworkCore.Storage.DbContextTransactionExtensions.GetDbTransaction(transaction);
                    command.CommandText = operation.Sql;
                    await command.ExecuteNonQueryAsync();
                }
                await transaction.CommitAsync();
            }

            await using (var assertDb = ScratchPostgresDatabase.NewContext(connection))
            {
                Assert.Equal(8, await assertDb.RolePermissions.AsNoTracking().CountAsync(rp => codes.Contains(rp.Permission!.Code)));
                Assert.Equal(version, await assertDb.Roles.AsNoTracking().Where(r => r.Name == "Report migration SectionHead")
                    .Select(r => r.PermissionVersion).SingleAsync());
                Assert.Equal(auditCount, await assertDb.AuditLogs.AsNoTracking().CountAsync(a => a.SystemProcessName == "Migration:AddReportBuilder"));
            }

            int customGrantId;
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                var permissionId = await arrange.Permissions.AsNoTracking().Where(p => p.Code == PermissionConstants.ReportsBuild)
                    .Select(p => p.Id).SingleAsync();
                var roleId = await arrange.Roles.AsNoTracking().Where(r => r.Type == RoleType.RdManager)
                    .Select(r => r.Id).SingleAsync();
                var grant = new RolePermission { PermissionId = permissionId, RoleId = roleId };
                arrange.RolePermissions.Add(grant);
                await arrange.SaveChangesAsync();
                customGrantId = grant.Id;
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.GetService<IMigrator>().MigrateAsync(Prior));
                Assert.Contains("additional role grants exist", error.MessageText);
            }
            await using (var check = ScratchPostgresDatabase.NewContext(connection))
            {
                Assert.True(await check.RolePermissions.AsNoTracking().AnyAsync(rp => rp.Id == customGrantId));
                Assert.Equal(9, await check.RolePermissions.AsNoTracking().CountAsync(rp => codes.Contains(rp.Permission!.Code)));
            }
            await using (var cleanup = ScratchPostgresDatabase.NewContext(connection))
            {
                cleanup.RolePermissions.Remove(await cleanup.RolePermissions.SingleAsync(rp => rp.Id == customGrantId));
                await cleanup.SaveChangesAsync();
            }

            int savedReportId;
            await using (var arrange = ScratchPostgresDatabase.NewContext(connection))
            {
                var roleId = await arrange.Roles.AsNoTracking().Where(r => r.Type == RoleType.SectionHead).Select(r => r.Id).FirstAsync();
                var user = new User { FullName = "Mig User", Username = "mig_rpt_" + Guid.NewGuid().ToString("N")[..6], PasswordHash = "test", RoleId = roleId, IsActive = true };
                arrange.Users.Add(user);
                await arrange.SaveChangesAsync();
                var report = new SavedReport
                {
                    OwnerUserId = user.Id, Name = "Saved row", Dataset = "results", SpecJson = "{}",
                    CreatedAtUtc = new DateTime(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc),
                    UpdatedAtUtc = new DateTime(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc)
                };
                arrange.SavedReports.Add(report);
                await arrange.SaveChangesAsync();
                savedReportId = report.Id;
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.GetService<IMigrator>().MigrateAsync(Prior));
                Assert.Contains("saved reports or shares exist", error.MessageText);
            }
            await using (var cleanup = ScratchPostgresDatabase.NewContext(connection))
            {
                cleanup.SavedReports.Remove(await cleanup.SavedReports.SingleAsync(r => r.Id == savedReportId));
                await cleanup.SaveChangesAsync();
            }

            // Down must also refuse when ReportShares rows exist even with SavedReports empty.
            await using (var arrangeShareOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                await arrangeShareOnly.Database.ExecuteSqlRawAsync(
                    "ALTER TABLE \"ReportShares\" DROP CONSTRAINT \"FK_ReportShares_SavedReports_ReportId\";");
                await arrangeShareOnly.Database.ExecuteSqlRawAsync(
                    "INSERT INTO \"ReportShares\" (\"ReportId\", \"SectionId\") VALUES (999999, NULL);");
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.GetService<IMigrator>().MigrateAsync(Prior));
                Assert.Contains("saved reports or shares exist", error.MessageText);
            }
            await using (var cleanupShareOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                await cleanupShareOnly.Database.ExecuteSqlRawAsync("DELETE FROM \"ReportShares\";");
                await cleanupShareOnly.Database.ExecuteSqlRawAsync(
                    "ALTER TABLE \"ReportShares\" ADD CONSTRAINT \"FK_ReportShares_SavedReports_ReportId\" FOREIGN KEY (\"ReportId\") REFERENCES \"SavedReports\" (\"Id\") ON DELETE CASCADE;");
            }

            // Down must also refuse when ReportSchedules or ReportScheduleRecipients rows exist.
            await using (var arrangeScheduleOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                await arrangeScheduleOnly.Database.ExecuteSqlRawAsync(
                    "ALTER TABLE \"ReportSchedules\" DROP CONSTRAINT \"FK_ReportSchedules_SavedReports_ReportId\";");
                await arrangeScheduleOnly.Database.ExecuteSqlRawAsync(
                    "INSERT INTO \"ReportSchedules\" (\"ReportId\", \"Frequency\", \"LocalTime\", \"IsActive\", \"ConsecutiveFailures\", \"NextRunAtUtc\", \"CreatedAtUtc\", \"UpdatedAtUtc\") VALUES (999999, 1, '08:00:00', TRUE, 0, '2026-12-09T08:00:00Z', '2026-12-08T12:00:00Z', '2026-12-08T12:00:00Z');");
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.GetService<IMigrator>().MigrateAsync(Prior));
                Assert.Contains("report schedules exist", error.MessageText);
            }
            await using (var cleanupScheduleOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                await cleanupScheduleOnly.Database.ExecuteSqlRawAsync("DELETE FROM \"ReportSchedules\";");
                await cleanupScheduleOnly.Database.ExecuteSqlRawAsync(
                    "ALTER TABLE \"ReportSchedules\" ADD CONSTRAINT \"FK_ReportSchedules_SavedReports_ReportId\" FOREIGN KEY (\"ReportId\") REFERENCES \"SavedReports\" (\"Id\") ON DELETE CASCADE;");
            }

            // Down must also refuse when ScheduledReportSnapshots rows exist.
            int snapshotUserId;
            await using (var arrangeSnapshotOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                var roleId = await arrangeSnapshotOnly.Roles.AsNoTracking().Where(r => r.Type == RoleType.SectionHead).Select(r => r.Id).FirstAsync();
                var user = new User { FullName = "Snap Mig User", Username = "mig_snap_" + Guid.NewGuid().ToString("N")[..6], PasswordHash = "test", RoleId = roleId, IsActive = true };
                arrangeSnapshotOnly.Users.Add(user);
                await arrangeSnapshotOnly.SaveChangesAsync();
                snapshotUserId = user.Id;
                arrangeSnapshotOnly.ScheduledReportSnapshots.Add(new ScheduledReportSnapshot
                {
                    ReportName = "Snapshot row",
                    Dataset = "results",
                    OwnerUserId = snapshotUserId,
                    RecipientUserIds = [snapshotUserId],
                    RecipientSectionIds = [],
                    RunAtUtc = new DateTime(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc),
                    SpecJson = "{}",
                    RowsJson = [1, 2, 3],
                    RowCount = 0,
                    RowsSha256 = new string('a', 64)
                });
                await arrangeSnapshotOnly.SaveChangesAsync();
            }
            await using (var act = ScratchPostgresDatabase.NewContext(connection))
            {
                var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.GetService<IMigrator>().MigrateAsync(Prior));
                Assert.Contains("scheduled report snapshots exist", error.MessageText);
            }
            await using (var cleanupSnapshotOnly = ScratchPostgresDatabase.NewContext(connection))
            {
                await cleanupSnapshotOnly.Database.ExecuteSqlRawAsync("DELETE FROM \"ScheduledReportSnapshots\";");
                var user = await cleanupSnapshotOnly.Users.SingleAsync(u => u.Id == snapshotUserId);
                cleanupSnapshotOnly.Users.Remove(user);
                await cleanupSnapshotOnly.SaveChangesAsync();
            }

            await using (var act = ScratchPostgresDatabase.NewContext(connection))
                await act.Database.GetService<IMigrator>().MigrateAsync(Prior);
            await using (var assertDb = ScratchPostgresDatabase.NewContext(connection))
            {
                Assert.Equal(0, await TableCountAsync(connection, "SavedReports"));
                Assert.Equal(0, await TableCountAsync(connection, "ReportShares"));
                Assert.Equal(0, await TableCountAsync(connection, "ReportSchedules"));
                Assert.Equal(0, await TableCountAsync(connection, "ReportScheduleRecipients"));
                Assert.Equal(0, await TableCountAsync(connection, "ScheduledReportSnapshots"));
                Assert.False(await assertDb.RolePermissions.AsNoTracking().AnyAsync(rp => codes.Contains(rp.Permission!.Code)));
                Assert.True(await assertDb.Permissions.AsNoTracking().AnyAsync(p => p.Code == PermissionConstants.DataExport));
                Assert.Equal(2, await assertDb.Permissions.AsNoTracking().CountAsync(p => codes.Contains(p.Code)));
                var down = await assertDb.AuditLogs.AsNoTracking()
                    .Where(a => a.SystemProcessName == "Migration:AddReportBuilder (Down)").ToListAsync();
                Assert.Equal(5, down.Count);
                var headAudit = Assert.Single(down, row => row.EntityId == headId);
                Assert.Equal(codes, Delta(headAudit.NewValue, "Revoked").Order(StringComparer.Ordinal));
            }
        });

    private static async Task<int> TableCountAsync(string connectionString, string table)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = @name";
        cmd.Parameters.AddWithValue("name", table);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync());
    }

    private static string[] Delta(string? json, string key)
    {
        Assert.NotNull(json);
        using var document = JsonDocument.Parse(json);
        return document.RootElement.GetProperty(key).EnumerateArray().Select(item => item.GetString() ?? "").ToArray();
    }
}
