using System.Text;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Instruments.FrameParsers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class CapturedValuePostgresTests
{
    private readonly PostgresTestFixture _fixture;

    public CapturedValuePostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static IFrameParserRegistry CreateParserRegistry() =>
        new FrameParserRegistry(new IFrameParser[]
        {
            new MtSicsFrameParser(),
            new SbiFrameParser(),
            new PatternFrameParser()
        });

    private static InstrumentReadingService NewReadingService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        return new InstrumentReadingService(
            db,
            new UserSectionScopeService(db),
            CreateParserRegistry(),
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            labClock);
    }

    private static CapturedValueService NewCapturedValueService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        return new CapturedValueService(db, labClock);
    }

    private static BalanceCheckService NewBalanceCheckService(MicroLimsDbContext db, TimeProvider? clock = null)
    {
        var effectiveTime = clock ?? TimeProvider.System;
        var labClock = new LabClock(effectiveTime, LabClock.Default.LabTimeZone);
        return new BalanceCheckService(
            db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, effectiveTime),
            new DatabaseSequenceHelper(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), effectiveTime),
            new CapturedValueService(db, labClock),
            clock: labClock);
    }

    private async Task<(int DepartmentId, int SectionId)> SeedLabAsync()
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var dept = new DocumentDepartment
        {
            Name = $"CV Dept {uid}",
            Code = $"CVD-{uid}".ToUpperInvariant(),
            IsActive = true
        };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var section = new DocumentSection
        {
            Name = $"CV Lab {uid}",
            Code = $"CVL-{uid}".ToUpperInvariant(),
            DepartmentId = dept.Id,
            IsActive = true
        };
        arrangeDb.DocumentSections.Add(section);
        await arrangeDb.SaveChangesAsync();

        return (dept.Id, section.Id);
    }

    private async Task<int> SeedUserInLabAsync(RoleType roleType, int departmentId, int sectionId, string password = "CaptureTest1!")
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();
        var roleId = await arrangeDb.Roles.AsNoTracking()
            .Where(r => r.Type == roleType)
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            FullName = $"CV {roleType} {uid}",
            Username = $"cv_{roleType}_{uid}".ToLowerInvariant(),
            PasswordHash = TestPasswords.Hash(password),
            RoleId = roleId,
            IsActive = true
        };
        arrangeDb.Users.Add(user);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = user.Id,
            DepartmentId = departmentId,
            SectionId = sectionId
        });
        await arrangeDb.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> SeedInstrumentWithFormatAsync(
        int sectionId,
        EquipmentType type,
        string parserKey,
        string configJson = "{}",
        DateTime? calibrationDueDate = null,
        bool formatActive = true)
    {
        var uid = Guid.NewGuid().ToString("N")[..8];
        await using var arrangeDb = _fixture.CreateDbContext();

        var format = new InstrumentFormat
        {
            Name = $"CV-Fmt-{parserKey}-{uid}",
            Kind = InstrumentFormatKind.Frame,
            IsActive = formatActive,
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        };
        format.Versions.Add(new InstrumentFormatVersion
        {
            VersionNo = 1,
            ParserKey = parserKey,
            ConfigJson = configJson,
            CreatedAtUtc = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc),
            CreatedByUserId = _fixture.SeededUserId
        });
        arrangeDb.InstrumentFormats.Add(format);
        await arrangeDb.SaveChangesAsync();

        var eq = new Equipment
        {
            Name = $"Inst {uid}",
            Code = $"INS-{uid}",
            Type = type,
            SectionId = sectionId,
            InstrumentFormatId = format.Id,
            CalibrationDueDate = calibrationDueDate
        };
        arrangeDb.Equipment.Add(eq);
        await arrangeDb.SaveChangesAsync();

        return eq.Id;
    }

    [PostgresFact]
    public void ValueSource_enum_names_and_numbers_are_pinned()
    {
        var actual = Enum.GetValues<ValueSource>()
            .Select(v => (v.ToString(), (int)v))
            .ToArray();

        Assert.Equal(
            new[]
            {
                ("Manual", 1),
                ("Instrument", 2),
                ("InstrumentOcr", 3)
            },
            actual);

        var limitTypes = Enum.GetValues<BalanceCheckLimitType>()
            .Select(v => (v.ToString(), (int)v))
            .ToArray();

        Assert.Equal(
            new[]
            {
                ("Absolute", 1),
                ("Percent", 2)
            },
            limitTypes);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-020")]
    public async Task Reading_path_stores_provenance_and_reading_use()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 10, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);
        var balanceId = await SeedInstrumentWithFormatAsync(
            sectionId,
            EquipmentType.Balance,
            "mt-sics",
            calibrationDueDate: new DateTime(2026, 12, 31, 0, 0, 0, DateTimeKind.Utc));

        int readingId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var readingSvc = NewReadingService(arrangeDb, clock);
            var dto = await readingSvc.SubmitFrameAsync(
                balanceId,
                Encoding.ASCII.GetBytes("S S   0.0125 g\r\n"),
                InstrumentRoute.Browser,
                analystId,
                agentId: null);
            readingId = dto.Id;
        }

        (decimal Value, Domain.ValueObjects.ValueProvenance Provenance) resolved;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);
            resolved = await svc.ResolveAsync(
                new CapturedValueInput(null, null, readingId, null, null),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                "HplcReplicate",
                42,
                "ActualWeightMg",
                analystId);
        }

        Assert.Equal(12.5m, resolved.Value);
        Assert.Equal(ValueSource.Instrument, resolved.Provenance.Source);
        Assert.Equal(readingId, resolved.Provenance.ReadingId);
        Assert.Equal(balanceId, resolved.Provenance.EquipmentId);
        Assert.Equal(InstrumentRoute.Browser, resolved.Provenance.Route);
        Assert.Null(resolved.Provenance.ManualReason);

        await using var assertDb = _fixture.CreateDbContext();
        var use = await assertDb.InstrumentReadingUses.AsNoTracking()
            .SingleAsync(u => u.ReadingId == readingId);
        Assert.Equal("HplcReplicate", use.TargetEntity);
        Assert.Equal(42, use.TargetId);
        Assert.Equal("ActualWeightMg", use.FieldKey);
        Assert.Equal(analystId, use.UsedByUserId);
        Assert.Equal(clock.GetUtcNow().UtcDateTime, use.UsedAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-020")]
    public async Task Typed_path_on_connected_field_requires_equipment_and_reason_between_10_and_1000_chars()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 11, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var (_, otherSectionId) = await SeedLabAsync();
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);
        var balanceId = await SeedInstrumentWithFormatAsync(sectionId, EquipmentType.Balance, "mt-sics");
        var otherBalanceId = await SeedInstrumentWithFormatAsync(otherSectionId, EquipmentType.Balance, "mt-sics");
        var phMeterId = await SeedInstrumentWithFormatAsync(
            sectionId,
            EquipmentType.PhMeter,
            "pattern",
            "{\"regex\":\"^PH:(?<value>\\\\d+\\\\.\\\\d+)\\\\s+(?<unit>pH)$\"}");

        var spec = new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId);

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);

            // Missing equipment
            var noEq = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(12.5m, "mg", null, null, "Balance serial cable disconnected"),
                    spec, "IcpRunSample", 1, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentCapturedEquipmentRequired, noEq.Code);

            // Missing / too short reason (< 10 trimmed)
            var shortReason = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(12.5m, "mg", null, balanceId, "   too short   "),
                    spec, "IcpRunSample", 1, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentManualReasonLength, shortReason.Code);

            // Too long reason (> 1000)
            var longReason = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(12.5m, "mg", null, balanceId, new string('x', 1001)),
                    spec, "IcpRunSample", 1, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentManualReasonLength, longReason.Code);

            // Equipment in another section
            var wrongSection = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(12.5m, "mg", null, otherBalanceId, "Valid reason for manual entry"),
                    spec, "IcpRunSample", 1, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentEquipmentWrongSection, wrongSection.Code);

            // Wrong equipment type (pH meter for Weight field)
            var wrongType = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(12.5m, "mg", null, phMeterId, "Valid reason for manual entry"),
                    spec, "IcpRunSample", 1, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentEquipmentWrongType, wrongType.Code);

            // Valid typed input with unit scaling and exact 10-char boundary
            var ok = await svc.ResolveAsync(
                new CapturedValueInput(0.0125m, "g", null, balanceId, "  1234567890  "),
                spec, "IcpRunSample", 1, "ActualWeightG", analystId);
            Assert.Equal(12.5m, ok.Value);
            Assert.Equal(ValueSource.Manual, ok.Provenance.Source);
            Assert.Equal(balanceId, ok.Provenance.EquipmentId);
            Assert.Equal("1234567890", ok.Provenance.ManualReason);
            Assert.Null(ok.Provenance.ReadingId);
        }
    }

    [PostgresFact]
    public async Task Not_connected_path_accepts_bare_value_without_equipment_or_reason()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 11, 30, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);

        // Add an inactive-format balance and an unformatted balance to verify neither marks the section connected.
        await SeedInstrumentWithFormatAsync(sectionId, EquipmentType.Balance, "mt-sics", formatActive: false);
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            arrangeDb.Equipment.Add(new Equipment
            {
                Name = "Unformatted Balance",
                Code = $"UNF-{Guid.NewGuid():N}"[..12],
                Type = EquipmentType.Balance,
                SectionId = sectionId,
                InstrumentFormatId = null
            });
            await arrangeDb.SaveChangesAsync();
        }

        (decimal Value, Domain.ValueObjects.ValueProvenance Provenance) resolved;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);
            resolved = await svc.ResolveAsync(
                new CapturedValueInput(42.125m, null, null, null, null),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                "TitrationStandard",
                7,
                "WeightMg",
                analystId);
        }

        Assert.Equal(42.125m, resolved.Value);
        Assert.Equal(ValueSource.Manual, resolved.Provenance.Source);
        Assert.Null(resolved.Provenance.EquipmentId);
        Assert.Null(resolved.Provenance.ReadingId);
        Assert.Null(resolved.Provenance.Route);
        Assert.Null(resolved.Provenance.ManualReason);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-018")]
    public async Task Reading_validation_refuses_unstable_unreadable_used_other_section_wrong_type_and_expired_calibration_and_accepts_null_due_date()
    {
        var now = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
        var clock = new FixedTimeProvider(now);
        var (deptId, sectionId) = await SeedLabAsync();
        var (otherDeptId, otherSectionId) = await SeedLabAsync();
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);
        var otherAnalystId = await SeedUserInLabAsync(RoleType.Analyst, otherDeptId, otherSectionId);

        var nullCalBalanceId = await SeedInstrumentWithFormatAsync(
            sectionId, EquipmentType.Balance, "mt-sics", calibrationDueDate: null);
        var expiredCalBalanceId = await SeedInstrumentWithFormatAsync(
            sectionId, EquipmentType.Balance, "mt-sics", calibrationDueDate: now.UtcDateTime.AddMinutes(-1));
        var otherSectionBalanceId = await SeedInstrumentWithFormatAsync(
            otherSectionId, EquipmentType.Balance, "mt-sics", calibrationDueDate: null);
        var phMeterId = await SeedInstrumentWithFormatAsync(
            sectionId,
            EquipmentType.PhMeter,
            "pattern",
            "{\"regex\":\"^PH:(?<value>\\\\d+\\\\.\\\\d+)\\\\s+(?<unit>pH)$\"}",
            calibrationDueDate: null);

        int okNullCalReadingId;
        int unstableReadingId;
        int unreadableReadingId;
        int overloadReadingId;
        int expiredCalReadingId;
        int otherSectionReadingId;
        int phReadingId;

        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var readingSvc = NewReadingService(arrangeDb, clock);
            okNullCalReadingId = (await readingSvc.SubmitFrameAsync(
                nullCalBalanceId, Encoding.ASCII.GetBytes("S S 5.0000 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            unstableReadingId = (await readingSvc.SubmitFrameAsync(
                nullCalBalanceId, Encoding.ASCII.GetBytes("S D 5.0000 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            unreadableReadingId = (await readingSvc.SubmitFrameAsync(
                nullCalBalanceId, Encoding.ASCII.GetBytes("GARBAGE\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            overloadReadingId = (await readingSvc.SubmitFrameAsync(
                nullCalBalanceId, Encoding.ASCII.GetBytes("S +\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            expiredCalReadingId = (await readingSvc.SubmitFrameAsync(
                expiredCalBalanceId, Encoding.ASCII.GetBytes("S S 5.0000 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            otherSectionReadingId = (await readingSvc.SubmitFrameAsync(
                otherSectionBalanceId, Encoding.ASCII.GetBytes("S S 5.0000 g\r\n"), InstrumentRoute.Browser, otherAnalystId, null)).Id;
            phReadingId = (await readingSvc.SubmitFrameAsync(
                phMeterId, Encoding.ASCII.GetBytes("PH:7.01 pH\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
        }

        var weightSpec = new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId);
        var phSpec = new CapturedFieldSpec(InstrumentReadingKind.Ph, "pH", sectionId);

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);

            // Unstable refused with exact message
            var unstableEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, unstableReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingUnstable, unstableEx.Code);
            Assert.Equal("Wait for a stable reading.", unstableEx.Message);

            // Unreadable & Overload refused
            var unreadableEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, unreadableReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingNotUsable, unreadableEx.Code);

            var overloadEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, overloadReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingNotUsable, overloadEx.Code);

            // Other section refused
            var otherEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, otherSectionReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingWrongSection, otherEx.Code);

            // Wrong type refused (pH reading into Weight field)
            var wrongTypeEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, phReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingWrongEquipmentType, wrongTypeEx.Code);

            // Expired calibration refused
            var expiredEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, expiredCalReadingId, null, null), weightSpec, "T", 1, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentEquipmentCalibrationExpired, expiredEx.Code);

            // Null CalibrationDueDate accepted (CONF-003)
            var ok = await svc.ResolveAsync(
                new CapturedValueInput(null, null, okNullCalReadingId, null, null), weightSpec, "T", 1, "W", analystId);
            Assert.Equal(5000m, ok.Value);
            Assert.Equal(ValueSource.Instrument, ok.Provenance.Source);

            // Already used reading refused on second attempt
            var usedEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(new CapturedValueInput(null, null, okNullCalReadingId, null, null), weightSpec, "T", 2, "W", analystId));
            Assert.Equal(MessageCodes.InstrumentReadingAlreadyUsed, usedEx.Code);

            // Valid pH reading accepted for Ph field
            var phOk = await svc.ResolveAsync(
                new CapturedValueInput(null, null, phReadingId, null, null), phSpec, "SolutionPreparation", 3, "MeasuredPh", analystId);
            Assert.Equal(7.01m, phOk.Value);
            Assert.Equal(ValueSource.Instrument, phOk.Provenance.Source);
        }

        // Verify none of the refused readings created an InstrumentReadingUse
        await using var assertDb = _fixture.CreateDbContext();
        var uses = await assertDb.InstrumentReadingUses.AsNoTracking()
            .Where(u => u.ReadingId == unstableReadingId
                        || u.ReadingId == unreadableReadingId
                        || u.ReadingId == overloadReadingId
                        || u.ReadingId == expiredCalReadingId
                        || u.ReadingId == otherSectionReadingId)
            .ToListAsync();
        Assert.Empty(uses);
    }

    [PostgresFact]
    public async Task Unit_conversion_scales_g_mg_ug_exactly_and_refuses_incompatible_units()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 13, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId);
        var balanceId = await SeedInstrumentWithFormatAsync(sectionId, EquipmentType.Balance, "mt-sics");

        int gReadingId;
        int mgReadingId;
        int phUnitOnBalanceReadingId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var readingSvc = NewReadingService(arrangeDb, clock);
            gReadingId = (await readingSvc.SubmitFrameAsync(
                balanceId, Encoding.ASCII.GetBytes("S S 0.0125000001 g\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            mgReadingId = (await readingSvc.SubmitFrameAsync(
                balanceId, Encoding.ASCII.GetBytes("S S 1.2345 mg\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
            phUnitOnBalanceReadingId = (await readingSvc.SubmitFrameAsync(
                balanceId, Encoding.ASCII.GetBytes("S S 7.00 pH\r\n"), InstrumentRoute.Browser, analystId, null)).Id;
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);

            // g -> mg without rounding (0.0125000001 g -> 12.5000001 mg)
            var mgResult = await svc.ResolveAsync(
                new CapturedValueInput(null, null, gReadingId, null, null),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                "HplcReplicate", 10, "ActualWeightMg", analystId);
            Assert.Equal(12.5000001m, mgResult.Value);

            // mg -> µg exact (1.2345 mg -> 1234.5 µg)
            var ugResult = await svc.ResolveAsync(
                new CapturedValueInput(null, null, mgReadingId, null, null),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "\u00B5g", sectionId),
                "HplcReplicate", 11, "ActualWeightUg", analystId);
            Assert.Equal(1234.5m, ugResult.Value);

            // Typed ug -> mg exact
            var typedFromUg = await svc.ResolveAsync(
                new CapturedValueInput(12500m, "ug", null, balanceId, "Manual entry from printout"),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                "HplcReplicate", 12, "ActualWeightMg", analystId);
            Assert.Equal(12.5m, typedFromUg.Value);

            // pH -> g refused
            var mismatchEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(null, null, phUnitOnBalanceReadingId, null, null),
                    new CapturedFieldSpec(InstrumentReadingKind.Weight, "g", sectionId),
                    "HplcReplicate", 13, "ActualWeightG", analystId));
            Assert.Equal(MessageCodes.InstrumentUnitNotConvertible, mismatchEx.Code);
        }
    }

    [PostgresFact]
    public async Task Typed_weight_on_unchecked_balance_refused()
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(2026, 11, 25, 14, 0, 0, TimeSpan.Zero));
        var (deptId, sectionId) = await SeedLabAsync();
        const string password = "CapturePassword1!";
        var headId = await SeedUserInLabAsync(RoleType.SectionHead, deptId, sectionId, password);
        var analystId = await SeedUserInLabAsync(RoleType.Analyst, deptId, sectionId, password);
        var balanceId = await SeedInstrumentWithFormatAsync(sectionId, EquipmentType.Balance, "mt-sics");

        int weightId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var checkSvc = NewBalanceCheckService(arrangeDb, clock);
            var cfg = await checkSvc.SaveConfigAsync(
                balanceId,
                new SaveBalanceCheckConfigRequest(
                    DailyCheckEnabled: true,
                    MinimumWeight: null,
                    MinimumWeightUnit: null,
                    Weights: [new BalanceCheckWeightInput(100m, "g", BalanceCheckLimitType.Absolute, 0.01m, 1)]),
                headId);
            weightId = cfg.Weights[0].Id;
        }

        // Act 1: typed weight on unchecked balance MUST be refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCapturedValueService(actDb, clock);
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.ResolveAsync(
                    new CapturedValueInput(15.0m, "mg", null, balanceId, "Typed because serial cable was unplugged"),
                    new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                    "HplcReplicate", 55, "ActualWeightMg", analystId));
            Assert.Equal(MessageCodes.InstrumentBalanceNotCheckedToday, ex.Code);
            Assert.Contains("has no passed check today", ex.Message);
        }

        // Act 2: record a passed check today, then typed weight succeeds
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var checkSvc = NewBalanceCheckService(actDb, clock);
            var record = await checkSvc.RecordCheckAsync(
                balanceId,
                new RecordBalanceCheckRequest(
                    [new RecordBalanceCheckWeightInput(weightId, new CapturedValueInput(100.005m, "g", null, balanceId, "Daily check reference weight"))],
                    password),
                analystId,
                "127.0.0.1");
            Assert.True(record.Passed);

            var svc = NewCapturedValueService(actDb, clock);
            var resolved = await svc.ResolveAsync(
                new CapturedValueInput(15.0m, "mg", null, balanceId, "Typed because serial cable was unplugged"),
                new CapturedFieldSpec(InstrumentReadingKind.Weight, "mg", sectionId),
                "HplcReplicate", 55, "ActualWeightMg", analystId);
            Assert.Equal(15.0m, resolved.Value);
            Assert.Equal(ValueSource.Manual, resolved.Provenance.Source);
        }
    }
}
