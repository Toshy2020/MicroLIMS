using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.SystemSettings;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RET-004")]
public class RetentionCustodyPostgresTests
{
    private const string Password = "Correct-Horse-9";
    private readonly PostgresTestFixture _fixture;

    public RetentionCustodyPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static string Unique(string prefix) =>
        $"{prefix}-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

    private sealed record World(int SectionId, int UserId, int UnitEqId, int BoxId, int SampleId, int RetainedId, string SampleRef, string RetainedNumber, string BoxCode, int OosId);

    private async Task<World> SeedAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var dept = new DocumentDepartment { Name = Unique("QC"), Code = Unique("QCD"), IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var sec = new DocumentSection { Name = "Retention Lab", Code = Unique("SECR"), DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.Add(sec);
        await db.SaveChangesAsync();

        var role = new Role { Type = RoleType.SectionHead, Name = Unique("Head"), IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();

        var user = new User { FullName = "Custodian", Username = Unique("cu").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = role.Id, IsActive = true };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = dept.Id, SectionId = sec.Id });

        var eq = new EquipmentInventory
        {
            InstrumentType = "Cabinet",
            ManufacturerName = "Memmert",
            Code = Unique("EQ-C"),
            Location = "Lab",
            Status = EquipmentOperationalStatus.InService,
            SectionId = sec.Id,
            CreatedByUserId = user.Id
        };
        db.EquipmentInventories.Add(eq);

        var cause = new CauseOfTesting { Name = Unique("Routine"), IsActive = true };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();

        var locSvc = TestServiceFactory.StorageLocation(db);
        var room = await locSvc.CreateAsync(new(Unique("RM"), "Room", StorageLevel.Room, SectionId: sec.Id), user.Id);
        var unit = await locSvc.CreateAsync(new(Unique("UN"), "Cabinet", StorageLevel.Unit, ParentId: room.Id, EquipmentId: eq.Id), user.Id);
        var box = await locSvc.CreateAsync(new(Unique("BX"), "Box", StorageLevel.Box, ParentId: unit.Id, GridRows: 4, GridColumns: 4), user.Id);

        var sample = new Sample
        {
            ReferenceNumber = Unique("FP"),
            Category = SampleCategory.FinishedProduct,
            ControlNumber = Unique("CT"),
            CauseOfTestingId = cause.Id,
            ReceivedByUserId = user.Id,
            Status = SampleStatus.Approved
        };
        sample.TestOrders.Add(new TestOrder { SectionId = sec.Id, TestCode = "ASSAY", Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved });
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        var reg = await TestServiceFactory.RetainedSample(db).RegisterManualAsync(new(sample.Id, 100m, "g"), user.Id);

        var oos = new OosInvestigation
        {
            Number = Unique("OOS"),
            Kind = OosInvestigationKind.Oos,
            Status = OosInvestigationStatus.PhaseOne,
            SampleId = sample.Id,
            SectionId = sec.Id,
            OpenedAtUtc = LabClock.Default.UtcNow.UtcDateTime,
            OpenedByUserId = user.Id,
            TemplateSnapshotJson = "{}"
        };
        db.OosInvestigations.Add(oos);
        await db.SaveChangesAsync();

        return new World(sec.Id, user.Id, eq.Id, box.Id, sample.Id, reg.Summary.Id, sample.ReferenceNumber, reg.Summary.Number, box.Code, oos.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RET-002")]
    public async Task PutAway_TakeOut_Return_Withdraw_Correct_and_ScanResolve()
    {
        var w = await SeedAsync();
        int wrongKindId, otherSampleOosId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var original = await arrange.Samples.AsNoTracking().SingleAsync(s => s.Id == w.SampleId);
            var otherSample = new Sample
            {
                ReferenceNumber = w.BoxCode, LabSectionId = w.SectionId, Category = original.Category,
                CauseOfTestingId = original.CauseOfTestingId, ReceivedByUserId = w.UserId, Status = SampleStatus.Approved
            };
            arrange.Samples.Add(otherSample);
            await arrange.SaveChangesAsync();
            OosInvestigation Investigation(int sampleId, OosInvestigationKind kind) => new()
            {
                Number = Unique("INV"), Kind = kind, Status = OosInvestigationStatus.PhaseOne,
                SampleId = sampleId, SectionId = w.SectionId, OpenedByUserId = w.UserId,
                OpenedAtUtc = LabClock.Default.UtcNow.UtcDateTime, TemplateSnapshotJson = "{}"
            };
            var wrongKind = Investigation(w.SampleId, OosInvestigationKind.Excursion);
            var otherInvestigation = Investigation(otherSample.Id, OosInvestigationKind.Oos);
            arrange.OosInvestigations.AddRange(wrongKind, otherInvestigation);
            await arrange.SaveChangesAsync();
            (wrongKindId, otherSampleOosId) = (wrongKind.Id, otherInvestigation.Id);
        }

        await using (var actDb = _fixture.CreateDbContext())
        {
            var custody = TestServiceFactory.Custody(actDb);
            var reg = await TestServiceFactory.RetainedSample(actDb).GetByIdAsync(w.RetainedId, w.UserId);

            // PutAway into gridded box A1
            var placed = await custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.PutAway, new(w.BoxId, "a1", "Initial placement"), reg.Summary.Version, w.UserId);
            Assert.Equal("A1", placed.Summary.Position);
            Assert.Equal(RetainedSampleStatus.InStorage, placed.Summary.Status);

            // Out-of-bounds rejected
            var oob = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.PutAway, new(w.BoxId, "Z9"), placed.Summary.Version, w.UserId));
            Assert.Equal(MessageCodes.RetentionPositionOutOfBounds, oob.Code);

