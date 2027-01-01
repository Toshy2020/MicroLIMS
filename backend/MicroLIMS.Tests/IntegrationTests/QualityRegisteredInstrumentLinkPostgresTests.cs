using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Search;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Quality;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class QualityRegisteredInstrumentLinkPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "Registered-instrument-link-test";

    private sealed class MutableClock(DateTime initialUtc) : TimeProvider
    {
        public DateTime CurrentUtc { get; set; } = initialUtc;
        public override DateTimeOffset GetUtcNow() => new(CurrentUtc, TimeSpan.Zero);
    }

    private static DateTime Utc(int year, int month, int day, int hour = 10) =>
        new(year, month, day, hour, 0, 0, DateTimeKind.Utc);

    private MicroLimsDbContext Context(TimeProvider clock, int? actor = null)
    {
        var db = fixture.CreateDbContext(clock);
        db.CurrentUserId = actor;
        return db;
    }

    private static QualityRecordCore Core(MicroLimsDbContext db, TimeProvider clock)
    {
        var permissions = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        return new QualityRecordCore(db, permissions, scope, new ReferenceNumberGenerator(db, clock),
            new ElectronicSignatureService(db, clock), clock);
    }

    private static DeviationService Deviations(MicroLimsDbContext db, TimeProvider clock)
    {
        var permissions = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        return new DeviationService(db, Core(db, clock), permissions, scope,
            new SegregationOfDutiesGuard(db), new LabClock(clock, TimeZoneInfo.Utc),
            new QualityDueDateService(db));
    }

    private static QualityLinkService Links(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, Core(db, clock), new PermissionService(db), new UserSectionScopeService(db), clock);

    private static QualityQueryService Queries(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, Core(db, clock), Links(db, clock), new LabClock(clock, TimeZoneInfo.Utc));

    private static ChangeControlService ChangeControls(MicroLimsDbContext db, TimeProvider clock)
    {
        var permissions = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        var core = Core(db, clock);
        var config = new QualityConfigService(db, core, permissions, scope, clock);
        return new ChangeControlService(db, core, permissions, scope,
            new LabClock(clock, TimeZoneInfo.Utc), new QualityDueDateService(db), config);
    }

    private static async Task<int> CreateUserAsync(MicroLimsDbContext db, RoleType role, int sectionId,
        bool viewAll = false)
    {
        var key = TestData.Unique("reginst-");
        var user = new User
        {
            FullName = TestData.Unique("User "),
            Username = key,
            IsActive = true,
            Role = new Role { Name = key, Type = role, IsActive = true },
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password, 4)
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var codes = new HashSet<string>(StringComparer.Ordinal)
        {
            PermissionConstants.QualityView,
            PermissionConstants.QualityRaise
        };
        if (role == RoleType.SectionHead)
            codes.UnionWith([PermissionConstants.QualityInvestigate, PermissionConstants.QualityLabConclude]);
        if (role == RoleType.Qa)
            codes.Add(PermissionConstants.QualityApprove);
        if (viewAll)
            codes.Add(PermissionConstants.SectionsViewAll);

        var permissionIds = await db.Permissions.AsNoTracking()
            .Where(p => codes.Contains(p.Code)).Select(p => p.Id).ToListAsync();
        db.RolePermissions.AddRange(permissionIds.Select(id => new RolePermission
        {
            RoleId = user.RoleId,
            PermissionId = id
        }));

        var deptId = await db.DocumentSections.AsNoTracking()
            .Where(s => s.Id == sectionId).Select(s => s.DepartmentId).SingleAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = user.Id,
            DepartmentId = deptId,
            SectionId = sectionId
        });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<(int SecA, int SecB)> ActiveSectionsAsync(MicroLimsDbContext db)
    {
        var sections = await db.DocumentSections.AsNoTracking()
            .Where(s => s.IsActive).OrderBy(s => s.Id).Select(s => s.Id).Take(2).ToListAsync();
        Assert.Equal(2, sections.Count);
        return (sections[0], sections[1]);
    }

    private static async Task<int> AllocateMatchingIdAsync(MicroLimsDbContext db)
    {
        var maxEquip = await db.Equipment.AsNoTracking().Select(e => (int?)e.Id).MaxAsync() ?? 0;
        var maxInv = await db.EquipmentInventories.AsNoTracking().Select(e => (int?)e.Id).MaxAsync() ?? 0;
        var sharedId = Math.Max(maxEquip, maxInv) + 1;
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""SELECT setval(pg_get_serial_sequence('"Equipment"', 'Id'), {sharedId}, true)""");
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""SELECT setval(pg_get_serial_sequence('"EquipmentInventories"', 'Id'), {sharedId}, true)""");
        return sharedId;
    }

    private static EquipmentInventory NewRegisterRow(int createdByUserId, int? sectionId, string code,
        string instrumentType, int? explicitId = null)
    {
        var row = new EquipmentInventory
        {
            Code = code,
            InstrumentType = instrumentType,
            ManufacturerName = TestData.Unique("Maker "),
            Location = TestData.Unique("Room "),
            Status = EquipmentOperationalStatus.InService,
            SectionId = sectionId,
            CreatedByUserId = createdByUserId,
            CreatedAt = Utc(2096, 1, 1),
            LastModifiedAt = Utc(2096, 1, 1)
        };
        if (explicitId is int id) row.Id = id;
        return row;
    }

    private static Equipment NewConfigRow(int sectionId, string code, string name, int? explicitId = null)
    {
        var row = new Equipment
        {
            Code = code,
            Name = name,
            Type = EquipmentType.Incubator,
            SectionId = sectionId
        };
        if (explicitId is int id) row.Id = id;
        return row;
    }

    [PostgresFact]
    public async Task Registered_instrument_and_configuration_equipment_with_same_id_resolve_independently_and_audit()
    {
        var clock = new MutableClock(Utc(2096, 2, 1, 9));
        int secA, headA, sharedId;
        var cfgCode = TestData.Unique("CFG-");
        var cfgName = TestData.Unique("Config Incubator ");
        var regCode = TestData.Unique("REG-");
        var regType = TestData.Unique("Register Analytical Balance ");

        await using (var arrange = Context(clock))
        {
            (secA, _) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA);
            arrange.CurrentUserId = headA;
            sharedId = await AllocateMatchingIdAsync(arrange);
            arrange.Equipment.Add(NewConfigRow(secA, cfgCode, cfgName, sharedId));
            arrange.EquipmentInventories.Add(NewRegisterRow(headA, secA, regCode, regType, sharedId));
            await arrange.SaveChangesAsync();
        }

        DeviationDto regDev;
        DeviationDto cfgDev;
        await using (var act = Context(clock, headA))
        {
            var devSvc = Deviations(act, clock);
            regDev = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                "Balance drift", "Register instrument drift", clock.CurrentUtc, null, "Stopped use",
                secA, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, sharedId)]), null, headA);
            cfgDev = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                "Incubator temp", "Config equipment alarm", clock.CurrentUtc, null, "Checked load",
                secA, [new QualityLinkRequest(QualityLinkTargetType.Equipment, sharedId)]), null, headA);
        }

        await using (var assertDb = Context(clock))
        {
            var regLink = await assertDb.QualityRecordLinks.AsNoTracking()
                .SingleAsync(l => l.RecordId == regDev.Id);
            Assert.Equal(QualityLinkTargetType.RegisteredInstrument, regLink.TargetType);
            Assert.Equal(21, (int)regLink.TargetType);
            Assert.Equal(sharedId, regLink.TargetId);

            var linkAudit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(QualityRecordLink)
                    && a.EntityId == regLink.Id.ToString() && a.Action == "Create");
            Assert.Equal(headA, linkAudit.UserId);
            Assert.Null(linkAudit.PreviousValue);
            Assert.Contains($"\"TargetType\":{(int)QualityLinkTargetType.RegisteredInstrument}", linkAudit.NewValue);
            Assert.Contains($"\"TargetId\":{sharedId}", linkAudit.NewValue);

            var cfgLink = await assertDb.QualityRecordLinks.AsNoTracking()
                .SingleAsync(l => l.RecordId == cfgDev.Id);
            Assert.Equal(QualityLinkTargetType.Equipment, cfgLink.TargetType);
            Assert.Equal(sharedId, cfgLink.TargetId);
        }

        await using (var actRead = Context(clock, headA))
        {
            var linkSvc = Links(actRead, clock);

            var regResolved = Assert.Single((await linkSvc.ResolvePagedAsync(regDev.Id, headA, 0, 25)).Items);
            Assert.Equal(QualityLinkTargetType.RegisteredInstrument, regResolved.TargetType);
            Assert.Equal(regCode, regResolved.Number);
            Assert.Equal(regType, regResolved.Label);
            Assert.Equal($"/inventory/equipment/{sharedId}", regResolved.Route);
            Assert.False(regResolved.IsRestricted);

            var cfgResolved = Assert.Single((await linkSvc.ResolvePagedAsync(cfgDev.Id, headA, 0, 25)).Items);
            Assert.Equal(QualityLinkTargetType.Equipment, cfgResolved.TargetType);
            Assert.Equal(cfgCode, cfgResolved.Number);
            Assert.Equal(cfgName, cfgResolved.Label);
            Assert.Equal($"/laboratory-configuration/equipment?id={sharedId}", cfgResolved.Route);
            Assert.False(cfgResolved.IsRestricted);

            var forReg = await linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, sharedId, headA);
            Assert.Equal([regDev.Id], forReg.Select(r => r.Id));

            var forCfg = await linkSvc.ForTargetAsync(QualityLinkTargetType.Equipment, sharedId, headA);
            Assert.Equal([cfgDev.Id], forCfg.Select(r => r.Id));
        }
    }

    [PostgresFact]
    public async Task Change_control_search_finds_the_configuration_item_and_never_the_register_or_another_laboratory()
    {
        var clock = new MutableClock(Utc(2096, 2, 1, 9));
        int secA, headA, headB, configId;
        var name = TestData.Unique("Shared Incubator ");
        var configCode = TestData.Unique("CC-CFG-");

        await using (var arrange = Context(clock))
        {
            (secA, var secB) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA);
            headB = await CreateUserAsync(arrange, RoleType.SectionHead, secB);
            arrange.CurrentUserId = headA;
            var config = NewConfigRow(secA, configCode, name);
            arrange.Equipment.Add(config);
            arrange.EquipmentInventories.Add(NewRegisterRow(headA, secA, TestData.Unique("CC-REG-"), name));
            await arrange.SaveChangesAsync();
            configId = config.Id;
        }

        int hitId;
        await using (var act = Context(clock, headA))
        {
            var search = new GlobalSearchService(act, new UserSectionScopeService(act));
            var found = await search.SearchAsync(new GlobalSearchRequest(name, "ConfiguredEquipment"), headA);
            var category = Assert.Single(found.Categories);
            Assert.Equal("ConfiguredEquipment", category.CategoryName);
            var hit = Assert.Single(category.Items);
            Assert.Equal(configCode, hit.Subtitle);
            hitId = hit.Id;

            var general = await search.SearchAsync(new GlobalSearchRequest(name), headA);
            Assert.DoesNotContain(general.Categories, c => c.CategoryName == "ConfiguredEquipment");
            var instrument = Assert.Single(general.Categories.Single(c => c.CategoryName == "Equipment").Items);
            Assert.Equal($"/inventory/equipment/{instrument.Id}", instrument.NavigationTarget);

            var other = await search.SearchAsync(new GlobalSearchRequest(name, "ConfiguredEquipment"), headB);
            Assert.Empty(other.Categories);
        }
        Assert.Equal(configId, hitId);
    }

    [PostgresFact]
    public async Task Other_laboratory_user_is_refused_and_batch_marks_link_restricted()
    {
        var clock = new MutableClock(Utc(2096, 2, 2, 9));
        int secA, secB, headA, headB, qa, regAId, siteDevId, secBDevId;
        var regACode = TestData.Unique("REGA-");
        var regAType = TestData.Unique("Secret LabA Instrument ");

        await using (var arrange = Context(clock))
        {
            (secA, secB) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA);
            headB = await CreateUserAsync(arrange, RoleType.SectionHead, secB);
            qa = await CreateUserAsync(arrange, RoleType.Qa, secA, viewAll: true);
            arrange.CurrentUserId = headA;

            var regA = NewRegisterRow(headA, secA, regACode, regAType);
            arrange.EquipmentInventories.Add(regA);
            await arrange.SaveChangesAsync();
            regAId = regA.Id;

            var devSvc = Deviations(arrange, clock);
            var siteDev = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                "Site dev for LabA instrument", "Desc", clock.CurrentUtc, null, "Immediate",
                null, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, regAId)]), null, qa);
            siteDevId = siteDev.Id;

            var secBDev = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                "LabB dev", "Desc", clock.CurrentUtc, null, "Immediate", secB, []), null, headB);
            secBDevId = secBDev.Id;
        }

        await using (var actOther = Context(clock, headB))
        {
            var devSvc = Deviations(actOther, clock);
            var linkSvc = Links(actOther, clock);

            var raiseEx = await Assert.ThrowsAsync<NotFoundException>(() =>
                devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "Cross-lab raise", "Desc", clock.CurrentUtc, null, "Immediate",
                    secB, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, regAId)]), null, headB));
            Assert.Equal(MessageCodes.QualityNotFound, raiseEx.Code);

            var secBVersion = await actOther.QualityRecords.AsNoTracking()
                .Where(r => r.Id == secBDevId).Select(r => r.Version).SingleAsync();
            var addEx = await Assert.ThrowsAsync<NotFoundException>(() =>
                linkSvc.AddAsync(secBDevId, QualityLinkTargetType.RegisteredInstrument, regAId, headB, secBVersion));
            Assert.Equal(MessageCodes.QualityNotFound, addEx.Code);

            var forEx = await Assert.ThrowsAsync<NotFoundException>(() =>
                linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, regAId, headB));
            Assert.Equal(MessageCodes.QualityNotFound, forEx.Code);

            var restrictedLink = Assert.Single((await linkSvc.ResolvePagedAsync(siteDevId, headB, 0, 25)).Items);
            Assert.True(restrictedLink.IsRestricted);
            Assert.Equal(regACode, restrictedLink.Number);
            Assert.Null(restrictedLink.Label);
            Assert.Null(restrictedLink.Route);
        }

        await using (var actSame = Context(clock, headA))
        {
            var linkSvc = Links(actSame, clock);
            var readableLink = Assert.Single((await linkSvc.ResolvePagedAsync(siteDevId, headA, 0, 25)).Items);
            Assert.False(readableLink.IsRestricted);
            Assert.Equal(regACode, readableLink.Number);
            Assert.Equal(regAType, readableLink.Label);
            Assert.Equal($"/inventory/equipment/{regAId}", readableLink.Route);
        }

        await using (var assertDb = Context(clock))
        {
            var links = await assertDb.QualityRecordLinks.AsNoTracking()
                .Where(l => l.RecordId == secBDevId).ToListAsync();
            Assert.Empty(links);
        }
    }

    [PostgresFact]
    public async Task Null_laboratory_registered_instrument_is_readable_only_by_view_all_holder()
    {
        var clock = new MutableClock(Utc(2096, 2, 3, 9));
        int secA, headA, qa, nullRegId, siteDevId;
        var nullCode = TestData.Unique("REGN-");
        var nullType = TestData.Unique("Legacy Unassigned Meter ");

        await using (var arrange = Context(clock))
        {
            (secA, _) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA, viewAll: false);
            qa = await CreateUserAsync(arrange, RoleType.Qa, secA, viewAll: true);
            arrange.CurrentUserId = qa;

            var nullReg = NewRegisterRow(qa, null, nullCode, nullType);
            arrange.EquipmentInventories.Add(nullReg);
            await arrange.SaveChangesAsync();
            nullRegId = nullReg.Id;
        }

        await using (var actQa = Context(clock, qa))
        {
            var dev = await Deviations(actQa, clock).RaiseAsync(new RaiseDeviationRequest(
                "Legacy instrument dev", "Desc", clock.CurrentUtc, null, "Immediate",
                null, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, nullRegId)]), null, qa);
            siteDevId = dev.Id;
        }

        await using (var actHead = Context(clock, headA))
        {
            var devSvc = Deviations(actHead, clock);
            var linkSvc = Links(actHead, clock);

            var raiseEx = await Assert.ThrowsAsync<NotFoundException>(() =>
                devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "Should fail", "Desc", clock.CurrentUtc, null, "Immediate",
                    secA, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, nullRegId)]), null, headA));
            Assert.Equal(MessageCodes.QualityNotFound, raiseEx.Code);

            var forEx = await Assert.ThrowsAsync<NotFoundException>(() =>
                linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, nullRegId, headA));
            Assert.Equal(MessageCodes.QualityNotFound, forEx.Code);

            var batch = Assert.Single((await linkSvc.ResolvePagedAsync(siteDevId, headA, 0, 25)).Items);
            Assert.True(batch.IsRestricted);
            Assert.Equal(nullCode, batch.Number);
            Assert.Null(batch.Label);
            Assert.Null(batch.Route);
        }

        await using (var actQaRead = Context(clock, qa))
        {
            var linkSvc = Links(actQaRead, clock);
            var forTarget = await linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, nullRegId, qa);
            Assert.Contains(forTarget, r => r.Id == siteDevId);

            var batch = Assert.Single((await linkSvc.ResolvePagedAsync(siteDevId, qa, 0, 25)).Items);
            Assert.False(batch.IsRestricted);
            Assert.Equal(nullCode, batch.Number);
            Assert.Equal(nullType, batch.Label);
            Assert.Equal($"/inventory/equipment/{nullRegId}", batch.Route);
        }

        await using (var assertDb = Context(clock))
        {
            var link = await assertDb.QualityRecordLinks.AsNoTracking()
                .SingleAsync(l => l.RecordId == siteDevId);
            Assert.Equal(QualityLinkTargetType.RegisteredInstrument, link.TargetType);
            Assert.Equal(nullRegId, link.TargetId);
            var audit = await assertDb.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityName == nameof(QualityRecordLink)
                    && a.EntityId == link.Id.ToString() && a.Action == "Create");
            Assert.Equal(qa, audit.UserId);
            Assert.Contains($"\"TargetId\":{nullRegId}", audit.NewValue);
        }
    }

    [PostgresFact]
    public async Task Unknown_registered_instrument_id_is_refused_including_configuration_only_id()
    {
        var clock = new MutableClock(Utc(2096, 2, 4, 9));
        int secA, headA, cfgOnlyId;

        await using (var arrange = Context(clock))
        {
            (secA, _) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA);
            arrange.CurrentUserId = headA;

            var maxEquip = await arrange.Equipment.AsNoTracking().Select(e => (int?)e.Id).MaxAsync() ?? 0;
            var maxInv = await arrange.EquipmentInventories.AsNoTracking().Select(e => (int?)e.Id).MaxAsync() ?? 0;
            cfgOnlyId = Math.Max(maxEquip, maxInv) + 1;
            await arrange.Database.ExecuteSqlInterpolatedAsync(
                $"""SELECT setval(pg_get_serial_sequence('"Equipment"', 'Id'), {cfgOnlyId}, true)""");
            arrange.Equipment.Add(NewConfigRow(secA, TestData.Unique("CFGONLY-"), TestData.Unique("Config Only "), cfgOnlyId));
            await arrange.SaveChangesAsync();
        }

        await using (var act = Context(clock, headA))
        {
            var devSvc = Deviations(act, clock);
            var linkSvc = Links(act, clock);

            var cfgOnlyRaise = await Assert.ThrowsAsync<NotFoundException>(() =>
                devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "Wrong table id", "Desc", clock.CurrentUtc, null, "Immediate",
                    secA, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, cfgOnlyId)]), null, headA));
            Assert.Equal(MessageCodes.QualityNotFound, cfgOnlyRaise.Code);

            var cfgOnlyFor = await Assert.ThrowsAsync<NotFoundException>(() =>
                linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, cfgOnlyId, headA));
            Assert.Equal(MessageCodes.QualityNotFound, cfgOnlyFor.Code);

            var missingId = int.MaxValue - 42;
            var missingRaise = await Assert.ThrowsAsync<NotFoundException>(() =>
                devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "Missing id", "Desc", clock.CurrentUtc, null, "Immediate",
                    secA, [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, missingId)]), null, headA));
            Assert.Equal(MessageCodes.QualityNotFound, missingRaise.Code);

            var missingFor = await Assert.ThrowsAsync<NotFoundException>(() =>
                linkSvc.ForTargetAsync(QualityLinkTargetType.RegisteredInstrument, missingId, headA));
            Assert.Equal(MessageCodes.QualityNotFound, missingFor.Code);
        }
    }

    [PostgresFact]
    public async Task Repeat_cause_trends_count_registered_instruments_and_restrict_labels()
    {
        var clock = new MutableClock(Utc(2096, 6, 1, 10));
        int secA, secB, headA, ownerA, qa, causeId, classId, regBId, nullRegId;
        var regBCode = TestData.Unique("TRB-");
        var regBType = TestData.Unique("Secret LabB Spectrophotometer ");
        var nullCode = TestData.Unique("TRN-");
        var nullType = TestData.Unique("Secret Unassigned Osmometer ");

        await using (var arrange = Context(clock))
        {
            (secA, secB) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA, viewAll: false);
            ownerA = await CreateUserAsync(arrange, RoleType.SectionHead, secA, viewAll: false);
            qa = await CreateUserAsync(arrange, RoleType.Qa, secA, viewAll: true);
            arrange.CurrentUserId = qa;

            var classification = new QualityClassification { Name = TestData.Unique("Cls "), IsActive = true };
            arrange.QualityClassifications.Add(classification);
            var regB = NewRegisterRow(qa, secB, regBCode, regBType);
            var nullReg = NewRegisterRow(qa, null, nullCode, nullType);
            arrange.EquipmentInventories.AddRange(regB, nullReg);
            await arrange.SaveChangesAsync();
            classId = classification.Id;
            regBId = regB.Id;
            nullRegId = nullReg.Id;
            causeId = await arrange.OosCauseCategories.AsNoTracking().Where(c => c.IsActive).Select(c => c.Id).FirstAsync();

            var devSvc = Deviations(arrange, clock);
            // Two inside 10-day window (Jun 1 & Jun 5) + one outside (Aug 1) -> cluster count must be 2
            foreach (var day in new[] { Utc(2096, 6, 1, 12), Utc(2096, 6, 5, 12), Utc(2096, 8, 1, 12) })
            {
                clock.CurrentUtc = day;
                var d = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "RegB repeat", "Desc", day, null, "Immediate", null,
                    [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, regBId)]), null, qa);
                d = await devSvc.AssessAsync(d.Id,
                    new AssessDeviationRequest(true, classId, ownerA, new DateOnly(2096, 8, 20), Password), d.Version, qa);
                await devSvc.SaveInvestigationAsync(d.Id,
                    new SaveDeviationInvestigationRequest("Impact", causeId, "Cause", "Actions"), d.Version, ownerA);
            }

            // Two null-laboratory register instrument deviations inside 10-day window
            foreach (var day in new[] { Utc(2096, 6, 2, 12), Utc(2096, 6, 6, 12) })
            {
                clock.CurrentUtc = day;
                var d = await devSvc.RaiseAsync(new RaiseDeviationRequest(
                    "NullReg repeat", "Desc", day, null, "Immediate", null,
                    [new QualityLinkRequest(QualityLinkTargetType.RegisteredInstrument, nullRegId)]), null, qa);
                d = await devSvc.AssessAsync(d.Id,
                    new AssessDeviationRequest(true, classId, ownerA, new DateOnly(2096, 8, 20), Password), d.Version, qa);
                await devSvc.SaveInvestigationAsync(d.Id,
                    new SaveDeviationInvestigationRequest("Impact", causeId, "Cause", "Actions"), d.Version, ownerA);
            }
        }

        clock.CurrentUtc = Utc(2096, 8, 10, 10);

        await using (var actQa = Context(clock, qa))
        {
            var report = await Queries(actQa, clock).GetTrendsAsync("type", Utc(2096, 6, 1, 0), Utc(2096, 8, 5, 0), 10, qa);

            var regBRepeat = Assert.Single(report.RepeatCauses, r =>
                r.CauseCategoryId == causeId && r.TargetType == QualityLinkTargetType.RegisteredInstrument && r.TargetId == regBId);
            Assert.Equal(2, regBRepeat.OccurrenceCount);
            Assert.Equal(regBType, regBRepeat.TargetLabel);

            var nullRepeat = Assert.Single(report.RepeatCauses, r =>
                r.CauseCategoryId == causeId && r.TargetType == QualityLinkTargetType.RegisteredInstrument && r.TargetId == nullRegId);
            Assert.Equal(2, nullRepeat.OccurrenceCount);
            Assert.Equal(nullType, nullRepeat.TargetLabel);
        }

        await using (var actHead = Context(clock, headA))
        {
            var report = await Queries(actHead, clock).GetTrendsAsync("type", Utc(2096, 6, 1, 0), Utc(2096, 8, 5, 0), 10, headA);

            var regBRepeat = Assert.Single(report.RepeatCauses, r =>
                r.CauseCategoryId == causeId && r.TargetType == QualityLinkTargetType.RegisteredInstrument && r.TargetId == regBId);
            Assert.Equal(2, regBRepeat.OccurrenceCount);
            Assert.Equal($"{regBCode} (Restricted)", regBRepeat.TargetLabel);
            Assert.DoesNotContain(regBType, regBRepeat.TargetLabel);

            var nullRepeat = Assert.Single(report.RepeatCauses, r =>
                r.CauseCategoryId == causeId && r.TargetType == QualityLinkTargetType.RegisteredInstrument && r.TargetId == nullRegId);
            Assert.Equal(2, nullRepeat.OccurrenceCount);
            Assert.Equal($"{nullCode} (Restricted)", nullRepeat.TargetLabel);
            Assert.DoesNotContain(nullType, nullRepeat.TargetLabel);
        }
    }

    [PostgresFact]
    public async Task Change_control_refuses_registered_instrument_as_affected_record()
    {
        var clock = new MutableClock(Utc(2096, 2, 5, 9));
        int secA, headA, regAId, changeId;
        uint changeVersion;

        await using (var arrange = Context(clock))
        {
            (secA, _) = await ActiveSectionsAsync(arrange);
            headA = await CreateUserAsync(arrange, RoleType.SectionHead, secA);
            arrange.CurrentUserId = headA;

            var regA = NewRegisterRow(headA, secA, TestData.Unique("REGC-"), TestData.Unique("Instrument "));
            arrange.EquipmentInventories.Add(regA);
            await arrange.SaveChangesAsync();
            regAId = regA.Id;

            var proposed = await ChangeControls(arrange, clock).ProposeAsync(
                new ProposeChangeControlRequest("Valid change", "Desc", "Reason", secA, [], headA), headA);
            changeId = proposed.Id;
            changeVersion = proposed.Version;
        }

        await using (var act = Context(clock, headA))
        {
            var ccSvc = ChangeControls(act, clock);
            var linkSvc = Links(act, clock);

            var proposeEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ccSvc.ProposeAsync(new ProposeChangeControlRequest(
                    "Invalid affected", "Desc", "Reason", secA,
                    [new ChangeControlAffectedInput(QualityLinkTargetType.RegisteredInstrument, regAId, null)], headA), headA));
            Assert.Equal(MessageCodes.ChangeControlInvalidAffectedType, proposeEx.Code);

            var addAffectedEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ccSvc.AddAffectedAsync(changeId,
                    new ChangeControlAffectedInput(QualityLinkTargetType.RegisteredInstrument, regAId, null),
                    changeVersion, headA));
            Assert.Equal(MessageCodes.ChangeControlInvalidAffectedType, addAffectedEx.Code);

            var addLinkEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                linkSvc.AddAsync(changeId, QualityLinkTargetType.RegisteredInstrument, regAId,
                    headA, changeVersion, isAffectedByChange: true));
            Assert.Equal(MessageCodes.ChangeControlInvalidAffectedType, addLinkEx.Code);
        }

        await using (var assertDb = Context(clock))
        {
            var affected = await assertDb.QualityRecordLinks.AsNoTracking()
                .Where(l => l.TargetType == QualityLinkTargetType.RegisteredInstrument
                    && l.TargetId == regAId && l.IsAffectedByChange)
                .ToListAsync();
            Assert.Empty(affected);
        }
    }
}
