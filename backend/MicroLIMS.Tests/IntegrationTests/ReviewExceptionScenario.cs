using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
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

    // The service with every source, the incubation source included.
    public static ReviewExceptionService CreateFullService(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db),
            new IReviewExceptionSource[] { new ValuesSource(db), new IncubationSource(db), new ResultsHistorySource(db) });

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
        int orderId, ResultStatus status, string display = "2.5", bool analysisActive = true, bool parameterActive = true, string parameterName = "Assay")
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
            TestOrderId = orderId, AnalysisType = WorkflowType.Titration, AnalysedAt = Now.AddHours(-2), IsActive = analysisActive,
            EnteredByUserId = AnalystId, EnteredAt = Now.AddHours(-2), SignatureId = signature.Id
        };
        db.TestAnalyses.Add(analysis);
        await db.SaveChangesAsync();
        var parameter = new ParameterResult
        {
            TestAnalysisId = analysis.Id, TestOrderId = orderId, ParameterName = parameterName, ReportedValue = 2.5m, ReportedDisplay = display,
            Unit = "%", SpecLimit = "98-102", ComparisonStatus = status, IsActive = parameterActive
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
        (int Min, int Max)? stage2 = null, bool withMedium = true)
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
            ExpiryDate = Now.AddDays(30), PreparedByUserId = AnalystId
        };
        db.Media.Add(lot);
        await db.SaveChangesAsync();
        return lot.Id;
    }

    // A completed incubation row. startUtc is IncubationStartUtc; completedAt is the read time.
    public async Task<int> AddIncubationAsync(
        int orderId, DateTime startUtc, DateTime? completedAt, string stepName = "Count", int stageNumber = 1, int? mediaId = null,
        bool overridden = false)
    {
        await using var db = _fixture.CreateDbContext();
        var incubation = new Incubation
        {
            TestOrderId = orderId, StepNumber = 1, StepName = stepName, StageNumber = stageNumber, MediaId = mediaId,
            StartedAt = startUtc, IncubationStartUtc = startUtc, CompletedAt = completedAt, StartedByUserId = AnalystId,
            MinimumDurationOverriddenByUserId = overridden ? ReviewerId : null,
            MinimumDurationOverriddenAt = overridden ? startUtc.AddHours(1) : null
        };
        db.Incubations.Add(incubation);
        await db.SaveChangesAsync();
        return incubation.Id;
    }
}