            // TakeOut & Return
            var taken = await custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.TakenOut, new(Reason: "For visual inspection"), placed.Summary.Version, w.UserId);
            Assert.Equal(RetainedSampleStatus.Out, taken.Summary.Status);
            Assert.NotNull(taken.Summary.LastCheckedOutAtUtc);

            var outError = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.PutAway, new(w.BoxId, "A1"), taken.Summary.Version, w.UserId));
            Assert.Equal(MessageCodes.RetentionNotInStorage, outError.Code);

            var returned = await custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.Returned, new(), taken.Summary.Version, w.UserId);
            Assert.Equal(RetainedSampleStatus.InStorage, returned.Summary.Status);
            Assert.Null(returned.Summary.LastCheckedOutAtUtc);

            Assert.Equal(MessageCodes.RetentionOosNotFound, (await Assert.ThrowsAsync<NotFoundException>(() =>
                custody.WithdrawAsync(w.RetainedId, new(5, "Wrong investigation kind", wrongKindId), returned.Summary.Version, w.UserId))).Code);
            Assert.Equal(MessageCodes.RetentionOosSampleMismatch, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                custody.WithdrawAsync(w.RetainedId, new(5, "Wrong sample", otherSampleOosId), returned.Summary.Version, w.UserId))).Code);

            // Rule 3.2 Answer #3: Withdraw with matching Kind=Oos & SampleId succeeds regardless of OOS status
            var withdrawn = await custody.WithdrawAsync(w.RetainedId, new(30m, "OOS investigation testing", w.OosId), returned.Summary.Version, w.UserId);
            Assert.Equal(70m, withdrawn.Summary.RemainingQuantity);

            // Correct appends Corrected event without mutating prior events
            var corrected = await custody.CorrectAsync(w.RetainedId, new(72m, "Balance re-tare", withdrawn.Events[^1].Id), withdrawn.Summary.Version, w.UserId);
            Assert.Equal(72m, corrected.Summary.RemainingQuantity);
            Assert.Equal(RetainedSampleEventKind.Corrected, corrected.Events[^1].Kind);

            // Scan resolve accepts RS and LOC, rejects ordinary Sample
            var rsScan = await custody.ResolveScanAsync($"RS:{w.RetainedNumber}", w.UserId);
            Assert.Equal(LabelEntityType.RetainedSample, rsScan.EntityType);

            var locScan = await custody.ResolveScanAsync($"LOC:{w.BoxCode}", w.UserId);
            Assert.Equal(LabelEntityType.StorageLocation, locScan.EntityType);

            var sampleScanEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                custody.ResolveScanAsync($"S:{w.SampleRef}", w.UserId));
            Assert.Equal(MessageCodes.RetentionScanNotRetentionEntity, sampleScanEx.Code);
            var unknown = await Assert.ThrowsAsync<BusinessRuleException>(() => custody.ResolveScanAsync("RS:missing", w.UserId));
            Assert.Equal(sampleScanEx.Code, unknown.Code);
            var ambiguous = await Assert.ThrowsAsync<BusinessRuleException>(() => custody.ResolveScanAsync(w.BoxCode, w.UserId));
            Assert.Equal(sampleScanEx.Code, ambiguous.Code);
            Assert.Equal("This label is not a retained sample / location", unknown.Message);
        }

        await using (var verify = _fixture.CreateDbContext())
        {
            var persisted = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(72m, persisted.RemainingQuantity);
            Assert.Equal(w.BoxId, persisted.LocationId);
            Assert.Equal("A1", persisted.Position);
            var events = await verify.RetainedSampleEvents.AsNoTracking().Where(e => e.RetainedSampleId == w.RetainedId)
                .OrderBy(e => e.Id).ToListAsync();
            Assert.Equal(6, events.Count);
            Assert.Equal(w.UserId, events[2].ToUserId);
            Assert.Equal(w.UserId, events[3].FromUserId);
            Assert.Equal(w.OosId, events[4].OosInvestigationId);
            Assert.Equal("OOS investigation testing", events[4].Purpose);
            Assert.Equal(events[4].Id, events[5].CorrectsEventId);
            Assert.Equal("Balance re-tare", events[5].Reason);
            foreach (var evt in events.Skip(1))
                await RetentionAuditAssert.CreatedAsync(verify, "RetainedSampleEvent", evt.Id, w.UserId, "Kind", (int)evt.Kind);
            var updates = await verify.AuditLogs.AsNoTracking().Where(a => a.EntityName == "RetainedSample"
                && a.EntityId == persisted.Id.ToString() && a.Action == "Update").OrderBy(a => a.Id).ToListAsync();
            Assert.Equal(5, updates.Count);
            Assert.All(updates, a => Assert.Equal(w.UserId, a.UserId));
            RetentionAuditAssert.Values(updates[0], "LocationId", null, w.BoxId);
            RetentionAuditAssert.Values(updates[1], "Status", (int)RetainedSampleStatus.InStorage, (int)RetainedSampleStatus.Out);
            RetentionAuditAssert.Values(updates[2], "Status", (int)RetainedSampleStatus.Out, (int)RetainedSampleStatus.InStorage);
            RetentionAuditAssert.Values(updates[3], "RemainingQuantity", 100, 70);
            RetentionAuditAssert.Values(updates[4], "RemainingQuantity", 70, 72);
            var audit = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes).SingleAsync(a =>
                a.EntityName == "RetainedSample" && a.EntityId == persisted.Id.ToString() && a.Action == "RetainedSampleTakenOut");
            Assert.Equal(w.UserId, audit.UserId);
            var statusChange = Assert.Single(audit.Changes, c => c.FieldName == "Status");
            Assert.Equal(nameof(RetainedSampleStatus.InStorage), statusChange.PreviousValue);
            Assert.Equal(nameof(RetainedSampleStatus.Out), statusChange.NewValue);
        }

        // Equipment out-of-service blocks PutAway
        await using (var arrange = _fixture.CreateDbContext())
        {
            var eq = await arrange.EquipmentInventories.SingleAsync(e => e.Id == w.UnitEqId);
            eq.Status = EquipmentOperationalStatus.OutOfService;
            await arrange.SaveChangesAsync();
        }

        uint version;
        await using (var act = _fixture.CreateDbContext())
        {
            var detail = await TestServiceFactory.RetainedSample(act).GetByIdAsync(w.RetainedId, w.UserId);
            version = detail.Summary.Version;
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.Custody(act).MoveAsync(w.RetainedId, RetainedSampleEventKind.PutAway, new(w.BoxId, "B2"), version, w.UserId));
            Assert.Equal(MessageCodes.RetentionLocationEquipmentOutOfService, refused.Code);
        }

        await using (var verify = _fixture.CreateDbContext())
        {
            var unchanged = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(version, unchanged.Version);
            Assert.Equal("A1", unchanged.Position);
        }
    }

    [PostgresFact]
    public async Task RetainedSampleEvents_table_rejects_update_delete_and_truncate()
    {
        var w = await SeedAsync();

        await using var db = _fixture.CreateDbContext();
        var evt = await db.RetainedSampleEvents.AsNoTracking().FirstAsync(e => e.RetainedSampleId == w.RetainedId);

        var updEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("UPDATE \"RetainedSampleEvents\" SET \"Reason\" = 'tampered' WHERE \"Id\" = {0}", evt.Id));
        Assert.Contains("append-only", updEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var delEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("DELETE FROM \"RetainedSampleEvents\" WHERE \"Id\" = {0}", evt.Id));
        Assert.Contains("append-only", delEx.MessageText, StringComparison.OrdinalIgnoreCase);

        var truncEx = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("TRUNCATE TABLE \"RetainedSampleEvents\""));
        Assert.Contains("append-only", truncEx.MessageText, StringComparison.OrdinalIgnoreCase);
    }

    [PostgresFact]
    public async Task Concurrent_withdrawals_cannot_go_below_zero()
    {
        var w = await SeedAsync();

        uint version;
        await using (var readDb = _fixture.CreateDbContext())
        {
            var current = await readDb.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            version = current.Version;
        }

        var barrier = new WithdrawalSaveBarrier();
        // Both requests reach SaveChanges with the same tracked xmin before either may write.
        var tasks = new[] { 1, 2 }.Select(async idx =>
        {
            try
            {
                await using var db = _fixture.CreateDbContext(barrier);
                await TestServiceFactory.Custody(db).WithdrawAsync(w.RetainedId, new(60m, $"Concurrent {idx}"), version, w.UserId);
                return true;
            }
            catch (DbUpdateConcurrencyException)
            {
                return false;
            }
        });

        var outcomes = await Task.WhenAll(tasks);
        Assert.Equal(1, outcomes.Count(ok => ok));

        await using var assertDb = _fixture.CreateDbContext();
        var persisted = await assertDb.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
        Assert.Equal(40m, persisted.RemainingQuantity);
        Assert.NotEqual(version, persisted.Version);
        var evt = Assert.Single(await assertDb.RetainedSampleEvents.AsNoTracking()
            .Where(e => e.RetainedSampleId == w.RetainedId && e.Kind == RetainedSampleEventKind.Withdrawn).ToListAsync());
        Assert.Equal(-60m, evt.QuantityDelta);
        await RetentionAuditAssert.CreatedAsync(assertDb, "RetainedSampleEvent", evt.Id, w.UserId, "QuantityDelta", -60);
        await RetentionAuditAssert.UpdatedAsync(assertDb, "RetainedSample", w.RetainedId, w.UserId, "RemainingQuantity", 100, 40);
    }

    [PostgresFact]
    public async Task Withdrawal_above_remaining_is_refused_and_exact_remaining_is_allowed()
    {
        var w = await SeedAsync();

        uint version;
        await using (var readDb = _fixture.CreateDbContext())
            version = (await readDb.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId)).Version;

        await using (var act = _fixture.CreateDbContext())
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.Custody(act).WithdrawAsync(w.RetainedId, new(101m, "Too much"), version, w.UserId));
            Assert.Equal(MessageCodes.RetentionInsufficientQuantity, refused.Code);
        }

        await using (var verify = _fixture.CreateDbContext())
        {
            var unchanged = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(100m, unchanged.RemainingQuantity);
            Assert.Equal(version, unchanged.Version);
            Assert.False(await verify.RetainedSampleEvents.AsNoTracking()
                .AnyAsync(e => e.RetainedSampleId == w.RetainedId && e.Kind == RetainedSampleEventKind.Withdrawn));
        }

        await using (var act = _fixture.CreateDbContext())
            await TestServiceFactory.Custody(act).WithdrawAsync(w.RetainedId, new(100m, "All of it"), version, w.UserId);

        uint emptyVersion;
        await using (var verify = _fixture.CreateDbContext())
        {
            var empty = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(0m, empty.RemainingQuantity);
            emptyVersion = empty.Version;
            await RetentionAuditAssert.UpdatedAsync(verify, "RetainedSample", w.RetainedId, w.UserId, "RemainingQuantity", 100, 0);
        }

        await using (var act = _fixture.CreateDbContext())
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.Custody(act).WithdrawAsync(w.RetainedId, new(1m, "Nothing left"), emptyVersion, w.UserId));
            Assert.Equal(MessageCodes.RetentionInsufficientQuantity, refused.Code);
        }

        await using (var verify = _fixture.CreateDbContext())
            Assert.Equal(0m, (await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId)).RemainingQuantity);
    }


    [PostgresFact]
    [Trait("Requirement", "FS-RET-001")]
    public async Task Transfer_changes_owner_and_requires_access_before_destination_validation()
    {
        var w = await SeedAsync();
        int destinationId, destinationSection, recipient, both;
        uint version;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var sender = await arrange.Users.AsNoTracking().SingleAsync(u => u.Id == w.UserId);
            var source = await arrange.DocumentSections.AsNoTracking().SingleAsync(s => s.Id == w.SectionId);
            var section = new DocumentSection { DepartmentId = source.DepartmentId, Code = Unique("RECV"), Name = "Receiving lab", IsActive = true };
            var receiver = new User { Username = Unique("receive"), FullName = "Receiving custodian", RoleId = sender.RoleId, PasswordHash = sender.PasswordHash, IsActive = true };
            var transferAgent = new User { Username = Unique("transfer"), FullName = "Transfer custodian", RoleId = sender.RoleId, PasswordHash = sender.PasswordHash, IsActive = true };
            arrange.DocumentSections.Add(section);
            arrange.Users.AddRange(receiver, transferAgent);
            await arrange.SaveChangesAsync();
            arrange.UserOrgMemberships.AddRange(
                new UserOrgMembership { UserId = receiver.Id, DepartmentId = source.DepartmentId, SectionId = section.Id },
                new UserOrgMembership { UserId = transferAgent.Id, DepartmentId = source.DepartmentId, SectionId = section.Id },
                new UserOrgMembership { UserId = transferAgent.Id, DepartmentId = source.DepartmentId, SectionId = source.Id });
            var sample = await arrange.Samples.Include(s => s.TestOrders).SingleAsync(s => s.Id == w.SampleId);
            sample.TestOrders.Add(new TestOrder { SectionId = section.Id, TestCode = Unique("ORD"), Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved });
            await arrange.SaveChangesAsync();
            var dest = await TestServiceFactory.StorageLocation(arrange).CreateAsync(
                new(Unique("ROOM"), "Receiving room", StorageLevel.Room, SectionId: section.Id), receiver.Id);
            (destinationId, destinationSection, recipient, both) = (dest.Id, section.Id, receiver.Id, transferAgent.Id);
            version = await arrange.RetainedSamples.Where(r => r.Id == w.RetainedId).Select(r => r.Version).SingleAsync();
        }

        RetainedSampleDetailDto transferred;
        await using (var act = _fixture.CreateDbContext())
        {
            var custody = TestServiceFactory.Custody(act);
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.PutAway, new(destinationId, "A1"), version, w.UserId));
            Assert.Equal(MessageCodes.RetentionAccessDenied, denied.Code);
            var transfer = new MoveRetainedSampleRequest(destinationId, Reason: "Inter-lab handoff", ToSectionId: destinationSection);
            transferred = await custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.Transferred, transfer, version, both);
        }

        await using (var read = _fixture.CreateDbContext())
        {
            var register = TestServiceFactory.RetainedSample(read);
            Assert.Contains((await register.ListAsync(recipient)).Items, r => r.Id == w.RetainedId);
            Assert.DoesNotContain((await register.ListAsync(w.UserId)).Items, r => r.Id == w.RetainedId);
            var custody = TestServiceFactory.Custody(read);
            var payload = $"RS:{w.RetainedNumber}";
            Assert.Equal(w.RetainedId, (await custody.ResolveScanAsync(payload, recipient)).Id);
            var scanRefused = await Assert.ThrowsAsync<BusinessRuleException>(() => custody.ResolveScanAsync(payload, w.UserId));
            Assert.Equal(MessageCodes.RetentionScanNotRetentionEntity, scanRefused.Code);
            var row = await read.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(destinationSection, row.SectionId);
            Assert.Equal(destinationId, row.LocationId);
            Assert.NotEqual(version, row.Version);
            var evt = await read.RetainedSampleEvents.AsNoTracking().SingleAsync(e => e.RetainedSampleId == row.Id && e.Kind == RetainedSampleEventKind.Transferred);
            Assert.Equal(destinationSection, evt.ToSectionId);
            await RetentionAuditAssert.UpdatedAsync(read, "RetainedSample", row.Id, both, "SectionId", w.SectionId, destinationSection);
            await RetentionAuditAssert.CreatedAsync(read, "RetainedSampleEvent", evt.Id, both, "ToSectionId", destinationSection);
        }

        await using (var refuse = _fixture.CreateDbContext())
        {
            var custody = TestServiceFactory.Custody(refuse);
            Assert.Equal(MessageCodes.RetentionAccessDenied, (await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.TakenOut, new(), transferred.Summary.Version, w.UserId))).Code);
            Assert.Equal(MessageCodes.RetentionAccessDenied, (await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
                custody.WithdrawAsync(w.RetainedId, new(1m, "Attempt"), transferred.Summary.Version, w.UserId))).Code);
        }
    }

    [PostgresFact]
    public async Task Stale_and_disposal_locked_custody_writes_are_refused()
    {
        var w = await SeedAsync();
        int eventId;
        await using (var read = _fixture.CreateDbContext())
            eventId = await read.RetainedSampleEvents.AsNoTracking().Where(e => e.RetainedSampleId == w.RetainedId).Select(e => e.Id).SingleAsync();

        await using (var act = _fixture.CreateDbContext())
        {
            var custody = TestServiceFactory.Custody(act);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                custody.MoveAsync(w.RetainedId, RetainedSampleEventKind.TakenOut, new(), 0, w.UserId));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => custody.WithdrawAsync(w.RetainedId, new(1m, "Test"), 0, w.UserId));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => custody.CorrectAsync(w.RetainedId, new(99m, "Test", eventId), 0, w.UserId));
        }

        foreach (var status in new[] { RetainedSampleStatus.DisposalRequested, RetainedSampleStatus.Disposed })
        {
            uint version;
            await using (var arrange = _fixture.CreateDbContext())
            {
                var row = await arrange.RetainedSamples.SingleAsync(r => r.Id == w.RetainedId);
                row.Status = status;
                await arrange.SaveChangesAsync();
                version = row.Version;
            }

            await using (var act = _fixture.CreateDbContext())
            {
                var custody = TestServiceFactory.Custody(act);
                Assert.Equal(MessageCodes.RetentionCannotMoveDisposed, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    custody.WithdrawAsync(w.RetainedId, new(1m, "Test"), version, w.UserId))).Code);
                Assert.Equal(MessageCodes.RetentionCannotMoveDisposed, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                    custody.CorrectAsync(w.RetainedId, new(99m, "Test", eventId), version, w.UserId))).Code);
            }

            await using var verify = _fixture.CreateDbContext();
            var stored = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.Id == w.RetainedId);
            Assert.Equal(version, stored.Version);
            Assert.Equal(100m, stored.RemainingQuantity);
            Assert.Single(await verify.RetainedSampleEvents.AsNoTracking().Where(e => e.RetainedSampleId == w.RetainedId).ToListAsync());
        }
    }

    [PostgresFact]
    public async Task Out_too_long_uses_the_configured_cutoff_and_owner()
    {
        var w = await SeedAsync();
        var checkout = new DateTimeOffset(2026, 12, 4, 8, 0, 0, TimeSpan.Zero);
        await using (var act = _fixture.CreateDbContext())
        {
            var version = await act.RetainedSamples.AsNoTracking().Where(r => r.Id == w.RetainedId).Select(r => r.Version).SingleAsync();
            await TestServiceFactory.Custody(act, new FixedTime(checkout)).MoveAsync(
                w.RetainedId, RetainedSampleEventKind.TakenOut, new(), version, w.UserId);
        }
        await using var verify = _fixture.CreateDbContext();
        var clock = new FixedTime(checkout.AddHours(5));
        Assert.Empty(await TestServiceFactory.Custody(verify, clock, new MaxOutHours("")).ListOutTooLongAsync(w.UserId));
        Assert.DoesNotContain(await TestServiceFactory.Custody(verify, clock, new MaxOutHours("6")).ListOutTooLongAsync(w.UserId), r => r.Id == w.RetainedId);
        var overdue = await TestServiceFactory.Custody(verify, clock, new MaxOutHours("4")).ListOutTooLongAsync(w.UserId);
        Assert.Equal(checkout.UtcDateTime, Assert.Single(overdue, r => r.Id == w.RetainedId).LastCheckedOutAtUtc);
        Assert.DoesNotContain(await TestServiceFactory.Custody(verify, clock, new MaxOutHours("4")).ListOutTooLongAsync(0), r => r.Id == w.RetainedId);
        await RetentionAuditAssert.UpdatedAsync(verify, "RetainedSample", w.RetainedId, w.UserId, "Status",
            (int)RetainedSampleStatus.InStorage, (int)RetainedSampleStatus.Out);
    }

    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class MaxOutHours(string hours) : ISystemSettingsReader
    {
        public Task<int> GetIntAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> GetBoolAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task<string> GetStringAsync(string key, CancellationToken cancellationToken = default) =>
            Task.FromResult(key == SystemSettingKeys.RetainedSampleMaxOutHours ? hours : string.Empty);
    }

    private sealed class WithdrawalSaveBarrier : SaveChangesInterceptor
    {
        private readonly TaskCompletionSource _bothReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _arrivals;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (eventData.Context?.ChangeTracker.Entries<MicroLIMS.Domain.Entities.Retention.RetainedSample>()
                .Any(e => e.State == EntityState.Modified) == true)
            {
                if (Interlocked.Increment(ref _arrivals) == 2)
                    _bothReady.SetResult();
                await _bothReady.Task.WaitAsync(TimeSpan.FromSeconds(20), cancellationToken);
            }
            return result;
        }
    }
}
