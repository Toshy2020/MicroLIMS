using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.EquipmentPlan;
using MicroLIMS.Application.Services.MasterData;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Service status changes are signed (FS-INV-010) and the calibration due date comes only from a signed calibration
// (FS-INV-009, FS-EQP-011).
[Collection("PostgresDatabaseCollection")]
public class EquipmentStatusChangePostgresTests
{
    private const EquipmentOperationalStatus In = EquipmentOperationalStatus.InService;
    private const EquipmentOperationalStatus Out = EquipmentOperationalStatus.OutOfService;
    private const EquipmentOperationalStatus Retired = EquipmentOperationalStatus.Retired;
    private static readonly DateOnly Today = EquipmentPostgresWorld.LabToday;

    private readonly PostgresTestFixture _fixture;
    public EquipmentStatusChangePostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static async Task<Application.DTOs.Responses.EquipmentInventoryResponse> ChangeAsync(
        EquipmentPostgresWorld w, int id, EquipmentOperationalStatus status, string reason = "Door seal broken",
        string password = EquipmentPostgresWorld.Password, User? by = null, uint? version = null)
    {
        by ??= w.HeadA;
        await using var db = w.Db(by.Id);
        db.ExpectedVersion = version;
        return await EquipmentServices.Inventory(db, w.Time).ChangeStatusAsync(id, new(status, reason, password), by.Id, "10.0.0.1");
    }

    private static async Task RefusedAsync(string code, Func<Task> act) =>
        Assert.Equal(code, (await Assert.ThrowsAsync<BusinessRuleException>(act)).Code);

    private static EquipmentWorkService Work(MicroLimsDbContext db, EquipmentPostgresWorld w, PostgresTestFixture f) =>
        new(db, EquipmentServices.Clock(w.Time), new ElectronicSignatureService(db, w.Time), f.CreateSequenceHelper(db));

    private async Task<EquipmentTaskResponse> CalibrateAsync(EquipmentPostgresWorld w, int id, int certificateId, DateOnly on, DateOnly? next,
        string password = EquipmentPostgresWorld.Password)
    {
        await using var db = w.Db();
        return await Work(db, w, _fixture).RecordCalibrationAsync(id, new(certificateId, on, next, password), w.HeadA.Id, null);
    }

    private static async Task UnchangedAsync(EquipmentPostgresWorld w, EquipmentInventory before)
    {
        await using var db = w.Db();
        var after = await db.EquipmentInventories.AsNoTracking().SingleAsync(e => e.Id == before.Id);
        Assert.Equal((before.Status, before.AutoOutOfServiceSince, before.CalibrationDueDate, before.Version), (after.Status, after.AutoOutOfServiceSince, after.CalibrationDueDate, after.Version));
        Assert.False(await db.EquipmentStatusHistories.AsNoTracking().AnyAsync(h => h.EquipmentInventoryId == before.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task A_status_change_saves_the_status_the_history_the_signature_and_the_audit_together()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC");

        var answer = await ChangeAsync(w, e.Id, Out, "  Door seal broken  ");

        Assert.Equal((Out, EquipmentUseStatus.OutOfService), (answer.Status, answer.UseStatus));
        await using var db = w.Db();
        var saved = await db.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id);
        Assert.Equal((Out, (int?)w.HeadA.Id, EquipmentPostgresWorld.Now.UtcDateTime), (saved.Status, saved.LastModifiedByUserId, saved.LastModifiedAt));
        Assert.NotEqual(e.Version, saved.Version);
        var h = await db.EquipmentStatusHistories.AsNoTracking().Include(x => x.ElectronicSignature).SingleAsync(x => x.EquipmentInventoryId == e.Id);
        Assert.Equal((In, Out, "Door seal broken", (int?)w.HeadA.Id, EquipmentPostgresWorld.Now.UtcDateTime), (h.PreviousStatus, h.NewStatus, h.Comment, h.ChangedByUserId, h.ChangedAt));
        var s = h.ElectronicSignature!;
        Assert.Equal((SignatureMeaning.EquipmentStatusChanged, nameof(EquipmentStatusHistory), h.Id, w.HeadA.FullName, "Door seal broken", "10.0.0.1"),
            (s.MeaningOfSignature, s.EntityType, s.EntityId, s.UserFullNameSnapshot, s.Comment, s.IpAddress));

        var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(EquipmentInventory) && a.EntityId == e.Id.ToString() && a.Action == "Update");
        Assert.Equal((w.HeadA.Id, "Door seal broken"), (audit.UserId!.Value, audit.Reason));
        using var old = JsonDocument.Parse(audit.PreviousValue!);
        using var now = JsonDocument.Parse(audit.NewValue!);
        Assert.NotEqual(old.RootElement.GetProperty("Status").ToString(), now.RootElement.GetProperty("Status").ToString());
        Assert.True(await db.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(EquipmentStatusHistory) && a.EntityId == h.Id.ToString() && a.UserId == w.HeadA.Id));

