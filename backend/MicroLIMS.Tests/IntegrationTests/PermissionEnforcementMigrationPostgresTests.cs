using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.Migrations;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// EnforcePermissionBasedAuthorization on a database as it was before the
// switch: the ten new codes absent, and a custom role holding no grants -
// which until now still passed every role check for its base type.
[Collection("PostgresDatabaseCollection")]
public class PermissionEnforcementMigrationPostgresTests
{
    private static readonly string[] NewCodes =
    {
        PermissionConstants.DashboardsLabOverview, PermissionConstants.DashboardsReview, PermissionConstants.KpiView,
        PermissionConstants.MediaPrepare, PermissionConstants.MediaRelease, PermissionConstants.OosManage,
        PermissionConstants.TestWorkflowSupervise, PermissionConstants.SamplesReceiveOwnLab,
        PermissionConstants.SamplesCorrect, PermissionConstants.SamplesAssignAnalyst
    };

    // Enforced codes that later migrations add and enforce themselves;
    // this migration never sees them.
    private static readonly string[] AddedByLaterMigrations =
    {
        PermissionConstants.StabilityView, PermissionConstants.StabilityManage,
        PermissionConstants.StabilityPull, PermissionConstants.StabilityApprove,
        PermissionConstants.RetentionView, PermissionConstants.RetentionMove,
        PermissionConstants.RetentionManage, PermissionConstants.RetentionApproveDisposal,
        PermissionConstants.IdentificationConfigure, PermissionConstants.IdentificationConfirm,
        PermissionConstants.CompetencyManage, PermissionConstants.CompetencyView, PermissionConstants.CompetencyOverride, // View: IsEnforced is set by the seeder
        PermissionConstants.OosView, PermissionConstants.OosContribute, PermissionConstants.OosRequestDeviation,
        PermissionConstants.MaterialCategoriesManage,
        PermissionConstants.MaterialsRelease,
        PermissionConstants.SolutionsPrepare,
        PermissionConstants.SolutionsRelease,
        PermissionConstants.HplcOperate,
        PermissionConstants.WorkingStandardsQualify,
        PermissionConstants.KpiConfigureProfiles,
        PermissionConstants.KpiViewTeam,
        PermissionConstants.MonitoringPlanView,
        PermissionConstants.MonitoringPlanManage,
        PermissionConstants.MonitoringPlanApprove,
        PermissionConstants.EquipmentPlanManage,
        PermissionConstants.EquipmentPlanApprove,
        PermissionConstants.EquipmentWorkRecord,
        PermissionConstants.CalendarEventManage,
        PermissionConstants.NotApplicableTestsManage,
        PermissionConstants.NotApplicableTestsFinalApprove,
        PermissionConstants.TestsOutsource,
        PermissionConstants.SamplesPrepare,
        PermissionConstants.TestsSelfAssign,
        PermissionConstants.SectionsViewAll,
        PermissionConstants.SectionsConfigureAll,
        PermissionConstants.DocumentsTrainingViewMatrix,
        PermissionConstants.SystemViewSecurityAudit,
        PermissionConstants.SystemManageJobs,
        PermissionConstants.SystemConfigureSettings,
        PermissionConstants.DocumentsDraftEdit,
        PermissionConstants.DocumentsRevisionCreate,
        PermissionConstants.DocumentsReview,
        PermissionConstants.DocumentsApprove,
        PermissionConstants.DocumentsPeriodicReview,
        PermissionConstants.DocumentsReassign,
        PermissionConstants.AccessReview,
        PermissionConstants.AuditReview,
        PermissionConstants.AccessReviewSign,
        PermissionConstants.LabelsReprint,
        PermissionConstants.LabelsConfigure,
        PermissionConstants.TableViewsShare,
        PermissionConstants.DataExport,
        PermissionConstants.NotificationsConfigure,
        PermissionConstants.QualityView,
        PermissionConstants.QualityRaise,
        PermissionConstants.QualityInvestigate,
        PermissionConstants.QualityLabConclude,
        PermissionConstants.QualityApprove,
        PermissionConstants.InstrumentsConfigure,
        PermissionConstants.InstrumentsRead,
        PermissionConstants.InstrumentsManageChecks,
        PermissionConstants.ErpConfigure,
        PermissionConstants.ErpMonitor,
        PermissionConstants.ErpApproveCorrection,
        PermissionConstants.ApiManage,
        PermissionConstants.ApiViewAccessLog,
        PermissionConstants.CustomersManage,
        PermissionConstants.EmAnalyticsView,
        PermissionConstants.EmAnalyticsConfigure,
        PermissionConstants.ReportsBuild,
        PermissionConstants.ReportsShare,
        PermissionConstants.ReviewConfigure
    };

