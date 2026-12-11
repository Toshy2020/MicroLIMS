using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Tests.Fixtures;

namespace MicroLIMS.Tests.IntegrationTests;

// One sample in its own department with two laboratory sections (A under review, B another lab), a
// section A member who may review it, a member of B only, and a user whose role reads every section
// (Sections.ViewAll) but belongs to none. Every row is seeded through its own DbContext.
internal sealed class ReviewExceptionScenario
{
    public static readonly DateTime Now = new(2026, 12, 1, 12, 0, 0, DateTimeKind.Utc);

    private readonly PostgresTestFixture _fixture;
    private readonly string _uid = Guid.NewGuid().ToString("N")[..8];
    private int _orders;

    private ReviewExceptionScenario(PostgresTestFixture fixture) => _fixture = fixture;

    public int SectionId { get; private set; }
    public int OtherSectionId { get; private set; }
    public int SampleId { get; private set; }
    public int AnalystId { get; private set; }
    public string AnalystName { get; private set; } = string.Empty;
    public int ReviewerId { get; private set; }
    public string ReviewerName { get; private set; } = string.Empty;
    public int OtherSectionMemberId { get; private set; }
    public int ViewAllWithoutMembershipId { get; private set; }

    public static async Task<ReviewExceptionScenario> CreateAsync(PostgresTestFixture fixture)
    {
        var scenario = new ReviewExceptionScenario(fixture);
        await scenario.SeedAsync();
        return scenario;
    }

