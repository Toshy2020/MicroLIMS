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
public sealed class EquipmentMasterDataPostgresTests
{
    private static readonly DateTime FixedUtc = new(2026, 11, 15, 10, 0, 0, DateTimeKind.Utc);

    private readonly PostgresTestFixture _fixture;

    public EquipmentMasterDataPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed record World(int SectionAId, int SectionBId, int HeadAId, int HeadBId, int DualHeadId);

    private async Task<World> ArrangeWorldAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        await using var db = _fixture.CreateDbContext();
        db.CurrentUserId = _fixture.SeededUserId;

        var dept = new DocumentDepartment { Name = $"EqMd Dept {tag}", Code = $"ED{tag}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var labA = new DocumentSection { Name = $"EqMd Lab A {tag}", Code = $"EA{tag}", DepartmentId = dept.Id, IsActive = true };
        var labB = new DocumentSection { Name = $"EqMd Lab B {tag}", Code = $"EB{tag}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(labA, labB);
        await db.SaveChangesAsync();

        var headRole = await db.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
        var headA = new User { Username = $"eqmdA_{tag}", FullName = $"EqMd Head A {tag}", RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        var headB = new User { Username = $"eqmdB_{tag}", FullName = $"EqMd Head B {tag}", RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        var dual = new User { Username = $"eqmdD_{tag}", FullName = $"EqMd Dual {tag}", RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        db.Users.AddRange(headA, headB, dual);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = headA.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = headB.Id, DepartmentId = dept.Id, SectionId = labB.Id },
            new UserOrgMembership { UserId = dual.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = dual.Id, DepartmentId = dept.Id, SectionId = labB.Id });
        await db.SaveChangesAsync();

        return new World(labA.Id, labB.Id, headA.Id, headB.Id, dual.Id);
    }

    private static EquipmentMasterDataService CreateService(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db));

    private static FixedTimeProvider FixedClock() =>
        new(new DateTimeOffset(FixedUtc, TimeSpan.Zero));

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-002")]
    public async Task CreateEquipment_TrimsFields_PersistsState_AndCapturesAudit()
    {
        var w = await ArrangeWorldAsync();
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var dueDate = FixedUtc.AddMonths(6);
        int createdId;

        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            var response = await CreateService(actDb).CreateEquipmentAsync(
                w.HeadAId,
                new CreateEquipmentRequest(
                    Name: $"  HPLC System {tag}  ",
                    Code: $"  HPLC-{tag}  ",
                    Type: EquipmentType.Hplc,
                    Location: "Chem Room 2",
                    SetPointTemperature: 25.5m,
                    CalibrationDueDate: dueDate,
                    Vendor: "  Agilent  ",
                    CdsSoftware: CdsSoftware.AgilentOpenLab,
                    ConnectionSettings: "{\"host\":\"10.0.0.5\"}",
                    SectionId: w.SectionAId));
            createdId = response.Id;
        }

        await using var assertDb = _fixture.CreateDbContext();
        var persisted = await assertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == createdId);
        Assert.Equal($"HPLC System {tag}", persisted.Name);
        Assert.Equal($"HPLC-{tag}", persisted.Code);
        Assert.Equal(EquipmentType.Hplc, persisted.Type);
        Assert.Equal("Chem Room 2", persisted.Location);
        Assert.Equal(25.5m, persisted.SetPointTemperature);
        Assert.Equal(dueDate, persisted.CalibrationDueDate);
        Assert.Equal("Agilent", persisted.Vendor);
        Assert.Equal(CdsSoftware.AgilentOpenLab, persisted.CdsSoftware);
        // jsonb normalises the text; compare the stored value, not its formatting.
        Assert.Equal("10.0.0.5", System.Text.Json.JsonDocument.Parse(persisted.ConnectionSettings!).RootElement.GetProperty("host").GetString());
        Assert.Equal(w.SectionAId, persisted.SectionId);

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Equipment) && a.EntityId == createdId.ToString() && a.Action == "Create");
        Assert.Equal(w.HeadAId, audit.UserId);
        Assert.Equal(FixedUtc, audit.Timestamp);
        Assert.Equal($"HPLC-{tag}", JsonDocument.Parse(audit.NewValue!).RootElement.GetProperty("Code").GetString());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-002")]
    public async Task CreateEquipment_EnforcesRequiredTrimmedUniqueCode_VendorLength_CdsRules_AndSectionScope()
    {
        var w = await ArrangeWorldAsync();
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var existingCode = $"EX-{tag}";
        int existingId;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var seeded = new Equipment
            {
                Name = $"Existing {tag}",
                Code = existingCode,
                Type = EquipmentType.Incubator,
                Location = "Lab A",
                SectionId = w.SectionAId
            };
            arrangeDb.Equipment.Add(seeded);
            await arrangeDb.SaveChangesAsync();
            existingId = seeded.Id;
        }

        async Task AssertRuleRefusalAsync(CreateEquipmentRequest req, string expectedCode)
        {
            await using var actDb = _fixture.CreateDbContext(FixedClock());
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(actDb).CreateEquipmentAsync(w.HeadAId, req));
            Assert.Equal(expectedCode, ex.Code);
        }

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest("   ", $"C1-{tag}", EquipmentType.Incubator, null, null, null, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigNameRequired);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"N2-{tag}", "   ", EquipmentType.Incubator, null, null, null, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigCodeRequired);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"Dup {tag}", $"  {existingCode}  ", EquipmentType.Incubator, null, null, null, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigCodeAlreadyExists);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"LongV {tag}", $"LV-{tag}", EquipmentType.Incubator, null, null, null,
                Vendor: new string('V', 101), SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigVendorTooLong);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"NoCdsH {tag}", $"NCH-{tag}", EquipmentType.Hplc, null, null, null,
                CdsSoftware: null, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigCdsSoftwareHplcRequired);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"NoCdsI {tag}", $"NCI-{tag}", EquipmentType.IcpOes, null, null, null,
                CdsSoftware: null, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigCdsSoftwareIcpOesRequired);

        await AssertRuleRefusalAsync(
            new CreateEquipmentRequest($"BadCds {tag}", $"BCD-{tag}", EquipmentType.Incubator, null, null, null,
                CdsSoftware: CdsSoftware.WatersEmpower3, SectionId: w.SectionAId),
            MessageCodes.EquipmentConfigCdsSoftwareOnlyHplcIcpOes);

        await using (var scopeDb = _fixture.CreateDbContext(FixedClock()))
        {
            var notMember = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(scopeDb).CreateEquipmentAsync(
                    w.HeadAId,
                    new CreateEquipmentRequest($"OtherSec {tag}", $"OS-{tag}", EquipmentType.Incubator, null, null, null,
                        SectionId: w.SectionBId)));
            Assert.Equal(MessageCodes.UserNotMemberOfSelectedSection, notMember.Code);
        }

        int icpId;
        await using (var icpDb = _fixture.CreateDbContext(FixedClock()))
        {
            var created = await CreateService(icpDb).CreateEquipmentAsync(
                w.HeadAId,
                new CreateEquipmentRequest($"ICP {tag}", $"ICP-{tag}", EquipmentType.IcpOes, "Chem Lab", null, null,
                    Vendor: new string('P', 100), CdsSoftware: CdsSoftware.PerkinElmerSyngistix, SectionId: w.SectionAId));
            icpId = created.Id;
        }

        await using var assertDb = _fixture.CreateDbContext();
        var idsInSectionA = await assertDb.Equipment.AsNoTracking()
            .Where(e => e.SectionId == w.SectionAId)
            .Select(e => e.Id)
            .OrderBy(id => id)
            .ToListAsync();
        Assert.Equal(new[] { existingId, icpId }.OrderBy(id => id).ToArray(), idsInSectionA);
        Assert.False(await assertDb.Equipment.AsNoTracking().AnyAsync(e => e.SectionId == w.SectionBId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-002")]
    public async Task UpdateEquipment_EnforcesWriteAccess_StaleVersion_AndValidation_ThenPersistsAndAuditsWithoutSetPointHistory()
    {
        var w = await ArrangeWorldAsync();
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var originalCode = $"UPD-OLD-{tag}";
        var otherCode = $"UPD-OTH-{tag}";
        var originalDue = FixedUtc.AddDays(30);
        var updatedDue = FixedUtc.AddDays(180);
        int eqId;
        uint originalVersion;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var target = new Equipment
            {
                Name = $"Target {tag}",
                Code = originalCode,
                Type = EquipmentType.Incubator,
                Location = "Lab A",
                SetPointTemperature = 32.5m,
                CalibrationDueDate = originalDue,
                SectionId = w.SectionAId
            };
            var other = new Equipment
            {
                Name = $"Other {tag}",
                Code = otherCode,
                Type = EquipmentType.Autoclave,
                Location = "Lab A",
                SectionId = w.SectionAId
            };
            arrangeDb.Equipment.AddRange(target, other);
            await arrangeDb.SaveChangesAsync();
            eqId = target.Id;
            originalVersion = target.Version;
        }

        // Caller outside section A is refused write access.
        await using (var unauthDb = _fixture.CreateDbContext(FixedClock()))
        {
            unauthDb.ExpectedVersion = originalVersion;
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                CreateService(unauthDb).UpdateEquipmentAsync(
                    w.HeadBId, eqId,
                    new UpdateEquipmentRequest("Changed", originalCode, EquipmentType.Incubator, "Lab A", 35m, updatedDue)));
        }

        // Stale record version is refused by RecordVersion.EnsureCurrent.
        await using (var staleDb = _fixture.CreateDbContext(FixedClock()))
        {
            staleDb.ExpectedVersion = originalVersion + 999;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                CreateService(staleDb).UpdateEquipmentAsync(
                    w.HeadAId, eqId,
                    new UpdateEquipmentRequest("Changed", originalCode, EquipmentType.Incubator, "Lab A", 35m, updatedDue)));
        }

        // Moving to a section the caller cannot configure is refused.
        await using (var moveRefusedDb = _fixture.CreateDbContext(FixedClock()))
        {
            moveRefusedDb.ExpectedVersion = originalVersion;
            var notMember = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(moveRefusedDb).UpdateEquipmentAsync(
                    w.HeadAId, eqId,
                    new UpdateEquipmentRequest("Changed", originalCode, EquipmentType.Incubator, "Lab B", 35m, updatedDue,
                        SectionId: w.SectionBId)));
            Assert.Equal(MessageCodes.UserNotMemberOfSelectedSection, notMember.Code);
        }

        // Duplicate code, missing CDS for HPLC, and vendor > 100 chars are refused.
        await using (var dupDb = _fixture.CreateDbContext(FixedClock()))
        {
            dupDb.ExpectedVersion = originalVersion;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(dupDb).UpdateEquipmentAsync(
                    w.HeadAId, eqId,
                    new UpdateEquipmentRequest("Changed", $" {otherCode} ", EquipmentType.Incubator, "Lab A", 35m, updatedDue)));
            Assert.Equal(MessageCodes.EquipmentConfigCodeAlreadyExists, ex.Code);
        }

        await using (var cdsDb = _fixture.CreateDbContext(FixedClock()))
        {
            cdsDb.ExpectedVersion = originalVersion;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(cdsDb).UpdateEquipmentAsync(
                    w.HeadAId, eqId,
                    new UpdateEquipmentRequest("Changed", originalCode, EquipmentType.Hplc, "Lab A", 35m, updatedDue,
                        CdsSoftware: null)));
            Assert.Equal(MessageCodes.EquipmentConfigCdsSoftwareHplcRequired, ex.Code);
        }

        await using (var vendorDb = _fixture.CreateDbContext(FixedClock()))
        {
            vendorDb.ExpectedVersion = originalVersion;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CreateService(vendorDb).UpdateEquipmentAsync(
                    w.HeadAId, eqId,
                    new UpdateEquipmentRequest("Changed", originalCode, EquipmentType.Incubator, "Lab A", 35m, updatedDue,
                        Vendor: new string('W', 101))));
            Assert.Equal(MessageCodes.EquipmentConfigVendorTooLong, ex.Code);
        }

        await using (var midAssertDb = _fixture.CreateDbContext())
        {
            var unchanged = await midAssertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == eqId);
            Assert.Equal(originalCode, unchanged.Code);
            Assert.Equal(w.SectionAId, unchanged.SectionId);
            Assert.False(await midAssertDb.AuditLogs.AsNoTracking().AnyAsync(
                a => a.EntityName == nameof(Equipment) && a.EntityId == eqId.ToString() && a.Action == "Update"));
        }

        // Valid update by a user who can write to both sections trims fields, moves section, overwrites set point & due date, and audits.
        var newCode = $"UPD-NEW-{tag}";
        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            actDb.ExpectedVersion = originalVersion;
            await CreateService(actDb).UpdateEquipmentAsync(
                w.DualHeadId, eqId,
                new UpdateEquipmentRequest(
                    Name: $"  Updated HPLC {tag}  ",
                    Code: $"  {newCode}  ",
                    Type: EquipmentType.Hplc,
                    Location: "Lab B Bench 3",
                    SetPointTemperature: 40.0m,
                    CalibrationDueDate: updatedDue,
                    Vendor: "  Waters  ",
                    CdsSoftware: CdsSoftware.WatersEmpower3,
                    ConnectionSettings: "{\"port\":8443}",
                    SectionId: w.SectionBId));
        }

        await using var assertDb = _fixture.CreateDbContext();
        var persisted = await assertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == eqId);
        Assert.Equal($"Updated HPLC {tag}", persisted.Name);
        Assert.Equal(newCode, persisted.Code);
        Assert.Equal(EquipmentType.Hplc, persisted.Type);
        Assert.Equal("Lab B Bench 3", persisted.Location);
        Assert.Equal(40.0m, persisted.SetPointTemperature);
        Assert.Equal(updatedDue, persisted.CalibrationDueDate);
        Assert.Equal("Waters", persisted.Vendor);
        Assert.Equal(CdsSoftware.WatersEmpower3, persisted.CdsSoftware);
        Assert.Equal(8443, JsonDocument.Parse(persisted.ConnectionSettings!).RootElement.GetProperty("port").GetInt32());
        Assert.Equal(w.SectionBId, persisted.SectionId);

        Assert.False(await assertDb.IncubatorSetPointHistories.AsNoTracking().AnyAsync(h => h.EquipmentId == eqId));

        var audit = await assertDb.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityName == nameof(Equipment) && a.EntityId == eqId.ToString() && a.Action == "Update");
        Assert.Equal(w.DualHeadId, audit.UserId);
        Assert.Equal(FixedUtc, audit.Timestamp);
        Assert.Equal(originalCode, JsonDocument.Parse(audit.PreviousValue!).RootElement.GetProperty("Code").GetString());
        Assert.Equal(newCode, JsonDocument.Parse(audit.NewValue!).RootElement.GetProperty("Code").GetString());
    }
}