    [PostgresFact]
    public async Task Identification_migration_creates_and_grants_both_permissions_idempotently()
    {
        string[] codes = [PermissionConstants.IdentificationConfigure, PermissionConstants.IdentificationConfirm];
        await using var db = _fixture.CreateDbContext();
        await using var tx = await db.Database.BeginTransactionAsync();
        var migration = new AddIdentificationAcceptance();
        var revoke = migration.DownOperations.OfType<SqlOperation>().Take(2);
        foreach (var op in revoke)
            await db.Database.ExecuteSqlRawAsync(op.Sql);
        Assert.Empty(await db.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code)).ToListAsync());

        var grant = migration.UpOperations.OfType<SqlOperation>().Where(op => op.Sql.Contains(codes[0])).ToArray();
        Assert.Equal(2, grant.Length);
        foreach (var op in grant)
            await db.Database.ExecuteSqlRawAsync(op.Sql);
        var grantsBefore = await db.RolePermissions.CountAsync();
        var auditsBefore = await db.AuditLogs.CountAsync();
        foreach (var op in grant)
            await db.Database.ExecuteSqlRawAsync(op.Sql);
        Assert.Equal(grantsBefore, await db.RolePermissions.CountAsync());
        Assert.Equal(auditsBefore, await db.AuditLogs.CountAsync());

        Assert.Equal(2, await db.Permissions.AsNoTracking().CountAsync(p => codes.Contains(p.Code) && p.IsEnforced));
        var roles = db.Roles.AsNoTracking().Where(r => r.Type == RoleType.SectionHead && r.IsSystemRole);
        Assert.True(await roles.AnyAsync());
        foreach (var roleId in await roles.Select(r => r.Id).ToListAsync())
            Assert.Equal(2, await db.RolePermissions.AsNoTracking()
                .CountAsync(rp => rp.RoleId == roleId && codes.Contains(rp.Permission!.Code)));
        await tx.RollbackAsync();
    }

    // Migrations alone (no seeding) must leave both ERP permissions enforced. The grants on an
    // established database come from AddIntegrationMessaging; on a fresh one from DbSeeder.
    [PostgresFact]
    public async Task Fresh_migrations_enforce_erp_monitor_and_approve_correction()
    {
        await ScratchPostgresDatabase.RunAsync(async connectionString =>
        {
            await using (var migrateDb = ScratchPostgresDatabase.NewContext(connectionString))
                await migrateDb.Database.MigrateAsync();

            await using var assertDb = ScratchPostgresDatabase.NewContext(connectionString);
            string[] codes = [PermissionConstants.ErpMonitor, PermissionConstants.ErpApproveCorrection];
            var enforced = await assertDb.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code) && p.IsEnforced)
                .Select(p => p.Code).ToListAsync();
            Assert.Equal(codes.Order(), enforced.Order());
        });
    }

    // A fresh database seeded after all migrations gets the ERP grants from the default matrix:
    // QA approves corrections, Section Head / QA / System Administrator monitor, nobody else approves.
    [PostgresFact]
    public async Task First_seed_after_migrations_grants_erp_permissions_by_role()
    {
        await ScratchPostgresDatabase.RunAsync(async connectionString =>
        {
            await using (var arrangeDb = ScratchPostgresDatabase.NewContext(connectionString))
                await arrangeDb.Database.MigrateAsync();

            await using (var actDb = ScratchPostgresDatabase.NewContext(connectionString))
                MicroLIMS.Persistence.Seed.DbSeeder.Seed(actDb);

            await using var assertDb = ScratchPostgresDatabase.NewContext(connectionString);
            string[] codes = [PermissionConstants.ErpMonitor, PermissionConstants.ErpApproveCorrection];
            var grants = await assertDb.RolePermissions.AsNoTracking()
                .Where(rp => rp.Role!.IsSystemRole && codes.Contains(rp.Permission!.Code))
                .Select(rp => new { rp.Role!.Type, rp.Permission!.Code }).ToListAsync();
            Assert.Equal(new[] { RoleType.SystemAdministrator, RoleType.SectionHead, RoleType.Qa }.Order(),
                grants.Where(g => g.Code == PermissionConstants.ErpMonitor).Select(g => g.Type).Order());
            Assert.Equal(RoleType.Qa, Assert.Single(grants, g => g.Code == PermissionConstants.ErpApproveCorrection).Type);
        });
    }

    [PostgresFact]
    public async Task Public_API_and_customer_migrations_grant_only_the_reviewed_built_in_roles()
    {
        await ScratchPostgresDatabase.RunAsync(async connectionString =>
        {
            await using (var arrangeDb = ScratchPostgresDatabase.NewContext(connectionString))
            {
                var predecessor = arrangeDb.Database.GetMigrations().TakeWhile(m => !m.EndsWith("_AddPublicApi", StringComparison.Ordinal)).Last();
                var migrator = Microsoft.EntityFrameworkCore.Infrastructure.AccessorExtensions
                    .GetService<Microsoft.EntityFrameworkCore.Migrations.IMigrator>(arrangeDb);
                await migrator.MigrateAsync(predecessor);

                var administrator = new Role
                {
                    Type = RoleType.SystemAdministrator, Name = "Public API migration administrator",
                    IsSystemRole = true, IsActive = true
                };
                arrangeDb.Roles.Add(administrator);
                arrangeDb.Permissions.Add(new Permission
                {
                    Code = PermissionConstants.CustomersManage, Description = "Older customer permission", IsEnforced = false
                });
                foreach (var roleType in new[] { RoleType.SectionHead, RoleType.Qa, RoleType.Analyst })
                    arrangeDb.Roles.Add(new Role { Type = roleType, Name = $"Public API migration {roleType}", IsSystemRole = true, IsActive = true });
                var usersManage = await arrangeDb.Permissions.SingleOrDefaultAsync(p => p.Code == PermissionConstants.UsersManage)
                    ?? new Permission { Code = PermissionConstants.UsersManage, Description = "Manage users", IsEnforced = true };
                arrangeDb.RolePermissions.Add(new RolePermission { Role = administrator, Permission = usersManage });
                arrangeDb.Roles.Add(new Role { Type = RoleType.SystemAdministrator, Name = "Custom administrator", IsActive = true });
                await arrangeDb.SaveChangesAsync();
            }

            await using (var actDb = ScratchPostgresDatabase.NewContext(connectionString))
                await actDb.Database.MigrateAsync();

            await using var db = ScratchPostgresDatabase.NewContext(connectionString);
            string[] codes = [PermissionConstants.ApiManage, PermissionConstants.ApiViewAccessLog, PermissionConstants.CustomersManage];
            var permissions = await db.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code))
                .Select(p => new { p.Code, p.IsEnforced }).ToDictionaryAsync(p => p.Code, p => p.IsEnforced);
            Assert.True(permissions[PermissionConstants.ApiManage]);
            Assert.True(permissions[PermissionConstants.ApiViewAccessLog]);
            Assert.True(permissions[PermissionConstants.CustomersManage]);

            var grants = await db.RolePermissions.AsNoTracking().Where(rp => codes.Contains(rp.Permission!.Code))
                .Select(rp => new { rp.Role!.Type, rp.Role.IsSystemRole, rp.Permission!.Code }).ToListAsync();
            Assert.All(grants, g => Assert.True(g.IsSystemRole));
            Assert.Equal(5, grants.Count);
            Assert.Equal(RoleType.SystemAdministrator, Assert.Single(grants, g => g.Code == PermissionConstants.ApiManage).Type);
            Assert.Equal(new[] { RoleType.SystemAdministrator, RoleType.Qa },
                grants.Where(g => g.Code == PermissionConstants.ApiViewAccessLog).Select(g => g.Type).Order());
            Assert.Equal(new[] { RoleType.SystemAdministrator, RoleType.SectionHead },
                grants.Where(g => g.Code == PermissionConstants.CustomersManage).Select(g => g.Type).Order());
        });
    }

    private readonly PostgresTestFixture _fixture;

    public PermissionEnforcementMigrationPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static async Task RunUpAsync(MicroLIMS.Persistence.DbContext.MicroLimsDbContext db)
    {
        foreach (var op in new EnforcePermissionBasedAuthorization().UpOperations.Cast<SqlOperation>())
            await db.Database.ExecuteSqlRawAsync(op.Sql);
    }

    [PostgresFact]
    public async Task Up_KeepsEveryRolesAccess_AndIsIdempotent()
    {
        await using var db = _fixture.CreateDbContext();
        await using var tx = await db.Database.BeginTransactionAsync();

        // The state before the switch.
        await db.Database.ExecuteSqlRawAsync(
            @"DELETE FROM ""RolePermissions"" WHERE ""PermissionId"" IN (SELECT ""Id"" FROM ""Permissions"" WHERE ""Code"" = ANY({0}));
              DELETE FROM ""Permissions"" WHERE ""Code"" = ANY({0});
              UPDATE ""Permissions"" SET ""IsEnforced"" = FALSE;", new object[] { NewCodes });
        var customAnalyst = new Role { Name = "QC Trainee", Type = RoleType.Analyst, IsSystemRole = false, IsActive = true };
        db.Roles.Add(customAnalyst);
        await db.SaveChangesAsync();

        await RunUpAsync(db);

        var granted = await db.RolePermissions.Where(rp => rp.RoleId == customAnalyst.Id)
            .Select(rp => rp.Permission!.Code).OrderBy(c => c).ToListAsync();
        // What an Analyst passed by role type and now needs as a grant...
        Assert.Equal(new[]
        {
            PermissionConstants.CryovialsManage, PermissionConstants.MaterialsManage,
            PermissionConstants.MediaPrepare, PermissionConstants.SamplesReceiveOwnLab
        }.OrderBy(c => c), granted);
        // ...but nothing that was already a real permission check, which the
        // administrator had been managing for this role all along.
        Assert.DoesNotContain(PermissionConstants.TestWorkflowExecute, granted);

        var sectionHead = await db.Roles.SingleAsync(r => r.IsSystemRole && r.Type == RoleType.SectionHead);
        var sectionHeadCodes = await db.RolePermissions.Where(rp => rp.RoleId == sectionHead.Id).Select(rp => rp.Permission!.Code).ToListAsync();
        Assert.Contains(PermissionConstants.OosManage, sectionHeadCodes);
        Assert.Contains(PermissionConstants.TestWorkflowSupervise, sectionHeadCodes);

        var enforced = await db.Permissions.Where(p => p.IsEnforced).Select(p => p.Code).ToListAsync();
        Assert.Equal(PermissionConstants.Enforced.Except(AddedByLaterMigrations).OrderBy(c => c), enforced.OrderBy(c => c));

        var grantsBefore = await db.RolePermissions.CountAsync();
        var permissionsBefore = await db.Permissions.CountAsync();
        await RunUpAsync(db);
        Assert.Equal(grantsBefore, await db.RolePermissions.CountAsync());
        Assert.Equal(permissionsBefore, await db.Permissions.CountAsync());

        await tx.RollbackAsync();
    }
}
