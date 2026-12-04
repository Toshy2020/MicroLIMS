using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;

namespace MicroLIMS.Tests.IntegrationTests;

internal sealed record RetentionDisposalScenario(int Section, int OtherSection, int Head, int Qa, int Outsider, int Item, int Cause)
{
    internal const string Password = "Correct-Horse-9";
    internal const string Batch = "AB-123";
    internal static readonly DateTimeOffset Now = new(2026, 12, 31, 23, 0, 0, TimeSpan.Zero);
    internal static readonly FixedTimeProvider Time = new(Now);
    internal static readonly LabClock Clock = new(Time, LabClock.Default.LabTimeZone);

    internal static DisposalService Disposal(MicroLimsDbContext db) => new(db, new UserSectionScopeService(db),
        new PermissionService(db), Clock, new ElectronicSignatureService(db, Time), TestServiceFactory.Custody(db, Time));

    internal static RetentionRuleService Rules(MicroLimsDbContext db) => new(db, new UserSectionScopeService(db),
        new PermissionService(db), Clock);

    internal static string Unique(string prefix) => $"{prefix}-{Guid.NewGuid():N}"[..(prefix.Length + 13)];

    internal static async Task<RetentionDisposalScenario> SeedAsync(PostgresTestFixture fixture)
    {
        await using var db = fixture.CreateDbContext();
        var section = new DocumentSection { DepartmentId = fixture.SeededDepartmentId, Code = Unique("RL"), Name = Unique("Retention"), IsActive = true };
        var otherSection = new DocumentSection { DepartmentId = fixture.SeededDepartmentId, Code = Unique("RO"), Name = Unique("Other retention"), IsActive = true };
        var item = new Item { Code = Unique("RI"), Name = "Retention item", Category = SampleCategory.FinishedProduct, IsActive = true };
        var cause = new CauseOfTesting { Name = Unique("Routine"), IsActive = true };
        db.AddRange(section, otherSection, item, cause);
        await db.SaveChangesAsync();
        var managerRole = await AddRoleAsync(db, RoleType.SectionHead, PermissionConstants.RetentionView,
            PermissionConstants.RetentionManage, PermissionConstants.RetentionMove);
        // Real QA shape: Sections.ViewAll and no laboratory membership (excludes AccessReviewSign so shared DB access review tests stay unaffected).
        var qaRole = await AddRoleAsync(db, RoleType.Qa,
            PermissionConstants.QaGrants.Where(c => c != PermissionConstants.AccessReviewSign).ToArray());
        var head = await AddUserAsync(db, managerRole, section);
        var qa = await AddUserAsync(db, qaRole, section: null);
        var outsider = await AddUserAsync(db, managerRole, otherSection);
        return new(section.Id, otherSection.Id, head.Id, qa.Id, outsider.Id, item.Id, cause.Id);
    }

    internal async Task<int> AddSampleAsync(PostgresTestFixture fixture, DateTime? expiry = null, int? section = null)
    {
        await using var db = fixture.CreateDbContext();
        var sample = new Sample
        {
            ReferenceNumber = Unique("FP"), ControlNumber = Unique("RC"), Category = SampleCategory.FinishedProduct,
            ItemId = Item, BatchNumber = Batch, LabSectionId = section ?? Section,
            CauseOfTestingId = Cause, ReceivedByUserId = Head, Status = SampleStatus.Approved,
            // 30 Jan UTC is 31 Jan at the laboratory.
            ReceivedAt = new DateTime(2026, 1, 30, 23, 0, 0, DateTimeKind.Utc), ExpDate = expiry
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        return sample.Id;
    }

    internal async Task<RetainedSampleSummaryDto> RegisterAsync(PostgresTestFixture fixture, int sampleId,
        int? section = null, int? box = null, string? position = null)
    {
        await using var db = fixture.CreateDbContext(Time);
        return (await TestServiceFactory.RetainedSample(db, Time).RegisterManualAsync(
            new(sampleId, 5, "g", box, position, section ?? Section), section == OtherSection ? Outsider : Head)).Summary;
    }

    internal static async Task<int> AddSectionHeadAsync(PostgresTestFixture fixture, int sectionId)
    {
        await using var db = fixture.CreateDbContext();
        var section = await db.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == sectionId);
        var role = await AddRoleAsync(db, RoleType.SectionHead, PermissionConstants.RetentionView,
            PermissionConstants.RetentionManage, PermissionConstants.RetentionMove);
        return (await AddUserAsync(db, role, section)).Id;
    }

    internal static async Task<int> AddQaWithoutViewAllAsync(PostgresTestFixture fixture)
    {
        await using var db = fixture.CreateDbContext();
        var role = await AddRoleAsync(db, RoleType.Qa, PermissionConstants.RetentionView, PermissionConstants.RetentionApproveDisposal);
        return (await AddUserAsync(db, role, section: null)).Id;
    }

    private static async Task<Role> AddRoleAsync(MicroLimsDbContext db, RoleType type, params string[] codes)
    {
        var role = new Role { Type = type, Name = Unique(type.ToString()), IsActive = true };
        db.Roles.Add(role);
        var permissions = await db.Permissions.AsNoTracking().Where(p => codes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        db.RolePermissions.AddRange(permissions.Select(id => new RolePermission { Role = role, PermissionId = id }));
        await db.SaveChangesAsync();
        return role;
    }

    private static async Task<User> AddUserAsync(MicroLimsDbContext db, Role role, DocumentSection? section)
    {
        var user = new User
        {
            FullName = Unique("Retention user"), Username = Unique("ret"), RoleId = role.Id,
            PasswordHash = TestPasswords.Hash(Password), IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        if (section is not null)
        {
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = section.DepartmentId, SectionId = section.Id });
            await db.SaveChangesAsync();
        }
        return user;
    }
}
