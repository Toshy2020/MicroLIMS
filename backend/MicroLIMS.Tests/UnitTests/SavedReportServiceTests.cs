using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Reports;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SavedReportServiceTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class InterceptingSaveChangesInterceptor(Func<DbContext, CancellationToken, Task> onSaving) : SaveChangesInterceptor
    {
        private bool _fired;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!_fired && eventData.Context is not null)
            {
                _fired = true;
                await onSaving(eventData.Context, cancellationToken);
            }

            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    private static MicroLimsDbContext NewDb(string dbName, params IInterceptor[] interceptors)
    {
        var builder = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(dbName);
        if (interceptors.Length > 0)
            builder.AddInterceptors(interceptors);
        return new MicroLimsDbContext(builder.Options);
    }

    private static SavedReportService CreateService(MicroLimsDbContext db, DateTimeOffset? now = null)
    {
        var time = new FixedTimeProvider(now ?? T0);
        var clock = new LabClock(time, TimeZoneInfo.Utc);
        var registry = new ReportDatasetRegistry([new ResultsDataset(db)]);
        var scopes = new UserSectionScopeService(db);
        var runner = new ReportRunner(registry, scopes, clock);
        var exports = new ReportExportService(
            runner, registry,
            [new CsvReportExporter(), new ExcelReportExporter(), new PdfReportExporter(new PdfGenerator())],
            db, clock, new DataExportAuditService(db, time),
            Options.Create(new ReportOptions { MaxExportRows = 100 }));
        return new SavedReportService(db, registry, runner, exports, scopes, new PermissionService(db), clock);
    }

    private static (int UserId, int SectionA, int SectionB, int InactiveSection) SeedUsersAndSections(
        MicroLimsDbContext db,
        bool withSharePermission = true,
        bool withViewAll = false)
    {
        var dept = new DocumentDepartment { Code = "QC", Name = "QC", IsActive = true };
        db.DocumentDepartments.Add(dept);
        db.SaveChanges();

        var sectionA = new DocumentSection { Code = "SA", Name = "Section A", DepartmentId = dept.Id, IsActive = true };
        var sectionB = new DocumentSection { Code = "SB", Name = "Section B", DepartmentId = dept.Id, IsActive = true };
        var inactive = new DocumentSection { Code = "SI", Name = "Inactive", DepartmentId = dept.Id, IsActive = false };
        db.DocumentSections.AddRange(sectionA, sectionB, inactive);

        var pBuild = new Permission { Code = PermissionConstants.ReportsBuild, IsEnforced = true };
        var pShare = new Permission { Code = PermissionConstants.ReportsShare, IsEnforced = true };
        var pViewAll = new Permission { Code = PermissionConstants.SectionsViewAll, IsEnforced = true };
        db.Permissions.AddRange(pBuild, pShare, pViewAll);

        var role = new Role { Name = "Tester", Type = RoleType.SectionHead, IsActive = true };
        db.Roles.Add(role);
        db.SaveChanges();

        db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pBuild.Id });
        if (withSharePermission)
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pShare.Id });
        if (withViewAll)
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pViewAll.Id });

        var user = new User { FullName = "Owner", Username = "owner_" + Guid.NewGuid().ToString("N")[..6], PasswordHash = "x", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        db.SaveChanges();

        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = dept.Id, SectionId = sectionA.Id });
        db.SaveChanges();

        return (user.Id, sectionA.Id, sectionB.Id, inactive.Id);
    }

    private static ReportSpec ValidSpec() => new()
    {
        Dataset = "results",
        Columns = ["reportedValue"]
    };

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Unreadable_spec_returns_flag_on_list_and_get_and_refuses_preview_and_export()
    {
        var dbName = Guid.NewGuid().ToString();
        await using var db = NewDb(dbName);
        var (ownerId, _, _, _) = SeedUsersAndSections(db);

        var valid = new SavedReport
        {
            OwnerUserId = ownerId,
            Name = "Valid",
            Dataset = "results",
            SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.UtcDateTime
        };
        var invalidJson = new SavedReport
        {
            OwnerUserId = ownerId,
            Name = "Corrupt JSON",
            Dataset = "results",
            SpecJson = "{not-valid-json",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.AddMinutes(1).UtcDateTime
        };
        var renamedEnum = new SavedReport
        {
            OwnerUserId = ownerId,
            Name = "Renamed Enum",
            Dataset = "results",
            SpecJson = "{\"dataset\":\"results\",\"filters\":[{\"field\":\"reportedValue\",\"op\":\"RetiredOp\",\"values\":[\"a\"]}]}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.AddMinutes(2).UtcDateTime
        };
        db.SavedReports.AddRange(valid, invalidJson, renamedEnum);
        await db.SaveChangesAsync();

        var svc = CreateService(db);
        var list = await svc.ListAsync(ownerId);
        Assert.Equal(3, list.Mine.Count);

        var validDto = Assert.Single(list.Mine, r => r.Id == valid.Id);
        Assert.False(validDto.SpecUnreadable);
        Assert.Equal(["reportedValue"], validDto.Spec.Columns);

        foreach (var badId in new[] { invalidJson.Id, renamedEnum.Id })
        {
            var fromList = Assert.Single(list.Mine, r => r.Id == badId);
            Assert.True(fromList.SpecUnreadable);
            Assert.Equal("results", fromList.Spec.Dataset);
            Assert.Empty(fromList.Spec.Columns);
            Assert.Empty(fromList.RemovedFields);

            var fromGet = await svc.GetAsync(ownerId, badId);
            Assert.True(fromGet.SpecUnreadable);
            Assert.Equal("results", fromGet.Spec.Dataset);
            Assert.Empty(fromGet.Spec.Columns);

            var previewErr = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.PreviewAsync(ownerId, badId));
            Assert.Equal(MessageCodes.Reports.SpecUnreadable, previewErr.Code);

            var exportErr = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ExportAsync(ownerId, badId, "csv"));
            Assert.Equal(MessageCodes.Reports.SpecUnreadable, exportErr.Code);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Unshare_requires_explicit_target_and_supports_all_everyone_and_sections()
    {
        var dbName = Guid.NewGuid().ToString();
        await using var db = NewDb(dbName);
        var (ownerId, sectionA, _, _) = SeedUsersAndSections(db, withSharePermission: true, withViewAll: true);

        var report = new SavedReport
        {
            OwnerUserId = ownerId,
            Name = "Shared",
            Dataset = "results",
            SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.UtcDateTime
        };
        db.SavedReports.Add(report);
        await db.SaveChangesAsync();

        db.ReportShares.AddRange(
            new ReportShare { ReportId = report.Id, SectionId = null },
            new ReportShare { ReportId = report.Id, SectionId = sectionA });
        await db.SaveChangesAsync();

        var svc = CreateService(db);

        var nullErr = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UnshareAsync(ownerId, report.Id, null));
        Assert.Equal(MessageCodes.Reports.ShareTargetRequired, nullErr.Code);

        var emptyErr = await Assert.ThrowsAsync<BusinessRuleException>(
            () => svc.UnshareAsync(ownerId, report.Id, new UnshareSavedReportRequest(Everyone: false, SectionIds: [], All: false)));
        Assert.Equal(MessageCodes.Reports.ShareTargetRequired, emptyErr.Code);
        Assert.Equal(2, await db.ReportShares.CountAsync(s => s.ReportId == report.Id));

        var afterEveryone = await svc.UnshareAsync(ownerId, report.Id, new UnshareSavedReportRequest(Everyone: true));
        var remaining = Assert.Single(afterEveryone.Shares);
        Assert.Equal(sectionA, remaining.SectionId);

        db.ReportShares.Add(new ReportShare { ReportId = report.Id, SectionId = null });
        await db.SaveChangesAsync();

        var afterAll = await svc.UnshareAsync(ownerId, report.Id, new UnshareSavedReportRequest(All: true));
        Assert.Empty(afterAll.Shares);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Owner_without_share_permission_can_unshare_but_cannot_share()
    {
        var dbName = Guid.NewGuid().ToString();
        await using var db = NewDb(dbName);
        var (ownerId, sectionA, _, _) = SeedUsersAndSections(db, withSharePermission: false);

        var report = new SavedReport
        {
            OwnerUserId = ownerId,
            Name = "Shared previously",
            Dataset = "results",
            SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.UtcDateTime
        };
        db.SavedReports.Add(report);
        await db.SaveChangesAsync();
        db.ReportShares.Add(new ReportShare { ReportId = report.Id, SectionId = sectionA });
        await db.SaveChangesAsync();

        var svc = CreateService(db);
        var shareDenied = await Assert.ThrowsAsync<CodedAccessDeniedException>(
            () => svc.ShareAsync(ownerId, report.Id, new ShareSavedReportRequest(false, [sectionA])));
        Assert.Equal(MessageCodes.Reports.SharePermissionRequired, shareDenied.Code);

        var afterUnshare = await svc.UnshareAsync(ownerId, report.Id, new UnshareSavedReportRequest(All: true));
        Assert.Empty(afterUnshare.Shares);

        var sharePolicies = typeof(SavedReportsController).GetMethod(nameof(SavedReportsController.Share))!
            .GetCustomAttributes<AuthorizeAttribute>().Select(a => a.Policy).ToArray();
        var unsharePolicies = typeof(SavedReportsController).GetMethod(nameof(SavedReportsController.Unshare))!
            .GetCustomAttributes<AuthorizeAttribute>().Select(a => a.Policy).ToArray();
        Assert.Contains(PermissionConstants.ReportsShare, sharePolicies);
        Assert.DoesNotContain(PermissionConstants.ReportsShare, unsharePolicies);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task List_caps_each_bucket_at_200_newest_updated_first_and_sets_truncation_flags()
    {
        var dbName = Guid.NewGuid().ToString();
        await using var db = NewDb(dbName);
        var (ownerId, sectionA, _, _) = SeedUsersAndSections(db);

        var otherUser = new User { FullName = "Sharer", Username = "sharer_cap", PasswordHash = "x", RoleId = 1, IsActive = true };
        db.Users.Add(otherUser);
        await db.SaveChangesAsync();

        for (var i = 1; i <= SavedReportService.MaxListItems; i++)
        {
            db.SavedReports.Add(new SavedReport
            {
                OwnerUserId = ownerId,
                Name = $"Mine {i:D3}",
                Dataset = "results",
                SpecJson = "{}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.AddMinutes(i).UtcDateTime
            });

            var shared = new SavedReport
            {
                OwnerUserId = otherUser.Id,
                Name = $"Shared {i:D3}",
                Dataset = "results",
                SpecJson = "{}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.AddMinutes(i).UtcDateTime,
                Shares = { new ReportShare { SectionId = sectionA } }
            };
            db.SavedReports.Add(shared);
        }
        await db.SaveChangesAsync();

        var svc = CreateService(db);
        var exactCap = await svc.ListAsync(ownerId);
        Assert.Equal(SavedReportService.MaxListItems, exactCap.Mine.Count);
        Assert.Equal(SavedReportService.MaxListItems, exactCap.SharedWithMe.Count);
        Assert.False(exactCap.MineTruncated);
        Assert.False(exactCap.SharedTruncated);

        // Add 3 newer Mine and 2 newer Shared reports.
        for (var i = 1; i <= 3; i++)
        {
            db.SavedReports.Add(new SavedReport
            {
                OwnerUserId = ownerId,
                Name = $"Mine Newer {i}",
                Dataset = "results",
                SpecJson = "{}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.AddMinutes(500 + i).UtcDateTime
            });
        }
        for (var i = 1; i <= 2; i++)
        {
            db.SavedReports.Add(new SavedReport
            {
                OwnerUserId = otherUser.Id,
                Name = $"Shared Newer {i}",
                Dataset = "results",
                SpecJson = "{}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.AddMinutes(500 + i).UtcDateTime,
                Shares = { new ReportShare { SectionId = sectionA } }
            });
        }
        await db.SaveChangesAsync();

        var truncated = await svc.ListAsync(ownerId);
        Assert.Equal(SavedReportService.MaxListItems, truncated.Mine.Count);
        Assert.Equal(SavedReportService.MaxListItems, truncated.SharedWithMe.Count);
        Assert.True(truncated.MineTruncated);
        Assert.True(truncated.SharedTruncated);

        Assert.Equal("Mine Newer 3", truncated.Mine[0].Name);
        Assert.Equal("Mine 004", truncated.Mine[^1].Name);
        Assert.DoesNotContain(truncated.Mine, r => r.Name is "Mine 001" or "Mine 002" or "Mine 003");

        Assert.Equal("Shared Newer 2", truncated.SharedWithMe[0].Name);
        Assert.Equal("Shared 003", truncated.SharedWithMe[^1].Name);
        Assert.DoesNotContain(truncated.SharedWithMe, r => r.Name is "Shared 001" or "Shared 002");
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Coded_validation_refusals_and_share_order_404_before_target_validation()
    {
        var dbName = Guid.NewGuid().ToString();
        await using var db = NewDb(dbName);
        var (ownerId, sectionA, _, inactiveSectionId) = SeedUsersAndSections(db);

        var otherUser = new User { FullName = "Other", Username = "other_val", PasswordHash = "x", RoleId = 1, IsActive = true };
        db.Users.Add(otherUser);
        await db.SaveChangesAsync();

        var svc = CreateService(db);

        Assert.Equal(MessageCodes.Reports.NameRequired,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.CreateAsync(ownerId, new SaveReportRequest("   ", ValidSpec())))).Code);
        Assert.Equal(MessageCodes.Reports.NameTooLong,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.CreateAsync(ownerId, new SaveReportRequest(new string('x', 201), ValidSpec())))).Code);

        var created = await svc.CreateAsync(ownerId, new SaveReportRequest("Valid", ValidSpec()));

        Assert.Equal(MessageCodes.Reports.NameRequired,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UpdateAsync(ownerId, created.Id, new UpdateSavedReportRequest("", null)))).Code);
        Assert.Equal(MessageCodes.Reports.NameTooLong,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UpdateAsync(ownerId, created.Id, new UpdateSavedReportRequest(new string('y', 201), null)))).Code);

        // ShareAsync checks 404 before target validation (empty target on missing report -> NotFound).
        await Assert.ThrowsAsync<NotFoundException>(
            () => svc.ShareAsync(ownerId, 999_999, new ShareSavedReportRequest(false, [])));

        // Visible non-owner with empty target -> OwnerOnly (not ShareTargetRequired).
        var sharedByOther = new SavedReport
        {
            OwnerUserId = otherUser.Id,
            Name = "Other shared",
            Dataset = "results",
            SpecJson = "{}",
            CreatedAtUtc = T0.UtcDateTime,
            UpdatedAtUtc = T0.UtcDateTime,
            Shares = { new ReportShare { SectionId = sectionA } }
        };
        db.SavedReports.Add(sharedByOther);
        await db.SaveChangesAsync();
        var ownerOnly = await Assert.ThrowsAsync<BusinessRuleException>(
            () => svc.ShareAsync(ownerId, sharedByOther.Id, new ShareSavedReportRequest(false, [])));
        Assert.Equal(MessageCodes.Reports.OwnerOnly, ownerOnly.Code);

        // Owner with empty/null target -> ShareTargetRequired.
        Assert.Equal(MessageCodes.Reports.ShareTargetRequired,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ShareAsync(ownerId, created.Id, null!))).Code);
        Assert.Equal(MessageCodes.Reports.ShareTargetRequired,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [])))).Code);

        // Missing or inactive section -> ShareSectionNotFound.
        Assert.Equal(MessageCodes.Reports.ShareSectionNotFound,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [888_888])))).Code);
        Assert.Equal(MessageCodes.Reports.ShareSectionNotFound,
            (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [inactiveSectionId])))).Code);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Duplicate_name_unique_index_race_translates_to_DuplicateName()
    {
        var dbName = Guid.NewGuid().ToString();
        await using (var seedDb = NewDb(dbName))
            SeedUsersAndSections(seedDb);

        var interceptor = new InterceptingSaveChangesInterceptor((_, _) =>
            throw new DbUpdateException("unique constraint", new Exception("23505: duplicate key value violates unique constraint \"IX_SavedReports_OwnerUserId_Name\"")));

        await using var actDb = NewDb(dbName, interceptor);
        var ownerId = await actDb.Users.Select(u => u.Id).SingleAsync();
        var svc = CreateService(actDb);

        var err = await Assert.ThrowsAsync<BusinessRuleException>(
            () => svc.CreateAsync(ownerId, new SaveReportRequest("Race Name", ValidSpec())));
        Assert.Equal(MessageCodes.Reports.DuplicateName, err.Code);
    }

    [Theory]
    [InlineData(false, "IX_ReportShares_ReportId_SectionId")]
    [InlineData(true, "IX_ReportShares_ReportId_Everyone")]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Share_unique_index_race_on_section_or_everyone_is_idempotent(bool everyone, string indexName)
    {
        var dbName = Guid.NewGuid().ToString();
        int ownerId;
        int sectionA;
        int reportId;
        await using (var seedDb = NewDb(dbName))
        {
            (ownerId, sectionA, _, _) = SeedUsersAndSections(seedDb, withSharePermission: true, withViewAll: true);
            var report = new SavedReport
            {
                OwnerUserId = ownerId,
                Name = "Share Race",
                Dataset = "results",
                SpecJson = "{\"dataset\":\"results\",\"columns\":[\"reportedValue\"]}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.UtcDateTime
            };
            seedDb.SavedReports.Add(report);
            await seedDb.SaveChangesAsync();
            reportId = report.Id;
        }

        var interceptor = new InterceptingSaveChangesInterceptor(async (_, ct) =>
        {
            await using var winnerDb = NewDb(dbName);
            winnerDb.ReportShares.Add(new ReportShare
            {
                ReportId = reportId,
                SectionId = everyone ? null : sectionA
            });
            await winnerDb.SaveChangesAsync(ct);

            throw new DbUpdateException(
                "unique constraint",
                new Exception($"23505: duplicate key value violates unique constraint \"{indexName}\""));
        });

        await using var actDb = NewDb(dbName, interceptor);
        var svc = CreateService(actDb);
        var request = everyone
            ? new ShareSavedReportRequest(true)
            : new ShareSavedReportRequest(false, [sectionA]);

        var dto = await svc.ShareAsync(ownerId, reportId, request);

        var share = Assert.Single(dto.Shares);
        Assert.Equal(everyone ? null : sectionA, share.SectionId);
        Assert.DoesNotContain(actDb.ChangeTracker.Entries<ReportShare>(), e => e.State == EntityState.Added);
    }
}
