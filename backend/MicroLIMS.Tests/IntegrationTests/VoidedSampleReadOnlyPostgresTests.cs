using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.Retention;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Npgsql;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G88: a voided sample is read only. The same write is run on an open sample (it works) and on the same sample once
// voided through the real void (it is refused with Sample.ClosedForChanges and leaves nothing behind).
[Collection("PostgresDatabaseCollection")]
public class VoidedSampleReadOnlyPostgresTests(PostgresTestFixture fixture)
{
    private readonly ActionGuardScenarios _scenarios = new(fixture);

    private sealed record World(DocumentSection Section, User Head, User Analyst, int SampleId, int OrderA, int OrderB,
        int LocationId, int ResultId, string GroupCode, int ReadingId, int StepId, int MaterialId);

    private async Task<World> ArrangeAsync(SampleStatus status = SampleStatus.InTesting)
    {
        var section = await _scenarios.SectionAsync();
        var head = await _scenarios.HeadAsync(section);
        var analyst = await _scenarios.AnalystAsync(section);
        var seed = await _scenarios.SampleAsync(section, status, ApprovalStatus.InProgress, WorkflowStep.Running, orders: 2);
        var groupCode = $"OOS-G88-{Guid.NewGuid():N}"[..20];
        await using var db = fixture.CreateDbContext();
        var location = new SampleLocation { SampleId = seed.Sample.Id, TestOrderId = seed.Orders[0].Id, LocationType = LocationType.Room, CFUResult = 3 };
        var result = new Result
        {
            TestOrderId = seed.Orders[0].Id, RawValue = "7", Type = ResultType.GrowthNoGrowth,
            EnteredAt = ActionGuardScenarios.Now.AddHours(-1), EnteredByUserId = head.Id,
        };
        var reading = new CountTestReading { TestOrderId = seed.Orders[0].Id, PlateReadings = "3", DilutionFactor = 1, ReportedResult = "3", EnteredByUserId = head.Id, EnteredAt = ActionGuardScenarios.Now };
        var material = new Material { SectionId = section.Id, MaterialName = "Confirmatory plate", BatchNumber = Guid.NewGuid().ToString("N")[..8] };
        var step = new WorkflowStepResult
        {
            TestOrderId = seed.Orders[0].Id, StepName = "Confirmatory Plating", StepType = StepType.ConfirmatoryPlating, SubmittedByUserId = head.Id,
            Incubation = new Incubation { TestOrderId = seed.Orders[0].Id, StepNumber = 1, StepName = "Confirmatory Plating" },
        };
        db.AddRange(location, result, reading, material, step);
        var sample = await db.Samples.SingleAsync(s => s.Id == seed.Sample.Id);
        sample.OosGroupCode = groupCode;
        await db.SaveChangesAsync();
        return new(section, head, analyst, seed.Sample.Id, seed.Orders[0].Id, seed.Orders[1].Id, location.Id, result.Id, groupCode, reading.Id, step.Id, material.Id);
    }

    private async Task VoidAsync(World w)
    {
        await using var db = fixture.CreateDbContext();
        await TestServiceFactory.SampleCorrection(db).VoidAsync(w.SampleId, "Received in error", ActionGuardScenarios.Password, w.Head.Id, null);
    }

    private static ElectronicSignature Signature(World w, string entityType, int entityId) => new()
    {
        UserId = w.Head.Id, UserFullNameSnapshot = w.Head.FullName, UsernameSnapshot = w.Head.Username, RoleSnapshot = nameof(RoleType.SectionHead),
        MeaningOfSignature = SignatureMeaning.Reviewed, EntityType = entityType, EntityId = entityId, SignedAt = ActionGuardScenarios.Now,
    };

