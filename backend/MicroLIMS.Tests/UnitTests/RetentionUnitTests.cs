using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Labels;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class RetentionUnitTests
{
    [Theory]
    [Trait("Requirement", "FS-RET-002")]
    [InlineData("a1", 8, 10, "A1")]
    [InlineData(" Z30 ", 26, 30, "Z30")]
    [InlineData("b05", 4, 12, "B5")]
    [InlineData("A0", 8, 10, null)]
    [InlineData("C5", 2, 10, null)]
    [InlineData("A11", 8, 10, null)]
    [InlineData("", 8, 10, null)]
    public void Grid_position_normalization_enforces_bounds(string input, int rows, int cols, string? expected)
    {
        var actual = RetentionHelpers.NormalizeGridPosition(input, rows, cols);
        Assert.Equal(expected, actual);
    }

    [Fact]
    [Trait("Requirement", "FS-RET-004")]
    public void System_setting_RetainedSampleMaxOutHours_allows_empty()
    {
        var def = SystemSettingDefinitions.Get(SystemSettingKeys.RetainedSampleMaxOutHours);
        Assert.Equal(string.Empty, def.Normalize(string.Empty));
        Assert.Equal(string.Empty, def.Normalize("   "));
        Assert.Equal("24", def.Normalize("24"));
    }

    [Fact]
    [Trait("Requirement", "FS-RET-002")]
    [Trait("Requirement", "FS-RET-004")]
    public void Label_usability_and_navigation_support_retention_types()
    {
        Assert.Equal((true, null), LabelUsability.StorageLocation(true));
        Assert.Equal((false, "Inactive."), LabelUsability.StorageLocation(false));
        Assert.Equal((true, null), LabelUsability.RetainedSample(RetainedSampleStatus.InStorage));
        Assert.Equal((true, null), LabelUsability.RetainedSample(RetainedSampleStatus.Out));
        Assert.Equal((false, "Disposal requested."), LabelUsability.RetainedSample(RetainedSampleStatus.DisposalRequested));
        Assert.Equal((false, "Disposed."), LabelUsability.RetainedSample(RetainedSampleStatus.Disposed));

        Assert.Equal("/retention/locations?id=7", RecordNavigationTargets.ForLabelEntity(LabelEntityType.StorageLocation, 7));
        Assert.Equal("/retention/samples/12", RecordNavigationTargets.ForLabelEntity(LabelEntityType.RetainedSample, 12));
    }

    [Fact]
    [Trait("Requirement", "FS-RET-005")]
    public void Retention_end_date_uses_calendar_expiry_date_and_lab_local_receipt_date_in_west_of_utc_zone()
    {
        var nyClock = new LabClock(TimeProvider.System, LabClock.ResolveTimeZone("America/New_York"));
        var receivedAt = new DateTime(2026, 6, 15, 2, 0, 0, DateTimeKind.Utc); // 2026-06-14 22:00 EDT

        Assert.Equal(new DateOnly(2027, 6, 15),
            RetentionRuleService.CalculateEndDate(nyClock, RetentionBasis.MonthsAfterExpiry, 12,
                receivedAt, new DateTime(2026, 6, 15, 0, 0, 0, DateTimeKind.Utc)));
        Assert.Equal(new DateOnly(2026, 6, 30),
            RetentionRuleService.CalculateEndDate(nyClock, RetentionBasis.MonthsAfterExpiry, 1,
                receivedAt, new DateTime(2026, 5, 31, 0, 0, 0, DateTimeKind.Utc)));
        Assert.Null(
            RetentionRuleService.CalculateEndDate(nyClock, RetentionBasis.MonthsAfterExpiry, 12,
                receivedAt, null));
        Assert.Equal(new DateOnly(2026, 7, 14),
            RetentionRuleService.CalculateEndDate(nyClock, RetentionBasis.MonthsAfterReceipt, 1,
                receivedAt, null));
    }

    [Fact]
    [Trait("Requirement", "FS-RET-006")]
    public async Task Disposal_approval_fails_closed_when_requester_is_null()
    {
        var dbName = Guid.NewGuid().ToString("N");
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>().UseInMemoryDatabase(dbName).Options;
        int requestId;
        const int qaId = 200;

        await using (var arrange = new MicroLimsDbContext(options))
        {
            var perm = new Permission { Id = 1, Code = PermissionConstants.RetentionApproveDisposal, Description = "Approve" };
            var viewAll = new Permission { Id = 2, Code = PermissionConstants.SectionsViewAll, Description = "View all" };
            var qaRole = new Role { Id = 10, Type = RoleType.Qa, Name = "QA", IsActive = true };
            arrange.Permissions.AddRange(perm, viewAll);
            arrange.Roles.Add(qaRole);
            arrange.RolePermissions.AddRange(
                new RolePermission { RoleId = qaRole.Id, PermissionId = perm.Id },
                new RolePermission { RoleId = qaRole.Id, PermissionId = viewAll.Id });
            arrange.Users.AddRange(
                new User { Id = 100, FullName = "Creator", Username = "creator", RoleId = qaRole.Id, PasswordHash = "x", IsActive = true },
                new User { Id = qaId, FullName = "QA", Username = "qa", RoleId = qaRole.Id, PasswordHash = "x", IsActive = true });
            var req = new DisposalRequest
            {
                Number = "DR-2026-0001",
                SectionId = 1,
                CreatedByUserId = 100,
                Status = DisposalRequestStatus.Requested,
                RequestedByUserId = null
            };
            arrange.DisposalRequests.Add(req);
            await arrange.SaveChangesAsync();
            requestId = req.Id;
        }

        await using (var act = new MicroLimsDbContext(options))
        {
            var service = new DisposalService(act, new UserSectionScopeService(act), new PermissionService(act),
                LabClock.Default, new ElectronicSignatureService(act, TimeProvider.System),
                TestServiceFactory.Custody(act));
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                service.ApproveAsync(requestId, new("pw", "Approve"), 0, qaId));
            Assert.Equal(MessageCodes.RetentionDisposalSelfApproval, ex.Code);
        }

        await using (var verify = new MicroLimsDbContext(options))
        {
            var persisted = await verify.DisposalRequests.AsNoTracking().SingleAsync(r => r.Id == requestId);
            Assert.Equal(DisposalRequestStatus.Requested, persisted.Status);
            Assert.Null(persisted.ApprovedByUserId);
        }
    }

    [Fact]
    [Trait("Requirement", "FS-RET-006")]
    public void DisposalRequestDetailDto_exposes_server_signature_meanings()
    {
        var dto = new DisposalRequestDetailDto(
            new DisposalRequestSummaryDto(1, "DR-2026-0001", 2, DisposalRequestStatus.Draft, null, null, 1),
            [],
            []);

        Assert.Equal(ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.DisposalRequested)),
            dto.SignatureMeanings[nameof(SignatureMeaning.DisposalRequested)]);
        Assert.Equal(ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.DisposalApproved)),
            dto.SignatureMeanings[nameof(SignatureMeaning.DisposalApproved)]);
    }
}
