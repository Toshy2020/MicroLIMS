using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

// Per-section review/approval on a sample tested by two laboratory
// sections (Microbiology + Finished Product): each section is reviewed and
// approved by its own people, and Sample.Status is rolled up from both.
public class MultiSectionReviewApprovalTests
{
    private const string Password = "Correct-Horse-1!";

    private static MicroLimsDbContext NewDb()
    {
        var options = new DbContextOptionsBuilder<MicroLimsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new MicroLimsDbContext(options);
    }

    private sealed record World(
        Sample Sample, int Micro, int Fp,
        TestOrder MicroTamc, TestOrder MicroTymc, TestOrder FpAssay,
        int ReviewerMicro, int ReviewerFp, int HeadMicro, int HeadFp, int Admin);

    private static async Task<int> SeedUserAsync(MicroLimsDbContext db, int id, RoleType type, int departmentId, int? sectionId)
    {
        var role = new Role { Type = type, Name = type.ToString() };
        db.Roles.Add(role);
        await db.SaveChangesAsync();
        if (type == RoleType.Reviewer)
        {
            var reviewPerm = await db.Permissions.FirstOrDefaultAsync(p => p.Code == PermissionConstants.SamplesReview);
            if (reviewPerm is null)
            {
                reviewPerm = new Permission { Code = PermissionConstants.SamplesReview, Description = PermissionConstants.SamplesReview };
                db.Permissions.Add(reviewPerm);
                await db.SaveChangesAsync();
            }
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = reviewPerm.Id });
        }
        db.Users.Add(new User { Id = id, FullName = $"User {id}", Username = $"user{id}", RoleId = role.Id, PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password) });
        if (type != RoleType.SystemAdministrator)
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = id, DepartmentId = departmentId, SectionId = sectionId });
        await db.SaveChangesAsync();
        return id;
    }

    // Both sections' tests finished (Ready); the sample is still InTesting.
    private static async Task<World> SeedAsync(MicroLimsDbContext db, bool fpReady = true)
    {
        var micro = TestServiceFactory.EnsureMicroSection(db);
        var fp = new DocumentSection { Name = "Finished Product Laboratory", Code = "FP", DepartmentId = micro.DepartmentId, IsActive = true };
        db.DocumentSections.Add(fp);
        await db.SaveChangesAsync();

        await SeedUserAsync(db, 1, RoleType.Analyst, micro.DepartmentId, micro.Id);
        await SeedUserAsync(db, 2, RoleType.Analyst, micro.DepartmentId, fp.Id);
        var reviewerMicro = await SeedUserAsync(db, 3, RoleType.Reviewer, micro.DepartmentId, micro.Id);
        var reviewerFp = await SeedUserAsync(db, 4, RoleType.Reviewer, micro.DepartmentId, fp.Id);
        var headMicro = await SeedUserAsync(db, 5, RoleType.SectionHead, micro.DepartmentId, micro.Id);
        var headFp = await SeedUserAsync(db, 6, RoleType.SectionHead, micro.DepartmentId, fp.Id);
        var admin = await SeedUserAsync(db, 7, RoleType.SystemAdministrator, micro.DepartmentId, null);

        var routine = new CauseOfTesting { Name = "Routine", IsActive = true };
        var sample = new Sample { Category = SampleCategory.FinishedProduct, ControlNumber = "CTRL-MIX-1", Status = SampleStatus.InTesting, CauseOfTesting = routine };
        var tamc = new TestOrder { SectionId = micro.Id, TestCode = "TAMC", Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready, AssignedAnalystId = 1 };
        var tymc = new TestOrder { SectionId = micro.Id, TestCode = "TYMC", Status = ApprovalStatus.ResultEntered, CurrentStep = WorkflowStep.Ready, AssignedAnalystId = 1 };
        var assay = new TestOrder
        {
            SectionId = fp.Id, TestCode = "ASSAY", AssignedAnalystId = 2,
            Status = fpReady ? ApprovalStatus.ResultEntered : ApprovalStatus.InProgress,
            CurrentStep = fpReady ? WorkflowStep.Ready : WorkflowStep.Incubating
        };
        sample.TestOrders.AddRange(new[] { tamc, tymc, assay });
        db.Samples.Add(sample);
        db.CausesOfTesting.Add(new CauseOfTesting { Name = "Retest", IsActive = true });
        await db.SaveChangesAsync();

        return new World(sample, micro.Id, fp.Id, tamc, tymc, assay, reviewerMicro, reviewerFp, headMicro, headFp, admin);
    }

    private static async Task<SampleSectionSignoff?> SignoffAsync(MicroLimsDbContext db, int sampleId, int sectionId) =>
        await db.SampleSectionSignoffs.AsNoTracking().FirstOrDefaultAsync(s => s.SampleId == sampleId && s.SectionId == sectionId);

    private static async Task<SampleStatus> StatusAsync(MicroLimsDbContext db, int sampleId) =>
        (await db.Samples.AsNoTracking().FirstAsync(s => s.Id == sampleId)).Status;

    // Both sections submitted and reviewed by their own reviewers.
    private static async Task<World> SeedUnderApprovalAsync(MicroLimsDbContext db)
    {
        var w = await SeedAsync(db);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerMicro, Password, null, null);
        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
            retentionQuantity: 50m, retentionUnit: "g");
        return w;
    }

    [Fact]
    public async Task AutoSubmit_MovesOnlyTheFinishedSectionToReview_SampleWaitsForTheOther()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        var review = TestServiceFactory.SampleReview(db);

        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
        Assert.Null(await SignoffAsync(db, w.Sample.Id, w.Fp));
        Assert.Equal(SampleStatus.InTesting, await StatusAsync(db, w.Sample.Id));

        var assay = await db.TestOrders.FirstAsync(t => t.Id == w.FpAssay.Id);
        assay.CurrentStep = WorkflowStep.Ready;
        await db.SaveChangesAsync();
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 2);
        await db.SaveChangesAsync();

        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Equal(SampleStatus.UnderReview, await StatusAsync(db, w.Sample.Id));
        Assert.Equal(2, await db.ReviewWorkflowEvents.CountAsync(e => e.EntityId == w.Sample.Id && e.EventType == ReviewWorkflowEventType.SubmittedForReview && e.SectionId != null));
    }

    // Only an incubation moves a sample off Received, and FP tests never
    // incubate: the FP section must still reach review while the micro
    // tests have not started.
    [Fact]
    public async Task AutoSubmit_FpFinishedOnReceivedSample_MicroNotStarted_FpGoesToReview()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var sample = await db.Samples.FirstAsync(s => s.Id == w.Sample.Id);
        sample.Status = SampleStatus.Received;
        foreach (var micro in await db.TestOrders.Where(t => t.SectionId == w.Micro).ToListAsync())
        {
            micro.Status = ApprovalStatus.Pending;
            micro.CurrentStep = WorkflowStep.Waiting;
        }
        await db.SaveChangesAsync();
        var review = TestServiceFactory.SampleReview(db);

        Assert.True(await review.CanSubmitForReviewAsync(w.Sample.Id));
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 2);
        await db.SaveChangesAsync();

        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Null(await SignoffAsync(db, w.Sample.Id, w.Micro));
        Assert.Equal(SampleStatus.InTesting, await StatusAsync(db, w.Sample.Id));
    }

    [Fact]
    public async Task AutoSubmit_FpOnlySampleStillReceived_GoesToReview()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        db.TestOrders.RemoveRange(await db.TestOrders.Where(t => t.SectionId == w.Micro).ToListAsync());
        var sample = await db.Samples.FirstAsync(s => s.Id == w.Sample.Id);
        sample.Status = SampleStatus.Received;
        await db.SaveChangesAsync();
        var review = TestServiceFactory.SampleReview(db);

        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 2);
        await db.SaveChangesAsync();

        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Equal(SampleStatus.UnderReview, await StatusAsync(db, w.Sample.Id));
    }

    [Fact]
    public async Task Review_CoversOnlyTheReviewersSection_AndCannotReachAnotherSection()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        // No section named: the FP reviewer's only waiting section is FP.
        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
            retentionQuantity: 50m, retentionUnit: "g");

        var fp = await SignoffAsync(db, w.Sample.Id, w.Fp);
        Assert.Equal(SectionSignoffStatus.UnderApproval, fp!.Status);
        Assert.Equal(w.ReviewerFp, fp.ReviewedByUserId);
        Assert.NotNull(fp.ReviewSignatureId);
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
        Assert.Equal(SampleStatus.UnderReview, await StatusAsync(db, w.Sample.Id));
        Assert.Equal(WorkflowStep.Ready, (await db.TestOrders.AsNoTracking().FirstAsync(t => t.Id == w.MicroTamc.Id)).CurrentStep);

        await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
            review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null, sectionId: w.Micro));
    }

    [Fact]
    public async Task Admin_NotAMemberOfAnySection_CannotReviewEither()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        // Administrators control the system, never review GxP data: no section is theirs to review, named or not.
        await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
            review.CompleteReviewAsync(w.Sample.Id, w.Admin, Password, null, null));
        await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
            review.CompleteReviewAsync(w.Sample.Id, w.Admin, Password, null, null, sectionId: w.Micro));
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
    }

    // Retention quantity: recorded by the physicochemical (FP) reviewer of a raw material.
    private static async Task<World> SeedRawMaterialForReviewAsync(MicroLimsDbContext db)
    {
        var w = await SeedAsync(db);
        (await db.Samples.FirstAsync(s => s.Id == w.Sample.Id)).Category = SampleCategory.RawMaterial;
        await db.SaveChangesAsync();
        await TestServiceFactory.SampleReview(db).AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        return w;
    }

    [Fact]
    public async Task Review_RawMaterialFp_WithoutRetention_IsRefused_NothingSigned()
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null));

        Assert.Equal("Enter the retention quantity kept for this sample.", ex.Message);
        Assert.Equal(MessageCodes.SampleRetentionQuantityRequired, ex.Code);
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Empty(await db.ElectronicSignatures.ToListAsync());
    }

    [Theory]
    [InlineData(0, "g", "Retention quantity must be greater than zero.")]
    [InlineData(-5, "g", "Retention quantity must be greater than zero.")]
    [InlineData(1000000, "g", "Retention quantity must be less than 1,000,000.")]
    [InlineData(50, "lb", "Retention unit must be g, mg, kg, mL or L.")]
    [InlineData(50, "", "Retention unit must be g, mg, kg, mL or L.")]
    public async Task Review_RawMaterialFp_InvalidRetention_IsRefused(int quantity, string unit, string message)
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
                retentionQuantity: quantity, retentionUnit: unit));

        Assert.Equal(message, ex.Message);
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
    }

    [Fact]
    public async Task Review_RawMaterialFp_ValidRetention_StoredSignedAndAudited_UnitCanonicalised()
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);

        await TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
            retentionQuantity: 50m, retentionUnit: "ML");

        var sample = await db.Samples.AsNoTracking().FirstAsync(s => s.Id == w.Sample.Id);
        Assert.Equal(50m, sample.RetentionQuantity);
        Assert.Equal("mL", sample.RetentionQuantityUnit);
        Assert.Equal(SectionSignoffStatus.UnderApproval, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        var audit = Assert.Single(await db.AuditLogs.Include(a => a.Changes).Where(a => a.ActionCode == "RetentionQuantityRecorded").ToListAsync());
        Assert.Equal(w.Sample.Id, audit.SampleId);
        var change = Assert.Single(audit.Changes);
        Assert.Null(change.PreviousValue);
        Assert.Equal("50 mL", change.NewValue);
    }

    [Fact]
    public async Task Review_RawMaterialFp_SectionCodeCompareIgnoresCase()
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);
        (await db.DocumentSections.FirstAsync(s => s.Id == w.Fp)).Code = "fp";
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null));
        Assert.Equal("Enter the retention quantity kept for this sample.", ex.Message);
    }

    [Fact]
    public async Task Review_RawMaterialFp_UnchangedRetention_WritesNoAuditRow()
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);
        var s = await db.Samples.FirstAsync(x => x.Id == w.Sample.Id);
        s.RetentionQuantity = 50m;
        s.RetentionQuantityUnit = "g";
        await db.SaveChangesAsync();

        await TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
            retentionQuantity: 50m, retentionUnit: "G");

        Assert.Equal(SectionSignoffStatus.UnderApproval, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Empty(await db.AuditLogs.Where(a => a.ActionCode == "RetentionQuantityRecorded").ToListAsync());
    }

    [Fact]
    public async Task Review_RawMaterialMicroSection_WithRetention_IsRefused()
    {
        await using var db = NewDb();
        var w = await SeedRawMaterialForReviewAsync(db);

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerMicro, Password, null, null,
                retentionQuantity: 50m, retentionUnit: "g"));

        Assert.Equal(MessageCodes.SampleRetentionNotApplicable, ex.Code);
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);

        // Without it, the micro review of the same raw material is unchanged.
        await TestServiceFactory.SampleReview(db).CompleteReviewAsync(w.Sample.Id, w.ReviewerMicro, Password, null, null);
        Assert.Equal(SectionSignoffStatus.UnderApproval, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
    }

    [Fact]
    public async Task Review_FinishedProductFp_WithoutRetention_IsRefused_WithRetentionSucceeds_AndWaterWithRetentionIsRefused()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null));
        Assert.Equal(MessageCodes.SampleRetentionQuantityRequired, ex.Code);

        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null, retentionQuantity: 50m, retentionUnit: "g");
        var sample = await db.Samples.AsNoTracking().FirstAsync(s => s.Id == w.Sample.Id);
        Assert.Equal(50m, sample.RetentionQuantity);
        Assert.Equal("g", sample.RetentionQuantityUnit);
        Assert.Single(await db.AuditLogs.Where(a => a.ActionCode == "RetentionQuantityRecorded").ToListAsync());

        // Non-retention category (Water) still refuses retention input.
        await using var db2 = NewDb();
        var w2 = await SeedAsync(db2);
        var review2 = TestServiceFactory.SampleReview(db2);
        (await db2.Samples.FirstAsync(s => s.Id == w2.Sample.Id)).Category = SampleCategory.Water;
        await db2.SaveChangesAsync();
        await review2.AutoSubmitForReviewIfReadyAsync(w2.Sample.Id, 1);
        await db2.SaveChangesAsync();

        var waterEx = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            review2.CompleteReviewAsync(w2.Sample.Id, w2.ReviewerFp, Password, null, null, retentionQuantity: 50m, retentionUnit: "mL"));
        Assert.Equal(MessageCodes.SampleRetentionNotApplicable, waterEx.Code);
        await review2.CompleteReviewAsync(w2.Sample.Id, w2.ReviewerFp, Password, null, null);
        Assert.Null((await db2.Samples.AsNoTracking().FirstAsync(s => s.Id == w2.Sample.Id)).RetentionQuantity);
    }

    [Fact]
    public async Task Approve_SampleIsApprovedOnlyWhenTheLastSectionApproves()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Approve, null, null, certificateRemarks: "Micro remark");

        Assert.Equal(SampleStatus.UnderApproval, await StatusAsync(db, w.Sample.Id));
        Assert.Equal(ApprovalStatus.Approved, (await db.TestOrders.AsNoTracking().FirstAsync(t => t.Id == w.MicroTamc.Id)).Status);
        Assert.Equal(ApprovalStatus.Reviewed, (await db.TestOrders.AsNoTracking().FirstAsync(t => t.Id == w.FpAssay.Id)).Status);

        await approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null, certificateRemarks: "FP remark");

        var sample = await db.Samples.AsNoTracking().FirstAsync(s => s.Id == w.Sample.Id);
        Assert.Equal(SampleStatus.Approved, sample.Status);
        Assert.Equal(w.HeadFp, sample.ApprovedByUserId);
        Assert.Null(sample.CertificateRemarks); // per section when more than one section tested it
        Assert.Equal("Micro remark", (await SignoffAsync(db, w.Sample.Id, w.Micro))!.CertificateRemarks);
        Assert.Equal("FP remark", (await SignoffAsync(db, w.Sample.Id, w.Fp))!.CertificateRemarks);
        Assert.Equal(ApprovalStatus.Approved, (await db.TestOrders.AsNoTracking().FirstAsync(t => t.Id == w.FpAssay.Id)).Status);
    }

    [Fact]
    public async Task Approve_SectionHeadCannotDecideAnotherSection()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
            approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null, sectionId: w.Micro));
        Assert.Equal(SectionSignoffStatus.UnderApproval, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
    }

    [Fact]
    public async Task Reject_ByOneLab_OverallRejected_OtherLabStaysOpen()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, "Out of limits", null);

        var sample = await db.Samples.Include(s => s.TestOrders).Include(s => s.SectionSignoffs).FirstAsync(s => s.Id == w.Sample.Id);
        Assert.Equal(OverallSampleStatus.Rejected, SampleSectionRollup.Overall(sample));
        Assert.Equal(SampleStatus.UnderApproval, sample.Status);                   // FP still waiting for approval
        Assert.Equal(SectionSignoffStatus.UnderApproval, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Equal(ApprovalStatus.Reviewed, sample.TestOrders.First(t => t.Id == w.FpAssay.Id).Status);
    }

    // The combined certificate names who decided each lab: a rejection must
    // record its Section Head and time on the sign-off, as an approval does.
    [Fact]
    public async Task Reject_RecordsWhoDecidedAndWhenOnTheSignoff()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, "Out of limits", null);

        var signoff = (await SignoffAsync(db, w.Sample.Id, w.Micro))!;
        Assert.Equal(w.HeadMicro, signoff.ApprovedByUserId);
        Assert.NotNull(signoff.ApprovedAt);
    }

    [Fact]
    public async Task Reject_OtherLabContinues_ReviewsAndApproves_SampleFinalizesRejected()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        var review = TestServiceFactory.SampleReview(db);
        var approval = TestServiceFactory.SampleApproval(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerMicro, Password, null, null);
        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, "Out of limits", null);

        // FP finishes after the rejection and still goes through its own review and approval.
        var assay = await db.TestOrders.FirstAsync(t => t.Id == w.FpAssay.Id);
        assay.Status = ApprovalStatus.ResultEntered;
        assay.CurrentStep = WorkflowStep.Ready;
        await db.SaveChangesAsync();
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 2);
        await db.SaveChangesAsync();
        Assert.Equal(SectionSignoffStatus.UnderReview, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);

        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerFp, Password, null, null,
            retentionQuantity: 50m, retentionUnit: "g");
        await approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null);

        Assert.Equal(SampleStatus.Rejected, await StatusAsync(db, w.Sample.Id));
        Assert.Equal(SectionSignoffStatus.Approved, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.True(await db.ArchivedRecords.AnyAsync(a => a.EntityId == w.Sample.Id));
    }

    [Fact]
    public async Task Reject_OtherLabNeverReachedReview_StaysInTesting()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        await review.CompleteReviewAsync(w.Sample.Id, w.ReviewerMicro, Password, null, null);

        await TestServiceFactory.SampleApproval(db).DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, null, null);

        Assert.Equal(SectionSignoffStatus.InTesting, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Equal(SampleStatus.InTesting, await StatusAsync(db, w.Sample.Id));
    }

    [Fact]
    public async Task Reject_KeepsAnotherSectionsEarlierApproval()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null);
        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, null, null);

        // FP already approved and no lab is left open - the sample closes Rejected.
        Assert.Equal(SampleStatus.Rejected, await StatusAsync(db, w.Sample.Id));
        Assert.Equal(SectionSignoffStatus.Approved, (await SignoffAsync(db, w.Sample.Id, w.Fp))!.Status);
        Assert.Equal(ApprovalStatus.Approved, (await db.TestOrders.AsNoTracking().FirstAsync(t => t.Id == w.FpAssay.Id)).Status);
    }

    [Theory]
    [InlineData(new[] { SectionSignoffStatus.Rejected, SectionSignoffStatus.UnderReview }, SampleStatus.UnderReview)]
    [InlineData(new[] { SectionSignoffStatus.Rejected, SectionSignoffStatus.Approved }, SampleStatus.Rejected)]
    [InlineData(new[] { SectionSignoffStatus.Rejected, SectionSignoffStatus.Cancelled }, SampleStatus.Rejected)]
    [InlineData(new[] { SectionSignoffStatus.Approved, SectionSignoffStatus.Approved }, SampleStatus.Approved)]
    [InlineData(new[] { SectionSignoffStatus.Rejected, SectionSignoffStatus.RetestRequested }, SampleStatus.Rejected)]
    [InlineData(new[] { SectionSignoffStatus.RetestRequested, SectionSignoffStatus.Approved }, SampleStatus.RetestRequested)]
    public void Compute_OpenLabsWinOverRejection(SectionSignoffStatus[] statuses, SampleStatus expected) =>
        Assert.Equal(expected, SampleSectionRollup.Compute(statuses));

    [Fact]
    public async Task Dashboards_QueueRowsArePerSection_AndLimitedToTheViewersSections()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        var dashboard = TestServiceFactory.Dashboard(db);
        var scope = new UserSectionScopeService(db);

        // Micro waits for review while FP is still testing; the sample as a
        // whole is still InTesting.
        Assert.Equal(SampleStatus.InTesting, await StatusAsync(db, w.Sample.Id));

        var microQueue = await dashboard.GetReviewerDashboardAsync(w.ReviewerMicro, await scope.GetReadableSectionIdsAsync(w.ReviewerMicro));
        var row = Assert.Single(microQueue.ReviewQueue);
        Assert.Equal(w.Micro, row.SectionId);
        Assert.Equal("Microbiology Laboratory", row.SectionName);
        Assert.Equal(new[] { "TAMC", "TYMC" }, row.Tests.Select(t => t.TestCode).OrderBy(c => c).ToArray());

        var fpQueue = await dashboard.GetReviewerDashboardAsync(w.ReviewerFp, await scope.GetReadableSectionIdsAsync(w.ReviewerFp));
        Assert.Empty(fpQueue.ReviewQueue);

        // The Micro Section Head's review tile counts the waiting section.
        var head = await dashboard.GetSectionHeadDashboardAsync(await scope.GetReadableSectionIdsAsync(w.HeadMicro));
        Assert.Equal(1, head.PendingReview);

        // The workspace's awaiting-review filter finds the sample for Micro only.
        var workspace = new TestingWorkspaceService(db, scope);
        var microPage = await workspace.GetActiveSamplesAsync(new TestingWorkspaceFilterDto { WorkloadFilter = "awaitingReview" }, w.ReviewerMicro);
        Assert.Single(microPage.Items);
        var fpPage = await workspace.GetActiveSamplesAsync(new TestingWorkspaceFilterDto { WorkloadFilter = "awaitingReview" }, w.ReviewerFp);
        Assert.Empty(fpPage.Items);
    }

    [Fact]
    public async Task Dashboards_BothSectionsWaiting_UnrestrictedViewerSeesOneRowPerSection()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        var reviewer = await TestServiceFactory.Dashboard(db).GetReviewerDashboardAsync(w.Admin);
        Assert.Equal(2, reviewer.PendingReviewCount);
        Assert.Equal(new[] { w.Micro, w.Fp }.OrderBy(x => x), reviewer.ReviewQueue.Select(r => r.SectionId!.Value).OrderBy(x => x));

        var notifications = await TestServiceFactory.DashboardNotification(db).GetNotificationsAsync(RoleType.Reviewer, w.ReviewerFp);
        Assert.Contains(notifications, n => n.Type == "ReviewWaiting");
    }

    [Fact]
    public async Task Kpis_CountOnlyTheViewersSections()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        var review = TestServiceFactory.SampleReview(db);
        await review.AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();

        // The dashboard derives the section scope from the viewing user.
        var dashboard = TestServiceFactory.KpiDashboard(db);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        async Task<MicroLIMS.Application.Services.Kpi.KpiDashboardDto> DashFor(int userId) =>
            await dashboard.GetDashboardAsync(userId, true, today.AddDays(-30), today, null, null, null, null);

        var microDash = await DashFor(w.HeadMicro);
        var fpDash = await DashFor(w.HeadFp);
        Assert.All(microDash.Kpis.Concat(fpDash.Kpis), k => Assert.True(k.Error is null, k.Error));
        Assert.Equal(0m, microDash.Kpis.Single(k => k.Key == "wip-backlog").Result!.Value ?? 0m);
        Assert.Equal(1m, fpDash.Kpis.Single(k => k.Key == "wip-backlog").Result!.Value ?? 0m);

        // Replaces the old ReviewQueueCount check: the section-scoped review gate (SectionReviewQueues.Candidates)
        // is carried by backlog-aging "In Review". After AutoSubmitForReviewIfReadyAsync the Micro sample waits
        // for review in the Micro head's section only.
        static decimal InReview(MicroLIMS.Application.Services.Kpi.KpiDashboardDto d) =>
            d.Kpis.Single(k => k.Key == "backlog-aging").Result!.Series
                .Where(p => p.Group == "In Review").Sum(p => p.Value ?? 0m);
        Assert.Equal(1m, InReview(microDash));
        Assert.Equal(0m, InReview(fpDash));

        // Each Section Head sees only their own section's analysts.
        var scope = new UserSectionScopeService(db);
        var workload = TestServiceFactory.AnalystWorkload(db);
        async Task<List<int>> AnalystIds(int headUserId)
        {
            var now = DateTime.UtcNow;
            var q = new MicroLIMS.Application.Services.Kpi.KpiQuery(
                now.AddDays(-30), now.AddDays(1), await scope.GetReadableSectionIdsAsync(headUserId),
                null, null, null, null, now, headUserId, true);
            return (await workload.GetAsync(q, default)).Rows.Select(r => r.UserId).ToList();
        }
        var microAnalysts = await AnalystIds(w.HeadMicro);
        var fpAnalysts = await AnalystIds(w.HeadFp);
        Assert.DoesNotContain(2, microAnalysts);
        Assert.DoesNotContain(1, fpAnalysts);
    }

    [Fact]
    [Trait("Requirement", "FS-OOS-002")]
    public async Task Oos_AGroupBelongsToTheSectionThatOrderedTheRetest()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        await TestServiceFactory.SampleApproval(db).DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.RetestRetainedSample,
            null, null, selectedTestOrderIds: new List<int> { w.MicroTamc.Id });
        var groupCode = (await db.Samples.AsNoTracking().FirstAsync(s => s.Id == w.Sample.Id)).OosGroupCode!;
        var scope = new UserSectionScopeService(db);
        var oos = new OosTrackingService(db);

        // The origin also carries FP tests, but the OOS is Microbiology's.
        Assert.Single(await oos.GetOosGroupsAsync(await scope.GetReadableSectionIdsAsync(w.HeadMicro)));
        Assert.Empty(await oos.GetOosGroupsAsync(await scope.GetReadableSectionIdsAsync(w.HeadFp)));

        await scope.EnsureOosGroupAccessAsync(w.HeadMicro, groupCode);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => scope.EnsureOosGroupAccessAsync(w.HeadFp, groupCode));
    }

    [Fact]
    public async Task Summary_ShowsOnlyTheViewersTests_ButListsEverySectionsState()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db, fpReady: false);
        await TestServiceFactory.SampleReview(db).AutoSubmitForReviewIfReadyAsync(w.Sample.Id, 1);
        await db.SaveChangesAsync();
        var scope = new UserSectionScopeService(db);

        var fpView = await TestServiceFactory.SampleSummary(db).GetSummaryAsync(w.Sample.Id, await scope.GetReadableSectionIdsAsync(w.ReviewerFp));
        Assert.Equal(new[] { "ASSAY" }, fpView!.TestOrders.Select(t => t.TestCode).ToArray());
        Assert.False(fpView.AllSectionsVisible);
        var microRow = fpView.Sections.Single(s => s.SectionId == w.Micro);
        Assert.False(microRow.CanView);
        Assert.Equal("UnderReview", microRow.Status);
        Assert.Equal("InTesting", fpView.Sections.Single(s => s.SectionId == w.Fp).Status);

        var adminView = await TestServiceFactory.SampleSummary(db).GetSummaryAsync(w.Sample.Id);
        Assert.Equal(3, adminView!.TestOrders.Count);
        Assert.True(adminView.AllSectionsVisible);
    }

    // User decision (stage 4): once every lab is final, a member of either
    // lab may view and print the combined certificate - other labs' results
    // included. Until then the certificate view is as restricted as the
    // summary itself.
    [Fact]
    public async Task CertificateSummary_OtherLabsVisibleOnlyOnceEveryLabIsFinal()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var scope = new UserSectionScopeService(db);
        var fpScope = await scope.GetReadableSectionIdsAsync(w.ReviewerFp);
        var summaries = TestServiceFactory.SampleSummary(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.Reject, "Out of limits", null);
        var open = await summaries.GetCertificateSummaryAsync(w.Sample.Id, fpScope);
        Assert.False(open!.AllSectionsVisible);
        Assert.DoesNotContain(open.TestOrders, t => t.SectionId == w.Micro);

        await approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null);
        var final = await summaries.GetCertificateSummaryAsync(w.Sample.Id, fpScope);
        Assert.True(final!.CombinedCoaAvailable);
        Assert.True(final.AllSectionsVisible);
        Assert.Contains(final.TestOrders, t => t.SectionId == w.Micro);

        // The ordinary summary stays lab-scoped.
        Assert.False((await summaries.GetSummaryAsync(w.Sample.Id, fpScope))!.AllSectionsVisible);
    }

    [Fact]
    public async Task Memberships_AreValidated_AndReplaced()
    {
        await using var db = NewDb();
        var w = await SeedAsync(db);
        var org = new LaboratoryOrganizationService(db, new UserSectionScopeService(db));
        var qc = (await db.DocumentSections.FirstAsync(s => s.Id == w.Micro)).DepartmentId;

        // A section must belong to the department it is listed under.
        await Assert.ThrowsAsync<BusinessRuleException>(() =>
            org.ReplaceMembershipsAsync(w.ReviewerMicro, new[] { new UserOrgMembershipDto(qc + 999, w.Micro) }, "test", w.Admin));

        var result = await org.ReplaceMembershipsAsync(w.ReviewerMicro, new[] { new UserOrgMembershipDto(qc, w.Fp) }, "test", w.Admin);
        Assert.Equal(new[] { new UserOrgMembershipDto(qc, w.Fp) }, result);
        Assert.Equal(new[] { w.Fp }, await new UserSectionScopeService(db).GetReadableSectionIdsAsync(w.ReviewerMicro));
    }

    [Fact]
    public async Task Retest_CarriesOnlyTheDecidingSectionsTests_AndItsOutcomeResolvesThatSection()
    {
        await using var db = NewDb();
        var w = await SeedUnderApprovalAsync(db);
        var approval = TestServiceFactory.SampleApproval(db);

        await approval.DecideAsync(w.Sample.Id, w.HeadMicro, Password, ApprovalDecision.RetestRetainedSample, null, null,
            selectedTestOrderIds: new List<int> { w.MicroTamc.Id });

        var spinoff = await db.Samples.Include(s => s.TestOrders).AsNoTracking().FirstAsync(s => s.OriginSampleId == w.Sample.Id);
        Assert.Equal(new[] { "TAMC" }, spinoff.TestOrders.Select(t => t.TestCode).ToArray());
        Assert.All(spinoff.TestOrders, t => Assert.Equal(w.Micro, t.SectionId));
        Assert.Equal(SectionSignoffStatus.RetestRequested, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
        Assert.Equal(SampleStatus.UnderApproval, await StatusAsync(db, w.Sample.Id)); // FP still to decide

        await approval.DecideAsync(w.Sample.Id, w.HeadFp, Password, ApprovalDecision.Approve, null, null);
        var origin = await db.Samples.AsNoTracking().FirstAsync(s => s.Id == w.Sample.Id);
        Assert.Equal(SampleStatus.RetestRequested, origin.Status); // waiting only on the Micro retest
        Assert.Equal(ApprovalDecision.RetestRetainedSample, origin.ApprovalDecision);

        // The retest comes back and is approved - that resolves Micro on the origin.
        var retest = await db.Samples.FirstAsync(s => s.Id == spinoff.Id);
        retest.Status = SampleStatus.UnderApproval;
        retest.ReviewedByUserId = w.ReviewerMicro;
        await db.SaveChangesAsync();
        await approval.DecideAsync(retest.Id, w.HeadMicro, Password, ApprovalDecision.Approve, null, null);

        Assert.Equal(SectionSignoffStatus.Approved, (await SignoffAsync(db, w.Sample.Id, w.Micro))!.Status);
        Assert.Equal(SampleStatus.Approved, await StatusAsync(db, w.Sample.Id));
    }
}