    // One write per family named in the decision. Each runs on a fresh context and saves.
    private static readonly (string Family, Func<MicroLimsDbContext, World, Task> Write)[] Families =
    [
        ("sample data", async (db, w) => (await db.Samples.SingleAsync(s => s.Id == w.SampleId)).CertificateRemarks = "edited"),
        ("add a test", (db, w) => { db.TestOrders.Add(new TestOrder { SampleId = w.SampleId, SectionId = w.Section.Id, TestCode = "ADDED", Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting }); return Task.CompletedTask; }),
        ("assignment", async (db, w) => (await db.TestOrders.SingleAsync(o => o.Id == w.OrderB)).AssignedAnalystId = w.Analyst.Id),
        ("preparation", (db, w) => { db.SamplePreparations.Add(new SamplePreparation { SampleId = w.SampleId, Amount = 1, Technique = "PourPlate", PreparedByUserId = w.Head.Id, PreparedAt = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("result", async (db, w) => (await db.Results.SingleAsync(r => r.Id == w.ResultId)).RawValue = "9"),
        ("reading", (db, w) => { db.CountTestReadings.Add(new CountTestReading { TestOrderId = w.OrderA, PlateReadings = "1,2", DilutionFactor = 1, ReportedResult = "2", EnteredByUserId = w.Head.Id, EnteredAt = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("location", async (db, w) => (await db.SampleLocations.SingleAsync(l => l.Id == w.LocationId)).CFUResult = 4),
        ("isolate", (db, w) => { db.Set<Isolate>().Add(new Isolate { Number = $"ISO-{Guid.NewGuid():N}"[..14], TestOrderId = w.OrderA, SampleLocationId = w.LocationId, ColonyDescription = "white", PickedByUserId = w.Head.Id, PickedAtUtc = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("document", (db, w) => { db.SampleDocuments.Add(new SampleDocument { SampleId = w.SampleId, DocumentType = SampleDocumentType.Other, OriginalFileName = "a.pdf", StorageKey = "k", FileExtension = ".pdf", ContentType = "application/pdf", ContentSha256 = "00", UploadedByUserId = w.Head.Id, UploadedAt = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("review tick", (db, w) => { db.ReviewExceptionTicks.Add(new ReviewExceptionTick { SampleId = w.SampleId, SectionId = w.Section.Id, Key = new string('a', 64), ReviewerUserId = w.Head.Id, TickedAtUtc = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("section sign-off", (db, w) => { db.SampleSectionSignoffs.Add(new SampleSectionSignoff { SampleId = w.SampleId, SectionId = w.Section.Id, Status = SectionSignoffStatus.UnderReview }); return Task.CompletedTask; }),
        ("signature on the sample", (db, w) => { db.ElectronicSignatures.Add(Signature(w, ReviewEntityTypes.Sample, w.SampleId)); return Task.CompletedTask; }),
        ("signature on a test", (db, w) => { db.ElectronicSignatures.Add(Signature(w, "TestOrder", w.OrderA)); return Task.CompletedTask; }),
        ("review event", (db, w) => { db.ReviewWorkflowEvents.Add(new ReviewWorkflowEvent { EntityType = ReviewEntityTypes.Sample, EntityId = w.SampleId, EventType = ReviewWorkflowEventType.ReviewCompleted, PerformedByUserId = w.Head.Id, PerformedByNameSnapshot = "n", Timestamp = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("investigation", (db, w) => { db.OosInvestigations.Add(Investigation(w, $"OOS-N-{Guid.NewGuid():N}"[..16], OosInvestigationStatus.PhaseOne)); return Task.CompletedTask; }),
        ("investigation document", (db, w) => { db.OosInvestigationDocuments.Add(new OosInvestigationDocument { OosGroupCode = w.GroupCode, OriginalFileName = "a.pdf", StorageKey = "k", FileExtension = ".pdf", ContentType = "application/pdf", ContentSha256 = "00", UploadedByUserId = w.Head.Id, UploadedAt = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        // A photo and a plate that name their test or step but no location: the route through the location alone misses them.
        ("photo of a reading, no location", (db, w) => { db.EvidencePhotos.Add(Photo(w, p => p.CountTestReadingId = w.ReadingId)); return Task.CompletedTask; }),
        ("photo of a step, no location", (db, w) => { db.EvidencePhotos.Add(Photo(w, p => p.WorkflowStepResultId = w.StepId)); return Task.CompletedTask; }),
        ("photo with a pending target, test only", (db, w) => { db.EvidencePhotos.Add(Photo(w, p => p.PendingTargetKey = $"pending-{Guid.NewGuid():N}")); return Task.CompletedTask; }),
        ("product confirmatory plate, no location", (db, w) => { db.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation { WorkflowStepResultId = w.StepId, MaterialId = w.MaterialId, MediumIndex = 0, Observation = GrowthObservation.GrowthConforming, RecordedByUserId = w.Head.Id, RecordedAtUtc = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("expected sample (ERP)", (db, w) => { db.ExpectedSamples.Add(new MicroLIMS.Domain.Entities.Erp.ExpectedSample { Item = new Item { Code = $"I-{Guid.NewGuid():N}"[..14], Name = $"g88-{Guid.NewGuid():N}", Category = SampleCategory.FinishedProduct }, InspectionLotNumber = $"L-{Guid.NewGuid():N}"[..14], Origin = "SAP", BatchNumber = $"B-{Guid.NewGuid():N}"[..12], Plant = "P1", SampleId = w.SampleId, CreatedAtUtc = ActionGuardScenarios.Now }); return Task.CompletedTask; }),
        ("ERP correction task", (db, w) => { db.ErpManualCorrectionTasks.Add(new MicroLIMS.Domain.Entities.Erp.ErpManualCorrectionTask { SampleId = w.SampleId, InspectionLotNumber = "L1", CreatedAtUtc = ActionGuardScenarios.Now, CreatedByUserId = w.Head.Id, Reason = "r" }); return Task.CompletedTask; }),
        ("register a retained sample", (db, w) => { db.RetainedSamples.Add(Retained(w)); return Task.CompletedTask; }),
    ];

    private static EvidencePhoto Photo(World w, Action<EvidencePhoto> target)
    {
        var photo = new EvidencePhoto
        {
            TestOrderId = w.OrderA, OriginalStorageKey = "o", DisplayStorageKey = "d", ThumbStorageKey = "t", Sha256 = new string('a', 64),
            SizeBytes = 1, ContentType = "image/jpeg", UploadedByUserId = w.Head.Id, UploadedAtUtc = ActionGuardScenarios.Now,
        };
        target(photo);
        return photo;
    }

    private static OosInvestigation Investigation(World w, string number, OosInvestigationStatus status) => new()
    {
        Number = number, Kind = OosInvestigationKind.Oos, Status = status, SampleId = w.SampleId, SectionId = w.Section.Id,
        OpenedAtUtc = ActionGuardScenarios.Now, OpenedByUserId = w.Head.Id, TemplateSnapshotJson = "{}",
    };

    private static RetainedSample Retained(World w) => new()
    {
        Number = $"RS-{Guid.NewGuid():N}"[..14], SampleId = w.SampleId, SectionId = w.Section.Id, InitialQuantity = 5, RemainingQuantity = 5,
        Unit = "g", Status = RetainedSampleStatus.InStorage, CreatedByUserId = w.Head.Id, CreatedAtUtc = ActionGuardScenarios.Now,
    };

    // Runs every family and reports all that fail, so one broken family does not hide the others.
    private static async Task EachFamilyAsync(Func<(string Family, Func<MicroLimsDbContext, World, Task> Write), Task> body)
    {
        var failures = new List<string>();
        foreach (var family in Families)
        {
            try { await body(family); }
            catch (Exception ex) { failures.Add($"{family.Family}: {ex.GetType().Name}: {ex.Message.Split('\n')[0]} {ex.InnerException?.Message.Split('\n')[0]}"); }
        }
        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }

    [PostgresFact]
    public async Task Every_family_of_writes_works_on_an_open_sample()
    {
        await EachFamilyAsync(async family =>
        {
            var w = await ArrangeAsync();
            await using (var act = fixture.CreateDbContext())
            {
                act.CurrentUserId = w.Head.Id;
                await family.Write(act, w);
                Assert.True(await act.SaveChangesAsync() > 0);
            }
        });
    }

    [PostgresFact]
    public async Task Every_family_of_writes_is_refused_on_a_voided_sample_and_writes_nothing()
    {
        await EachFamilyAsync(async family =>
        {
            var w = await ArrangeAsync();
            await VoidAsync(w);
            var before = await SnapshotAsync(w);

            await using (var act = fixture.CreateDbContext())
            {
                act.CurrentUserId = w.Head.Id;
                await family.Write(act, w);
                var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync());
                Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
            }

            Assert.Equal(before, await SnapshotAsync(w));
        });
    }

    private async Task<string> SnapshotAsync(World w)
    {
        await using var db = fixture.CreateDbContext();
        return JsonSerializer.Serialize(new
        {
            Sample = await db.Samples.AsNoTracking().Where(s => s.Id == w.SampleId).ToListAsync(),
            Orders = await db.TestOrders.AsNoTracking().Where(o => o.SampleId == w.SampleId).OrderBy(o => o.Id).ToListAsync(),
            Results = await db.Results.IgnoreQueryFilters().AsNoTracking().Where(r => r.TestOrderId == w.OrderA).ToListAsync(),
            Locations = await db.SampleLocations.AsNoTracking().Where(l => l.SampleId == w.SampleId).ToListAsync(),
            Audit = await db.AuditLogs.AsNoTracking().CountAsync(a => a.SampleId == w.SampleId),
            Signatures = await db.ElectronicSignatures.AsNoTracking().CountAsync(s => s.EntityId == w.SampleId || s.EntityId == w.OrderA),
            Events = await db.ReviewWorkflowEvents.AsNoTracking().CountAsync(e => e.EntityId == w.SampleId),
            Documents = await db.SampleDocuments.AsNoTracking().CountAsync(d => d.SampleId == w.SampleId),
            Investigations = await db.OosInvestigations.AsNoTracking().CountAsync(i => i.SampleId == w.SampleId),
            Retained = await db.RetainedSamples.AsNoTracking().CountAsync(r => r.SampleId == w.SampleId),
            Photos = await db.EvidencePhotos.AsNoTracking().CountAsync(p => p.TestOrderId == w.OrderA),
            Plates = await db.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => p.WorkflowStepResultId == w.StepId),
        });
    }

    [PostgresFact]
    public async Task The_void_works_from_every_status_it_works_from_today_with_signature_audit_and_events()
    {
        var statuses = new[]
        {
            SampleStatus.Received, SampleStatus.InTesting, SampleStatus.UnderReview, SampleStatus.UnderApproval,
            SampleStatus.Approved, SampleStatus.Rejected, SampleStatus.Cancelled,
        };
        await PostgresCases.RunAsync(statuses, async status =>
        {
            var w = await ArrangeAsync(status);
            await VoidAsync(w);

            await using var verify = fixture.CreateDbContext();
            var sample = await verify.Samples.AsNoTracking().SingleAsync(s => s.Id == w.SampleId);
            Assert.Equal(SampleStatus.Voided, sample.Status);
            Assert.All(await verify.TestOrders.AsNoTracking().Where(o => o.SampleId == w.SampleId).ToListAsync(),
                o => Assert.Equal(ApprovalStatus.Voided, o.Status));
            var signature = await verify.ElectronicSignatures.AsNoTracking()
                .SingleAsync(s => s.EntityType == ReviewEntityTypes.Sample && s.EntityId == w.SampleId && s.MeaningOfSignature == SignatureMeaning.SampleVoided);
            Assert.Equal(w.Head.Id, signature.UserId);
            Assert.True(await verify.ReviewWorkflowEvents.AsNoTracking()
                .AnyAsync(e => e.EntityId == w.SampleId && e.EventType == ReviewWorkflowEventType.SampleVoided));
            var audit = await verify.AuditLogs.AsNoTracking().Where(a => a.SampleId == w.SampleId && a.Action == SampleCorrectionService.VoidedActionCode).ToListAsync();
            Assert.Equal(w.Head.Id, Assert.Single(audit).UserId);
        });
    }

    [PostgresFact]
    public async Task A_sample_with_an_open_investigation_cannot_be_voided_and_the_reason_is_shown_before_signing()
    {
        var w = await ArrangeAsync();
        var number = $"OOS-V-{Guid.NewGuid():N}"[..16];
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.OosInvestigations.Add(Investigation(w, number, OosInvestigationStatus.PhaseTwo));
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext())
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.SampleCorrection(act).VoidAsync(w.SampleId, "Received in error", ActionGuardScenarios.Password, w.Head.Id, null));
            Assert.Equal(MessageCodes.OosInvestigationOpen, refused.Code);
        }

        await using (var verify = fixture.CreateDbContext())
        {
            Assert.Equal(SampleStatus.InTesting, await verify.Samples.AsNoTracking().Where(s => s.Id == w.SampleId).Select(s => s.Status).SingleAsync());
            Assert.False(await verify.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityId == w.SampleId && s.MeaningOfSignature == SignatureMeaning.SampleVoided));
            Assert.Empty(await verify.AuditLogs.AsNoTracking().Where(a => a.SampleId == w.SampleId && a.Action == SampleCorrectionService.VoidedActionCode).ToListAsync());
        }

        await using (var availability = fixture.CreateDbContext())
        {
            var check = await SampleCorrectionService.CheckVoidAsync(availability, await availability.Samples.AsNoTracking().SingleAsync(s => s.Id == w.SampleId));
            Assert.False(check.Allowed);
            Assert.Equal(MessageCodes.OosInvestigationOpen, check.Code);
            Assert.Equal(number, check.Params!["number"]);
        }
    }

    [PostgresFact]
    public async Task After_the_investigation_is_concluded_the_void_works_and_the_investigation_and_its_document_are_read_only()
    {
        var w = await ArrangeAsync();
        var number = $"OOS-C-{Guid.NewGuid():N}"[..16];
        int investigationId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var investigation = Investigation(w, number, OosInvestigationStatus.Concluded);
            investigation.Conclusion = OosConclusion.Invalidated;
            investigation.ConcludedAtUtc = ActionGuardScenarios.Now;
            investigation.ConcludedByUserId = w.Head.Id;
            arrange.OosInvestigations.Add(investigation);
            arrange.OosInvestigationDocuments.Add(new OosInvestigationDocument
            {
                OosGroupCode = number, OriginalFileName = "a.pdf", StorageKey = "k", FileExtension = ".pdf", ContentType = "application/pdf",
                ContentSha256 = "00", UploadedByUserId = w.Head.Id, UploadedAt = ActionGuardScenarios.Now,
            });
            await arrange.SaveChangesAsync();
            investigationId = investigation.Id;
        }

        await VoidAsync(w);

        await using (var act = fixture.CreateDbContext())
        {
            (await act.OosInvestigations.SingleAsync(i => i.Id == investigationId)).ConclusionSummary = "edited after the void";
            Assert.Equal(MessageCodes.SampleClosedForChanges, (await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync())).Code);
        }

        await using (var act = fixture.CreateDbContext())
        {
            (await act.OosInvestigationDocuments.SingleAsync(d => d.OosGroupCode == number)).Status = MaterialDocumentStatus.Voided;
            Assert.Equal(MessageCodes.SampleClosedForChanges, (await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync())).Code);
        }

        await using var verify = fixture.CreateDbContext();
        Assert.Null((await verify.OosInvestigations.AsNoTracking().SingleAsync(i => i.Id == investigationId)).ConclusionSummary);
        Assert.Equal(MaterialDocumentStatus.Current, (await verify.OosInvestigationDocuments.AsNoTracking().SingleAsync(d => d.OosGroupCode == number)).Status);
    }

    [PostgresFact]
    public async Task A_document_of_a_chain_with_a_live_sample_can_still_change()
    {
        var voided = await ArrangeAsync();
        var live = await ArrangeAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            (await arrange.Samples.SingleAsync(s => s.Id == live.SampleId)).OosGroupCode = voided.GroupCode;
            await arrange.SaveChangesAsync();
        }
        await VoidAsync(voided);

        await using var act = fixture.CreateDbContext();
        act.OosInvestigationDocuments.Add(new OosInvestigationDocument
        {
            OosGroupCode = voided.GroupCode, OriginalFileName = "a.pdf", StorageKey = "k", FileExtension = ".pdf", ContentType = "application/pdf",
            ContentSha256 = "00", UploadedByUserId = live.Head.Id, UploadedAt = ActionGuardScenarios.Now,
        });
        Assert.True(await act.SaveChangesAsync() > 0);
    }

    [PostgresFact]
    public async Task Custody_and_disposal_of_the_retained_sample_still_work_after_the_void_but_a_new_one_cannot_be_registered()
    {
        var w = await RetentionDisposalScenario.SeedAsync(fixture);
        var sampleId = await w.AddSampleAsync(fixture);
        var retained = await w.RegisterAsync(fixture, sampleId);
        var otherSampleId = await w.AddSampleAsync(fixture);

        await using (var voidDb = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            await TestServiceFactory.SampleCorrection(voidDb).VoidAsync(sampleId, "Received in error", RetentionDisposalScenario.Password, w.Head, null);
        await using (var voidDb = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            await TestServiceFactory.SampleCorrection(voidDb).VoidAsync(otherSampleId, "Received in error", RetentionDisposalScenario.Password, w.Head, null);

        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
        {
            var detail = await TestServiceFactory.Custody(act, RetentionDisposalScenario.Time)
                .WithdrawAsync(retained.Id, new(2, "Checked by QA"), retained.Version, w.Head);
            Assert.Equal(3, detail.Summary.RemainingQuantity);
        }

        DisposalRequestDetailDto draft;
        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            draft = await RetentionDisposalScenario.Disposal(act).CreateAsync(new(w.Section, [retained.Id]), w.Head);
        DisposalRequestDetailDto requested;
        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            requested = await RetentionDisposalScenario.Disposal(act).RequestAsync(draft.Summary.Id, new(RetentionDisposalScenario.Password, "Scheduled"), draft.Summary.Version, w.Head);
        DisposalRequestDetailDto approved;
        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            approved = await RetentionDisposalScenario.Disposal(act).ApproveAsync(requested.Summary.Id, new(RetentionDisposalScenario.Password, "Reviewed"), requested.Summary.Version, w.Qa);
        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
        {
            var closed = await RetentionDisposalScenario.Disposal(act).DisposeItemAsync(approved.Summary.Id, new("Incineration", RetainedSampleId: retained.Id), approved.Summary.Version, w.Head);
            Assert.Equal(DisposalRequestStatus.Closed, closed.Summary.Status);
        }

        await using (var verify = fixture.CreateDbContext())
            Assert.Equal(RetainedSampleStatus.Disposed, await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == retained.Id).Select(r => r.Status).SingleAsync());

        await using var register = fixture.CreateDbContext(RetentionDisposalScenario.Time);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            TestServiceFactory.RetainedSample(register, RetentionDisposalScenario.Time).RegisterManualAsync(new(otherSampleId, 5, "g"), w.Head));
        Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        await using var verifyNone = fixture.CreateDbContext();
        Assert.False(await verifyNone.RetainedSamples.AsNoTracking().AnyAsync(r => r.SampleId == otherSampleId));
    }

    [PostgresFact]
    public async Task A_write_waiting_for_the_void_is_refused_when_the_void_commits()
    {
        var w = await ArrangeAsync();
        await using var act = fixture.CreateDbContext();
        act.CurrentUserId = w.Head.Id;
        var order = await act.TestOrders.SingleAsync(o => o.Id == w.OrderB);
        var save = async () =>
        {
            // The step holds the test's row lock like the recorders do, then saves; the sample is voided meanwhile.
            await using var tx = await act.Database.BeginTransactionAsync();
            await MicroLIMS.Application.Helpers.TestOrderLocks.LockOrdersAsync(act, [w.OrderB]);
            order.AssignedAnalystId = w.Analyst.Id;
            await act.SaveChangesAsync();
            await tx.CommitAsync();
        };

        var refused = await ClosedTestRace.RefusedWhileVoidingSampleAsync(fixture, w.SampleId, w.OrderB, act, save);
        Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        await using var verify = fixture.CreateDbContext();
        Assert.Null(await verify.TestOrders.AsNoTracking().Where(o => o.Id == w.OrderB).Select(o => o.AssignedAnalystId).SingleAsync());
    }

    [PostgresFact]
    public async Task Action_availability_gives_the_reason_for_a_voided_sample()
    {
        var w = await ArrangeAsync();
        await VoidAsync(w);
        await using var db = fixture.CreateDbContext();
        var sample = await db.Samples.AsNoTracking().Include(s => s.TestOrders).SingleAsync(s => s.Id == w.SampleId);
        var scope = new UserSectionScopeService(db);
        var time = new FixedTimeProvider(new DateTimeOffset(ActionGuardScenarios.Now));
        var assign = await new SampleAssignmentService(db, TestServiceFactory.TestingWorkspace(db), scope, time).CheckAssignAsync(sample, w.Head.Id);
        Assert.False(assign.Allowed);
        Assert.Equal(MessageCodes.SampleClosedForChanges, assign.Code);

        var take = await new TestSelfAssignmentService(db, scope, time).CheckTakeAsync(w.OrderA, w.Analyst.Id);
        Assert.False(take.Allowed);
        Assert.Equal(MessageCodes.SampleClosedForChanges, take.Code);

        var customer = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            new MicroLIMS.Application.Services.PublicApi.SampleCustomerService(db, scope, TestServiceFactory.PostDecisionCorrectionGate(db))
                .ChangeAsync(w.SampleId, new(null, "Wrong customer"), w.Head.Id, null));
        Assert.Equal(MessageCodes.SampleClosedForChanges, customer.Code);
    }

    // ---- Round 1 ----------------------------------------------------------------------------------------------

    // Holds the test locks of the sample like a recorder does, starts the real void (it takes its locks, then waits for the
    // recorder), and runs the step while the void is in progress. Then the recorder lets go and the void must finish.
    private async Task<T> WhileVoidWaitsAsync<T>(World w, Func<MicroLimsDbContext, Task<T>> step)
    {
        await using var holder = fixture.CreateDbContext();
        holder.CurrentUserId = w.Head.Id;
        await using var tx = await holder.Database.BeginTransactionAsync();
        await MicroLIMS.Application.Helpers.TestOrderLocks.LockSampleOrdersAsync(holder, w.SampleId);

        await using var voidDb = fixture.CreateDbContext();
        await voidDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)voidDb.Database.GetDbConnection()).ProcessID;
        var running = Task.Run(async () => await TestServiceFactory.SampleCorrection(voidDb)
            .VoidAsync(w.SampleId, "Received in error", ActionGuardScenarios.Password, w.Head.Id, null));
        await WaitUntilWaitingOnALockAsync(pid, running);

        T result;
        try { result = await step(holder); }
        finally
        {
            if (holder.Database.CurrentTransaction is not null) await holder.Database.CurrentTransaction.RollbackAsync();
        }

        await running.WaitAsync(TimeSpan.FromSeconds(60));
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(SampleStatus.Voided, await verify.Samples.AsNoTracking().Where(s => s.Id == w.SampleId).Select(s => s.Status).SingleAsync());
        return result;
    }

    private async Task WaitUntilWaitingOnALockAsync(int pid, Task running)
    {
        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (true)
        {
            await using var db = fixture.CreateDbContext();
            var waiting = await db.Database.SqlQuery<long>(
                $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync() > 0;
            if (waiting) return;
            Assert.False(running.IsCompleted, "The void finished without waiting for the recorder.");
            Assert.True(DateTime.UtcNow < deadline, "The void never waited on a lock.");
            await Task.Delay(20);
        }
    }

    [PostgresFact]
    public async Task A_document_added_while_the_void_is_in_progress_is_refused_at_once_and_the_void_finishes()
    {
        var w = await ArrangeAsync();
        var refused = await WhileVoidWaitsAsync(w, async _ =>
        {
            await using var act = fixture.CreateDbContext();
            act.CurrentUserId = w.Head.Id;
            await Families.Single(f => f.Family == "document").Write(act, w);
            return await Assert.ThrowsAnyAsync<Exception>(() => act.SaveChangesAsync().WaitAsync(TimeSpan.FromSeconds(10)));
        });
        Assert.Equal(MessageCodes.SampleBeingVoided, ((ICodedMessage)refused).Code);
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(0, await verify.SampleDocuments.AsNoTracking().CountAsync(d => d.SampleId == w.SampleId));
    }

    [PostgresFact]
    public async Task An_investigation_cannot_be_opened_while_the_void_is_in_progress()
    {
        var w = await ArrangeAsync();
        var refused = await WhileVoidWaitsAsync(w, async _ =>
        {
            await using var act = fixture.CreateDbContext();
            act.CurrentUserId = w.Head.Id;
            await Families.Single(f => f.Family == "investigation").Write(act, w);
            return await Assert.ThrowsAnyAsync<Exception>(() => act.SaveChangesAsync().WaitAsync(TimeSpan.FromSeconds(10)));
        });
        Assert.Equal(MessageCodes.SampleBeingVoided, ((ICodedMessage)refused).Code);
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(0, await verify.OosInvestigations.AsNoTracking().CountAsync(i => i.SampleId == w.SampleId));
    }

    [PostgresFact]
    public async Task A_recorder_that_holds_the_test_lock_and_writes_a_row_of_the_sample_is_refused_and_does_not_deadlock_the_void()
    {
        var w = await ArrangeAsync();
        var refused = await WhileVoidWaitsAsync(w, async holder =>
        {
            holder.TestOrders.Local.Clear();
            (await holder.TestOrders.SingleAsync(o => o.Id == w.OrderB)).AssignedAnalystId = w.Analyst.Id;
            await Families.Single(f => f.Family == "document").Write(holder, w);
            return await Assert.ThrowsAnyAsync<Exception>(() => holder.SaveChangesAsync().WaitAsync(TimeSpan.FromSeconds(20)));
        });
        Assert.IsNotType<PostgresException>(refused);
        Assert.Equal(MessageCodes.SampleBeingVoided, ((ICodedMessage)refused).Code);
        await using var verify = fixture.CreateDbContext();
        Assert.Null(await verify.TestOrders.AsNoTracking().Where(o => o.Id == w.OrderB).Select(o => o.AssignedAnalystId).SingleAsync());
    }

    [PostgresFact]
    public async Task A_customer_change_racing_the_void_is_refused_and_changes_nothing()
    {
        var w = await ArrangeAsync();
        var refused = await WhileVoidWaitsAsync(w, async holder =>
        {
            await using var db = fixture.CreateDbContext();
            var scope = new UserSectionScopeService(db);
            var change = Task.Run(async () => await Assert.ThrowsAnyAsync<Exception>(() =>
                new MicroLIMS.Application.Services.PublicApi.SampleCustomerService(db, scope, TestServiceFactory.PostDecisionCorrectionGate(db))
                    .ChangeAsync(w.SampleId, new(null, "Wrong customer"), w.Head.Id, null)));
            await Task.Delay(500);
            await holder.Database.CurrentTransaction!.RollbackAsync(); // the recorder lets go: the void goes on and commits
            return await change.WaitAsync(TimeSpan.FromSeconds(60));
        });
        Assert.Contains(((ICodedMessage)refused).Code, new[] { MessageCodes.SampleClosedForChanges, MessageCodes.SampleBeingVoided });
    }

    [PostgresFact]
    public async Task A_recorder_that_saved_before_the_void_started_finishes_first_and_both_writes_stay()
    {
        var w = await ArrangeAsync();
        await using var holder = fixture.CreateDbContext();
        holder.CurrentUserId = w.Head.Id;
        await using var tx = await holder.Database.BeginTransactionAsync();
        await MicroLIMS.Application.Helpers.TestOrderLocks.LockSampleOrdersAsync(holder, w.SampleId);
        (await holder.TestOrders.SingleAsync(o => o.Id == w.OrderB)).AssignedAnalystId = w.Analyst.Id;
        await Families.Single(f => f.Family == "document").Write(holder, w);
        await holder.SaveChangesAsync();

        await using var voidDb = fixture.CreateDbContext();
        await voidDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)voidDb.Database.GetDbConnection()).ProcessID;
        var running = Task.Run(async () => await TestServiceFactory.SampleCorrection(voidDb)
            .VoidAsync(w.SampleId, "Received in error", ActionGuardScenarios.Password, w.Head.Id, null));
        await WaitUntilWaitingOnALockAsync(pid, running);
        await tx.CommitAsync();
        await running.WaitAsync(TimeSpan.FromSeconds(60));

        await using var verify = fixture.CreateDbContext();
        Assert.Equal(w.Analyst.Id, await verify.TestOrders.AsNoTracking().Where(o => o.Id == w.OrderB).Select(o => o.AssignedAnalystId).SingleAsync());
        Assert.Equal(1, await verify.SampleDocuments.AsNoTracking().CountAsync(d => d.SampleId == w.SampleId));
        Assert.Equal(SampleStatus.Voided, await verify.Samples.AsNoTracking().Where(x => x.Id == w.SampleId).Select(x => x.Status).SingleAsync());
    }

    [PostgresFact]
    public async Task Writes_to_a_cancelled_sample_still_work_as_before()
    {
        await EachFamilyAsync(async family =>
        {
            var w = await ArrangeAsync(SampleStatus.Cancelled);
            await using var act = fixture.CreateDbContext();
            act.CurrentUserId = w.Head.Id;
            await family.Write(act, w);
            Assert.True(await act.SaveChangesAsync() > 0);
        });
    }

    // B3: a code that is an investigation number is decided by that investigation's own sample.
    [PostgresFact]
    public async Task A_document_of_a_voided_samples_investigation_is_refused_although_a_live_retest_shares_the_number()
    {
        var w = await ArrangeAsync();
        var live = await ArrangeAsync();
        var number = $"OOS-R-{Guid.NewGuid():N}"[..16];
        await using (var arrange = fixture.CreateDbContext())
        {
            var investigation = Investigation(w, number, OosInvestigationStatus.Concluded);
            investigation.Conclusion = OosConclusion.Invalidated;
            investigation.ConcludedAtUtc = ActionGuardScenarios.Now;
            investigation.ConcludedByUserId = w.Head.Id;
            arrange.OosInvestigations.Add(investigation);
            (await arrange.Samples.SingleAsync(x => x.Id == live.SampleId)).OosGroupCode = number;
            await arrange.SaveChangesAsync();
        }
        await VoidAsync(w);

        await using var act = fixture.CreateDbContext();
        act.OosInvestigationDocuments.Add(Document(number, w));
        Assert.Equal(MessageCodes.SampleClosedForChanges, (await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync())).Code);
    }

    [PostgresFact]
    public async Task One_voided_group_among_several_codes_in_one_save_refuses_the_whole_save()
    {
        var voided = await ArrangeAsync();
        var live = await ArrangeAsync();
        await VoidAsync(voided);

        await using var act = fixture.CreateDbContext();
        act.OosInvestigationDocuments.Add(Document(live.GroupCode, live));
        act.OosInvestigationDocuments.Add(Document(voided.GroupCode, voided));
        Assert.Equal(MessageCodes.SampleClosedForChanges, (await Assert.ThrowsAsync<BusinessRuleException>(() => act.SaveChangesAsync())).Code);
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(0, await verify.OosInvestigationDocuments.AsNoTracking().CountAsync(d => d.OosGroupCode == live.GroupCode));
    }

    private static OosInvestigationDocument Document(string code, World w) => new()
    {
        OosGroupCode = code, OriginalFileName = "a.pdf", StorageKey = "k", FileExtension = ".pdf", ContentType = "application/pdf",
        ContentSha256 = "00", UploadedByUserId = w.Head.Id, UploadedAt = ActionGuardScenarios.Now,
    };

    // B4: one voided sample must not stop the result backfill for the others.
    [PostgresFact]
    public async Task The_result_backfill_leaves_out_a_voided_sample_and_still_projects_the_live_ones()
    {
        var voided = await ArrangeAsync();
        var live = await ArrangeAsync();
        await VoidAsync(voided);

        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = live.Head.Id;
            var service = new ResultProjectionService(act, Microsoft.Extensions.Logging.Abstractions.NullLogger<ResultProjectionService>.Instance);
            await service.BackfillAsync();
        }

        await using var verify = fixture.CreateDbContext();
        Assert.True(await verify.ResultRecords.AsNoTracking().AnyAsync(r => r.SampleId == live.SampleId && r.SourceTable == "CountTestReading" && r.SourceId == live.ReadingId),
            "The live sample was not projected.");
        Assert.False(await verify.ResultRecords.AsNoTracking().AnyAsync(r => r.SampleId == voided.SampleId && r.SourceTable == "CountTestReading" && r.SourceId == voided.ReadingId));
    }

    // S2: taking an item out of a draft disposal request is a storage action and stays possible.
    [PostgresFact]
    public async Task An_item_of_a_voided_sample_can_be_taken_out_of_a_draft_disposal_request()
    {
        var w = await RetentionDisposalScenario.SeedAsync(fixture);
        var sampleId = await w.AddSampleAsync(fixture);
        var retained = await w.RegisterAsync(fixture, sampleId);
        DisposalRequestDetailDto draft;
        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            draft = await RetentionDisposalScenario.Disposal(act).CreateAsync(new(w.Section, [retained.Id]), w.Head);
        await using (var voidDb = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            await TestServiceFactory.SampleCorrection(voidDb).VoidAsync(sampleId, "Received in error", RetentionDisposalScenario.Password, w.Head, null);

        await using (var act = fixture.CreateDbContext(RetentionDisposalScenario.Time))
            await RetentionDisposalScenario.Disposal(act).RemoveItemAsync(draft.Summary.Id, retained.Id, draft.Summary.Version, w.Head);

        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.DisposalRequestItems.AsNoTracking().AnyAsync(i => i.RequestId == draft.Summary.Id));
        Assert.Equal(RetainedSampleStatus.InStorage, await verify.RetainedSamples.AsNoTracking().Where(r => r.Id == retained.Id).Select(r => r.Status).SingleAsync());
    }

    [PostgresFact]
    public async Task The_availability_list_of_a_sample_with_an_open_investigation_says_why_it_cannot_be_voided()
    {
        var w = await ArrangeAsync();
        var number = $"OOS-A-{Guid.NewGuid():N}"[..16];
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.OosInvestigations.Add(Investigation(w, number, OosInvestigationStatus.PhaseOne));
            await arrange.SaveChangesAsync();
        }

        await using var db = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(db);
        var time = new FixedTimeProvider(new DateTimeOffset(ActionGuardScenarios.Now));
        var documents = new DocumentAuthorizationService(db);
        var service = new ActionAvailabilityService(db, scope, TestServiceFactory.SampleReview(db), TestServiceFactory.SampleApproval(db),
            new SampleAssignmentService(db, TestServiceFactory.TestingWorkspace(db), scope, time), new TestSelfAssignmentService(db, scope, time),
            TestServiceFactory.MediaRelease(db),
            new DocumentApprovalService(db, new AuditEventService(db, fixture.CreateSequenceHelper(db)), documents, new ElectronicSignatureService(db)), documents);
        var listed = await service.ForSampleAsync(w.SampleId, null, w.Head.Id);

        var voidAction = Assert.Single(listed!, a => a.Action == GatedActions.SampleVoid);
        Assert.False(voidAction.Allowed);
        Assert.Equal(MessageCodes.OosInvestigationOpen, voidAction.ReasonCode);
        Assert.Equal(number, voidAction.ReasonParams!["number"]);
    }

    [PostgresFact]
    public async Task A_user_outside_the_section_is_not_told_that_the_sample_is_closed()
    {
        var w = await ArrangeAsync();
        await VoidAsync(w);
        var other = await _scenarios.SectionAsync();
        var outsider = await _scenarios.AnalystAsync(other);
        await using var db = fixture.CreateDbContext();
        var scope = new UserSectionScopeService(db);
        var time = new FixedTimeProvider(new DateTimeOffset(ActionGuardScenarios.Now));

        var take = await new TestSelfAssignmentService(db, scope, time).CheckTakeAsync(w.OrderA, outsider.Id);

        Assert.False(take.Allowed);
        Assert.Equal(MessageCodes.TestNotInYourSection, take.Code);
    }

    [PostgresFact]
    public async Task Work_named_by_test_order_is_refused_for_a_voided_sample_before_anything_else_happens()
    {
        var voided = await ArrangeAsync();
        var live = await ArrangeAsync();
        await VoidAsync(voided);

        await using var db = fixture.CreateDbContext();
        await ClosedSampleGuard.EnsureOrdersNotVoidedAsync(db, [live.OrderA, live.OrderB], default);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ClosedSampleGuard.EnsureOrdersNotVoidedAsync(db, [live.OrderA, voided.OrderB], default));
        Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
    }

    // User decision (G88): a retest sample stays un-voidable while the investigation it belongs to is open.
    [PostgresFact]
    [Trait("Requirement", "FS-OOS-007")]
    public async Task A_retest_sample_of_an_open_investigation_cannot_be_voided()
    {
        var origin = await ArrangeAsync();
        var retest = await ArrangeAsync();
        var number = $"OOS-R-{Guid.NewGuid():N}"[..16];
        await using (var arrange = fixture.CreateDbContext())
        {
            var investigation = Investigation(origin, number, OosInvestigationStatus.PhaseTwo);
            arrange.OosInvestigations.Add(investigation);
            await arrange.SaveChangesAsync();
            var plan = new OosRetestPlan
            {
                InvestigationId = investigation.Id, Revision = 1, Source = OosRetestSource.NewSample, RetestCount = 1,
                TestOrderIdsJson = $"[{origin.OrderA}]", AnalystUserIdsJson = $"[{origin.Head.Id}]", JudgingRule = "AllMustPass",
                SignedAtUtc = ActionGuardScenarios.Now, SignedByUserId = origin.Head.Id
            };
            arrange.OosRetestPlans.Add(plan);
            await arrange.SaveChangesAsync();
            arrange.OosRetestPlanSamples.Add(new OosRetestPlanSample { PlanId = plan.Id, SampleId = retest.SampleId });
            await arrange.SaveChangesAsync();
        }

        await using (var act = fixture.CreateDbContext())
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                TestServiceFactory.SampleCorrection(act).VoidAsync(retest.SampleId, "Received in error", ActionGuardScenarios.Password, retest.Head.Id, null));
            Assert.Equal(MessageCodes.OosInvestigationOpen, refused.Code);
        }
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(SampleStatus.InTesting, await verify.Samples.AsNoTracking().Where(s => s.Id == retest.SampleId).Select(s => s.Status).SingleAsync());
    }

    // User decision (G88): a deviation, CAPA or complaint may still be linked to a voided sample.
    [PostgresFact]
    [Trait("Requirement", "FS-RCV-010")]
    public async Task A_quality_record_can_still_be_linked_to_a_voided_sample()
    {
        var w = await ArrangeAsync();
        int recordId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var record = new QualityRecord
            {
                Number = $"QR-{Guid.NewGuid():N}"[..14], Type = QualityRecordType.Complaint, Title = "Complaint", Description = "about a voided sample",
                RaisedByUserId = w.Head.Id, RaisedAtUtc = ActionGuardScenarios.Now
            };
            arrange.QualityRecords.Add(record);
            await arrange.SaveChangesAsync();
            recordId = record.Id;
        }
        await VoidAsync(w);

        await using (var act = fixture.CreateDbContext())
        {
            act.QualityRecordLinks.Add(new QualityRecordLink
            {
                RecordId = recordId, TargetType = QualityLinkTargetType.Sample, TargetId = w.SampleId,
                AddedByUserId = w.Head.Id, AddedAtUtc = ActionGuardScenarios.Now
            });
            await act.SaveChangesAsync();
        }
        await using var verify = fixture.CreateDbContext();
        Assert.True(await verify.QualityRecordLinks.AsNoTracking().AnyAsync(l => l.RecordId == recordId && l.TargetId == w.SampleId));
        Assert.Equal(SampleStatus.Voided, await verify.Samples.AsNoTracking().Where(s => s.Id == w.SampleId).Select(s => s.Status).SingleAsync());
    }

    // Holds the writer's statement that takes the shared advisory lock, until the test lets it go.
    private sealed class HoldAtTheLock : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
    {
        public readonly TaskCompletionSource Reached = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Release = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
            System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("pg_try_advisory_xact_lock_shared", StringComparison.Ordinal))
            {
                Reached.TrySetResult();
                await Task.WhenAny(Release.Task, Task.Delay(TimeSpan.FromSeconds(120), cancellationToken));
            }
            return result;
        }
    }

    // The condition that closes the race: the sample's status is read AFTER the lock is taken. The writer is held just
    // before its lock; a real void runs to its end meanwhile; the writer then goes on and must see the void.
    [PostgresFact]
    [Trait("Requirement", "FS-RCV-010")]
    public async Task A_writer_held_just_before_its_lock_while_a_void_commits_is_refused_and_saves_nothing()
    {
        var w = await ArrangeAsync();
        var gate = new HoldAtTheLock();
        await using var warm = fixture.CreateDbContext(gate);
        _ = warm.Model;

        var writer = Task.Run(async () =>
        {
            await using var db = fixture.CreateDbContext(gate);
            db.SamplePreparations.Add(new SamplePreparation
            {
                SampleId = w.SampleId, Amount = 1, Technique = "PourPlate", PreparedByUserId = w.Head.Id, PreparedAt = ActionGuardScenarios.Now
            });
            await db.SaveChangesAsync();
        });
        await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(60));

        await VoidAsync(w);
        gate.Release.TrySetResult();

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => writer);
        Assert.Equal(MessageCodes.SampleClosedForChanges, refused.Code);
        await using var verify = fixture.CreateDbContext();
        Assert.False(await verify.SamplePreparations.AsNoTracking().AnyAsync(x => x.SampleId == w.SampleId));
        Assert.Equal(SampleStatus.Voided, await verify.Samples.AsNoTracking().Where(x => x.Id == w.SampleId).Select(x => x.Status).SingleAsync());
    }
}