    public static ReviewExceptionService CreateService(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), new IReviewExceptionSource[] { new ValuesSource(db), new ResultsHistorySource(db) });

    // The service with every source. The clock is used only to turn a recorded time of use into the lab date;
    // pass one set far away to prove that no source reads "now".
    public static ReviewExceptionService CreateFullService(MicroLimsDbContext db, ILabClock? clock = null) =>
        new(db, new UserSectionScopeService(db),
            new IReviewExceptionSource[]
            {
                new ValuesSource(db), new IncubationSource(db), new MaterialsEquipmentSource(db, clock ?? LabClockAt(Now)),
                new ResultsHistorySource(db)
            });

    // A lab clock (Africa/Cairo) whose "now" is fixed at the given time.
    public static ILabClock LabClockAt(DateTime utcNow) =>
        new LabClock(new FixedTimeProvider(new DateTimeOffset(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc))), LabClock.ResolveTimeZone("Africa/Cairo"));

    private async Task SeedAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var analystRole = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.Analyst).OrderBy(r => r.Id).FirstAsync();
        var reviewerRole = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.Reviewer).OrderBy(r => r.Id).FirstAsync();
        var adminRole = await db.Roles.AsNoTracking().Where(r => r.Type == RoleType.SystemAdministrator).OrderBy(r => r.Id).FirstAsync();

        var dept = new DocumentDepartment { Name = $"RE Dept {_uid}", Code = $"RED-{_uid}".ToUpperInvariant(), IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();
        var sectionA = new DocumentSection { Name = $"RE Lab A {_uid}", Code = $"REA-{_uid}".ToUpperInvariant(), DepartmentId = dept.Id, IsActive = true };
        var sectionB = new DocumentSection { Name = $"RE Lab B {_uid}", Code = $"REB-{_uid}".ToUpperInvariant(), DepartmentId = dept.Id, IsActive = true };
        db.DocumentSections.AddRange(sectionA, sectionB);
        await db.SaveChangesAsync();

        var analyst = NewUser("analyst", analystRole.Id);
        var reviewer = NewUser("reviewer", reviewerRole.Id);
        var otherMember = NewUser("other", reviewerRole.Id);
        var viewAll = NewUser("viewall", adminRole.Id);
        db.Users.AddRange(analyst, reviewer, otherMember, viewAll);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = analyst.Id, DepartmentId = dept.Id, SectionId = sectionA.Id },
            new UserOrgMembership { UserId = reviewer.Id, DepartmentId = dept.Id, SectionId = sectionA.Id },
            new UserOrgMembership { UserId = otherMember.Id, DepartmentId = dept.Id, SectionId = sectionB.Id });

        var cause = await db.CausesOfTesting.FirstOrDefaultAsync();
        if (cause is null)
        {
            cause = new CauseOfTesting { Name = "Routine Testing", IsActive = true };
            db.CausesOfTesting.Add(cause);
            await db.SaveChangesAsync();
        }

        var sample = new Sample
        {
            ReferenceNumber = $"RE-{_uid}", Category = SampleCategory.FinishedProduct, CauseOfTestingId = cause.Id,
            ReceivedAt = Now.AddHours(-6), ReceivedByUserId = _fixture.SeededUserId, Status = SampleStatus.UnderReview
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();

        SectionId = sectionA.Id;
        OtherSectionId = sectionB.Id;
        SampleId = sample.Id;
        AnalystId = analyst.Id;
        AnalystName = analyst.FullName;
        ReviewerId = reviewer.Id;
        ReviewerName = reviewer.FullName;
        OtherSectionMemberId = otherMember.Id;
        ViewAllWithoutMembershipId = viewAll.Id;
    }

    private User NewUser(string label, int roleId) => new()
    {
        Username = $"re_{label}_{_uid}", FullName = $"RE {label} {_uid}", PasswordHash = "x", RoleId = roleId, IsActive = true
    };

    // A fresh order on the sample (section A unless told otherwise); returns its id.
    public async Task<int> AddOrderAsync(int? sectionId = null, bool superseded = false)
    {
        await using var db = _fixture.CreateDbContext();
        var order = new TestOrder
        {
            SampleId = SampleId, TestCode = $"RE{_uid}{++_orders}", SectionId = sectionId ?? SectionId,
            Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready, AssignedAnalystId = AnalystId,
            IsSuperseded = superseded
        };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();
        return order.Id;
    }

    // An order in a second sample of the same section: the other sample's rows must never show up.
    public async Task<int> AddOrderOnAnotherSampleAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var cause = await db.CausesOfTesting.AsNoTracking().FirstAsync();
        var sample = new Sample
        {
            ReferenceNumber = $"RE2-{_uid}", Category = SampleCategory.FinishedProduct, CauseOfTestingId = cause.Id,
            ReceivedAt = Now.AddHours(-6), ReceivedByUserId = _fixture.SeededUserId, Status = SampleStatus.UnderReview
        };
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        var order = new TestOrder
        {
            SampleId = sample.Id, TestCode = $"RE{_uid}X", SectionId = SectionId, Status = ApprovalStatus.ResultEntered,
            CurrentStep = WorkflowStep.Ready, AssignedAnalystId = AnalystId
        };
        db.TestOrders.Add(order);
        await db.SaveChangesAsync();
        return order.Id;
    }

    // An active count reading with the given status and limits.
    public async Task<int> AddReadingAsync(int orderId, ResultStatus status, bool active = true, string reported = "11",
        string? alert = null, string? action = null, string? spec = null)
    {
        await using var db = _fixture.CreateDbContext();
        var reading = new CountTestReading
        {
            TestOrderId = orderId, StepName = "Count", PlateReadings = "10,12", DilutionFactor = 1m, ReportedResult = reported,
            Status = status, IsActive = active, EnteredByUserId = AnalystId, EnteredAt = Now.AddHours(-2),
            AlertLimit = alert, ActionLimit = action, SpecLimit = spec
        };
        db.CountTestReadings.Add(reading);
        await db.SaveChangesAsync();
        return reading.Id;
    }

    // An analysis entry (signed by the analyst) with one parameter result; returns (analysisId, parameterResultId).
    public async Task<(int AnalysisId, int ParameterResultId)> AddAnalysisAsync(
        int orderId, ResultStatus status, string display = "2.5", bool analysisActive = true, bool parameterActive = true, string parameterName = "Assay",
        int? equipmentId = null, DateTime? analysedAt = null, string? calculationJson = null, string? conditionsJson = null)
    {
        await using var db = _fixture.CreateDbContext();
        var signature = new ElectronicSignature
        {
            UserId = AnalystId, UserFullNameSnapshot = AnalystName, UsernameSnapshot = $"re_analyst_{_uid}", RoleSnapshot = nameof(RoleType.Analyst),
            MeaningOfSignature = SignatureMeaning.Reviewed, EntityType = "TestOrder", EntityId = orderId, SignedAt = Now.AddHours(-2)
        };
        db.ElectronicSignatures.Add(signature);
        await db.SaveChangesAsync();
        var analysis = new TestAnalysis
        {
            TestOrderId = orderId, AnalysisType = WorkflowType.Titration, AnalysedAt = analysedAt ?? Now.AddHours(-2), IsActive = analysisActive, EquipmentId = equipmentId,
            EnteredByUserId = AnalystId, EnteredAt = Now.AddHours(-2), SignatureId = signature.Id, ConditionsJson = conditionsJson
        };
        db.TestAnalyses.Add(analysis);
        await db.SaveChangesAsync();
        var parameter = new ParameterResult
        {
            TestAnalysisId = analysis.Id, TestOrderId = orderId, ParameterName = parameterName, ReportedValue = 2.5m, ReportedDisplay = display,
            Unit = "%", SpecLimit = "98-102", ComparisonStatus = status, IsActive = parameterActive, CalculationJson = calculationJson
        };
        db.ParameterResults.Add(parameter);
        await db.SaveChangesAsync();
        return (analysis.Id, parameter.Id);
    }

    public async Task<int> AddLocationAsync(int orderId, ResultStatus? status, string reported = "5", string? unit = "CFU", string? alert = null, string? action = null)
    {
        await using var db = _fixture.CreateDbContext();
        var cfg = new SampleLocation
        {
            SampleId = await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.SampleId).SingleAsync(),
            TestOrderId = orderId, LocationType = LocationType.Room, DilutionFactor = 1m, ReportedResult = reported, Unit = unit,
            Status = status, AlertLimit = alert, ActionLimit = action
        };
        db.SampleLocations.Add(cfg);
        await db.SaveChangesAsync();
        return cfg.Id;
    }

    public async Task<int> AddResultAsync(int orderId, string raw, string? interpreted = null, DateTime? invalidatedAt = null, string? invalidationReason = null)
    {
        await using var db = _fixture.CreateDbContext();
        var result = new Result
        {
            TestOrderId = orderId, RawValue = raw, InterpretedValue = interpreted, Type = ResultType.Interpretive,
            EnteredByUserId = AnalystId, EnteredAt = Now.AddHours(-3),
            InvalidatedAt = invalidatedAt, InvalidatedByUserId = invalidatedAt is null ? null : ReviewerId, InvalidationReason = invalidationReason
        };
        db.Results.Add(result);
        await db.SaveChangesAsync();
        return result.Id;
    }

    // An audit row written directly (rows the reviewer must see carry a reason).
    public async Task<int> AddAuditAsync(int? orderId, string? reason, string entity = "CountTestReading", string action = "Update", string? actionCode = null)
    {
        await using var db = _fixture.CreateDbContext();
        var log = new AuditLog
        {
            EntityName = entity, EntityId = "1", Action = action, UserId = AnalystId, Timestamp = Now.AddHours(-1),
            TestOrderId = orderId, SampleId = SampleId, Reason = reason, ActionCode = actionCode
        };
        db.AuditLogs.Add(log);
        await db.SaveChangesAsync();
        return log.Id;
    }

    public async Task<int> AddReturnAsync(int orderId, string? reason, DateTime? at = null)
    {
        await using var db = _fixture.CreateDbContext();
        var ev = new TestReturnEvent
        {
            TestOrderId = orderId, ReviewerUserId = ReviewerId, AssignedAnalystId = AnalystId, Reason = reason, ReturnedAt = at ?? Now.AddMinutes(-30)
        };
        db.TestReturnEvents.Add(ev);
        await db.SaveChangesAsync();
        return ev.Id;
    }

    public async Task<int> AddBiochemicalAsync(int orderId, bool organismDetected)
    {
        await using var db = _fixture.CreateDbContext();
        var step = new WorkflowStepResult
        {
            TestOrderId = orderId, StepName = "Biochemical", StepType = StepType.BiochemicalTest,
            BiochemicalResultText = "Gram negative rods", BiochemicalOrganismDetected = organismDetected,
            SubmittedByUserId = AnalystId, SubmittedAtUtc = Now.AddHours(-2),
            Incubation = new Incubation { TestOrderId = orderId, StepName = "Biochemical", StepNumber = 1, StartedAt = Now.AddHours(-30), CompletedAt = Now.AddHours(-2) }
        };
        db.WorkflowStepResults.Add(step);
        await db.SaveChangesAsync();
        return step.Id;
    }

    public async Task<int> AddObservationAsync(int orderId, GrowthObservation observation)
    {
        await using var db = _fixture.CreateDbContext();
        var row = new PathogenObservation
        {
            TestOrderId = orderId, StepName = "Selective plating", StepOrder = 1, Observation = observation,
            ObservedByUserId = AnalystId, ObservedAt = Now.AddHours(-2)
        };
        db.PathogenObservations.Add(row);
        await db.SaveChangesAsync();
        return row.Id;
    }

    // Adds one result link to this sample's OOS investigation, creating the investigation on first use
    // (one Oos-kind investigation per sample and section: IX_OosInvestigations_SampleId_SectionId_Kind).
    // Returns (investigationId, number).
    public async Task<(int Id, string Number)> AddInvestigationLinkAsync(int orderId, int? locationId, bool invalidated = false)
    {
        await using var db = _fixture.CreateDbContext();
        var investigation = await db.OosInvestigations.FirstOrDefaultAsync(i =>
            i.SampleId == SampleId && i.SectionId == SectionId && i.Kind == OosInvestigationKind.Oos);
        if (investigation is null)
        {
            investigation = new OosInvestigation
            {
                Number = $"OOS-{_uid}-{Guid.NewGuid().ToString("N")[..4]}", SampleId = SampleId, SectionId = SectionId,
                Status = OosInvestigationStatus.PhaseOne, Kind = OosInvestigationKind.Oos, OpenedByUserId = ReviewerId,
                OpenedAtUtc = Now.AddMinutes(-20), TemplateSnapshotJson = "{}"
            };
            db.OosInvestigations.Add(investigation);
            await db.SaveChangesAsync();
        }
        db.OosInvestigationResults.Add(new OosInvestigationResult
        {
            InvestigationId = investigation.Id, TestOrderId = orderId, SampleLocationId = locationId,
            OutcomeAtOpening = OosOutcomeClass.Fails, ResultSummaryAtOpening = "x", AddedAtUtc = Now.AddMinutes(-20), IsInvalidated = invalidated
        });
        await db.SaveChangesAsync();
        return (investigation.Id, investigation.Number);
    }

    // A workflow definition for the order's test code with one step. The step's medium (product + lot) carries the
    // given window; stage2 adds a TestWorkflowStepIncubationStage with its own window. Returns the lot id.
    public async Task<int> AddIncubationStepAsync(
        int orderId, string stepName = "Count", int? mediumMinHours = 24, int? mediumMaxHours = 72,
        (int Min, int Max)? stage2 = null, bool withMedium = true, DateTime? lotExpiry = null)
    {
        await using var db = _fixture.CreateDbContext();
        var code = await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
        var definition = new TestDefinition { Code = code, DisplayName = code, SectionId = SectionId, WorkflowType = WorkflowType.CountTest };
        db.TestDefinitions.Add(definition);
        await db.SaveChangesAsync();
        var step = new TestWorkflowStep
        {
            TestDefinitionId = definition.Id, StepOrder = 1, StepName = stepName, IsFinalStep = true, RequiresIncubationTransfer = stage2 is not null
        };
        db.TestWorkflowSteps.Add(step);
        await db.SaveChangesAsync();
        if (stage2 is { } s2)
            db.TestWorkflowStepIncubationStages.Add(new TestWorkflowStepIncubationStage
            {
                TestWorkflowStepId = step.Id, StageNumber = 2, TempMin = 30, TempMax = 35, IncubationMinHours = s2.Min, IncubationMaxHours = s2.Max
            });
        // MediaProduct.Code is at most 10 characters.
        var product = new MediaProduct { Name = $"RE medium {code}", Code = ("M" + Guid.NewGuid().ToString("N"))[..10] };
        db.MediaProducts.Add(product);
        await db.SaveChangesAsync();
        if (withMedium)
            db.TestWorkflowStepMedias.Add(new TestWorkflowStepMedia
            {
                TestWorkflowStepId = step.Id, MediaProductId = product.Id, TempMin = 30, TempMax = 35,
                IncubationMinHours = mediumMinHours ?? 0, IncubationMaxHours = mediumMaxHours ?? 0
            });
        var material = new Material
        {
            MaterialName = product.Name, Code = product.Code, MediaProductId = product.Id, MaterialType = MaterialType.DehydratedMedia,
            BatchNumber = code, ReceivingDate = Now.AddDays(-30), Unit = MaterialUnit.Gram, SectionId = SectionId,
            CreatedByUserId = AnalystId, LastModifiedByUserId = AnalystId
        };
        var lot = new Media
        {
            Material = material, LotNumber = $"LOT-{code}", IsReleasedForUse = true, Status = MediaStatus.Active,
            ExpiryDate = lotExpiry ?? Now.AddDays(30), PreparedByUserId = AnalystId
        };
        db.Media.Add(lot);
        await db.SaveChangesAsync();
        return lot.Id;
    }

    // A completed incubation row. startUtc is IncubationStartUtc; completedAt is the read time.
    public async Task<int> AddIncubationAsync(
        int orderId, DateTime startUtc, DateTime? completedAt, string stepName = "Count", int stageNumber = 1, int? mediaId = null,
        bool overridden = false, int? incubatorId = null)
    {
        await using var db = _fixture.CreateDbContext();
        var incubation = new Incubation
        {
            TestOrderId = orderId, StepNumber = 1, StepName = stepName, StageNumber = stageNumber, MediaId = mediaId,
            StartedAt = startUtc, IncubationStartUtc = startUtc, CompletedAt = completedAt, StartedByUserId = AnalystId, IncubatorEquipmentId = incubatorId,
            MinimumDurationOverriddenByUserId = overridden ? ReviewerId : null,
            MinimumDurationOverriddenAt = overridden ? startUtc.AddHours(1) : null
        };
        db.Incubations.Add(incubation);
        await db.SaveChangesAsync();
        return incubation.Id;
    }
    // ---- materials and equipment (slice C) ----

    private int _records;

    private string Tag() => $"{_uid}{++_records}";

    // A piece of equipment of the lab section; dueDate is its calibration due date (null = none recorded).
    public async Task<int> AddEquipmentAsync(DateTime? dueDate, EquipmentType type = EquipmentType.Incubator, string? code = null)
    {
        await using var db = _fixture.CreateDbContext();
        var equipment = new Equipment { Name = $"RE equipment {Tag()}", Code = code ?? $"EQ-{Tag()}", Type = type, SectionId = SectionId, CalibrationDueDate = dueDate };
        db.Equipment.Add(equipment);
        await db.SaveChangesAsync();
        return equipment.Id;
    }

    // A stock lot (a standard); expiry null = the lot has no expiry.
    public async Task<int> AddMaterialLotAsync(DateTime? expiry, MaterialType type = MaterialType.Chemical)
    {
        await using var db = _fixture.CreateDbContext();
        var material = new Material
        {
            MaterialName = $"RE lot {Tag()}", Code = $"MC-{Tag()}", MaterialType = type, BatchNumber = $"BATCH-{Tag()}",
            ReceivingDate = Now.AddDays(-60), ExpiryDate = expiry, Unit = MaterialUnit.Gram, SectionId = SectionId,
            QuantityReceived = 10, QuantityRemaining = 10, CreatedByUserId = AnalystId, LastModifiedByUserId = AnalystId
        };
        db.Materials.Add(material);
        await db.SaveChangesAsync();
        return material.Id;
    }

    // A prepared solution (mobile phase); expiresAt null = not completed.
    public async Task<int> AddPreparationAsync(DateTime? expiresAt)
    {
        await using var db = _fixture.CreateDbContext();
        var master = NewSolutionMaster("RE phase", SolutionType.MobilePhase);
        db.SolutionMasters.Add(master);
        await db.SaveChangesAsync();
        var preparation = new SolutionPreparation
        {
            SectionId = SectionId, Code = $"MP-{Tag()}", SolutionMasterId = master.Id, Type = SolutionType.MobilePhase,
            Status = SolutionPreparationStatus.Prepared, StartedByUserId = AnalystId, StartedAt = Now.AddDays(-10),
            PreparedByUserId = AnalystId, PreparedAt = Now.AddDays(-10), ExpiresAt = expiresAt, FinalVolumeMl = 1000m
        };
        db.SolutionPreparations.Add(preparation);
        await db.SaveChangesAsync();
        return preparation.Id;
    }

    private SolutionMaster NewSolutionMaster(string name, SolutionType type) => new()
    {
        SectionId = SectionId, Name = $"{name} {Tag()}", Type = type, CreatedByUserId = AnalystId, LastModifiedByUserId = AnalystId,
        CreatedAt = Now.AddDays(-30), LastModifiedAt = Now.AddDays(-30)
    };

    // An HPLC run on the instrument, started at startedAt, with the order assigned (removed: assignment withdrawn),
    // one mobile phase per preparation, and a system suitability record whose analytes name the standard lots.
    // sstConfirmedAt null = the record was never confirmed.
    public async Task<int> AddHplcRunAsync(
        int orderId, int equipmentId, DateTime startedAt, IReadOnlyList<int>? mobilePhasePreparationIds = null,
        IReadOnlyList<int>? sstStandardMaterialIds = null, DateTime? sstConfirmedAt = null, bool removed = false,
        ValueProvenance? replicateWeightProvenance = null, ValueProvenance? standardWeightProvenance = null)
    {
        await using var db = _fixture.CreateDbContext();
        var tag = Tag();
        var method = new HplcMethod
        {
            SectionId = SectionId, Abbreviation = $"M{tag}"[..Math.Min(20, tag.Length + 1)], Name = $"RE method {tag}", EffectiveDate = startedAt,
            ColumnDesignation = "L1", DiluentSolution = NewSolutionMaster("RE diluent", SolutionType.Diluent)
        };
        var column = new ChromatographyColumn
        {
            SectionId = SectionId, Code = $"COL-{tag}", Name = $"RE column {tag}", CreatedByUserId = AnalystId, LastModifiedByUserId = AnalystId
        };
        var run = new HplcRun
        {
            Code = $"HR-{tag}", SectionId = SectionId, EquipmentId = equipmentId, HplcMethod = method, ChromatographyColumn = column,
            StartedAt = startedAt, AnalystUserId = AnalystId, MethodSnapshotJson = "{}", Status = HplcRunStatus.Completed
        };
        var channels = new[] { "A", "B", "C", "D" };
        var phases = mobilePhasePreparationIds ?? Array.Empty<int>();
        for (var i = 0; i < phases.Count; i++)
            run.MobilePhases.Add(new HplcRunMobilePhase { Channel = channels[i], SolutionPreparationId = phases[i] });
        if (sstStandardMaterialIds is { Count: > 0 } || sstConfirmedAt is not null || standardWeightProvenance is not null)
        {
            var sst = new HplcSstRecord
            {
                Code = $"SST-{tag}", Status = HplcSstStatus.Passed, ConfirmedAt = sstConfirmedAt,
                ConfirmedByUserId = sstConfirmedAt is null ? null : AnalystId
            };
            foreach (var materialId in sstStandardMaterialIds ?? Array.Empty<int>())
                sst.Analytes.Add(new HplcSstAnalyte { AnalyteName = $"Analyte {materialId}", StandardMaterialId = materialId, HplcMethodAnalyteId = 0, Passed = true });
            if (standardWeightProvenance is not null)
                sst.Analytes.Add(new HplcSstAnalyte
                {
                    AnalyteName = "Caffeine", HplcMethodAnalyteId = 0, Passed = true, StandardWeightMg = 50.25m, StandardWeightProvenance = standardWeightProvenance
                });
            run.Sst = sst;
        }
        var runSample = new HplcRunSample
        {
            TestOrderId = orderId, AssignedAt = startedAt, AssignedByUserId = AnalystId,
            Status = removed ? HplcRunSampleStatus.Removed : HplcRunSampleStatus.Assigned,
            RemovedAt = removed ? startedAt.AddMinutes(5) : null, RemovedByUserId = removed ? AnalystId : null, RemovedReason = removed ? "Assigned in error" : null
        };
        if (replicateWeightProvenance is not null)
            runSample.Replicates.Add(new HplcSampleReplicate { ReplicateNo = 1, ActualWeightMg = 25.5m, WeightProvenance = replicateWeightProvenance });
        run.Samples.Add(runSample);
        db.HplcRuns.Add(run);
        await db.SaveChangesAsync();
        return run.Id;
    }

    // An ICP run on the instrument with the order assigned and a calibration whose standard lot is given
    // (null = no standard recorded); confirmedAt null = the calibration was never confirmed.
    public async Task<int> AddIcpRunAsync(
        int orderId, int equipmentId, DateTime startedAt, int? standardMaterialId = null, DateTime? confirmedAt = null, bool removed = false,
        ValueProvenance? weightProvenance = null)
    {
        await using var db = _fixture.CreateDbContext();
        var tag = Tag();
        var run = new IcpRun
        {
            Code = $"ICP-{tag}", SectionId = SectionId, EquipmentId = equipmentId, StartedAt = startedAt, AnalystUserId = AnalystId,
            Status = IcpRunStatus.Completed,
            Calibration = new IcpCalibration
            {
                Code = $"ICAL-{tag}", Status = confirmedAt is null ? IcpCalibrationStatus.Pending : IcpCalibrationStatus.Confirmed,
                CalibrationStandardMaterialId = standardMaterialId, ConfirmedAt = confirmedAt,
                ConfirmedByUserId = confirmedAt is null ? null : AnalystId
            }
        };
        run.Samples.Add(new IcpRunSample
        {
            TestOrderId = orderId, AssignedAt = startedAt, AssignedByUserId = AnalystId,
            ActualWeightG = weightProvenance is null ? null : 1.2345m, WeightProvenance = weightProvenance,
            Status = removed ? IcpRunSampleStatus.Removed : IcpRunSampleStatus.Assigned,
            RemovedAt = removed ? startedAt.AddMinutes(5) : null, RemovedByUserId = removed ? AnalystId : null, RemovedReason = removed ? "Assigned in error" : null
        });
        db.IcpRuns.Add(run);
        await db.SaveChangesAsync();
        return run.Id;
    }

    // A competency override on the order, granted to the analyst by the reviewer. The append-only trigger wants the
    // signature to name the override's own ID (reserved first, as the grant service does), so the row is inserted
    // un-ended and, when asked, ended in a second save (the one change the trigger allows, once).
    public async Task<int> AddOverrideAsync(int orderId, string reason = "Only qualified analyst on leave", DateTime? endedAtUtc = null,
        CompetencyOverrideEndReason? endReason = null)
    {
        int id;
        await using (var db = _fixture.CreateDbContext())
        {
            id = await new DatabaseSequenceHelper(db).ReserveIdAsync<CompetencyOverride>();
            var signature = new ElectronicSignature
            {
                // Granted by a user other than the reviewer: a reviewer who granted an override cannot review the sample.
                UserId = OtherSectionMemberId, UserFullNameSnapshot = "Override Granter", UsernameSnapshot = $"re_granter_{_uid}", RoleSnapshot = nameof(RoleType.SectionHead),
                MeaningOfSignature = SignatureMeaning.CompetencyOverride, EntityType = nameof(CompetencyOverride), EntityId = id,
                Comment = reason, SignedAt = Now.AddHours(-5)
            };
            db.CompetencyOverrides.Add(new CompetencyOverride
            {
                Id = id, TestOrderId = orderId, SampleId = SampleId, AnalystUserId = AnalystId, Reason = reason, GrantedByUserId = OtherSectionMemberId,
                GrantedAtUtc = signature.SignedAt, Signature = signature
            });
            await db.SaveChangesAsync();
        }
        if (endedAtUtc is not null)
        {
            await using var db = _fixture.CreateDbContext();
            var row = await db.CompetencyOverrides.SingleAsync(o => o.Id == id);
            row.EndedAtUtc = endedAtUtc;
            row.EndReason = endReason ?? CompetencyOverrideEndReason.Reviewed;
            await db.SaveChangesAsync();
        }
        return id;
    }

    // A photo on the order, uploaded by the analyst; addedLater = after its record was locked.
    public async Task<int> AddPhotoAsync(int orderId, bool addedLater, string? reason = null)
    {
        // A photo has exactly one target (check constraint); a location of the order is the simplest.
        var locationId = await AddLocationAsync(orderId, null);
        await using var db = _fixture.CreateDbContext();
        var photo = new EvidencePhoto
        {
            TestOrderId = orderId, SampleLocationId = locationId, OriginalStorageKey = $"o/{Guid.NewGuid():N}", DisplayStorageKey = $"d/{Guid.NewGuid():N}", ThumbStorageKey = $"t/{Guid.NewGuid():N}",
            Sha256 = new string('a', 64), SizeBytes = 10, ContentType = "image/jpeg", UploadedByUserId = AnalystId, UploadedAtUtc = Now.AddHours(-1),
            AddedLater = addedLater, AddedLaterReason = reason
        };
        db.EvidencePhotos.Add(photo);
        await db.SaveChangesAsync();
        return photo.Id;
    }

    // Equipment inserted by raw SQL, so automatic audit capture never sees it: a record never changed through
    // the system, whose current value is the only value there is.
    public async Task<int> AddEquipmentWithoutAuditAsync(DateTime? dueDate)
    {
        await using var db = _fixture.CreateDbContext();
        var code = $"EQN-{Tag()}";
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Equipment\" (\"Name\", \"Code\", \"Type\", \"SectionId\", \"CalibrationDueDate\") VALUES ({0}, {1}, {2}, {3}, {4})",
            $"RE raw {code}", code, (int)EquipmentType.Incubator, SectionId, (object?)dueDate ?? DBNull.Value);
        return await db.Equipment.AsNoTracking().Where(e => e.Code == code).Select(e => e.Id).SingleAsync();
    }

    // The section's near-expiry setting (days); null leaves the warning off.
    public async Task AddSettingAsync(int? nearExpiryDays, int? sectionId = null)
    {
        await using var db = _fixture.CreateDbContext();
        db.ReviewSectionSettings.Add(new ReviewSectionSetting
        {
            SectionId = sectionId ?? SectionId, NearExpiryDays = nearExpiryDays, UpdatedByUserId = ReviewerId, UpdatedAtUtc = Now
        });
        await db.SaveChangesAsync();
    }

    // Changes a date of an existing record through the system, so that automatic audit capture records it.
    public async Task ChangeEquipmentDueDateAsync(int equipmentId, DateTime? dueDate)
    {
        await using var db = _fixture.CreateDbContext();
        var equipment = await db.Equipment.SingleAsync(e => e.Id == equipmentId);
        equipment.CalibrationDueDate = dueDate;
        await db.SaveChangesAsync();
    }

    public async Task ChangeMaterialExpiryAsync(int materialId, DateTime? expiry)
    {
        await using var db = _fixture.CreateDbContext();
        var material = await db.Materials.SingleAsync(m => m.Id == materialId);
        material.ExpiryDate = expiry;
        await db.SaveChangesAsync();
    }

    public async Task ChangeMediaExpiryAsync(int mediaId, DateTime expiry)
    {
        await using var db = _fixture.CreateDbContext();
        var media = await db.Media.SingleAsync(m => m.Id == mediaId);
        media.ExpiryDate = expiry;
        await db.SaveChangesAsync();
    }

    // An audit row written directly with the entity's JSON, to model history the system cannot read or an exact timeline.
    public async Task AddRawAuditAsync(string entityName, int entityId, string? previous, string? now, DateTime at)
    {
        await using var db = _fixture.CreateDbContext();
        db.AuditLogs.Add(new AuditLog
        {
            EntityName = entityName, EntityId = entityId.ToString(System.Globalization.CultureInfo.InvariantCulture), Action = "Update",
            PreviousValue = previous, NewValue = now, UserId = AnalystId, Timestamp = at
        });
        await db.SaveChangesAsync();
    }
}