        // A later change of the user's name does not change what was signed.
        await db.Users.Where(u => u.Id == w.HeadA.Id).ExecuteUpdateAsync(x => x.SetProperty(u => u.FullName, "Renamed Person"));
        var listed = Assert.Single(await EquipmentServices.Inventory(db, w.Time).GetStatusHistoryAsync(e.Id, w.HeadA.Id));
        Assert.Equal((SignatureMeaning?)SignatureMeaning.EquipmentStatusChanged, listed.SignatureMeaning);
        Assert.Equal(w.HeadA.FullName, listed.ChangedByName);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task A_refused_status_change_changes_nothing()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC");

        await RefusedAsync(MessageCodes.EquipmentPlanStatusChangeCommentRequired, () => ChangeAsync(w, e.Id, Out, " \t\n "));
        await RefusedAsync(MessageCodes.EquipmentPlanChangeReasonTooLong, () => ChangeAsync(w, e.Id, Out, new string('x', 1001)));
        await RefusedAsync(MessageCodes.EquipmentPlanStatusUnchanged, () => ChangeAsync(w, e.Id, In));
        await RefusedAsync(MessageCodes.EquipmentPlanStatusUnknown, () => ChangeAsync(w, e.Id, (EquipmentOperationalStatus)99));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => ChangeAsync(w, e.Id, Out, by: w.HeadB));
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => ChangeAsync(w, e.Id, Out, version: e.Version + 1));
        await Assert.ThrowsAsync<Application.Interfaces.SignatureVerificationException>(() => ChangeAsync(w, e.Id, Out, password: "wrong"));
        await UnchangedAsync(w, e);

        // The refused signature itself is kept in the audit trail.
        await using var db = w.Db();
        Assert.Equal(1, await db.AuditLogs.AsNoTracking().CountAsync(a => a.UserId == w.HeadA.Id && a.EntityId.StartsWith(nameof(EquipmentStatusHistory) + ":")));
        Assert.False(await db.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.UserId == w.HeadA.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task An_overdue_instrument_cannot_go_back_in_service_by_the_laboratorys_date()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        // Due 15 December: still today in UTC, already yesterday in the laboratory.
        var overdue = await w.InstrumentAsync("OVER", status: Out, due: Today.AddDays(-1), autoOut: Today);
        var retired = await w.InstrumentAsync("RET", status: Retired, due: Today.AddDays(-1));
        var dueToday = await w.InstrumentAsync("TODAY", status: Out, due: Today);

        await RefusedAsync(MessageCodes.EquipmentPlanServiceBlockedByCalibration, () => ChangeAsync(w, overdue.Id, In));
        await RefusedAsync(MessageCodes.EquipmentPlanServiceBlockedByCalibration, () => ChangeAsync(w, retired.Id, In));
        await UnchangedAsync(w, overdue);
        Assert.Equal(EquipmentUseStatus.ReadyToUse, (await ChangeAsync(w, dueToday.Id, In, "Seal replaced")).UseStatus);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task A_retired_instrument_cannot_return_when_its_serial_number_was_registered_again()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var serial = TestData.Unique("SN");
        var retired = await w.InstrumentAsync("OLD", status: Retired, serial: serial);
        await w.InstrumentAsync("NEW", serial: serial);

        await RefusedAsync(MessageCodes.EquipmentPlanSerialNumberDuplicate, () => ChangeAsync(w, retired.Id, In));
        await UnchangedAsync(w, retired);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-009")]
    public async Task The_server_gives_the_use_status_and_the_days_by_the_laboratorys_date()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var cases = new (string Code, EquipmentOperationalStatus Status, int? DueIn, bool Auto, EquipmentUseStatus Expected, bool Soon)[]
        {
            ("NODUE", In, null, false, EquipmentUseStatus.ReadyToUse, false), ("D31", In, 31, false, EquipmentUseStatus.ReadyToUse, false),
            ("D30", In, 30, false, EquipmentUseStatus.ReadyToUse, true), ("D0", In, 0, false, EquipmentUseStatus.ReadyToUse, true),
            ("LATE", In, -1, false, EquipmentUseStatus.CalibrationOverdue, false), ("AUTO", Out, -3, true, EquipmentUseStatus.CalibrationOverdue, false),
            ("MANUAL", Out, -3, false, EquipmentUseStatus.OutOfService, false), ("OUT", Out, 5, false, EquipmentUseStatus.OutOfService, true),
            ("RET", Retired, 5, false, EquipmentUseStatus.Retired, false), ("RETLATE", Retired, -5, false, EquipmentUseStatus.Retired, false)
        };
        foreach (var c in cases)
            await w.InstrumentAsync(c.Code, status: c.Status, due: c.DueIn is { } d ? Today.AddDays(d) : null, autoOut: c.Auto ? Today : null);

        await using var db = w.Db();
        var list = (await EquipmentServices.Inventory(db, w.Time).GetAllAsync(new[] { w.LabA })).ToDictionary(e => e.Code);
        foreach (var c in cases)
        {
            var e = list[$"{c.Code}-{w.Tag}"];
            Assert.Equal((c.Code, c.Expected, c.DueIn, c.Soon), (c.Code, e.UseStatus, e.DaysToCalibrationDue, e.CalibrationDueSoon));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-009")]
    public async Task Editing_an_instrument_changes_neither_status_nor_due_date_and_a_new_one_starts_in_service()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC", status: Out, due: Today.AddDays(10));
        int newId;
        await using (var db = w.Db())
        {
            var service = EquipmentServices.Inventory(db, w.Time);
            await service.UpdateAsync(e.Id, new("Incubator", "Binder", null, "v2", e.Code, "Room 9", w.LabA, new DateTime(2030, 1, 1, 0, 0, 0, DateTimeKind.Utc)), w.HeadA.Id);
            newId = (await service.CreateAsync(new("Balance", "Mettler", null, null, $"BAL-{w.Tag}", "Room 1", w.LabA, new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc)), w.HeadA.Id)).Id;
        }
        await using var check = w.Db();
        var saved = await check.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id);
        Assert.Equal((Out, e.CalibrationDueDate, "Room 9", "v2"), (saved.Status, saved.CalibrationDueDate, saved.Location, saved.FirmwareVersion));
        var created = await check.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == newId);
        Assert.Equal((In, (DateTime?)new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc)), (created.Status, created.CalibrationDueDate));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task A_signed_calibration_returns_the_instrument_and_sets_the_due_date_on_both_lists()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC", status: Out, due: Today.AddDays(-5), autoOut: Today.AddDays(-4), intervalMonths: 12);
        var configured = await w.ConfiguredAsync("OTHERCODE", linkedTo: e.Id);
        var cert = await w.CertificateAsync(e.Id, "first.pdf");

        await CalibrateAsync(w, e.Id, cert.Id, Today.AddDays(-1), new DateOnly(2027, 6, 1));

        await using var db = w.Db();
        var due = new DateTime(2027, 6, 1, 0, 0, 0, DateTimeKind.Utc);
        var saved = await db.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id);
        Assert.Equal((In, (DateOnly?)null, (DateTime?)due), (saved.Status, saved.AutoOutOfServiceSince, saved.CalibrationDueDate));
        Assert.Equal(due, (await db.Equipment.AsNoTracking().SingleAsync(x => x.Id == configured.Id)).CalibrationDueDate);
        var service = EquipmentServices.Inventory(db, w.Time);
        Assert.Equal((SignatureMeaning?)SignatureMeaning.CalibrationRecorded, Assert.Single(await service.GetStatusHistoryAsync(e.Id, w.HeadA.Id)).SignatureMeaning);
        var c = Assert.Single(await service.GetCalibrationsAsync(e.Id, w.HeadA.Id));
        Assert.Equal((Today.AddDays(-1), (DateOnly?)new DateOnly(2027, 6, 1), (int?)cert.Id, "first.pdf", w.HeadA.FullName, (DateTime?)EquipmentPostgresWorld.Now.UtcDateTime, EquipmentCalibrationStatus.InDate),
            (c.CalibratedOn, c.NextDueOn, c.CertificateDocumentId, c.CertificateFileName, c.SignedByName, c.SignedAt, c.Status));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => service.GetCalibrationsAsync(e.Id, w.HeadB.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task An_old_certificate_does_not_return_the_instrument_and_only_the_newest_calibration_counts()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC", status: Out, due: Today.AddDays(-50), autoOut: Today.AddDays(-49), intervalMonths: 12);
        var cert = await w.CertificateAsync(e.Id, "c.pdf");

        await CalibrateAsync(w, e.Id, cert.Id, Today.AddDays(-40), Today.AddDays(-2));
        await using (var db = w.Db())
        {
            var saved = await db.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id);
            Assert.Equal((Out, (DateOnly?)Today.AddDays(-49)), (saved.Status, saved.AutoOutOfServiceSince));
            var service = EquipmentServices.Inventory(db, w.Time);
            Assert.Empty(await service.GetStatusHistoryAsync(e.Id, w.HeadA.Id));
            Assert.Equal(EquipmentCalibrationStatus.Expired, Assert.Single(await service.GetCalibrationsAsync(e.Id, w.HeadA.Id)).Status);
        }

        await CalibrateAsync(w, e.Id, cert.Id, Today, Today.AddDays(300));
        await using var check = w.Db();
        Assert.Equal(In, (await check.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id)).Status);
        Assert.Equal(new[] { EquipmentCalibrationStatus.InDate, EquipmentCalibrationStatus.Superseded },
            (await EquipmentServices.Inventory(check, w.Time).GetCalibrationsAsync(e.Id, w.HeadA.Id)).Select(c => c.Status));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task The_last_dates_are_the_later_of_the_plans_own_and_the_recorded_ones()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("BAL", due: Today.AddDays(5));
        var cert = await w.CertificateAsync(e.Id, "c.pdf");
        async Task<(DateOnly?, DateOnly?, DateOnly?)> ReadAsync()
        {
            await using var db = w.Db();
            var r = (await EquipmentServices.Inventory(db, w.Time).GetByIdAsync(e.Id, w.HeadA.Id))!;
            return (r.LastCalibratedOn, r.LastCalibrationDate, r.LastMaintenanceDate);
        }
        async Task PlanAsync(DateOnly calibrated, DateOnly maintained)
        {
            await using var db = w.Db(w.HeadA.Id);
            var row = await db.EquipmentInventories.SingleAsync(x => x.Id == e.Id);
            (row.LastCalibratedOn, row.LastPmOn) = (calibrated, maintained);
            await db.SaveChangesAsync();
        }

        Assert.Equal((null, null, null), await ReadAsync());
        await CalibrateAsync(w, e.Id, cert.Id, Today.AddDays(-3), Today.AddDays(300));
        Assert.Equal((null, Today.AddDays(-3), null), await ReadAsync());
        await PlanAsync(Today.AddDays(-30), Today.AddDays(-20));
        Assert.Equal((Today.AddDays(-30), Today.AddDays(-3), Today.AddDays(-20)), await ReadAsync());
        await PlanAsync(Today.AddDays(-1), Today.AddDays(-20));
        Assert.Equal((Today.AddDays(-1), Today.AddDays(-1), Today.AddDays(-20)), await ReadAsync());

        await using (var db = w.Db(w.HeadA.Id))
        {
            db.EquipmentTasks.Add(new EquipmentTask
            {
                EquipmentInventoryId = e.Id, TaskType = EquipmentTaskType.PreventiveMaintenance, Year = Today.Year, Sequence = 1,
                IsUnplanned = true, OriginalDueDate = Today, DueDate = Today, CompletedOn = Today.AddDays(-2), IntervalSnapshot = ""
            });
            await db.SaveChangesAsync();
        }
        Assert.Equal((Today.AddDays(-1), Today.AddDays(-1), Today.AddDays(-2)), await ReadAsync());
    }

    // Due on a Saturday that has passed: the plan moves weekend dates to Sunday, but the calibration has expired.
    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task A_calibration_that_expired_on_a_weekend_is_not_made_valid_by_the_working_day_rule()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        w.Time.SetUtcNow(new DateTimeOffset(2026, 12, 20, 8, 0, 0, TimeSpan.Zero)); // Sunday, a working day
        var saturday = new DateOnly(2026, 12, 19);
        var byCertificate = await w.InstrumentAsync("CERT", status: Out, due: new DateOnly(2026, 11, 1), autoOut: new DateOnly(2026, 11, 2), intervalMonths: 12);
        var byInterval = await w.InstrumentAsync("INT", status: Out, due: new DateOnly(2026, 11, 1), autoOut: new DateOnly(2026, 11, 2), intervalMonths: 1);

        await CalibrateAsync(w, byCertificate.Id, (await w.CertificateAsync(byCertificate.Id, "a.pdf")).Id, new DateOnly(2026, 11, 10), saturday);
        await CalibrateAsync(w, byInterval.Id, (await w.CertificateAsync(byInterval.Id, "b.pdf")).Id, new DateOnly(2026, 11, 19), null);

        await using var db = w.Db();
        foreach (var id in new[] { byCertificate.Id, byInterval.Id })
        {
            var saved = await db.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == id);
            Assert.Equal((Out, (DateTime?)saturday.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)), (saved.Status, saved.CalibrationDueDate));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task An_automatic_out_of_service_confirmed_by_a_person_is_not_ended_by_a_calibration()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC", status: Out, due: Today.AddDays(-5), autoOut: Today.AddDays(-4), intervalMonths: 12);
        var cert = await w.CertificateAsync(e.Id, "c.pdf");

        Assert.Equal(EquipmentUseStatus.OutOfService, (await ChangeAsync(w, e.Id, Out, "Compressor broken")).UseStatus);
        await CalibrateAsync(w, e.Id, cert.Id, Today, Today.AddDays(300));

        await using var db = w.Db();
        Assert.Equal(Out, (await db.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id)).Status);
        Assert.Equal("Compressor broken", (await db.EquipmentStatusHistories.AsNoTracking().SingleAsync(h => h.EquipmentInventoryId == e.Id)).Comment);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task A_calibration_updates_every_same_code_item_of_its_own_laboratory_only()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var old = Today.AddDays(-5);
        var e = await w.InstrumentAsync("Bath", due: old, intervalMonths: 12);
        var same = new[] { await w.ConfiguredAsync("Bath", due: old), await w.ConfiguredAsync("BATH", due: old) };
        var foreign = await w.ConfiguredAsync("bath", sectionId: w.LabB, due: old);

        await CalibrateAsync(w, e.Id, (await w.CertificateAsync(e.Id, "c.pdf")).Id, Today, new DateOnly(2027, 6, 1));

        await using var db = w.Db();
        var due = await db.Equipment.AsNoTracking().Where(x => x.Code.EndsWith(w.Tag)).ToDictionaryAsync(x => x.Id, x => DateOnly.FromDateTime(x.CalibrationDueDate!.Value));
        Assert.All(same, x => Assert.Equal(new DateOnly(2027, 6, 1), due[x.Id]));
        Assert.Equal(old, due[foreign.Id]);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-011")]
    public async Task Calibration_without_interval_or_next_date_is_refused_while_there_is_a_due_date()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var withDue = await w.InstrumentAsync("DUE", due: Today.AddDays(5));
        var without = await w.InstrumentAsync("NODUE");
        var c1 = await w.CertificateAsync(withDue.Id, "a.pdf");
        var c2 = await w.CertificateAsync(without.Id, "b.pdf");

        await RefusedAsync(MessageCodes.EquipmentPlanCalibrationNextDueRequired, () => CalibrateAsync(w, withDue.Id, c1.Id, Today, null));
        await Assert.ThrowsAsync<Application.Interfaces.SignatureVerificationException>(() => CalibrateAsync(w, withDue.Id, c1.Id, Today, Today.AddDays(300), "wrong"));
        await UnchangedAsync(w, withDue);
        await CalibrateAsync(w, without.Id, c2.Id, Today, null);

        await using var db = w.Db();
        Assert.False(await db.EquipmentTasks.AsNoTracking().AnyAsync(t => t.EquipmentInventoryId == withDue.Id));
        Assert.Equal(EquipmentCalibrationStatus.NotKnown, Assert.Single(await EquipmentServices.Inventory(db, w.Time).GetCalibrationsAsync(without.Id, w.HeadA.Id)).Status);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-009")]
    public async Task The_configuration_item_follows_the_registers_due_date_and_cannot_be_given_another()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("WB", due: Today.AddDays(20));
        var other = new DateTime(2031, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        int id;
        await using (var db = w.Db())
        {
            var service = new EquipmentMasterDataService(db, new UserSectionScopeService(db));
            await RefusedAsync(MessageCodes.EquipmentPlanCalibrationDueDateFromCalibration, () => service.CreateEquipmentAsync(w.HeadA.Id,
                new CreateEquipmentRequest("Bath", e.Code.ToLowerInvariant(), EquipmentType.WaterBath, null, null, other, SectionId: w.LabA)));
            id = (await service.CreateEquipmentAsync(w.HeadA.Id, new CreateEquipmentRequest("Bath", e.Code, EquipmentType.WaterBath, null, null, null, SectionId: w.LabA))).Id;
        }
        await using (var db = w.Db())
        {
            var service = new EquipmentMasterDataService(db, new UserSectionScopeService(db));
            foreach (var date in new DateTime?[] { other, null })
                await RefusedAsync(MessageCodes.EquipmentPlanCalibrationDueDateFromCalibration, () => service.UpdateEquipmentAsync(w.HeadA.Id, id,
                    new UpdateEquipmentRequest("Bath", e.Code, EquipmentType.WaterBath, null, null, date, SectionId: w.LabA)));
        }
        await using var check = w.Db();
        Assert.Equal(e.CalibrationDueDate, (await check.Equipment.AsNoTracking().SingleAsync(x => x.Id == id)).CalibrationDueDate);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-009")]
    public async Task Taking_an_item_off_the_register_does_not_open_its_due_date_in_the_same_save()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var past = Today.AddDays(-30);
        var e = await w.InstrumentAsync("REG", due: past);
        var linked = await w.ConfiguredAsync("CFG", linkedTo: e.Id, type: EquipmentType.WaterBath, due: past);
        var free = await w.ConfiguredAsync("FREE", type: EquipmentType.WaterBath);
        var foreign = await w.ConfiguredAsync("reg", type: EquipmentType.WaterBath, sectionId: w.LabB);
        var later = new DateTime(2031, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        async Task SaveAsync(Equipment x, int? link, DateTime? date, User by, string name = "Bath")
        {
            await using var db = w.Db(by.Id);
            await new EquipmentMasterDataService(db, new UserSectionScopeService(db)).UpdateEquipmentAsync(by.Id, x.Id,
                new UpdateEquipmentRequest(name, x.Code, EquipmentType.WaterBath, null, null, date, SectionId: x.SectionId, EquipmentInventoryId: link));
        }
        await RefusedAsync(MessageCodes.EquipmentPlanCalibrationDueDateFromCalibration, () => SaveAsync(linked, null, later, w.HeadA));
        await RefusedAsync(MessageCodes.EquipmentPlanCalibrationDueDateFromCalibration, () => SaveAsync(linked, e.Id, later, w.HeadA));
        await SaveAsync(linked, e.Id, e.CalibrationDueDate, w.HeadA, "New name"); // other fields stay editable
        await SaveAsync(free, null, later, w.HeadA);
        await SaveAsync(foreign, null, later, w.HeadB); // same code, other laboratory: not this instrument

        await using var check = w.Db();
        var saved = await check.Equipment.AsNoTracking().Where(x => x.Code.EndsWith(w.Tag)).ToDictionaryAsync(x => x.Id);
        Assert.Equal((e.CalibrationDueDate, "New name", (int?)e.Id), (saved[linked.Id].CalibrationDueDate, saved[linked.Id].Name, saved[linked.Id].EquipmentInventoryId));
        Assert.Equal(later, saved[free.Id].CalibrationDueDate);
        Assert.Equal(later, saved[foreign.Id].CalibrationDueDate);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-007")]
    public async Task Changing_the_plan_needs_a_reason_and_keeps_it_in_the_audit_trail()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC");
        SaveEquipmentScheduleRequest Request(string reason) => new(6, IntervalUnit.Months, null, null, null, null, reason);

        await using (var db = w.Db())
        {
            var service = new EquipmentBaselineService(db, EquipmentServices.Clock(w.Time));
            await RefusedAsync(MessageCodes.EquipmentPlanScheduleReasonRequired, () => service.SaveScheduleAsync(e.Id, Request("  "), 0, w.HeadA.Id));
            await service.SaveScheduleAsync(e.Id, Request("New maker's advice"), 0, w.HeadA.Id);
        }
        await using var check = w.Db();
        Assert.Equal(6, (await check.EquipmentInventories.AsNoTracking().SingleAsync(x => x.Id == e.Id)).CalibrationIntervalValue);
        var audits = await check.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(EquipmentInventory) && a.EntityId == e.Id.ToString() && a.Action == "Update").ToListAsync();
        Assert.NotEmpty(audits);
        Assert.All(audits, a => Assert.Equal(("New maker's advice", (int?)w.HeadA.Id), (a.Reason, a.UserId)));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-010")]
    public async Task The_status_history_cannot_be_changed_deleted_or_emptied_in_the_database()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var e = await w.InstrumentAsync("INC");
        await ChangeAsync(w, e.Id, Out);

        await using var db = w.Db();
        foreach (var sql in new[]
        {
            $"UPDATE \"EquipmentStatusHistories\" SET \"Comment\" = 'x' WHERE \"EquipmentInventoryId\" = {e.Id}",
            $"DELETE FROM \"EquipmentStatusHistories\" WHERE \"EquipmentInventoryId\" = {e.Id}",
            "TRUNCATE \"EquipmentStatusHistories\""
        })
            await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(sql));
        Assert.Equal("Door seal broken", (await db.EquipmentStatusHistories.AsNoTracking().SingleAsync(h => h.EquipmentInventoryId == e.Id)).Comment);
    }
}
