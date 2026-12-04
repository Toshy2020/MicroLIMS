using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Labels;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RET-002")]
public class RetentionLocationPostgresTests
{
    private const string Password = "Correct-Horse-9";
    private readonly PostgresTestFixture _fixture;

    public RetentionLocationPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static string Unique(string prefix) =>
        $"{prefix}-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

    private async Task<(int DeptId, int SectionAId, int SectionBId, int UserAId, int UserBId, int EquipmentId)> SeedAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var dept = new DocumentDepartment { Name = Unique("Dept"), Code = Unique("D"), IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var secA = new DocumentSection { Name = "Retention Lab A", Code = Unique("SECA"), DepartmentId = dept.Id, IsActive = true };
        var secB = new DocumentSection { Name = "Retention Lab B", Code = Unique("SECB"), DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(secA, secB);
        await db.SaveChangesAsync();

        var role = new Role { Type = RoleType.SectionHead, Name = Unique("Head"), IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var userA = new User { FullName = "Head A", Username = Unique("ha").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = role.Id, IsActive = true };
        var userB = new User { FullName = "Head B", Username = Unique("hb").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = role.Id, IsActive = true };
        db.Users.AddRange(userA, userB);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = userA.Id, DepartmentId = dept.Id, SectionId = secA.Id },
            new UserOrgMembership { UserId = userB.Id, DepartmentId = dept.Id, SectionId = secB.Id });

        var eq = new EquipmentInventory
        {
            InstrumentType = "Stability/Retention Refrigerator",
            ManufacturerName = "Thermo",
            Code = Unique("EQ-RET"),
            Location = "Retention Room",
            Status = EquipmentOperationalStatus.InService,
            SectionId = secA.Id,
            CreatedByUserId = userA.Id
        };
        db.EquipmentInventories.Add(eq);
        await db.SaveChangesAsync();

        return (dept.Id, secA.Id, secB.Id, userA.Id, userB.Id, eq.Id);
    }

    [PostgresFact]
    public async Task Hierarchy_equipment_grid_label_section_scope_and_audit_triad()
    {
        var (_, secA, _, userA, userB, eqId) = await SeedAsync();

        StorageLocationDto room, box;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var svc = TestServiceFactory.StorageLocation(actDb);
            room = await svc.CreateAsync(new(Unique("RM"), "Retention Room 1", StorageLevel.Room, SectionId: secA), userA);

            // Unit with linked equipment
            var unit = await svc.CreateAsync(new(Unique("UN"), "Freezer 1", StorageLevel.Unit, ParentId: room.Id, EquipmentId: eqId), userA);
            // Skipping Shelf (Unit -> Box) is allowed
            box = await svc.CreateAsync(new(Unique("BX"), "Box A1", StorageLevel.Box, ParentId: unit.Id, GridRows: 8, GridColumns: 10, StorageCondition: "2–8 °C"), userA);

            // Invalid rules refused with message codes
            var eqOnRoom = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(new(Unique("BAD1"), "Bad Room", StorageLevel.Room, EquipmentId: eqId, SectionId: secA), userA));
            Assert.Equal(MessageCodes.RetentionLocationEquipmentOnlyUnit, eqOnRoom.Code);

