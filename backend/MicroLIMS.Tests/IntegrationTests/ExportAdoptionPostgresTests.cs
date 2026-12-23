using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.InstrumentImport;
using MicroLIMS.Application.Services.Instruments;
using MicroLIMS.Application.Services.Instruments.ExportParsers;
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
public class ExportAdoptionPostgresTests
{
    private const string Password = "ValidPassword123!";
    private static readonly byte[] PdfBytes = [0x25, 0x50, 0x44, 0x46, 0x2D];
    private static readonly DateTimeOffset FixedNow = new(2026, 11, 28, 12, 0, 0, TimeSpan.Zero);

    private readonly PostgresTestFixture _fixture;

    public ExportAdoptionPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed class FakeOcrReportReader(params string[] lines) : IReportTextReader
    {
        public Task<ReportText> ReadAsync(byte[] content, string fileName, CancellationToken ct = default) =>
            Task.FromResult(new ReportText(
                ReportTextSource.Ocr,
                lines.Select(l => new ReportLine(l, 91f)).ToList(),
                []));
    }

    private static LabClock CreateClock(TimeProvider clock) =>
        new(clock, LabClock.Default.LabTimeZone);

    private static IExportFileParserRegistry CreateExportRegistry() =>
        new ExportFileParserRegistry(new IExportFileParser[]
        {
            new CsvMappedExportParser(),
            new XmlMappedExportParser()
        });

    private static InstrumentIngestService NewIngestService(MicroLimsDbContext db, TimeProvider clock, InMemoryFileStorageService? storage = null) =>
        new(db,
            storage ?? new InMemoryFileStorageService(),
            new AuditEventService(db, new DatabaseSequenceHelper(db), clock),
            CreateClock(clock),
            CreateExportRegistry());

