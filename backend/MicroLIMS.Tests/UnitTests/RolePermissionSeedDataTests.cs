using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Constants;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// Verifies DbSeeder.SeedPermissionsAndGrants reproduces
// rbac-permission-catalog.md exactly. Calls the seeding method directly
// rather than the full DbSeeder.Seed pipeline, which pulls in a large
// amount of unrelated master-data seeding (media, equipment, test
// definitions) that isn't relevant here and isn't guaranteed to behave
// the same way against the EF InMemory provider.
public class RolePermissionSeedDataTests
{
    private static MicroLimsDbContext CreateSeededDbContext() => CreateSeededDbContext(out _);

    private static MicroLimsDbContext CreateSeededDbContext(out DbContextOptions<MicroLimsDbContext> options)
    {
        options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;
        using var db = new MicroLimsDbContext(options);

        db.Roles.AddRange(
            new Role { Type = RoleType.SystemAdministrator, Name = "System Administrator", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.SectionHead, Name = "Section Head", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.Reviewer, Name = "Reviewer", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.Analyst, Name = "Analyst", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.QcManager, Name = "QC Manager", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.Qa, Name = "QA", IsSystemRole = true, IsActive = true },
            new Role { Type = RoleType.RdManager, Name = "R&D Manager", IsSystemRole = true, IsActive = true }
        );
        db.SaveChanges();

        using var seed = new MicroLimsDbContext(options);
        DbSeeder.SeedPermissionsAndGrants(seed);
        return new MicroLimsDbContext(options);
    }

    [Fact]
    public async Task EveryCatalogPermissionIsSeeded()
    {
        var db = CreateSeededDbContext();
        var codes = await db.Permissions.Select(p => p.Code).ToListAsync();

        // Counted from the catalog rather than a literal, so adding a permission
        // does not require editing this assertion - the per-role sets below stay
        // literal on purpose, as a guard against grants changing by accident.
        Assert.Equal(PermissionConstants.All.Count, codes.Count);
        Assert.Equal(PermissionConstants.All.OrderBy(c => c), codes.OrderBy(c => c));
    }

    [Fact]
    public async Task EveryPermissionHasANonEmptyDescription()
    {
        var db = CreateSeededDbContext();
        var permissions = await db.Permissions.ToListAsync();
        Assert.All(permissions, p => Assert.False(string.IsNullOrWhiteSpace(p.Description)));
    }

    [Fact]
    public async Task ExistingStalePermissionRows_AreResyncedFromCatalog()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;
        var db = new MicroLimsDbContext(options);
        db.Roles.Add(new Role { Type = RoleType.SystemAdministrator, Name = "System Administrator", IsSystemRole = true, IsActive = true });
        db.SaveChanges();

        // A row seeded by an older release: wrong description and not yet
        // flagged enforced, although the code is in the Enforced set.
        db.Permissions.Add(new Permission
        {
            Code = PermissionConstants.SamplesReceive,
            Description = "stale description from an older release",
            IsEnforced = false
        });
        db.SaveChanges();

        DbSeeder.SeedPermissionsAndGrants(db);

