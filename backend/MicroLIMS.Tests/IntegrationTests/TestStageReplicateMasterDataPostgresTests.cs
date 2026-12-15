using System.Text.Json;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class TestStageReplicateMasterDataPostgresTests
{
    private static readonly DateTime FixedUtc = new(2026, 11, 15, 11, 0, 0, DateTimeKind.Utc);

    private readonly PostgresTestFixture _fixture;

    public TestStageReplicateMasterDataPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed record World(int SectionAId, int SectionBId, int HeadAId, int HeadBId, int TestDefId);

    private async Task<World> ArrangeWorldAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = _fixture.SeededUserId;

        var dept = new DocumentDepartment { Name = $"Rep Dept {tag}", Code = $"RD{tag}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var labA = new DocumentSection { Name = $"Rep Lab A {tag}", Code = $"RA{tag}", DepartmentId = dept.Id, IsActive = true };
        var labB = new DocumentSection { Name = $"Rep Lab B {tag}", Code = $"RB{tag}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(labA, labB);
        await db.SaveChangesAsync();

        var headRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
        var headA = new User { Username = $"repHeadA_{tag}", FullName = $"Rep Head A {tag}", RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        var headB = new User { Username = $"repHeadB_{tag}", FullName = $"Rep Head B {tag}", RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        db.Users.AddRange(headA, headB);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = headA.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = headB.Id, DepartmentId = dept.Id, SectionId = labB.Id });
        await db.SaveChangesAsync();

        var testDef = new TestDefinition
        {
            Code = $"REP-{tag}",
            DisplayName = $"Replicate Test {tag}",
            SectionId = labA.Id,
            WorkflowType = WorkflowType.Observation,
            EquationType = EquationType.None,
            IsActive = true
        };
        db.TestDefinitions.Add(testDef);
        await db.SaveChangesAsync();

        return new World(labA.Id, labB.Id, headA.Id, headB.Id, testDef.Id);
    }

    private static TestStageReplicateMasterDataService CreateService(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db));

    private static FixedTimeProvider FixedClock() =>
        new(new DateTimeOffset(FixedUtc, TimeSpan.Zero));

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-015")]
    public async Task CreateStageReplicate_EnforcesScopeMinimumAndUniqueRole_AndPersistsWithAudit()
    {
        var w = await ArrangeWorldAsync();

        // User outside the test's configurable section is refused.
        await using (var unauthDb = _fixture.CreateDbContext(FixedClock()))
        {
            unauthDb.CurrentUserId = w.HeadBId;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                CreateService(unauthDb).CreateTestDefinitionStageReplicateAsync(
                    w.HeadBId, w.TestDefId, new CreateTestDefinitionStageReplicateRequest(ProductionStageRole.Bulk, 2)));
        }

        // SampleReplicates < 1 is refused.
        await using (var zeroDb = _fixture.CreateDbContext(FixedClock()))
        {
            zeroDb.CurrentUserId = w.HeadAId;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(zeroDb).CreateTestDefinitionStageReplicateAsync(
                    w.HeadAId, w.TestDefId, new CreateTestDefinitionStageReplicateRequest(ProductionStageRole.Bulk, 0)));
            Assert.Equal(MessageCodes.TestDefinitionSampleReplicatesAtLeastOne, ex.Code);
        }

        int createdId;
        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            actDb.CurrentUserId = w.HeadAId;
            var created = Assert.IsType<TestDefinitionStageReplicateDto>(
                await CreateService(actDb).CreateTestDefinitionStageReplicateAsync(
                    w.HeadAId, w.TestDefId, new CreateTestDefinitionStageReplicateRequest(ProductionStageRole.Bulk, 3)));
            createdId = created.Id;
        }

        // Duplicate role on the same test definition is refused.
        await using (var dupDb = _fixture.CreateDbContext(FixedClock()))
        {
            dupDb.CurrentUserId = w.HeadAId;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(dupDb).CreateTestDefinitionStageReplicateAsync(
                    w.HeadAId, w.TestDefId, new CreateTestDefinitionStageReplicateRequest(ProductionStageRole.Bulk, 2)));
            Assert.Equal(MessageCodes.TestDefinitionStageReplicateRoleExists, ex.Code);
        }

        await using var assertDb = _fixture.CreateDbContext();
        var rows = await assertDb.TestDefinitionStageReplicates.AsNoTracking()
            .Where(r => r.TestDefinitionId == w.TestDefId)
            .ToListAsync();
        var persisted = Assert.Single(rows);
        Assert.Equal(createdId, persisted.Id);
        Assert.Equal(ProductionStageRole.Bulk, persisted.Role);
        Assert.Equal(3, persisted.SampleReplicates);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(TestDefinitionStageReplicate) && a.EntityId == createdId.ToString() && a.Action == "Create");
        Assert.Equal(w.HeadAId, audit.UserId);
        Assert.Equal(FixedUtc, audit.Timestamp);
        Assert.Equal(3, JsonDocument.Parse(audit.NewValue!).RootElement.GetProperty("SampleReplicates").GetInt32());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-015")]
    public async Task UpdateStageReplicate_EnforcesScopeStaleVersionAndMinimum_AndPersistsWithAudit()
    {
        var w = await ArrangeWorldAsync();
        int repId;
        uint originalVersion;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var rep = new TestDefinitionStageReplicate
            {
                TestDefinitionId = w.TestDefId,
                Role = ProductionStageRole.Bulk,
                SampleReplicates = 2
            };
            arrangeDb.TestDefinitionStageReplicates.Add(rep);
            await arrangeDb.SaveChangesAsync();
            repId = rep.Id;
            originalVersion = rep.Version;
        }

        // Out-of-scope user is refused.
        await using (var unauthDb = _fixture.CreateDbContext(FixedClock()))
        {
            unauthDb.CurrentUserId = w.HeadBId;
            unauthDb.ExpectedVersion = originalVersion;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                CreateService(unauthDb).UpdateTestDefinitionStageReplicateAsync(
                    w.HeadBId, w.TestDefId, repId, new UpdateTestDefinitionStageReplicateRequest(4)));
        }

        // Stale record version is refused by RecordVersion.EnsureCurrent.
        await using (var staleDb = _fixture.CreateDbContext(FixedClock()))
        {
            staleDb.CurrentUserId = w.HeadAId;
            staleDb.ExpectedVersion = originalVersion + 999;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                CreateService(staleDb).UpdateTestDefinitionStageReplicateAsync(
                    w.HeadAId, w.TestDefId, repId, new UpdateTestDefinitionStageReplicateRequest(4)));
        }

        // SampleReplicates < 1 is refused.
        await using (var zeroDb = _fixture.CreateDbContext(FixedClock()))
        {
            zeroDb.CurrentUserId = w.HeadAId;
            zeroDb.ExpectedVersion = originalVersion;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(zeroDb).UpdateTestDefinitionStageReplicateAsync(
                    w.HeadAId, w.TestDefId, repId, new UpdateTestDefinitionStageReplicateRequest(0)));
            Assert.Equal(MessageCodes.TestDefinitionSampleReplicatesAtLeastOne, ex.Code);
        }

        await using (var midAssertDb = _fixture.CreateDbContext())
        {
            var unchanged = await midAssertDb.TestDefinitionStageReplicates.AsNoTracking().SingleAsync(r => r.Id == repId);
            Assert.Equal(2, unchanged.SampleReplicates);
            Assert.False(await midAssertDb.AuditLogs.AsNoTracking().AnyAsync(
                a => a.EntityName == nameof(TestDefinitionStageReplicate) && a.EntityId == repId.ToString() && a.Action == "Update"));
        }

        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            actDb.CurrentUserId = w.HeadAId;
            actDb.ExpectedVersion = originalVersion;
            await CreateService(actDb).UpdateTestDefinitionStageReplicateAsync(
                w.HeadAId, w.TestDefId, repId, new UpdateTestDefinitionStageReplicateRequest(5));
        }

        await using var assertDb = _fixture.CreateDbContext();
        var persisted = await assertDb.TestDefinitionStageReplicates.AsNoTracking().SingleAsync(r => r.Id == repId);
        Assert.Equal(5, persisted.SampleReplicates);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(TestDefinitionStageReplicate) && a.EntityId == repId.ToString() && a.Action == "Update");
        Assert.Equal(w.HeadAId, audit.UserId);
        Assert.Equal(FixedUtc, audit.Timestamp);
        Assert.Equal(2, JsonDocument.Parse(audit.PreviousValue!).RootElement.GetProperty("SampleReplicates").GetInt32());
        Assert.Equal(5, JsonDocument.Parse(audit.NewValue!).RootElement.GetProperty("SampleReplicates").GetInt32());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MDM-015")]
    public async Task DeleteStageReplicate_EnforcesScope_RemovesRow_AndCapturesAudit()
    {
        var w = await ArrangeWorldAsync();
        int repId;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var rep = new TestDefinitionStageReplicate
            {
                TestDefinitionId = w.TestDefId,
                Role = ProductionStageRole.Finished,
                SampleReplicates = 2
            };
            arrangeDb.TestDefinitionStageReplicates.Add(rep);
            await arrangeDb.SaveChangesAsync();
            repId = rep.Id;
        }

        // Out-of-scope user is refused.
        await using (var unauthDb = _fixture.CreateDbContext(FixedClock()))
        {
            unauthDb.CurrentUserId = w.HeadBId;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                CreateService(unauthDb).DeleteTestDefinitionStageReplicateAsync(w.HeadBId, w.TestDefId, repId));
        }

        await using (var midAssertDb = _fixture.CreateDbContext())
        {
            Assert.True(await midAssertDb.TestDefinitionStageReplicates.AsNoTracking().AnyAsync(r => r.Id == repId));
        }

        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            actDb.CurrentUserId = w.HeadAId;
            await CreateService(actDb).DeleteTestDefinitionStageReplicateAsync(w.HeadAId, w.TestDefId, repId);
        }

        await using var assertDb = _fixture.CreateDbContext();
        Assert.False(await assertDb.TestDefinitionStageReplicates.AsNoTracking().AnyAsync(r => r.Id == repId));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(TestDefinitionStageReplicate) && a.EntityId == repId.ToString() && a.Action == "Delete");
        Assert.Equal(w.HeadAId, audit.UserId);
        Assert.Equal(FixedUtc, audit.Timestamp);
        Assert.Equal(2, JsonDocument.Parse(audit.PreviousValue!).RootElement.GetProperty("SampleReplicates").GetInt32());
    }
}
