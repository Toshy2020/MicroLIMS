using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

public class ElectronicSignatureTests
{
    private const string CorrectPassword = "Correct-Horse-1!";
    private const string WrongPassword = "Wrong-Horse-1!";

    private static MicroLimsDbContext NewDb()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new MicroLimsDbContext(options);
    }

    private static async Task<User> SeedUser(MicroLimsDbContext db, RoleType roleType = RoleType.Reviewer)
    {
        var role = new Role { Type = roleType, Name = roleType.ToString() };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var user = new User { FullName = "Jane Reviewer", Username = "jane", RoleId = role.Id, PasswordHash = TestPasswords.Hash(CorrectPassword) };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user;
    }

    [Fact]
    [Trait("Requirement", "FS-SIG-001")]
    public async Task SignAsync_WrongPassword_ThrowsAndWritesNoSignature()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var service = new ElectronicSignatureService(db);

        var ex = await Assert.ThrowsAsync<SignatureVerificationException>(() =>
            service.SignAsync(user.Id, WrongPassword, SignatureMeaning.Reviewed, "TestOrder", 1, "comment", "127.0.0.1"));

        Assert.Equal("Password verification failed. The signature was not applied.", ex.Message);
        Assert.Empty(db.ElectronicSignatures);
    }

    [Fact]
    [Trait("Requirement", "FS-SIG-001")]
    public async Task SignAsync_CorrectPassword_QueuesSignatureWithSnapshot()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var service = new ElectronicSignatureService(db);

        var signature = await service.SignAsync(user.Id, CorrectPassword, SignatureMeaning.Approved, "TestOrder", 1, "looks good", "127.0.0.1");
        await db.SaveChangesAsync();

        var stored = await db.ElectronicSignatures.SingleAsync();
        Assert.Equal(user.FullName, stored.UserFullNameSnapshot);
        Assert.Equal(user.Username, stored.UsernameSnapshot);
        Assert.Equal("Reviewer", stored.RoleSnapshot);
        Assert.Equal(SignatureMeaning.Approved, stored.MeaningOfSignature);
        Assert.Equal("looks good", stored.Comment);
        Assert.Equal(signature.Id, stored.Id);
    }

    // The type snapshot is what history was written with; the name is what
    // the signer's role was called at the moment of signing.
    [Fact]
    public async Task SignAsync_SnapshotsTheRoleNameAlongsideTheRoleType()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var service = new ElectronicSignatureService(db);

        await service.SignAsync(user.Id, CorrectPassword, SignatureMeaning.Approved, "TestOrder", 1, null, null);
        await db.SaveChangesAsync();

        var stored = await db.ElectronicSignatures.SingleAsync();
        Assert.Equal("Reviewer", stored.RoleSnapshot);
        Assert.Equal("Reviewer", stored.RoleNameSnapshot);

        // Renaming the role afterwards leaves the signed record as it was.
        db.Roles.Single().Name = "Quality Lead";
        await db.SaveChangesAsync();
        Assert.Equal("Reviewer", (await db.ElectronicSignatures.SingleAsync()).RoleNameSnapshot);
    }

    [Fact]
    [Trait("Requirement", "FS-SIG-001")]
    public async Task SignAsync_UsesTheCustomRoleNameNotTheBaseType()
    {
        await using var db = NewDb();
        var user = await SeedUser(db, RoleType.Analyst);
        db.Roles.Single().Name = "Senior Microbiologist";
        await db.SaveChangesAsync();
        var service = new ElectronicSignatureService(db);

        await service.SignAsync(user.Id, CorrectPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null);
        await db.SaveChangesAsync();

        var trail = await service.GetTrailAsync("TestOrder", 1);
        var stored = await db.ElectronicSignatures.SingleAsync();
        Assert.Equal("Analyst", stored.RoleSnapshot);
        Assert.Equal("Senior Microbiologist", stored.RoleNameSnapshot);
        Assert.Equal("Senior Microbiologist", Assert.Single(trail).Role);
    }

    // Rows signed before RoleNameSnapshot existed have only the type.
    [Fact]
    [Trait("Requirement", "FS-SIG-004")]
    public async Task GetTrailAsync_FallsBackToTheRoleTypeForRowsWithoutARoleName()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        db.ElectronicSignatures.Add(new ElectronicSignature
        {
            UserId = user.Id, UserFullNameSnapshot = "Old Signer", UsernameSnapshot = "old",
            RoleSnapshot = "SectionHead", RoleNameSnapshot = null,
            MeaningOfSignature = SignatureMeaning.Approved, EntityType = "TestOrder", EntityId = 9
        });
        await db.SaveChangesAsync();

        var trail = await new ElectronicSignatureService(db).GetTrailAsync("TestOrder", 9);

        Assert.Equal("SectionHead", Assert.Single(trail).Role);
    }

    [Fact]
    [Trait("Requirement", "FS-SIG-002")]
    public async Task SignAsync_WrongPassword_DoesNotIncrementFailedLoginAttemptsOrLockAccount()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var service = new ElectronicSignatureService(db);

        for (var i = 0; i < 10; i++)
        {
            await Assert.ThrowsAnyAsync<InvalidOperationException>(() =>
                service.SignAsync(user.Id, WrongPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null));
        }

        var reloaded = await db.Users.FirstAsync(u => u.Id == user.Id);
        Assert.Equal(0, reloaded.FailedLoginAttempts);
        Assert.False(reloaded.IsLockedAt(DateTime.UtcNow));
        Assert.Null(reloaded.LockedUntil);
    }

    // Signature failures never lock the account, so the service throttles
    // them itself: after MaxFailedAttempts in the window even the CORRECT
    // password is refused - it is not checked at all - which is what stops
    // a signed-in session being used to guess the password.
    [Fact]
    [Trait("Requirement", "FS-SIG-002")]
    public async Task SignAsync_AfterMaxFailedAttempts_RefusesEvenTheCorrectPassword_WithoutLockingTheAccount()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var service = new ElectronicSignatureService(db);

        for (var i = 0; i < ElectronicSignatureService.MaxFailedAttempts; i++)
        {
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                service.SignAsync(user.Id, WrongPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null));
        }

        var ex = await Assert.ThrowsAsync<SignatureVerificationException>(() =>
            service.SignAsync(user.Id, CorrectPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null));
        Assert.Contains("Too many failed signature attempts", ex.Message);

        Assert.Empty(db.ElectronicSignatures.Local);
        Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action == "SignatureThrottled" && a.UserId == user.Id));

        var reloaded = await db.Users.AsNoTracking().FirstAsync(u => u.Id == user.Id);
        Assert.Equal(0, reloaded.FailedLoginAttempts);
        Assert.False(reloaded.IsLockedAt(DateTime.UtcNow));
    }

    [Fact]
    [Trait("Requirement", "FS-SIG-002")]
    public async Task SignAsync_FailuresOutsideTheWindow_DoNotCount()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        var old = DateTime.UtcNow - ElectronicSignatureService.FailedAttemptWindow - TimeSpan.FromMinutes(1);
        for (var i = 0; i < ElectronicSignatureService.MaxFailedAttempts; i++)
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "ElectronicSignature", EntityId = "TestOrder:1", Action = "SignatureFailed",
                UserId = user.Id, Timestamp = old
            });
        }
        await db.SaveChangesAsync();

        var signature = await new ElectronicSignatureService(db)
            .SignAsync(user.Id, CorrectPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null);

        Assert.Equal(user.Id, signature.UserId);
    }

    [Fact]
    public async Task SignAsync_AnotherUsersFailures_DoNotThrottleThisUser()
    {
        await using var db = NewDb();
        var user = await SeedUser(db);
        for (var i = 0; i < ElectronicSignatureService.MaxFailedAttempts; i++)
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "ElectronicSignature", EntityId = "TestOrder:1", Action = "SignatureFailed",
                UserId = user.Id + 1000
            });
        }
        await db.SaveChangesAsync();

        var signature = await new ElectronicSignatureService(db)
            .SignAsync(user.Id, CorrectPassword, SignatureMeaning.Reviewed, "TestOrder", 1, null, null);

        Assert.Equal(user.Id, signature.UserId);
    }
}
