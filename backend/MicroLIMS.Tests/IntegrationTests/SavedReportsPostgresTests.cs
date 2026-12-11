using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MicroLIMS.API.Controllers;
using MicroLIMS.API.Extensions;
using MicroLIMS.API.Json;
using MicroLIMS.API.Middleware;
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
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class SavedReportsPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Create_and_update_personal_report_persist_state_audit_and_refuse_stale_and_duplicate()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild], [sectionA]);
        var otherId = await CreateUserAsync(tag + "oth", [PermissionConstants.ReportsBuild], [sectionA]);
        var spec1 = ResultsSpec(tag, ["reportedValue"]);
        var spec2 = ResultsSpec(tag, ["referenceNumber", "reportedValue"]);

        SavedReportDto created;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            actDb.CurrentUserId = ownerId;
            created = await Service(actDb, T0).CreateAsync(ownerId, new SaveReportRequest("  Daily Results  ", spec1));
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            var row = await assertDb.SavedReports.AsNoTracking().SingleAsync(r => r.Id == created.Id);
            Assert.Equal(ownerId, row.OwnerUserId);
            Assert.Equal("Daily Results", row.Name);
            Assert.Equal("results", row.Dataset);
            Assert.Equal(T0.UtcDateTime, row.CreatedAtUtc);
            Assert.Equal(T0.UtcDateTime, row.UpdatedAtUtc);
            Assert.NotEqual(0u, row.Version);

            var createAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(SavedReport) && a.EntityId == created.Id.ToString() && a.Action == "Create");
            Assert.Equal(ownerId, createAudit.UserId);
            Assert.Null(createAudit.PreviousValue);
            Assert.Equal("Daily Results", JsonDocument.Parse(createAudit.NewValue!).RootElement.GetProperty("Name").GetString());
        }

        // Duplicate name for same owner refused; different owner can use the same name.
        await using (var dupDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            dupDb.CurrentUserId = ownerId;
            var dup = await Assert.ThrowsAsync<BusinessRuleException>(
                () => Service(dupDb, T0).CreateAsync(ownerId, new SaveReportRequest("Daily Results", spec1)));
            Assert.Equal(MessageCodes.Reports.DuplicateName, dup.Code);

            dupDb.CurrentUserId = otherId;
            var otherCreated = await Service(dupDb, T0).CreateAsync(otherId, new SaveReportRequest("Daily Results", spec1));
            Assert.Equal(otherId, otherCreated.OwnerUserId);
        }

        var t1 = T0.AddHours(1);
        SavedReportDto updated;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(t1)))
        {
            actDb.CurrentUserId = ownerId;
            actDb.ExpectedVersion = created.Version;
            updated = await Service(actDb, t1).UpdateAsync(ownerId, created.Id, new UpdateSavedReportRequest("Daily Results v2", spec2));
        }

        Assert.NotEqual(created.Version, updated.Version);

        await using (var assertDb = fixture.CreateDbContext())
        {
            var row = await assertDb.SavedReports.AsNoTracking().SingleAsync(r => r.Id == created.Id);
            Assert.Equal("Daily Results v2", row.Name);
            Assert.Equal(T0.UtcDateTime, row.CreatedAtUtc);
            Assert.Equal(t1.UtcDateTime, row.UpdatedAtUtc);

            var updateAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(SavedReport) && a.EntityId == created.Id.ToString() && a.Action == "Update");
            Assert.Equal(ownerId, updateAudit.UserId);
            Assert.Equal("Daily Results", JsonDocument.Parse(updateAudit.PreviousValue!).RootElement.GetProperty("Name").GetString());
            Assert.Equal("Daily Results v2", JsonDocument.Parse(updateAudit.NewValue!).RootElement.GetProperty("Name").GetString());
        }

        // Stale version refused and does not overwrite.
        await using (var staleDb = fixture.CreateDbContext(new FixedTimeProvider(t1.AddMinutes(5))))
        {
            staleDb.CurrentUserId = ownerId;
            staleDb.ExpectedVersion = created.Version;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
                () => Service(staleDb, t1.AddMinutes(5)).UpdateAsync(ownerId, created.Id, new UpdateSavedReportRequest("Stale Name", spec1)));
        }

        await using (var checkDb = fixture.CreateDbContext())
        {
            var row = await checkDb.SavedReports.AsNoTracking().SingleAsync(r => r.Id == created.Id);
            Assert.Equal("Daily Results v2", row.Name);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Personal_visibility_returns_404_for_other_users_even_with_view_all()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild], [sectionA]);
        var otherId = await CreateUserAsync(tag + "oth", [PermissionConstants.ReportsBuild, PermissionConstants.SectionsViewAll, PermissionConstants.ReportsShare, PermissionConstants.DataExport], []);

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            reportId = (await Service(arrangeDb, T0).CreateAsync(ownerId, new SaveReportRequest("Private " + tag, ResultsSpec(tag)))).Id;
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            var svc = Service(actDb, T0);
            var list = await svc.ListAsync(otherId);
            Assert.DoesNotContain(list.Mine, r => r.Id == reportId);
            Assert.DoesNotContain(list.SharedWithMe, r => r.Id == reportId);

            await Assert.ThrowsAsync<NotFoundException>(() => svc.GetAsync(otherId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.CopyAsync(otherId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.PreviewAsync(otherId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.ExportAsync(otherId, reportId, "csv"));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.UpdateAsync(otherId, reportId, new UpdateSavedReportRequest("Hijack", null)));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.DeleteAsync(otherId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.ShareAsync(otherId, reportId, new ShareSavedReportRequest(true)));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.UnshareAsync(otherId, reportId));
        }

        await using var app = await StartHostAsync(otherId, [PermissionConstants.ReportsBuild]);
        using var response = await app.GetTestClient().GetAsync($"/api/reports/saved/{reportId}");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Share_rules_enforce_permission_section_scope_view_all_and_audit()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var noShareUserId = await CreateUserAsync(tag + "noshare", [PermissionConstants.ReportsBuild], [sectionA]);
        var scopedSharerId = await CreateUserAsync(tag + "sharer", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var viewAllSharerId = await CreateUserAsync(tag + "viewall", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare, PermissionConstants.SectionsViewAll], [sectionA]);

        int noShareReportId;
        int scopedReportId;
        int viewAllReportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var svc = Service(arrangeDb, T0);
            arrangeDb.CurrentUserId = noShareUserId;
            noShareReportId = (await svc.CreateAsync(noShareUserId, new SaveReportRequest("NoShare " + tag, ResultsSpec(tag)))).Id;
            arrangeDb.CurrentUserId = scopedSharerId;
            scopedReportId = (await svc.CreateAsync(scopedSharerId, new SaveReportRequest("Scoped " + tag, ResultsSpec(tag)))).Id;
            arrangeDb.CurrentUserId = viewAllSharerId;
            viewAllReportId = (await svc.CreateAsync(viewAllSharerId, new SaveReportRequest("ViewAll " + tag, ResultsSpec(tag)))).Id;
        }

        // No Reports.Share -> HTTP 403 and service CodedAccessDeniedException.
        await using (var app = await StartHostAsync(noShareUserId, [PermissionConstants.ReportsBuild]))
        {
            using var resp = await app.GetTestClient().PostAsJsonAsync($"/api/reports/saved/{noShareReportId}/share", new ShareSavedReportRequest(false, [sectionA]));
            Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
        }

        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            var svc = Service(actDb, T0);
            actDb.CurrentUserId = noShareUserId;
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(
                () => svc.ShareAsync(noShareUserId, noShareReportId, new ShareSavedReportRequest(false, [sectionA])));
            Assert.Equal(MessageCodes.Reports.SharePermissionRequired, denied.Code);

            actDb.CurrentUserId = scopedSharerId;
            var unreadable = await Assert.ThrowsAsync<BusinessRuleException>(
                () => svc.ShareAsync(scopedSharerId, scopedReportId, new ShareSavedReportRequest(false, [sectionB])));
            Assert.Equal(MessageCodes.Reports.ShareSectionNotReadable, unreadable.Code);

            var needViewAll = await Assert.ThrowsAsync<BusinessRuleException>(
                () => svc.ShareAsync(scopedSharerId, scopedReportId, new ShareSavedReportRequest(true)));
            Assert.Equal(MessageCodes.Reports.ShareEveryoneRequiresViewAll, needViewAll.Code);

            var sharedA = await svc.ShareAsync(scopedSharerId, scopedReportId, new ShareSavedReportRequest(false, [sectionA]));
            var shareDto = Assert.Single(sharedA.Shares);
            Assert.Equal(sectionA, shareDto.SectionId);

            actDb.CurrentUserId = viewAllSharerId;
            var sharedEveryone = await svc.ShareAsync(viewAllSharerId, viewAllReportId, new ShareSavedReportRequest(true));
            Assert.Null(Assert.Single(sharedEveryone.Shares).SectionId);
            // Idempotent re-share with everyone keeps one row (partial unique index).
            var reshared = await svc.ShareAsync(viewAllSharerId, viewAllReportId, new ShareSavedReportRequest(true));
            Assert.Single(reshared.Shares);
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            var shareRow = await assertDb.ReportShares.AsNoTracking().SingleAsync(s => s.ReportId == scopedReportId);
            Assert.Equal(sectionA, shareRow.SectionId);
            var everyoneRow = await assertDb.ReportShares.AsNoTracking().SingleAsync(s => s.ReportId == viewAllReportId);
            Assert.Null(everyoneRow.SectionId);

            var shareAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReportShare) && a.EntityId == shareRow.Id.ToString() && a.Action == "Create");
            Assert.Equal(scopedSharerId, shareAudit.UserId);
            Assert.Equal(scopedReportId, JsonDocument.Parse(shareAudit.NewValue!).RootElement.GetProperty("ReportId").GetInt32());
        }

        // Unshare removes the share and audits Delete.
        await using (var unshareDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(10))))
        {
            unshareDb.CurrentUserId = scopedSharerId;
            var after = await Service(unshareDb, T0.AddMinutes(10)).UnshareAsync(scopedSharerId, scopedReportId, new UnshareSavedReportRequest(false, [sectionA]));
            Assert.Empty(after.Shares);
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            Assert.False(await assertDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == scopedReportId));
            var unshareAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(ReportShare) && a.Action == "Delete" && a.UserId == scopedSharerId);
            Assert.Equal(scopedReportId, JsonDocument.Parse(unshareAudit.PreviousValue!).RootElement.GetProperty("ReportId").GetInt32());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Shared_report_runs_with_reader_access()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare, PermissionConstants.SectionsViewAll], [sectionA, sectionB]);
        var readerId = await CreateUserAsync(tag + "rdr", [PermissionConstants.ReportsBuild, PermissionConstants.DataExport], [sectionA]);

        await SeedResultAsync(tag, sectionA, ownerId, "Section A value");
        await SeedResultAsync(tag, sectionB, ownerId, "Section B value");

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("All labs " + tag, ResultsSpec(tag, ["reportedValue"])));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(true));
            reportId = created.Id;
        }

        // Owner sees both sections; reader sees ONLY Section A in preview and export.
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(5))))
        {
            var svc = Service(actDb, T0.AddMinutes(5));
            var ownerPreview = await svc.PreviewAsync(ownerId, reportId);
            Assert.Equal(2, ownerPreview.Rows.Count);

            var readerList = await svc.ListAsync(readerId);
            Assert.Empty(readerList.Mine);
            // Other tests in this class share reports with everyone in the same
            // database, so look for this test's report rather than a single item.
            var sharedItem = Assert.Single(readerList.SharedWithMe, r => r.Id == reportId);
            Assert.False(sharedItem.IsMine);
            Assert.False(sharedItem.CanEdit);
            Assert.False(sharedItem.CanShare);

            var readerPreview = await svc.PreviewAsync(readerId, reportId);
            Assert.Equal("Section A value", Assert.Single(readerPreview.Rows)[0]);

            var export = await svc.ExportAsync(readerId, reportId, "csv");
            var csv = Encoding.UTF8.GetString(export.Content);
            Assert.Contains("All labs " + tag, csv);
            Assert.Contains("Section A value", csv);
            Assert.DoesNotContain("Section B value", csv);
        }

        await using var assertDb = fixture.CreateDbContext();
        var log = await assertDb.DataExportLogs.AsNoTracking().SingleAsync(l => l.UserId == readerId);
        Assert.Equal("Report:csv", log.ExportType);
        Assert.Equal(1, log.RowCount);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Owner_only_update_and_delete_refuse_shared_readers_and_owner_delete_audits()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var readerId = await CreateUserAsync(tag + "rdr", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("Shared " + tag, ResultsSpec(tag)));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
            reportId = created.Id;
        }

        await using (var actDb = fixture.CreateDbContext())
        {
            var svc = Service(actDb, T0);
            actDb.CurrentUserId = readerId;
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UpdateAsync(readerId, reportId, new UpdateSavedReportRequest("Edited", null)))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.DeleteAsync(readerId, reportId))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.ShareAsync(readerId, reportId, new ShareSavedReportRequest(false, [sectionA])))).Code);
            Assert.Equal(MessageCodes.Reports.OwnerOnly,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => svc.UnshareAsync(readerId, reportId))).Code);
        }

        await using (var delDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(2))))
        {
            delDb.CurrentUserId = ownerId;
            await Service(delDb, T0.AddMinutes(2)).DeleteAsync(ownerId, reportId);
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.SavedReports.AsNoTracking().AnyAsync(r => r.Id == reportId));
        Assert.False(await assertDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == reportId));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(SavedReport) && a.EntityId == reportId.ToString() && a.Action == "Delete" && a.UserId == ownerId));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ReportShare) && a.Action == "Delete" && a.UserId == ownerId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Copy_creates_personal_report_owned_by_caller_without_shares()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);
        var readerId = await CreateUserAsync(tag + "rdr", [PermissionConstants.ReportsBuild], [sectionA]);

        int sourceId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("Template " + tag, ResultsSpec(tag)));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
            sourceId = created.Id;
        }

        SavedReportDto copied;
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(1))))
        {
            actDb.CurrentUserId = readerId;
            copied = await Service(actDb, T0.AddMinutes(1)).CopyAsync(readerId, sourceId);
        }

        Assert.NotEqual(sourceId, copied.Id);
        Assert.Equal(readerId, copied.OwnerUserId);
        Assert.True(copied.IsMine);
        Assert.True(copied.CanEdit);
        Assert.Empty(copied.Shares);
        Assert.Equal($"Template {tag} (copy)", copied.Name);

        await using var assertDb = fixture.CreateDbContext();
        var row = await assertDb.SavedReports.AsNoTracking().SingleAsync(r => r.Id == copied.Id);
        Assert.Equal(readerId, row.OwnerUserId);
        Assert.False(await assertDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == copied.Id));
        Assert.Single(await assertDb.ReportShares.AsNoTracking().Where(s => s.ReportId == sourceId).ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Get_and_run_saved_report_strip_removed_fields_without_throwing()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild], [sectionA]);
        await SeedResultAsync(tag, sectionA, ownerId, "Visible value");

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext())
        {
            var specWithRemoved = new ReportSpec
            {
                Dataset = "results",
                Columns = ["reportedValue", "retiredColumn"],
                Filters =
                [
                    new("subjectName", ReportOperator.Eq, [tag]),
                    new("retiredColumn", ReportOperator.Eq, ["x"])
                ],
                Sort = [new("retiredColumn")]
            };
            var entity = new SavedReport
            {
                OwnerUserId = ownerId,
                Name = "Legacy " + tag,
                Dataset = "results",
                SpecJson = JsonSerializer.Serialize(specWithRemoved, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.UtcDateTime
            };
            arrangeDb.SavedReports.Add(entity);
            await arrangeDb.SaveChangesAsync();
            reportId = entity.Id;
        }

        await using var actDb = fixture.CreateDbContext();
        var svc = Service(actDb, T0);
        var loaded = await svc.GetAsync(ownerId, reportId);
        Assert.Equal(["retiredColumn"], loaded.RemovedFields);
        Assert.Equal(["reportedValue"], loaded.Spec.Columns);
        Assert.Single(loaded.Spec.Filters);
        Assert.Empty(loaded.Spec.Sort);

        var preview = await svc.PreviewAsync(ownerId, reportId);
        Assert.Equal("Visible value", Assert.Single(preview.Rows)[0]);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Section_scoped_share_hides_report_from_other_section_and_revokes_on_unshare()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB]);
        var readerAId = await CreateUserAsync(tag + "rdrA", [PermissionConstants.ReportsBuild, PermissionConstants.DataExport], [sectionA]);
        var readerBId = await CreateUserAsync(tag + "rdrB", [PermissionConstants.ReportsBuild, PermissionConstants.DataExport], [sectionB]);

        await SeedResultAsync(tag, sectionA, ownerId, "Section A value");
        await SeedResultAsync(tag, sectionB, ownerId, "Section B value");

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("Scoped Share " + tag, ResultsSpec(tag)));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
            reportId = created.Id;
        }

        // Reader in B only cannot see or access the report shared only with A.
        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(1))))
        {
            var svc = Service(actDb, T0.AddMinutes(1));
            var listB = await svc.ListAsync(readerBId);
            Assert.DoesNotContain(listB.SharedWithMe, r => r.Id == reportId);
            await Assert.ThrowsAsync<NotFoundException>(() => svc.GetAsync(readerBId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.PreviewAsync(readerBId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.ExportAsync(readerBId, reportId, "csv"));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.CopyAsync(readerBId, reportId));

            var listA = await svc.ListAsync(readerAId);
            Assert.Contains(listA.SharedWithMe, r => r.Id == reportId);
            var gotA = await svc.GetAsync(readerAId, reportId);
            Assert.Equal(reportId, gotA.Id);
        }

        // Unshare removes access for former reader in A.
        await using (var unshareDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(2))))
        {
            unshareDb.CurrentUserId = ownerId;
            await Service(unshareDb, T0.AddMinutes(2)).UnshareAsync(ownerId, reportId, new UnshareSavedReportRequest(false, [sectionA]));
        }

        await using (var afterDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(3))))
        {
            var svc = Service(afterDb, T0.AddMinutes(3));
            var listA = await svc.ListAsync(readerAId);
            Assert.DoesNotContain(listA.SharedWithMe, r => r.Id == reportId);
            await Assert.ThrowsAsync<NotFoundException>(() => svc.GetAsync(readerAId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.PreviewAsync(readerAId, reportId));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.ExportAsync(readerAId, reportId, "csv"));
            await Assert.ThrowsAsync<NotFoundException>(() => svc.CopyAsync(readerAId, reportId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Stale_expected_version_refuses_share_unshare_and_delete_without_mutating()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB]);

        SavedReportDto created;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            created = await Service(arrangeDb, T0).CreateAsync(ownerId, new SaveReportRequest("Versioned " + tag, ResultsSpec(tag)));
        }

        SavedReportDto shared;
        var t1 = T0.AddMinutes(1);
        await using (var shareDb = fixture.CreateDbContext(new FixedTimeProvider(t1)))
        {
            shareDb.CurrentUserId = ownerId;
            shareDb.ExpectedVersion = created.Version;
            shared = await Service(shareDb, t1).ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
        }
        Assert.NotEqual(created.Version, shared.Version);

        // Stale Share, Unshare and Delete using created.Version must all fail with DbUpdateConcurrencyException.
        await using (var staleDb = fixture.CreateDbContext(new FixedTimeProvider(t1.AddMinutes(1))))
        {
            staleDb.CurrentUserId = ownerId;
            staleDb.ExpectedVersion = created.Version;
            var svc = Service(staleDb, t1.AddMinutes(1));

            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
                () => svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionB])));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
                () => svc.UnshareAsync(ownerId, created.Id, new UnshareSavedReportRequest(false, [sectionA])));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
                () => svc.DeleteAsync(ownerId, created.Id));
        }

        await using (var assertDb = fixture.CreateDbContext())
        {
            var row = await assertDb.SavedReports.AsNoTracking().Include(r => r.Shares).SingleAsync(r => r.Id == created.Id);
            Assert.Equal(shared.Version, row.Version);
            var existingShare = Assert.Single(row.Shares);
            Assert.Equal(sectionA, existingShare.SectionId);
        }

        // Current version succeeds for Unshare and bumps version; old shared.Version is then refused on Delete.
        SavedReportDto unshared;
        var t2 = T0.AddMinutes(3);
        await using (var unshareDb = fixture.CreateDbContext(new FixedTimeProvider(t2)))
        {
            unshareDb.CurrentUserId = ownerId;
            unshareDb.ExpectedVersion = shared.Version;
            unshared = await Service(unshareDb, t2).UnshareAsync(ownerId, created.Id, new UnshareSavedReportRequest(All: true));
        }
        Assert.NotEqual(shared.Version, unshared.Version);
        Assert.Empty(unshared.Shares);

        await using (var staleDeleteDb = fixture.CreateDbContext(new FixedTimeProvider(t2.AddMinutes(1))))
        {
            staleDeleteDb.CurrentUserId = ownerId;
            staleDeleteDb.ExpectedVersion = shared.Version;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
                () => Service(staleDeleteDb, t2.AddMinutes(1)).DeleteAsync(ownerId, created.Id));
        }

        await using (var checkDb = fixture.CreateDbContext())
            Assert.True(await checkDb.SavedReports.AsNoTracking().AnyAsync(r => r.Id == created.Id));

        await using (var deleteDb = fixture.CreateDbContext(new FixedTimeProvider(t2.AddMinutes(2))))
        {
            deleteDb.CurrentUserId = ownerId;
            deleteDb.ExpectedVersion = unshared.Version;
            await Service(deleteDb, t2.AddMinutes(2)).DeleteAsync(ownerId, created.Id);
        }

        await using (var finalDb = fixture.CreateDbContext())
            Assert.False(await finalDb.SavedReports.AsNoTracking().AnyAsync(r => r.Id == created.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public Task Concurrent_share_hitting_partial_unique_index_is_idempotent() =>
        PostgresCases.RunAsync([false, true], async everyone =>
        {
            var tag = Tag();
            var sectionA = await CreateSectionAsync(tag + "A");
            var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare, PermissionConstants.SectionsViewAll], [sectionA]);

            int reportId;
            await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
            {
                arrangeDb.CurrentUserId = ownerId;
                reportId = (await Service(arrangeDb, T0).CreateAsync(ownerId, new SaveReportRequest("Race Share " + tag, ResultsSpec(tag)))).Id;
            }

            var interceptor = new OneShotSavingInterceptor(async (ctx, ct) =>
            {
                if (!ctx.ChangeTracker.Entries<ReportShare>().Any(e => e.State == EntityState.Added))
                    return false;

                await using var winnerDb = fixture.CreateDbContext(new FixedTimeProvider(T0));
                winnerDb.CurrentUserId = ownerId;
                winnerDb.ReportShares.Add(new ReportShare { ReportId = reportId, SectionId = everyone ? null : sectionA });
                await winnerDb.SaveChangesAsync(ct);
                return true;
            });

            await using (var actDb = fixture.CreateDbContext(interceptor))
            {
                actDb.CurrentUserId = ownerId;
                var req = everyone ? new ShareSavedReportRequest(true) : new ShareSavedReportRequest(false, [sectionA]);
                var result = await Service(actDb, T0.AddMinutes(1)).ShareAsync(ownerId, reportId, req);
                var share = Assert.Single(result.Shares);
                Assert.Equal(everyone ? null : sectionA, share.SectionId);
            }

            await using var assertDb = fixture.CreateDbContext();
            var shares = await assertDb.ReportShares.AsNoTracking().Where(s => s.ReportId == reportId).ToListAsync();
            var persisted = Assert.Single(shares);
            Assert.Equal(everyone ? null : sectionA, persisted.SectionId);
        });

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Owner_can_unshare_after_losing_share_permission_via_service_and_http()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA]);

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("LostSharePerm " + tag, ResultsSpec(tag)));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
            reportId = created.Id;
        }

        // Remove Reports.Share from the owner's role.
        await using (var revokeDb = fixture.CreateDbContext())
        {
            var roleId = await revokeDb.Users.Where(u => u.Id == ownerId).Select(u => u.RoleId).SingleAsync();
            var shareGrants = await revokeDb.RolePermissions
                .Where(rp => rp.RoleId == roleId && rp.Permission!.Code == PermissionConstants.ReportsShare)
                .ToListAsync();
            revokeDb.RolePermissions.RemoveRange(shareGrants);
            await revokeDb.SaveChangesAsync();
        }

        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(1))))
        {
            actDb.CurrentUserId = ownerId;
            var svc = Service(actDb, T0.AddMinutes(1));
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(
                () => svc.ShareAsync(ownerId, reportId, new ShareSavedReportRequest(false, [sectionA])));
            Assert.Equal(MessageCodes.Reports.SharePermissionRequired, denied.Code);

            var unshared = await svc.UnshareAsync(ownerId, reportId, new UnshareSavedReportRequest(All: true));
            Assert.Empty(unshared.Shares);
        }

        // Re-add a share directly so HTTP POST /unshare can also be challenged without Reports.Share claim.
        await using (var reseedDb = fixture.CreateDbContext())
        {
            reseedDb.ReportShares.Add(new ReportShare { ReportId = reportId, SectionId = sectionA });
            await reseedDb.SaveChangesAsync();
        }

        await using (var app = await StartHostAsync(ownerId, [PermissionConstants.ReportsBuild]))
        {
            using var shareResp = await app.GetTestClient().PostAsJsonAsync(
                $"/api/reports/saved/{reportId}/share",
                new ShareSavedReportRequest(false, [sectionA]));
            Assert.Equal(HttpStatusCode.Forbidden, shareResp.StatusCode);

            using var unshareResp = await app.GetTestClient().PostAsJsonAsync(
                $"/api/reports/saved/{reportId}/unshare",
                new UnshareSavedReportRequest(All: true));
            Assert.Equal(HttpStatusCode.OK, unshareResp.StatusCode);
        }

        await using var assertDb = fixture.CreateDbContext();
        Assert.False(await assertDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == reportId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-019")]
    public async Task Share_stays_live_when_sharer_loses_section_and_runs_use_reader_scope()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var sectionB = await CreateSectionAsync(tag + "B");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild, PermissionConstants.ReportsShare], [sectionA, sectionB]);
        var readerId = await CreateUserAsync(tag + "rdr", [PermissionConstants.ReportsBuild, PermissionConstants.DataExport], [sectionA]);

        await SeedResultAsync(tag, sectionA, ownerId, "Section A value");
        await SeedResultAsync(tag, sectionB, ownerId, "Section B value");

        int reportId;
        await using (var arrangeDb = fixture.CreateDbContext(new FixedTimeProvider(T0)))
        {
            arrangeDb.CurrentUserId = ownerId;
            var svc = Service(arrangeDb, T0);
            var created = await svc.CreateAsync(ownerId, new SaveReportRequest("Retained Share " + tag, ResultsSpec(tag, ["reportedValue"])));
            await svc.ShareAsync(ownerId, created.Id, new ShareSavedReportRequest(false, [sectionA]));
            reportId = created.Id;
        }

        // Sharer loses access to section A after sharing.
        await using (var revokeDb = fixture.CreateDbContext())
        {
            var memberships = await revokeDb.UserOrgMemberships
                .Where(m => m.UserId == ownerId && m.SectionId == sectionA)
                .ToListAsync();
            revokeDb.UserOrgMemberships.RemoveRange(memberships);
            await revokeDb.SaveChangesAsync();
        }

        await using (var actDb = fixture.CreateDbContext(new FixedTimeProvider(T0.AddMinutes(5))))
        {
            Assert.True(await actDb.ReportShares.AsNoTracking().AnyAsync(s => s.ReportId == reportId && s.SectionId == sectionA));

            var svc = Service(actDb, T0.AddMinutes(5));
            var list = await svc.ListAsync(readerId);
            Assert.Contains(list.SharedWithMe, r => r.Id == reportId);
            var got = await svc.GetAsync(readerId, reportId);
            Assert.Equal(reportId, got.Id);

            var preview = await svc.PreviewAsync(readerId, reportId);
            Assert.Equal("Section A value", Assert.Single(preview.Rows)[0]);

            var export = await svc.ExportAsync(readerId, reportId, "csv");
            var csv = Encoding.UTF8.GetString(export.Content);
            Assert.Contains("Section A value", csv);
            Assert.DoesNotContain("Section B value", csv);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RPT-018")]
    public async Task Duplicate_name_unique_index_race_translates_to_DuplicateName()
    {
        var tag = Tag();
        var sectionA = await CreateSectionAsync(tag + "A");
        var ownerId = await CreateUserAsync(tag + "own", [PermissionConstants.ReportsBuild], [sectionA]);
        var reportName = "Race Duplicate " + tag;

        var interceptor = new OneShotSavingInterceptor(async (ctx, ct) =>
        {
            if (!ctx.ChangeTracker.Entries<SavedReport>().Any(e => e.State == EntityState.Added))
                return false;

            await using var winnerDb = fixture.CreateDbContext(new FixedTimeProvider(T0));
            winnerDb.CurrentUserId = ownerId;
            winnerDb.SavedReports.Add(new SavedReport
            {
                OwnerUserId = ownerId,
                Name = reportName,
                Dataset = "results",
                SpecJson = "{}",
                CreatedAtUtc = T0.UtcDateTime,
                UpdatedAtUtc = T0.UtcDateTime
            });
            await winnerDb.SaveChangesAsync(ct);
            return true;
        });

        await using var actDb = fixture.CreateDbContext(interceptor);
        actDb.CurrentUserId = ownerId;
        var err = await Assert.ThrowsAsync<BusinessRuleException>(
            () => Service(actDb, T0).CreateAsync(ownerId, new SaveReportRequest(reportName, ResultsSpec(tag))));
        Assert.Equal(MessageCodes.Reports.DuplicateName, err.Code);
    }

    private sealed class OneShotSavingInterceptor(Func<DbContext, CancellationToken, Task<bool>> onSaving) : SaveChangesInterceptor
    {
        private bool _fired;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!_fired && eventData.Context is not null && await onSaving(eventData.Context, cancellationToken))
                _fired = true;

            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    private static string Tag() => Guid.NewGuid().ToString("N")[..10];

    private static ReportSpec ResultsSpec(string subjectTag, string[]? columns = null) => new()
    {
        Dataset = "results",
        Columns = columns ?? ["reportedValue"],
        Filters = [new("subjectName", ReportOperator.Eq, [subjectTag])]
    };

    private static SavedReportService Service(MicroLimsDbContext db, DateTimeOffset now)
    {
        var time = new FixedTimeProvider(now);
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

    private async Task<int> CreateSectionAsync(string name)
    {
        await using var db = fixture.CreateDbContext();
        var section = new DocumentSection { Name = $"Sec {name}", Code = $"S{name}", DepartmentId = fixture.SeededDepartmentId, IsActive = true };
        db.DocumentSections.Add(section);
        await db.SaveChangesAsync();
        return section.Id;
    }

    private async Task<int> CreateUserAsync(string tag, string[] permissionCodes, int[] sectionIds)
    {
        await using var db = fixture.CreateDbContext();
        var role = new Role { Name = $"R {tag}", Type = RoleType.Analyst, IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var permIds = await db.Permissions.Where(p => permissionCodes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        Assert.Equal(permissionCodes.Length, permIds.Count);
        foreach (var pid in permIds)
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = pid });

        var user = new User { FullName = $"User {tag}", Username = $"sr_{tag}", PasswordHash = "test", RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        foreach (var sid in sectionIds)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = fixture.SeededDepartmentId, SectionId = sid });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private async Task SeedResultAsync(string tag, int sectionId, int userId, string reportedValue)
    {
        await using var db = fixture.CreateDbContext();
        var cause = new CauseOfTesting { Name = $"Cause {tag}_{sectionId}_{Guid.NewGuid():N}"[..32] };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();

        var reference = $"SR{tag}{sectionId}";
        var sample = new Sample
        {
            ReferenceNumber = reference, CauseOfTestingId = cause.Id, ReceivedByUserId = userId,
            ReceivedAt = T0.UtcDateTime, Status = SampleStatus.Approved
        };
        var testOrder = new TestOrder
        {
            Sample = sample, SectionId = sectionId, TestCode = "T1", Status = ApprovalStatus.Approved
        };
        db.ResultRecords.Add(new ResultRecord
        {
            Sample = sample, TestOrder = testOrder, ReferenceNumber = reference, SourceTable = $"sr_{tag}",
            SourceId = sectionId, TestCode = "T1", SubjectName = tag, Unit = "U",
            NumericValue = 1m, ReportedValue = reportedValue, ResultEnteredAt = T0.UtcDateTime,
            ResultEnteredByUserId = userId, ResultEnteredByName = "Owner", SampleStatus = SampleStatus.Approved
        });
        await db.SaveChangesAsync();
    }

    private async Task<WebApplication> StartHostAsync(int userId, string[] permissions)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(new TestIdentity(userId, permissions));
        builder.Services.AddAuthentication("SavedReportTest")
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("SavedReportTest", _ => { });
        builder.Services.AddMicroLimsAuthorization();
        builder.Services.AddSingleton<IErrorCaptureService, NoErrorCapture>();
        builder.Services.AddScoped(_ => fixture.CreateDbContext());
        builder.Services.AddScoped(db => Service(db.GetRequiredService<MicroLimsDbContext>(), T0));
        builder.Services.AddControllers().AddApplicationPart(typeof(SavedReportsController).Assembly)
            .AddJsonOptions(opts => ApiJsonOptions.Configure(opts.JsonSerializerOptions));
        var app = builder.Build();
        app.UseMiddleware<ExceptionMiddleware>();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }

    private sealed record TestIdentity(int UserId, string[] Permissions);

    private sealed class NoErrorCapture : IErrorCaptureService
    {
        public Task CaptureAsync(ErrorCaptureRequest request, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        TestIdentity identity) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, identity.UserId.ToString()) };
            claims.AddRange(identity.Permissions.Select(p => new Claim("permission", p)));
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }
}
