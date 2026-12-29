using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class EquipmentConfiguredSummaryPostgresTests
{
    // 2026-11-15T22:30:00Z is 2026-11-16T00:30:00+02:00 in Africa/Cairo (lab day = 2026-11-16, UTC day = 2026-11-15).
    private static readonly DateTime FixedUtc = new(2026, 11, 15, 22, 30, 0, DateTimeKind.Utc);
    private static readonly DateOnly LabToday = new(2026, 11, 16);

    private readonly PostgresTestFixture _fixture;

    public EquipmentConfiguredSummaryPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed record World(int SectionAId, int SectionBId, int HeadAId, int HeadBId);

    private static FixedTimeProvider FixedClock() =>
        new(new DateTimeOffset(FixedUtc, TimeSpan.Zero));

    private static EquipmentConfigurationService CreateService(MicroLimsDbContext db)
    {
        var time = FixedClock();
        return new EquipmentConfigurationService(
            db,
            EquipmentServices.Clock(time),
            time,
            new UserSectionScopeService(db));
    }

    private async Task<World> ArrangeWorldAsync()
    {
        var tag = TestData.Unique("ES");
        await using var arrangeDb = _fixture.CreateDbContext(FixedClock());
        arrangeDb.CurrentUserId = _fixture.SeededUserId;

        var dept = new DocumentDepartment { Name = TestData.Unique("EqSum Dept "), Code = TestData.Unique("ESD"), IsActive = true };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var labA = new DocumentSection { Name = TestData.Unique("EqSum Lab A "), Code = TestData.Unique("ESA"), DepartmentId = dept.Id, IsActive = true };
        var labB = new DocumentSection { Name = TestData.Unique("EqSum Lab B "), Code = TestData.Unique("ESB"), DepartmentId = dept.Id, IsActive = true };
        arrangeDb.DocumentSections.AddRange(labA, labB);
        await arrangeDb.SaveChangesAsync();

        var headRole = await arrangeDb.Roles.AsNoTracking().FirstAsync(r => r.Type == RoleType.SectionHead);
        var headA = new User { Username = $"eqsum_a_{tag}", FullName = TestData.Unique("EqSum Head A "), RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        var headB = new User { Username = $"eqsum_b_{tag}", FullName = TestData.Unique("EqSum Head B "), RoleId = headRole.Id, IsActive = true, PasswordHash = "x" };
        arrangeDb.Users.AddRange(headA, headB);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = headA.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = headB.Id, DepartmentId = dept.Id, SectionId = labB.Id });
        await arrangeDb.SaveChangesAsync();

        return new World(labA.Id, labB.Id, headA.Id, headB.Id);
    }

    private static EquipmentInventory AddInventory(
        MicroLimsDbContext db,
        string code,
        int? sectionId,
        EquipmentOperationalStatus status = EquipmentOperationalStatus.InService,
        DateTime? dueDate = null,
        DateOnly? autoOutOfServiceSince = null)
    {
        var inv = new EquipmentInventory
        {
            Code = code,
            InstrumentType = TestData.Unique("Instrument "),
            ManufacturerName = TestData.Unique("Maker "),
            Location = TestData.Unique("Room "),
            Status = status,
            SectionId = sectionId,
            CalibrationDueDate = dueDate,
            AutoOutOfServiceSince = autoOutOfServiceSince
        };
        db.EquipmentInventories.Add(inv);
        return inv;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-006")]
    public async Task Summary_ReportsEveryReadinessAndSetupState_AndRespectsPrecedence()
    {
        var w = await ArrangeWorldAsync();
        var dueTomorrow = LabToday.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var dueYesterday = LabToday.AddDays(-1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        int readyId, incNoSpId, hplcNoCdsId, icpNoCdsId, autoOosId, manualOosId, retiredId, unlinkedReadyId, unlinkedNeedsSetupId, missingLabId;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;

            var invReady = AddInventory(arrangeDb, TestData.Unique("RDY"), w.SectionAId, dueDate: dueTomorrow);
            var invIncNoSp = AddInventory(arrangeDb, TestData.Unique("NSP"), w.SectionAId, dueDate: dueTomorrow);
            var invHplcNoCds = AddInventory(arrangeDb, TestData.Unique("HPLC"), w.SectionAId, dueDate: dueTomorrow);
            var invIcpNoCds = AddInventory(arrangeDb, TestData.Unique("ICP"), w.SectionAId, dueDate: dueTomorrow);
            var invAutoOos = AddInventory(arrangeDb, TestData.Unique("AOS"), w.SectionAId, EquipmentOperationalStatus.OutOfService, dueYesterday, LabToday.AddDays(-1));
            var invManualOos = AddInventory(arrangeDb, TestData.Unique("MOS"), w.SectionAId, EquipmentOperationalStatus.OutOfService, dueYesterday, null);
            var invRetired = AddInventory(arrangeDb, TestData.Unique("RET"), w.SectionAId, EquipmentOperationalStatus.Retired, dueYesterday, null);
            var invMissingLab = AddInventory(arrangeDb, TestData.Unique("MLAB"), sectionId: null, dueDate: dueTomorrow);
            await arrangeDb.SaveChangesAsync();

            var eqReady = new Equipment { Code = invReady.Code, Name = TestData.Unique("Ready "), Type = EquipmentType.Balance, SectionId = w.SectionAId, EquipmentInventoryId = invReady.Id };
            var eqIncNoSp = new Equipment { Code = invIncNoSp.Code, Name = TestData.Unique("IncNoSp "), Type = EquipmentType.Incubator, SetPointTemperature = null, SectionId = w.SectionAId, EquipmentInventoryId = invIncNoSp.Id };
            var eqHplcNoCds = new Equipment { Code = invHplcNoCds.Code, Name = TestData.Unique("HplcNoCds "), Type = EquipmentType.Hplc, CdsSoftware = null, SectionId = w.SectionAId, EquipmentInventoryId = invHplcNoCds.Id };
            var eqIcpNoCds = new Equipment { Code = invIcpNoCds.Code, Name = TestData.Unique("IcpNoCds "), Type = EquipmentType.IcpOes, CdsSoftware = null, SectionId = w.SectionAId, EquipmentInventoryId = invIcpNoCds.Id };
            // Auto out-of-service + overdue + missing set point -> CalibrationOverdue wins over NeedsSetup.
            var eqAutoOos = new Equipment { Code = invAutoOos.Code, Name = TestData.Unique("AutoOos "), Type = EquipmentType.Incubator, SetPointTemperature = null, SectionId = w.SectionAId, EquipmentInventoryId = invAutoOos.Id };
            // Manual out-of-service + overdue + missing set point -> OutOfService wins over CalibrationOverdue and NeedsSetup.
            var eqManualOos = new Equipment { Code = invManualOos.Code, Name = TestData.Unique("ManualOos "), Type = EquipmentType.Incubator, SetPointTemperature = null, SectionId = w.SectionAId, EquipmentInventoryId = invManualOos.Id };
            // Retired + overdue + missing data system -> Retired wins.
            var eqRetired = new Equipment { Code = invRetired.Code, Name = TestData.Unique("Retired "), Type = EquipmentType.Hplc, CdsSoftware = null, SectionId = w.SectionAId, EquipmentInventoryId = invRetired.Id };
            // Unlinked instruments.
            var eqUnlinkedReady = new Equipment { Code = TestData.Unique("UNLR"), Name = TestData.Unique("Unlinked Ready "), Type = EquipmentType.Balance, SectionId = w.SectionAId };
            var eqUnlinkedNeedsSetup = new Equipment { Code = TestData.Unique("UNLS"), Name = TestData.Unique("Unlinked Needs "), Type = EquipmentType.Incubator, SetPointTemperature = null, SectionId = w.SectionAId };
            // Linked to register row without laboratory.
            var eqMissingLab = new Equipment { Code = invMissingLab.Code, Name = TestData.Unique("MissingLab "), Type = EquipmentType.Balance, SectionId = w.SectionAId, EquipmentInventoryId = invMissingLab.Id };

            arrangeDb.Equipment.AddRange(eqReady, eqIncNoSp, eqHplcNoCds, eqIcpNoCds, eqAutoOos, eqManualOos, eqRetired, eqUnlinkedReady, eqUnlinkedNeedsSetup, eqMissingLab);
            await arrangeDb.SaveChangesAsync();

            readyId = eqReady.Id;
            incNoSpId = eqIncNoSp.Id;
            hplcNoCdsId = eqHplcNoCds.Id;
            icpNoCdsId = eqIcpNoCds.Id;
            autoOosId = eqAutoOos.Id;
            manualOosId = eqManualOos.Id;
            retiredId = eqRetired.Id;
            unlinkedReadyId = eqUnlinkedReady.Id;
            unlinkedNeedsSetupId = eqUnlinkedNeedsSetup.Id;
            missingLabId = eqMissingLab.Id;
        }

        List<EquipmentConfigurationSummaryDto> summary;
        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            summary = await CreateService(actDb).GetConfiguredEquipmentSummaryAsync(w.HeadAId);
        }

        var byId = summary.ToDictionary(x => x.Id);

        Assert.Equal(EquipmentReadiness.Ready, byId[readyId].Readiness);
        Assert.Equal(EquipmentSetupState.Ready, byId[readyId].SetupState);
        Assert.Null(byId[readyId].SetupMissing);
        Assert.True(byId[readyId].IsLinkedToRegister);
        Assert.False(byId[readyId].RegisterLaboratoryMissing);
        Assert.False(byId[readyId].RequiresDataSystem);

        Assert.Equal(EquipmentReadiness.NeedsSetup, byId[incNoSpId].Readiness);
        Assert.Equal(EquipmentSetupState.NeedsSetup, byId[incNoSpId].SetupState);
        Assert.Equal(EquipmentSetupMissing.SetPoint, byId[incNoSpId].SetupMissing);

        Assert.Equal(EquipmentReadiness.NeedsSetup, byId[hplcNoCdsId].Readiness);
        Assert.Equal(EquipmentSetupMissing.DataSystem, byId[hplcNoCdsId].SetupMissing);
        Assert.True(byId[hplcNoCdsId].RequiresDataSystem);

        Assert.Equal(EquipmentReadiness.NeedsSetup, byId[icpNoCdsId].Readiness);
        Assert.Equal(EquipmentSetupMissing.DataSystem, byId[icpNoCdsId].SetupMissing);
        Assert.True(byId[icpNoCdsId].RequiresDataSystem);

        Assert.Equal(EquipmentReadiness.CalibrationOverdue, byId[autoOosId].Readiness);
        Assert.Equal(EquipmentUseStatus.CalibrationOverdue, byId[autoOosId].RegisterUseStatus);
        Assert.True(byId[autoOosId].IsAutoOutOfService);
        Assert.Equal(EquipmentSetupMissing.SetPoint, byId[autoOosId].SetupMissing);
        Assert.Equal(1, byId[autoOosId].CalibrationOverdueDays);

        Assert.Equal(EquipmentReadiness.OutOfService, byId[manualOosId].Readiness);
        Assert.Equal(EquipmentUseStatus.OutOfService, byId[manualOosId].RegisterUseStatus);
        Assert.False(byId[manualOosId].IsAutoOutOfService);
        Assert.Equal(EquipmentSetupMissing.SetPoint, byId[manualOosId].SetupMissing);
        Assert.Equal(1, byId[manualOosId].CalibrationOverdueDays);

        Assert.Equal(EquipmentReadiness.Retired, byId[retiredId].Readiness);
        Assert.Equal(EquipmentUseStatus.Retired, byId[retiredId].RegisterUseStatus);

        Assert.Equal(EquipmentReadiness.NotLinked, byId[unlinkedReadyId].Readiness);
        Assert.False(byId[unlinkedReadyId].IsLinkedToRegister);
        Assert.Null(byId[unlinkedReadyId].RegisterUseStatus);

        Assert.Equal(EquipmentReadiness.NeedsSetup, byId[unlinkedNeedsSetupId].Readiness);
        Assert.False(byId[unlinkedNeedsSetupId].IsLinkedToRegister);
        Assert.Equal(EquipmentSetupMissing.SetPoint, byId[unlinkedNeedsSetupId].SetupMissing);

        Assert.Equal(EquipmentReadiness.NotLinked, byId[missingLabId].Readiness);
        Assert.True(byId[missingLabId].IsLinkedToRegister);
        Assert.True(byId[missingLabId].RegisterLaboratoryMissing);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-006")]
    public async Task Summary_UsesLabCalendarDayForDueTodayAndYesterday_AndPrefersRegisterDueDateWhenLinked()
    {
        var w = await ArrangeWorldAsync();
        // LabToday in Africa/Cairo is 2026-11-16 while UTC date is still 2026-11-15.
        var dueToday = LabToday.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var dueYesterday = LabToday.AddDays(-1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var staleMasterDue = LabToday.AddDays(-10).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        int dueTodayId, dueYesterdayId;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var invToday = AddInventory(arrangeDb, TestData.Unique("DTOD"), w.SectionAId, dueDate: dueToday);
            var invYesterday = AddInventory(arrangeDb, TestData.Unique("DYST"), w.SectionAId, dueDate: dueYesterday);
            await arrangeDb.SaveChangesAsync();

            var eqToday = new Equipment
            {
                Code = invToday.Code,
                Name = TestData.Unique("DueToday "),
                Type = EquipmentType.Balance,
                SectionId = w.SectionAId,
                EquipmentInventoryId = invToday.Id,
                // Stale date on master row must be ignored when linked to the register.
                CalibrationDueDate = staleMasterDue
            };
            var eqYesterday = new Equipment
            {
                Code = invYesterday.Code,
                Name = TestData.Unique("DueYesterday "),
                Type = EquipmentType.Balance,
                SectionId = w.SectionAId,
                EquipmentInventoryId = invYesterday.Id,
                CalibrationDueDate = dueToday
            };
            arrangeDb.Equipment.AddRange(eqToday, eqYesterday);
            await arrangeDb.SaveChangesAsync();

            dueTodayId = eqToday.Id;
            dueYesterdayId = eqYesterday.Id;
        }

        List<EquipmentConfigurationSummaryDto> summary;
        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            summary = await CreateService(actDb).GetConfiguredEquipmentSummaryAsync(w.HeadAId);
        }

        var todayRow = summary.Single(x => x.Id == dueTodayId);
        Assert.Equal(EquipmentReadiness.Ready, todayRow.Readiness);
        Assert.Null(todayRow.CalibrationOverdueDays);
        Assert.Equal(dueToday, todayRow.CalibrationDueDate);

        var yesterdayRow = summary.Single(x => x.Id == dueYesterdayId);
        Assert.Equal(EquipmentReadiness.CalibrationOverdue, yesterdayRow.Readiness);
        Assert.Equal(1, yesterdayRow.CalibrationOverdueDays);
        Assert.Equal(dueYesterday, yesterdayRow.CalibrationDueDate);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-006")]
    public async Task Summary_CountsOnlyActiveProgramsForAutoclaveReadiness_AndFiltersByLaboratoryScope()
    {
        var w = await ArrangeWorldAsync();
        var dueFuture = LabToday.AddDays(30).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        int inactiveOnlyId, withActiveId, labBId;

        await using (var arrangeDb = _fixture.CreateDbContext(FixedClock()))
        {
            arrangeDb.CurrentUserId = w.HeadAId;
            var invInactive = AddInventory(arrangeDb, TestData.Unique("AI"), w.SectionAId, dueDate: dueFuture);
            var invActive = AddInventory(arrangeDb, TestData.Unique("AA"), w.SectionAId, dueDate: dueFuture);
            var invLabB = AddInventory(arrangeDb, TestData.Unique("LB"), w.SectionBId, dueDate: dueFuture);
            await arrangeDb.SaveChangesAsync();

            var eqInactive = new Equipment { Code = invInactive.Code, Name = TestData.Unique("AutInactive "), Type = EquipmentType.Autoclave, SectionId = w.SectionAId, EquipmentInventoryId = invInactive.Id };
            var eqActive = new Equipment { Code = invActive.Code, Name = TestData.Unique("AutActive "), Type = EquipmentType.Autoclave, SectionId = w.SectionAId, EquipmentInventoryId = invActive.Id };
            var eqLabB = new Equipment { Code = invLabB.Code, Name = TestData.Unique("LabBOther "), Type = EquipmentType.Balance, SectionId = w.SectionBId, EquipmentInventoryId = invLabB.Id };
            arrangeDb.Equipment.AddRange(eqInactive, eqActive, eqLabB);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.AutoclavePrograms.AddRange(
                new AutoclaveProgram
                {
                    EquipmentId = eqInactive.Id,
                    ProgramCode = "P01",
                    ProgramName = "Inactive only",
                    LoadType = "Media",
                    Temperature = 121m,
                    CycleTimeMinutes = 15,
                    IsActive = false,
                    CreatedByUserId = w.HeadAId,
                    CreatedAt = FixedUtc,
                    LastModifiedByUserId = w.HeadAId,
                    LastModifiedAt = FixedUtc
                },
                new AutoclaveProgram
                {
                    EquipmentId = eqActive.Id,
                    ProgramCode = "P01",
                    ProgramName = "Inactive old",
                    LoadType = "Media",
                    Temperature = 121m,
                    CycleTimeMinutes = 15,
                    IsActive = false,
                    CreatedByUserId = w.HeadAId,
                    CreatedAt = FixedUtc,
                    LastModifiedByUserId = w.HeadAId,
                    LastModifiedAt = FixedUtc
                },
                new AutoclaveProgram
                {
                    EquipmentId = eqActive.Id,
                    ProgramCode = "P02",
                    ProgramName = "Active media",
                    LoadType = "Media",
                    Temperature = 121m,
                    CycleTimeMinutes = 20,
                    IsActive = true,
                    CreatedByUserId = w.HeadAId,
                    CreatedAt = FixedUtc,
                    LastModifiedByUserId = w.HeadAId,
                    LastModifiedAt = FixedUtc
                });
            await arrangeDb.SaveChangesAsync();

            inactiveOnlyId = eqInactive.Id;
            withActiveId = eqActive.Id;
            labBId = eqLabB.Id;
        }

        List<EquipmentConfigurationSummaryDto> headASummary;
        await using (var actDb = _fixture.CreateDbContext(FixedClock()))
        {
            headASummary = await CreateService(actDb).GetConfiguredEquipmentSummaryAsync(w.HeadAId);
        }

        var inactiveRow = headASummary.Single(x => x.Id == inactiveOnlyId);
        Assert.Equal(1, inactiveRow.ConfiguredProgramCount);
        Assert.Equal(0, inactiveRow.ActiveProgramCount);
        Assert.Equal(EquipmentSetupState.NeedsSetup, inactiveRow.SetupState);
        Assert.Equal(EquipmentSetupMissing.ActiveProgram, inactiveRow.SetupMissing);
        Assert.Equal(EquipmentReadiness.NeedsSetup, inactiveRow.Readiness);

        var activeRow = headASummary.Single(x => x.Id == withActiveId);
        Assert.Equal(2, activeRow.ConfiguredProgramCount);
        Assert.Equal(1, activeRow.ActiveProgramCount);
        Assert.Equal(EquipmentSetupState.Ready, activeRow.SetupState);
        Assert.Null(activeRow.SetupMissing);
        Assert.Equal(EquipmentReadiness.Ready, activeRow.Readiness);

        Assert.DoesNotContain(headASummary, x => x.Id == labBId);
    }
}
