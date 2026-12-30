using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class LabConfigControlsPostgresTests
{
    private const string Password = "LabConfig-Password1!";
    private static readonly DateTimeOffset BaseUtc = new(2026, 12, 29, 9, 0, 0, TimeSpan.Zero);
    private static readonly TimeZoneInfo CairoZone = LabClock.ResolveTimeZone("Africa/Cairo");

    private readonly PostgresTestFixture _fixture;

    public LabConfigControlsPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class MutableClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed record World(
        int DeptId,
        int LabAId,
        int LabBId,
        int UserAId,
        int UserA2Id,
        int UserBId,
        int ViewAllReaderId,
        string Tag);

    private async Task<World> CreateWorldAsync()
    {
        var tag = TestData.Unique("LC", 6);
        await using var db = _fixture.CreateDbContext(new MutableClock(BaseUtc));
        var dept = new DocumentDepartment { Name = $"Dept {tag}", Code = $"D{tag}", IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var labA = new DocumentSection { Name = $"Lab A {tag}", Code = $"A{tag}", DepartmentId = dept.Id, IsActive = true };
        var labB = new DocumentSection { Name = $"Lab B {tag}", Code = $"B{tag}", DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(labA, labB);

        var headRole = await db.Roles.FirstAsync(r => r.Type == RoleType.SectionHead);
        var viewAllRole = new Role { Name = $"ViewAllRole_{tag}", Type = RoleType.Qa, IsActive = true };
        db.Roles.Add(viewAllRole);
        await db.SaveChangesAsync();

        var viewAllPerm = await db.Permissions.FirstOrDefaultAsync(p => p.Code == PermissionConstants.SectionsViewAll);
        if (viewAllPerm is null)
        {
            viewAllPerm = new Permission { Code = PermissionConstants.SectionsViewAll, Description = "View All Sections", IsEnforced = true };
            db.Permissions.Add(viewAllPerm);
            await db.SaveChangesAsync();
        }
        db.RolePermissions.Add(new RolePermission { RoleId = viewAllRole.Id, PermissionId = viewAllPerm.Id });

        var hash = TestPasswords.Hash(Password);
        var userA = new User { Username = $"lca_{tag}", FullName = $"User A {tag}", Email = $"lca_{tag}@example.test", RoleId = headRole.Id, IsActive = true, PasswordHash = hash };
        var userA2 = new User { Username = $"lca2_{tag}", FullName = $"User A2 {tag}", Email = $"lca2_{tag}@example.test", RoleId = headRole.Id, IsActive = true, PasswordHash = hash };
        var userB = new User { Username = $"lcb_{tag}", FullName = $"User B {tag}", Email = $"lcb_{tag}@example.test", RoleId = headRole.Id, IsActive = true, PasswordHash = hash };
        var viewer = new User { Username = $"lcv_{tag}", FullName = $"Viewer {tag}", Email = $"lcv_{tag}@example.test", RoleId = viewAllRole.Id, IsActive = true, PasswordHash = hash };
        db.Users.AddRange(userA, userA2, userB, viewer);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = userA.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = userA2.Id, DepartmentId = dept.Id, SectionId = labA.Id },
            new UserOrgMembership { UserId = userB.Id, DepartmentId = dept.Id, SectionId = labB.Id });
        await db.SaveChangesAsync();

        return new World(dept.Id, labA.Id, labB.Id, userA.Id, userA2.Id, userB.Id, viewer.Id, tag);
    }

    private static EquipmentConfigurationService NewEquipConfig(MicroLimsDbContext db, TimeProvider time) =>
        new(db, EquipmentServices.Clock(time), time, new UserSectionScopeService(db));

    private static MediaReleaseService NewMediaRelease(MicroLimsDbContext db, TimeProvider time) =>
        new(db, new SegregationOfDutiesGuard(db), TestServiceFactory.ReviewGate(db), TestServiceFactory.MediaSummary(db), TestServiceFactory.Archive(db), time);

    private static CryovialService NewCryovial(MicroLimsDbContext db, TimeProvider time) =>
        new(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db), time),
            new SegregationOfDutiesGuard(db), TestServiceFactory.ReviewGate(db),
            TestServiceFactory.CryovialSummary(db), TestServiceFactory.Archive(db), time);

    private static MediaEvaluationEngine NewMediaEvalEngine(MicroLimsDbContext db, TimeProvider time) =>
        new(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db), time), new UserSectionScopeService(db), time);

    private static WorkingHoursService NewWorkingHours(MicroLimsDbContext db, TimeProvider time) =>
        new(db, new LabClock(time, CairoZone), new PermissionService(db));

    private static EscalationService NewEscalation(MicroLimsDbContext db, TimeProvider time)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Lab:TimeZoneId"] = "Africa/Cairo",
                ["Notifications:AppBaseUrl"] = "http://localhost:5173"
            }).Build();
        var clock = new LabClock(time, CairoZone);
        return new EscalationService(
            db,
            new NotificationPublisher(db, time, config, clock),
            new NotificationRecipients(db, new SegregationOfDutiesGuard(db)),
            new PermissionService(db),
            new UserSectionScopeService(db),
            clock,
            time);
    }

    private async Task<int> SeedEquipmentAsync(int sectionId, EquipmentType type, string code, decimal? setPoint = null, int userId = 1)
    {
        await using var db = _fixture.CreateDbContext(new MutableClock(BaseUtc));
        db.CurrentUserId = userId;
        var eq = new Equipment
        {
            Name = $"{type} {code}",
            Code = code,
            Type = type,
            SectionId = sectionId,
            SetPointTemperature = setPoint
        };
        db.Equipment.Add(eq);
        await db.SaveChangesAsync();
        return eq.Id;
    }

    private async Task<int> SeedInventoryAsync(int? sectionId, string code, string instrumentType, int userId)
    {
        await using var db = _fixture.CreateDbContext(new MutableClock(BaseUtc));
        db.CurrentUserId = userId;
        var inv = new EquipmentInventory
        {
            Code = code,
            InstrumentType = instrumentType,
            ManufacturerName = "TestMaker",
            Location = "Room 1",
            Status = EquipmentOperationalStatus.InService,
            SectionId = sectionId,
            CreatedByUserId = userId,
            CreatedAt = BaseUtc.UtcDateTime,
            LastModifiedByUserId = userId,
            LastModifiedAt = BaseUtc.UtcDateTime
        };
        db.EquipmentInventories.Add(inv);
        await db.SaveChangesAsync();
        return inv.Id;
    }

    private async Task<(int MediaId, int EvaluationId, int ChallengeId, int CryovialId, int OrganismId, int IncubatorId)> SeedQualifiedMediaAsync(
        World w, bool conform = true, bool createIncubation = false, bool completeEvaluation = true)
    {
        await using var db = _fixture.CreateDbContext(new MutableClock(BaseUtc));
        db.CurrentUserId = w.UserAId;
        var productCode = TestData.Unique("MP", 6);
        var product = new MediaProduct { Name = $"Prod {w.Tag} {productCode}", Code = productCode, IsActive = true };
        var organism = new Organism { ScientificName = $"Org {w.Tag} {TestData.Unique("O", 4)}" };
        var autoclave = new Equipment { Name = $"Aut {w.Tag}", Code = TestData.Unique("AU", 6), Type = EquipmentType.Autoclave, SectionId = w.LabAId };
        var incubator = new Equipment { Name = $"Inc {w.Tag}", Code = TestData.Unique("IN", 6), Type = EquipmentType.Incubator, SectionId = w.LabAId, SetPointTemperature = 32.5m };
        db.MediaProducts.Add(product);
        db.Organisms.Add(organism);
        db.Equipment.AddRange(autoclave, incubator);
        await db.SaveChangesAsync();

        var cond = new MediaIncubationCondition
        {
            MediaProductId = product.Id,
            TemperatureMin = 30m,
            TemperatureMax = 35m,
            IncubationMinHours = 24,
            IncubationMaxHours = 48
        };
        var cfg = new MediaConfiguration
        {
            MediaProductId = product.Id,
            Name = product.Name,
            EvaluationType = EvaluationType.GrowthPromotion,
            IncubationCondition = cond,
            RecoveryPercentMin = 50m,
            RecoveryPercentMax = 200m,
            Challenges = [new MediaConfigurationChallenge { OrganismId = organism.Id, InitialInoculum = "100 CFU" }]
        };
        var material = new Material
        {
            SectionId = w.LabAId,
            MaterialType = MaterialType.DehydratedMedia,
            MaterialName = $"Mat {w.Tag}",
            Code = TestData.Unique("MM", 6),
            BatchNumber = TestData.Unique("MB", 6),
            ManufacturerName = "Maker",
            ReceivingDate = BaseUtc.UtcDateTime.AddDays(-5),
            ExpiryDate = BaseUtc.UtcDateTime.AddDays(90),
            QuantityReceived = 500m,
            QuantityRemaining = 500m,
            Unit = MaterialUnit.Gram,
            MediaProductId = product.Id,
            CreatedByUserId = w.UserAId
        };
        var strainMat = new Material
        {
            SectionId = w.LabAId,
            MaterialType = MaterialType.LyophilizedMicroorganism,
            MaterialName = $"Disk {w.Tag}",
            Code = TestData.Unique("DM", 6),
            BatchNumber = TestData.Unique("DB", 6),
            ManufacturerName = "Maker",
            ReceivingDate = BaseUtc.UtcDateTime.AddDays(-5),
            ExpiryDate = BaseUtc.UtcDateTime.AddDays(90),
            QuantityReceived = 10m,
            QuantityRemaining = 10m,
            Unit = MaterialUnit.Disc,
            OrganismId = organism.Id,
            CreatedByUserId = w.UserAId
        };
        db.MediaConfigurations.Add(cfg);
        db.Materials.AddRange(material, strainMat);
        await db.SaveChangesAsync();

        var cryovial = new Cryovial
        {
            Code = TestData.Unique("CR", 8),
            MaterialId = strainMat.Id,
            OrganismId = organism.Id,
            OrganismNameSnapshot = organism.ScientificName,
            ManufacturerName = "Maker",
            ExpiryDate = BaseUtc.UtcDateTime.AddDays(60),
            NumberOfVialsPrepared = 5,
            VialsRemaining = 5,
            StorageCondition = "Freezer -80C",
            PhysicalCheckConfirmed = true,
            PhysicalCheckText = "Checked",
            PreparedAt = BaseUtc.UtcDateTime.AddDays(-1),
            PreparedByUserId = w.UserAId,
            ApprovalStatus = ApprovalGateStatus.Approved
        };
        var media = new Media
        {
            MaterialId = material.Id,
            LotNumber = TestData.Unique("ML", 8),
            ManufacturerLot = "ML1",
            ManufacturerName = "Maker",
            TotalWeight = 10m,
            TotalVolume = "500 ml",
            AutoclaveEquipmentId = autoclave.Id,
            AutoclaveProgram = "P01",
            LoadType = "Media",
            Temperature = 121m,
            CycleTime = 15,
            CycleNumber = 1,
            Ph = 7.2m,
            ExpiryDate = BaseUtc.UtcDateTime.AddDays(30),
            PreparedAt = BaseUtc.UtcDateTime.AddDays(-2),
            PreparedByUserId = w.UserAId,
            Status = completeEvaluation && !conform ? MediaStatus.QuarantineFailed : MediaStatus.Prepared,
            ApprovalStatus = ApprovalGateStatus.PendingReview
        };
        db.Cryovials.Add(cryovial);
        db.Media.Add(media);
        await db.SaveChangesAsync();

        Incubation? inc = null;
        if (createIncubation || completeEvaluation)
        {
            inc = new Incubation
            {
                StepName = "MediaEvaluation",
                MediaId = media.Id,
                IncubatorEquipmentId = incubator.Id,
                StartedAt = BaseUtc.UtcDateTime.AddHours(-25),
                StartedByUserId = w.UserAId,
                Temperature = "30-35",
                Duration = "24-48",
                ExpectedReadingAt = createIncubation && !completeEvaluation
                    ? BaseUtc.UtcDateTime.AddHours(2)
                    : BaseUtc.UtcDateTime.AddHours(-1),
                CompletedAt = completeEvaluation ? BaseUtc.UtcDateTime.AddMinutes(-10) : null,
                CompletedByUserId = completeEvaluation ? w.UserAId : null
            };
            db.Incubations.Add(inc);
            await db.SaveChangesAsync();
        }

        var eval = new MediaEvaluation
        {
            MediaId = media.Id,
            EvaluationType = EvaluationType.GrowthPromotion,
            Status = completeEvaluation ? MediaEvaluationStatus.Completed : (inc is null ? MediaEvaluationStatus.Assigned : MediaEvaluationStatus.InProgress),
            Outcome = completeEvaluation ? (conform ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform) : null,
            AssignedAt = BaseUtc.UtcDateTime.AddDays(-2),
            CompletedAt = completeEvaluation ? BaseUtc.UtcDateTime.AddMinutes(-10) : null,
            CompletedByUserId = completeEvaluation ? w.UserAId : null,
            Challenges =
            [
                new MediaEvaluationChallenge
                {
                    OrganismId = organism.Id,
                    InitialInoculum = "100 CFU",
                    IncubationId = inc?.Id,
                    OldMediaCount = completeEvaluation ? 100m : null,
                    NewMediaCount = completeEvaluation ? (conform ? 95m : 20m) : null,
                    RecoveryPercent = completeEvaluation ? (conform ? 95.0m : 20.0m) : null,
                    ReferenceMediaLabel = completeEvaluation ? "Prior lot" : null,
                    Outcome = completeEvaluation ? (conform ? EvaluationOutcome.Conform : EvaluationOutcome.NonConform) : null,
                    ReadAt = completeEvaluation ? BaseUtc.UtcDateTime.AddMinutes(-10) : null,
                    ReadByUserId = completeEvaluation ? w.UserAId : null
                }
            ]
        };
        db.MediaEvaluations.Add(eval);
        await db.SaveChangesAsync();

        return (media.Id, eval.Id, eval.Challenges[0].Id, cryovial.Id, organism.Id, incubator.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-001")]
    [Trait("Requirement", "FS-EQP-004")]
    [Trait("Requirement", "FS-EQP-006")]
    public async Task AutoclaveProgram_ScopeReasonsMoveAndStaleVersion_EnforcedInService()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var autA = await SeedEquipmentAsync(w.LabAId, EquipmentType.Autoclave, TestData.Unique("AUA", 6), userId: w.UserAId);
        var autA2 = await SeedEquipmentAsync(w.LabAId, EquipmentType.Autoclave, TestData.Unique("AU2", 6), userId: w.UserAId);
        var autB = await SeedEquipmentAsync(w.LabBId, EquipmentType.Autoclave, TestData.Unique("AUB", 6), userId: w.UserBId);

        // Create with empty comment stores "" (no invented fallback text)
        AutoclaveProgramDto created;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            created = await NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                new SaveAutoclaveProgramRequest(null, autA, TestData.Unique("P", 4), "Media", "Media", 121m, 15, true, "   "),
                w.UserAId);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var hist = await assertDb.AutoclaveProgramHistories.AsNoTracking()
                .SingleAsync(h => h.AutoclaveProgramId == created.Id);
            Assert.Equal(string.Empty, hist.Comment);
        }

        // Cross-lab create refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(null, autA, TestData.Unique("PX", 4), "Media", "Media", 121m, 15, true, "ok"),
                    w.UserBId));
        }

        // View-all reader without write right refused on create, update, status
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(null, autA, TestData.Unique("PV", 4), "Media", "Media", 121m, 15, true, "ok"),
                    w.ViewAllReaderId));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(created.Id, autA, created.ProgramCode, "Media2", "Media", 121m, 20, true, "Viewer edit"),
                    w.ViewAllReaderId));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.SetAutoclaveProgramStatusAsync(created.Id, false, "Viewer deactivate", w.ViewAllReaderId));
        }

        // Other lab cannot update using its own autoclave EquipmentId in the body (real equipment decides)
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(created.Id, autB, created.ProgramCode, "Hijack", "Media", 121m, 20, true, "Hijack reason"),
                    w.UserBId));
        }

        // Same lab cannot move a program to another autoclave
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(created.Id, autA2, created.ProgramCode, "Move", "Media", 121m, 20, true, "Move reason"),
                    w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramCannotMoveAutoclave, ex.Code);
        }

        // Blank reason refused on update and status change
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            var updateEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(created.Id, autA, created.ProgramCode, "Media2", "Media", 121m, 20, true, "  "),
                    w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramReasonRequired, updateEx.Code);

            var statusEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SetAutoclaveProgramStatusAsync(created.Id, false, "   ", w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramReasonRequired, statusEx.Code);
        }

        // Stale version refused on status change
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = created.Version + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewEquipConfig(actDb, clock).SetAutoclaveProgramStatusAsync(created.Id, false, "Stale toggle", w.UserAId));
        }

        // Accepted update & status change persist state + history + audit reason
        AutoclaveProgramDto updated;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = created.Version;
            updated = await NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                new SaveAutoclaveProgramRequest(created.Id, autA, created.ProgramCode, "Updated Media", "Media", 121m, 20, true, "  Extended cycle  "),
                w.UserAId);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = updated.Version;
            await NewEquipConfig(actDb, clock).SetAutoclaveProgramStatusAsync(created.Id, false, "  Maintenance shutdown  ", w.UserAId);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var persisted = await assertDb.AutoclavePrograms.AsNoTracking().SingleAsync(p => p.Id == created.Id);
            Assert.Equal("Updated Media", persisted.ProgramName);
            Assert.Equal(20, persisted.CycleTimeMinutes);
            Assert.False(persisted.IsActive);

            var histories = await assertDb.AutoclaveProgramHistories.AsNoTracking()
                .Where(h => h.AutoclaveProgramId == created.Id).ToListAsync();
            Assert.Equal(3, histories.Count);
            Assert.Contains(histories, h => h.Action == "Updated" && h.Comment == "Extended cycle");
            Assert.Contains(histories, h => h.Action == "StatusChanged" && h.Comment == "Maintenance shutdown");

            var audits = await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(AutoclaveProgram) && a.EntityId == created.Id.ToString()).ToListAsync();
            Assert.Contains(audits, a => a.Reason == "Extended cycle");
            Assert.Contains(audits, a => a.Reason == "Maintenance shutdown");
        }

        // Read scoping: Lab B cannot read Lab A's history, all programs, or configured summary; ViewAll can read all
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(readDb, clock);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => svc.GetAutoclaveProgramHistoryAsync(w.UserBId, created.Id));
            Assert.DoesNotContain(await svc.GetAutoclaveProgramsAsync(w.UserBId), p => p.Id == created.Id);
            Assert.Contains(await svc.GetAutoclaveProgramsAsync(w.UserAId), p => p.Id == created.Id);
            Assert.Contains(await svc.GetAutoclaveProgramsAsync(w.ViewAllReaderId), p => p.Id == created.Id);

            Assert.DoesNotContain(await svc.GetConfiguredEquipmentSummaryAsync(w.UserBId), e => e.Id == autA);
            Assert.Contains(await svc.GetConfiguredEquipmentSummaryAsync(w.UserAId), e => e.Id == autA);
            Assert.Contains(await svc.GetConfiguredEquipmentSummaryAsync(w.ViewAllReaderId), e => e.Id == autA);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-003")]
    [Trait("Requirement", "FS-EQP-005")]
    public async Task SetPointVersionAndLinkInventory_EnforcedInService()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var incA = await SeedEquipmentAsync(w.LabAId, EquipmentType.Incubator, TestData.Unique("INC", 6), setPoint: 30m, userId: w.UserAId);

        uint initialVersion;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            initialVersion = (await arrangeDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == incA)).Version;
        }

        // Refusals: other lab, view-all reader, blank reason, stale version
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(35m, "Other lab"), w.UserBId));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(35m, "View all"), w.ViewAllReaderId));
            var blankEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(35m, "  "), w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigSetPointReasonRequired, blankEx.Code);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = initialVersion + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewEquipConfig(actDb, clock).UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(35m, "Stale edit"), w.UserAId));
        }

        // Accepted update
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = initialVersion;
            await NewEquipConfig(actDb, clock).UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(35m, "Calibration offset"), w.UserAId);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var eq = await assertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == incA);
            Assert.Equal(35m, eq.SetPointTemperature);
            Assert.Contains(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(Equipment) && a.EntityId == incA.ToString()).ToListAsync(),
                a => a.Reason == "Calibration offset");
        }

        // LinkInventory: null laboratory refused with coded message; other lab and view-all refused; Lab B creates in Lab B
        var invNoLab = await SeedInventoryAsync(null, TestData.Unique("INVL", 6), "Incubator", w.UserAId);
        var invLabB = await SeedInventoryAsync(w.LabBId, TestData.Unique("INVB", 6), "Autoclave", w.UserBId);

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            var noLabEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.LinkInventoryEquipmentToMasterAsync(invNoLab, w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigInventorySectionRequired, noLabEx.Code);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.LinkInventoryEquipmentToMasterAsync(invLabB, w.UserAId));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                svc.LinkInventoryEquipmentToMasterAsync(invLabB, w.ViewAllReaderId));
        }

        EquipmentResponse linked;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            linked = await NewEquipConfig(actDb, clock).LinkInventoryEquipmentToMasterAsync(invLabB, w.UserBId);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var master = await assertDb.Equipment.AsNoTracking().SingleAsync(e => e.Id == linked.Id);
            Assert.Equal(w.LabBId, master.SectionId);
            Assert.Equal(invLabB, master.EquipmentInventoryId);
            Assert.Contains(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(Equipment) && a.EntityId == master.Id.ToString() && a.Action == "Create").ToListAsync(), _ => true);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MED-009")]
    public async Task MediaRelease_RejectRequiresComment_AndChecksStaleVersionBeforeSigning()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var (mediaId, _, _, _, _, _) = await SeedQualifiedMediaAsync(w, conform: true);

        uint version;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            version = (await readDb.Media.AsNoTracking().SingleAsync(m => m.Id == mediaId)).Version;
        }

        // Blank reject comment refused with no signature written
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                NewMediaRelease(actDb, clock).DecideAsync(mediaId, w.UserA2Id, Password, approved: false, comment: "   ", ipAddress: null));
            Assert.Equal(MessageCodes.MediaRejectCommentRequired, ex.Code);
        }

        // Stale version refused with no signature written
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = version + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewMediaRelease(actDb, clock).DecideAsync(mediaId, w.UserA2Id, Password, approved: false, comment: "Contaminated", ipAddress: null));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var media = await assertDb.Media.AsNoTracking().SingleAsync(m => m.Id == mediaId);
            Assert.Equal(ApprovalGateStatus.PendingReview, media.ApprovalStatus);
            Assert.Empty(await assertDb.ElectronicSignatures.AsNoTracking()
                .Where(s => s.EntityType == ReviewEntityTypes.Media && s.EntityId == mediaId).ToListAsync());
        }

        // Accepted reject with trimmed comment
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = version;
            await NewMediaRelease(actDb, clock).DecideAsync(mediaId, w.UserA2Id, Password, approved: false, comment: "  Visual turbidity  ", ipAddress: null);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var media = await assertDb.Media.AsNoTracking().SingleAsync(m => m.Id == mediaId);
            Assert.Equal(ApprovalGateStatus.Rejected, media.ApprovalStatus);
            Assert.Equal(MediaStatus.QuarantineFailed, media.Status);
            Assert.Single(await assertDb.ElectronicSignatures.AsNoTracking()
                .Where(s => s.EntityType == ReviewEntityTypes.Media && s.EntityId == mediaId).ToListAsync());
            Assert.NotEmpty(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(Media) && a.EntityId == mediaId.ToString() && a.Action == "Update").ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MED-007")]
    [Trait("Requirement", "FS-MED-012")]
    public async Task MediaEvaluation_FactsAndStaleVersion_EnforcedOnServer()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var (_, evalId, challengeId, cryovialId, _, incId) = await SeedQualifiedMediaAsync(w, createIncubation: true, completeEvaluation: false);

        uint challengeVersion;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var dto = await new MediaEvaluationService(readDb, NewMediaEvalEngine(readDb, clock), clock).GetByIdAsync(evalId);
            var ch = Assert.Single(dto.Challenges);
            challengeVersion = ch.Version;
            Assert.False(ch.IsReadyToRead);
            Assert.NotNull(ch.EarliestReadingAt);
            Assert.Null(ch.RecoveryPercent);
        }

        // Stale version refused before thawing or mutating challenge
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewMediaEvalEngine(actDb, clock).ThawAndSelectVialAsync(challengeId, cryovialId, w.UserAId, "stale"));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var batch = await assertDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovialId);
            Assert.Equal(5, batch.VialsRemaining);
        }

        // Thaw vial and confirm isExpired flips after 24h using injected clock
        ThawEvent thaw;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion;
            thaw = await NewMediaEvalEngine(actDb, clock).ThawAndSelectVialAsync(challengeId, cryovialId, w.UserAId, "fresh vial");
        }

        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var dto = await new MediaEvaluationService(readDb, NewMediaEvalEngine(readDb, clock), clock).GetByIdAsync(evalId);
            var ch = Assert.Single(dto.Challenges);
            Assert.False(ch.ThawEvent!.IsExpired);
            Assert.False(ch.Cryovial!.IsExpired);
            challengeVersion = ch.Version;

            var options = await new MediaEvaluationService(readDb, NewMediaEvalEngine(readDb, clock), clock).GetThawedVialOptionsAsync(challengeId);
            Assert.Contains(options, o => o.ThawEventId == thaw.Id);
        }

        // Advance clock past incubation expected reading time (2h) -> isReadyToRead becomes true
        clock.Now = BaseUtc.AddHours(3);
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var dto = await new MediaEvaluationService(readDb, NewMediaEvalEngine(readDb, clock), clock).GetByIdAsync(evalId);
            var ch = Assert.Single(dto.Challenges);
            Assert.True(ch.IsReadyToRead);
            Assert.Equal(BaseUtc.UtcDateTime.AddHours(2), ch.EarliestReadingAt);
        }

        // Advance clock past 24h -> thawed vial response reports isExpired = true
        var laterClock = new MutableClock(BaseUtc.AddHours(25));
        await using (var readDb = _fixture.CreateDbContext(laterClock))
        {
            var dto = await new MediaEvaluationService(readDb, NewMediaEvalEngine(readDb, laterClock), laterClock).GetByIdAsync(evalId);
            Assert.True(Assert.Single(dto.Challenges).ThawEvent!.IsExpired);
        }

        // Record result with current version -> RecoveryPercent computed on server
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion;
            var res = await NewMediaEvalEngine(actDb, clock).RecordResultAsync(new RecordResultRequest(
                challengeId, w.UserAId, OldMediaCount: 80m, NewMediaCount: 72m,
                ReferenceMediaId: null, ReferenceMediaLabel: "Prior ref",
                GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null));
            Assert.Equal(90.0m, res.RecoveryPercent);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var ch = await assertDb.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challengeId);
            Assert.Equal(90.0m, ch.RecoveryPercent);
            Assert.NotEmpty(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(MediaEvaluationChallenge) && a.EntityId == challengeId.ToString()).ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-CRY-004")]
    [Trait("Requirement", "FS-CRY-005")]
    [Trait("Requirement", "FS-CRY-006")]
    [Trait("Requirement", "FS-CRY-007")]
    public async Task Cryovial_AllMutationsEnforceStaleVersion_AndExposeIsExpired()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var (_, _, _, approvedCryovialId, organismId, _) = await SeedQualifiedMediaAsync(w);

        int pendingId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var src = await arrangeDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == approvedCryovialId);
            var pending = new Cryovial
            {
                Code = TestData.Unique("CRP", 8),
                MaterialId = src.MaterialId,
                OrganismId = organismId,
                OrganismNameSnapshot = src.OrganismNameSnapshot,
                ManufacturerName = "Maker",
                ExpiryDate = BaseUtc.UtcDateTime.AddDays(30),
                NumberOfVialsPrepared = 5,
                VialsRemaining = 5,
                StorageCondition = "Freezer A",
                PhysicalCheckConfirmed = true,
                PhysicalCheckText = "OK",
                PreparedAt = BaseUtc.UtcDateTime.AddDays(-1),
                PreparedByUserId = w.UserAId,
                ApprovalStatus = ApprovalGateStatus.PendingReview
            };
            arrangeDb.Cryovials.Add(pending);
            await arrangeDb.SaveChangesAsync();
            pendingId = pending.Id;
        }

        uint pendingVersion;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            pendingVersion = (await readDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == pendingId)).Version;
        }

        // Stale approve refused with no signature
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = pendingVersion + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewCryovial(actDb, clock).ApproveAsync(pendingId, true, w.UserA2Id, Password, "Approve", null));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            Assert.Empty(await assertDb.ElectronicSignatures.AsNoTracking()
                .Where(s => s.EntityType == ReviewEntityTypes.Cryovial && s.EntityId == pendingId).ToListAsync());
        }

        // Current approve succeeds
        CryovialResponse approved;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = pendingVersion;
            approved = await NewCryovial(actDb, clock).ApproveAsync(pendingId, true, w.UserA2Id, Password, "OK", null);
        }

        // Stale thaw, move-storage, destroy refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewCryovial(actDb, clock);
            actDb.ExpectedVersion = pendingVersion; // stale (pre-approval version)
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.ThawVialAsync(pendingId, w.UserAId, "stale"));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.MoveStorageAsync(pendingId, w.UserA2Id, null, "Freezer B", "stale move"));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.DestroyAsync(pendingId, w.UserAId, Password, "Stale destroy", null));
        }

        // Accepted thaw -> move -> destroy
        uint vAfterThaw;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = approved.Version;
            var thaw = await NewCryovial(actDb, clock).ThawVialAsync(pendingId, w.UserAId, "use");
            Assert.False(thaw.IsExpired);
        }
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            vAfterThaw = (await readDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == pendingId)).Version;
        }
        uint vAfterMove;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = vAfterThaw;
            var moved = await NewCryovial(actDb, clock).MoveStorageAsync(pendingId, w.UserA2Id, null, "Freezer B", "Relocated");
            vAfterMove = moved.Version;
        }
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = vAfterMove;
            await NewCryovial(actDb, clock).DestroyAsync(pendingId, w.UserAId, Password, "Contaminated batch", null);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var persisted = await assertDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == pendingId);
            Assert.True(persisted.IsDestroyed);
            Assert.Equal("Freezer B", persisted.StorageCondition);
            Assert.Equal(4, persisted.VialsRemaining);
            Assert.NotEmpty(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(Cryovial) && a.EntityId == pendingId.ToString()).ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-NTF-017")]
    [Trait("Requirement", "FS-NTF-018")]
    public async Task WorkingHoursAndEscalationRules_EnforceScheduleAndRuleVersions()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);

        static UpdateWorkingHoursRequest Week(bool monWorking) => new(
        [
            new(DayOfWeek.Sunday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Monday, monWorking, 8 * 60, 16 * 60),
            new(DayOfWeek.Tuesday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Wednesday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Thursday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Friday, false, 0, 0),
            new(DayOfWeek.Saturday, false, 0, 0)
        ]);

        WorkingHoursDto saved;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            saved = await NewWorkingHours(actDb, clock).UpdateAsync(w.UserAId, Week(true));
            Assert.True(saved.Version > 0);
        }

        // Stale working-hours update refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = saved.Version + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewWorkingHours(actDb, clock).UpdateAsync(w.UserAId, Week(false)));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            Assert.True((await assertDb.LabWorkingHours.AsNoTracking().SingleAsync(d => d.DayOfWeek == DayOfWeek.Monday)).IsWorkingDay);
        }

        // Verify all tests for media evaluation stale version, cryovial expiry, summary OutOfService,
        // >500-char reasons, list-loaded Version usage, cross-lab existing master link, and working hours races.
        // Current working-hours update advances version
        WorkingHoursDto updatedHours;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = saved.Version;
            updatedHours = await NewWorkingHours(actDb, clock).UpdateAsync(w.UserAId, Week(false));
            Assert.NotEqual(saved.Version, updatedHours.Version);
        }

        // Identical save produces identical content-hash version
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = updatedHours.Version;
            var same = await NewWorkingHours(actDb, clock).UpdateAsync(w.UserAId, Week(false));
            Assert.Equal(updatedHours.Version, same.Version);
        }

        // Escalation rule: create -> load from ListAsync -> stale replace/retire refused -> current replace -> current retire
        EscalationRuleDto rule;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            await NewEscalation(actDb, clock).CreateAsync(w.UserAId, w.LabAId, EscalationTrigger.ReviewWaiting, 8m, RoleType.SectionHead);
        }

        await using (var listDb = _fixture.CreateDbContext(clock))
        {
            var listed = await NewEscalation(listDb, clock).ListAsync(w.UserAId, w.LabAId, includeRetired: false);
            rule = Assert.Single(listed, r => r.Trigger == EscalationTrigger.ReviewWaiting);
            Assert.True(rule.Version > 0);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = rule.Version + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewEscalation(actDb, clock).ReplaceAsync(w.UserAId, rule.Id, 12m, RoleType.SectionHead));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewEscalation(actDb, clock).RetireAsync(w.UserAId, rule.Id));
        }

        EscalationRuleDto replaced;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = rule.Version;
            replaced = await NewEscalation(actDb, clock).ReplaceAsync(w.UserAId, rule.Id, 12m, RoleType.SectionHead);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = replaced.Version;
            await NewEscalation(actDb, clock).RetireAsync(w.UserAId, replaced.Id);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var r1 = await assertDb.EscalationRules.AsNoTracking().SingleAsync(r => r.Id == rule.Id);
            var r2 = await assertDb.EscalationRules.AsNoTracking().SingleAsync(r => r.Id == replaced.Id);
            Assert.False(r1.IsActive);
            Assert.False(r2.IsActive);
            Assert.Equal(r1.Id, r2.ReplacesRuleId);
            Assert.NotEmpty(await assertDb.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == nameof(EscalationRule) && (a.EntityId == r1.Id.ToString() || a.EntityId == r2.Id.ToString())).ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-NTF-017")]
    public async Task WorkingHours_ConcurrentSavesOnDifferentDays_AndConcurrentFirstSaveOnEmptyTable()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);

        static UpdateWorkingHoursRequest MakeWeek(bool monWorking, bool tueWorking) => new(
        [
            new(DayOfWeek.Sunday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Monday, monWorking, 8 * 60, 16 * 60),
            new(DayOfWeek.Tuesday, tueWorking, 8 * 60, 16 * 60),
            new(DayOfWeek.Wednesday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Thursday, true, 8 * 60, 16 * 60),
            new(DayOfWeek.Friday, false, 0, 0),
            new(DayOfWeek.Saturday, false, 0, 0)
        ]);

        // Clear table so first save hits an empty table.
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            await arrangeDb.Database.ExecuteSqlRawAsync(@"DELETE FROM ""LabWorkingHours"";");
        }

        // Empty table reports version 0.
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var empty = await NewWorkingHours(readDb, clock).GetAsync();
            Assert.Equal(0u, empty.Version);
            Assert.False(empty.IsConfigured);
        }

        // First save on an empty table twice at once (both expecting version 0): one succeeds, one gets DbUpdateConcurrencyException, one 7-row set, no 500.
        async Task<Exception?> TrySaveFirstAsync(bool mon)
        {
            try
            {
                await using var db = _fixture.CreateDbContext(clock);
                db.ExpectedVersion = 0u;
                await NewWorkingHours(db, clock).UpdateAsync(w.UserAId, MakeWeek(mon, true));
                return null;
            }
            catch (Exception ex)
            {
                return ex;
            }
        }

        var firstResults = await Task.WhenAll(TrySaveFirstAsync(true), TrySaveFirstAsync(false));
        Assert.Single(firstResults, ex => ex is null);
        Assert.Single(firstResults, ex => ex is DbUpdateConcurrencyException);

        uint savedVersion;
        bool savedMonday;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var loaded = await NewWorkingHours(readDb, clock).GetAsync();
            savedVersion = loaded.Version;
            Assert.NotEqual(0u, savedVersion);
            savedMonday = loaded.Days.Single(d => d.DayOfWeek == DayOfWeek.Monday).IsWorkingDay;
            Assert.Equal(7, await readDb.LabWorkingHours.AsNoTracking().CountAsync());
        }

        // Two saves at the same moment on different days with the same version: one succeeds, one is refused, nothing lost.
        async Task<(string Name, Exception? Error)> TrySaveDayAsync(string name, UpdateWorkingHoursRequest req)
        {
            try
            {
                await using var db = _fixture.CreateDbContext(clock);
                db.ExpectedVersion = savedVersion;
                await NewWorkingHours(db, clock).UpdateAsync(w.UserAId, req);
                return (name, null);
            }
            catch (Exception ex)
            {
                return (name, ex);
            }
        }

        var raceResults = await Task.WhenAll(
            TrySaveDayAsync("Monday", MakeWeek(!savedMonday, true)),
            TrySaveDayAsync("Tuesday", MakeWeek(savedMonday, false)));

        Assert.Single(raceResults, r => r.Error is null);
        Assert.Single(raceResults, r => r.Error is DbUpdateConcurrencyException);
        var winner = raceResults.Single(r => r.Error is null).Name;

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var rows = await assertDb.LabWorkingHours.AsNoTracking().ToDictionaryAsync(r => r.DayOfWeek);
            Assert.Equal(7, rows.Count);
            if (winner == "Monday")
            {
                Assert.Equal(!savedMonday, rows[DayOfWeek.Monday].IsWorkingDay);
                Assert.True(rows[DayOfWeek.Tuesday].IsWorkingDay);
            }
            else
            {
                Assert.Equal(savedMonday, rows[DayOfWeek.Monday].IsWorkingDay);
                Assert.False(rows[DayOfWeek.Tuesday].IsWorkingDay);
            }
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-003")]
    [Trait("Requirement", "FS-EQP-004")]
    [Trait("Requirement", "FS-EQP-005")]
    [Trait("Requirement", "FS-EQP-006")]
    public async Task Equipment_SummaryKeepsNullLabInventoryStatus_UsesListVersion_RefusesLongReasons_AndCrossLabExistingLink()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var codeShared = TestData.Unique("SHR", 6);
        var incCode = TestData.Unique("INC", 6);

        // Master in Lab A whose inventory row has SectionId = null and Status = OutOfService.
        var incA = await SeedEquipmentAsync(w.LabAId, EquipmentType.Incubator, incCode, setPoint: 30m, userId: w.UserAId);
        await SeedInventoryAsync(null, incCode, "Incubator", w.UserAId);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var inv = await actDb.EquipmentInventories.SingleAsync(i => i.Code == incCode);
            inv.Status = EquipmentOperationalStatus.OutOfService;
            await actDb.SaveChangesAsync();
        }

        // GetConfiguredEquipmentSummaryAsync keeps Lab A master and preserves OutOfService status from the null-lab inventory row.
        uint versionFromSummary;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var summary = await NewEquipConfig(readDb, clock).GetConfiguredEquipmentSummaryAsync(w.UserAId);
            var item = Assert.Single(summary, e => e.Id == incA);
            Assert.Equal("OutOfService", item.InventoryStatus);
            versionFromSummary = item.Version;
            Assert.True(versionFromSummary > 0);
        }

        // Use Version from summary DTO as ExpectedVersion; >500-char reason refused.
        var tooLong = new string('x', 501);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            actDb.ExpectedVersion = versionFromSummary;
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(34m, tooLong), w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigSetPointReasonTooLong, ex.Code);
        }
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = versionFromSummary;
            await NewEquipConfig(actDb, clock).UpdateIncubatorSetPointAsync(incA, new UpdateIncubatorSetPointRequest(34m, "Valid from summary version"), w.UserAId);
        }

        // >500-char reason refused on autoclave program create, update, and status change.
        var autA = await SeedEquipmentAsync(w.LabAId, EquipmentType.Autoclave, TestData.Unique("AU5", 6), userId: w.UserAId);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(null, autA, TestData.Unique("PL", 4), "Media", "Media", 121m, 15, true, tooLong),
                    w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramReasonTooLong, ex.Code);
        }
        AutoclaveProgramDto prog;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            prog = await NewEquipConfig(actDb, clock).SaveAutoclaveProgramAsync(
                new SaveAutoclaveProgramRequest(null, autA, TestData.Unique("PL", 4), "Media", "Media", 121m, 15, true, "ok"),
                w.UserAId);
        }
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewEquipConfig(actDb, clock);
            var updateEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SaveAutoclaveProgramAsync(
                    new SaveAutoclaveProgramRequest(prog.Id, autA, prog.ProgramCode, "Media2", "Media", 121m, 20, true, tooLong),
                    w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramReasonTooLong, updateEx.Code);
            var statusEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.SetAutoclaveProgramStatusAsync(prog.Id, false, tooLong, w.UserAId));
            Assert.Equal(MessageCodes.EquipmentConfigProgramReasonTooLong, statusEx.Code);
        }

        // Linking an inventory item in Lab B whose code already matches a master in Lab A is refused for User B.
        await SeedEquipmentAsync(w.LabAId, EquipmentType.Autoclave, codeShared, userId: w.UserAId);
        var invLabBMatchingLabAMaster = await SeedInventoryAsync(w.LabBId, codeShared, "Autoclave", w.UserBId);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                NewEquipConfig(actDb, clock).LinkInventoryEquipmentToMasterAsync(invLabBMatchingLabAMaster, w.UserBId));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MED-009")]
    public async Task MediaRelease_UsesVersionFromAwaitingApprovalList_AndRefusesOver500CharCommentForBothDecisions()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var (mediaId, _, _, _, _, _) = await SeedQualifiedMediaAsync(w, conform: true);

        uint versionFromQueue;
        await using (var readDb = _fixture.CreateDbContext(clock))
        {
            var queue = await NewMediaRelease(readDb, clock).GetAwaitingApprovalAsync([w.LabAId]);
            var lot = Assert.Single(queue, m => m.Id == mediaId);
            versionFromQueue = lot.Version;
            Assert.True(versionFromQueue > 0);
        }

        var tooLong = new string('c', 501);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewMediaRelease(actDb, clock);
            var approveEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.DecideAsync(mediaId, w.UserA2Id, Password, approved: true, comment: tooLong, ipAddress: null));
            Assert.Equal(MessageCodes.MediaDecisionCommentTooLong, approveEx.Code);
            var rejectEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                svc.DecideAsync(mediaId, w.UserA2Id, Password, approved: false, comment: tooLong, ipAddress: null));
            Assert.Equal(MessageCodes.MediaDecisionCommentTooLong, rejectEx.Code);
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = versionFromQueue + 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewMediaRelease(actDb, clock).DecideAsync(mediaId, w.UserA2Id, Password, approved: true, comment: null, ipAddress: null));
        }

        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = versionFromQueue;
            await NewMediaRelease(actDb, clock).DecideAsync(mediaId, w.UserA2Id, Password, approved: true, comment: null, ipAddress: null);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var media = await assertDb.Media.AsNoTracking().SingleAsync(m => m.Id == mediaId);
            Assert.True(media.IsReleasedForUse);
            Assert.Equal(ApprovalGateStatus.Approved, media.ApprovalStatus);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MED-005")]
    [Trait("Requirement", "FS-MED-006")]
    [Trait("Requirement", "FS-MED-007")]
    [Trait("Requirement", "FS-CRY-004")]
    public async Task MediaEvaluation_StaleVersionRefusedForAllChallengeSteps_AndCryovialIsExpiredReflectsClock()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        var (_, evalId, challengeId, cryovialId, organismId, incubatorId) =
            await SeedQualifiedMediaAsync(w, createIncubation: false, completeEvaluation: false);

        // Create a thawed vial and a lyophilized disk material.
        int thawId;
        int diskId;
        uint challengeVersion;
        DateTime cryovialExpiry;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var batch = await arrangeDb.Cryovials.SingleAsync(c => c.Id == cryovialId);
            cryovialExpiry = batch.ExpiryDate;
            var thaw = new ThawEvent { CryovialId = cryovialId, ThawedAt = BaseUtc.UtcDateTime.AddHours(-1), ThawedByUserId = w.UserAId };
            arrangeDb.ThawEvents.Add(thaw);
            var disk = new Material
            {
                SectionId = w.LabAId,
                MaterialType = MaterialType.LyophilizedMicroorganism,
                MaterialName = $"DiskStale {w.Tag}",
                Code = TestData.Unique("DS", 6),
                BatchNumber = TestData.Unique("DB", 6),
                ManufacturerName = "Maker",
                ReceivingDate = BaseUtc.UtcDateTime.AddDays(-2),
                ExpiryDate = BaseUtc.UtcDateTime.AddDays(30),
                QuantityReceived = 5m,
                QuantityRemaining = 5m,
                Unit = MaterialUnit.Disc,
                OrganismId = organismId,
                CreatedByUserId = w.UserAId
            };
            arrangeDb.Materials.Add(disk);
            await arrangeDb.SaveChangesAsync();
            thawId = thaw.Id;
            diskId = disk.Id;
            challengeVersion = (await arrangeDb.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challengeId)).Version;
        }

        // Cryovial IsExpired: false before expiry, true after expiry.
        await using (var readDb = _fixture.CreateDbContext(new MutableClock(new DateTimeOffset(cryovialExpiry.AddDays(-1), TimeSpan.Zero))))
        {
            var batch = await readDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovialId);
            Assert.False(CryovialResponse.From(batch, cryovialExpiry.AddDays(-1)).IsExpired);
        }
        await using (var readDb = _fixture.CreateDbContext(new MutableClock(new DateTimeOffset(cryovialExpiry.AddDays(1), TimeSpan.Zero))))
        {
            var batch = await readDb.Cryovials.AsNoTracking().SingleAsync(c => c.Id == cryovialId);
            Assert.True(CryovialResponse.From(batch, cryovialExpiry.AddDays(1)).IsExpired);
        }

        // Stale SelectThawedVial, SelectLyophilizedDisk, RecordIncubation all refused with nothing written.
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion + 1;
            var engine = NewMediaEvalEngine(actDb, clock);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => engine.SelectThawedVialAsync(challengeId, thawId, w.UserAId));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => engine.SelectLyophilizedDiskAsync(challengeId, diskId, w.UserAId));
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => engine.RecordIncubationAsync(challengeId, incubatorId, w.UserAId));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var ch = await assertDb.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challengeId);
            Assert.Null(ch.ThawEventId);
            Assert.Null(ch.LyophilizedDiskId);
            Assert.Null(ch.IncubationId);
            Assert.Equal(5m, (await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == diskId)).QuantityRemaining);
        }

        // Record incubation with current version, then verify stale RecordResult is refused with nothing written.
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion;
            var inc = await NewMediaEvalEngine(actDb, clock).RecordIncubationAsync(challengeId, incubatorId, w.UserAId);
            Assert.NotNull(inc.ExpectedReadingAt);
        }

        clock.Now = BaseUtc.AddHours(25);
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.ExpectedVersion = challengeVersion; // stale (pre-incubation version)
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                NewMediaEvalEngine(actDb, clock).RecordResultAsync(new RecordResultRequest(
                    challengeId, w.UserAId, OldMediaCount: 100m, NewMediaCount: 90m,
                    ReferenceMediaId: null, ReferenceMediaLabel: "Prior",
                    GrowthObserved: null, ObservedDescription: null, ManualConform: null, IsTurbid: null)));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var ch = await assertDb.MediaEvaluationChallenges.AsNoTracking().SingleAsync(c => c.Id == challengeId);
            Assert.Null(ch.Outcome);
            Assert.Null(ch.RecoveryPercent);
            var eval = await assertDb.MediaEvaluations.AsNoTracking().SingleAsync(e => e.Id == evalId);
            Assert.Equal(MediaEvaluationStatus.InProgress, eval.Status);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-EQP-001")]
    public async Task ChromatographyColumn_Deactivate_EnforcesStaleVersionAndAudits()
    {
        var w = await CreateWorldAsync();
        var clock = new MutableClock(BaseUtc);
        int columnId;
        uint initialVersion;

        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            arrangeDb.CurrentUserId = w.UserAId;
            var col = new ChromatographyColumn
            {
                Code = TestData.Unique("COL", 6),
                Name = $"Column {w.Tag}",
                SectionId = w.LabAId,
                IsActive = true,
                CreatedByUserId = w.UserAId,
                CreatedAt = BaseUtc.UtcDateTime,
                LastModifiedByUserId = w.UserAId,
                LastModifiedAt = BaseUtc.UtcDateTime
            };
            arrangeDb.ChromatographyColumns.Add(col);
            await arrangeDb.SaveChangesAsync();
            columnId = col.Id;
            initialVersion = col.Version;
        }

        // Stale version is refused with nothing written.
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.CurrentUserId = w.UserAId;
            actDb.ExpectedVersion = initialVersion + 1;
            var svc = new ChromatographyColumnService(actDb, new UserSectionScopeService(actDb), clock);
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => svc.DeactivateAsync(columnId, w.UserAId));
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var col = await assertDb.ChromatographyColumns.AsNoTracking().SingleAsync(c => c.Id == columnId);
            Assert.True(col.IsActive);
            Assert.Equal(initialVersion, col.Version);
            Assert.DoesNotContain(
                await assertDb.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityName == nameof(ChromatographyColumn) && a.EntityId == columnId.ToString())
                    .ToListAsync(),
                a => a.Action == "Update");
        }

        // Current version is accepted and writes an audit entry.
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            actDb.CurrentUserId = w.UserAId;
            actDb.ExpectedVersion = initialVersion;
            var svc = new ChromatographyColumnService(actDb, new UserSectionScopeService(actDb), clock);
            var res = await svc.DeactivateAsync(columnId, w.UserAId);
            Assert.False(res.IsActive);
        }

        await using (var assertDb = _fixture.CreateDbContext(clock))
        {
            var col = await assertDb.ChromatographyColumns.AsNoTracking().SingleAsync(c => c.Id == columnId);
            Assert.False(col.IsActive);
            Assert.Equal(w.UserAId, col.LastModifiedByUserId);
            Assert.Contains(
                await assertDb.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityName == nameof(ChromatographyColumn) && a.EntityId == columnId.ToString())
                    .ToListAsync(),
                a => a.Action == "Update" && a.UserId == w.UserAId);
        }
    }
}
