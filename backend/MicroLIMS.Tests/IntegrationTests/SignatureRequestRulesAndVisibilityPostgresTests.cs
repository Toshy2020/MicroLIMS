using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-SIG-008")]
public sealed class SignatureRequestRulesAndVisibilityPostgresTests(PostgresTestFixture fixture)
{
    private static readonly FixedTimeProvider Clock = new(ActionGuardScenarios.Now);
    private static readonly LabClock LabClock = new(Clock, TimeZoneInfo.Utc);
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    private static SignatureRequestService Requests(MicroLimsDbContext db) =>
        TestServiceFactory.SignatureRequests(db, Clock);

    private static SampleSummaryService SummaryService(MicroLimsDbContext db) =>
        TestServiceFactory.SampleSummary(db, Clock);

    private static ErpCorrectionService ErpCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock), new PermissionService(db),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock),
            new ErpDecisionPayloadBuilder(db, SummaryService(db), Clock), Clock);

    private static SampleCorrectionService SampleCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db, Clock),
            new AuditEventService(db, new DatabaseSequenceHelper(db), Clock),
            Clock,
            signatureRequests: Requests(db));

    private static AddLaboratoryService AddLab(MicroLimsDbContext db) =>
        TestServiceFactory.AddLaboratory(db, Clock);

    private static SampleCustomerService CustomerService(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), Requests(db));

    private sealed record TwoLabSapSeed(
        DocumentSection LabA,
        DocumentSection LabB,
        User HeadAB,
        User ReaderA,
        User ReaderB,
        User Approver,
        User Qa,
        int SampleId,
        int OrderAId,
        int OrderBId,
        string TestACode,
        string TestBCode,
        long OutboxMessageId);

    private async Task<TwoLabSapSeed> SeedTwoLabDecidedSapSampleAsync(bool unmapped = false)
    {
        var labA = await _scenarios.SectionAsync();
        var labB = await _scenarios.SectionAsync();
        var headAB = await _scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SamplesReceive, PermissionConstants.SamplesCorrect,
                PermissionConstants.IdentificationConfirm, PermissionConstants.TestWorkflowExecute],
            labA, labB);
        var readerA = await _scenarios.UserAsync(RoleType.Analyst, [PermissionConstants.SignaturesManage], labA);
        var readerB = await _scenarios.UserAsync(RoleType.Analyst, [PermissionConstants.SignaturesManage], labB);
        var approver = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], labA, labB);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], labA, labB);
        var testA = await _scenarios.TestDefinitionAsync(labA, WorkflowType.Measurement);
        var seed = await _scenarios.InTestingAsync(labA, testCode: testA);
        var testB = await _scenarios.TestDefinitionAsync(labB, WorkflowType.Measurement);
        var lot = TestData.Unique("LOT");

        await using var db = fixture.CreateDbContext(Clock);
        var item = new Item
        {
            Code = TestData.Unique("ITM"),
            Name = TestData.Unique("TwoLab"),
            Category = SampleCategory.FinishedProduct,
            IsActive = true
        };
        item.AssignedTests.Add(new SampleTest { TestCode = testA, DisplayName = testA });
        item.AssignedTests.Add(new SampleTest { TestCode = testB, DisplayName = testB });
        db.Items.Add(item);
        await db.SaveChangesAsync();

        var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
        sample.ItemId = item.Id;
        sample.InspectionLotNumber = lot;
        sample.Status = SampleStatus.Approved;
        sample.ApprovalDecision = ApprovalDecision.Approve;
        sample.ApprovedByUserId = approver.Id;
        sample.ApprovedAt = ActionGuardScenarios.Now;
        sample.ExpectedSample = new ExpectedSample
        {
            ItemId = item.Id,
            InspectionLotNumber = lot,
            Status = ExpectedSampleStatus.Received,
            SampleId = sample.Id,
            CreatedAtUtc = ActionGuardScenarios.Now
        };
        db.SampleSectionSignoffs.Add(new SampleSectionSignoff
        {
            SampleId = sample.Id, SectionId = labA.Id, Status = SectionSignoffStatus.Approved,
            ApprovedByUserId = approver.Id, ApprovedAt = ActionGuardScenarios.Now
        });
        var orderB = new TestOrder { SampleId = sample.Id, SectionId = labB.Id, TestCode = testB, Status = ApprovalStatus.Approved };
        db.TestOrders.Add(orderB);
        db.SampleSectionSignoffs.Add(new SampleSectionSignoff
        {
            SampleId = sample.Id, SectionId = labB.Id, Status = SectionSignoffStatus.Approved,
            ApprovedByUserId = approver.Id, ApprovedAt = ActionGuardScenarios.Now
        });

        var msg = new IntegrationOutboxMessage
        {
            Channel = IntegrationOutboxChannel.Erp,
            OrderingKey = lot,
            Type = "Results",
            SampleId = sample.Id,
            InspectionLotNumber = lot,
            MessageGuid = Guid.NewGuid(),
            PayloadJson = "{\"stale\":true}",
            Status = unmapped ? IntegrationOutboxStatus.Held : IntegrationOutboxStatus.Pending,
            HeldByUserId = null,
            HeldReason = unmapped ? "Missing ERP mapping" : null,
            CreatedAtUtc = ActionGuardScenarios.Now,
            NextAttemptAtUtc = ActionGuardScenarios.Now.AddDays(3650)
        };
        db.IntegrationOutboxMessages.Add(msg);
        await db.SaveChangesAsync();

        return new TwoLabSapSeed(labA, labB, headAB, readerA, readerB, approver, qa, sample.Id,
            seed.Orders[0].Id, orderB.Id, testA, testB, msg.Id);
    }

    // ---- Add laboratory outdated transition ----

    [PostgresFact]
    public async Task AddLaboratory_changed_test_list_stores_Outdated_and_restores_held_message()
    {
        var labA = await _scenarios.SectionAsync();
        var labB = await _scenarios.SectionAsync();
        var head = await _scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.SamplesReceive, PermissionConstants.SamplesCorrect], labA, labB);
        var qa = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], labA);
        var seed = await _scenarios.InTestingAsync(labA);
        var testB1 = await _scenarios.TestDefinitionAsync(labB, WorkflowType.Measurement);
        var testB2 = await _scenarios.TestDefinitionAsync(labB, WorkflowType.Measurement);
        var lot = TestData.Unique("LOT");
        int itemId;
        long msgId;

        await using (var db = fixture.CreateDbContext(Clock))
        {
            var item = new Item
            {
                Code = TestData.Unique("ITM"), Name = TestData.Unique("R6Item"),
                Category = SampleCategory.FinishedProduct, IsActive = true
            };
            item.AssignedTests.Add(new SampleTest { TestCode = testB1, DisplayName = testB1 });
            db.Items.Add(item);
            await db.SaveChangesAsync();
            itemId = item.Id;

            var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
            sample.ItemId = item.Id;
            sample.InspectionLotNumber = lot;
            sample.Status = SampleStatus.Approved;
            sample.ApprovalDecision = ApprovalDecision.Approve;
            sample.ExpectedSample = new ExpectedSample
            {
                ItemId = item.Id, InspectionLotNumber = lot, Status = ExpectedSampleStatus.Received,
                SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
            };
            var msg = new IntegrationOutboxMessage
            {
                Channel = IntegrationOutboxChannel.Erp, OrderingKey = lot, Type = "UsageDecision", SampleId = sample.Id,
                InspectionLotNumber = lot, MessageGuid = Guid.NewGuid(), PayloadJson = "{}",
                Status = IntegrationOutboxStatus.Pending, CreatedAtUtc = ActionGuardScenarios.Now,
                NextAttemptAtUtc = ActionGuardScenarios.Now.AddDays(3650)
            };
            db.IntegrationOutboxMessages.Add(msg);
            await db.SaveChangesAsync();
            msgId = msg.Id;
        }

        int reqId;
        uint reqVersion;
        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var outcome = await AddLab(actDb).AddAsync(seed.Sample.Id, labB.Id, head.Id, ActionGuardScenarios.Password, "Need micro", null);
            Assert.True(outcome.Waiting);
            reqId = outcome.Request!.Id;
            reqVersion = outcome.Request.Version;
        }

        await using (var changeDb = fixture.CreateDbContext(Clock))
        {
            changeDb.SampleTests.Add(new SampleTest { ItemId = itemId, TestCode = testB2, DisplayName = testB2 });
            await changeDb.SaveChangesAsync();
        }

        await using (var signDb = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() =>
                Requests(signDb).SignAsync(new SignRequestCommand(reqId, reqVersion, qa.Id, ActionGuardScenarios.Password, "Check")));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var persisted = await assertDb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == reqId);
        Assert.Equal(SignatureRequestStatus.Outdated, persisted.Status);
        var restored = await assertDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == msgId);
        Assert.Equal(IntegrationOutboxStatus.Pending, restored.Status);
        Assert.True(await assertDb.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.ActionCode == SignatureRequestService.OutdatedActionCode && a.EntityId == reqId.ToString()));
    }

    // ---- Sample signature trail scoping ----

    [PostgresFact]
    public async Task SignaturesOfSample_returns_only_sample_signed_requests_signatures()
    {
        var seedA = await SeedTwoLabDecidedSapSampleAsync();
        var seedB = await SeedTwoLabDecidedSapSampleAsync();

        int customerId;
        await using (var custDb = fixture.CreateDbContext(Clock))
        {
            var customer = new Customer { Code = TestData.Unique("CUS"), Name = TestData.Unique("Customer"), IsActive = true };
            custDb.Customers.Add(customer);
            await custDb.SaveChangesAsync();
            customerId = customer.Id;
        }

        int reqA;
        int reqB;
        int waitingA;
        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var rA = await CustomerService(actDb).ChangeAsync(seedA.SampleId, new ChangeSampleCustomerRequest(customerId, "Set customer"), seedA.HeadAB.Id, null);
            var rB = await SampleCorrection(actDb).VoidAsync(seedB.SampleId, "Void B", ActionGuardScenarios.Password, seedB.HeadAB.Id, null);
            reqA = rA.Request!.Id;
            reqB = rB.Request!.Id;
        }
        await using (var signDb = fixture.CreateDbContext(Clock))
        {
            var rBLoaded = await signDb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == reqB);
            await Requests(signDb).SignAsync(new SignRequestCommand(rBLoaded.Id, rBLoaded.Version, seedB.Qa.Id, ActionGuardScenarios.Password, "OK"));
        }
        await using (var waitDb = fixture.CreateDbContext(Clock))
        {
            var rWait = await SampleCorrection(waitDb).VoidAsync(seedA.SampleId, "Wait A", ActionGuardScenarios.Password, seedA.HeadAB.Id, null);
            waitingA = rWait.Request!.Id;
        }
        await using (var signADb = fixture.CreateDbContext(Clock))
        {
            var rALoaded = await signADb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == reqA);
            await Requests(signADb).SignAsync(new SignRequestCommand(rALoaded.Id, rALoaded.Version, seedA.Qa.Id, ActionGuardScenarios.Password, "OK A"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var sigIdsA = await assertDb.SignaturesOfSample(seedA.SampleId).AsNoTracking().Select(s => s.Id).ToListAsync();
        var signedAReq = await assertDb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == reqA);
        var signedBReq = await assertDb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == reqB);
        var waitAReq = await assertDb.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == waitingA);

        Assert.Contains(signedAReq.SecondSignatureId!.Value, sigIdsA);
        Assert.DoesNotContain(signedBReq.FirstSignatureId!.Value, sigIdsA);
        Assert.DoesNotContain(signedBReq.SecondSignatureId!.Value, sigIdsA);
        Assert.DoesNotContain(waitAReq.FirstSignatureId!.Value, sigIdsA);
    }

    // ---- Partial summary visibility for signed void ----

    [PostgresFact]
    public async Task Partial_summary_shows_both_signed_void_signatures_without_exposing_other_ErpCorrectionApproved()
    {
        var voidSeed = await SeedTwoLabDecidedSapSampleAsync();
        var custSeed = await SeedTwoLabDecidedSapSampleAsync();

        int customerId;
        await using (var custDb = fixture.CreateDbContext(Clock))
        {
            var customer = new Customer { Code = TestData.Unique("CUS"), Name = TestData.Unique("Customer"), IsActive = true };
            custDb.Customers.Add(customer);
            await custDb.SaveChangesAsync();
            customerId = customer.Id;
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var vr = await SampleCorrection(actDb).VoidAsync(voidSeed.SampleId, "Void both labs", ActionGuardScenarios.Password, voidSeed.HeadAB.Id, null);
            var signedVoid = await Requests(actDb).SignAsync(new SignRequestCommand(vr.Request!.Id, vr.Request.Version, voidSeed.Qa.Id, ActionGuardScenarios.Password, "Approved void"));
            Assert.Equal(SignatureRequestStatus.Signed, signedVoid.Status);

            var cr = await CustomerService(actDb).ChangeAsync(custSeed.SampleId, new ChangeSampleCustomerRequest(customerId, "Cust"), custSeed.HeadAB.Id, null);
            var signedCust = await Requests(actDb).SignAsync(new SignRequestCommand(cr.Request!.Id, cr.Request.Version, custSeed.Qa.Id, ActionGuardScenarios.Password, "Approved cust"));
            Assert.Equal(SignatureRequestStatus.Signed, signedCust.Status);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var voidSummary = await SummaryService(assertDb).GetSummaryAsync(voidSeed.SampleId, [voidSeed.LabA.Id]);
        Assert.Contains(voidSummary!.Signatures, s => s.Meaning == nameof(SignatureMeaning.SampleVoidRequested));
        Assert.Contains(voidSummary.Signatures, s => s.Meaning == nameof(SignatureMeaning.ErpCorrectionApproved));

        var custSummary = await SummaryService(assertDb).GetSummaryAsync(custSeed.SampleId, [custSeed.LabA.Id]);
        Assert.DoesNotContain(custSummary!.Signatures, s => s.Meaning == nameof(SignatureMeaning.ErpCorrectionApproved));
    }

    // ---- Monitoring signature trails ----

    [PostgresFact]
    public async Task GetTrailAsync_includes_signed_monitoring_request_signatures_for_occurrence_and_all_deviations()
    {
        var planYear = Random.Shared.Next(2050, 2099);
        int occId;
        int dev1Id;
        int dev2Id;
        var section = await _scenarios.SectionAsync();
        var approver1 = await _scenarios.UserAsync(RoleType.SectionHead,
            [PermissionConstants.MonitoringPlanView, PermissionConstants.MonitoringPlanManage, PermissionConstants.MonitoringPlanApprove], section);
        var approver2 = await _scenarios.UserAsync(RoleType.Qa,
            [PermissionConstants.MonitoringPlanView, PermissionConstants.MonitoringPlanApprove], section);

        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var rev = new MonitoringPlanRevision
            {
                Year = planYear, RevisionNumber = 1, Status = PlanRevisionStatus.Approved,
                EffectiveFrom = new DateOnly(planYear, 1, 1), GeneratedByUserId = approver1.Id,
                GeneratedAt = ActionGuardScenarios.Now
            };
            arrangeDb.MonitoringPlanRevisions.Add(rev);
            await arrangeDb.SaveChangesAsync();

            var room = new Room
            {
                Name = TestData.Unique("ROOM"),
                Department = new Department { Name = TestData.Unique("Dept") },
                GradeClassification = "A"
            };
            arrangeDb.Rooms.Add(room);
            await arrangeDb.SaveChangesAsync();

            var occ1 = new MonitoringOccurrence
            {
                CreatedByRevisionId = rev.Id, Category = MonitoringCategory.EnvironmentalMonitoring,
                TargetType = MonitoringTargetType.Room, RoomId = room.Id,
                PeriodKey = $"{planYear}-W01", WindowStart = new DateOnly(planYear, 1, 1),
                WindowEnd = new DateOnly(planYear, 1, 7), OriginalWindowEnd = new DateOnly(planYear, 1, 7)
            };
            var occ2 = new MonitoringOccurrence
            {
                CreatedByRevisionId = rev.Id, Category = MonitoringCategory.EnvironmentalMonitoring,
                TargetType = MonitoringTargetType.Room, RoomId = room.Id,
                PeriodKey = $"{planYear}-W02", WindowStart = new DateOnly(planYear, 1, 8),
                WindowEnd = new DateOnly(planYear, 1, 14), OriginalWindowEnd = new DateOnly(planYear, 1, 14)
            };
            arrangeDb.MonitoringOccurrences.AddRange(occ1, occ2);
            await arrangeDb.SaveChangesAsync();
            occId = occ1.Id;

            var d1 = new MonitoringDeviation
            {
                Number = TestData.Unique("MD1"), Kind = DeviationKind.MissedOccurrence, Status = DeviationStatus.Open,
                MonitoringOccurrenceId = occ1.Id, OpenedAt = ActionGuardScenarios.Now,
                DueDate = new DateOnly(planYear, 2, 1), Description = "Missed 1"
            };
            var d2 = new MonitoringDeviation
            {
                Number = TestData.Unique("MD2"), Kind = DeviationKind.MissedOccurrence, Status = DeviationStatus.Open,
                MonitoringOccurrenceId = occ2.Id, OpenedAt = ActionGuardScenarios.Now,
                DueDate = new DateOnly(planYear, 2, 1), Description = "Missed 2"
            };
            arrangeDb.MonitoringDeviations.AddRange(d1, d2);
            await arrangeDb.SaveChangesAsync();
            dev1Id = d1.Id;
            dev2Id = d2.Id;
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var status = new OccurrenceStatusService(actDb, LabClock);
            var occSvc = new MonitoringOccurrenceService(actDb, LabClock, status, new ElectronicSignatureService(actDb, Clock),
                new UserSectionScopeService(actDb), Requests(actDb));
            var newEnd = new DateOnly(planYear, 1, 10);
            while (newEnd.DayOfWeek is DayOfWeek.Friday or DayOfWeek.Saturday or DayOfWeek.Sunday)
                newEnd = newEnd.AddDays(1);
            var winReq = await occSvc.ChangeWindowAsync(occId,
                new ChangeWindowRequest(null, newEnd, "Extend window", ActionGuardScenarios.Password),
                approver1.Id, null);
            await Requests(actDb).SignAsync(new SignRequestCommand(winReq.Id, winReq.Version, approver2.Id, ActionGuardScenarios.Password, "OK window"));

            var devSvc = new MonitoringDeviationService(actDb, LabClock, status, Requests(actDb));
            var devReq = await devSvc.CloseAsync(
                new CloseDeviationsRequest([dev1Id, dev2Id], DeviationClosure.Justified, "Justified batch", ActionGuardScenarios.Password),
                approver1.Id, null);
            await Requests(actDb).SignAsync(new SignRequestCommand(devReq.Id, devReq.Version, approver2.Id, ActionGuardScenarios.Password, "OK batch"));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var sigSvc = new ElectronicSignatureService(assertDb, Clock);
        var occTrail = await sigSvc.GetTrailAsync(nameof(MonitoringOccurrence), occId);
        Assert.Contains(occTrail, s => s.Meaning == nameof(SignatureMeaning.MonitoringOccurrenceWindowChangeRequested));
        Assert.Contains(occTrail, s => s.Meaning == nameof(SignatureMeaning.MonitoringOccurrenceWindowChanged));

        var dev1Trail = await sigSvc.GetTrailAsync(nameof(MonitoringDeviation), dev1Id);
        var dev2Trail = await sigSvc.GetTrailAsync(nameof(MonitoringDeviation), dev2Id);
        Assert.Contains(dev1Trail, s => s.Meaning == nameof(SignatureMeaning.MonitoringDeviationClosureRequested));
        Assert.Contains(dev1Trail, s => s.Meaning == nameof(SignatureMeaning.MonitoringDeviationClosed));
        Assert.Contains(dev2Trail, s => s.Meaning == nameof(SignatureMeaning.MonitoringDeviationClosureRequested));
        Assert.Contains(dev2Trail, s => s.Meaning == nameof(SignatureMeaning.MonitoringDeviationClosed));
    }

    // ---- Held outbox release origin and waiting guard ----

    [PostgresFact]
    public async Task ReleaseHeldOutbox_refuses_while_request_waits_and_rebuilds_originally_config_held_message()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync(unmapped: true);

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var vr = await SampleCorrection(actDb).VoidAsync(seed.SampleId, "Void config-held", ActionGuardScenarios.Password, seed.HeadAB.Id, null);
            Assert.True(vr.Waiting);
        }

        await using (var relDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(relDb).ReleaseHeldOutboxMessageAsync(seed.OutboxMessageId, seed.Qa.Id, seed.Qa.Username,
                    ActionGuardScenarios.Password, "Try release while waiting"));
            Assert.Equal(MessageCodes.ErpOutboxReleaseWaitingRequestExists, ex.Code);
        }
        await using (var checkDb = fixture.CreateDbContext(Clock))
        {
            var m = await checkDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(x => x.Id == seed.OutboxMessageId);
            Assert.Equal(IntegrationOutboxStatus.Held, m.Status);
            Assert.Equal("{\"stale\": true}", m.PayloadJson);
        }

        int customerId;
        await using (var custDb = fixture.CreateDbContext(Clock))
        {
            var customer = new Customer { Code = TestData.Unique("CUS"), Name = TestData.Unique("Customer"), IsActive = true };
            custDb.Customers.Add(customer);
            await custDb.SaveChangesAsync();
            customerId = customer.Id;
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var cr = await CustomerService(actDb).ChangeAsync(seed.SampleId, new ChangeSampleCustomerRequest(customerId, "Cust"), seed.HeadAB.Id, null);
            await Requests(actDb).SignAsync(new SignRequestCommand(cr.Request!.Id, cr.Request.Version, seed.Qa.Id, ActionGuardScenarios.Password, "Approve cust"));
            var voidReq = await actDb.SignatureRequests.AsNoTracking()
                .SingleAsync(r => r.SampleId == seed.SampleId && r.Kind == SignatureRequestKind.SampleVoid);
            await Requests(actDb).WithdrawAsync(new RefuseOrWithdrawCommand(voidReq.Id, voidReq.Version, seed.HeadAB.Id, "Stop void"));
            var task = await actDb.ErpManualCorrectionTasks.AsNoTracking().SingleAsync(t => t.SampleId == seed.SampleId && t.ClosedAtUtc == null);
            await ErpCorrection(actDb).CloseManualCorrectionTaskAsync(task.Id, seed.Qa.Id, "Checked SAP");
        }

        await using (var unmappedDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                ErpCorrection(unmappedDb).ReleaseHeldOutboxMessageAsync(seed.OutboxMessageId, seed.Qa.Id, seed.Qa.Username,
                    ActionGuardScenarios.Password, "Try unmapped"));
            Assert.Equal(MessageCodes.ErpResultsNoMappedResults, ex.Code);
        }

        await _scenarios.AnalysisAsync(seed.OrderAId, seed.ReaderA);
        await using (var fixDb = fixture.CreateDbContext(Clock))
        {
            fixDb.ErpCharacteristicMappings.Add(new ErpCharacteristicMapping
            {
                TestCode = seed.TestACode, ParameterName = "Result", Characteristic = TestData.Unique("MIC"), IsActive = true
            });
            await fixDb.SaveChangesAsync();
        }
        await using (var okDb = fixture.CreateDbContext(Clock))
        {
            var released = await ErpCorrection(okDb).ReleaseHeldOutboxMessageAsync(seed.OutboxMessageId, seed.Qa.Id, seed.Qa.Username,
                ActionGuardScenarios.Password, "Release after mapping");
            Assert.True(released.PayloadRebuilt);
            Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
        }
        await using (var verifyDb = fixture.CreateDbContext(Clock))
        {
            var m = await verifyDb.IntegrationOutboxMessages.AsNoTracking().SingleAsync(x => x.Id == seed.OutboxMessageId);
            Assert.NotEqual("{\"stale\": true}", m.PayloadJson);
        }
    }

    // ---- Sending-at-hold message kept held after refusal remains releasable ----

    [PostgresFact]
    public async Task In_flight_message_kept_held_after_refusal_remains_releasable()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync();
        await using (var prepDb = fixture.CreateDbContext(Clock))
        {
            var m = await prepDb.IntegrationOutboxMessages.SingleAsync(x => x.Id == seed.OutboxMessageId);
            m.Status = IntegrationOutboxStatus.Sending;
            m.PickedUpByAgentCode = "agent-1";
            m.PickedUpAtUtc = ActionGuardScenarios.Now;
            await prepDb.SaveChangesAsync();
        }

        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            var vr = await SampleCorrection(actDb).VoidAsync(seed.SampleId, "Void in-flight", ActionGuardScenarios.Password, seed.HeadAB.Id, null);
            await Requests(actDb).RefuseAsync(new RefuseOrWithdrawCommand(vr.Request!.Id, vr.Request.Version, seed.Qa.Id, "Refused"));
        }

        await using (var relDb = fixture.CreateDbContext(Clock))
        {
            var released = await ErpCorrection(relDb).ReleaseHeldOutboxMessageAsync(seed.OutboxMessageId, seed.Qa.Id, seed.Qa.Username,
                ActionGuardScenarios.Password, "Verified not delivered");
            Assert.Equal(IntegrationOutboxStatus.Pending, released.Status);
            Assert.False(released.PayloadRebuilt);
        }
    }

    // ---- Identity replacement cross-laboratory privacy ----

    [PostgresFact]
    public async Task IdentificationReplacement_is_hidden_from_reader_of_another_laboratory()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync();
        int attemptId;
        int requestId;

        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var loc = new SampleLocation
            {
                SampleId = seed.SampleId, TestOrderId = seed.OrderBId, LocationType = LocationType.Room
            };
            arrangeDb.SampleLocations.Add(loc);
            await arrangeDb.SaveChangesAsync();

            var isolate = new Isolate
            {
                Number = TestData.Unique("ISO"), TestOrderId = seed.OrderBId, SampleLocationId = loc.Id,
                ColonyDescription = "White", PickedByUserId = seed.ReaderB.Id, PickedAtUtc = ActionGuardScenarios.Now
            };
            arrangeDb.Set<Isolate>().Add(isolate);
            await arrangeDb.SaveChangesAsync();
            var attempt = new IdentificationAttempt
            {
                IsolateId = isolate.Id, Method = IdentificationMethod.ManualKit, ReportedName = "Test sp",
                Status = IdentificationStatus.AwaitingConfirmation, AnalystChoice = IdentificationChoice.Accept,
                ChoiceReason = "Matches manual kit", ChosenByUserId = seed.ReaderB.Id,
                RecordedByUserId = seed.ReaderB.Id, RecordedAtUtc = ActionGuardScenarios.Now
            };
            arrangeDb.Set<IdentificationAttempt>().Add(attempt);
            await arrangeDb.SaveChangesAsync();
            attemptId = attempt.Id;

            var req = await Requests(arrangeDb).SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.IdentificationReplacement,
                EntityType: nameof(IdentificationAttempt), EntityId: attemptId,
                SampleId: seed.SampleId, SectionId: seed.LabB.Id, ExpectedVersion: attempt.Version,
                ProposedPayloadJson: "{\"IsolateId\":1,\"IsolateNumber\":\"ISO\",\"SectionId\":1,\"OldAttemptId\":1,\"OldIdentity\":\"Old\",\"NewAttemptId\":2,\"NewIdentity\":\"New\"}",
                SubjectSummary: "ISO", Reason: "Replace", RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: seed.HeadAB.Id,
                Targets: [new(nameof(Isolate), isolate.Id, isolate.Version)],
                FirstSignatureMeaning: SignatureMeaning.IdentificationReplacementRequested,
                RequesterPassword: ActionGuardScenarios.Password));
            requestId = req.Id;
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Requests(assertDb).GetByIdAsync(requestId, seed.ReaderA.Id));
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Requests(assertDb).EnsureCanReadAttemptTrailAsync(attemptId, seed.ReaderA.Id));
        Assert.Empty(await Requests(assertDb).ForRecordAsync(nameof(IdentificationAttempt), attemptId, seed.ReaderA.Id));
        Assert.Empty(await Requests(assertDb).ForRecordAsync(ReviewEntityTypes.Sample, seed.SampleId, seed.ReaderA.Id));

        var summaryA = await SummaryService(assertDb).GetSummaryAsync(seed.SampleId, [seed.LabA.Id]);
        Assert.Null(summaryA!.WaitingRequests);

        Assert.Equal(requestId, (await Requests(assertDb).GetByIdAsync(requestId, seed.ReaderB.Id)).Id);
        await Requests(assertDb).EnsureCanReadAttemptTrailAsync(attemptId, seed.ReaderB.Id);
        Assert.Equal(requestId, (await Requests(assertDb).GetByIdAsync(requestId, seed.Qa.Id)).Id);
        await Requests(assertDb).EnsureCanReadAttemptTrailAsync(attemptId, seed.Qa.Id);
        Assert.Single(await Requests(assertDb).ForRecordAsync(nameof(IdentificationAttempt), attemptId, seed.ReaderB.Id));
        var summaryB = await SummaryService(assertDb).GetSummaryAsync(seed.SampleId, [seed.LabB.Id]);
        Assert.NotNull(summaryB!.WaitingRequests);
        Assert.Single(summaryB.WaitingRequests!);
    }

    // ---- Change approval preview and signed sentence parity ----

    [PostgresFact]
    public async Task Identity_replacement_context_returns_requested_sentence_when_QA_required()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync();
        await using var db = fixture.CreateDbContext(Clock);
        var ctx = await IdentificationAcceptance.ReadReplacementContextAsync(db, seed.SampleId, seed.LabA.Id, default);
        Assert.True(ctx.QaApprovalRequired);
        Assert.Equal(nameof(SignatureMeaning.IdentificationReplacementRequested), ctx.SignatureMeaningCode);
        Assert.Equal(ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.IdentificationReplacementRequested)), ctx.SignatureMeaning);
    }

    [PostgresFact]
    public async Task Identity_replacement_context_handles_signed_not_decided_section_and_direct_non_sap()
    {
        var lab = await _scenarios.SectionAsync();
        var head = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.IdentificationConfirm], lab);
        var sapSeed = await _scenarios.InTestingAsync(lab);
        var plainSeed = await _scenarios.InTestingAsync(lab);

        await using (var arrangeDb = fixture.CreateDbContext(Clock))
        {
            var sig = new ElectronicSignature
            {
                EntityType = ReviewEntityTypes.Sample, EntityId = sapSeed.Sample.Id,
                UserId = head.Id, UserFullNameSnapshot = head.FullName, UsernameSnapshot = head.Username,
                RoleSnapshot = "SectionHead", MeaningOfSignature = SignatureMeaning.Reviewed,
                SignedAt = ActionGuardScenarios.Now
            };
            arrangeDb.ElectronicSignatures.Add(sig);
            await arrangeDb.SaveChangesAsync();

            var item = new Item
            {
                Code = TestData.Unique("ITM"), Name = TestData.Unique("SapId"),
                Category = SampleCategory.FinishedProduct, IsActive = true
            };
            arrangeDb.Items.Add(item);
            await arrangeDb.SaveChangesAsync();

            var sapSample = await arrangeDb.Samples.SingleAsync(s => s.Id == sapSeed.Sample.Id);
            sapSample.ItemId = item.Id;
            sapSample.ExpectedSample = new ExpectedSample
            {
                ItemId = item.Id, InspectionLotNumber = TestData.Unique("LOT"), Status = ExpectedSampleStatus.Received,
                SampleId = sapSample.Id, CreatedAtUtc = ActionGuardScenarios.Now
            };
            arrangeDb.SampleSectionSignoffs.Add(new SampleSectionSignoff
            {
                SampleId = sapSample.Id, SectionId = lab.Id, Status = SectionSignoffStatus.UnderApproval,
                ReviewSignatureId = sig.Id
            });

            var plainSig = new ElectronicSignature
            {
                EntityType = ReviewEntityTypes.Sample, EntityId = plainSeed.Sample.Id,
                UserId = head.Id, UserFullNameSnapshot = head.FullName, UsernameSnapshot = head.Username,
                RoleSnapshot = "SectionHead", MeaningOfSignature = SignatureMeaning.Reviewed,
                SignedAt = ActionGuardScenarios.Now
            };
            arrangeDb.ElectronicSignatures.Add(plainSig);
            await arrangeDb.SaveChangesAsync();
            arrangeDb.SampleSectionSignoffs.Add(new SampleSectionSignoff
            {
                SampleId = plainSeed.Sample.Id, SectionId = lab.Id, Status = SectionSignoffStatus.UnderApproval,
                ReviewSignatureId = plainSig.Id
            });
            await arrangeDb.SaveChangesAsync();
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var sapCtx = await IdentificationAcceptance.ReadReplacementContextAsync(assertDb, sapSeed.Sample.Id, lab.Id, default);
        Assert.True(sapCtx.SignatureRequired);
        Assert.True(sapCtx.QaApprovalRequired);
        Assert.Equal(ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.IdentificationReplacementRequested)), sapCtx.SignatureMeaning);

        var plainCtx = await IdentificationAcceptance.ReadReplacementContextAsync(assertDb, plainSeed.Sample.Id, lab.Id, default);
        Assert.True(plainCtx.SignatureRequired);
        Assert.False(plainCtx.QaApprovalRequired);
        Assert.Equal("I approve replacing the final identity of this isolate.", plainCtx.SignatureMeaning);
    }

    [PostgresFact]
    public async Task Change_approval_preview_and_mismatch_refusal_write_nothing_for_sample_kinds()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync();
        var labC = await _scenarios.SectionAsync();
        var testC = await _scenarios.TestDefinitionAsync(labC, WorkflowType.Measurement);
        int customerId;
        await using (var prepDb = fixture.CreateDbContext(Clock))
        {
            var sample = await prepDb.Samples.SingleAsync(s => s.Id == seed.SampleId);
            prepDb.SampleTests.Add(new SampleTest { ItemId = sample.ItemId!.Value, TestCode = testC, DisplayName = testC });
            var customer = new Customer { Code = TestData.Unique("CUS"), Name = TestData.Unique("CustR1"), IsActive = true };
            prepDb.Customers.Add(customer);
            await prepDb.SaveChangesAsync();
            customerId = customer.Id;
        }

        await using (var previewDb = fixture.CreateDbContext(Clock))
        {
            var voidPreview = await PostDecisionCorrectionGate.GetChangeApprovalPreviewAsync(
                previewDb, seed.SampleId, PostDecisionChangeKind.Void, null, default);
            Assert.True(voidPreview.QaRequired);
            Assert.Equal(nameof(SignatureMeaning.SampleVoidRequested), voidPreview.Meaning);
            Assert.Equal(ReportVocabulary.SignatureMeaning(nameof(SignatureMeaning.SampleVoidRequested)), voidPreview.MeaningText);

            var addLabPreview = await PostDecisionCorrectionGate.GetChangeApprovalPreviewAsync(
                previewDb, seed.SampleId, PostDecisionChangeKind.Reopen, null, default);
            Assert.True(addLabPreview.QaRequired);
            Assert.Equal(nameof(SignatureMeaning.LaboratoryAddedRequested), addLabPreview.Meaning);

            var custPreview = await PostDecisionCorrectionGate.GetChangeApprovalPreviewAsync(
                previewDb, seed.SampleId, PostDecisionChangeKind.CustomerChange, null, default);
            Assert.True(custPreview.QaRequired);
            Assert.Null(custPreview.Meaning);
            Assert.Null(custPreview.MeaningText);

            var idPreview = await PostDecisionCorrectionGate.GetChangeApprovalPreviewAsync(
                previewDb, seed.SampleId, PostDecisionChangeKind.IdentificationChange, seed.LabA.Id, default);
            Assert.True(idPreview.QaRequired);
            Assert.Equal(nameof(SignatureMeaning.IdentificationReplacementRequested), idPreview.Meaning);
        }

        // Void mismatch: caller saw direct SampleVoided but sample is decided SAP -> refused, writes nothing.
        await using (var voidDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                SampleCorrection(voidDb).VoidAsync(seed.SampleId, "Void mismatch", ActionGuardScenarios.Password,
                    seed.HeadAB.Id, null, expectedMeaning: nameof(SignatureMeaning.SampleVoided)));
            Assert.Equal(MessageCodes.SignatureRequestMeaningChanged, ex.Code);
        }

        // AddLaboratory mismatch: caller saw direct LaboratoryAdded -> refused, writes nothing.
        await using (var addDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                AddLab(addDb).AddAsync(seed.SampleId, labC.Id, seed.HeadAB.Id, ActionGuardScenarios.Password,
                    "Add lab mismatch", null, expectedMeaning: nameof(SignatureMeaning.LaboratoryAdded)));
            Assert.Equal(MessageCodes.SignatureRequestMeaningChanged, ex.Code);
        }

        // CustomerChange mismatch: caller saw qaRequired = false -> refused, writes nothing.
        await using (var custDb = fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                CustomerService(custDb).ChangeAsync(seed.SampleId,
                    new ChangeSampleCustomerRequest(customerId, "Cust mismatch", ExpectedQaRequired: false),
                    seed.HeadAB.Id, null));
            Assert.Equal(MessageCodes.SignatureRequestMeaningChanged, ex.Code);
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        Assert.False(await assertDb.SignatureRequests.AsNoTracking().AnyAsync(r => r.SampleId == seed.SampleId));
        var sampleAfter = await assertDb.Samples.AsNoTracking().SingleAsync(s => s.Id == seed.SampleId);
        Assert.Equal(SampleStatus.Approved, sampleAfter.Status);
        Assert.Null(sampleAfter.CustomerId);
    }

    // ---- S1: context sentence equals recorded meaning text in both QA-required and direct cases ----

    [PostgresFact]
    public async Task Identity_replacement_context_sentence_matches_recorded_meaning_for_both_QA_and_direct_paths()
    {
        var idSetup = new IdentificationPostgresSetup(fixture);

        async Task<(int AttemptId, uint IsolateVersion, uint AttemptVersion, uint SampleVersion, int SampleId, int SectionId, User Head)> SeedReplacementAsync(bool sapLinked)
        {
            var lab = await _scenarios.SectionAsync();
            var analyst = await _scenarios.UserAsync(RoleType.Analyst, [PermissionConstants.TestWorkflowExecute], lab);
            var head = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.IdentificationConfirm, PermissionConstants.TestWorkflowExecute], lab);
            var approver = await _scenarios.UserAsync(RoleType.Qa, [PermissionConstants.ErpApproveCorrection], lab);
            var seed = await _scenarios.InTestingAsync(lab);
            var order = seed.Orders[0];

            await using var db = fixture.CreateDbContext(Clock);
            var item = new Item { Code = TestData.Unique("ITM"), Name = TestData.Unique("IdS1"), Category = SampleCategory.FinishedProduct, IsActive = true };
            db.Items.Add(item);
            await db.SaveChangesAsync();

            var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
            sample.ItemId = item.Id;
            sample.Status = SampleStatus.Approved;
            sample.ApprovalDecision = ApprovalDecision.Approve;
            sample.ApprovedByUserId = approver.Id;
            sample.ApprovedAt = ActionGuardScenarios.Now;
            if (sapLinked)
            {
                sample.InspectionLotNumber = TestData.Unique("LOT");
                sample.ExpectedSample = new ExpectedSample
                {
                    ItemId = item.Id, InspectionLotNumber = sample.InspectionLotNumber,
                    Status = ExpectedSampleStatus.Received, SampleId = sample.Id, CreatedAtUtc = ActionGuardScenarios.Now
                };
            }

            var loc = new SampleLocation { SampleId = sample.Id, TestOrderId = order.Id, LocationType = LocationType.Room };
            db.SampleLocations.Add(loc);
            await db.SaveChangesAsync();

            var isolate = new Isolate
            {
                Number = TestData.Unique("ISO"), TestOrderId = order.Id, SampleLocationId = loc.Id,
                ColonyDescription = "White", PickedByUserId = analyst.Id, PickedAtUtc = ActionGuardScenarios.Now
            };
            db.Set<Isolate>().Add(isolate);
            await db.SaveChangesAsync();

            var org = new Organism { ScientificName = TestData.Unique("Bacillus"), Genus = "Bacillus" };
            db.Organisms.Add(org);
            await db.SaveChangesAsync();

            var oldAttempt = new IdentificationAttempt
            {
                IsolateId = isolate.Id, Method = IdentificationMethod.ManualKit, ReportedName = "Old",
                OrganismId = org.Id, Status = IdentificationStatus.Accepted, AnalystChoice = IdentificationChoice.Accept,
                ChoiceReason = "Initial", ChosenByUserId = analyst.Id, RecordedByUserId = analyst.Id,
                RecordedAtUtc = ActionGuardScenarios.Now
            };
            db.Set<IdentificationAttempt>().Add(oldAttempt);
            await db.SaveChangesAsync();

            isolate.FinalAttemptId = oldAttempt.Id;
            var newAttempt = new IdentificationAttempt
            {
                IsolateId = isolate.Id, Method = IdentificationMethod.ManualKit, ReportedName = "New",
                OrganismId = org.Id, Status = IdentificationStatus.AwaitingConfirmation, AnalystChoice = IdentificationChoice.Accept,
                ChoiceReason = "Newer kit", ChosenByUserId = analyst.Id, RecordedByUserId = analyst.Id,
                RecordedAtUtc = ActionGuardScenarios.Now
            };
            db.Set<IdentificationAttempt>().Add(newAttempt);
            await db.SaveChangesAsync();

            return (newAttempt.Id, isolate.Version, newAttempt.Version, sample.Version, sample.Id, lab.Id, head);
        }

        // Case 1: QA required (decided SAP sample)
        var sap = await SeedReplacementAsync(sapLinked: true);
        IdentityReplacementContext sapCtx;
        await using (var readDb = fixture.CreateDbContext(Clock))
            sapCtx = await IdentificationAcceptance.ReadReplacementContextAsync(readDb, sap.SampleId, sap.SectionId, default);
        Assert.True(sapCtx.QaApprovalRequired);

        ConfirmIdentificationOutcome sapOutcome;
        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            sapOutcome = await idSetup.Acceptance(actDb).ConfirmAsync(sap.AttemptId, sap.IsolateVersion,
                new ConfirmIdentificationRequest(true, ActionGuardScenarios.Password, null, sap.AttemptVersion,
                    new IdentityReplacement(sap.Head.Username, ActionGuardScenarios.Password, "Replace on SAP", sap.SampleVersion),
                    sapCtx.SignatureMeaningCode),
                sap.Head.Id);
        }
        Assert.True(sapOutcome.Waiting);
        Assert.Equal(sapCtx.SignatureMeaning, sapOutcome.Request!.FirstSignature!.MeaningText);

        // Case 2: Direct (decided non-SAP sample)
        var direct = await SeedReplacementAsync(sapLinked: false);
        IdentityReplacementContext directCtx;
        await using (var readDb = fixture.CreateDbContext(Clock))
            directCtx = await IdentificationAcceptance.ReadReplacementContextAsync(readDb, direct.SampleId, direct.SectionId, default);
        Assert.False(directCtx.QaApprovalRequired);

        ConfirmIdentificationOutcome directOutcome;
        await using (var actDb = fixture.CreateDbContext(Clock))
        {
            directOutcome = await idSetup.Acceptance(actDb).ConfirmAsync(direct.AttemptId, direct.IsolateVersion,
                new ConfirmIdentificationRequest(true, ActionGuardScenarios.Password, null, direct.AttemptVersion,
                    new IdentityReplacement(direct.Head.Username, ActionGuardScenarios.Password, "Replace direct", direct.SampleVersion),
                    directCtx.SignatureMeaningCode),
                direct.Head.Id);
        }
        Assert.False(directOutcome.Waiting);

        await using var assertDb2 = fixture.CreateDbContext(Clock);
        var trail = await new ElectronicSignatureService(assertDb2, Clock).GetTrailAsync(nameof(IdentificationAttempt), direct.AttemptId);
        var recorded = Assert.Single(trail);
        Assert.Equal(directCtx.SignatureMeaning, ReportVocabulary.RecordedSignatureMeaning(recorded.Meaning, recorded.Comment));
    }

    // ---- S13 & S14: GetChangeApproval permission parity and sample-order section check ----

    [PostgresFact]
    public async Task Change_approval_endpoint_matches_submit_permissions_and_rejects_foreign_section()
    {
        var seed = await SeedTwoLabDecidedSapSampleAsync();
        var foreignLab = await _scenarios.SectionAsync();
        var receiverNoLab = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.SamplesReceive], foreignLab);
        var correctorNoLab = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.SamplesCorrect], foreignLab);
        var idConfirmer = await _scenarios.UserAsync(RoleType.SectionHead, [PermissionConstants.IdentificationConfirm], seed.LabA, foreignLab);

        static MicroLIMS.API.Controllers.SampleController MakeController(MicroLimsDbContext db, int userId)
        {
            var ctrl = new MicroLIMS.API.Controllers.SampleController(
                null!, null!, null!, new UserSectionScopeService(db), null!, null!, null!, null!);
            ctrl.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext
            {
                HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext
                {
                    User = new System.Security.Claims.ClaimsPrincipal(
                        new System.Security.Claims.ClaimsIdentity(
                            [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, userId.ToString())],
                            "test"))
                }
            };
            return ctrl;
        }

        // S13: Reopen (AddLaboratory) receiver without the sample's lab CAN read the preview (CONF-062).
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var res = await MakeController(db, receiverNoLab.Id).GetChangeApproval(
                seed.SampleId, PostDecisionChangeKind.Reopen, null, new PermissionService(db), Requests(db));
            Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(res);
        }

        // S13: Void and CustomerChange require sample access (same as their submit endpoints).
        await using (var db = fixture.CreateDbContext(Clock))
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                MakeController(db, correctorNoLab.Id).GetChangeApproval(
                    seed.SampleId, PostDecisionChangeKind.Void, null, new PermissionService(db), Requests(db)));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                MakeController(db, correctorNoLab.Id).GetChangeApproval(
                    seed.SampleId, PostDecisionChangeKind.CustomerChange, null, new PermissionService(db), Requests(db)));
        }

        // S14: IdentificationChange rejects a sectionId that does not belong to an order of that sample.
        await using (var db = fixture.CreateDbContext(Clock))
        {
            var foreignRes = await MakeController(db, idConfirmer.Id).GetChangeApproval(
                seed.SampleId, PostDecisionChangeKind.IdentificationChange, foreignLab.Id, new PermissionService(db), Requests(db));
            Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundObjectResult>(foreignRes);

            var ownRes = await MakeController(db, idConfirmer.Id).GetChangeApproval(
                seed.SampleId, PostDecisionChangeKind.IdentificationChange, seed.LabA.Id, new PermissionService(db), Requests(db));
            Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(ownRes);

            var missingRes = await MakeController(db, idConfirmer.Id).GetChangeApproval(
                seed.SampleId, PostDecisionChangeKind.IdentificationChange, null, new PermissionService(db), Requests(db));
            Assert.IsType<Microsoft.AspNetCore.Mvc.BadRequestObjectResult>(missingRes);
        }
    }

    // ---- S6: server search, pageSize clamping, and matching totals on visible requests only ----

    [PostgresFact]
    public async Task ListAsync_filters_visible_requests_by_subject_summary_clamps_page_size_and_reports_totals()
    {
        var token = TestData.Unique("SRCH");
        var seed1 = await SeedTwoLabDecidedSapSampleAsync();
        var seed2 = await SeedTwoLabDecidedSapSampleAsync();
        var seed3 = await SeedTwoLabDecidedSapSampleAsync();
        var outsiderLab = await _scenarios.SectionAsync();
        var outsider = await _scenarios.UserAsync(RoleType.Analyst, [PermissionConstants.SignaturesManage], outsiderLab);

        await using (var db = fixture.CreateDbContext(Clock))
        {
            await Requests(db).SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleVoid, EntityType: ReviewEntityTypes.Sample, EntityId: seed1.SampleId,
                SampleId: seed1.SampleId, SectionId: null, ExpectedVersion: 1, ProposedPayloadJson: "{}",
                SubjectSummary: $"{token}-ALPHA-1", Reason: "R1", RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: seed1.HeadAB.Id, Targets: [], FirstSignatureMeaning: null, RequesterPassword: null));
            await Requests(db).SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleVoid, EntityType: ReviewEntityTypes.Sample, EntityId: seed2.SampleId,
                SampleId: seed2.SampleId, SectionId: null, ExpectedVersion: 1, ProposedPayloadJson: "{}",
                SubjectSummary: $"{token}-ALPHA-2", Reason: "R2", RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: seed1.HeadAB.Id, Targets: [], FirstSignatureMeaning: null, RequesterPassword: null));
            await Requests(db).SubmitAsync(new SubmitSignatureRequestCommand(
                Kind: SignatureRequestKind.SampleVoid, EntityType: ReviewEntityTypes.Sample, EntityId: seed3.SampleId,
                SampleId: seed3.SampleId, SectionId: null, ExpectedVersion: 1, ProposedPayloadJson: "{}",
                SubjectSummary: $"{token}-BETA-3", Reason: "R3", RequiredPermission: PermissionConstants.ErpApproveCorrection,
                RequesterUserId: seed1.HeadAB.Id, Targets: [], FirstSignatureMeaning: null, RequesterPassword: null));
        }

        await using var assertDb = fixture.CreateDbContext(Clock);
        var svc = Requests(assertDb);

        // Case-insensitive search across pages returns exact TotalCount.
        var page1 = await svc.ListAsync(seed1.HeadAB.Id, SignatureRequestStatus.Waiting, page: 1, pageSize: 1, search: $"{token.ToLowerInvariant()}-alpha");
        Assert.Equal(2, page1.TotalCount);
        Assert.Single(page1.Items);
        Assert.Equal($"{token}-ALPHA-2", page1.Items[0].SubjectSummary);

        var page2 = await svc.ListAsync(seed1.HeadAB.Id, SignatureRequestStatus.Waiting, page: 2, pageSize: 1, search: $"{token}-ALPHA");
        Assert.Equal(2, page2.TotalCount);
        Assert.Single(page2.Items);
        Assert.Equal($"{token}-ALPHA-1", page2.Items[0].SubjectSummary);

        // PageSize is clamped to Paging.MaxPageSize (100).
        var clamped = await svc.ListAsync(seed1.HeadAB.Id, SignatureRequestStatus.Waiting, page: 1, pageSize: 500, search: token);
        Assert.Equal(Paging.MaxPageSize, clamped.PageSize);
        Assert.Equal(3, clamped.TotalCount);
        Assert.Equal(3, clamped.Items.Count);

        // Outsider who is neither requester nor eligible signer sees zero results even with exact search term.
        var hidden = await svc.ListAsync(outsider.Id, SignatureRequestStatus.Waiting, page: 1, pageSize: 25, search: token);
        Assert.Equal(0, hidden.TotalCount);
        Assert.Empty(hidden.Items);
    }
}
