using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.DocumentControl;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-RET-003")]
public class RetainedSampleRegisterPostgresTests
{
    private const string Password = "Correct-Horse-9";
    private readonly PostgresTestFixture _fixture;

    public RetainedSampleRegisterPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static string Unique(string prefix) =>
        $"{prefix}-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

    private sealed record World(int SectionFpId, int SectionMicroId, int AnalystId, int ReviewerFpId, int ReviewerMicroId, int ItemFpId, int ItemRmId, int ItemPmId, int CauseId);

    private async Task<World> SeedAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var dept = new DocumentDepartment { Name = Unique("QC"), Code = Unique("QCD"), IsActive = true };
        db.DocumentDepartments.Add(dept);
        await db.SaveChangesAsync();

        var fp = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code.ToUpper() == PhyschemAreas.SectionCode);
        if (fp is null)
        {
            fp = new DocumentSection { Name = "Physicochemical", Code = PhyschemAreas.SectionCode, DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(fp);
        }

        var micro = await db.DocumentSections.FirstOrDefaultAsync(s => s.Code == "MICRO");
        if (micro is null)
        {
            micro = new DocumentSection { Name = "Microbiology", Code = "MICRO", DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(micro);
        }
        await db.SaveChangesAsync();

        var roleRev = new Role { Type = RoleType.Reviewer, Name = Unique("Rev"), IsActive = true };
        var roleAnalyst = new Role { Type = RoleType.Analyst, Name = Unique("Ana"), IsActive = true };
        db.Roles.AddRange(roleRev, roleAnalyst);
        await db.SaveChangesAsync();
        var reviewPermissionId = await db.Permissions.AsNoTracking().Where(p => p.Code == PermissionConstants.SamplesReview).Select(p => p.Id).SingleAsync();
        db.RolePermissions.Add(new RolePermission { RoleId = roleRev.Id, PermissionId = reviewPermissionId });

        var analyst = new User { FullName = "Analyst R", Username = Unique("ar").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = roleAnalyst.Id, IsActive = true };
        var revFp = new User { FullName = "Reviewer FP", Username = Unique("rfp").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = roleRev.Id, IsActive = true };
        var revMicro = new User { FullName = "Reviewer Micro", Username = Unique("rmic").ToLowerInvariant(), PasswordHash = TestPasswords.Hash(Password), RoleId = roleRev.Id, IsActive = true };
        db.Users.AddRange(analyst, revFp, revMicro);
        await db.SaveChangesAsync();

        db.UserOrgMemberships.AddRange(
            new UserOrgMembership { UserId = analyst.Id, DepartmentId = fp.DepartmentId, SectionId = fp.Id },
            new UserOrgMembership { UserId = analyst.Id, DepartmentId = micro.DepartmentId, SectionId = micro.Id },
            new UserOrgMembership { UserId = revFp.Id, DepartmentId = fp.DepartmentId, SectionId = fp.Id },
            new UserOrgMembership { UserId = revMicro.Id, DepartmentId = micro.DepartmentId, SectionId = micro.Id });

        db.TestDefinitions.AddRange(
            new TestDefinition { Code = Unique("ASSAY"), DisplayName = "Assay", SectionId = fp.Id },
            new TestDefinition { Code = Unique("ID"), DisplayName = "ID", SectionId = fp.Id },
            new TestDefinition { Code = Unique("DIM"), DisplayName = "Dim", SectionId = fp.Id });
        await db.SaveChangesAsync();

        var assayCode = await db.TestDefinitions.AsNoTracking().Where(t => t.DisplayName == "Assay").OrderByDescending(t => t.Id).Select(t => t.Code).FirstAsync();
        var idCode = await db.TestDefinitions.AsNoTracking().Where(t => t.DisplayName == "ID").OrderByDescending(t => t.Id).Select(t => t.Code).FirstAsync();
        var dimCode = await db.TestDefinitions.AsNoTracking().Where(t => t.DisplayName == "Dim").OrderByDescending(t => t.Id).Select(t => t.Code).FirstAsync();

        var itemFp = new Item { Name = Unique("Prod"), Code = Unique("IFP"), Category = SampleCategory.FinishedProduct, IsActive = true };
        itemFp.AssignedTests.Add(new SampleTest { TestCode = assayCode });
        var itemRm = new Item { Name = Unique("RM"), Code = Unique("IRM"), Category = SampleCategory.RawMaterial, IsActive = true };
        itemRm.AssignedTests.Add(new SampleTest { TestCode = idCode });
        var itemPm = new Item { Name = Unique("PM"), Code = Unique("IPM"), Category = SampleCategory.PackagingMaterial, IsActive = true };
        itemPm.AssignedTests.Add(new SampleTest { TestCode = dimCode });
        db.Items.AddRange(itemFp, itemRm, itemPm);
        await db.SaveChangesAsync();

        var cause = new CauseOfTesting { Name = Unique("Routine"), IsActive = true };
        db.CausesOfTesting.Add(cause);
        TestServiceFactory.EnsureProductionStage(db, "F.P");
        await db.SaveChangesAsync();

        return new World(fp.Id, micro.Id, analyst.Id, revFp.Id, revMicro.Id, itemFp.Id, itemRm.Id, itemPm.Id, cause.Id);
    }

    [PostgresFact]
    public async Task Receipt_optional_registration_and_review_does_not_ask_again()
    {
        var w = await SeedAsync();

        int sampleId;
        await using (var actDb = _fixture.CreateDbContext())
        {
            var engine = new ProductWorkflowEngine(actDb, new ReferenceNumberGenerator(actDb), retainedSamples: TestServiceFactory.RetainedSample(actDb));
            var sample = await engine.ReceiveAsync(new ItemBasedReceiveRequest(
                w.ItemPmId, w.CauseId, "100 g", "Sampler", Unique("B"), Unique("C"),
                null, null, null, w.AnalystId, new[] { w.SectionFpId },
                RetentionQuantity: 15m, RetentionQuantityUnit: "G"));
            sampleId = sample.Id;

            foreach (var order in await actDb.TestOrders.Where(o => o.SampleId == sampleId).ToListAsync())
            {
                order.AssignedAnalystId = w.AnalystId;
                order.Status = ApprovalStatus.ResultEntered;
                order.CurrentStep = WorkflowStep.Ready;
            }
            await actDb.SaveChangesAsync();

            var review = TestServiceFactory.SampleReview(actDb);
            await review.AutoSubmitForReviewIfReadyAsync(sampleId, w.AnalystId);
            await actDb.SaveChangesAsync();


        }

        await using (var reviewDb = _fixture.CreateDbContext())
        {
            Assert.Equal(MessageCodes.SampleRetentionRecordedAtReceipt,
                (await AvailabilityAsync(reviewDb, sampleId, w.SectionFpId, w.ReviewerFpId)).Code);
            await TestServiceFactory.SampleReview(reviewDb).CompleteReviewAsync(sampleId, w.ReviewerFpId, Password, null, null);
        }

        await using (var assertDb = _fixture.CreateDbContext())
        {
            var reg = await assertDb.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
            Assert.StartsWith($"RS-{LabClock.Default.LabToday.Year:D4}-", reg.Number);
            Assert.Equal(15m, reg.InitialQuantity);
            Assert.Equal(15m, reg.RemainingQuantity);
            Assert.Equal("g", reg.Unit);
            Assert.Null(reg.RetentionEndDate);
            Assert.Null(reg.RetentionRuleId);

            var events = await assertDb.RetainedSampleEvents.AsNoTracking().Where(e => e.RetainedSampleId == reg.Id).ToListAsync();
            Assert.Single(events);
            Assert.Equal(RetainedSampleEventKind.Registered, events[0].Kind);
            Assert.Equal(w.SectionFpId, reg.SectionId);
            await RetentionAuditAssert.CreatedAsync(assertDb, "RetainedSample", reg.Id, w.AnalystId, "InitialQuantity", 15);
            var explicitAudit = await assertDb.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == "RetainedSample" &&
                a.EntityId == reg.Id.ToString() && a.Action == "RetainedSampleRegistered");
            Assert.Equal(w.AnalystId, explicitAudit.UserId);
        }
    }

    [PostgresFact]
    public async Task Review_update_adjusts_existing_registration()
    {
        var w = await SeedAsync();

        int sampleId, retainedId;
        uint version, sampleVersion;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var engine = new ProductWorkflowEngine(arrangeDb, new ReferenceNumberGenerator(arrangeDb), retainedSamples: TestServiceFactory.RetainedSample(arrangeDb));
            var sample = await engine.ReceiveAsync(new ItemBasedReceiveRequest(
                w.ItemFpId, w.CauseId, "50 g", "Sampler", Unique("B"), Unique("C"),
                null, null, "F.P", w.AnalystId, new[] { w.SectionFpId },
                RetentionQuantity: 20m, RetentionQuantityUnit: "g"));
            sampleId = sample.Id;

            foreach (var order in await arrangeDb.TestOrders.Where(o => o.SampleId == sampleId).ToListAsync())
            {
                order.AssignedAnalystId = w.AnalystId;
                order.Status = ApprovalStatus.ResultEntered;
                order.CurrentStep = WorkflowStep.Ready;
            }
            await arrangeDb.SaveChangesAsync();
            await TestServiceFactory.SampleReview(arrangeDb).AutoSubmitForReviewIfReadyAsync(sampleId, w.AnalystId);
            await arrangeDb.SaveChangesAsync();
            sampleVersion = sample.Version;
        }

        foreach (var status in new[] { RetainedSampleStatus.DisposalRequested, RetainedSampleStatus.Disposed })
        {
            await using (var arrange = _fixture.CreateDbContext())
            {
                var row = await arrange.RetainedSamples.SingleAsync(r => r.SampleId == sampleId);
                row.Status = status;
                await arrange.SaveChangesAsync();
            }
            await using var refused = _fixture.CreateDbContext();
            refused.ExpectedVersion = sampleVersion;
            var denied = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.SampleReview(refused)
                .CompleteReviewAsync(sampleId, w.ReviewerFpId, Password, "Reweighed", null, retentionQuantity: 25, retentionUnit: "g"));
            Assert.Equal(MessageCodes.RetentionCannotMoveDisposed, denied.Code);
        }

        await using (var prepare = _fixture.CreateDbContext())
        {
            var row = await prepare.RetainedSamples.SingleAsync(r => r.SampleId == sampleId);
            row.Status = RetainedSampleStatus.InStorage;
            await prepare.SaveChangesAsync();
        }
        await using (var correct = _fixture.CreateDbContext())
        {
            var row = await correct.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
            var registered = await correct.RetainedSampleEvents.AsNoTracking().SingleAsync(e => e.RetainedSampleId == row.Id);
            await TestServiceFactory.Custody(correct).CorrectAsync(row.Id, new(18m, "Tare correction", registered.Id), row.Version, w.AnalystId);
        }

        // Rule 3.2 Answer #2: Changing without a reason is refused
        await using (var refuseDb = _fixture.CreateDbContext())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.SampleReview(refuseDb).CompleteReviewAsync(
                    sampleId, w.ReviewerFpId, Password, comment: null, ipAddress: null,
                    retentionQuantity: 25m, retentionUnit: "g"));
            Assert.Equal(MessageCodes.SampleRetentionChangeReasonRequired, ex.Code);
        }

        // Changing WITH a reason adjusts initial & remaining quantity and logs Corrected event
        await using (var adjustDb = _fixture.CreateDbContext())
        {
            adjustDb.ExpectedVersion = sampleVersion;
            await TestServiceFactory.SampleReview(adjustDb).CompleteReviewAsync(
                sampleId, w.ReviewerFpId, Password, comment: "Reweighed retained bottle", ipAddress: null,
                retentionQuantity: 25m, retentionUnit: "g");

        }
        await using (var verify = _fixture.CreateDbContext())
        {
            var reg = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
            retainedId = reg.Id;
            version = reg.Version;
            Assert.Equal(25m, reg.InitialQuantity);
            Assert.Equal(25m, reg.RemainingQuantity);
            var update = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == "RetainedSample" &&
                a.EntityId == reg.Id.ToString() && a.Action == "Update" && a.UserId == w.ReviewerFpId);
            RetentionAuditAssert.Values(update, "RemainingQuantity", 18, 25);
            var adjustment = await verify.AuditLogs.AsNoTracking().Include(a => a.Changes).SingleAsync(a => a.EntityName == "RetainedSample" &&
                a.EntityId == reg.Id.ToString() && a.Action == "RetainedSampleQuantityAdjusted");
            Assert.Equal(w.ReviewerFpId, adjustment.UserId);
            var remaining = Assert.Single(adjustment.Changes, c => c.FieldName == "RemainingQuantity");
            Assert.Equal("18 g", remaining.PreviousValue);
            Assert.Equal("25 g", remaining.NewValue);
            Assert.Equal("Reweighed retained bottle", adjustment.Reason);
        }

        // After withdrawal, updating retained quantity at review is refused
        await using (var withdrawDb = _fixture.CreateDbContext())
        {
            await TestServiceFactory.Custody(withdrawDb).WithdrawAsync(
                retainedId, new(5m, "QC check"), version, w.AnalystId);

            var sampleRow = await withdrawDb.Samples.SingleAsync(s => s.Id == sampleId);
            var signoff = await withdrawDb.SampleSectionSignoffs.SingleAsync(s => s.SampleId == sampleId);
            sampleRow.Status = SampleStatus.UnderReview;
            signoff.Status = SectionSignoffStatus.UnderReview;
            foreach (var o in await withdrawDb.TestOrders.Where(t => t.SampleId == sampleId).ToListAsync())
            {
                o.Status = ApprovalStatus.ResultEntered;
                o.CurrentStep = WorkflowStep.Ready;
            }
            await withdrawDb.SaveChangesAsync();

        }
        await using (var refuse = _fixture.CreateDbContext())
        {
            Assert.Equal(MessageCodes.SampleRetentionAlreadyInUse,
                (await AvailabilityAsync(refuse, sampleId, w.SectionFpId, w.ReviewerFpId)).Code);
            var inUseEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.SampleReview(refuse).CompleteReviewAsync(
                    sampleId, w.ReviewerFpId, Password, comment: "Try alter", ipAddress: null,
                    retentionQuantity: 30m, retentionUnit: "g"));
            Assert.Equal(MessageCodes.SampleRetentionAlreadyInUse, inUseEx.Code);
        }
    }

    [PostgresFact]
    public async Task Oos_retest_and_stability_pull_samples_are_exempt_at_review()
    {
        var w = await SeedAsync();

        int oosSampleId, stabSampleId;
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            var parent = new Sample
            {
                ReferenceNumber = Unique("P"),
                Category = SampleCategory.FinishedProduct,
                ControlNumber = Unique("CP"),
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.Rejected
            };
            arrangeDb.Samples.Add(parent);
            await arrangeDb.SaveChangesAsync();

            var oosRetest = new Sample
            {
                ReferenceNumber = Unique("OR"),
                Category = SampleCategory.FinishedProduct,
                OriginSampleId = parent.Id,
                ControlNumber = Unique("CO"),
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.UnderReview
            };
            oosRetest.TestOrders.Add(new TestOrder { SectionId = w.SectionFpId, TestCode = "ASSAY", AssignedAnalystId = w.AnalystId, Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready });
            arrangeDb.Samples.Add(oosRetest);

            var proto = new Domain.Entities.Stability.StabilityProtocol { Number = Unique("STB"), Title = "Stab", ItemId = w.ItemFpId, SectionId = w.SectionFpId, StudyType = StabilityStudyType.LongTerm, Reason = "R", Status = StabilityProtocolStatus.Approved };
            arrangeDb.StabilityProtocols.Add(proto);
            await arrangeDb.SaveChangesAsync();
            var batch = new Domain.Entities.Stability.StabilityBatch { ProtocolId = proto.Id, BatchNumber = Unique("B") };
            var sc = new Domain.Entities.Stability.StorageCondition { Code = Unique("SC"), Name = "25C", TemperatureC = 25m, TemperatureToleranceC = 2m, IsActive = true };
            arrangeDb.StabilityBatches.Add(batch);
            arrangeDb.StorageConditions.Add(sc);
            await arrangeDb.SaveChangesAsync();
            var studyCond = new Domain.Entities.Stability.StabilityStudyCondition { ProtocolId = proto.Id, StorageConditionId = sc.Id, Pack = "Blister", UnitsPerPullSpare = 1 };
            arrangeDb.StabilityStudyConditions.Add(studyCond);
            await arrangeDb.SaveChangesAsync();
            var tp = new Domain.Entities.Stability.StabilityTimePoint { StudyConditionId = studyCond.Id, Months = 3, UnitsRequired = 5 };
            var place = new Domain.Entities.Stability.StabilityPlacement { ProtocolId = proto.Id, BatchId = batch.Id, StudyConditionId = studyCond.Id, EquipmentId = 1, Units = 10, PlacementDate = new DateOnly(2026, 1, 1) };
            // Create minimal Equipment row if missing
            if (!await arrangeDb.Equipment.AnyAsync())
            {
                arrangeDb.Equipment.Add(new Equipment { Name = "Cham", Code = Unique("CH"), Type = EquipmentType.Incubator, SectionId = w.SectionFpId });
                await arrangeDb.SaveChangesAsync();
            }
            place.EquipmentId = await arrangeDb.Equipment.Select(e => e.Id).FirstAsync();
            arrangeDb.StabilityTimePoints.Add(tp);
            arrangeDb.StabilityPlacements.Add(place);
            await arrangeDb.SaveChangesAsync();

            var pull = new Domain.Entities.Stability.StabilityPull { PlacementId = place.Id, TimePointId = tp.Id, TargetDate = new DateOnly(2026, 4, 1), WindowStart = new DateOnly(2026, 3, 25), WindowEnd = new DateOnly(2026, 4, 7), Status = StabilityPullStatus.Pulled };
            arrangeDb.StabilityPulls.Add(pull);
            await arrangeDb.SaveChangesAsync();

            var stabSample = new Sample
            {
                ReferenceNumber = Unique("ST"),
                Category = SampleCategory.FinishedProduct,
                StabilityPullId = pull.Id,
                ControlNumber = Unique("CS"),
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.UnderReview
            };
            stabSample.TestOrders.Add(new TestOrder { SectionId = w.SectionFpId, TestCode = "ASSAY", AssignedAnalystId = w.AnalystId, Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready });
            arrangeDb.Samples.Add(stabSample);
            await arrangeDb.SaveChangesAsync();

            oosSampleId = oosRetest.Id;
            stabSampleId = stabSample.Id;
        }

        // Rule 3.2 Answer #1: Supplying retained qty on exempt sample is refused; omitting succeeds
        await using (var actDb = _fixture.CreateDbContext())
        {
            var review = TestServiceFactory.SampleReview(actDb);
            var oosRefused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                review.CompleteReviewAsync(oosSampleId, w.ReviewerFpId, Password, null, null, retentionQuantity: 10m, retentionUnit: "g"));
            Assert.Equal(MessageCodes.SampleRetentionNotApplicable, oosRefused.Code);

            var stabRefused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                review.CompleteReviewAsync(stabSampleId, w.ReviewerFpId, Password, null, null, retentionQuantity: 10m, retentionUnit: "g"));
            Assert.Equal(MessageCodes.SampleRetentionNotApplicable, stabRefused.Code);

            await review.CompleteReviewAsync(oosSampleId, w.ReviewerFpId, Password, null, null);
            await review.CompleteReviewAsync(stabSampleId, w.ReviewerFpId, Password, null, null);
        }

        await using var verify = _fixture.CreateDbContext();
        foreach (var sampleId in new[] { oosSampleId, stabSampleId })
        {
            var sample = await verify.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
            Assert.Equal(SampleStatus.UnderApproval, sample.Status);
            Assert.Null(sample.RetentionQuantity);
            Assert.False(await verify.RetainedSamples.AsNoTracking().AnyAsync(r => r.SampleId == sampleId));
            await RetentionAuditAssert.UpdatedAsync(verify, "Sample", sampleId, w.ReviewerFpId, "Status",
                (int)SampleStatus.UnderReview, (int)SampleStatus.UnderApproval);
        }
    }

    [PostgresFact]
    public async Task Concurrent_registrations_for_different_samples_get_distinct_RS_numbers()
    {
        var w = await SeedAsync();

        var sampleIds = new List<int>();
        await using (var arrangeDb = _fixture.CreateDbContext())
        {
            for (var i = 0; i < 4; i++)
            {
                var sample = new Sample
                {
                    ReferenceNumber = Unique($"FP{i}"),
                    Category = SampleCategory.FinishedProduct,
                    ControlNumber = Unique($"C{i}"),
                    CauseOfTestingId = w.CauseId,
                    ReceivedByUserId = w.AnalystId,
                    Status = SampleStatus.Approved
                };
                sample.TestOrders.Add(new TestOrder { SectionId = w.SectionFpId, TestCode = "ASSAY", Status = ApprovalStatus.Approved, CurrentStep = WorkflowStep.Approved });
                arrangeDb.Samples.Add(sample);
                await arrangeDb.SaveChangesAsync();
                sampleIds.Add(sample.Id);
            }
        }

        var results = await Task.WhenAll(sampleIds.Select(async id =>
        {
            await using var db = _fixture.CreateDbContext();
            return await TestServiceFactory.RetainedSample(db).RegisterManualAsync(new(id, 10m, "g"), w.AnalystId);
        }));

        await using var verify = _fixture.CreateDbContext();
        var rows = await verify.RetainedSamples.AsNoTracking().Where(r => sampleIds.Contains(r.SampleId)).ToListAsync();
        Assert.Equal(4, rows.Select(r => r.Number).Distinct().Count());
        foreach (var row in rows)
            await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", row.Id, w.AnalystId, "InitialQuantity", 10);
    }

    [PostgresFact]
    public async Task Micro_review_first_with_lowercase_physchem_defers_quantity_and_physchem_registers_once()
    {
        var w = await SeedAsync();
        string originalCode;
        int sampleId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var fp = await arrange.DocumentSections.SingleAsync(s => s.Id == w.SectionFpId);
            originalCode = fp.Code;
            fp.Code = PhyschemAreas.SectionCode.ToLowerInvariant();
            sampleId = await ReadyForReviewAsync(arrange, w, w.SectionMicroId, w.SectionFpId);
        }
        try
        {
            await using (var micro = _fixture.CreateDbContext())
            {
                Assert.Equal(MessageCodes.SampleRetentionNotApplicable, (await AvailabilityAsync(micro, sampleId, w.SectionMicroId, w.ReviewerMicroId)).Code);
                await TestServiceFactory.SampleReview(micro).CompleteReviewAsync(sampleId, w.ReviewerMicroId, Password, null, null, w.SectionMicroId);
            }

            long baseline;
            await using (var before = _fixture.CreateDbContext())
            {
                baseline = await before.AuditLogs.AsNoTracking().Select(a => a.Id).MaxAsync();
                Assert.False(await before.RetainedSamples.AsNoTracking().AnyAsync(r => r.SampleId == sampleId));
            }
            await using (var act = _fixture.CreateDbContext())
            {
                var gate = await AvailabilityAsync(act, sampleId, w.SectionFpId, w.ReviewerFpId);
                Assert.False(gate.Allowed);
                Assert.Equal(MessageCodes.SampleRetentionQuantityRequired, gate.Code);
                var review = TestServiceFactory.SampleReview(act);
                var missing = await Assert.ThrowsAsync<BusinessRuleException>(() => review.CompleteReviewAsync(
                    sampleId, w.ReviewerFpId, Password, null, null, w.SectionFpId));
                Assert.Equal(gate.Code, missing.Code);
                await Assert.ThrowsAsync<SignatureVerificationException>(() => review.CompleteReviewAsync(
                    sampleId, w.ReviewerFpId, "wrong password", null, null, w.SectionFpId, 30, "g"));
                await review.CompleteReviewAsync(sampleId, w.ReviewerFpId, Password, null, null, w.SectionFpId, 30, "g");
            }

            await using var verify = _fixture.CreateDbContext();
            var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
            Assert.Equal(w.SectionFpId, row.SectionId);
            Assert.Equal(30m, row.RemainingQuantity);
            var evt = await verify.RetainedSampleEvents.AsNoTracking().SingleAsync(e => e.RetainedSampleId == row.Id);
            Assert.Equal(RetainedSampleEventKind.Registered, evt.Kind);
            var audit = Assert.Single(await verify.AuditLogs.AsNoTracking().Where(a => a.Id > baseline &&
                a.EntityName == "Sample" && a.EntityId == sampleId.ToString() && a.Action == "Update").ToListAsync());
            Assert.Equal(w.ReviewerFpId, audit.UserId);
            RetentionAuditAssert.Values(audit, "RetentionQuantity", null, 30);
            await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", row.Id, w.ReviewerFpId, "InitialQuantity", 30);
            await RetentionAuditAssert.CreatedAsync(verify, "RetainedSampleEvent", evt.Id, w.ReviewerFpId, "Kind", (int)evt.Kind);
        }
        finally
        {
            await using var restore = _fixture.CreateDbContext();
            var fp = await restore.DocumentSections.SingleAsync(s => s.Id == w.SectionFpId);
            fp.Code = originalCode;
            await restore.SaveChangesAsync();
        }
    }

    [PostgresFact]
    public async Task First_non_physchem_review_owns_quantity_and_can_adjust_after_another_section_reviews()
    {
        var w = await SeedAsync();
        int sampleId, otherSection;
        await using (var arrange = _fixture.CreateDbContext())
        {
            otherSection = await AddLaboratoryAsync(arrange, w, w.ReviewerFpId);
            sampleId = await ReadyForReviewAsync(arrange, w, w.SectionMicroId, otherSection);
        }
        await using (var act = _fixture.CreateDbContext())
        {
            var review = TestServiceFactory.SampleReview(act);
            var required = await Assert.ThrowsAsync<BusinessRuleException>(() => review.CompleteReviewAsync(
                sampleId, w.ReviewerMicroId, Password, null, null, w.SectionMicroId));
            Assert.Equal(MessageCodes.SampleRetentionQuantityRequired, required.Code);
            await review.CompleteReviewAsync(sampleId, w.ReviewerMicroId, Password, null, null, w.SectionMicroId, 20, "g");
            await review.CompleteReviewAsync(sampleId, w.ReviewerFpId, Password, null, null, otherSection);
        }

        uint version;
        await using (var arrange = _fixture.CreateDbContext())
        {
            // Represent a resubmitted section after its test was reopened. The other section remains signed.
            var sample = await arrange.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs).SingleAsync(s => s.Id == sampleId);
            sample.Status = SampleStatus.UnderReview;
            sample.SectionSignoffs.Single(s => s.SectionId == w.SectionMicroId).Status = SectionSignoffStatus.UnderReview;
            var order = sample.TestOrders.Single(o => o.SectionId == w.SectionMicroId);
            order.Status = ApprovalStatus.ResultEntered;
            order.CurrentStep = WorkflowStep.Ready;
            await arrange.SaveChangesAsync();
            version = sample.Version;
        }

        await using (var missingHeader = _fixture.CreateDbContext())
            Assert.Equal(MessageCodes.RetentionVersionRequired, (await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.SampleReview(missingHeader).CompleteReviewAsync(sampleId, w.ReviewerMicroId, Password,
                    "Reweighed", null, w.SectionMicroId, 23, "g"))).Code);
        await using (var act = _fixture.CreateDbContext())
        {
            act.ExpectedVersion = version;
            await TestServiceFactory.SampleReview(act).CompleteReviewAsync(sampleId, w.ReviewerMicroId, Password,
                "Reweighed", null, w.SectionMicroId, 23, "g");
        }

        await using var verify = _fixture.CreateDbContext();
        var retained = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
        Assert.Equal(w.SectionMicroId, retained.SectionId);
        Assert.Equal(23m, retained.RemainingQuantity);
        var correction = await verify.RetainedSampleEvents.AsNoTracking().SingleAsync(e =>
            e.RetainedSampleId == retained.Id && e.Kind == RetainedSampleEventKind.Corrected);
        Assert.Equal("Reweighed", correction.Reason);
        await RetentionAuditAssert.UpdatedAsync(verify, "RetainedSample", retained.Id, w.ReviewerMicroId, "RemainingQuantity", 20, 23);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RET-001")]
    public async Task Manual_registration_preserves_approved_sample_and_refuses_duplicate_and_other_section()
    {
        var w = await SeedAsync();
        int sampleId;
        uint version;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var sample = new Sample { ReferenceNumber = Unique("APP"), Category = SampleCategory.RawMaterial,
                CauseOfTestingId = w.CauseId, ReceivedByUserId = w.AnalystId, Status = SampleStatus.Approved, LabSectionId = w.SectionFpId };
            arrange.Samples.Add(sample);
            await arrange.SaveChangesAsync();
            (sampleId, version) = (sample.Id, sample.Version);
        }
        RetainedSampleDetailDto registered;
        await using (var act = _fixture.CreateDbContext())
        {
            var register = TestServiceFactory.RetainedSample(act);
            var denied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => register.RegisterManualAsync(new(sampleId, 10, "g"), w.ReviewerMicroId));
            Assert.Equal(MessageCodes.RetentionAccessDenied, denied.Code);
            registered = await register.RegisterManualAsync(new(sampleId, 10, "g"), w.AnalystId);
        }
        await using (var repeat = _fixture.CreateDbContext())
        {
            var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() => TestServiceFactory.RetainedSample(repeat)
                .RegisterManualAsync(new(sampleId, 12, "g"), w.AnalystId));
            Assert.Equal(MessageCodes.RetentionAlreadyRegistered, duplicate.Code);
        }
        await using var verify = _fixture.CreateDbContext();
        var stored = await verify.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.Equal(version, stored.Version);
        Assert.Equal(SampleStatus.Approved, stored.Status);
        Assert.Null(stored.RetentionQuantity);
        Assert.Null(stored.RetentionQuantityUnit);
        var retained = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
        Assert.Equal(registered.Summary.Id, retained.Id);
        await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", retained.Id, w.AnalystId, "InitialQuantity", 10);
        var label = await new MicroLIMS.Application.Labels.LabelDataSource(verify, new UserSectionScopeService(verify), LabClock.Default)
            .FindByIdAsync(LabelEntityType.RetainedSample, retained.Id, w.AnalystId, CancellationToken.None);
        Assert.Equal(PermissionConstants.RetentionMove, label?.CreatePermission);
    }


    [PostgresFact]
    public async Task Multi_lab_receipt_without_physchem_requires_writable_owner_and_pending_sample_is_listed()
    {
        var w = await SeedAsync();
        int alternate, itemId, otherTarget;
        await using (var arrange = _fixture.CreateDbContext())
        {
            alternate = await AddLaboratoryAsync(arrange, w, w.AnalystId);
            otherTarget = await AddLaboratoryAsync(arrange, w, w.ReviewerFpId);
            var item = new Item { Code = Unique("RM"), Name = "Multi-lab receipt", Category = SampleCategory.RawMaterial, IsActive = true };
            foreach (var section in new[] { w.SectionMicroId, alternate, otherTarget })
            {
                var code = Unique("T");
                arrange.TestDefinitions.Add(new TestDefinition { Code = code, DisplayName = code, SectionId = section });
                item.AssignedTests.Add(new SampleTest { TestCode = code });
            }
            arrange.Items.Add(item);
            var cause = await arrange.CausesOfTesting.SingleAsync(c => c.Id == w.CauseId);
            cause.RequiresTestSelection = true;
            await arrange.SaveChangesAsync();
            itemId = item.Id;
        }

        var request = new ItemBasedReceiveRequest(itemId, w.CauseId, "50 g", "Sampler", Unique("B"), Unique("C"),
            null, null, null, w.AnalystId, [w.SectionMicroId, alternate, otherTarget],
            RetentionQuantity: 12, RetentionQuantityUnit: "g");
        int sampleId;
        await using (var act = _fixture.CreateDbContext())
        {
            var receive = new ProductWorkflowEngine(act, new ReferenceNumberGenerator(act), retainedSamples: TestServiceFactory.RetainedSample(act));
            Assert.Equal(MessageCodes.RetentionSectionRequired,
                (await Assert.ThrowsAsync<BusinessRuleException>(() => receive.ReceiveAsync(request))).Code);
            Assert.Equal(MessageCodes.RetentionAccessDenied,
                (await Assert.ThrowsAsync<CodedAccessDeniedException>(() => receive.ReceiveAsync(request with { RetentionSectionId = otherTarget }))).Code);
            sampleId = (await receive.ReceiveAsync(request with { RetentionSectionId = w.SectionMicroId })).Id;
        }
        await using var verify = _fixture.CreateDbContext();
        var sample = await verify.Samples.AsNoTracking().SingleAsync(s => s.Id == sampleId);
        Assert.True(sample.AwaitingTestSelection);
        Assert.False(await verify.TestOrders.AsNoTracking().AnyAsync(o => o.SampleId == sampleId));
        var register = TestServiceFactory.RetainedSample(verify);
        var retained = Assert.Single((await register.ListAsync(w.ReviewerMicroId, search: sample.ReferenceNumber)).Items);
        Assert.Equal(w.SectionMicroId, retained.SectionId);
        Assert.Empty((await register.ListAsync(w.ReviewerFpId, search: sample.ReferenceNumber)).Items);
        await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", retained.Id, w.AnalystId, "SectionId", w.SectionMicroId);
        await RetentionAuditAssert.CreatedAsync(verify, "Sample", sampleId, w.AnalystId, "RetentionQuantity", 12);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RET-005")]
    public async Task Receipt_and_review_registration_persist_the_applicable_schedule()
    {
        var w = await SeedAsync();
        var time = new FixedTimeProvider(new DateTimeOffset(2026, 1, 30, 23, 0, 0, TimeSpan.Zero));
        int receiptRuleId, reviewRuleId, reviewSampleId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var receiptRule = new MicroLIMS.Domain.Entities.Retention.RetentionRule
            {
                SectionId = w.SectionFpId, Category = SampleCategory.PackagingMaterial, ItemId = w.ItemPmId,
                Basis = RetentionBasis.MonthsAfterReceipt, Months = 1, IsActive = true
            };
            var reviewRule = new MicroLIMS.Domain.Entities.Retention.RetentionRule
            {
                SectionId = w.SectionFpId, Category = SampleCategory.RawMaterial, ItemId = w.ItemRmId,
                Basis = RetentionBasis.MonthsAfterExpiry, Months = 2, IsActive = true
            };
            arrange.RetentionRules.AddRange(receiptRule, reviewRule);
            reviewSampleId = await ReadyForReviewAsync(arrange, w, w.SectionFpId);
            var sample = await arrange.Samples.SingleAsync(s => s.Id == reviewSampleId);
            sample.ItemId = w.ItemRmId;
            sample.ExpDate = new DateTime(2026, 5, 31, 8, 0, 0, DateTimeKind.Utc);
            await arrange.SaveChangesAsync();
            (receiptRuleId, reviewRuleId) = (receiptRule.Id, reviewRule.Id);
        }

        int receiptSampleId;
        await using (var receive = _fixture.CreateDbContext(time))
        {
            var engine = new ProductWorkflowEngine(receive, new ReferenceNumberGenerator(receive, time), time,
                retainedSamples: TestServiceFactory.RetainedSample(receive, time));
            var received = await engine.ReceiveAsync(new ItemBasedReceiveRequest(
                w.ItemPmId, w.CauseId, "100 g", "Sampler", Unique("B"), Unique("C"),
                null, null, null, w.AnalystId, new[] { w.SectionFpId },
                RetentionQuantity: 15m, RetentionQuantityUnit: "g"));
            receiptSampleId = received.Id;
        }

        await using (var review = _fixture.CreateDbContext(time))
            await TestServiceFactory.SampleReview(review, time).CompleteReviewAsync(
                reviewSampleId, w.ReviewerFpId, Password, null, null, w.SectionFpId, 30, "g");

        await using var verify = _fixture.CreateDbContext();
        foreach (var (sampleId, ruleId, expected, actor) in new[]
        {
            (receiptSampleId, receiptRuleId, new DateOnly(2026, 2, 28), w.AnalystId),
            (reviewSampleId, reviewRuleId, new DateOnly(2026, 7, 31), w.ReviewerFpId)
        })
        {
            var row = await verify.RetainedSamples.AsNoTracking().SingleAsync(r => r.SampleId == sampleId);
            Assert.Equal(ruleId, row.RetentionRuleId);
            Assert.Equal(expected, row.RetentionEndDate);
            await RetentionAuditAssert.CreatedAsync(verify, "RetainedSample", row.Id, actor, "RetentionEndDate", expected);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RET-001")]
    public async Task GetBySampleId_is_section_scoped_and_avoids_reference_prefix_collisions()
    {
        var w = await SeedAsync();
        int prefixSampleId, registeredSampleId, viewAllUserId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var sharedPrefix = Unique("REF");
            var unregisteredSample = new Sample
            {
                ReferenceNumber = sharedPrefix,
                Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.Approved,
                LabSectionId = w.SectionFpId
            };
            var registeredSample = new Sample
            {
                ReferenceNumber = $"{sharedPrefix}0",
                Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.Approved,
                LabSectionId = w.SectionFpId
            };
            arrange.Samples.AddRange(unregisteredSample, registeredSample);

            var viewAllPermId = await arrange.Permissions.AsNoTracking()
                .Where(p => p.Code == PermissionConstants.SectionsViewAll).Select(p => p.Id).SingleAsync();
            var viewRole = new Role { Type = RoleType.Qa, Name = Unique("QAView"), IsActive = true };
            arrange.Roles.Add(viewRole);
            await arrange.SaveChangesAsync();
            arrange.RolePermissions.Add(new RolePermission { RoleId = viewRole.Id, PermissionId = viewAllPermId });
            var viewAllUser = new User
            {
                FullName = "QA Viewer",
                Username = Unique("qav").ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash(Password),
                RoleId = viewRole.Id,
                IsActive = true
            };
            arrange.Users.Add(viewAllUser);
            await arrange.SaveChangesAsync();

            (prefixSampleId, registeredSampleId, viewAllUserId) = (unregisteredSample.Id, registeredSample.Id, viewAllUser.Id);
            await TestServiceFactory.RetainedSample(arrange).RegisterManualAsync(new(registeredSampleId, 10m, "g"), w.AnalystId);
        }

        await using var act = _fixture.CreateDbContext();
        var service = TestServiceFactory.RetainedSample(act);
        Assert.Null(await service.GetBySampleIdAsync(prefixSampleId, w.AnalystId));
        Assert.Null(await service.GetBySampleIdAsync(registeredSampleId, w.ReviewerMicroId));
        var fpResult = await service.GetBySampleIdAsync(registeredSampleId, w.ReviewerFpId);
        Assert.NotNull(fpResult);
        Assert.Equal(registeredSampleId, fpResult!.SampleId);
        var qaResult = await service.GetBySampleIdAsync(registeredSampleId, viewAllUserId);
        Assert.NotNull(qaResult);
        Assert.Equal(registeredSampleId, qaResult!.SampleId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-RET-001")]
    public async Task GetWritableSectionsForSample_includes_pending_targets_and_excludes_view_all_non_members()
    {
        var w = await SeedAsync();
        int pendingSampleId, emptySectionsSampleId, viewAllNonMemberId;
        await using (var arrange = _fixture.CreateDbContext())
        {
            var pendingSample = new Sample
            {
                ReferenceNumber = Unique("PEND"),
                Category = SampleCategory.RawMaterial,
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.UnderReview,
                AwaitingTestSelection = true,
                PendingTargetSectionIds = $"{w.SectionMicroId},{w.SectionFpId}"
            };
            var emptySectionsSample = new Sample
            {
                ReferenceNumber = Unique("EMPTY"),
                Category = SampleCategory.Water,
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.Approved
            };
            arrange.Samples.AddRange(pendingSample, emptySectionsSample);

            var viewAllPermId = await arrange.Permissions.AsNoTracking()
                .Where(p => p.Code == PermissionConstants.SectionsViewAll).Select(p => p.Id).SingleAsync();
            var qaRole = new Role { Type = RoleType.Qa, Name = Unique("QAView"), IsActive = true };
            arrange.Roles.Add(qaRole);
            await arrange.SaveChangesAsync();
            arrange.RolePermissions.Add(new RolePermission { RoleId = qaRole.Id, PermissionId = viewAllPermId });
            var viewAllUser = new User
            {
                FullName = "QA Non-Member",
                Username = Unique("qanon").ToLowerInvariant(),
                PasswordHash = TestPasswords.Hash(Password),
                RoleId = qaRole.Id,
                IsActive = true
            };
            arrange.Users.Add(viewAllUser);
            await arrange.SaveChangesAsync();
            (pendingSampleId, emptySectionsSampleId, viewAllNonMemberId) =
                (pendingSample.Id, emptySectionsSample.Id, viewAllUser.Id);
        }

        await using var act = _fixture.CreateDbContext();
        var service = TestServiceFactory.RetainedSample(act);
        var fpOnly = await service.GetWritableSectionsForSampleAsync(pendingSampleId, w.ReviewerFpId);
        Assert.Equal(w.SectionFpId, Assert.Single(fpOnly).Id);

        var both = await service.GetWritableSectionsForSampleAsync(pendingSampleId, w.AnalystId);
        Assert.Equal(new[] { w.SectionFpId, w.SectionMicroId }.Order(), both.Select(s => s.Id).Order());

        // A sample with no laboratory section is not readable by a section member (the shared
        // sample-access rule), so it offers no writable sections either.
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
            service.GetWritableSectionsForSampleAsync(emptySectionsSampleId, w.AnalystId));

        Assert.Empty(await service.GetWritableSectionsForSampleAsync(pendingSampleId, viewAllNonMemberId));

        int singleSectionSampleId;
        await using (var arrange2 = _fixture.CreateDbContext())
        {
            var singleSectionSample = new Sample
            {
                ReferenceNumber = Unique("FPONLY"),
                Category = SampleCategory.FinishedProduct,
                CauseOfTestingId = w.CauseId,
                ReceivedByUserId = w.AnalystId,
                Status = SampleStatus.Approved,
                LabSectionId = w.SectionFpId
            };
            arrange2.Samples.Add(singleSectionSample);
            await arrange2.SaveChangesAsync();
            singleSectionSampleId = singleSectionSample.Id;
        }

        await using var denyDb = _fixture.CreateDbContext();
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() =>
            TestServiceFactory.RetainedSample(denyDb).GetWritableSectionsForSampleAsync(singleSectionSampleId, w.ReviewerMicroId));
    }

    private async Task<ActionCheck> AvailabilityAsync(MicroLimsDbContext db, int sampleId, int section, int actor)
    {
        var scope = new UserSectionScopeService(db);
        var documents = new DocumentAuthorizationService(db);
        var audit = new AuditEventService(db, _fixture.CreateSequenceHelper(db));
        var actions = new ActionAvailabilityService(db, scope,
            TestServiceFactory.SampleReview(db), TestServiceFactory.SampleApproval(db),
            new SampleAssignmentService(db, TestServiceFactory.TestingWorkspace(db), scope, TimeProvider.System),
            new TestSelfAssignmentService(db, scope, TimeProvider.System), TestServiceFactory.MediaRelease(db),
            new DocumentApprovalService(db, audit, documents, new ElectronicSignatureService(db)), documents);
        var result = Assert.IsAssignableFrom<IReadOnlyList<ActionAvailability>>(await actions.ForSampleAsync(sampleId, section, actor));
        return Assert.IsType<ActionCheck>(Assert.Single(result, x => x.Action == GatedActions.ReviewComplete).Retention);
    }

    private static async Task<int> ReadyForReviewAsync(MicroLimsDbContext db, World w, params int[] sections)
    {
        var sample = new Sample
        {
            ReferenceNumber = Unique("REVIEW"), ControlNumber = Unique("CONTROL"), Category = SampleCategory.RawMaterial,
            CauseOfTestingId = w.CauseId, ReceivedByUserId = w.AnalystId, Status = SampleStatus.UnderReview
        };
        foreach (var section in sections)
        {
            sample.TestOrders.Add(new TestOrder { SectionId = section, TestCode = Unique("REVIEW-TEST"),
                AssignedAnalystId = w.AnalystId, Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready });
            sample.SectionSignoffs.Add(new SampleSectionSignoff { SectionId = section, Status = SectionSignoffStatus.UnderReview });
        }
        db.Samples.Add(sample);
        await db.SaveChangesAsync();
        return sample.Id;
    }

    private static async Task<int> AddLaboratoryAsync(MicroLimsDbContext db, World w, int userId)
    {
        var department = await db.DocumentSections.Where(s => s.Id == w.SectionMicroId).Select(s => s.DepartmentId).SingleAsync();
        var lab = new DocumentSection { Code = Unique("LAB"), Name = Unique("Additional laboratory"), DepartmentId = department, IsActive = true };
        db.DocumentSections.Add(lab);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = userId, DepartmentId = department, SectionId = lab.Id });
        await db.SaveChangesAsync();
        return lab.Id;
    }
}
