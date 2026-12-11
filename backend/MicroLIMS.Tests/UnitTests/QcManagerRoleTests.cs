using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Seed;
using MicroLIMS.Shared.Constants;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// QC Manager can sign not-applicable final approvals and manage analyst
// qualifications. Its other laboratory-record permissions are read-only.
public class QcManagerRoleTests
{
    private static MicroLimsDbContext Seeded()
    {
        var db = new MicroLimsDbContext(new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        foreach (var type in Enum.GetValues<RoleType>())
            db.Roles.Add(new Role { Type = type, Name = type.ToString(), IsSystemRole = true, IsActive = true });
        db.SaveChanges();
        DbSeeder.SeedPermissionsAndGrants(db);
        return db;
    }

    private static async Task<List<string>> CodesOf(MicroLimsDbContext db, RoleType type) =>
        await db.RolePermissions.Where(rp => rp.Role!.Type == type).Select(rp => rp.Permission!.Code).ToListAsync();

    private static bool IsViewOrRead(string c) =>
        c.EndsWith(".view", StringComparison.OrdinalIgnoreCase) || c.EndsWith(".read", StringComparison.OrdinalIgnoreCase);

    [Fact]
    public async Task QcManager_HoldsFinalApprove_CompetencyManage_AndReadOnlyLaboratoryAccess()
    {
        var db = Seeded();
        var codes = await CodesOf(db, RoleType.QcManager);

        Assert.Contains(PermissionConstants.NotApplicableTestsFinalApprove, codes);
        Assert.Contains(PermissionConstants.CompetencyManage, codes);
        Assert.Contains(PermissionConstants.OosView, codes);
        Assert.DoesNotContain(PermissionConstants.OosContribute, codes);
        Assert.DoesNotContain(PermissionConstants.OosRequestDeviation, codes);
        Assert.DoesNotContain(PermissionConstants.CompetencyOverride, codes);
        Assert.DoesNotContain(PermissionConstants.MasterDataManage, codes);
        // Sharing saved table views, exporting a table to CSV (audited), and configuring section notifications act on no laboratory record.
        Assert.Contains(PermissionConstants.TableViewsShare, codes);
        Assert.Contains(PermissionConstants.DataExport, codes);
        Assert.Contains(PermissionConstants.NotificationsConfigure, codes);
        var acting = codes.Where(c => c != PermissionConstants.NotApplicableTestsFinalApprove
            && c != PermissionConstants.CompetencyManage
            && new[] { ".manage", ".record", ".sign", ".approve" }.Any(s => c.EndsWith(s, StringComparison.OrdinalIgnoreCase)));
        Assert.Empty(acting);

        Assert.Contains(PermissionConstants.ReportsBuild, codes);
        Assert.Contains(PermissionConstants.ReportsShare, codes);
        // The remaining grants are shared with the Reviewer role under view/read codes.
        var reviewerViews = (await CodesOf(db, RoleType.Reviewer)).Where(IsViewOrRead).OrderBy(c => c).ToList();
        Assert.Equal(reviewerViews, codes.Where(c => c != PermissionConstants.NotApplicableTestsFinalApprove
            && c != PermissionConstants.TableViewsShare && c != PermissionConstants.DataExport
            && c != PermissionConstants.NotificationsConfigure && c != PermissionConstants.CompetencyManage
            // Quality events plan (D2 Task 1): QC Manager raises quality records and concludes them for the laboratory.
            && c != PermissionConstants.QualityRaise && c != PermissionConstants.QualityLabConclude
            && c != PermissionConstants.ReportsBuild && c != PermissionConstants.ReportsShare).OrderBy(c => c));
        Assert.Contains(PermissionConstants.QualityRaise, codes);
        Assert.Contains(PermissionConstants.QualityLabConclude, codes);
        Assert.DoesNotContain(PermissionConstants.QualityInvestigate, codes);
        Assert.DoesNotContain(PermissionConstants.QualityApprove, codes);
    }

    [Fact]
    public async Task SectionHead_HoldsNotApplicableManageAndOutsource()
    {
        var db = Seeded();
        var head = await CodesOf(db, RoleType.SectionHead);
        Assert.Contains(PermissionConstants.NotApplicableTestsManage, head);
        Assert.Contains(PermissionConstants.TestsOutsource, head);
        // Final approval is the QC Manager's alone.
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsFinalApprove, head);
        // Administrators never execute or approve GxP work.
        var admin = await CodesOf(db, RoleType.SystemAdministrator);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsManage, admin);
        Assert.DoesNotContain(PermissionConstants.TestsOutsource, admin);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsFinalApprove, admin);
    }

    [Fact]
    public async Task Reviewer_DoesNotHoldTheNewPermissions()
    {
        var db = Seeded();
        var codes = await CodesOf(db, RoleType.Reviewer);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsManage, codes);
        Assert.DoesNotContain(PermissionConstants.NotApplicableTestsFinalApprove, codes);
        Assert.DoesNotContain(PermissionConstants.TestsOutsource, codes);
    }

    [Fact]
    public async Task SamplesPrepare_IsHeldByEveryRoleButQcManager()
    {
        var db = Seeded();
        foreach (var role in new[] { RoleType.SectionHead, RoleType.Reviewer, RoleType.Analyst })
            Assert.Contains(PermissionConstants.SamplesPrepare, await CodesOf(db, role));
        Assert.DoesNotContain(PermissionConstants.SamplesPrepare, await CodesOf(db, RoleType.QcManager));
        Assert.DoesNotContain(PermissionConstants.SamplesPrepare, await CodesOf(db, RoleType.SystemAdministrator));
    }
}