        var row = await db.Permissions.SingleAsync(p => p.Code == PermissionConstants.SamplesReceive);
        var expected = PermissionConstants.Enforced.Contains(PermissionConstants.SamplesReceive);
        Assert.True(expected);
        Assert.True(row.IsEnforced);
        Assert.NotEqual("stale description from an older release", row.Description);
        Assert.False(string.IsNullOrWhiteSpace(row.Description));
        Assert.Equal(PermissionConstants.All.Count, await db.Permissions.CountAsync());
    }

    private static async Task<List<string>> CodesForRole(MicroLimsDbContext db, RoleType type)
    {
        var permissionService = new PermissionService(db);
        var roleId = await db.Roles.AsNoTracking().Where(r => r.Type == type).Select(r => r.Id).FirstAsync();
        return await permissionService.GetPermissionCodesForRoleAsync(roleId);
    }

    [Fact]
    public async Task SystemAdministrator_HoldsExactlyTheSystemAdministratorGrants()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.SystemAdministrator);
        Assert.Equal(PermissionConstants.SystemAdministratorGrants.Count + 1, codes.Count);
        Assert.Equal(PermissionConstants.SystemAdministratorGrants.Append(PermissionConstants.ReportsBuild).OrderBy(c => c), codes.OrderBy(c => c));

        Assert.Contains(PermissionConstants.CustomersManage, codes);

        // Segregation of duties: the administrator controls the system but does
        // not execute, correct or supervise GxP work.
        Assert.DoesNotContain(PermissionConstants.SamplesReceive, codes);
        Assert.DoesNotContain(PermissionConstants.SamplesCorrect, codes);
        Assert.DoesNotContain(PermissionConstants.TestWorkflowSupervise, codes);
        Assert.DoesNotContain(PermissionConstants.TestWorkflowExecute, codes);
        Assert.DoesNotContain(PermissionConstants.SamplesPrepare, codes);
        Assert.DoesNotContain(PermissionConstants.TestsOutsource, codes);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsManage, codes);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsFinalApprove, codes);

        // Document Control capabilities the specification denies the
        // administrator are deliberately absent from the catalog entirely, so
        // granting All cannot confer them: voiding a Document Master (FS-1a-111,
        // "not even SystemAdministrator") and overriding a revision number
        // (FRS-1B §3.2:184) remain fixed Document Controller rules.
        Assert.DoesNotContain("Documents.Void", codes);
        Assert.DoesNotContain("Documents.RevisionOverrideNumber", codes);
    }

    [Fact]
    public async Task SectionHead_HoldsExactlyTheCatalogSet()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.SectionHead);

        var expected = new[]
        {
            PermissionConstants.AuditView, PermissionConstants.SamplesReview, PermissionConstants.SamplesApprove,
            PermissionConstants.SamplesReceive, PermissionConstants.SamplesTrackAll,
            PermissionConstants.SignaturesManage, PermissionConstants.TestWorkflowExecute, PermissionConstants.TestWorkflowBiochemicalDecision,
            PermissionConstants.CryovialsManage, PermissionConstants.CryovialsApprove,
            PermissionConstants.MaterialsManage, PermissionConstants.MaterialsDocumentControl,
            PermissionConstants.EquipmentManage, PermissionConstants.EquipmentDocumentControl,
            PermissionConstants.ItemsManage, PermissionConstants.ItemsDocumentUpload,
            PermissionConstants.MasterDataManage,
            PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
            PermissionConstants.DiscussionsEditAny, PermissionConstants.MessagesUse,
            // Document Control, per the FRS-1A permission matrix.
            PermissionConstants.DocumentsRegister, PermissionConstants.DocumentsDraftEdit,
            PermissionConstants.DocumentsRevisionCreate, PermissionConstants.DocumentsPeriodicReview,
            PermissionConstants.DocumentsApprove, PermissionConstants.DocumentsReview, PermissionConstants.DocumentsReassign,
            PermissionConstants.DocumentsTrainingAssign, PermissionConstants.DocumentsTrainingViewMatrix,
            PermissionConstants.DashboardsLabOverview, PermissionConstants.DashboardsReview, PermissionConstants.KpiView, PermissionConstants.KpiViewTeam, PermissionConstants.KpiConfigureProfiles, PermissionConstants.MediaPrepare, PermissionConstants.MediaRelease, PermissionConstants.MaterialCategoriesManage, PermissionConstants.MaterialsRelease, PermissionConstants.OosManage, PermissionConstants.TestWorkflowSupervise, PermissionConstants.SamplesReceiveOwnLab, PermissionConstants.SamplesCorrect, PermissionConstants.SamplesAssignAnalyst,
            // HPLC chain S4 - Solution Preparation area.
            PermissionConstants.SolutionsPrepare, PermissionConstants.SolutionsRelease,
            // HPLC chain S6 - HPLC Workspace.
            PermissionConstants.HplcOperate,
            // Working standard qualification.
            PermissionConstants.WorkingStandardsQualify,
            // Annual Monitoring Plan.
            PermissionConstants.MonitoringPlanView, PermissionConstants.MonitoringPlanManage, PermissionConstants.MonitoringPlanApprove,
            PermissionConstants.EquipmentPlanManage, PermissionConstants.EquipmentPlanApprove, PermissionConstants.EquipmentWorkRecord, PermissionConstants.CalendarEventManage,
            PermissionConstants.NotApplicableTestsManage, PermissionConstants.TestsOutsource,
            PermissionConstants.SamplesPrepare,
            PermissionConstants.LabelsReprint, PermissionConstants.LabelsConfigure,
            PermissionConstants.TableViewsShare, PermissionConstants.DataExport,
            PermissionConstants.NotificationsConfigure,
            PermissionConstants.CompetencyView, PermissionConstants.CompetencyManage, PermissionConstants.CompetencyOverride,
            PermissionConstants.OosView, PermissionConstants.OosContribute,
            PermissionConstants.QualityView, PermissionConstants.QualityRaise, PermissionConstants.QualityInvestigate, PermissionConstants.QualityLabConclude,
            PermissionConstants.InstrumentsRead, PermissionConstants.InstrumentsManageChecks,
            PermissionConstants.ErpMonitor, PermissionConstants.CustomersManage,
            PermissionConstants.IdentificationConfigure, PermissionConstants.IdentificationConfirm
        };

        Assert.Equal(89, codes.Count);
        Assert.Equal(expected.Concat(new[]
        {
            PermissionConstants.StabilityView, PermissionConstants.StabilityManage, PermissionConstants.StabilityPull,
            PermissionConstants.RetentionView, PermissionConstants.RetentionMove, PermissionConstants.RetentionManage,
            PermissionConstants.EmAnalyticsView, PermissionConstants.EmAnalyticsConfigure, PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare,
            PermissionConstants.ReviewConfigure
        }).OrderBy(c => c), codes.OrderBy(c => c));
        // Not granted to SectionHead per the catalog:
        Assert.DoesNotContain(PermissionConstants.UsersManage, codes);
        Assert.DoesNotContain(PermissionConstants.RolesManage, codes);
        Assert.DoesNotContain(PermissionConstants.ReportingAdmin, codes);
    }

    [Fact]
    public async Task Reviewer_HoldsExactlyTheCatalogSet()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.Reviewer);

        var expected = new[]
        {
            PermissionConstants.SamplesReview, PermissionConstants.TestWorkflowExecute,
            PermissionConstants.TestWorkflowBiochemicalDecision, PermissionConstants.CryovialsManage,
            PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
            PermissionConstants.MessagesUse,
            // Technical reviewer / QA auditor. Review, periodic review and
            // approval are each still gated on the per-document assignment.
            PermissionConstants.DocumentsReview, PermissionConstants.DocumentsPeriodicReview,
            PermissionConstants.DocumentsApprove, PermissionConstants.DocumentsTrainingViewMatrix,
            PermissionConstants.DashboardsReview, PermissionConstants.MediaPrepare, PermissionConstants.SamplesReceiveOwnLab, PermissionConstants.SamplesCorrect,
            PermissionConstants.MonitoringPlanView,
            // Equipment plan: record calibrations and logbook entries, add calendar events.
            PermissionConstants.EquipmentWorkRecord, PermissionConstants.CalendarEventManage,
            PermissionConstants.SamplesPrepare,
            // Releases a prepared solution (never one they prepared).
            PermissionConstants.SolutionsRelease,
            // Exports a table to CSV (audited).
            PermissionConstants.DataExport, PermissionConstants.CompetencyView, PermissionConstants.OosView,
            PermissionConstants.QualityView, PermissionConstants.QualityRaise,
            PermissionConstants.InstrumentsRead
        };

        Assert.Equal(30, codes.Count);
        Assert.Equal(expected.Concat(new[] { PermissionConstants.StabilityView, PermissionConstants.RetentionView, PermissionConstants.EmAnalyticsView, PermissionConstants.ReportsBuild }).OrderBy(c => c), codes.OrderBy(c => c));
        Assert.DoesNotContain(PermissionConstants.SamplesApprove, codes);
        // A reviewer does not register documents or edit drafts.
        Assert.DoesNotContain(PermissionConstants.DocumentsRegister, codes);
        Assert.DoesNotContain(PermissionConstants.DocumentsDraftEdit, codes);
    }

    [Fact]
    public async Task Analyst_HoldsExactlyTheCatalogSet()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.Analyst);

        var expected = new[]
        {
            PermissionConstants.TestWorkflowExecute, PermissionConstants.CryovialsManage,
            PermissionConstants.MaterialsManage, PermissionConstants.EquipmentManage,
            PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
            PermissionConstants.MessagesUse,
            // Document Author capabilities (FRS-1A matrix grants registration to
            // Document Author). RoleType has no Document Author, so these sit on
            // Analyst and a lab can revoke them on the Roles screen.
            PermissionConstants.DocumentsRegister, PermissionConstants.DocumentsDraftEdit,
            PermissionConstants.DocumentsRevisionCreate,
            PermissionConstants.MediaPrepare, PermissionConstants.SamplesReceiveOwnLab,
            // HPLC chain S4 - Solution Preparation area.
            PermissionConstants.SolutionsPrepare,
            // HPLC chain S6 - HPLC Workspace.
            PermissionConstants.HplcOperate,
            // Working standard qualification.
            PermissionConstants.WorkingStandardsQualify,
            PermissionConstants.MonitoringPlanView,
            // Equipment plan: record calibrations and logbook entries.
            PermissionConstants.EquipmentWorkRecord,
            PermissionConstants.SamplesPrepare,
            // Takes an unassigned test in their own sections (My Work).
            PermissionConstants.TestsSelfAssign, PermissionConstants.CompetencyView,
            PermissionConstants.OosView, PermissionConstants.OosContribute,
            PermissionConstants.QualityView, PermissionConstants.QualityRaise,
            PermissionConstants.InstrumentsRead
        };

        Assert.Equal(31, codes.Count);
        Assert.Equal(expected.Concat(new[]
        {
            PermissionConstants.StabilityView, PermissionConstants.StabilityPull,
            PermissionConstants.RetentionView, PermissionConstants.RetentionMove, PermissionConstants.EmAnalyticsView, PermissionConstants.ReportsBuild
        }).OrderBy(c => c), codes.OrderBy(c => c));
        Assert.DoesNotContain(PermissionConstants.SamplesReview, codes);
        Assert.DoesNotContain(PermissionConstants.CryovialsApprove, codes);
        // An author neither reviews nor approves - the SoD invariant (BR-013).
        Assert.DoesNotContain(PermissionConstants.DocumentsReview, codes);
        Assert.DoesNotContain(PermissionConstants.DocumentsApprove, codes);
    }

    [Fact]
    public async Task QcManager_HoldsExactlyTheCatalogSet()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.QcManager);

        var expected = new[]
        {
            PermissionConstants.DiscussionsView, PermissionConstants.MonitoringPlanView,
            PermissionConstants.NotApplicableTestsFinalApprove,
            // Shares saved table views with the section and exports tables to CSV (audited).
            PermissionConstants.TableViewsShare, PermissionConstants.DataExport,
            // Configures section mandatory notification types, working hours and escalation rules.
            PermissionConstants.NotificationsConfigure,
            PermissionConstants.CompetencyView, PermissionConstants.CompetencyManage, PermissionConstants.OosView,
            PermissionConstants.QualityView, PermissionConstants.QualityRaise, PermissionConstants.QualityLabConclude,
            PermissionConstants.InstrumentsRead
        };

        Assert.Equal(18, codes.Count);
        Assert.Equal(expected.Concat(new[] { PermissionConstants.StabilityView, PermissionConstants.RetentionView, PermissionConstants.EmAnalyticsView, PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare }).OrderBy(c => c), codes.OrderBy(c => c));
    }

    [Fact]
    public async Task Qa_HoldsExactlyTheCatalogSet()
    {
        var db = CreateSeededDbContext();
        var codes = await CodesForRole(db, RoleType.Qa);

        Assert.Equal(34, codes.Count);
        Assert.Equal(PermissionConstants.QaGrants.Append(PermissionConstants.EmAnalyticsView).Append(PermissionConstants.ReportsBuild).Append(PermissionConstants.ReportsShare).OrderBy(c => c), codes.OrderBy(c => c));
    }

    [Fact]
    public async Task TotalGrantCount_MatchesTheCatalog()
    {
        // Includes 33 System Administrator grants and 9 R&D Manager grants.
        var db = CreateSeededDbContext();
        var total = await db.RolePermissions.AsNoTracking().CountAsync();
        var rd = await CodesForRole(db, RoleType.RdManager);
        Assert.Equal(PermissionConstants.RdManagerGrants.Append(PermissionConstants.ReportsBuild).Order(), rd.Order());
        Assert.Equal(244, total);
    }

    [Fact]
    public async Task SeedingIsIdempotent_RunningTwiceDoesNotDuplicateRows()
    {
        using (var repeat = CreateSeededDbContext(out var optionsForRepeat))
        {
            DbSeeder.SeedPermissionsAndGrants(repeat);
            using var check = new MicroLimsDbContext(optionsForRepeat);
            Assert.Equal(PermissionConstants.All.Count, await check.Permissions.AsNoTracking().CountAsync());
            Assert.Equal(244, await check.RolePermissions.AsNoTracking().CountAsync());
        }
    }

    // Review by exception: the per-section review settings are laboratory configuration for the Section Head.
    // The System Administrator never holds it (CLAUDE.md Principle 3), and no other built-in role does either.
    [Trait("URS", "URS-REV-018")]
    [Trait("Requirement", "FS-REV-016")]
    [Fact]
    public async Task ReviewConfigure_IsSectionHeadOnly_NeverTheSystemAdministrator()
    {
        var db = CreateSeededDbContext();
        var code = PermissionConstants.ReviewConfigure;

        Assert.Contains(code, await CodesForRole(db, RoleType.SectionHead));
        foreach (var role in Enum.GetValues<RoleType>().Where(r => r != RoleType.SectionHead))
            Assert.DoesNotContain(code, await CodesForRole(db, role));
        Assert.DoesNotContain(code, PermissionConstants.SystemAdministratorGrants);
        Assert.Contains(code, PermissionConstants.Enforced);
        Assert.Contains(code, PermissionConstants.All);
    }

    [Fact]
    public async Task SamplesReceive_IsSectionHeadOnly()
    {
        var db = CreateSeededDbContext();
        var code = PermissionConstants.SamplesReceive;

        Assert.Contains(code, await CodesForRole(db, RoleType.SectionHead));
        Assert.DoesNotContain(code, await CodesForRole(db, RoleType.SystemAdministrator));
        Assert.DoesNotContain(code, await CodesForRole(db, RoleType.Reviewer));
        Assert.DoesNotContain(code, await CodesForRole(db, RoleType.Analyst));
    }

    [Fact]
    public async Task SamplesTrackAll_IsSystemAdministratorAndSectionHeadOnly()
    {
        var db = CreateSeededDbContext();
        var code = PermissionConstants.SamplesTrackAll;

        Assert.Contains(code, await CodesForRole(db, RoleType.SystemAdministrator));
        Assert.Contains(code, await CodesForRole(db, RoleType.SectionHead));
        Assert.DoesNotContain(code, await CodesForRole(db, RoleType.Reviewer));
        Assert.DoesNotContain(code, await CodesForRole(db, RoleType.Analyst));
    }
}
