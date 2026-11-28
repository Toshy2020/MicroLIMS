using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Instruments.FrameParsers;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Word;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;
using BaseHplc = MicroLIMS.Tests.UnitTests.HplcMethodServiceTests;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public class ConnectedFieldsProvenancePostgresTests
{
    private const string Password = "ValidPassword123!";
    private static readonly byte[] PdfBytes = [0x25, 0x50, 0x44, 0x46, 0x2D];
    private static readonly DateTimeOffset FixedNow = new(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);

    private readonly PostgresTestFixture _fixture;

    public ConnectedFieldsProvenancePostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private static LabClock CreateClock(TimeProvider clock) =>
        new(clock, LabClock.Default.LabTimeZone);

    private static IFrameParserRegistry CreateParserRegistry() =>
        new FrameParserRegistry(new IFrameParser[]
        {
            new MtSicsFrameParser(),
            new SbiFrameParser(),
            new PatternFrameParser()
        });

    private static InstrumentReadingService NewReadingService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new UserSectionScopeService(db),
            CreateParserRegistry(),
            new AuditEventService(db, new DatabaseSequenceHelper(db), clock),
            CreateClock(clock));

    private static CapturedValueService NewCapturedValueService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db, CreateClock(clock));

    private static HplcRunService NewHplcRunService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, clock),
            new InMemoryFileStorageService(),
            CreateClock(clock),
            NewCapturedValueService(db, clock));

    private static IcpRunService NewIcpRunService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, clock),
            new InMemoryFileStorageService(),
            CreateClock(clock),
            null,
            NewCapturedValueService(db, clock));

    private static MediaPreparationService NewMediaService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db), clock, CreateClock(clock)),
            new ReviewGateService(db, new ElectronicSignatureService(db, clock)),
            clock,
            NewCapturedValueService(db, clock));

    private static SolutionPreparationService NewSolutionService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new UserSectionScopeService(db),
            new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db), clock, CreateClock(clock)),
            new ElectronicSignatureService(db, clock),
            CreateClock(clock),
            NewCapturedValueService(db, clock));

    private static TestWorkflowEngine NewWorkflowEngine(MicroLimsDbContext db, TimeProvider clock)
    {
        var labClock = CreateClock(clock);
        var reviewGate = new ReviewGateService(db, new ElectronicSignatureService(db, clock));
        var sampleReview = new SampleReviewService(
            db,
            new SegregationOfDutiesGuard(db),
            reviewGate,
            new UserSectionScopeService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), clock),
            TestServiceFactory.OosInvestigation(db, clock),
            clock);
        return new TestWorkflowEngine(
            db,
            sampleReview,
            new ResultProjectionService(db, NullLogger<ResultProjectionService>.Instance),
            new IncubatorEligibilityService(db),
            new MediaAppearanceSnapshotService(db, NullLogger<MediaAppearanceSnapshotService>.Instance),
            new SegregationOfDutiesGuard(db),
            reviewGate,
            new CompetencyGuard(db, labClock, new ItemSopResolver(db)),
            new SopRevisionCapture(db, new ItemSopResolver(db), clock),
            new ElectronicSignatureService(db, clock),
            new UserSectionScopeService(db),
            labClock,
            timeProvider: clock,
            capturedValues: NewCapturedValueService(db, clock));
    }

    private static SampleSummaryService NewSampleSummaryService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new PdfGenerator(),
            new WordGenerator(),
            new ReviewGateService(db, new ElectronicSignatureService(db, clock)),
            new OosGate(db, new OosOpeningRule(db)),
            clock,
            CreateClock(clock));

    private async Task<(int DeptId, int SectionId, int UserId)> SeedIsolatedLabAndAnalystAsync()
    {
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        await using var arrangeDb = _fixture.CreateDbContext();

        var dept = new DocumentDepartment { Name = $"CF Dept {uid}", Code = $"CFD-{uid}", IsActive = true };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var section = new DocumentSection { Name = $"CF Lab {uid}", Code = $"CFL-{uid}", DepartmentId = dept.Id, IsActive = true };
        arrangeDb.DocumentSections.Add(section);
        await arrangeDb.SaveChangesAsync();

        var roleId = await arrangeDb.Roles.AsNoTracking()
            .Where(r => r.Type == RoleType.Analyst)
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            FullName = $"CF Analyst {uid}",
            Username = $"cf_{uid}".ToLowerInvariant(),
            PasswordHash = TestPasswords.Hash(Password),
            RoleId = roleId,
            IsActive = true
        };
        arrangeDb.Users.Add(user);
        await arrangeDb.SaveChangesAsync();

        arrangeDb.UserOrgMemberships.Add(new UserOrgMembership
        {
            UserId = user.Id,
            DepartmentId = dept.Id,
            SectionId = section.Id
        });
        await arrangeDb.SaveChangesAsync();

        return (dept.Id, section.Id, user.Id);
    }

    private async Task<int> SeedInstrumentAsync(
        int sectionId,
        EquipmentType type,
        string parserKey,
        string configJson = "{}",
        DateTime? calibrationDueDate = null)
    {
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        await using var arrangeDb = _fixture.CreateDbContext();

        var format = new InstrumentFormat
        {
            Name = $"CF-Fmt-{parserKey}-{uid}",
            Kind = InstrumentFormatKind.Frame,
            IsActive = true,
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
            Name = $"CF {type} {uid}",
            Code = $"CFEQ-{uid}",
            Type = type,
            SectionId = sectionId,
            InstrumentFormatId = format.Id,
            CalibrationDueDate = calibrationDueDate ?? new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
        };
        arrangeDb.Equipment.Add(eq);
        await arrangeDb.SaveChangesAsync();
        return eq.Id;
    }

    private async Task<int> SubmitFrameAsync(int equipmentId, int userId, string frame, TimeProvider clock)
    {
        await using var db = _fixture.CreateDbContext(clock);
        var dto = await NewReadingService(db, clock).SubmitFrameAsync(
            equipmentId,
            Encoding.ASCII.GetBytes(frame),
            InstrumentRoute.Browser,
            userId,
            agentId: null);
        return dto.Id;
    }

    private async Task<int> EnsureCauseAsync(MicroLimsDbContext db)
    {
        var cause = await db.CausesOfTesting.FirstOrDefaultAsync();
        if (cause is null)
        {
            cause = new CauseOfTesting { Name = "Routine", IsActive = true };
            db.CausesOfTesting.Add(cause);
            await db.SaveChangesAsync();
        }
        return cause.Id;
    }

    [PostgresFact]
    public async Task Hplc_ConnectedFields_ReadingTypedAndRefusal()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();
        var balanceId = await SeedInstrumentAsync(sectionId, EquipmentType.Balance, "mt-sics");

        int runId, sstAnalyteId, runSampleId, stdLotId, testOrderId, sampleId, hplcMethodAnalyteId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;

            var diluent = await BaseHplc.AddSolutionAsync(arrangeDb, sectionId, "Dil " + tag, SolutionType.Diluent);
            var mp = await BaseHplc.AddSolutionAsync(arrangeDb, sectionId, "MP " + tag, SolutionType.MobilePhase);
            var stdEntry = await BaseHplc.AddEntryAsync(arrangeDb, sectionId, "STD-" + tag);

            var method = new HplcMethod
            {
                Name = "HPLC " + tag,
                Abbreviation = "H" + tag,
                SectionId = sectionId,
                DiluentSolutionId = diluent.Id,
                ResultMode = HplcResultMode.Assay,
                Technique = HplcTechnique.Hplc,
                ColumnDesignation = "L1",
                IsActive = true,
            };
            method.MobilePhases.Add(new HplcMethodMobilePhase { Channel = "A", SolutionMasterId = mp.Id });
            var analyte = new HplcMethodAnalyte
            {
                Name = "API",
                DisplayOrder = 1,
                StandardEntryId = stdEntry.Id,
                TheoreticalWeightStdMg = 25m,
                TheoreticalWeightTestMg = 50m,
                StandardInjections = 1,
                SstMaxRsdPercent = 2m
            };
            method.Analytes.Add(analyte);

            var stage = await arrangeDb.ProductionStages.FirstOrDefaultAsync(p => p.Role == ProductionStageRole.Finished);
            if (stage is null)
            {
                stage = new ProductionStage { Name = "FP " + tag, Role = ProductionStageRole.Finished, IsActive = true };
                arrangeDb.ProductionStages.Add(stage);
                await arrangeDb.SaveChangesAsync();
            }
            arrangeDb.HplcMethods.Add(method);

            var hplcEquip = new Equipment
            {
                Name = "HPLC-" + tag,
                Code = "EQH-" + tag,
                Type = EquipmentType.Hplc,
                SectionId = sectionId,
                CalibrationDueDate = new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
            };
            arrangeDb.Equipment.Add(hplcEquip);
            await arrangeDb.SaveChangesAsync();

            var col = new ChromatographyColumn
            {
                Code = "COL-" + tag,
                Name = "C18 " + tag,
                UspDesignation = "L1",
                SectionId = sectionId,
                IsActive = true,
                CompatibleEquipment = { hplcEquip }
            };
            arrangeDb.ChromatographyColumns.Add(col);

            var mpPrep = new SolutionPreparation
            {
                SectionId = sectionId,
                Code = "MP-" + tag,
                SolutionMasterId = mp.Id,
                Type = SolutionType.MobilePhase,
                HplcMethodId = method.Id,
                Status = SolutionPreparationStatus.Prepared,
                StartedByUserId = userId,
                StartedAt = FixedNow.UtcDateTime.AddHours(-2),
                PreparedByUserId = userId,
                PreparedAt = FixedNow.UtcDateTime.AddHours(-1),
                ExpiresAt = FixedNow.UtcDateTime.AddDays(5),
                FinalVolumeMl = 1000m
            };
            arrangeDb.SolutionPreparations.Add(mpPrep);

            var stdLot = new Material
            {
                SectionId = sectionId,
                MaterialType = MaterialType.ReferenceStandard,
                MaterialMasterEntryId = stdEntry.Id,
                MaterialName = stdEntry.Name,
                ManufacturerName = "USP",
                BatchNumber = "LOT-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
                ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Vault",
                QuantityReceived = 10m,
                QuantityRemaining = 10m,
                Unit = MaterialUnit.Gram,
                Purity = 99.8m,
                MoisturePercent = 0.2m,
                CreatedByUserId = userId,
                LastModifiedByUserId = userId
            };
            arrangeDb.Materials.Add(stdLot);

            var item = new Item { Code = "ITM-" + tag, Name = "Product " + tag, Category = SampleCategory.FinishedProduct, IsActive = true };
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();

            var testDef = new TestDefinition
            {
                Code = "HPLCT_" + tag,
                DisplayName = "HPLC Assay " + tag,
                SectionId = sectionId,
                WorkflowType = WorkflowType.HplcMethodAssay,
                EquationType = EquationType.HplcMethodAssay,
                HplcMethodId = method.Id,
                ReplicateCount = 2,
                IsActive = true
            };
            arrangeDb.TestDefinitions.Add(testDef);
            await arrangeDb.SaveChangesAsync();
            arrangeDb.TestDefinitionStageReplicates.Add(new TestDefinitionStageReplicate
            {
                TestDefinitionId = testDef.Id,
                Role = ProductionStageRole.Finished,
                SampleReplicates = 2
            });
            var spec = new Specification
            {
                ItemId = item.Id,
                TestCode = testDef.Code,
                ParameterName = "API",
                HplcMethodAnalyteId = analyte.Id,
                LimitType = LimitType.Range,
                LowerLimit = 90m,
                UpperLimit = 110m,
                Unit = "%",
                ResultBasis = ResultBasis.PercentAsIs,
                DisplayOrder = 1
            };
            arrangeDb.Specifications.Add(spec);

            var causeId = await EnsureCauseAsync(arrangeDb);
            var sample = new Sample
            {
                ReferenceNumber = "FP-" + tag,
                Category = SampleCategory.FinishedProduct,
                ItemId = item.Id,
                ProductionStageId = stage.Id,
                ProductionStage = stage.Name,
                ReceivedAt = FixedNow.UtcDateTime,
                CauseOfTestingId = causeId,
                ReceivedByUserId = userId,
                Status = SampleStatus.InTesting
            };
            arrangeDb.Samples.Add(sample);
            await arrangeDb.SaveChangesAsync();

            var order = new TestOrder
            {
                SampleId = sample.Id,
                TestCode = testDef.Code,
                SectionId = sectionId,
                CurrentStep = WorkflowStep.Running,
                Status = ApprovalStatus.InProgress
            };
            arrangeDb.TestOrders.Add(order);
            await arrangeDb.SaveChangesAsync();

            var run = await NewHplcRunService(arrangeDb, clock).StartRunAsync(
                new StartHplcRunRequest(hplcEquip.Id, method.Id, col.Id, [new HplcMobilePhaseAssignmentInput("A", mpPrep.Id)]),
                userId);

            runId = run.Id;
            sstAnalyteId = run.Sst!.Analytes[0].Id;
            stdLotId = stdLot.Id;
            testOrderId = order.Id;
            sampleId = sample.Id;
            hplcMethodAnalyteId = analyte.Id;
        }

        var stdReadingId = await SubmitFrameAsync(balanceId, userId, "S S   0.0254 g\r\n", clock);
        var rep1ReadingId = await SubmitFrameAsync(balanceId, userId, "S S   0.0512 g\r\n", clock);

        // Act 1: Bare number on connected SST weight refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewHplcRunService(actDb, clock);
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.SaveSstAsync(
                runId,
                new SaveSstRequest([new SaveSstAnalyteInput(sstAnalyteId, stdLotId, 25.4m, [1000m], null, null, null, null, null, null, null)]),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, ex.Code);
            Assert.Equal("Select the balance and give a reason, or use a reading.", ex.Message);
        }

        // Act 2: Reading path on SST + Confirm SST + Assign sample
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewHplcRunService(actDb, clock);
            var savedRun = await svc.SaveSstAsync(
                runId,
                new SaveSstRequest([new SaveSstAnalyteInput(
                    sstAnalyteId, stdLotId, 0m, [1000m],
                    null, null, null, null, null, null, null, null,
                    new CapturedValueInput(null, null, stdReadingId, null, null))]),
                userId);

            Assert.Equal(25.4m, savedRun.Sst!.Analytes[0].StandardWeightMg);
            Assert.NotNull(savedRun.Sst.Analytes[0].StandardWeightProvenance);
            Assert.Equal(ValueSource.Instrument, savedRun.Sst.Analytes[0].StandardWeightProvenance!.Source);

            await svc.UploadEvidenceAsync(runId, null, HplcEvidenceContext.Sst, HplcEvidenceKind.StandardReport, "std.pdf", "application/pdf", PdfBytes, userId);
            await svc.ConfirmSstAsync(runId, new ConfirmSstRequest(Password, "SST ok"), userId, null);
            var assigned = await svc.AssignSamplesAsync(runId, [testOrderId], userId);
            runSampleId = assigned.Samples[0].Id;
        }

        // Act 3: Bare number on connected replicate weight refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewHplcRunService(actDb, clock);
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.SaveReplicatesAsync(
                runSampleId,
                new SaveReplicatesRequest([
                    new HplcReplicateInput(51.2m, [new HplcReplicateResponseInput(hplcMethodAnalyteId, 1000m)]),
                    new HplcReplicateInput(50.0m, [new HplcReplicateResponseInput(hplcMethodAnalyteId, 1000m)])
                ]),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, ex.Code);
        }

        // Act 4: Save replicates (1 via reading, 1 via typed with reason) + submit for review
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewHplcRunService(actDb, clock);
            var entry = await svc.SaveReplicatesAsync(
                runSampleId,
                new SaveReplicatesRequest([
                    new HplcReplicateInput(
                        0m,
                        [new HplcReplicateResponseInput(hplcMethodAnalyteId, 1000m)],
                        WeightCapture: new CapturedValueInput(null, null, rep1ReadingId, null, null)),
                    new HplcReplicateInput(
                        50.0m,
                        [new HplcReplicateResponseInput(hplcMethodAnalyteId, 1000m)],
                        WeightCapture: new CapturedValueInput(50.0m, "mg", null, balanceId, "Typed second replicate weight with reason."))
                ]),
                userId);

            Assert.Equal(51.2m, entry.Replicates[0].ActualWeightMg);
            Assert.Equal(ValueSource.Instrument, entry.Replicates[0].WeightProvenance!.Source);
            Assert.Equal(ValueSource.Manual, entry.Replicates[1].WeightProvenance!.Source);
            Assert.Equal("Typed second replicate weight with reason.", entry.Replicates[1].WeightProvenance!.ManualReason);

            await svc.UploadEvidenceAsync(runId, runSampleId, HplcEvidenceContext.Sample, HplcEvidenceKind.SampleReport, "smp.pdf", "application/pdf", PdfBytes, userId);
            await NewWorkflowEngine(actDb, clock).SubmitHplcMethodAssayAsync(runSampleId, Password, "submit", userId);
        }

        // Assert: Fresh DbContext (.AsNoTracking()) + AuditLogs + InstrumentReadingUse + SampleSummary
        await using var assertDb = _fixture.CreateDbContext(clock);
        var sstRow = await assertDb.HplcSstAnalytes.AsNoTracking().SingleAsync(a => a.Id == sstAnalyteId);
        Assert.Equal(25.4m, sstRow.StandardWeightMg);
        Assert.Equal(ValueSource.Instrument, sstRow.StandardWeightProvenance!.Source);
        Assert.Equal(stdReadingId, sstRow.StandardWeightProvenance.ReadingId);

        var reps = await assertDb.HplcSampleReplicates.AsNoTracking()
            .Where(r => r.HplcRunSampleId == runSampleId)
            .OrderBy(r => r.ReplicateNo)
            .ToListAsync();
        Assert.Equal(2, reps.Count);
        Assert.Equal(51.2m, reps[0].ActualWeightMg);
        Assert.Equal(ValueSource.Instrument, reps[0].WeightProvenance!.Source);
        Assert.Equal(ValueSource.Manual, reps[1].WeightProvenance!.Source);

        var uses = await assertDb.InstrumentReadingUses.AsNoTracking()
            .Where(u => u.ReadingId == stdReadingId || u.ReadingId == rep1ReadingId)
            .ToListAsync();
        Assert.Equal(2, uses.Count);
        Assert.Contains(uses, u => u.ReadingId == stdReadingId && u.TargetEntity == nameof(HplcSstAnalyte) && u.TargetId == sstAnalyteId);
        Assert.Contains(uses, u => u.ReadingId == rep1ReadingId && u.TargetEntity == nameof(HplcSampleReplicate) && u.TargetId == reps[0].Id);

        var provenanceAudits = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(Domain.ValueObjects.ValueProvenance)
                && (a.EntityId == sstAnalyteId.ToString() || a.EntityId == reps[0].Id.ToString() || a.EntityId == reps[1].Id.ToString()))
            .ToListAsync();
        Assert.NotEmpty(provenanceAudits);
        Assert.Contains(provenanceAudits, a => a.NewValue != null && a.NewValue.Contains("Typed second replicate weight with reason."));

        var summary = await NewSampleSummaryService(assertDb, clock).GetSummaryAsync(sampleId);
        Assert.NotNull(summary);
        Assert.Equal(1, summary!.ManualEntryCount);
        var orderSummary = Assert.Single(summary.TestOrders);
        Assert.NotNull(orderSummary.ProvenanceSummary);
        Assert.Equal(1, orderSummary.ProvenanceSummary!.ManualCount);
        Assert.Equal(2, orderSummary.ProvenanceSummary.InstrumentCount);
    }

    [PostgresFact]
    public async Task Icp_ConnectedField_ReadingTypedRefusalAndWeightOptionalMode()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();
        var balanceId = await SeedInstrumentAsync(sectionId, EquipmentType.Balance, "mt-sics");

        int assayRunSampleId, impurityRunSampleId, elementId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;

            var calEntry = new MaterialMasterEntry
            {
                SectionId = sectionId,
                Code = "ICPCAL-" + tag,
                Name = "ICP Cal " + tag,
                Category = MaterialMasterCategory.ReferenceStandard,
                BaseUnit = MaterialUnit.Milliliter,
                IsActive = true,
                CreatedByUserId = userId,
                CreatedAt = FixedNow.UtcDateTime,
                LastModifiedByUserId = userId,
                LastModifiedAt = FixedNow.UtcDateTime
            };
            arrangeDb.MaterialMasterEntries.Add(calEntry);
            await arrangeDb.SaveChangesAsync();

            var lot = new Material
            {
                SectionId = sectionId,
                MaterialType = MaterialType.ReferenceStandard,
                MaterialMasterEntryId = calEntry.Id,
                MaterialName = calEntry.Name,
                ManufacturerName = "Acme",
                BatchNumber = "LOT-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
                ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf",
                QuantityReceived = 100m,
                QuantityRemaining = 100m,
                Unit = MaterialUnit.Milliliter,
                Purity = 99.9m,
                MoisturePercent = 0m,
                CreatedByUserId = userId,
                LastModifiedByUserId = userId
            };
            var icpEquip = new Equipment
            {
                Name = "ICP-" + tag,
                Code = "EQI-" + tag,
                Type = EquipmentType.IcpOes,
                SectionId = sectionId,
                CalibrationDueDate = new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
            };
            var assayDef = new TestDefinition
            {
                Code = "ICPA_" + tag,
                DisplayName = "ICP Assay " + tag,
                SectionId = sectionId,
                WorkflowType = WorkflowType.IcpMethodAssay,
                EquationType = EquationType.IcpMethodAssay,
                IsActive = true,
                IcpMode = IcpTestMode.Assay,
                IcpSampleForm = IcpSampleForm.Solid,
                IcpTheoreticalAmount = 0.5m,
                IcpElements = { new TestDefinitionIcpElement { Symbol = "Ca", DisplayOrder = 1, TargetPpm = 20m } }
            };
            var impDef = new TestDefinition
            {
                Code = "ICPI_" + tag,
                DisplayName = "ICP Impurity " + tag,
                SectionId = sectionId,
                WorkflowType = WorkflowType.IcpMethodAssay,
                EquationType = EquationType.IcpMethodAssay,
                IsActive = true,
                IcpMode = IcpTestMode.Impurity,
                IcpElements = { new TestDefinitionIcpElement { Symbol = "Ca", DisplayOrder = 1 } }
            };
            var item = new Item { Code = "ITMI-" + tag, Name = "ICP Item " + tag, Category = SampleCategory.FinishedProduct, IsActive = true };
            arrangeDb.Materials.Add(lot);
            arrangeDb.Equipment.Add(icpEquip);
            arrangeDb.TestDefinitions.AddRange(assayDef, impDef);
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();

            var assayEl = assayDef.IcpElements.Single();
            var impEl = impDef.IcpElements.Single();
            elementId = assayEl.Id;
            arrangeDb.Specifications.AddRange(
                new Specification { ItemId = item.Id, TestCode = assayDef.Code, ParameterName = "Ca", IcpTestElementId = assayEl.Id, LimitType = LimitType.Range, LowerLimit = 90m, UpperLimit = 110m, Unit = "%", DisplayOrder = 1 },
                new Specification { ItemId = item.Id, TestCode = impDef.Code, ParameterName = "Ca", IcpTestElementId = impEl.Id, LimitType = LimitType.NotMoreThan, UpperLimit = 100m, Unit = "ppm", DisplayOrder = 1 });

            var causeId = await EnsureCauseAsync(arrangeDb);
            var sample1 = new Sample { ReferenceNumber = "FP1-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var sample2 = new Sample { ReferenceNumber = "FP2-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            arrangeDb.Samples.AddRange(sample1, sample2);
            await arrangeDb.SaveChangesAsync();

            var o1 = new TestOrder { SampleId = sample1.Id, TestCode = assayDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o2 = new TestOrder { SampleId = sample2.Id, TestCode = impDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            arrangeDb.TestOrders.AddRange(o1, o2);
            await arrangeDb.SaveChangesAsync();

            var svc = NewIcpRunService(arrangeDb, clock);
            var run = await svc.StartRunAsync(new StartIcpRunRequest(icpEquip.Id), userId);
            await svc.SaveCalibrationAsync(run.Id, new SaveIcpCalibrationRequest(lot.Id, [new SaveIcpCalibrationElementInput("Ca", 0.9995m)]), userId);
            await svc.UploadEvidenceAsync(run.Id, null, IcpEvidenceContext.Calibration, IcpEvidenceKind.CalibrationReport, "cal.pdf", "application/pdf", new MemoryStream(PdfBytes), userId);
            await svc.ConfirmCalibrationAsync(run.Id, new ConfirmIcpCalibrationRequest(Password, null), userId, null);
            var assigned = await svc.AssignSamplesAsync(run.Id, new AssignIcpSamplesRequest([o1.Id, o2.Id], Password, null), userId, null);
            assayRunSampleId = assigned.Samples.Single(s => s.TestOrderId == o1.Id).Id;
            impurityRunSampleId = assigned.Samples.Single(s => s.TestOrderId == o2.Id).Id;
        }

        var readingId = await SubmitFrameAsync(balanceId, userId, "S S   1250 mg\r\n", clock);

        // Act 1: Bare number refused on Assay mode
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewIcpRunService(actDb, clock);
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => svc.SaveEntryAsync(
                assayRunSampleId,
                new SaveIcpSampleEntryRequest(1.25m, [new IcpConcentrationInput(elementId, 20m)]),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, ex.Code);
        }

        // Act 2: Reading path converts 1250 mg -> 1.25 g and weight-optional Impurity mode succeeds without WeightCapture
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var svc = NewIcpRunService(actDb, clock);
            var dto = await svc.SaveEntryAsync(
                assayRunSampleId,
                new SaveIcpSampleEntryRequest(null, [new IcpConcentrationInput(elementId, 20m)], new CapturedValueInput(null, null, readingId, null, null)),
                userId);
            Assert.Equal(1.25m, dto.ActualWeightG);
            Assert.Equal(ValueSource.Instrument, dto.WeightProvenance!.Source);

            var impElId = (await actDb.IcpRunSamples.Include(s => s.TestOrder).FirstAsync(s => s.Id == impurityRunSampleId)).TestOrder!.TestCode;
            var elId = await actDb.TestDefinitionIcpElements.Where(e => e.TestDefinition!.Code == impElId).Select(e => e.Id).SingleAsync();
            var impDto = await svc.SaveEntryAsync(
                impurityRunSampleId,
                new SaveIcpSampleEntryRequest(null, [new IcpConcentrationInput(elId, 5m)]),
                userId);
            Assert.Null(impDto.ActualWeightG);
            Assert.Null(impDto.WeightProvenance);
        }

        // Assert
        await using var assertDb = _fixture.CreateDbContext(clock);
        var saved = await assertDb.IcpRunSamples.AsNoTracking().SingleAsync(s => s.Id == assayRunSampleId);
        Assert.Equal(1.25m, saved.ActualWeightG);
        Assert.Equal(ValueSource.Instrument, saved.WeightProvenance!.Source);
        Assert.Equal(readingId, saved.WeightProvenance.ReadingId);
        var use = await assertDb.InstrumentReadingUses.AsNoTracking().SingleAsync(u => u.ReadingId == readingId);
        Assert.Equal(nameof(IcpRunSample), use.TargetEntity);
        Assert.Equal(assayRunSampleId, use.TargetId);
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Domain.ValueObjects.ValueProvenance) && a.EntityId == assayRunSampleId.ToString()));
    }

    [PostgresFact]
    public async Task Titration_Uv_And_WeightVariation_ConnectedFields_ReadingTypedAndRefusal()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();
        var balanceId = await SeedInstrumentAsync(sectionId, EquipmentType.Balance, "mt-sics");

        int titrOrderId, titrStdLotId, titrantPrepId;
        int uvOrderId, uvSpecId, uvEquipId, uvStdLotId;
        int wvOrderId, wvEquipId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;
            var causeId = await EnsureCauseAsync(arrangeDb);
            var item = new Item { Code = "ITMW-" + tag, Name = "Workflow Item " + tag, Category = SampleCategory.FinishedProduct, IsActive = true };
            arrangeDb.Items.Add(item);

            var fpSectionId = await arrangeDb.DocumentSections.Where(s => s.Code == "FP").Select(s => s.Id).SingleAsync();
            var titrator = new Equipment { Name = "Titrator " + tag, Code = "TIT-" + tag, Type = EquipmentType.Titrator, SectionId = fpSectionId };
            var uvEquip = new Equipment { Name = "UV " + tag, Code = "UV-" + tag, Type = EquipmentType.UvVis, SectionId = fpSectionId };
            var wvFpBalance = new Equipment { Name = "WVBal " + tag, Code = "WVB-" + tag, Type = EquipmentType.Balance, SectionId = fpSectionId };
            arrangeDb.Equipment.AddRange(titrator, uvEquip, wvFpBalance);

            var stdEntry = new MaterialMasterEntry
            {
                SectionId = sectionId, Code = "STDW-" + tag, Name = "Std " + tag,
                Category = MaterialMasterCategory.ReferenceStandard, BaseUnit = MaterialUnit.Gram,
                IsActive = true, CreatedByUserId = userId, CreatedAt = FixedNow.UtcDateTime,
                LastModifiedByUserId = userId, LastModifiedAt = FixedNow.UtcDateTime
            };
            var titrantMaster = new SolutionMaster
            {
                SectionId = sectionId, Name = "NaOH " + tag, Type = SolutionType.Titrant,
                ShelfLifeValue = 30, ShelfLifeUnit = ShelfLifeUnit.Days,
                StorageCondition = "RT", FinalVolumeMl = 1000m, Instructions = "-",
                StrengthUnit = TitrantStrengthUnit.Normal, NominalStrength = 0.1m,
                StandardizationMode = StandardizationMode.PrimaryStandard, IsActive = true,
                CreatedByUserId = userId, CreatedAt = FixedNow.UtcDateTime,
                LastModifiedByUserId = userId, LastModifiedAt = FixedNow.UtcDateTime
            };
            arrangeDb.MaterialMasterEntries.Add(stdEntry);
            arrangeDb.SolutionMasters.Add(titrantMaster);
            await arrangeDb.SaveChangesAsync();
            uvEquipId = uvEquip.Id;
            wvEquipId = wvFpBalance.Id;

            var stdLot = new Material
            {
                SectionId = sectionId, MaterialType = MaterialType.ReferenceStandard, MaterialMasterEntryId = stdEntry.Id,
                MaterialName = stdEntry.Name, ManufacturerName = "USP", BatchNumber = "SL-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5), ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf", QuantityReceived = 10m, QuantityRemaining = 10m, Unit = MaterialUnit.Gram,
                Purity = 99.5m, MoisturePercent = 0.5m, CreatedByUserId = userId, LastModifiedByUserId = userId
            };
            arrangeDb.Materials.Add(stdLot);

            var titrantPrep = new SolutionPreparation
            {
                SectionId = sectionId, Code = "VS-" + tag, SolutionMasterId = titrantMaster.Id,
                Type = SolutionType.Titrant, Status = SolutionPreparationStatus.Prepared,
                StartedByUserId = userId, StartedAt = FixedNow.UtcDateTime.AddDays(-2),
                PreparedByUserId = userId, PreparedAt = FixedNow.UtcDateTime.AddDays(-1),
                ExpiresAt = FixedNow.UtcDateTime.AddDays(20), FinalVolumeMl = 1000m,
                RecipeSnapshotJson = JsonSerializer.Serialize(new SolutionMasterResponse
                {
                    Id = titrantMaster.Id, Name = titrantMaster.Name, Type = SolutionType.Titrant,
                    NominalStrength = 0.1m, StrengthUnit = TitrantStrengthUnit.Normal,
                    ShelfLifeValue = 30, ShelfLifeUnit = ShelfLifeUnit.Days,
                    StorageCondition = "RT", Instructions = "-"
                }, SnapshotJson.Options)
            };
            arrangeDb.SolutionPreparations.Add(titrantPrep);
            await arrangeDb.SaveChangesAsync();

            var titrantUser = await arrangeDb.Users.FirstAsync(u => u.Id == userId);
            arrangeDb.TitrantStandardizations.Add(new TitrantStandardization
            {
                SolutionPreparationId = titrantPrep.Id,
                Mode = StandardizationMode.PrimaryStandard,
                StandardizedByUserId = userId,
                StandardizedAt = FixedNow.UtcDateTime.AddHours(-3),
                MeanFactor = 1.0m,
                Passed = true,
                TemperatureC = 25m,
                ValidUntil = FixedNow.UtcDateTime.AddDays(30),
                Signature = new ElectronicSignature
                {
                    UserId = userId,
                    UserFullNameSnapshot = titrantUser.FullName,
                    UsernameSnapshot = titrantUser.Username,
                    RoleSnapshot = "Analyst",
                    MeaningOfSignature = SignatureMeaning.TitrantStandardized,
                    EntityType = nameof(TitrantStandardization),
                    EntityId = titrantPrep.Id,
                    SignedAt = FixedNow.UtcDateTime.AddHours(-3)
                }
            });

            var titrDef = new TestDefinition
            {
                Code = "TITR_" + tag, DisplayName = "Titration " + tag, SectionId = sectionId, IsActive = true,
                WorkflowType = WorkflowType.Titration, EquationType = EquationType.Titration,
                TitrationType = TitrationType.AcidBase, TitrationMode = TitrationMode.Direct,
                TitrationCalculation = TitrationCalculation.Relative, TitrationStandardEntryId = stdEntry.Id,
                TitrantSolutionMasterId = titrantMaster.Id,
                TitrationEndpoint = TitrationEndpoint.Visual, TitrationBlankRequired = false,
                ReplicateCount = 1
            };
            var uvDef = new TestDefinition
            {
                Code = "UVT_" + tag, DisplayName = "UV " + tag, SectionId = sectionId, IsActive = true,
                WorkflowType = WorkflowType.UvSpectrophotometry, EquationType = EquationType.UvSpectrophotometry,
                ReplicateCount = 1, UvCalculationMode = UvCalculationMode.StandardComparison,
                UvTotalVolumeMl = 100m, UvStandardVolumeMl = 100m, UvStandardEntryId = stdEntry.Id
            };
            var wvDef = new TestDefinition
            {
                Code = "WVT_" + tag, DisplayName = "WV " + tag, SectionId = sectionId, IsActive = true,
                WorkflowType = WorkflowType.WeightVariation, EquationType = EquationType.WeightVariation,
                WvUnitCount = 20
            };
            arrangeDb.TestDefinitions.AddRange(titrDef, uvDef, wvDef);
            await arrangeDb.SaveChangesAsync();

            var titrSpec = new Specification { ItemId = item.Id, TestCode = titrDef.Code, ParameterName = "Assay", LimitType = LimitType.Range, LowerLimit = 0m, UpperLimit = 500m, Unit = "%", ResultBasis = ResultBasis.PercentAsIs, DisplayOrder = 1 };
            var uvSpec = new Specification { ItemId = item.Id, TestCode = uvDef.Code, ParameterName = "UV Assay", LimitType = LimitType.Range, LowerLimit = 0m, UpperLimit = 500m, Unit = "%", ResultBasis = ResultBasis.PercentAsIs, DisplayOrder = 1 };
            var wvSpec = new Specification { ItemId = item.Id, TestCode = wvDef.Code, ParameterName = "Weight Var", LimitType = LimitType.WeightVariation, DosageForm = DosageForm.Tablet, Unit = "mg", DisplayOrder = 1 };
            arrangeDb.Specifications.AddRange(titrSpec, uvSpec, wvSpec);

            var s1 = new Sample { ReferenceNumber = "T-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var s2 = new Sample { ReferenceNumber = "U-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var s3 = new Sample { ReferenceNumber = "W-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            arrangeDb.Samples.AddRange(s1, s2, s3);
            await arrangeDb.SaveChangesAsync();

            var o1 = new TestOrder { SampleId = s1.Id, TestCode = titrDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o2 = new TestOrder { SampleId = s2.Id, TestCode = uvDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o3 = new TestOrder { SampleId = s3.Id, TestCode = wvDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            arrangeDb.TestOrders.AddRange(o1, o2, o3);
            await arrangeDb.SaveChangesAsync();

            titrOrderId = o1.Id; titrStdLotId = stdLot.Id; titrantPrepId = titrantPrep.Id;
            uvOrderId = o2.Id; uvSpecId = uvSpec.Id; uvStdLotId = stdLot.Id;
            wvOrderId = o3.Id;
            // keep spec id for titration
            titrSpec = await arrangeDb.Specifications.SingleAsync(x => x.Id == titrSpec.Id);
        }

        var titrStdReadingId = await SubmitFrameAsync(balanceId, userId, "S S   0.1000 g\r\n", clock);
        var titrRepReadingId = await SubmitFrameAsync(balanceId, userId, "S S   0.2000 g\r\n", clock);
        var uvStdReadingId = await SubmitFrameAsync(balanceId, userId, "S S   25.0 mg\r\n", clock);
        var uvRepReadingId = await SubmitFrameAsync(balanceId, userId, "S S   100.0 mg\r\n", clock);
        var wvUnitReadingId = await SubmitFrameAsync(balanceId, userId, "S S   0.2500 g\r\n", clock);

        int titrSpecId;
        await using (var qDb = _fixture.CreateDbContext(clock))
        {
            var code = await qDb.TestOrders.Where(o => o.Id == titrOrderId).Select(o => o.TestCode).SingleAsync();
            titrSpecId = await qDb.Specifications.Where(s => s.TestCode == code).Select(s => s.Id).SingleAsync();
        }

        // Bare number refused for Titration, UV, Weight Variation
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var engine = NewWorkflowEngine(actDb, clock);
            var exT = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordTitrationResultAsync(
                titrOrderId,
                new TitrationPayload(FixedNow.UtcDateTime, null, titrantPrepId, null, null, null, null, null,
                    [new TitrationStandardInput(titrStdLotId, 100m, 10m)],
                    [titrSpecId],
                    [new TitrationReplicateInput(200m, 20m)],
                    Password, null),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, exT.Code);

            var exU = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordUvResultAsync(
                uvOrderId,
                new UvPayload(FixedNow.UtcDateTime, uvEquipId, uvStdLotId, 0.025m, 0.5m,
                    [new UvParameterInput(uvSpecId, 444m, null, [new UvReplicateInput(0.1m, 0.5m)])],
                    Password),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, exU.Code);

            var wvBareUnits = Enumerable.Range(0, 20).Select(_ => new WeightVariationUnitPayload(250m)).ToList();
            var exW = await Assert.ThrowsAsync<BusinessRuleException>(() => engine.RecordWeightVariationResultAsync(
                wvOrderId,
                new WeightVariationPayload(FixedNow.UtcDateTime, wvEquipId, null, wvBareUnits, Password),
                userId));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, exW.Code);
        }

        // Reading + typed paths succeed for Titration, UV, Weight Variation
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var engine = NewWorkflowEngine(actDb, clock);

            await engine.RecordTitrationResultAsync(
                titrOrderId,
                new TitrationPayload(FixedNow.UtcDateTime, null, titrantPrepId, null, null, null, null, null,
                    [new TitrationStandardInput(titrStdLotId, 0m, 10m, new CapturedValueInput(null, null, titrStdReadingId, null, null))],
                    [titrSpecId],
                    [new TitrationReplicateInput(0m, 20m, new CapturedValueInput(null, null, titrRepReadingId, null, null))],
                    Password, "titration ok"),
                userId);

            await engine.RecordUvResultAsync(
                uvOrderId,
                new UvPayload(FixedNow.UtcDateTime, uvEquipId, uvStdLotId, null, 0.5m,
                    [new UvParameterInput(uvSpecId, 444m, null, [new UvReplicateInput(null, 0.5m, new CapturedValueInput(null, null, uvRepReadingId, null, null))])],
                    Password, "uv ok",
                    new CapturedValueInput(null, null, uvStdReadingId, null, null)),
                userId);

            var wvUnits = new List<WeightVariationUnitPayload>
            {
                new(WeightCapture: new CapturedValueInput(null, null, wvUnitReadingId, null, null))
            };
            for (int i = 1; i < 20; i++)
            {
                wvUnits.Add(new WeightVariationUnitPayload(
                    WeightCapture: new CapturedValueInput(250m, "mg", null, balanceId, "Manual check tablet unit weight.")));
            }
            await engine.RecordWeightVariationResultAsync(
                wvOrderId,
                new WeightVariationPayload(FixedNow.UtcDateTime, wvEquipId, null, wvUnits, Password, "wv ok"),
                userId);
        }

        // Assert persisted JSON, InstrumentReadingUses, and AuditLogs
        await using var assertDb = _fixture.CreateDbContext(clock);

        var titrAnalysis = await assertDb.TestAnalyses.AsNoTracking().Include(a => a.ParameterResults).SingleAsync(a => a.TestOrderId == titrOrderId);
        using (var condDoc = JsonDocument.Parse(titrAnalysis.ConditionsJson!))
        {
            var entryProv = condDoc.RootElement.GetProperty("standard").GetProperty("entries")[0].GetProperty("weightProvenance");
            Assert.Equal(nameof(ValueSource.Instrument), entryProv.GetProperty("source").GetString());
            Assert.Equal(titrStdReadingId, entryProv.GetProperty("readingId").GetInt32());
        }

        var uvPr = await assertDb.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == uvOrderId);
        using (var uvDoc = JsonDocument.Parse(uvPr.CalculationJson!))
        {
            Assert.Equal(0.025m, uvDoc.RootElement.GetProperty("standard").GetProperty("weightG").GetDecimal());
            Assert.Equal(uvStdReadingId, uvDoc.RootElement.GetProperty("standard").GetProperty("weightProvenance").GetProperty("readingId").GetInt32());
            Assert.Equal(0.1m, uvDoc.RootElement.GetProperty("replicates")[0].GetProperty("weightG").GetDecimal());
            Assert.Equal(uvRepReadingId, uvDoc.RootElement.GetProperty("replicates")[0].GetProperty("weightProvenance").GetProperty("readingId").GetInt32());
        }

        var wvPr = await assertDb.ParameterResults.AsNoTracking().SingleAsync(r => r.TestOrderId == wvOrderId);
        var wvData = JsonSerializer.Deserialize<WeightVariationCalculationData>(wvPr.CalculationJson!, SnapshotJson.Options);
        Assert.NotNull(wvData);
        Assert.Equal(250m, wvData!.Units[0].WeightMg);
        Assert.Equal(ValueSource.Instrument, wvData.Units[0].WeightProvenance!.Source);
        Assert.Equal(wvUnitReadingId, wvData.Units[0].WeightProvenance!.ReadingId);
        Assert.Equal(ValueSource.Manual, wvData.Units[1].WeightProvenance!.Source);
        Assert.Equal("Manual check tablet unit weight.", wvData.Units[1].WeightProvenance!.ManualReason);

        var readingIds = new[] { titrStdReadingId, titrRepReadingId, uvStdReadingId, uvRepReadingId, wvUnitReadingId };
        Assert.Equal(5, await assertDb.InstrumentReadingUses.AsNoTracking().CountAsync(u => readingIds.Contains(u.ReadingId)));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ParameterResult) && a.NewValue != null && a.NewValue.Contains("Manual check tablet unit weight.")));
    }

    [PostgresFact]
    public async Task Media_And_SolutionPreparation_ConnectedFields_ReadingTypedAndRefusal()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();
        var balanceId = await SeedInstrumentAsync(sectionId, EquipmentType.Balance, "mt-sics");
        var phMeterId = await SeedInstrumentAsync(
            sectionId,
            EquipmentType.PhMeter,
            "pattern",
            """{"regex":"(?<value>\\d+\\.\\d+)\\s*(?<unit>pH)"}""");

        int materialId, autoclaveId, prepId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;

            var product = new MediaProduct { Code = "MP-" + tag, Name = "TSA " + tag };
            arrangeDb.MediaProducts.Add(product);
            var autoclave = new Equipment { Name = "Autoclave " + tag, Code = "AC-" + tag, Type = EquipmentType.Autoclave, SectionId = sectionId };
            arrangeDb.Equipment.Add(autoclave);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.MediaConfigurations.Add(new MediaConfiguration
            {
                MediaProductId = product.Id,
                Name = product.Name,
                EvaluationType = EvaluationType.GrowthPromotion,
                IncubationCondition = MediaProductTestData.Condition(product)
            });
            var material = new Material
            {
                SectionId = sectionId, MaterialType = MaterialType.DehydratedMedia, MediaProductId = product.Id,
                MaterialName = product.Name, ManufacturerName = "Oxoid", BatchNumber = "MB-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5), ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf", QuantityReceived = 500m, QuantityRemaining = 500m, Unit = MaterialUnit.Gram,
                CreatedByUserId = userId, LastModifiedByUserId = userId
            };
            var solMaster = new SolutionMaster
            {
                SectionId = sectionId, Name = "Buffer " + tag, Type = SolutionType.Reagent,
                ShelfLifeValue = 7, ShelfLifeUnit = ShelfLifeUnit.Days, PhTarget = 7.0m, PhTolerance = 0.2m, IsActive = true,
                CreatedByUserId = userId, CreatedAt = FixedNow.UtcDateTime,
                LastModifiedByUserId = userId, LastModifiedAt = FixedNow.UtcDateTime
            };
            arrangeDb.Materials.Add(material);
            arrangeDb.SolutionMasters.Add(solMaster);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.MaterialDocuments.Add(new MaterialDocument
            {
                MaterialId = material.Id, DocumentType = MaterialDocumentType.COA, OriginalFileName = "COA.pdf",
                StorageKey = $"material-documents/{material.Id}/coa.pdf", FileExtension = ".pdf", ContentType = "application/pdf",
                FileSizeBytes = 1024, ContentSha256 = "AABBCC", UploadedByUserId = userId, UploadedAt = FixedNow.UtcDateTime,
                Status = MaterialDocumentStatus.Current
            });
            await arrangeDb.SaveChangesAsync();

            var prepResp = await NewSolutionService(arrangeDb, clock).StartAsync(new StartPreparationRequest(solMaster.Id, null), userId);
            materialId = material.Id;
            autoclaveId = autoclave.Id;
            prepId = prepResp.Id;
        }

        var weightReadingId = await SubmitFrameAsync(balanceId, userId, "S S   25000 mg\r\n", clock);
        var mediaPhReadingId = await SubmitFrameAsync(phMeterId, userId, "7.12 pH\r\n", clock);
        var solPhReadingId = await SubmitFrameAsync(phMeterId, userId, "6.95 pH\r\n", clock);

        // Refusal checks on bare values
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var mediaSvc = NewMediaService(actDb, clock);
            var exW = await Assert.ThrowsAsync<BusinessRuleException>(() => mediaSvc.PrepareAsync(new PrepareMediaRequest(
                materialId, 25m, "1000 ml", autoclaveId, "Liquid", "1000 ml", 121m, 15, 1, 7.1m,
                FixedNow.UtcDateTime.AddDays(30), userId)));
            Assert.Equal(MessageCodes.InstrumentBalanceSelectionOrReadingRequired, exW.Code);
            Assert.Equal("Select the balance and give a reason, or use a reading.", exW.Message);

            var exPh = await Assert.ThrowsAsync<BusinessRuleException>(() => mediaSvc.PrepareAsync(new PrepareMediaRequest(
                materialId, 0m, "1000 ml", autoclaveId, "Liquid", "1000 ml", 121m, 15, 1, 7.1m,
                FixedNow.UtcDateTime.AddDays(30), userId,
                TotalWeightCapture: new CapturedValueInput(25m, "g", null, balanceId, "Manual media weight with valid reason."))));
            Assert.Equal(MessageCodes.InstrumentMeterSelectionOrReadingRequired, exPh.Code);
            Assert.Equal("Select the meter and give a reason, or use a reading.", exPh.Message);

            var solSvc = NewSolutionService(actDb, clock);
            var exSol = await Assert.ThrowsAsync<BusinessRuleException>(() => solSvc.SaveAsync(
                prepId,
                new SavePreparationRequest([], 100m, 7.0m),
                userId));
            Assert.Equal(MessageCodes.InstrumentMeterSelectionOrReadingRequired, exSol.Code);
        }

        // Reading path on Media + SolutionPreparation (and null pH allowed while InProgress)
        int mediaId;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var mediaSvc = NewMediaService(actDb, clock);
            var mediaResp = await mediaSvc.PrepareAsync(new PrepareMediaRequest(
                materialId, 0m, "1000 ml", autoclaveId, "Liquid", "1000 ml", 121m, 15, 1, 0m,
                FixedNow.UtcDateTime.AddDays(30), userId,
                TotalWeightCapture: new CapturedValueInput(null, null, weightReadingId, null, null),
                PhCapture: new CapturedValueInput(null, null, mediaPhReadingId, null, null)));
            mediaId = mediaResp.Id;
            Assert.Equal(25m, mediaResp.TotalWeight);
            Assert.Equal(7.12m, mediaResp.Ph);
            Assert.Equal(ValueSource.Instrument, mediaResp.TotalWeightProvenance!.Source);
            Assert.Equal(ValueSource.Instrument, mediaResp.PhProvenance!.Source);

            var solSvc = NewSolutionService(actDb, clock);
            await solSvc.SaveAsync(prepId, new SavePreparationRequest([], 100m, null), userId);
            var solResp = await solSvc.SaveAsync(
                prepId,
                new SavePreparationRequest([], 100m, null, MeasuredPhCapture: new CapturedValueInput(null, null, solPhReadingId, null, null)),
                userId);
            Assert.Equal(6.95m, solResp.MeasuredPh);
            Assert.Equal(ValueSource.Instrument, solResp.MeasuredPhProvenance!.Source);
        }

        // Assert DB state, stock deduction, InstrumentReadingUse, and AuditLogs
        await using var assertDb = _fixture.CreateDbContext(clock);
        var mat = await assertDb.Materials.AsNoTracking().SingleAsync(m => m.Id == materialId);
        Assert.Equal(475m, mat.QuantityRemaining);

        var media = await assertDb.Media.AsNoTracking().SingleAsync(m => m.Id == mediaId);
        Assert.Equal(25m, media.TotalWeight);
        Assert.Equal(weightReadingId, media.TotalWeightProvenance!.ReadingId);
        Assert.Equal(mediaPhReadingId, media.PhProvenance!.ReadingId);

        var prep = await assertDb.SolutionPreparations.AsNoTracking().SingleAsync(p => p.Id == prepId);
        Assert.Equal(6.95m, prep.MeasuredPh);
        Assert.Equal(solPhReadingId, prep.MeasuredPhProvenance!.ReadingId);

        var uses = await assertDb.InstrumentReadingUses.AsNoTracking()
            .Where(u => u.ReadingId == weightReadingId || u.ReadingId == mediaPhReadingId || u.ReadingId == solPhReadingId)
            .ToListAsync();
        Assert.Equal(3, uses.Count);
        Assert.Contains(uses, u => u.ReadingId == weightReadingId && u.TargetEntity == nameof(Media) && u.TargetId == mediaId);
        Assert.Contains(uses, u => u.ReadingId == mediaPhReadingId && u.TargetEntity == nameof(Media) && u.TargetId == mediaId);
        Assert.Contains(uses, u => u.ReadingId == solPhReadingId && u.TargetEntity == nameof(SolutionPreparation) && u.TargetId == prepId);

        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Domain.ValueObjects.ValueProvenance) && a.EntityId == mediaId.ToString()));
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(Domain.ValueObjects.ValueProvenance) && a.EntityId == prepId.ToString()));
    }

    [PostgresFact]
    public async Task UncheckedBalance_And_NonConnectedLab_BehaviorsHold()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, connectedSectionId, connectedUserId) = await SeedIsolatedLabAndAnalystAsync();
        var checkedMissingBalanceId = await SeedInstrumentAsync(connectedSectionId, EquipmentType.Balance, "mt-sics");

        var (_, plainSectionId, plainUserId) = await SeedIsolatedLabAndAnalystAsync();

        int connectedMaterialId, connectedAutoclaveId, plainMaterialId, plainAutoclaveId, plainPrepId;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            arrangeDb.BalanceCheckConfigs.Add(new BalanceCheckConfig
            {
                EquipmentId = checkedMissingBalanceId,
                DailyCheckEnabled = true,
                UpdatedByUserId = _fixture.SeededUserId,
                UpdatedAtUtc = FixedNow.UtcDateTime
            });

            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            var product = new MediaProduct { Code = "UN-" + tag, Name = "Media " + tag };
            arrangeDb.MediaProducts.Add(product);
            var acConn = new Equipment { Name = "AC1 " + tag, Code = "AC1-" + tag, Type = EquipmentType.Autoclave, SectionId = connectedSectionId };
            var acPlain = new Equipment { Name = "AC2 " + tag, Code = "AC2-" + tag, Type = EquipmentType.Autoclave, SectionId = plainSectionId };
            arrangeDb.Equipment.AddRange(acConn, acPlain);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.MediaConfigurations.Add(new MediaConfiguration
            {
                MediaProductId = product.Id,
                Name = product.Name,
                EvaluationType = EvaluationType.GrowthPromotion,
                IncubationCondition = MediaProductTestData.Condition(product)
            });
            var matConn = new Material
            {
                SectionId = connectedSectionId, MaterialType = MaterialType.DehydratedMedia, MediaProductId = product.Id,
                MaterialName = product.Name, ManufacturerName = "Oxoid", BatchNumber = "MC-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5), ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf", QuantityReceived = 500m, QuantityRemaining = 500m, Unit = MaterialUnit.Gram,
                CreatedByUserId = connectedUserId, LastModifiedByUserId = connectedUserId
            };
            var matPlain = new Material
            {
                SectionId = plainSectionId, MaterialType = MaterialType.DehydratedMedia, MediaProductId = product.Id,
                MaterialName = product.Name, ManufacturerName = "Oxoid", BatchNumber = "MP-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5), ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf", QuantityReceived = 500m, QuantityRemaining = 500m, Unit = MaterialUnit.Gram,
                CreatedByUserId = plainUserId, LastModifiedByUserId = plainUserId
            };
            var solMaster = new SolutionMaster
            {
                SectionId = plainSectionId, Name = "Plain Buffer " + tag, Type = SolutionType.Reagent,
                ShelfLifeValue = 7, ShelfLifeUnit = ShelfLifeUnit.Days, IsActive = true,
                CreatedByUserId = plainUserId, CreatedAt = FixedNow.UtcDateTime,
                LastModifiedByUserId = plainUserId, LastModifiedAt = FixedNow.UtcDateTime
            };
            arrangeDb.Materials.AddRange(matConn, matPlain);
            arrangeDb.SolutionMasters.Add(solMaster);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.MaterialDocuments.AddRange(
                new MaterialDocument
                {
                    MaterialId = matConn.Id, DocumentType = MaterialDocumentType.COA, OriginalFileName = "COA.pdf",
                    StorageKey = $"material-documents/{matConn.Id}/coa.pdf", FileExtension = ".pdf", ContentType = "application/pdf",
                    FileSizeBytes = 1024, ContentSha256 = "AABBCC", UploadedByUserId = connectedUserId, UploadedAt = FixedNow.UtcDateTime,
                    Status = MaterialDocumentStatus.Current
                },
                new MaterialDocument
                {
                    MaterialId = matPlain.Id, DocumentType = MaterialDocumentType.COA, OriginalFileName = "COA.pdf",
                    StorageKey = $"material-documents/{matPlain.Id}/coa.pdf", FileExtension = ".pdf", ContentType = "application/pdf",
                    FileSizeBytes = 1024, ContentSha256 = "AABBCC", UploadedByUserId = plainUserId, UploadedAt = FixedNow.UtcDateTime,
                    Status = MaterialDocumentStatus.Current
                });
            await arrangeDb.SaveChangesAsync();

            var prep = await NewSolutionService(arrangeDb, clock).StartAsync(new StartPreparationRequest(solMaster.Id, null), plainUserId);
            connectedMaterialId = matConn.Id;
            connectedAutoclaveId = acConn.Id;
            plainMaterialId = matPlain.Id;
            plainAutoclaveId = acPlain.Id;
            plainPrepId = prep.Id;
        }

        // Typed weight on unchecked balance refused
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => NewMediaService(actDb, clock).PrepareAsync(new PrepareMediaRequest(
                connectedMaterialId, 0m, "1000 ml", connectedAutoclaveId, "Liquid", "1000 ml", 121m, 15, 1, 7.0m,
                FixedNow.UtcDateTime.AddDays(30), connectedUserId,
                TotalWeightCapture: new CapturedValueInput(25m, "g", null, checkedMissingBalanceId, "Typed weight on unchecked balance."))));
            Assert.Equal(MessageCodes.InstrumentBalanceNotCheckedToday, ex.Code);
        }

        // Non-connected lab accepts bare values unchanged without reason or equipment
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var mediaResp = await NewMediaService(actDb, clock).PrepareAsync(new PrepareMediaRequest(
                plainMaterialId, 25m, "1000 ml", plainAutoclaveId, "Liquid", "1000 ml", 121m, 15, 1, 7.2m,
                FixedNow.UtcDateTime.AddDays(30), plainUserId));
            Assert.Equal(25m, mediaResp.TotalWeight);
            Assert.Equal(ValueSource.Manual, mediaResp.TotalWeightProvenance!.Source);
            Assert.Null(mediaResp.TotalWeightProvenance.ManualReason);
            Assert.Equal(ValueSource.Manual, mediaResp.PhProvenance!.Source);

            var solResp = await NewSolutionService(actDb, clock).SaveAsync(
                plainPrepId,
                new SavePreparationRequest([], 100m, 6.8m),
                plainUserId);
            Assert.Equal(6.8m, solResp.MeasuredPh);
            Assert.Equal(ValueSource.Manual, solResp.MeasuredPhProvenance!.Source);
            Assert.Null(solResp.MeasuredPhProvenance.ManualReason);
        }
    }
}
