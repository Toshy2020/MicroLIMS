using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Slice D step 1: PostgreSQL characterisation tests pinning the CURRENT outputs
// (core values, gaps, series, prior, and record lists) of sample-tat, stage-tat,
// and on-time-all-stages before extracting shared SQL-translatable helpers.
public sealed class KpiTurnaroundCharacterisationPostgresTests
{
    private static readonly DateTime Now = new(2026, 10, 25, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime PeriodFrom = new(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime PeriodTo = new(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime PriorFrom = new(2026, 8, 31, 0, 0, 0, DateTimeKind.Utc);

    private static DateTime Utc(int month, int day, int hour = 0) =>
        new(2026, month, day, hour, 0, 0, DateTimeKind.Utc);

    private static KpiQuery Query(
        IReadOnlyList<int>? sections = null,
        string? category = null,
        string? location = null,
        string? testCode = null,
        int? analystId = null,
        DateTime? from = null,
        DateTime? to = null) =>
        new(from ?? PeriodFrom, to ?? PeriodTo, sections, category, location, testCode, analystId, Now, 1, true);

    private static WorkflowProfileService CreateWorkflowProfileService(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db), new AuditEventService(db, new DatabaseSequenceHelper(db)),
            new FixedTimeProvider(new DateTimeOffset(Now)));

    private sealed record SeededScenario(
        int SectionAId,
        int SectionBId,
        int AnalystAId,
        int AnalystBId,
        int S1Id,
        int S2Id,
        int S3Id,
        int S4Id,
        int S5Id,
        int S6Id,
        int S7RetestId,
        int S8VoidedAfterApprovalId,
        int S9VoidedBeforeApprovalId,
        int S10InProgressMultiSectionId,
        int S11RejectedId,
        int S12ExclusiveEndId,
        int S13PriorPeriodId);

    private static async Task<SeededScenario> SeedRichScenarioAsync(string cs)
    {
        await using var db = ScratchPostgresDatabase.NewContext(cs);
        await db.Database.MigrateAsync();

        var micro = await db.DocumentSections.SingleAsync(s => s.Code == "MICRO");
        var sectionB = new DocumentSection
        {
            DepartmentId = micro.DepartmentId,
            Name = "Chemistry",
            Code = "CHEM",
            IsActive = true
        };
        db.DocumentSections.Add(sectionB);

        var analystRole = new Role { Name = "Char Analyst", Type = RoleType.Analyst, IsActive = true };
        var reviewerRole = new Role { Name = "Char Reviewer", Type = RoleType.Reviewer, IsActive = true };
        var headRole = new Role { Name = "Char Head", Type = RoleType.SectionHead, IsActive = true };
        db.Roles.AddRange(analystRole, reviewerRole, headRole);
        await db.SaveChangesAsync();

        var analystA = new User { FullName = "Analyst A", Username = "char_analyst_a", PasswordHash = "x", RoleId = analystRole.Id, IsActive = true };
        var analystB = new User { FullName = "Analyst B", Username = "char_analyst_b", PasswordHash = "x", RoleId = analystRole.Id, IsActive = true };
        var reviewer = new User { FullName = "Reviewer", Username = "char_reviewer", PasswordHash = "x", RoleId = reviewerRole.Id, IsActive = true };
        var head = new User { FullName = "Section Head", Username = "char_head", PasswordHash = "x", RoleId = headRole.Id, IsActive = true };
        db.Users.AddRange(analystA, analystB, reviewer, head);
        await db.SaveChangesAsync();

        var causeId = await db.CausesOfTesting.OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();

        db.TestDefinitions.AddRange(
            new TestDefinition { Code = "TAMC", DisplayName = "TAMC", SectionId = micro.Id, WorkflowType = WorkflowType.CountTest, IsActive = true },
            new TestDefinition { Code = "TYMC", DisplayName = "TYMC", SectionId = micro.Id, WorkflowType = WorkflowType.CountTest, IsActive = true },
            new TestDefinition { Code = "CHEM1", DisplayName = "CHEM1", SectionId = sectionB.Id, WorkflowType = WorkflowType.Measurement, IsActive = true },
            new TestDefinition { Code = "UNPROF_A", DisplayName = "UNPROF_A", SectionId = micro.Id, WorkflowType = WorkflowType.HplcMethodAssay, IsActive = true },
            new TestDefinition { Code = "UNPROF_B", DisplayName = "UNPROF_B", SectionId = sectionB.Id, WorkflowType = WorkflowType.HplcMethodAssay, IsActive = true });

        db.WorkflowProfileVersions.AddRange(
            new WorkflowProfileVersion
            {
                WorkflowType = WorkflowType.CountTest, TestCode = null, WorkUnits = 2m, TargetAnalystDays = 5m,
                EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                ReasonForChange = "CountTest default", CreatedByUserId = head.Id, CreatedAt = Utc(1, 1)
            },
            new WorkflowProfileVersion
            {
                WorkflowType = WorkflowType.CountTest, TestCode = "TYMC", WorkUnits = 3m, TargetAnalystDays = 10m,
                EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                ReasonForChange = "TYMC override", CreatedByUserId = head.Id, CreatedAt = Utc(1, 1)
            },
            new WorkflowProfileVersion
            {
                WorkflowType = WorkflowType.Measurement, TestCode = null, WorkUnits = 4m, TargetAnalystDays = 4m,
                EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                ReasonForChange = "Measurement default", CreatedByUserId = head.Id, CreatedAt = Utc(1, 1)
            },
            // Future effective version (2026-10-20): applies to S6 (approved 2026-10-21), not to S1..S5, S8.
            new WorkflowProfileVersion
            {
                WorkflowType = WorkflowType.CountTest, TestCode = null, WorkUnits = 2m, TargetAnalystDays = 1m,
                EffectiveFrom = new DateOnly(2026, 10, 20), Status = WorkflowProfileStatus.Effective,
                ReasonForChange = "Tightened CountTest target", CreatedByUserId = head.Id, CreatedAt = Utc(10, 19)
            });

        Sample NewSample(string control, SampleCategory category, DateTime received, SampleStatus status,
            ApprovalDecision? decision, DateTime? approvedAt, int? originId = null) => new()
            {
                ReferenceNumber = $"R-{control}",
                ControlNumber = control,
                Category = category,
                CauseOfTestingId = causeId,
                SampledBy = "Sampler",
                ReceivedByUserId = head.Id,
                ReceivedAt = received,
                Status = status,
                ApprovalDecision = decision,
                ApprovedAt = approvedAt,
                ApprovedByUserId = approvedAt.HasValue ? head.Id : null,
                OriginSampleId = originId
            };

        // S1: single-section, approved at exact PeriodFrom (2026-10-01 00:00Z).
        // 3 hours from receipt -> 0.125d -> KpiScope.Days banker's rounding (ToEven) => 0.12m.
        // Has 1 completed incubation (3h -> 0.12m), 1 incomplete incubation (ignored), 1 media-challenge incubation (TestOrderId=null, ignored).
        var s1 = NewSample("CN-S1", SampleCategory.FinishedProduct, Utc(9, 30, 21), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 1, 0));
        // S2: multi-section (A + B), A approved 10-05 00:00, B approved 10-10 01:00 (25h review -> late).
        // Sample.ApprovedAt is 10-10 01:00 (9d 1h = 9.041666...d -> 9.04m). Two completed incubations (1d, 15h = 0.625d -> 0.62m).
        var s2 = NewSample("CN-S2", SampleCategory.FinishedProduct, Utc(10, 1, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 10, 1));
        // S3: missing SamplePreparation (NO_ASSIGNMENT_TIME in OnTime; Testing omitted in StageTat; still counted in SampleTat and Review/Approval).
        var s3 = NewSample("CN-S3", SampleCategory.Water, Utc(10, 2, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 5, 0));
        // S4: SamplePreparation present, signoff has SubmittedForReviewAt = null (INCOMPLETE_TIMELINE in OnTime; Testing/Review/Approval omitted in StageTat).
        var s4 = NewSample("CN-S4", SampleCategory.FinishedProduct, Utc(10, 3, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 4, 0));
        // S5: partial signoff (SubmittedForReviewAt set, ReviewedAt = null, ApprovedAt = null) + unprofiled test UNPROF_A (DEFAULT_TARGET gap).
        var s5 = NewSample("CN-S5", SampleCategory.FinishedProduct, Utc(10, 6, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 8, 12));
        // S6: origin sample with superseded TYMC order (and incubation on superseded order) + active TAMC order, approved 10-21 (picks up 1d target from 10-20).
        var s6 = NewSample("CN-S6", SampleCategory.FinishedProduct, Utc(10, 18, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 21, 0));
        // S8: voided AFTER approval (Status=Voided, ApprovalDecision=Approve, ApprovedAt=10-12 00:00 kept by SampleCorrectionService.VoidAsync).
        var s8 = NewSample("CN-S8", SampleCategory.FinishedProduct, Utc(10, 10, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 12, 0));  // set to Voided last: a voided sample is read only (G88)
        // S9: voided BEFORE approval (ApprovedAt=null, ApprovalDecision=null) -> excluded.
        var s9 = NewSample("CN-S9", SampleCategory.FinishedProduct, Utc(10, 10, 0), SampleStatus.InTesting, null, null);  // set to Voided last (G88)
        // S10: multi-section still in progress (Section A signoff Approved, Section B InTesting, Sample.ApprovedAt=null) -> excluded.
        var s10 = NewSample("CN-S10", SampleCategory.FinishedProduct, Utc(10, 11, 0), SampleStatus.InTesting, null, null);
        // S11: rejected (ApprovalDecision=Reject, ApprovedAt set) -> excluded.
        var s11 = NewSample("CN-S11", SampleCategory.FinishedProduct, Utc(10, 12, 0), SampleStatus.Rejected, ApprovalDecision.Reject, Utc(10, 15, 0));
        // S12: approved at exact exclusive PeriodTo (2026-11-01 00:00Z) -> excluded.
        var s12 = NewSample("CN-S12", SampleCategory.FinishedProduct, Utc(10, 25, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(11, 1, 0));
        // S13: prior period sample (approved 2026-09-13 00:00Z, 3 days).
        var s13 = NewSample("CN-S13", SampleCategory.FinishedProduct, Utc(9, 10, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(9, 13, 0));

        db.Samples.AddRange(s1, s2, s3, s4, s5, s6, s8, s9, s10, s11, s12, s13);
        await db.SaveChangesAsync();

        // S7: retest clone pointing to S6 -> excluded by OriginSampleId != null.
        var s7 = NewSample("CN-S7", SampleCategory.FinishedProduct, Utc(10, 19, 0), SampleStatus.Approved, ApprovalDecision.Approve, Utc(10, 20, 12), originId: s6.Id);
        db.Samples.Add(s7);
        await db.SaveChangesAsync();

        static SamplePreparation Prep(int sampleId, int userId, DateTime at) => new()
        {
            SampleId = sampleId,
            Amount = 10m,
            Technique = "PourPlate",
            Diluent = "Peptone",
            Neutralizer = "None",
            PreparedByUserId = userId,
            PreparedAt = at
        };

        db.SamplePreparations.AddRange(
            Prep(s1.Id, analystA.Id, Utc(9, 30, 21)),
            Prep(s2.Id, analystA.Id, Utc(10, 1, 0)),
            // s3 intentionally has NO SamplePreparation
            Prep(s4.Id, analystA.Id, Utc(10, 3, 0)),
            Prep(s5.Id, analystA.Id, Utc(10, 6, 0)),
            Prep(s6.Id, analystA.Id, Utc(10, 18, 0)),
            Prep(s7.Id, analystA.Id, Utc(10, 19, 0)),
            Prep(s8.Id, analystA.Id, Utc(10, 10, 0)),
            Prep(s10.Id, analystA.Id, Utc(10, 11, 0)),
            Prep(s11.Id, analystA.Id, Utc(10, 12, 0)),
            Prep(s12.Id, analystA.Id, Utc(10, 25, 0)),
            Prep(s13.Id, analystA.Id, Utc(9, 10, 0)));

        var oS1 = new TestOrder { SampleId = s1.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS2A = new TestOrder { SampleId = s2.Id, TestCode = "TYMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS2B = new TestOrder { SampleId = s2.Id, TestCode = "CHEM1", SectionId = sectionB.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystB.Id };
        var oS3 = new TestOrder { SampleId = s3.Id, TestCode = "UNPROF_B", SectionId = sectionB.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystB.Id };
        var oS4 = new TestOrder { SampleId = s4.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS5 = new TestOrder { SampleId = s5.Id, TestCode = "UNPROF_A", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS6Sup = new TestOrder { SampleId = s6.Id, TestCode = "TYMC", SectionId = micro.Id, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id, IsSuperseded = true };
        var oS6Act = new TestOrder { SampleId = s6.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id, IsSuperseded = false };
        var oS7 = new TestOrder { SampleId = s7.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS8 = new TestOrder { SampleId = s8.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Voided, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS9 = new TestOrder { SampleId = s9.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Voided, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = analystA.Id };
        var oS10A = new TestOrder { SampleId = s10.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS10B = new TestOrder { SampleId = s10.Id, TestCode = "CHEM1", SectionId = sectionB.Id, Status = ApprovalStatus.InProgress, CurrentStep = WorkflowStep.Waiting, AssignedAnalystId = analystB.Id };
        var oS11 = new TestOrder { SampleId = s11.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS12 = new TestOrder { SampleId = s12.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };
        var oS13 = new TestOrder { SampleId = s13.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id };

        db.TestOrders.AddRange(oS1, oS2A, oS2B, oS3, oS4, oS5, oS6Sup, oS6Act, oS7, oS8, oS9, oS10A, oS10B, oS11, oS12, oS13);
        await db.SaveChangesAsync();

        SampleSectionSignoff Signoff(int sampleId, int sectionId, DateTime? sub, DateTime? rev, DateTime? app,
            SectionSignoffStatus status = SectionSignoffStatus.Approved, ApprovalDecision? decision = ApprovalDecision.Approve) => new()
            {
                SampleId = sampleId,
                SectionId = sectionId,
                Status = status,
                SubmittedForReviewAt = sub,
                ReviewedAt = rev,
                ReviewedByUserId = rev.HasValue ? reviewer.Id : null,
                ApprovedAt = app,
                ApprovedByUserId = app.HasValue ? head.Id : null,
                ApprovalDecision = decision
            };

        db.SampleSectionSignoffs.AddRange(
            Signoff(s1.Id, micro.Id, Utc(9, 30, 22), Utc(9, 30, 23), Utc(10, 1, 0)),
            Signoff(s2.Id, micro.Id, Utc(10, 3, 0), Utc(10, 4, 0), Utc(10, 5, 0)),
            Signoff(s2.Id, sectionB.Id, Utc(10, 8, 0), Utc(10, 9, 1), Utc(10, 10, 1)),
            Signoff(s3.Id, sectionB.Id, Utc(10, 4, 0), Utc(10, 4, 12), Utc(10, 5, 0)),
            Signoff(s4.Id, micro.Id, null, null, Utc(10, 4, 0)),
            Signoff(s5.Id, micro.Id, Utc(10, 8, 0), null, null),
            Signoff(s6.Id, micro.Id, Utc(10, 19, 12), Utc(10, 20, 0), Utc(10, 21, 0)),
            Signoff(s7.Id, micro.Id, Utc(10, 19, 12), Utc(10, 20, 0), Utc(10, 20, 12)),
            Signoff(s8.Id, micro.Id, Utc(10, 11, 0), Utc(10, 11, 12), Utc(10, 12, 0), SectionSignoffStatus.Voided, ApprovalDecision.Approve),
            Signoff(s10.Id, micro.Id, Utc(10, 12, 0), Utc(10, 13, 0), Utc(10, 14, 0)),
            Signoff(s11.Id, micro.Id, Utc(10, 13, 0), Utc(10, 14, 0), Utc(10, 15, 0), SectionSignoffStatus.Rejected, ApprovalDecision.Reject),
            Signoff(s12.Id, micro.Id, Utc(10, 26, 0), Utc(10, 27, 0), Utc(11, 1, 0)),
            Signoff(s13.Id, micro.Id, Utc(9, 12, 0), Utc(9, 12, 12), Utc(9, 13, 0)));

        db.Incubations.AddRange(
            // S1: 3h = 0.125d -> 0.12m (ToEven), plus uncompleted and media-challenge incubations (both ignored).
            new Incubation { TestOrderId = oS1.Id, StepNumber = 1, StepName = "Inc", StageNumber = 1, StartedAt = Utc(9, 30, 21), CompletedAt = Utc(10, 1, 0) },
            new Incubation { TestOrderId = oS1.Id, StepNumber = 2, StepName = "Inc-Open", StageNumber = 1, StartedAt = Utc(9, 30, 21), CompletedAt = null },
            new Incubation { TestOrderId = null, StepNumber = 1, StepName = "MediaChallenge", StageNumber = 1, StartedAt = Utc(9, 30, 21), CompletedAt = Utc(10, 1, 0) },
            // S2: two completed incubations on oS2A -> 1d (1m) and 15h = 0.625d -> 0.62m (ToEven).
            new Incubation { TestOrderId = oS2A.Id, StepNumber = 1, StepName = "Inc-1", StageNumber = 1, StartedAt = Utc(10, 1, 6), CompletedAt = Utc(10, 2, 6) },
            new Incubation { TestOrderId = oS2A.Id, StepNumber = 1, StepName = "Inc-2", StageNumber = 2, StartedAt = Utc(10, 2, 6), CompletedAt = Utc(10, 2, 21) },
            // S6: completed incubation on superseded order oS6Sup -> 2d (2m).
            new Incubation { TestOrderId = oS6Sup.Id, StepNumber = 1, StepName = "Inc-Sup", StageNumber = 1, StartedAt = Utc(10, 18, 0), CompletedAt = Utc(10, 20, 0) },
            // S7 (retest clone) and S10 (in progress) incubations -> ignored because sample is excluded from ApprovedSamples.
            new Incubation { TestOrderId = oS7.Id, StepNumber = 1, StepName = "Inc-Retest", StageNumber = 1, StartedAt = Utc(10, 19, 0), CompletedAt = Utc(10, 20, 0) },
            new Incubation { TestOrderId = oS10A.Id, StepNumber = 1, StepName = "Inc-InProg", StageNumber = 1, StartedAt = Utc(10, 11, 0), CompletedAt = Utc(10, 12, 0) });

        await db.SaveChangesAsync();

        // A voided sample is read only (G88): the void comes after every row of the sample is written.
        s8.Status = SampleStatus.Voided;
        s9.Status = SampleStatus.Voided;
        await db.SaveChangesAsync();

        return new SeededScenario(
            micro.Id, sectionB.Id, analystA.Id, analystB.Id,
            s1.Id, s2.Id, s3.Id, s4.Id, s5.Id, s6.Id, s7.Id, s8.Id, s9.Id, s10.Id, s11.Id, s12.Id, s13.Id);
    }

    [PostgresFact]
    public async Task SampleTat_Characterisation_AllStagePaths_Scope_And_Records()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            var seed = await SeedRichScenarioAsync(cs);

            // Assert persisted seed state in a separate DbContext with AsNoTracking (Rule 4.1).
            await using (var assertDb = ScratchPostgresDatabase.NewContext(cs))
            {
                Assert.Equal(13, await assertDb.Samples.AsNoTracking().CountAsync());
                Assert.Equal(2, await assertDb.Samples.AsNoTracking().CountAsync(s => s.Status == SampleStatus.Voided));
                Assert.Equal(1, await assertDb.Samples.AsNoTracking().CountAsync(s => s.OriginSampleId != null));
            }

            // Act in its own DbContext.
            await using var actDb = ScratchPostgresDatabase.NewContext(cs);
            var kpi = new SampleTatKpi(actDb);

            // 1. Unrestricted view: counts S1(0.12), S4(1), S3(3), S5(2.5), S2(9.04), S8(2), S6(3).
            // Excludes: S7 (OriginSampleId!=null), S9 (Voided before approval), S10 (multi-section still in progress),
            // S11 (Reject), S12 (at exclusive PeriodTo), S13 (prior period). Includes S8 (Voided after approval).
            var all = await kpi.ComputeAsync(Query(), default);
            Assert.Equal(2.5m, all.Value);          // sorted [0.12, 1, 2, 2.5, 3, 3, 9.04] -> index 3
            Assert.Equal(5.42m, all.Extras["p90"]); // 3 + 0.4 * (9.04 - 3) = 5.416 -> 5.42
            Assert.Null(all.Numerator);
            Assert.Null(all.Denominator);
            Assert.Equal(7, all.N);
            Assert.Equal(KpiStatus.Ok, all.Status);
            Assert.False(all.TooFewRecords);
            Assert.Empty(all.Gaps);
            Assert.NotNull(all.Prior);
            Assert.Equal(3m, all.Prior!.Value);     // S13 in [2026-08-31, 2026-10-01)
            Assert.Equal(1, all.Prior.N);

            var allRecords = await kpi.GetRecordsAsync(Query(), 1, 50, default);
            Assert.Equal("sample-tat", allRecords.Key);
            Assert.Equal(7, allRecords.Total);
            Assert.Equal(
                new[]
                {
                    (seed.S1Id, "CN-S1", "FinishedProduct", Utc(10, 1, 0), 0.12m),
                    (seed.S4Id, "CN-S4", "FinishedProduct", Utc(10, 4, 0), 1m),
                    (seed.S3Id, "CN-S3", "Water", Utc(10, 5, 0), 3m),
                    (seed.S5Id, "CN-S5", "FinishedProduct", Utc(10, 8, 12), 2.5m),
                    (seed.S2Id, "CN-S2", "FinishedProduct", Utc(10, 10, 1), 9.04m),
                    (seed.S8VoidedAfterApprovalId, "CN-S8", "FinishedProduct", Utc(10, 12, 0), 2m),
                    (seed.S6Id, "CN-S6", "FinishedProduct", Utc(10, 21, 0), 3m)
                },
                allRecords.Items.Select(i => (i.SampleId!.Value, i.ControlNumber!, i.Category!, i.EventAt!.Value, i.Value!.Value)));
            Assert.All(allRecords.Items, i =>
            {
                Assert.Null(i.TestOrderId);
                Assert.Null(i.TestCode);
                Assert.Null(i.AnalystName);
                Assert.Equal("days", i.Unit);
                Assert.Equal("Denominator", i.Inclusion);
                Assert.Null(i.Note);
            });

            // 2. Section-A-only view: S3 (Section B only) is excluded; S2 still uses whole-sample Sample.ApprovedAt (9.04m).
            var secA = await kpi.ComputeAsync(Query(sections: [seed.SectionAId]), default);
            Assert.Equal(2.25m, secA.Value);        // sorted [0.12, 1, 2, 2.5, 3, 9.04] -> (2 + 2.5)/2 = 2.25
            Assert.Equal(6.02m, secA.Extras["p90"]); // 3 + 0.5 * (9.04 - 3) = 6.02
            Assert.Equal(6, secA.N);
            Assert.Equal(3m, secA.Prior!.Value);

            var secARecords = await kpi.GetRecordsAsync(Query(sections: [seed.SectionAId]), 1, 50, default);
            Assert.Equal(6, secARecords.Total);
            Assert.Equal(9.04m, secARecords.Items.Single(i => i.SampleId == seed.S2Id).Value);
        });
    }

    [PostgresFact]
    public async Task StageTat_Characterisation_AllStagePaths_Scope_And_Records()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            var seed = await SeedRichScenarioAsync(cs);

            await using (var assertDb = ScratchPostgresDatabase.NewContext(cs))
            {
                Assert.Equal(8, await assertDb.Incubations.AsNoTracking().CountAsync());
                Assert.Equal(11, await assertDb.SamplePreparations.AsNoTracking().CountAsync());
            }

            await using var actDb = ScratchPostgresDatabase.NewContext(cs);
            var kpi = new StageTatKpi(actDb);

            // 1. Unrestricted view:
            // Testing: S1(0.04), S2(7), S5(2), S6(1.5), S8(1). (S3 missing prep; S4 missing SubmittedForReviewAt).
            //   sorted [0.04, 1, 1.5, 2, 7] -> med 1.5, p90 5.
            // Incubation: S1(0.12), S2(1, 0.62), S6(2 on superseded order!). (S1 open + media-challenge ignored).
            //   sorted [0.12, 0.62, 1, 2] -> med 0.81, p90 1.7.
            // Review: S1(0.04), S2(1.04 max of A=1, B=1.04), S3(0.5), S6(0.5), S8(0.5). (S4, S5 ReviewedAt=null).
            //   sorted [0.04, 0.5, 0.5, 0.5, 1.04] -> med 0.5, p90 0.824 -> 0.82.
            // Approval: S1(0.04), S2(1 max of A=1, B=1), S3(0.5), S6(1), S8(0.5). (S4, S5 missing ReviewedAt/ApprovedAt).
            //   sorted [0.04, 0.5, 0.5, 1, 1] -> med 0.5, p90 1.
            var all = await kpi.ComputeAsync(Query(), default);
            Assert.Null(all.Value);
            Assert.Equal(7, all.N);
            Assert.Equal(KpiStatus.Ok, all.Status);
            Assert.Null(all.Prior); // StageTat passes withPrior: false
            Assert.Empty(all.Gaps);
            Assert.Equal(new[] { "Testing", "Incubation", "Review", "Approval" }, all.Series.Select(p => p.Label));
            Assert.Equal(new decimal?[] { 1.5m, 0.81m, 0.5m, 0.5m }, all.Series.Select(p => p.Value));
            Assert.Equal(new decimal?[] { 5m, 1.7m, 0.82m, 1m }, all.Series.Select(p => p.Secondary));
            Assert.Equal(new[] { 5, 4, 5, 5 }, all.Series.Select(p => p.N));

            var allRecords = await kpi.GetRecordsAsync(Query(), 1, 50, default);
            Assert.Equal("stage-tat", allRecords.Key);
            Assert.Equal(19, allRecords.Total);
            Assert.Equal(
                new[]
                {
                    (seed.S1Id, "Testing", 0.04m),
                    (seed.S1Id, "Incubation", 0.12m),
                    (seed.S1Id, "Review", 0.04m),
                    (seed.S1Id, "Approval", 0.04m),
                    (seed.S2Id, "Testing", 7m),
                    (seed.S2Id, "Incubation", 1m),
                    (seed.S2Id, "Incubation", 0.62m),
                    (seed.S2Id, "Review", 1.04m),
                    (seed.S2Id, "Approval", 1m),
                    (seed.S3Id, "Review", 0.5m),
                    (seed.S3Id, "Approval", 0.5m),
                    (seed.S5Id, "Testing", 2m),
                    (seed.S6Id, "Testing", 1.5m),
                    (seed.S6Id, "Incubation", 2m),
                    (seed.S6Id, "Review", 0.5m),
                    (seed.S6Id, "Approval", 1m),
                    (seed.S8VoidedAfterApprovalId, "Testing", 1m),
                    (seed.S8VoidedAfterApprovalId, "Review", 0.5m),
                    (seed.S8VoidedAfterApprovalId, "Approval", 0.5m)
                },
                allRecords.Items.Select(i => (i.SampleId!.Value, i.Note!, i.Value!.Value)));
            Assert.All(allRecords.Items, i =>
            {
                Assert.Equal("days", i.Unit);
                Assert.Equal("Denominator", i.Inclusion);
            });

            // 2. Section-A-only view: S3 omitted; S2 signoffs scoped to Section A only (Testing=2, Review=1, Approval=1).
            var secA = await kpi.ComputeAsync(Query(sections: [seed.SectionAId]), default);
            Assert.Equal(6, secA.N);
            Assert.Equal(new decimal?[] { 1.5m, 0.81m, 0.5m, 0.75m }, secA.Series.Select(p => p.Value));
            Assert.Equal(new decimal?[] { 2m, 1.7m, 0.85m, 1m }, secA.Series.Select(p => p.Secondary));
            Assert.Equal(new[] { 5, 4, 4, 4 }, secA.Series.Select(p => p.N));
        });
    }

    [PostgresFact]
    public async Task OnTimeAllStages_Characterisation_AllStagePaths_Scope_And_Records()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            var seed = await SeedRichScenarioAsync(cs);

            await using (var assertDb = ScratchPostgresDatabase.NewContext(cs))
            {
                Assert.Equal(4, await assertDb.WorkflowProfileVersions.AsNoTracking()
                    .CountAsync(v => v.Status == WorkflowProfileStatus.Effective));
            }

            await using var actDb = ScratchPostgresDatabase.NewContext(cs);
            var kpi = new OnTimeAllStagesKpi(actDb, CreateWorkflowProfileService(actDb));

            // 1. Unrestricted view (ordered by ApprovedAt, Id: S1, S4, S3, S5, S2, S8, S6):
            // - S1: Numerator (TAMC 5d, 1h <= 5d, 1h <= 24h, 1h <= 24h)
            // - S4: Excluded (INCOMPLETE_TIMELINE: SubmittedForReviewAt is null)
            // - S3: Excluded (NO_ASSIGNMENT_TIME: no SamplePreparation)
            // - S5: Numerator (UNPROF_A -> DEFAULT_TARGET +1 -> 7d; ReviewedAt is null passes Review & Approval)
            // - S2: Denominator (TYMC 10d vs CHEM1 4d -> 10d; Sec A 24h == 24h passes; Sec B review 25h > 24h fails)
            // - S8: Numerator (Voided after approval still counted; 1d <= 5d, 12h, 12h)
            // - S6: Denominator (approved 2026-10-21 -> 1d target; superseded TYMC 10d ignored; submitted 1.5d > 1d fails)
            var all = await kpi.ComputeAsync(Query(), default);
            Assert.Equal(0.6m, all.Value);
            Assert.Equal(3m, all.Numerator);
            Assert.Equal(5m, all.Denominator);
            Assert.Equal(5, all.N);
            Assert.False(all.TooFewRecords);
            Assert.Equal(KpiStatus.Partial, all.Status);
            Assert.Equal(new[] { ("NO_ASSIGNMENT_TIME", 1), ("INCOMPLETE_TIMELINE", 1), ("DEFAULT_TARGET", 1) },
                all.Gaps.Select(g => (g.Code, g.Count)));
            var point = Assert.Single(all.Series);
            Assert.Equal("2026-10", point.Label);
            Assert.Equal(0.6m, point.Value);
            Assert.Equal(5, point.N);
            Assert.NotNull(all.Prior);
            Assert.Equal(1m, all.Prior!.Value);
            Assert.Equal(1, all.Prior.N);
            Assert.Equal(1m, all.Prior.Numerator);
            Assert.Equal(1m, all.Prior.Denominator);

            var allRecords = await kpi.GetRecordsAsync(Query(), 1, 50, default);
            Assert.Equal("on-time-all-stages", allRecords.Key);
            Assert.Equal(7, allRecords.Total);
            Assert.Equal(
                new[]
                {
                    (seed.S1Id, "Numerator", (string?)null),
                    (seed.S4Id, "Excluded", "No review timeline recorded"),
                    (seed.S3Id, "Excluded", "No assignment time (no preparation record)"),
                    (seed.S5Id, "Numerator", (string?)null),
                    (seed.S2Id, "Denominator", "At least one stage exceeded its limit"),
                    (seed.S8VoidedAfterApprovalId, "Numerator", (string?)null),
                    (seed.S6Id, "Denominator", "At least one stage exceeded its limit")
                },
                allRecords.Items.Select(i => (i.SampleId!.Value, i.Inclusion, i.Note)));

            // 2. Section-A-only view: S3 absent (no NO_ASSIGNMENT_TIME gap); S2 Sec B late review is out of scope -> S2 is Numerator!
            var secA = await kpi.ComputeAsync(Query(sections: [seed.SectionAId]), default);
            Assert.Equal(0.8m, secA.Value);
            Assert.Equal(4m, secA.Numerator);
            Assert.Equal(5m, secA.Denominator);
            Assert.Equal(5, secA.N);
            Assert.Equal(KpiStatus.Partial, secA.Status);
            Assert.Equal(new[] { ("INCOMPLETE_TIMELINE", 1), ("DEFAULT_TARGET", 1) },
                secA.Gaps.Select(g => (g.Code, g.Count)));

            var secARecords = await kpi.GetRecordsAsync(Query(sections: [seed.SectionAId]), 1, 50, default);
            Assert.Equal(6, secARecords.Total);
            Assert.Equal("Numerator", secARecords.Items.Single(i => i.SampleId == seed.S2Id).Inclusion);
        });
    }

    [PostgresFact]
    public async Task TurnaroundKpis_Characterisation_Filters_UnassignedOrders_Pagination_And_EmptyPeriod()
    {
        await ScratchPostgresDatabase.RunAsync(async cs =>
        {
            int sectionAId, sectionBId, analystAId, analystBId, s1Id, s2Id;

            await using (var arrangeDb = ScratchPostgresDatabase.NewContext(cs))
            {
                await arrangeDb.Database.MigrateAsync();

                var micro = await arrangeDb.DocumentSections.SingleAsync(s => s.Code == "MICRO");
                var sectionB = new DocumentSection { DepartmentId = micro.DepartmentId, Name = "Chemistry", Code = "CHEM", IsActive = true };
                arrangeDb.DocumentSections.Add(sectionB);
                var role = new Role { Name = "Filter Role", Type = RoleType.Analyst, IsActive = true };
                arrangeDb.Roles.Add(role);
                await arrangeDb.SaveChangesAsync();

                var analystA = new User { FullName = "Filter A", Username = "filter_a", PasswordHash = "x", RoleId = role.Id, IsActive = true };
                var analystB = new User { FullName = "Filter B", Username = "filter_b", PasswordHash = "x", RoleId = role.Id, IsActive = true };
                arrangeDb.Users.AddRange(analystA, analystB);
                var itemAlpha = new Item { Name = "Item Alpha", Code = "IA", Category = SampleCategory.FinishedProduct, SopNumber = "SOP-1", IsActive = true };
                arrangeDb.Items.Add(itemAlpha);
                await arrangeDb.SaveChangesAsync();

                var causeId = await arrangeDb.CausesOfTesting.OrderBy(c => c.Id).Select(c => c.Id).FirstAsync();

                arrangeDb.TestDefinitions.AddRange(
                    new TestDefinition { Code = "TAMC", DisplayName = "TAMC", SectionId = micro.Id, WorkflowType = WorkflowType.CountTest, IsActive = true },
                    new TestDefinition { Code = "TYMC", DisplayName = "TYMC", SectionId = micro.Id, WorkflowType = WorkflowType.CountTest, IsActive = true },
                    new TestDefinition { Code = "CHEM1", DisplayName = "CHEM1", SectionId = sectionB.Id, WorkflowType = WorkflowType.Measurement, IsActive = true });
                arrangeDb.WorkflowProfileVersions.Add(new WorkflowProfileVersion
                {
                    WorkflowType = WorkflowType.CountTest, TestCode = null, WorkUnits = 2m, TargetAnalystDays = 5m,
                    EffectiveFrom = new DateOnly(2026, 1, 1), Status = WorkflowProfileStatus.Effective,
                    ReasonForChange = "CountTest default", CreatedByUserId = analystA.Id, CreatedAt = Utc(1, 1)
                });

                var s1 = new Sample
                {
                    ReferenceNumber = "R-F1", ControlNumber = "CN-F1", Category = SampleCategory.FinishedProduct,
                    ItemId = itemAlpha.Id, CauseOfTestingId = causeId, SampledBy = "S", ReceivedByUserId = analystA.Id,
                    ReceivedAt = Utc(10, 1, 0), Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve,
                    ApprovedAt = Utc(10, 8, 0), ApprovedByUserId = analystA.Id
                };
                var s2 = new Sample
                {
                    ReferenceNumber = "R-F2", ControlNumber = "CN-F2", Category = SampleCategory.Water,
                    ItemId = null, CauseOfTestingId = causeId, SampledBy = "S", ReceivedByUserId = analystB.Id,
                    ReceivedAt = Utc(10, 2, 0), Status = SampleStatus.Approved, ApprovalDecision = ApprovalDecision.Approve,
                    ApprovedAt = Utc(10, 4, 0), ApprovedByUserId = analystB.Id
                };
                arrangeDb.Samples.AddRange(s1, s2);
                await arrangeDb.SaveChangesAsync();

                arrangeDb.SamplePreparations.AddRange(
                    new SamplePreparation { SampleId = s1.Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = analystA.Id, PreparedAt = Utc(10, 1, 0) },
                    new SamplePreparation { SampleId = s2.Id, Amount = 10m, Technique = "PourPlate", Diluent = "P", Neutralizer = "N", PreparedByUserId = analystB.Id, PreparedAt = Utc(10, 2, 0) });

                // s1 has only a superseded TYMC order and an UNASSIGNED active TAMC order -> codes[s1] in OnTime is empty (7d fallback, TestsOnDefault=0).
                arrangeDb.TestOrders.AddRange(
                    new TestOrder { SampleId = s1.Id, TestCode = "TYMC", SectionId = micro.Id, Status = ApprovalStatus.Rejected, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystA.Id, IsSuperseded = true },
                    new TestOrder { SampleId = s1.Id, TestCode = "TAMC", SectionId = micro.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = null, IsSuperseded = false },
                    new TestOrder { SampleId = s2.Id, TestCode = "CHEM1", SectionId = sectionB.Id, Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved, AssignedAnalystId = analystB.Id, IsSuperseded = false });

                arrangeDb.SampleSectionSignoffs.AddRange(
                    new SampleSectionSignoff { SampleId = s1.Id, SectionId = micro.Id, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = Utc(10, 7, 0), ReviewedAt = Utc(10, 7, 12), ApprovedAt = Utc(10, 8, 0), ApprovalDecision = ApprovalDecision.Approve },
                    new SampleSectionSignoff { SampleId = s2.Id, SectionId = sectionB.Id, Status = SectionSignoffStatus.Approved, SubmittedForReviewAt = Utc(10, 3, 0), ReviewedAt = Utc(10, 3, 12), ApprovedAt = Utc(10, 4, 0), ApprovalDecision = ApprovalDecision.Approve });
                await arrangeDb.SaveChangesAsync();

                sectionAId = micro.Id;
                sectionBId = sectionB.Id;
                analystAId = analystA.Id;
                analystBId = analystB.Id;
                s1Id = s1.Id;
                s2Id = s2.Id;
            }

            await using (var assertDb = ScratchPostgresDatabase.NewContext(cs))
            {
                var orders = await assertDb.TestOrders.AsNoTracking().Where(o => o.SampleId == s1Id).ToListAsync();
                Assert.Equal(2, orders.Count);
            }

            await using var actDb = ScratchPostgresDatabase.NewContext(cs);
            var sampleTat = new SampleTatKpi(actDb);
            var stageTat = new StageTatKpi(actDb);
            var onTime = new OnTimeAllStagesKpi(actDb, CreateWorkflowProfileService(actDb));

            // FilterSamples matches superseded TYMC order and Item.Name location; OnTime falls back to 7d with NO DEFAULT_TARGET gap and TooFewRecords=true (N=1<5).
            var byTest = await onTime.ComputeAsync(Query(testCode: "TYMC"), default);
            Assert.Equal(1m, byTest.Value);
            Assert.Equal(1, byTest.N);
            Assert.True(byTest.TooFewRecords);
            Assert.Equal(KpiStatus.Ok, byTest.Status);
            Assert.Empty(byTest.Gaps);

            var byLocation = await sampleTat.ComputeAsync(Query(location: "Item Alpha"), default);
            Assert.Equal(7m, byLocation.Value);
            Assert.Equal(1, byLocation.N);
            Assert.False(byLocation.TooFewRecords); // unit is days

            var byCategory = await sampleTat.ComputeAsync(Query(category: "water"), default);
            Assert.Equal(2m, byCategory.Value);
            Assert.Equal(1, byCategory.N);

            var byAnalyst = await sampleTat.ComputeAsync(Query(analystId: analystBId), default);
            Assert.Equal(2m, byAnalyst.Value);
            Assert.Equal(1, byAnalyst.N);

            // Pagination on SampleTat records (ordered by ApprovedAt: s2 then s1).
            var page2 = await sampleTat.GetRecordsAsync(Query(), 2, 1, default);
            Assert.Equal(2, page2.Total);
            Assert.Equal(s1Id, Assert.Single(page2.Items).SampleId);

            // Empty section list (Array.Empty<int>()) and empty date window return NoData across all 3 KPIs.
            var emptySections = Query(sections: Array.Empty<int>());
            var emptyWindow = Query(from: Utc(12, 1), to: new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc));
            foreach (var q in new[] { emptySections, emptyWindow })
            {
                var r1 = await sampleTat.ComputeAsync(q, default);
                var r2 = await stageTat.ComputeAsync(q, default);
                var r3 = await onTime.ComputeAsync(q, default);
                Assert.Equal(KpiStatus.NoData, r1.Status);
                Assert.Null(r1.Value);
                Assert.Equal(KpiStatus.NoData, r2.Status);
                Assert.Empty(r2.Series);
                Assert.Equal(KpiStatus.NoData, r3.Status);
                Assert.Null(r3.Value);
            }
        });
    }
}