    private static HplcRunService NewHplcRunService(MicroLimsDbContext db, TimeProvider clock, InMemoryFileStorageService? storage = null) =>
        new(db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, clock),
            storage ?? new InMemoryFileStorageService(),
            CreateClock(clock));

    private static IcpRunService NewIcpRunService(
        MicroLimsDbContext db,
        TimeProvider clock,
        IReportTextReader? reader = null,
        InMemoryFileStorageService? storage = null) =>
        new(db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, clock),
            storage ?? new InMemoryFileStorageService(),
            CreateClock(clock),
            reader);

    private static PendingInstrumentDataService NewPendingService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new UserSectionScopeService(db),
            new ElectronicSignatureService(db, clock),
            new AuditEventService(db, new DatabaseSequenceHelper(db), clock),
            CreateClock(clock),
            NewHplcRunService(db, clock),
            NewIcpRunService(db, clock));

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
            timeProvider: clock);
    }

    private static SampleSummaryService NewSampleSummaryService(MicroLimsDbContext db, TimeProvider clock) =>
        new(db,
            new PdfGenerator(),
            new WordGenerator(),
            new ReviewGateService(db, new ElectronicSignatureService(db, clock)),
            new OosGate(db, new OosOpeningRule(db)),
            clock,
            CreateClock(clock));

    private static async Task<int> EnsureCauseAsync(MicroLimsDbContext db)
    {
        var cause = await db.CausesOfTesting.FirstOrDefaultAsync();
        if (cause is not null) return cause.Id;
        cause = new CauseOfTesting { Name = "Routine", IsActive = true };
        db.CausesOfTesting.Add(cause);
        await db.SaveChangesAsync();
        return cause.Id;
    }

    private async Task<(int DeptId, int SectionId, int UserId)> SeedIsolatedLabAndAnalystAsync()
    {
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        await using var arrangeDb = _fixture.CreateDbContext();

        var dept = new DocumentDepartment { Name = $"EA Dept {uid}", Code = $"EAD-{uid}", IsActive = true };
        arrangeDb.DocumentDepartments.Add(dept);
        await arrangeDb.SaveChangesAsync();

        var section = new DocumentSection { Name = $"EA Lab {uid}", Code = $"EAL-{uid}", DepartmentId = dept.Id, IsActive = true };
        arrangeDb.DocumentSections.Add(section);
        await arrangeDb.SaveChangesAsync();

        var roleId = await arrangeDb.Roles.AsNoTracking()
            .Where(r => r.Type == RoleType.Analyst)
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            FullName = $"EA Analyst {uid}",
            Username = $"ea_{uid}".ToLowerInvariant(),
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

    private static IngestRequest BuildIngestRequest(byte[] bytes, string fileName, string sequence)
    {
        var sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant();
        var manifest = $"[{{\"path\":\"{fileName}\",\"sha256\":\"{sha}\",\"bytes\":{bytes.Length}}}]";
        return new IngestRequest(
            sequence,
            1,
            FixedNow.UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss"),
            sha,
            fileName,
            bytes,
            manifest,
            FixedNow.UtcDateTime,
            "Analyst");
    }

    private sealed record HplcAdoption(FixedTimeProvider Clock, int SectionId, int UserId, int EquipmentId, int FormatId, int RunId, int ClosedRunId, int OtherRunId,
        int Order1Id, int Order2Id, int Order3Id, int Sample1Id, int RunSample1Id, int RunSample2Id, int RunSample3Id, IngestReceipt Receipt, string ReportSha);

    // Arrange and the ingest of the export file, shared by the adoption tests.
    private async Task<HplcAdoption> SeedHplcAdoptionAsync()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();

        int equipmentId, otherEquipmentId, formatId, runId, closedRunId;
        int order1Id, order2Id, order3Id, sample1Id, runSample1Id, runSample2Id, runSample3Id, analyteId;
        InstrumentAgentContext agentCtx;

        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;

            var format = new InstrumentFormat
            {
                Name = "Empower CSV " + tag,
                Kind = InstrumentFormatKind.ExportCsv,
                IsActive = true,
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            format.Versions.Add(new InstrumentFormatVersion
            {
                VersionNo = 1,
                ParserKey = "csv-map",
                ConfigJson = """
                             {
                               "delimiter": ",",
                               "headerRow": 1,
                               "columns": {
                                 "sampleName": "SampleName",
                                 "batch": "Batch",
                                 "testOrder": "TestOrder",
                                 "analyte": "Analyte",
                                 "result": "Area"
                               }
                             }
                             """,
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            });
            arrangeDb.InstrumentFormats.Add(format);
            await arrangeDb.SaveChangesAsync();
            formatId = format.Id;

            var equip = new Equipment
            {
                Name = "HPLC-" + tag,
                Code = "EQH-" + tag,
                Type = EquipmentType.Hplc,
                SectionId = sectionId,
                InstrumentFormatId = formatId,
                CalibrationDueDate = new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
            };
            var otherEquip = new Equipment
            {
                Name = "HPLC-OTHER-" + tag,
                Code = "EQO-" + tag,
                Type = EquipmentType.Hplc,
                SectionId = sectionId,
                CalibrationDueDate = new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
            };
            arrangeDb.Equipment.AddRange(equip, otherEquip);
            await arrangeDb.SaveChangesAsync();
            equipmentId = equip.Id;
            otherEquipmentId = otherEquip.Id;

            var agent = new InstrumentAgent
            {
                Code = "AG-" + tag,
                Name = "HPLC Agent " + tag,
                EquipmentId = equipmentId,
                SectionId = sectionId,
                TimeZoneId = "UTC",
                KeyHash = "hash-" + tag,
                KeyPrefix = tag[..4],
                IsActive = true,
                CreatedAt = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            arrangeDb.InstrumentAgents.Add(agent);
            await arrangeDb.SaveChangesAsync();
            agentCtx = new InstrumentAgentContext(agent.Id, agent.Code, equipmentId, sectionId, "UTC");

            var diluent = await BaseHplc.AddSolutionAsync(arrangeDb, sectionId, "Dil " + tag, SolutionType.Diluent);
            var mp = await BaseHplc.AddSolutionAsync(arrangeDb, sectionId, "MP " + tag, SolutionType.MobilePhase);
            var stdEntry = await BaseHplc.AddEntryAsync(arrangeDb, sectionId, "STD-" + tag);

            var stdLot = new Material
            {
                SectionId = sectionId,
                MaterialType = MaterialType.ReferenceStandard,
                MaterialMasterEntryId = stdEntry.Id,
                MaterialName = stdEntry.Name,
                ManufacturerName = "Acme",
                BatchNumber = "STD-LOT-" + tag,
                ReceivingDate = FixedNow.UtcDateTime.AddDays(-5),
                ExpiryDate = FixedNow.UtcDateTime.AddYears(1),
                Location = "Shelf",
                QuantityReceived = 10m,
                QuantityRemaining = 10m,
                Unit = MaterialUnit.Gram,
                Purity = 99.5m,
                MoisturePercent = 0.5m,
                CreatedByUserId = userId,
                LastModifiedByUserId = userId
            };
            var column = new ChromatographyColumn
            {
                SectionId = sectionId,
                Code = "COL-" + tag,
                Name = "C18 " + tag,
                UspDesignation = "L1",
                IsActive = true,
                CompatibleEquipment = { equip }
            };
            var method = new HplcMethod
            {
                SectionId = sectionId,
                Abbreviation = "MET-" + tag,
                Name = "Assay " + tag,
                DiluentSolutionId = diluent.Id,
                ColumnDesignation = "L1",
                IsActive = true,
                ResultMode = HplcResultMode.Assay,
                Technique = HplcTechnique.Hplc,
                MobilePhases = { new HplcMethodMobilePhase { Channel = "A", SolutionMasterId = mp.Id } },
                Analytes =
                {
                    new HplcMethodAnalyte
                    {
                        Name = "Paracetamol",
                        DisplayOrder = 1,
                        StandardEntryId = stdEntry.Id,
                        TheoreticalWeightStdMg = 25m,
                        TheoreticalWeightTestMg = 50m,
                        StandardInjections = 1,
                        SstMaxRsdPercent = 2m
                    }
                }
            };
            arrangeDb.Materials.Add(stdLot);
            arrangeDb.ChromatographyColumns.Add(column);
            arrangeDb.HplcMethods.Add(method);
            await arrangeDb.SaveChangesAsync();

            analyteId = method.Analytes.Single().Id;
            var solPrep = new SolutionPreparation
            {
                Code = "SP-" + tag,
                SolutionMasterId = mp.Id,
                SectionId = sectionId,
                Type = SolutionType.MobilePhase,
                HplcMethodId = method.Id,
                Status = SolutionPreparationStatus.Prepared,
                StartedByUserId = userId,
                StartedAt = FixedNow.UtcDateTime.AddHours(-2),
                PreparedByUserId = userId,
                PreparedAt = FixedNow.UtcDateTime.AddHours(-1),
                ExpiresAt = FixedNow.UtcDateTime.AddDays(7),
                FinalVolumeMl = 1000m
            };
            var stage = await arrangeDb.ProductionStages.FirstOrDefaultAsync(p => p.Role == ProductionStageRole.Finished);
            if (stage is null)
            {
                stage = new ProductionStage { Name = "FP " + tag, Role = ProductionStageRole.Finished, IsActive = true };
                arrangeDb.ProductionStages.Add(stage);
                await arrangeDb.SaveChangesAsync();
            }
            var def = new TestDefinition
            {
                Code = "HPLCA_" + tag,
                DisplayName = "HPLC Assay " + tag,
                SectionId = sectionId,
                WorkflowType = WorkflowType.HplcMethodAssay,
                EquationType = EquationType.HplcMethodAssay,
                RequiresSystemSuitability = true,
                HplcMethodId = method.Id,
                IsActive = true
            };
            var item = new Item { Code = "ITMH-" + tag, Name = "Product " + tag, Category = SampleCategory.FinishedProduct, IsActive = true };
            arrangeDb.SolutionPreparations.Add(solPrep);
            arrangeDb.TestDefinitions.Add(def);
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();

            arrangeDb.TestDefinitionStageReplicates.Add(new TestDefinitionStageReplicate
            {
                TestDefinitionId = def.Id,
                Role = ProductionStageRole.Finished,
                SampleReplicates = 1
            });
            arrangeDb.Specifications.Add(new Specification
            {
                ItemId = item.Id,
                TestCode = def.Code,
                ParameterName = "Paracetamol",
                HplcMethodAnalyteId = analyteId,
                ResultBasis = ResultBasis.PercentLabelClaim,
                LimitType = LimitType.Range,
                LowerLimit = 95m,
                UpperLimit = 105m,
                Unit = "%",
                DisplayOrder = 1
            });

            var causeId = await EnsureCauseAsync(arrangeDb);
            var s1 = new Sample { ReferenceNumber = "FP-EA1-" + tag, BatchNumber = "B-UNIQ-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ProductionStageId = stage.Id, ProductionStage = stage.Name, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var s2 = new Sample { ReferenceNumber = "FP-EA2-" + tag, BatchNumber = "B-SHARED-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ProductionStageId = stage.Id, ProductionStage = stage.Name, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var s3 = new Sample { ReferenceNumber = "FP-EA3-" + tag, BatchNumber = "B-SHARED-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ProductionStageId = stage.Id, ProductionStage = stage.Name, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            arrangeDb.Samples.AddRange(s1, s2, s3);
            await arrangeDb.SaveChangesAsync();
            sample1Id = s1.Id;

            var o1 = new TestOrder { SampleId = s1.Id, TestCode = def.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o2 = new TestOrder { SampleId = s2.Id, TestCode = def.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o3 = new TestOrder { SampleId = s3.Id, TestCode = def.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            arrangeDb.TestOrders.AddRange(o1, o2, o3);
            await arrangeDb.SaveChangesAsync();
            order1Id = o1.Id;
            order2Id = o2.Id;
            order3Id = o3.Id;

            var hplcSvc = NewHplcRunService(arrangeDb, clock);
            var run = await hplcSvc.StartRunAsync(
                new StartHplcRunRequest(equipmentId, method.Id, column.Id, [new HplcMobilePhaseAssignmentInput("A", solPrep.Id)]),
                userId);
            runId = run.Id;

            await hplcSvc.SaveSstAsync(runId, new SaveSstRequest([
                new SaveSstAnalyteInput(run.Sst!.Analytes[0].Id, stdLot.Id, 25.0m, [1000m], null, null, null, null, null, null, null)
            ]), userId);
            await hplcSvc.UploadEvidenceAsync(runId, null, HplcEvidenceContext.Sst, HplcEvidenceKind.StandardReport, "std.pdf", "application/pdf", PdfBytes, userId);
            await hplcSvc.ConfirmSstAsync(runId, new ConfirmSstRequest(Password, "SST ok"), userId, null);

            var assigned = await hplcSvc.AssignSamplesAsync(runId, [order1Id, order2Id, order3Id], userId);
            runSample1Id = assigned.Samples.Single(s => s.TestOrderId == order1Id).Id;
            runSample2Id = assigned.Samples.Single(s => s.TestOrderId == order2Id).Id;
            runSample3Id = assigned.Samples.Single(s => s.TestOrderId == order3Id).Id;

            // Pre-save weights on sample 1, 2, 3 (e.g. from balance weighing before chromatography export arrives).
            foreach (var rsid in new[] { runSample1Id, runSample2Id, runSample3Id })
            {
                await hplcSvc.SaveReplicatesAsync(rsid, new SaveReplicatesRequest([
                    new HplcReplicateInput(50.0m, [new HplcReplicateResponseInput(analyteId, 1m)])
                ]), userId);
            }

            // Create a closed run on the same equipment and an open run on a different equipment for negative tests.
            var closedRunEntity = new HplcRun
            {
                SectionId = sectionId,
                Code = "HPLC-CLOSED-" + tag,
                EquipmentId = equipmentId,
                ChromatographyColumnId = column.Id,
                HplcMethodId = method.Id,
                MethodSnapshotJson = "{}",
                AnalystUserId = userId,
                StartedAt = FixedNow.UtcDateTime.AddHours(-2),
                Status = HplcRunStatus.Completed,
                ClosedAt = FixedNow.UtcDateTime.AddHours(-1)
            };
            arrangeDb.HplcRuns.Add(closedRunEntity);
            await arrangeDb.SaveChangesAsync();
            closedRunId = closedRunEntity.Id;
        }

        // Seed a second open run on another instrument.
        int otherRunId;
        await using (var arrangeDb2 = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            var otherRun = new HplcRun
            {
                SectionId = sectionId,
                Code = "HPLC-OTHER-" + tag,
                EquipmentId = otherEquipmentId,
                ChromatographyColumnId = await arrangeDb2.ChromatographyColumns.Where(c => c.SectionId == sectionId).Select(c => c.Id).FirstAsync(),
                HplcMethodId = await arrangeDb2.HplcMethods.Where(m => m.SectionId == sectionId).Select(m => m.Id).FirstAsync(),
                MethodSnapshotJson = "{}",
                AnalystUserId = userId,
                StartedAt = FixedNow.UtcDateTime,
                Status = HplcRunStatus.Open
            };
            arrangeDb2.HplcRuns.Add(otherRun);
            await arrangeDb2.SaveChangesAsync();
            otherRunId = otherRun.Id;
        }

        // Act 1: Receive CSV export file via InstrumentIngestService.
        IngestReceipt receipt;
        string reportSha;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var o1Ref = await actDb.TestOrders.AsNoTracking().Where(o => o.Id == order1Id).Select(o => o.Sample!.ReferenceNumber).SingleAsync();
            var sharedBatch = await actDb.TestOrders.AsNoTracking().Where(o => o.Id == order2Id).Select(o => o.Sample!.BatchNumber).SingleAsync();
            var csvText =
                "SampleName,Batch,TestOrder,Analyte,Area\n" +
                $"Inj_{o1Ref}_01,,,Paracetamol,2000.0\n" +
                $"Unlabeled,{sharedBatch},,Paracetamol,1500.0\n" +
                $"Unlabeled,{sharedBatch},{order3Id},Paracetamol,1750.0\n";
            var bytes = Encoding.UTF8.GetBytes(csvText);
            var req = BuildIngestRequest(bytes, "empower-seq.csv", "SEQ-EA-" + o1Ref);
            reportSha = req.ReportSha256;

            receipt = await NewIngestService(actDb, clock).ReceiveAsync(agentCtx, req, default);
            Assert.Equal(InstrumentIngestStatus.PendingReview, receipt.Status);
        }

        return new HplcAdoption(clock, sectionId, userId, equipmentId, formatId, runId, closedRunId, otherRunId, order1Id, order2Id, order3Id, sample1Id, runSample1Id, runSample2Id, runSample3Id, receipt, reportSha);
    }

    private async Task VoidSampleOfAsync(int orderId)
    {
        await using var db = _fixture.CreateDbContext();
        var sampleId = await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.SampleId).SingleAsync();
        await db.Samples.Where(x => x.Id == sampleId).ExecuteUpdateAsync(u => u.SetProperty(x => x.Status, SampleStatus.Voided));
    }

    // G88: adopting export data into a run is a write to the sample of each confirmed test.
    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Hplc_adoption_for_a_voided_sample_is_refused_before_the_password_is_asked_for()
    {
        var a = await SeedHplcAdoptionAsync();
        await VoidSampleOfAsync(a.Order1Id);

        await using (var act = _fixture.CreateDbContext(a.Clock))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => NewPendingService(act, a.Clock)
                .AdoptToHplcRunAsync(a.RunId, a.Receipt.VersionId, new AdoptExportRequest("WrongPassword!", [new(1, a.Order1Id, 1)]), a.UserId, null));
            Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        }

        await using var assertDb = _fixture.CreateDbContext(a.Clock);
        Assert.Equal(InstrumentIngestStatus.PendingReview, await assertDb.InstrumentIngestVersions.AsNoTracking()
            .Where(v => v.Id == a.Receipt.VersionId).Select(v => v.Status).SingleAsync());
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(l => l.EntityName == "ElectronicSignature"
            && l.NewValue!.Contains($"InstrumentIngestVersion #{a.Receipt.VersionId}")));
        Assert.Equal(1m, (await assertDb.HplcSampleReplicates.AsNoTracking().Include(r => r.Responses)
            .SingleAsync(r => r.HplcRunSampleId == a.RunSample1Id && r.ReplicateNo == 1)).Responses.Single().Response);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Hplc_adoption_by_a_user_outside_the_section_gets_the_section_refusal_not_the_voided_one()
    {
        var a = await SeedHplcAdoptionAsync();
        await VoidSampleOfAsync(a.Order1Id);
        var (_, _, outsider) = await SeedIsolatedLabAndAnalystAsync();

        await using var act = _fixture.CreateDbContext(a.Clock);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => NewPendingService(act, a.Clock)
            .AdoptToHplcRunAsync(a.RunId, a.Receipt.VersionId, new AdoptExportRequest(Password, [new(1, a.Order1Id, 1)]), outsider, null));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Hplc_Proposals_Adoption_UnconfirmedIsolation_Provenance_And_Audit()
    {
        var (clock, sectionId, userId, equipmentId, formatId, runId, closedRunId, otherRunId, order1Id, order2Id, order3Id, sample1Id, runSample1Id, runSample2Id, runSample3Id, receipt, reportSha) =
            await SeedHplcAdoptionAsync();

        // Act 2: List pending + propose + negative boundary checks (wrong run equipment, closed run, bad password).
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            var pendingSvc = NewPendingService(actDb2, clock);

            var pending = await pendingSvc.ListPendingAsync(equipmentId, userId);
            var item = Assert.Single(pending, p => p.IngestVersionId == receipt.VersionId);
            Assert.Equal($"format:{formatId}:v1", item.ParserVersion);
            Assert.Equal(3, item.RowCount);

            var proposals = await pendingSvc.ProposeForHplcRunAsync(receipt.VersionId, runId, userId);
            Assert.Equal(3, proposals.Count);
            Assert.Single(proposals[0].Candidates);
            Assert.Equal(order1Id, proposals[0].Candidates[0].TestOrderId);
            // Shared batch -> ambiguous (2 candidates).
            Assert.Equal(2, proposals[1].Candidates.Count);
            // Narrowed by TestOrderNumber -> 1 candidate.
            Assert.Single(proposals[2].Candidates);
            Assert.Equal(order3Id, proposals[2].Candidates[0].TestOrderId);

            // ChemStation rule: run on another equipment refused.
            var mismatchEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                pendingSvc.ProposeForHplcRunAsync(receipt.VersionId, otherRunId, userId));
            Assert.Equal(MessageCodes.InstrumentIngestEquipmentMismatch, mismatchEx.Code);

            // Closed run refused.
            var closedEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                pendingSvc.AdoptToHplcRunAsync(closedRunId, receipt.VersionId, new AdoptExportRequest(Password, [new(1, order1Id, 1)]), userId, null));
            Assert.Equal(MessageCodes.HplcRunClosed, closedEx.Code);

            // Wrong password refused without mutating ingest status.
            await Assert.ThrowsAsync<SignatureVerificationException>(() =>
                pendingSvc.AdoptToHplcRunAsync(runId, receipt.VersionId, new AdoptExportRequest("WrongPassword!", [new(1, order1Id, 1)]), userId, null));
        }

        // Act 3: Confirm ONLY row 1 (leaving rows 2 & 3 unconfirmed) and submit sample 1.
        await using (var actDb3 = _fixture.CreateDbContext(clock))
        {
            var pendingSvc = NewPendingService(actDb3, clock);
            var result = await pendingSvc.AdoptToHplcRunAsync(
                runId,
                receipt.VersionId,
                new AdoptExportRequest(Password, [new AdoptExportRowConfirmation(1, order1Id, 1)]),
                userId,
                "127.0.0.1");

            Assert.Equal(1, result.AdoptedRowCount);
            Assert.Equal(InstrumentIngestStatus.Adopted, result.Status);

            var hplcSvc = NewHplcRunService(actDb3, clock);
            await hplcSvc.UploadEvidenceAsync(runId, runSample1Id, HplcEvidenceContext.Sample, HplcEvidenceKind.SampleReport, "smp.pdf", "application/pdf", PdfBytes, userId);
            await NewWorkflowEngine(actDb3, clock).SubmitHplcMethodAssayAsync(runSample1Id, Password, "submit", userId);
        }

        // Assert (fresh DbContext, AsNoTracking): persisted state, unconfirmed rows untouched, audit logs, and summary provenance.
        await using var assertDb = _fixture.CreateDbContext(clock);

        var rep1 = await assertDb.HplcSampleReplicates.AsNoTracking()
            .Include(r => r.Responses)
            .SingleAsync(r => r.HplcRunSampleId == runSample1Id && r.ReplicateNo == 1);
        Assert.Equal(50.0m, rep1.ActualWeightMg);
        Assert.Equal(2000.0m, Assert.Single(rep1.Responses).Response);

        // Unconfirmed rows 2 & 3 must NEVER be adopted.
        var rep2 = await assertDb.HplcSampleReplicates.AsNoTracking()
            .Include(r => r.Responses)
            .SingleAsync(r => r.HplcRunSampleId == runSample2Id && r.ReplicateNo == 1);
        var rep3 = await assertDb.HplcSampleReplicates.AsNoTracking()
            .Include(r => r.Responses)
            .SingleAsync(r => r.HplcRunSampleId == runSample3Id && r.ReplicateNo == 1);
        Assert.Equal(1m, Assert.Single(rep2.Responses).Response);
        Assert.Equal(1m, Assert.Single(rep3.Responses).Response);

        var persistedVersion = await assertDb.InstrumentIngestVersions.AsNoTracking()
            .Include(v => v.Payloads)
            .SingleAsync(v => v.Id == receipt.VersionId);
        Assert.Equal(InstrumentIngestStatus.Adopted, persistedVersion.Status);
        Assert.Equal(userId, persistedVersion.ResolvedByUserId);
        Assert.Equal(FixedNow.UtcDateTime, persistedVersion.ResolvedAt);
        Assert.Equal($"format:{formatId}:v1", persistedVersion.Payloads.Single().ParserVersion);

        var adoptedAudit = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.ActionCode == "INSTRUMENT_DATA_ADOPTED" && a.EntityId == receipt.VersionId.ToString())
            .SingleAsync();
        Assert.Equal(userId, adoptedAudit.UserId);

        var provAudit = await assertDb.AuditLogs.AsNoTracking()
            .Where(a => a.ActionCode == InstrumentResultProvenanceHelper.ActionCode && a.EntityId == runSample1Id.ToString())
            .SingleAsync();
        Assert.Contains(reportSha, provAudit.NewValue);
        Assert.Contains(receipt.VersionId.ToString(), provAudit.NewValue);

        var summary = await NewSampleSummaryService(assertDb, clock).GetSummaryAsync(sample1Id);
        var orderSummary = Assert.Single(summary!.TestOrders);
        Assert.NotNull(orderSummary.ProvenanceSummary);
        Assert.Equal(1, orderSummary.ProvenanceSummary!.InstrumentCount);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task BadExportFile_IsQuarantined_WithRawFileAndPayloadPreserved()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();

        InstrumentAgentContext agentCtx;
        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            var format = new InstrumentFormat
            {
                Name = "Strict CSV " + tag,
                Kind = InstrumentFormatKind.ExportCsv,
                IsActive = true,
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            format.Versions.Add(new InstrumentFormatVersion
            {
                VersionNo = 1,
                ParserKey = "csv-map",
                ConfigJson = "{\"delimiter\":\",\",\"headerRow\":1,\"columns\":{\"sampleName\":\"Sample\",\"analyte\":\"Analyte\",\"result\":\"Area\"}}",
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            });
            arrangeDb.InstrumentFormats.Add(format);
            await arrangeDb.SaveChangesAsync();

            var equip = new Equipment { Name = "HPLC-Q-" + tag, Code = "EHQ-" + tag, Type = EquipmentType.Hplc, SectionId = sectionId, InstrumentFormatId = format.Id };
            arrangeDb.Equipment.Add(equip);
            await arrangeDb.SaveChangesAsync();

            var agent = new InstrumentAgent
            {
                Code = "AGQ-" + tag,
                Name = "Agent Q",
                EquipmentId = equip.Id,
                SectionId = sectionId,
                TimeZoneId = "UTC",
                KeyHash = "qhash-" + tag,
                KeyPrefix = "q" + tag[..3],
                IsActive = true,
                CreatedAt = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            arrangeDb.InstrumentAgents.Add(agent);
            await arrangeDb.SaveChangesAsync();
            agentCtx = new InstrumentAgentContext(agent.Id, agent.Code, equip.Id, sectionId, "UTC");
        }

        IngestReceipt receipt;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            // Comma decimal with decimalComma:false -> parse error -> Quarantined.
            var bytes = Encoding.UTF8.GetBytes("Sample,Analyte,Area\nFP-1,Zn,\"12,34\"\n");
            receipt = await NewIngestService(actDb, clock).ReceiveAsync(agentCtx, BuildIngestRequest(bytes, "bad.csv", "SEQ-Q"), default);
        }

        await using var assertDb = _fixture.CreateDbContext(clock);
        var version = await assertDb.InstrumentIngestVersions.AsNoTracking()
            .Include(v => v.Payloads)
            .SingleAsync(v => v.Id == receipt.VersionId);
        Assert.Equal(InstrumentIngestStatus.Quarantined, version.Status);
        Assert.Contains("export parse failed", version.StatusReason);
        Assert.Single(version.Payloads);
    }

    private sealed record IcpAdoption(FixedTimeProvider Clock, int SectionId, int UserId, int EquipmentId, int RunId, int Order1Id, int Order2Id,
        int Sample1Id, int Sample2Id, int RunSample1Id, int RunSample2Id, int El1Id, InstrumentAgentContext AgentCtx);

    // Arrange of the ICP adoption tests: an open, calibrated run with two samples; the export file is received by the test.
    private async Task<IcpAdoption> SeedIcpAdoptionAsync()
    {
        var clock = new FixedTimeProvider(FixedNow);
        var (_, sectionId, userId) = await SeedIsolatedLabAndAnalystAsync();

        int equipmentId, runId, order1Id, order2Id, sample1Id, sample2Id, runSample1Id, runSample2Id, el1Id;
        InstrumentAgentContext agentCtx;

        await using (var arrangeDb = _fixture.CreateDbContext(clock))
        {
            var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            arrangeDb.CurrentUserId = userId;

            var format = new InstrumentFormat
            {
                Name = "ICP XML " + tag,
                Kind = InstrumentFormatKind.ExportXml,
                IsActive = true,
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            format.Versions.Add(new InstrumentFormatVersion
            {
                VersionNo = 1,
                ParserKey = "xml-map",
                ConfigJson = """
                             {
                               "rowXPath": "//Row",
                               "fields": {
                                 "sampleName": "SampleName",
                                 "analyte": "Element",
                                 "result": "Ppm"
                               }
                             }
                             """,
                CreatedAtUtc = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            });
            arrangeDb.InstrumentFormats.Add(format);
            await arrangeDb.SaveChangesAsync();

            var calEntry = new MaterialMasterEntry
            {
                SectionId = sectionId,
                Code = "ICPC-" + tag,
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
                BatchNumber = "LOT-I-" + tag,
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
                InstrumentFormatId = format.Id,
                CalibrationDueDate = new DateTime(2027, 12, 31, 0, 0, 0, DateTimeKind.Utc)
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
                IcpElements = { new TestDefinitionIcpElement { Symbol = "Zn", DisplayOrder = 1 } }
            };
            var item = new Item { Code = "ITMI-" + tag, Name = "ICP Item " + tag, Category = SampleCategory.FinishedProduct, IsActive = true };
            arrangeDb.Materials.Add(lot);
            arrangeDb.Equipment.Add(icpEquip);
            arrangeDb.TestDefinitions.Add(impDef);
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();

            equipmentId = icpEquip.Id;
            el1Id = impDef.IcpElements.Single().Id;
            arrangeDb.Specifications.Add(new Specification
            {
                ItemId = item.Id,
                TestCode = impDef.Code,
                ParameterName = "Zn",
                IcpTestElementId = el1Id,
                LimitType = LimitType.NotMoreThan,
                UpperLimit = 100m,
                Unit = "ppm",
                DisplayOrder = 1
            });

            var agent = new InstrumentAgent
            {
                Code = "AGI-" + tag,
                Name = "ICP Agent " + tag,
                EquipmentId = equipmentId,
                SectionId = sectionId,
                TimeZoneId = "UTC",
                KeyHash = "ihash-" + tag,
                KeyPrefix = "i" + tag[..3],
                IsActive = true,
                CreatedAt = FixedNow.UtcDateTime,
                CreatedByUserId = userId
            };
            arrangeDb.InstrumentAgents.Add(agent);
            await arrangeDb.SaveChangesAsync();
            agentCtx = new InstrumentAgentContext(agent.Id, agent.Code, equipmentId, sectionId, "UTC");

            var causeId = await EnsureCauseAsync(arrangeDb);
            var s1 = new Sample { ReferenceNumber = "FP-ICP1-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            var s2 = new Sample { ReferenceNumber = "FP-ICP2-" + tag, Category = SampleCategory.FinishedProduct, ItemId = item.Id, ReceivedAt = FixedNow.UtcDateTime, CauseOfTestingId = causeId, ReceivedByUserId = userId, Status = SampleStatus.InTesting };
            arrangeDb.Samples.AddRange(s1, s2);
            await arrangeDb.SaveChangesAsync();
            sample1Id = s1.Id;
            sample2Id = s2.Id;

            var o1 = new TestOrder { SampleId = s1.Id, TestCode = impDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            var o2 = new TestOrder { SampleId = s2.Id, TestCode = impDef.Code, SectionId = sectionId, CurrentStep = WorkflowStep.Running, Status = ApprovalStatus.InProgress };
            arrangeDb.TestOrders.AddRange(o1, o2);
            await arrangeDb.SaveChangesAsync();
            order1Id = o1.Id;
            order2Id = o2.Id;

            var icpSvc = NewIcpRunService(arrangeDb, clock);
            var run = await icpSvc.StartRunAsync(new StartIcpRunRequest(equipmentId), userId);
            runId = run.Id;
            await icpSvc.SaveCalibrationAsync(runId, new SaveIcpCalibrationRequest(lot.Id, [new SaveIcpCalibrationElementInput("Zn", 0.9995m)]), userId);
            await icpSvc.UploadEvidenceAsync(runId, null, IcpEvidenceContext.Calibration, IcpEvidenceKind.CalibrationReport, "cal.pdf", "application/pdf", new MemoryStream(PdfBytes), userId);
            await icpSvc.ConfirmCalibrationAsync(runId, new ConfirmIcpCalibrationRequest(Password, null), userId, null);
            var assigned = await icpSvc.AssignSamplesAsync(runId, new AssignIcpSamplesRequest([order1Id, order2Id], Password, null), userId, null);
            runSample1Id = assigned.Samples.Single(s => s.TestOrderId == order1Id).Id;
            runSample2Id = assigned.Samples.Single(s => s.TestOrderId == order2Id).Id;
        }

        return new IcpAdoption(clock, sectionId, userId, equipmentId, runId, order1Id, order2Id, sample1Id, sample2Id, runSample1Id, runSample2Id, el1Id, agentCtx);
    }

    private async Task<IngestReceipt> ReceiveIcpExportAsync(IcpAdoption a)
    {
        await using var db = _fixture.CreateDbContext(a.Clock);
        var s1Ref = await db.Samples.AsNoTracking().Where(s => s.Id == a.Sample1Id).Select(s => s.ReferenceNumber).SingleAsync();
        var xml = $"<Export><Row><SampleName>{s1Ref}</SampleName><Element>Zn</Element><Ppm>12.5</Ppm></Row></Export>";
        return await NewIngestService(db, a.Clock).ReceiveAsync(a.AgentCtx, BuildIngestRequest(Encoding.UTF8.GetBytes(xml), "icp.xml", "ICP-SEQ"), default);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Icp_adoption_for_a_voided_sample_is_refused_before_the_password_is_asked_for()
    {
        var a = await SeedIcpAdoptionAsync();
        var receipt = await ReceiveIcpExportAsync(a);
        await VoidSampleOfAsync(a.Order1Id);

        await using (var act = _fixture.CreateDbContext(a.Clock))
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => NewPendingService(act, a.Clock)
                .AdoptToIcpRunAsync(a.RunId, receipt.VersionId, new AdoptExportRequest("WrongPassword!", [new(1, a.Order1Id, 1)]), a.UserId, null));
            Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        }

        await using var assertDb = _fixture.CreateDbContext(a.Clock);
        Assert.Equal(InstrumentIngestStatus.PendingReview, await assertDb.InstrumentIngestVersions.AsNoTracking()
            .Where(v => v.Id == receipt.VersionId).Select(v => v.Status).SingleAsync());
        Assert.False(await assertDb.AuditLogs.AsNoTracking().AnyAsync(l => l.EntityName == "ElectronicSignature"
            && l.NewValue!.Contains($"InstrumentIngestVersion #{receipt.VersionId}")));
        Assert.False(await assertDb.IcpSampleConcentrations.AsNoTracking().AnyAsync(c => c.IcpRunSampleId == a.RunSample1Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Icp_adoption_by_a_user_outside_the_section_gets_the_section_refusal_not_the_voided_one()
    {
        var a = await SeedIcpAdoptionAsync();
        var receipt = await ReceiveIcpExportAsync(a);
        await VoidSampleOfAsync(a.Order1Id);
        var (_, _, outsider) = await SeedIsolatedLabAndAnalystAsync();

        await using var act = _fixture.CreateDbContext(a.Clock);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => NewPendingService(act, a.Clock)
            .AdoptToIcpRunAsync(a.RunId, receipt.VersionId, new AdoptExportRequest(Password, [new(1, a.Order1Id, 1)]), outsider, null));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INS-020")]
    [Trait("Requirement", "FS-INS-021")]
    public async Task Icp_XmlAdoption_And_OcrReportAutofill_PersistInstrumentAndOcrProvenance()
    {
        var (clock, sectionId, userId, equipmentId, runId, order1Id, order2Id, sample1Id, sample2Id, runSample1Id, runSample2Id, el1Id, agentCtx) =
            await SeedIcpAdoptionAsync();

        // Act 1: Ingest XML export, propose & adopt onto ICP sample 1, then submit sample 1.
        IngestReceipt receipt;
        string s2Ref;
        await using (var actDb = _fixture.CreateDbContext(clock))
        {
            var s1Ref = await actDb.Samples.AsNoTracking().Where(s => s.Id == sample1Id).Select(s => s.ReferenceNumber).SingleAsync();
            s2Ref = await actDb.Samples.AsNoTracking().Where(s => s.Id == sample2Id).Select(s => s.ReferenceNumber).SingleAsync();
            var xml = $"<Export><Row><SampleName>{s1Ref}</SampleName><Element>Zn</Element><Ppm>12.5</Ppm></Row></Export>";
            receipt = await NewIngestService(actDb, clock).ReceiveAsync(agentCtx, BuildIngestRequest(Encoding.UTF8.GetBytes(xml), "icp.xml", "ICP-SEQ"), default);

            var pendingSvc = NewPendingService(actDb, clock);
            var proposals = await pendingSvc.ProposeForIcpRunAsync(receipt.VersionId, runId, userId);
            Assert.Single(proposals);
            Assert.Single(proposals[0].Candidates);
            Assert.Equal(order1Id, proposals[0].Candidates[0].TestOrderId);

            var adoptRes = await pendingSvc.AdoptToIcpRunAsync(
                runId,
                receipt.VersionId,
                new AdoptExportRequest(Password, [new AdoptExportRowConfirmation(1, order1Id, 1)]),
                userId,
                null);
            Assert.Equal(InstrumentIngestStatus.Adopted, adoptRes.Status);

            var icpSvc = NewIcpRunService(actDb, clock);
            await icpSvc.UploadEvidenceAsync(runId, runSample1Id, IcpEvidenceContext.Sample, IcpEvidenceKind.SampleReport, "s1.pdf", "application/pdf", new MemoryStream(PdfBytes), userId);
            await NewWorkflowEngine(actDb, clock).SubmitIcpMethodAssayAsync(runSample1Id, Password, "submit", userId);
        }

        // Act 2: Read OCR report on ICP sample 2, save with FromOcrReport: true, and submit sample 2.
        await using (var actDb2 = _fixture.CreateDbContext(clock))
        {
            var storage = new InMemoryFileStorageService();
            var ocrReader = new FakeOcrReportReader(
                "13/08/2026 10:00:00",
                "MY RUN",
                "SampleID Analyte Mean",
                $"{s2Ref} Top ----------",
                "Zn 213.857 18.4 mg/L");
            var icpSvc = NewIcpRunService(actDb2, clock, ocrReader, storage);
            await icpSvc.UploadEvidenceAsync(runId, runSample2Id, IcpEvidenceContext.Sample, IcpEvidenceKind.SampleReport, "s2-scan.pdf", "application/pdf", new MemoryStream(PdfBytes), userId);

            var proposed = await icpSvc.GetReportValuesAsync(runSample2Id, null, userId);
            Assert.True(proposed.IsOcr);
            Assert.Equal(ValueSource.InstrumentOcr, proposed.ResultSource);

            await icpSvc.SaveEntryAsync(
                runSample2Id,
                new SaveIcpSampleEntryRequest(null, [new IcpConcentrationInput(el1Id, 18.4m)], FromOcrReport: true),
                userId);
            await NewWorkflowEngine(actDb2, clock).SubmitIcpMethodAssayAsync(runSample2Id, Password, "ocr submit", userId);
        }

        // Assert: Sample 1 shows InstrumentCount == 1; Sample 2 shows InstrumentOcrCount == 1.
        await using var assertDb = _fixture.CreateDbContext(clock);

        var conc1 = await assertDb.IcpSampleConcentrations.AsNoTracking().SingleAsync(c => c.IcpRunSampleId == runSample1Id);
        Assert.Equal(12.5m, conc1.ResultPpm);

        var sum1 = await NewSampleSummaryService(assertDb, clock).GetSummaryAsync(sample1Id);
        Assert.Equal(1, Assert.Single(sum1!.TestOrders).ProvenanceSummary!.InstrumentCount);

        var sum2 = await NewSampleSummaryService(assertDb, clock).GetSummaryAsync(sample2Id);
        var o2Summary = Assert.Single(sum2!.TestOrders);
        Assert.NotNull(o2Summary.ProvenanceSummary);
        Assert.Equal(1, o2Summary.ProvenanceSummary!.InstrumentOcrCount);
    }
}