            var gridOnShelf = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(new(Unique("BAD2"), "Bad Shelf", StorageLevel.Shelf, ParentId: unit.Id, GridRows: 5, GridColumns: 5), userA));
            Assert.Equal(MessageCodes.RetentionLocationGridOnlyBox, gridOnShelf.Code);

            var dupCode = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(new(room.Code, "Dup Room", StorageLevel.Room, SectionId: secA), userA));
            Assert.Equal(MessageCodes.RetentionLocationCodeDuplicate, dupCode.Code);

            var badHierarchy = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.CreateAsync(new(Unique("BAD3"), "Shelf Under Box", StorageLevel.Shelf, ParentId: box.Id), userA));
            Assert.Equal(MessageCodes.RetentionLocationHierarchyInvalid, badHierarchy.Code);
        }

        // Cross-section user cannot read or mutate
        await using (var crossDb = _fixture.CreateDbContext())
        {
            var svc = TestServiceFactory.StorageLocation(crossDb);
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => svc.GetByIdAsync(box.Id, userB));
            Assert.Equal(MessageCodes.RetentionAccessDenied, denied.Code);
        }

        // Fresh AsNoTracking assertion + B1 label data + audit logs
        await using (var assertDb = _fixture.CreateDbContext())
        {
            var stored = await assertDb.StorageLocations.AsNoTracking().SingleAsync(l => l.Id == box.Id);
            Assert.True(stored.IsActive);
            Assert.Equal(secA, stored.SectionId);

            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == "StorageLocation" && a.EntityId == box.Id.ToString())
                .ToListAsync();
            Assert.NotEmpty(audits);
            Assert.Equal("2–8 °C", stored.StorageCondition);
            await RetentionAuditAssert.CreatedAsync(assertDb, "StorageLocation", box.Id, userA, "StorageCondition", "2–8 °C");

            var ds = new LabelDataSource(assertDb, new UserSectionScopeService(assertDb), LabClock.Default);
            var label = await ds.FindByIdAsync(LabelEntityType.StorageLocation, box.Id, userA, CancellationToken.None);
            Assert.NotNull(label);
            Assert.Equal(box.Code, label!.Code);
            Assert.True(label.Usable);
        }
    }

    [PostgresFact]
    public async Task Deactivate_refused_while_any_not_disposed_sample_in_it_or_descendant_allowed_when_disposed()
    {
        var (_, secA, _, userA, _, _) = await SeedAsync();

        int roomId, boxId, retainedId;
        uint roomVersion;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var locSvc = TestServiceFactory.StorageLocation(arrangeDb);
            var room = await locSvc.CreateAsync(new(Unique("RM-D"), "Room Deact", StorageLevel.Room, SectionId: secA), userA);
            var box = await locSvc.CreateAsync(new(Unique("BX-D"), "Box Deact", StorageLevel.Box, ParentId: room.Id), userA);
            roomId = room.Id;
            boxId = box.Id;
            roomVersion = room.Version;

            var cause = new CauseOfTesting { Name = Unique("Routine"), IsActive = true };
            arrangeDb.CausesOfTesting.Add(cause);
            await arrangeDb.SaveChangesAsync();

            var sample = new Sample
            {
                ReferenceNumber = Unique("FP"),
                Category = SampleCategory.FinishedProduct,
                ControlNumber = Unique("C"),
                CauseOfTestingId = cause.Id,
                ReceivedByUserId = userA,
                Status = SampleStatus.Approved
            };
            sample.TestOrders.Add(new TestOrder { SectionId = secA, TestCode = "ASSAY", Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved });
            arrangeDb.Samples.Add(sample);
            await arrangeDb.SaveChangesAsync();

            var retained = await TestServiceFactory.RetainedSample(arrangeDb)
                .RegisterManualAsync(new(sample.Id, 20m, "g", LocationId: boxId), userA);
            retainedId = retained.Summary.Id;
        }

        // Rule 3.2 Answer #4: Out status in descendant refuses deactivation of ancestor room
        await using (var actDb = _fixture.CreateDbContext())
        {
            var custody = TestServiceFactory.Custody(actDb);
            var detail = await TestServiceFactory.RetainedSample(actDb).GetByIdAsync(retainedId, userA);
            await custody.MoveAsync(retainedId, RetainedSampleEventKind.TakenOut, new(), detail.Summary.Version, userA);

            var locSvc = TestServiceFactory.StorageLocation(actDb);
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                locSvc.DeactivateAsync(roomId, "Closing room", roomVersion, userA));
            Assert.Equal(MessageCodes.RetentionLocationCannotDeactivateInUse, refused.Code);
        }

        await using (var pending = _fixture.CreateDbContext())
        {
            var row = await pending.RetainedSamples.SingleAsync(r => r.Id == retainedId);
            row.Status = RetainedSampleStatus.DisposalRequested;
            await pending.SaveChangesAsync();
        }
        await using (var refuse = _fixture.CreateDbContext())
        {
            var failure = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.StorageLocation(refuse)
                .DeactivateAsync(roomId, "Closing room", roomVersion, userA));
            Assert.Equal(MessageCodes.RetentionLocationCannotDeactivateInUse, failure.Code);
        }

        // Simulate the future disposal workflow reaching its terminal state.
        await using (var disposeDb = _fixture.CreateDbContext())
        {
            var row = await disposeDb.RetainedSamples.SingleAsync(r => r.Id == retainedId);
            row.Status = RetainedSampleStatus.Disposed;
            await disposeDb.SaveChangesAsync();

            var locSvc = TestServiceFactory.StorageLocation(disposeDb);
            var deactivated = await locSvc.DeactivateAsync(roomId, "Empty room", roomVersion, userA);
            Assert.False(deactivated.IsActive);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var roomRow = await assertDb.StorageLocations.AsNoTracking().SingleAsync(l => l.Id == roomId);
            Assert.False(roomRow.IsActive);
            Assert.NotEqual(roomVersion, roomRow.Version);
            await RetentionAuditAssert.UpdatedAsync(assertDb, "StorageLocation", roomId, userA, "IsActive", true, false);
            await RetentionAuditAssert.CreatedAsync(assertDb, "StorageLocation", boxId, userA, "SectionId", secA);
        }
    }

    [PostgresFact]
    public async Task Wrong_section_is_refused_before_parent_validation_and_zero_versions_are_stale()
    {
        var (_, secA, secB, userA, userB, _) = await SeedAsync();
        StorageLocationDto room;
        await using (var arrange = _fixture.CreateDbContext())
            room = await TestServiceFactory.StorageLocation(arrange).CreateAsync(
                new(Unique("ROOM"), "Private room", StorageLevel.Room, SectionId: secA), userA);

        await using (var act = _fixture.CreateDbContext())
        {
            var locations = TestServiceFactory.StorageLocation(act);
            var child = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => locations.CreateAsync(
                new(Unique("CHILD"), "Invalid level", StorageLevel.Room, ParentId: room.Id, SectionId: secB), userB));
            Assert.Equal(MessageCodes.RetentionAccessDenied, child.Code);
            var update = new UpdateStorageLocationRequest(room.Code, "Changed");
            Assert.Equal(MessageCodes.RetentionAccessDenied, (await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                locations.UpdateAsync(room.Id, update, room.Version, userB))).Code);
            Assert.Equal(MessageCodes.RetentionAccessDenied, (await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                locations.DeactivateAsync(room.Id, "Attempt", room.Version, userB))).Code);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => locations.UpdateAsync(room.Id, update, 0, userA));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => locations.DeactivateAsync(room.Id, "Attempt", 0, userA));
        }
        await using var verify = _fixture.CreateDbContext();
        var stored = await verify.StorageLocations.AsNoTracking().SingleAsync(l => l.Id == room.Id);
        Assert.Equal(room.Version, stored.Version);
        Assert.Equal(room.Name, stored.Name);
        Assert.True(stored.IsActive);
        Assert.False(await verify.StorageLocations.AsNoTracking().AnyAsync(l => l.ParentId == room.Id));
        Assert.False(await verify.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == "StorageLocation" &&
            a.EntityId == room.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    public async Task Grid_requires_a_position_and_its_unique_index_releases_a_disposed_slot()
    {
        var (_, sec, _, actor, _, _) = await SeedAsync();
        int boxId, firstSampleId, secondSampleId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var box = await TestServiceFactory.StorageLocation(arrange).CreateAsync(
                new(Unique("GRID"), "Grid", StorageLevel.Box, GridRows: 3, GridColumns: 3, SectionId: sec), actor);
            boxId = box.Id;
            var cause = new CauseOfTesting { Name = Unique("Routine"), IsActive = true };
            arrange.CausesOfTesting.Add(cause);
            await arrange.SaveChangesAsync();
            var samples = Enumerable.Range(0, 2).Select(_ => new Sample
            {
                ReferenceNumber = Unique("S"), LabSectionId = sec, Category = SampleCategory.RawMaterial,
                CauseOfTestingId = cause.Id, ReceivedByUserId = actor, Status = SampleStatus.Approved
            }).ToArray();
            arrange.Samples.AddRange(samples);
            await arrange.SaveChangesAsync();
            (firstSampleId, secondSampleId) = (samples[0].Id, samples[1].Id);
        }

        int firstId;
        await using (var act = _fixture.CreateDbContext())
        {
            var register = TestServiceFactory.RetainedSample(act);
            var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => register.RegisterManualAsync(
                new(firstSampleId, 5, "g", boxId), actor));
            Assert.Equal(MessageCodes.RetentionPositionRequired, missing.Code);
            firstId = (await register.RegisterManualAsync(new(firstSampleId, 5, "g", boxId, "A1"), actor)).Summary.Id;
            var occupied = await Assert.ThrowsAsync<BusinessRuleException>(() => register.RegisterManualAsync(
                new(secondSampleId, 5, "g", boxId, "A1"), actor));
            Assert.Equal(MessageCodes.RetentionPositionOccupied, occupied.Code);
        }
        await using (var databaseWrite = _fixture.CreateDbContext())
        {
            databaseWrite.RetainedSamples.Add(new RetainedSample
            {
                Number = Unique("RS"), SampleId = secondSampleId, SectionId = sec, LocationId = boxId, Position = "A1",
                Status = RetainedSampleStatus.InStorage, InitialQuantity = 5, RemainingQuantity = 5, Unit = "g",
                CreatedByUserId = actor, CreatedAtUtc = LabClock.Default.UtcNow.UtcDateTime
            });
            var conflict = await Assert.ThrowsAsync<DbUpdateException>(() => databaseWrite.SaveChangesAsync());
            var pg = Assert.IsType<Npgsql.PostgresException>(conflict.InnerException);
            Assert.Equal(Npgsql.PostgresErrorCodes.UniqueViolation, pg.SqlState);
            Assert.Equal("IX_RetainedSamples_LocationId_Position", pg.ConstraintName);
        }
        await using (var disposed = _fixture.CreateDbContext())
        {
            var first = await disposed.RetainedSamples.SingleAsync(r => r.Id == firstId);
            first.Status = RetainedSampleStatus.Disposed;
            await disposed.SaveChangesAsync();
        }
        int secondId;
        await using (var act = _fixture.CreateDbContext())
            secondId = (await TestServiceFactory.RetainedSample(act)
                .RegisterManualAsync(new(secondSampleId, 5, "g", boxId, "A1"), actor)).Summary.Id;
        await using var verify = _fixture.CreateDbContext();
        var slot = await verify.RetainedSamples.AsNoTracking().Where(r => r.LocationId == boxId && r.Position == "A1").ToListAsync();
        Assert.Equal(2, slot.Count);
        Assert.Contains(slot, r => r.Id == firstId && r.Status == RetainedSampleStatus.Disposed);
        Assert.Contains(slot, r => r.Id == secondId && r.Status == RetainedSampleStatus.InStorage);
        await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", firstId, actor, "Position", "A1");
        await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", secondId, actor, "Position", "A1");
    }
}
