using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportScheduleServiceTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private static MicroLimsDbContext NewDb(string dbName) =>
        new(new DbContextOptionsBuilder<MicroLimsDbContext>().UseInMemoryDatabase(dbName).Options);

    private static ReportScheduleService CreateService(MicroLimsDbContext db, DateTimeOffset? now = null)
    {
        var clock = new LabClock(new FixedTimeProvider(now ?? T0), TimeZoneInfo.Utc);
        return new ReportScheduleService(db, new UserSectionScopeService(db), new PermissionService(db), clock);
    }

    private static (int OwnerId, int ActiveUserId, int InactiveUserId, int SectionA, int SectionB, int InactiveSectionId, int ReportId) Seed(
        MicroLimsDbContext db,
        bool withBuildPermission = true,
        bool withSharePermission = true,
        bool withViewAll = false)
    {
        var dept = new DocumentDepartment { Code = "QC", Name = "QC", IsActive = true };
        db.DocumentDepartments.Add(dept);
        db.SaveChanges();

        var sectionA = new DocumentSection { Code = "SA", Name = "Section A", DepartmentId = dept.Id, IsActive = true };
        var sectionB = new DocumentSection { Code = "SB", Name = "Section B", DepartmentId = dept.Id, IsActive = true };
        var inactiveSection = new DocumentSection { Code = "SI", Name = "Inactive", DepartmentId = dept.Id, IsActive = false };
        db.DocumentSections.AddRange(sectionA, sectionB, inactiveSection);

        var pBuild = new Permission { Code = PermissionConstants.ReportsBuild, IsEnforced = true };
        var pShare = new Permission { Code = PermissionConstants.ReportsShare, IsEnforced = true };
        var pViewAll = new Permission { Code = PermissionConstants.SectionsViewAll, IsEnforced = true };
        db.Permissions.AddRange(pBuild, pShare, pViewAll);

        var ownerRole = new Role { Name = "OwnerRole", Type = RoleType.Analyst, IsActive = true };
        var peerRole = new Role { Name = "PeerRole", Type = RoleType.Analyst, IsActive = true };
        db.Roles.AddRange(ownerRole, peerRole);
        db.SaveChanges();

        if (withBuildPermission)
            db.RolePermissions.Add(new RolePermission { RoleId = ownerRole.Id, PermissionId = pBuild.Id });
        if (withSharePermission)
            db.RolePermissions.Add(new RolePermission { RoleId = ownerRole.Id, PermissionId = pShare.Id });
        if (withViewAll)
            db.RolePermissions.Add(new RolePermission { RoleId = ownerRole.Id, PermissionId = pViewAll.Id });

        var owner = new User { FullName = "Owner", Username = "sched_own", PasswordHash = "x", RoleId = ownerRole.Id, IsActive = true };
        var activeUser = new User { FullName = "Active", Username = "sched_act", PasswordHash = "x", RoleId = peerRole.Id, IsActive = true };
        var inactiveUser = new User { FullName = "Inactive", Username = "sched_inact", PasswordHash = "x", RoleId = peerRole.Id, IsActive = false };
        db.Users.AddRange(owner, activeUser, inactiveUser);
        db.SaveChanges();

        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = owner.Id, DepartmentId = dept.Id, SectionId = sectionA.Id });

        var report = new SavedReport
        {
            OwnerUserId = owner.Id,
            Name = "Saved",
            Dataset = "results",
            SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.UtcDateTime
        };
        db.SavedReports.Add(report);
        db.SaveChanges();

        return (owner.Id, activeUser.Id, inactiveUser.Id, sectionA.Id, sectionB.Id, inactiveSection.Id, report.Id);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Controller_requires_ReportsBuild_and_does_not_require_ReportsShare_on_actions()
    {
        var controllerPolicy = typeof(ReportSchedulesController).GetCustomAttributes<AuthorizeAttribute>().Select(a => a.Policy).ToArray();
        Assert.Contains(PermissionConstants.ReportsBuild, controllerPolicy);
        Assert.DoesNotContain(PermissionConstants.ReportsShare, controllerPolicy);

        foreach (var method in typeof(ReportSchedulesController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            var policies = method.GetCustomAttributes<AuthorizeAttribute>().Select(a => a.Policy).ToArray();
            Assert.DoesNotContain(PermissionConstants.ReportsShare, policies);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public async Task Self_only_scheduling_succeeds_without_ReportsShare_and_missing_build_refuses()
    {
        var dbName = Guid.NewGuid().ToString();
        int ownerId;
        int reportId;
        await using (var arrangeDb = NewDb(dbName))
            (ownerId, _, _, _, _, _, reportId) = Seed(arrangeDb, withBuildPermission: true, withSharePermission: false);

        await using (var actDb = NewDb(dbName))
        {
            var created = await CreateService(actDb).CreateAsync(ownerId, reportId,
                new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(14, 0), [ownerId], []));
            Assert.Equal([ownerId], created.RecipientUserIds);
            Assert.Empty(created.RecipientSectionIds);
        }

        var noBuildDbName = Guid.NewGuid().ToString();
        int noBuildOwnerId;
        int noBuildReportId;
        await using (var arrangeDb = NewDb(noBuildDbName))
            (noBuildOwnerId, _, _, _, _, _, noBuildReportId) = Seed(arrangeDb, withBuildPermission: false, withSharePermission: false);

        await using (var actDb = NewDb(noBuildDbName))
        {
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                CreateService(actDb).CreateAsync(noBuildOwnerId, noBuildReportId,
                    new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(14, 0), [noBuildOwnerId], [])));
            Assert.Equal(MessageCodes.Reports.ScheduleBuildPermissionRequired, denied.Code);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public async Task Coded_refusals_cover_recipients_permissions_sections_and_schedule_fields()
    {
        var dbName = Guid.NewGuid().ToString();
        int ownerId;
        int activeUserId;
        int inactiveUserId;
        int sectionA;
        int sectionB;
        int inactiveSectionId;
        int reportId;
        await using (var arrangeDb = NewDb(dbName))
            (ownerId, activeUserId, inactiveUserId, sectionA, sectionB, inactiveSectionId, reportId) =
                Seed(arrangeDb, withBuildPermission: true, withSharePermission: true);

        await using var actDb = NewDb(dbName);
        var svc = CreateService(actDb);

        Assert.Equal(MessageCodes.Reports.ScheduleRecipientRequired,
            (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [], [])))).Code);

        Assert.Equal(MessageCodes.Reports.ScheduleRecipientUserInactive,
            (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [inactiveUserId], [])))).Code);

        Assert.Equal(MessageCodes.Reports.ScheduleRecipientUserInactive,
            (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [999_999], [])))).Code);

        Assert.Equal(MessageCodes.Reports.ScheduleSectionNotFound,
            (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [], [inactiveSectionId])))).Code);

        Assert.Equal(MessageCodes.Reports.ScheduleSectionNotReadable,
            (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(ownerId, reportId, new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(8, 0), [], [sectionB])))).Code);

        // Deduplicates duplicate user/section IDs.
        var created = await svc.CreateAsync(ownerId, reportId,
            new SaveReportScheduleRequest(ReportScheduleFrequency.Daily, null, null, new TimeOnly(15, 0), [activeUserId, activeUserId], [sectionA, sectionA]));
        Assert.Equal([activeUserId], created.RecipientUserIds);
        Assert.Equal([sectionA], created.RecipientSectionIds);
    }
}
