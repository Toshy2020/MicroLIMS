using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Interfaces.DocumentControl;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Document control modernization, batch 1: the server rules approved on 2026-12-30.
[Collection("PostgresDatabaseCollection")]
public partial class DocumentControlServerRulesPostgresTests : IAsyncLifetime
{
    private const string Password = "Doc-Rules-Test-1!";
    private const string Reason = "The procedure is still needed by the laboratory.";
    private static readonly DateTimeOffset Now = new(2026, 12, 30, 10, 0, 0, TimeSpan.Zero);
    private static DateTime NowUtc => Now.UtcDateTime;

    private readonly PostgresTestFixture _fixture;

    public DocumentControlServerRulesPostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static readonly byte[] PdfBytes = Encoding.UTF8.GetBytes("%PDF-1.4");

    private MicroLimsDbContext Db() => _fixture.CreateDbContext(new FixedTimeProvider(Now));

    // ---------------------------------------------------------------- services

    private static AuditEventService Audit(MicroLimsDbContext db) =>
        new(db, new DatabaseSequenceHelper(db), new FixedTimeProvider(Now));

    private static DocumentApprovalService Approvals(MicroLimsDbContext db, ITrainingAssignmentService? training = null) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), new ElectronicSignatureService(db, new FixedTimeProvider(Now)),
            new FixedTimeProvider(Now), training: training);

    private static TrainingAssignmentService Training(MicroLimsDbContext db) =>
        new(db, Audit(db), NullLogger<TrainingAssignmentService>.Instance, new FixedTimeProvider(Now));

    private static PeriodicReviewService Periodic(MicroLimsDbContext db) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), Approvals(db),
            NullLogger<PeriodicReviewService>.Instance, new FixedTimeProvider(Now));

    private static DocumentReviewService Reviews(MicroLimsDbContext db) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

    private static DocumentRevisionService Revisions(MicroLimsDbContext db) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

    private static DocumentMasterService Masters(MicroLimsDbContext db) =>
        new(db, new DatabaseSequenceHelper(db), Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

    private static DocumentAcknowledgementService Acknowledgements(MicroLimsDbContext db) =>
        new(db, Audit(db), NullLogger<DocumentAcknowledgementService>.Instance, new FixedTimeProvider(Now));

    private static DocumentReassignmentService Reassignments(MicroLimsDbContext db) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), timeProvider: new FixedTimeProvider(Now));

    private static DocumentAuditService AuditTrail(MicroLimsDbContext db) =>
        new(db, Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

    // ---------------------------------------------------------------- seeding

    private async Task<int> UserAsync(RoleType type, string prefix)
    {
        await using var db = Db();
        var role = await db.Roles.OrderBy(r => r.Id).FirstOrDefaultAsync(r => r.Type == type)
            ?? await AddRoleAsync(db, type);
        // The fixture seeds no QA role, and another class may have added one without the document grants.
        if (type == RoleType.Qa) DocumentControlTestGrants.GrantToAllNonAdministratorRoles(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var user = new User
        {
            FullName = $"{prefix} {suffix}",
            Username = $"{prefix}_{suffix}",
            PasswordHash = TestPasswords.Hash(Password),
            RoleId = role.Id,
            IsActive = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<Role> AddRoleAsync(MicroLimsDbContext db, RoleType type)
    {
        var role = new Role { Type = type, Name = type.ToString(), IsActive = true };
        db.Roles.Add(role);
        await db.SaveChangesAsync();
        return role;
    }

    private readonly List<int> _members = [];

    public Task InitializeAsync() => Task.CompletedTask;

    // The database is shared by the collection: a department head left behind would receive the notifications
    // other classes count.
    public async Task DisposeAsync()
    {
        if (_members.Count == 0) return; // also keeps the test without a database runnable without one
        await using var db = Db();
        await db.UserOrgMemberships.Where(m => _members.Contains(m.UserId)).ExecuteDeleteAsync();
    }

    private async Task<int> DepartmentHeadAsync()
    {
        var id = await UserAsync(RoleType.SectionHead, "dept_head");
        _members.Add(id);
        await using var db = Db();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = id, DepartmentId = _fixture.SeededDepartmentId });
        await db.SaveChangesAsync();
        return id;
    }

    private sealed record Doc(int MasterId, int RevisionId, int AuthorId, int TechnicalReviewerId, string Code);

    private async Task<Doc> DocumentAsync(DocumentRevisionStatus status, int? authorId = null)
    {
        var author = authorId ?? await UserAsync(RoleType.Analyst, "author");
        var technical = await UserAsync(RoleType.Reviewer, "technical");
        var suffix = Guid.NewGuid().ToString("N")[..8];
        await using var db = Db();
        var master = new DocumentMaster
        {
            MicroLimsDocumentId = $"DOC-R-{suffix}",
            CompanyDocumentCode = $"SOP-R-{suffix}",
            Title = $"Server rules document {suffix}",
            DocumentTypeId = _fixture.SeededDocTypeId,
            DepartmentId = _fixture.SeededDepartmentId,
            SectionId = _fixture.SeededSectionId,
            DocumentOwnerUserId = _fixture.SeededControllerUserId,
            Confidentiality = DocumentConfidentiality.Internal,
            RecordOrigin = RecordOrigin.Native,
            RecordStatus = DocumentRecordStatus.Active,
            CreatedAt = NowUtc.AddDays(-30),
            CreatedByUserId = author
        };
        db.DocumentMasters.Add(master);
        await db.SaveChangesAsync();
        db.DocumentMasterAssignments.Add(new DocumentMasterAssignment
        {
            DocumentMasterId = master.Id, UserId = author, AssignmentRole = AssignmentRole.Author,
            AssignedByUserId = _fixture.SeededControllerUserId, AssignedAt = NowUtc.AddDays(-30)
        });
        var revisionId = await AddRevisionAsync(db, master.Id, 1, status, author);
        if (status == DocumentRevisionStatus.Effective)
        {
            master.CurrentEffectiveRevisionId = revisionId;
            await db.SaveChangesAsync();
        }

        db.DocumentReviewTasks.Add(new DocumentReviewTask
        {
            DocumentRevisionId = revisionId,
            AssignedReviewerUserId = technical,
            AssignedByUserId = author,
            AssignedAt = NowUtc.AddDays(-20),
            Status = ReviewTaskStatus.Completed,
            Decision = ReviewDecision.CompleteReview,
            DecisionAt = NowUtc.AddDays(-19),
            DecisionByUserId = technical
        });
        await db.SaveChangesAsync();
        return new Doc(master.Id, revisionId, author, technical, master.CompanyDocumentCode);
    }

    private static async Task<int> AddRevisionAsync(MicroLimsDbContext db, int masterId, int sequence, DocumentRevisionStatus status, int authorId, bool withPdf = true)
    {
        var revision = new DocumentRevision
        {
            DocumentMasterId = masterId,
            RevisionNumber = sequence.ToString("00"),
            RevisionSequence = sequence,
            RevisionStatus = status,
            RevisionType = RevisionType.Major,
            ReasonForRevision = "Server rules verification.",
            ReviewCycleMonths = 24,
            RecordOrigin = RecordOrigin.Native,
            EffectiveDate = status is DocumentRevisionStatus.Effective ? NowUtc.AddDays(-10)
                : status is DocumentRevisionStatus.FutureEffective ? NowUtc.AddDays(10) : null,
            CreatedAt = NowUtc.AddDays(-25),
            CreatedByUserId = authorId
        };
        db.DocumentRevisions.Add(revision);
        await db.SaveChangesAsync();
        if (withPdf)
        {
            db.RevisionFiles.Add(new RevisionFile
            {
                DocumentRevisionId = revision.Id,
                FileRole = FileRole.ControlledPdf,
                FileName = "controlled.pdf",
                ContentType = "application/pdf",
                SizeBytes = 8,
                ContentSha256 = Convert.ToHexString(SHA256.HashData(PdfBytes)),
                IsActive = true,
                UploadedByUserId = authorId,
                UploadedAt = NowUtc.AddDays(-24)
            });
            await db.SaveChangesAsync();
        }
        return revision.Id;
    }

    private async Task<int> AssignmentAsync(Doc doc, int userId, TrainingAssignmentStatus status, DateTime? openedAt = null, int? revisionId = null)
    {
        await using var db = Db();
        var assignment = new DocumentTrainingAssignment
        {
            DocumentMasterId = doc.MasterId,
            DocumentRevisionId = revisionId ?? doc.RevisionId,
            AssignedUserId = userId,
            AssignmentType = AssignmentType.Reading,
            Status = status,
            AssignedDateUtc = NowUtc.AddDays(-5),
            DueDateUtc = NowUtc.AddDays(9),
            OpenedAtUtc = openedAt,
            CreatedByUserId = _fixture.SeededControllerUserId,
            CreatedAtUtc = NowUtc.AddDays(-5)
        };
        db.DocumentTrainingAssignments.Add(assignment);
        await db.SaveChangesAsync();
        return assignment.Id;
    }

    private async Task<int> PeriodicTaskAsync(Doc doc, int reviewerId, PeriodicReviewTaskStatus status = PeriodicReviewTaskStatus.Pending,
        PeriodicReviewOutcome? outcome = null)
    {
        await using var db = Db();
        var task = new PeriodicReviewTask
        {
            DocumentMasterId = doc.MasterId,
            DocumentRevisionId = doc.RevisionId,
            AssignedReviewerUserId = reviewerId,
            Status = status,
            Outcome = outcome,
            ReviewCycleMonths = 24,
            ScheduledDueDate = NowUtc.AddDays(5)
        };
        db.PeriodicReviewTasks.Add(task);
        await db.SaveChangesAsync();
        return task.Id;
    }

    /// <summary>An effective document with a pending obsolescence task made by the periodic review.</summary>
    private async Task<(Doc Doc, int TaskId, int ApproverId, int RecommenderId)> ObsolescenceAsync()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var recommender = await UserAsync(RoleType.SectionHead, "recommender");
        var periodicId = await PeriodicTaskAsync(doc, recommender);
        // The document owner is preferred as approver: a user whose password the test knows.
        var owner = await UserAsync(RoleType.SectionHead, "owner");
        await using (var db = Db())
        {
            await db.DocumentMasters.Where(m => m.Id == doc.MasterId)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.DocumentOwnerUserId, owner));
        }
        await using (var db = Db())
        {
            await Periodic(db).CompleteReviewAsync(periodicId,
                new CompletePeriodicReviewRequest(PeriodicReviewOutcome.ObsolescenceRecommended, "The document is no longer used.", "The method was withdrawn."),
                recommender);
        }

        await using var read = Db();
        var task = await read.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.DocumentRevisionId == doc.RevisionId);
        return (doc, task.Id, task.AssignedApproverUserId, recommender);
    }

    private static ExecuteApprovalDecisionRequest Decide(DocumentApprovalDecision decision, string? notes = null, string? password = Password) =>
        new(decision, notes, Password: password);

    private async Task AssertStillInForceAsync(Doc doc, int taskId)
    {
        await using var db = Db();
        Assert.Equal(DocumentRevisionStatus.Effective, (await db.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.Equal(doc.RevisionId, (await db.DocumentMasters.AsNoTracking().SingleAsync(m => m.Id == doc.MasterId)).CurrentEffectiveRevisionId);
        Assert.Equal(DocumentApprovalTaskStatus.Pending, (await db.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).Status);
        Assert.False(await db.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == doc.RevisionId));
    }

    /// <summary>A training store that fails on every call, to prove the approval is all or nothing.</summary>
    public class FailingTrainingProxy : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) =>
            throw new InvalidOperationException("Training store failed.");
    }

    private static ITrainingAssignmentService FailingTraining() =>
        DispatchProxy.Create<ITrainingAssignmentService, FailingTrainingProxy>();

    // ---------------------------------------------------------------- 1. obsolescence

    [PostgresFact]
    public async Task Obsolescence_recommendation_makes_a_task_with_its_purpose_for_someone_else()
    {
        var (doc, taskId, approverId, recommenderId) = await ObsolescenceAsync();

        await using var db = Db();
        var task = await db.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId);
        Assert.Equal(DocumentApprovalPurpose.Obsolescence, task.Purpose);
        Assert.NotEqual(recommenderId, approverId);
        Assert.NotEqual(doc.AuthorId, approverId);
        Assert.NotEqual(doc.TechnicalReviewerId, approverId);

        // Until it is signed the document stays in force.
        await AssertStillInForceAsync(doc, taskId);
    }

    [PostgresFact]
    public async Task Obsolescence_approval_signs_its_own_meaning_and_closes_the_reading()
    {
        var (doc, taskId, approverId, _) = await ObsolescenceAsync();
        var reader = await UserAsync(RoleType.Analyst, "reader");
        var assignmentId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);

        await using (var db = Db())
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approverId);

        await using var assert = Db();
        var task = await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId);
        Assert.Equal(DocumentApprovalTaskStatus.Approved, task.Status);
        Assert.Equal(approverId, task.DecisionByUserId);
        Assert.Equal(NowUtc, task.DecisionAt);
        Assert.Equal(DocumentRevisionStatus.Obsolete, (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.Null((await assert.DocumentMasters.AsNoTracking().SingleAsync(m => m.Id == doc.MasterId)).CurrentEffectiveRevisionId);

        var signature = await assert.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == doc.RevisionId);
        Assert.Equal(SignatureMeaning.ObsolescenceApproved, signature.MeaningOfSignature);
        Assert.Equal(approverId, signature.UserId);
        Assert.Equal("I approve making this document obsolete.",
            MicroLIMS.Application.Helpers.ReportVocabulary.SignatureMeaning(signature.MeaningOfSignature.ToString(), signature.EntityType));

        var assignment = await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId);
        Assert.Equal(TrainingAssignmentStatus.Cancelled, assignment.Status);

        var audit = await assert.AuditLogs.AsNoTracking().Include(a => a.Changes)
            .SingleAsync(a => a.ActionCode == "DocumentRevisionObsoleted" && a.DocumentRevisionId == doc.RevisionId);
        Assert.Equal(approverId, audit.UserId);
        Assert.Contains(audit.Changes, c => c.FieldName == "RevisionStatus" && c.PreviousValue == "Effective" && c.NewValue == "Obsolete");

        // Twice is refused.
        await using var again = Db();
        await Assert.ThrowsAsync<BusinessRuleException>(() =>
            Approvals(again).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approverId));
    }

    [PostgresFact]
    public async Task Obsolescence_is_rolled_back_whole_when_closing_the_reading_fails()
    {
        var (doc, taskId, approverId, _) = await ObsolescenceAsync();

        await using (var db = Db())
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                Approvals(db, FailingTraining()).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approverId));

        await AssertStillInForceAsync(doc, taskId);
        await using var assert = Db();
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == "DocumentRevisionObsoleted" && a.DocumentRevisionId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task Obsolescence_refuses_a_wrong_password_the_recommender_the_author_and_other_decisions()
    {
        var (doc, taskId, approverId, recommenderId) = await ObsolescenceAsync();

        async Task<Exception> Refused(ExecuteApprovalDecisionRequest request, int userId)
        {
            await using var db = Db();
            var ex = await Assert.ThrowsAnyAsync<Exception>(() => Approvals(db).ExecuteApprovalDecisionAsync(taskId, request, userId));
            await AssertStillInForceAsync(doc, taskId);
            return ex;
        }

        await Refused(Decide(DocumentApprovalDecision.Approve, password: "not-the-password"), approverId);
        await Refused(Decide(DocumentApprovalDecision.Approve, password: null), approverId);
        var recommender = await Refused(Decide(DocumentApprovalDecision.Approve), recommenderId);
        Assert.Contains("recommended this obsolescence", recommender.Message);
        await Refused(Decide(DocumentApprovalDecision.Approve), doc.AuthorId);
        var returned = await Refused(Decide(DocumentApprovalDecision.ReturnForCorrection, Reason), approverId);
        Assert.Equal(MessageCodes.DocumentObsolescenceDecisionNotAllowed, ((BusinessRuleException)returned).Code);
        var declined = await Refused(Decide(DocumentApprovalDecision.Decline, Reason), approverId);
        Assert.Equal(MessageCodes.DocumentObsolescenceDecisionNotAllowed, ((BusinessRuleException)declined).Code);
        var shortReason = await Refused(Decide(DocumentApprovalDecision.KeepInUse, "too short"), approverId);
        Assert.Equal(MessageCodes.DocumentKeepInUseReasonRequired, ((BusinessRuleException)shortReason).Code);

        // A user without the permission, even when named as the approver.
        var analyst = await UserAsync(RoleType.Analyst, "noperm");
        await using (var db = Db())
        {
            // The test roles hold every document permission, so this one gets a role that holds none.
            var bare = new Role { Type = RoleType.Analyst, Name = $"Bare-{Guid.NewGuid():N}", IsActive = true };
            db.Roles.Add(bare);
            await db.SaveChangesAsync();
            (await db.Users.SingleAsync(u => u.Id == analyst)).RoleId = bare.Id;
            var task = await db.DocumentApprovalTasks.SingleAsync(t => t.Id == taskId);
            task.AssignedApproverUserId = analyst;
            await db.SaveChangesAsync();
        }
        await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(async () =>
        {
            await using var db = Db();
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), analyst);
        });
        await AssertStillInForceAsync(doc, taskId);
    }

    [PostgresFact]
    public async Task Keep_in_use_closes_the_task_and_leaves_the_revision_in_force()
    {
        var (doc, taskId, approverId, _) = await ObsolescenceAsync();

        await using (var db = Db())
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.KeepInUse, Reason, password: null), approverId);

        await using var assert = Db();
        var task = await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId);
        Assert.Equal(DocumentApprovalTaskStatus.KeptInUse, task.Status);
        Assert.Equal(DocumentApprovalDecision.KeepInUse, task.Decision);
        Assert.Equal(Reason, task.DecisionNotes);
        Assert.Equal(DocumentRevisionStatus.Effective, (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        var audit = await assert.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.ActionCode == "ObsolescenceRejectedKeptInUse" && a.DocumentRevisionId == doc.RevisionId);
        Assert.Equal(approverId, audit.UserId);
        Assert.Equal(Reason, audit.Reason);
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task Obsolescence_waits_while_another_revision_is_in_work()
    {
        var (doc, taskId, approverId, _) = await ObsolescenceAsync();
        await using (var db = Db())
            await AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.Draft, doc.AuthorId);

        await using var act = Db();
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            Approvals(act).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approverId));
        Assert.Equal(MessageCodes.DocumentObsolescenceRevisionInWork, ex.Code);
        await AssertStillInForceAsync(doc, taskId);
    }

    [PostgresFact]
    public async Task A_second_recommendation_and_one_with_no_permitted_approver_are_refused()
    {
        var (doc, _, _, recommenderId) = await ObsolescenceAsync();
        var second = await PeriodicTaskAsync(doc, recommenderId);
        var request = new CompletePeriodicReviewRequest(PeriodicReviewOutcome.ObsolescenceRecommended, "Recommended once more.", "Recommended once more.");

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Periodic(db).CompleteReviewAsync(second, request, recommenderId));
            Assert.Equal(MessageCodes.DocumentObsolescenceAlreadyRequested, ex.Code);
        }

        var lonely = await DocumentAsync(DocumentRevisionStatus.Effective);
        var onlyHead = await UserAsync(RoleType.SectionHead, "only_head");
        var periodicId = await PeriodicTaskAsync(lonely, onlyHead);
        await using (var db = Db())
        {
            // Everyone else is inactive for the length of this transaction, which is rolled back.
            await using var transaction = await db.Database.BeginTransactionAsync();
            await db.Users.Where(u => u.Id != onlyHead).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Periodic(db).CompleteReviewAsync(periodicId, request, onlyHead));
            Assert.Equal(MessageCodes.DocumentObsolescenceNoEligibleApprover, ex.Code);
            await transaction.RollbackAsync();
        }

        await using var assert = Db();
        Assert.Equal(PeriodicReviewTaskStatus.Pending, (await assert.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == periodicId)).Status);
        Assert.False(await assert.DocumentApprovalTasks.AsNoTracking().AnyAsync(t => t.DocumentRevisionId == lonely.RevisionId));
    }

    [PostgresFact]
    public async Task A_normal_decision_is_refused_unless_the_revision_awaits_approval()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var taskId = await ApprovalTaskAsync(doc, approver);

        foreach (var decision in new[] { DocumentApprovalDecision.Approve, DocumentApprovalDecision.ReturnForCorrection, DocumentApprovalDecision.Decline })
        {
            await using var db = Db();
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(decision, Reason), approver));
            Assert.Equal(MessageCodes.DocumentApprovalRequiresAwaitingApproval, ex.Code);
        }
        await AssertStillInForceAsync(doc, taskId);

        var awaiting = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var normal = await ApprovalTaskAsync(awaiting, approver);
        await using var act = Db();
        var keep = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            Approvals(act).ExecuteApprovalDecisionAsync(normal, Decide(DocumentApprovalDecision.KeepInUse, Reason), approver));
        Assert.Equal(MessageCodes.DocumentKeepInUseNotAllowed, keep.Code);
    }

    private async Task<int> ApprovalTaskAsync(Doc doc, int approverId)
    {
        await using var db = Db();
        var task = new DocumentApprovalTask
        {
            DocumentRevisionId = doc.RevisionId,
            AssignedApproverUserId = approverId,
            AssignedByUserId = doc.AuthorId,
            AssignedAt = NowUtc.AddDays(-1),
            Status = DocumentApprovalTaskStatus.Pending
        };
        db.DocumentApprovalTasks.Add(task);
        await db.SaveChangesAsync();
        return task.Id;
    }

    // ---------------------------------------------------------------- 2. reading assignments on immediate approval

    private async Task<(Doc Doc, int Rev2, int TaskId, int Approver, int Completer, int Open)> SecondRevisionAwaitingAsync()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var completer = await UserAsync(RoleType.Analyst, "completer");
        var pending = await UserAsync(RoleType.Analyst, "pending");
        await AssignmentAsync(doc, completer, TrainingAssignmentStatus.Acknowledged, NowUtc.AddDays(-4));
        var open = await AssignmentAsync(doc, pending, TrainingAssignmentStatus.Assigned);
        int rev2;
        await using (var db = Db())
        {
            rev2 = await AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.AwaitingApproval, doc.AuthorId);
            db.RevisionImpactAssessments.Add(new RevisionImpactAssessment
            {
                DocumentRevisionId = rev2, IsComplete = true, CompletedByUserId = doc.AuthorId, CompletedAt = NowUtc.AddDays(-2)
            });
            db.DocumentReviewTasks.Add(new DocumentReviewTask
            {
                DocumentRevisionId = rev2,
                AssignedReviewerUserId = doc.TechnicalReviewerId,
                AssignedByUserId = doc.AuthorId,
                Status = ReviewTaskStatus.Completed,
                Decision = ReviewDecision.CompleteReview,
                DecisionAt = NowUtc.AddDays(-1),
                DecisionByUserId = doc.TechnicalReviewerId
            });
            await db.SaveChangesAsync();
        }
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var taskId = await ApprovalTaskAsync(doc with { RevisionId = rev2 }, approver);
        return (doc, rev2, taskId, approver, completer, open);
    }

    [PostgresFact]
    public async Task Immediate_approval_creates_and_closes_reading_assignments_once()
    {
        var (doc, rev2, taskId, approver, completer, open) = await SecondRevisionAwaitingAsync();

        await using (var db = Db())
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approver);

        await using (var assert = Db())
        {
            var created = await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.DocumentRevisionId == rev2);
            Assert.Equal(completer, created.AssignedUserId);
            Assert.Equal(TrainingAssignmentStatus.Assigned, created.Status);
            var closed = await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == open);
            Assert.Equal(TrainingAssignmentStatus.SupersededIncomplete, closed.Status);
            Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == "SupersededAssignmentsClosed"
                && a.DocumentMasterId == doc.MasterId && a.SystemProcessName == "DocumentApproval"));
        }

        // The worker runs later: nothing is assigned twice.
        await using (var db = Db())
        {
            var again = await Training(db).ProcessEffectiveRevisionCascadeAsync(rev2, doc.RevisionId);
            Assert.Equal(0, again.NewAssignmentsCreated);
        }
        await using var after = Db();
        Assert.Equal(1, await after.DocumentTrainingAssignments.CountAsync(a => a.DocumentRevisionId == rev2));
    }

    [PostgresFact]
    public async Task Immediate_approval_is_rolled_back_whole_when_the_assignments_fail()
    {
        var (doc, rev2, taskId, approver, _, open) = await SecondRevisionAwaitingAsync();

        await using (var db = Db())
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                Approvals(db, FailingTraining()).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approver));

        await using var assert = Db();
        Assert.Equal(DocumentRevisionStatus.AwaitingApproval, (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == rev2)).RevisionStatus);
        Assert.Equal(DocumentRevisionStatus.Effective, (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.Equal(DocumentApprovalTaskStatus.Pending, (await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).Status);
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == rev2));
        Assert.Equal(TrainingAssignmentStatus.Assigned, (await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == open)).Status);
    }

    // ---------------------------------------------------------------- 3. returned reviews

    [PostgresFact]
    public async Task Findings_of_earlier_rounds_are_listed_answered_verified_reopened_and_resolved()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var reviewer = await UserAsync(RoleType.Reviewer, "round_reviewer");

        async Task<T> Run<T>(Func<DocumentReviewService, Task<T>> act)
        {
            await using var db = Db();
            return await act(Reviews(db));
        }

        var first = await Run(s => s.SubmitForReviewAsync(doc.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, doc.AuthorId));
        var finding = await Run(s => s.AddReviewFindingAsync(first.Id, new AddReviewFindingRequest { CommentText = "Correct step 4.", IsMandatory = true }, reviewer));
        await Run(s => s.DecideReviewAsync(first.Id, new ReviewDecisionRequest { Decision = ReviewDecision.ReturnForCorrection, ReviewNotes = Reason }, reviewer));

        // The author answers while the revision is Draft.
        await Run(s => s.RespondToFindingAsync(finding.Id, new RespondToFindingRequest { Response = "Step 4 corrected." }, doc.AuthorId));
        var second = await Run(s => s.SubmitForReviewAsync(doc.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, doc.AuthorId));
        var task = await Run(s => s.GetReviewTaskByIdAsync(second.Id, reviewer));
        var listed = Assert.Single(task.Findings);
        Assert.Equal(first.Id, listed.DocumentReviewTaskId);
        Assert.Equal(first.ReviewCycleNumber, listed.ReviewCycleNumber);
        var perRevision = await Run(s => s.GetReviewTasksByRevisionIdAsync(doc.RevisionId, doc.AuthorId));
        Assert.All(perRevision, t => Assert.Single(t.Findings));

        // Resolve only from ReviewerVerified; the gate still covers the earlier round.
        await Assert.ThrowsAsync<BusinessRuleException>(() => Run(s => s.ResolveFindingAsync(finding.Id, reviewer)));
        await Assert.ThrowsAsync<BusinessRuleException>(() => Run(s =>
            s.DecideReviewAsync(second.Id, new ReviewDecisionRequest { Decision = ReviewDecision.CompleteReview }, reviewer)));

        // Return to Open needs a note.
        var noNote = await Assert.ThrowsAsync<BusinessRuleException>(() => Run(s => s.ReopenFindingAsync(finding.Id, new ReopenFindingRequest { Note = " " }, reviewer)));
        Assert.Equal(MessageCodes.DocumentReviewFindingReopenRequiresNote, noNote.Code);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Run(s => s.ReopenFindingAsync(finding.Id, new ReopenFindingRequest { Note = "No." }, doc.AuthorId)));
        var reopened = await Run(s => s.ReopenFindingAsync(finding.Id, new ReopenFindingRequest { Note = "Step 5 is still wrong." }, reviewer));
        Assert.Equal(ReviewFindingStatus.Open, reopened.Status);
        await using (var db = Db())
        {
            var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.ActionCode == "ReviewFindingReopened" && a.DocumentRevisionId == doc.RevisionId);
            Assert.Equal(reviewer, audit.UserId);
            Assert.Equal("Step 5 is still wrong.", audit.Reason);
        }

        // Verify only from AuthorResponded.
        var early = await Assert.ThrowsAsync<BusinessRuleException>(() => Run(s => s.VerifyFindingAsync(finding.Id, new VerifyFindingRequest(), reviewer)));
        Assert.Equal(MessageCodes.DocumentReviewFindingVerifyRequiresResponse, early.Code);
    }

    // ---------------------------------------------------------------- 4. access

    [PostgresFact]
    public async Task Revisions_not_in_force_and_their_tasks_are_read_only_by_the_people_involved()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var assignedApprover = await UserAsync(RoleType.Analyst, "assigned");
        var stranger = await UserAsync(RoleType.Analyst, "stranger");
        var taskId = await ApprovalTaskAsync(doc, assignedApprover);
        var periodicId = await PeriodicTaskAsync(doc, approver);

        async Task Refused(Func<MicroLimsDbContext, Task> read)
        {
            await using var db = Db();
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() => read(db));
        }

        await Refused(db => Revisions(db).GetRevisionDetailsAsync(doc.RevisionId, stranger));
        await Refused(db => Revisions(db).GetChangeItemsAsync(doc.RevisionId, stranger));
        await Refused(db => Revisions(db).GetImpactAssessmentAsync(doc.RevisionId, stranger));
        await Refused(db => Reviews(db).GetReviewTasksByRevisionIdAsync(doc.RevisionId, stranger));
        await Refused(db => Approvals(db).GetApprovalTaskByIdAsync(taskId, stranger));
        await Refused(db => Approvals(db).GetApprovalDossierAsync(taskId, stranger));
        await Refused(db => Approvals(db).GetApprovalSignatureAsync(taskId, stranger));
        await Refused(db => Approvals(db).GetActiveApprovalTaskForRevisionAsync(doc.RevisionId, stranger));
        await Refused(db => Approvals(db).ValidateApprovalReadinessAsync(taskId, stranger));
        await Refused(db => Periodic(db).GetReviewTaskByIdAsync(periodicId, stranger));
        await Refused(db => Periodic(db).GetReviewWorkspaceAsync(periodicId, stranger));
        await using (var db = Db())
        {
            Assert.Empty(await Approvals(db).GetApprovalTasksAsync(doc.RevisionId, null, null, stranger));
            Assert.Empty(await Periodic(db).GetReviewTasksAsync(stranger, doc.MasterId));
        }

        // Assigned reviewer and approver keep what they need.
        foreach (var involved in new[] { doc.AuthorId, doc.TechnicalReviewerId, assignedApprover })
        {
            await using var db = Db();
            await Revisions(db).GetRevisionDetailsAsync(doc.RevisionId, involved);
            await Approvals(db).GetApprovalDossierAsync(taskId, involved);
        }
    }

    [PostgresFact]
    public async Task Another_persons_reading_context_needs_the_training_view_permission()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var reader = await UserAsync(RoleType.Analyst, "reader");
        var other = await UserAsync(RoleType.Analyst, "other");
        var head = await UserAsync(RoleType.SectionHead, "viewer");
        var assignmentId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);

        await using (var db = Db())
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Acknowledgements(db).PresentAcknowledgementContextAsync(assignmentId, other));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Acknowledgements(db).GetAcknowledgementStatusAsync(assignmentId, other));
        }
        await using var allowed = Db();
        Assert.False((await Acknowledgements(allowed).PresentAcknowledgementContextAsync(assignmentId, head)).CanAcknowledge);
    }

    [PostgresFact]
    public async Task Periodic_reassignment_keeps_to_the_reassignment_scope()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var current = await UserAsync(RoleType.SectionHead, "current");
        var next = await UserAsync(RoleType.SectionHead, "next");
        var stranger = await UserAsync(RoleType.Analyst, "stranger");
        var periodicId = await PeriodicTaskAsync(doc, current);
        var actor = await DepartmentHeadAsync();

        await using (var db = Db())
            await Assert.ThrowsAnyAsync<UnauthorizedAccessException>(() =>
                Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(next), stranger));

        // The new reviewer must belong to the document's department.
        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(next), actor));
            Assert.Equal(MessageCodes.DocumentReassignmentUserNotInDepartment, ex.Code);
        }

        await using (var db = Db())
        {
            _members.Add(next);
            db.UserOrgMemberships.Add(new UserOrgMembership { UserId = next, DepartmentId = _fixture.SeededDepartmentId });
            await db.SaveChangesAsync();
        }
        await using (var db = Db())
            await Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(next), actor);

        await using var assert = Db();
        Assert.Equal(next, (await assert.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == periodicId)).AssignedReviewerUserId);
    }

    // ---------------------------------------------------------------- 5. periodic notes

    [PostgresFact]
    public async Task Open_periodic_notes_become_change_items_once()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var head = await UserAsync(RoleType.SectionHead, "head");
        var periodicId = await PeriodicTaskAsync(doc, head, PeriodicReviewTaskStatus.Completed, PeriodicReviewOutcome.RevisionRequired);
        var noChange = await PeriodicTaskAsync(doc, head, PeriodicReviewTaskStatus.Completed, PeriodicReviewOutcome.RemainsValid);
        var other = await DocumentAsync(DocumentRevisionStatus.Effective);
        var foreign = await PeriodicTaskAsync(other, head, PeriodicReviewTaskStatus.Completed, PeriodicReviewOutcome.RevisionRequired);
        int openId;
        await using (var db = Db())
        {
            var open = new PeriodicReviewFinding { PeriodicReviewTaskId = periodicId, SectionNumber = "4.2", NoteText = "Update the incubator name.", CreatedByUserId = head };
            db.PeriodicReviewFindings.AddRange(open, new PeriodicReviewFinding
            {
                PeriodicReviewTaskId = periodicId, NoteText = "Already handled.", Status = PeriodicReviewFindingStatus.Resolved, CreatedByUserId = head
            });
            await db.SaveChangesAsync();
            openId = open.Id;
        }

        CreateRevisionRequest Request(int id) => new(RevisionType.Major, "Periodic review outcome.", OriginatingPeriodicReviewTaskId: id);

        foreach (var wrong in new[] { noChange, foreign })
        {
            await using var db = Db();
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Revisions(db).CreateRevisionFromEffectiveAsync(doc.MasterId, Request(wrong), head));
            Assert.Equal(MessageCodes.DocumentPeriodicReviewLinkInvalid, ex.Code);
        }

        DocumentRevisionDto created;
        await using (var db = Db())
            created = await Revisions(db).CreateRevisionFromEffectiveAsync(doc.MasterId, Request(periodicId), head);

        await using (var assert = Db())
        {
            var item = await assert.RevisionChangeItems.AsNoTracking().SingleAsync(i => i.DocumentRevisionId == created.Id);
            Assert.Equal(openId, item.OriginatingPeriodicReviewFindingId);
            Assert.Equal("4.2", item.SectionNumber);
            Assert.Equal("Update the incubator name.", item.DescriptionOfChange);
            Assert.NotEqual(RevisionChangeItemStatus.Addressed, item.Status);
            var audit = await assert.AuditLogs.AsNoTracking().SingleAsync(a => a.ActionCode == "RevisionCreatedFromPeriodicReview" && a.DocumentRevisionId == created.Id);
            Assert.Equal(head, audit.UserId);
        }

        // Used already: cancel is not needed to see the refusal, the first revision must only be out of the way.
        await using (var db = Db())
        {
            var revision = await db.DocumentRevisions.SingleAsync(r => r.Id == created.Id);
            revision.RevisionStatus = DocumentRevisionStatus.Superseded;
            await db.SaveChangesAsync();
        }
        await using var again = Db();
        var used = await Assert.ThrowsAsync<BusinessRuleException>(() => Revisions(again).CreateRevisionFromEffectiveAsync(doc.MasterId, Request(periodicId), head));
        Assert.Equal(MessageCodes.DocumentPeriodicReviewLinkInvalid, used.Code);
    }

    // ---------------------------------------------------------------- 6. acknowledge only after opening

    [PostgresFact]
    public async Task Acknowledgement_needs_the_controlled_pdf_to_have_been_opened()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var reader = await UserAsync(RoleType.Analyst, "reader");
        var head = await UserAsync(RoleType.SectionHead, "head");
        var assignmentId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);
        var storage = new InMemoryFileStorageService();
        int fileId;
        await using (var db = Db())
        {
            var file = await db.RevisionFiles.SingleAsync(f => f.DocumentRevisionId == doc.RevisionId);
            file.StorageKey = await storage.SaveAsync($"rules/{Guid.NewGuid():N}.pdf", PdfBytes);
            await db.SaveChangesAsync();
            fileId = file.Id;
        }

        DocumentFileService Files(MicroLimsDbContext db) =>
            new(db, storage, Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

        var request = new AcknowledgementSubmissionRequest(assignmentId, doc.RevisionId, ConfirmedLegalStatement: true);
        async Task<DateTime?> OpenedAt()
        {
            await using var db = Db();
            return (await db.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId)).OpenedAtUtc;
        }

        // The self-declared progress never counts, and neither does someone else's view or a download.
        await using (var db = Db())
            await Acknowledgements(db).RecordReadingProgressAsync(new ReadingProgressUpdateRequest(assignmentId, doc.RevisionId, 100), reader);
        await using (var db = Db())
            await Files(db).GetFileContentAsync(fileId, head);
        await using (var db = Db())
            await Files(db).GetFileContentAsync(fileId, head, isDownload: true);
        Assert.Null(await OpenedAt());
        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Acknowledgements(db).AcknowledgeAssignmentAsync(request, reader));
            Assert.Equal(MessageCodes.DocumentAcknowledgeNotOpened, ex.Code);
        }

        await using (var db = Db())
            await Files(db).GetFileContentAsync(fileId, reader);
        Assert.Equal(NowUtc, await OpenedAt());
        await using (var db = Db())
        {
            var audit = await db.AuditLogs.AsNoTracking().SingleAsync(a => a.ActionCode == "ReadingDocumentOpened" && a.DocumentRevisionId == doc.RevisionId);
            Assert.Equal(reader, audit.UserId);
            Assert.Equal(NowUtc, (await Acknowledgements(db).PresentAcknowledgementContextAsync(assignmentId, reader)).OpenedAtUtc);
        }
        await using (var db = Db())
            await Acknowledgements(db).AcknowledgeAssignmentAsync(request, reader);
        await using var assert = Db();
        Assert.Equal(TrainingAssignmentStatus.Acknowledged,
            (await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId)).Status);
    }

    // ---------------------------------------------------------------- 7. one new revision at a time

    [PostgresFact]
    public async Task A_new_revision_is_refused_while_one_is_scheduled()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        await using (var db = Db())
            await AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.FutureEffective, doc.AuthorId);
        var head = await UserAsync(RoleType.SectionHead, "head");

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Revisions(db).CreateRevisionFromEffectiveAsync(doc.MasterId, new CreateRevisionRequest(RevisionType.Major, "Another change."), head));
            Assert.Equal(MessageCodes.DocumentScheduledRevisionExists, ex.Code);
        }
        await using var assert = Db();
        Assert.Equal(2, await assert.DocumentRevisions.CountAsync(r => r.DocumentMasterId == doc.MasterId));
    }

    // ---------------------------------------------------------------- 8. version check

    [PostgresFact]
    public async Task A_stale_version_changes_and_signs_nothing()
    {
        var head = await UserAsync(RoleType.SectionHead, "head");

        async Task Stale(Func<MicroLimsDbContext, Task> act)
        {
            await using var db = Db();
            db.ExpectedVersion = 1;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => act(db));
        }

        var awaiting = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var approvalId = await ApprovalTaskAsync(awaiting, head);
        foreach (var decision in new[] { DocumentApprovalDecision.Approve, DocumentApprovalDecision.ReturnForCorrection, DocumentApprovalDecision.Decline })
            await Stale(db => Approvals(db).ExecuteApprovalDecisionAsync(approvalId, Decide(decision, Reason), head));

        var (obsolete, obsolescenceId, approver, _) = await ObsolescenceAsync();
        await Stale(db => Approvals(db).ExecuteApprovalDecisionAsync(obsolescenceId, Decide(DocumentApprovalDecision.Approve), approver));
        await Stale(db => Approvals(db).ExecuteApprovalDecisionAsync(obsolescenceId, Decide(DocumentApprovalDecision.KeepInUse, Reason), approver));
        await AssertStillInForceAsync(obsolete, obsolescenceId);

        var draft = await DocumentAsync(DocumentRevisionStatus.Draft);
        var reviewer = await UserAsync(RoleType.Reviewer, "reviewer");
        await Stale(db => Masters(db).CancelDraftRevisionAsync(draft.RevisionId, new CancelDraftRevisionRequest(Reason), head));
        await Stale(db => Masters(db).VoidMasterAsync(draft.MasterId, new VoidDocumentMasterRequest(Reason), head));
        await Stale(db => Reviews(db).SubmitForReviewAsync(draft.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, draft.AuthorId));

        DocumentReviewTaskDto reviewTask;
        await using (var db = Db())
            reviewTask = await Reviews(db).SubmitForReviewAsync(draft.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, draft.AuthorId);
        Assert.NotEqual(0u, reviewTask.Version);
        await Stale(db => Reviews(db).DecideReviewAsync(reviewTask.Id, new ReviewDecisionRequest { Decision = ReviewDecision.CompleteReview }, reviewer));

        var effective = await DocumentAsync(DocumentRevisionStatus.Effective);
        var periodicId = await PeriodicTaskAsync(effective, head);
        await Stale(db => Periodic(db).CompleteReviewAsync(periodicId,
            new CompletePeriodicReviewRequest(PeriodicReviewOutcome.RemainsValid, "The document is still valid."), head));
        var actor = await DepartmentHeadAsync();
        var next = await DepartmentHeadAsync();
        // Only a deactivated holder's responsibility is reassigned.
        var leaver = await UserAsync(RoleType.SectionHead, "leaver");
        var orphanId = await PeriodicTaskAsync(effective, leaver);
        await using (var db = Db())
            await db.Users.Where(u => u.Id == leaver).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
        await Stale(db => Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(next), actor));
        await Stale(db => Reassignments(db).ReassignAsync(
            new ReassignRequest(ReassignmentItemTypes.PeriodicReview, orphanId, next, Reason), actor));

        await using var assert = Db();
        Assert.Equal(DocumentApprovalTaskStatus.Pending, (await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == approvalId)).Status);
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == awaiting.RevisionId));
        Assert.Equal(DocumentRecordStatus.Active, (await assert.DocumentMasters.AsNoTracking().SingleAsync(m => m.Id == draft.MasterId)).RecordStatus);
        Assert.Equal(ReviewTaskStatus.Pending, (await assert.DocumentReviewTasks.AsNoTracking().SingleAsync(t => t.Id == reviewTask.Id)).Status);
        var periodic = await assert.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == periodicId);
        Assert.Equal(PeriodicReviewTaskStatus.Pending, periodic.Status);
        Assert.Equal(head, periodic.AssignedReviewerUserId);
        Assert.Equal(leaver, (await assert.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == orphanId)).AssignedReviewerUserId);
    }

    // ---------------------------------------------------------------- 9. data for the screens

    [PostgresFact]
    public async Task Library_counts_views_and_both_revisions_come_from_the_server()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        await using (var db = Db())
        {
            var effective = await db.DocumentRevisions.SingleAsync(r => r.Id == doc.RevisionId);
            effective.NextReviewDate = NowUtc.AddDays(-1);
            await db.SaveChangesAsync();
            await AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.FutureEffective, doc.AuthorId, withPdf: false);
        }

        await using var act = Db();
        var term = doc.Code;
        var all = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest { SearchTerm = term }, _fixture.SeededControllerUserId);
        var counts = all.Counts!;
        Assert.Equal((1, 0, 1, 1, 1, 0, 0), (counts.All, counts.InWork, counts.Scheduled, counts.Effective, counts.ReviewOverdue, counts.Void, counts.NoPdf));
        var row = Assert.Single(all.Items);
        Assert.True(row.ReviewOverdue);
        Assert.Equal(("01", DocumentRevisionStatus.Effective), (row.InUse!.RevisionNumber, row.InUse.Status));
        Assert.Equal(("02", DocumentRevisionStatus.FutureEffective), (row.InPreparation!.RevisionNumber, row.InPreparation.Status));
        Assert.Equal(NowUtc.AddDays(10), row.InPreparation.Date);
        var owner = await act.Users.AsNoTracking().SingleAsync(u => u.Id == _fixture.SeededControllerUserId);
        Assert.Equal(owner.FullName, row.DocumentOwnerName);

        var inWork = await Masters(act).GetLibraryAsync(
            new DocumentLibraryFilterRequest { SearchTerm = term, View = DocumentLibraryView.InWork }, _fixture.SeededControllerUserId);
        Assert.Equal(0, inWork.TotalCount);
        Assert.Equal(1, inWork.Counts!.All);
    }

    [PostgresFact]
    public async Task Audit_rows_name_the_document_and_the_to_day_is_whole()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        await using (var db = Db())
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = nameof(DocumentRevision), Action = "Probe", ActionCode = "Probe",
                Timestamp = NowUtc, DocumentMasterId = doc.MasterId, DocumentRevisionId = doc.RevisionId
            });
            await db.SaveChangesAsync();
        }

        await using var act = Db();
        var today = DateTime.SpecifyKind(NowUtc.Date, DateTimeKind.Unspecified);
        var found = await AuditTrail(act).SearchAuditLogsAsync(
            new DocumentAuditFilterRequest(DateFrom: today, DateTo: today, DocumentMasterId: doc.MasterId, ActionCode: "Probe"), _fixture.SeededControllerUserId);
        var row = Assert.Single(found.Items);
        Assert.Equal(doc.Code, row.DocumentCode);
        Assert.Equal("01", row.RevisionNumber);
    }

    [PostgresFact]
    public async Task Export_says_when_more_than_5000_rows_match()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        await using (var db = Db())
        {
            db.AuditLogs.AddRange(Enumerable.Range(0, 5001).Select(_ => new AuditLog
            {
                EntityName = nameof(DocumentRevision), Action = "Bulk", ActionCode = "Bulk", Timestamp = NowUtc, DocumentMasterId = doc.MasterId
            }));
            await db.SaveChangesAsync();
        }

        var filter = new DocumentAuditFilterRequest(DocumentMasterId: doc.MasterId, ActionCode: "Bulk");
        await using var act = Db();
        var export = await AuditTrail(act).ExportAuditTrailAsync(filter, _fixture.SeededControllerUserId);
        Assert.True(export.Truncated);
        Assert.Equal(5001, Encoding.UTF8.GetString(export.Content).Split('\n', StringSplitOptions.RemoveEmptyEntries).Length);
    }

    [PostgresFact]
    public async Task Training_matrix_gives_the_totals_before_it_cuts()
    {
        var suffix = Guid.NewGuid().ToString("N")[..6];
        int roleId;
        await using (var db = Db())
        {
            var role = await db.Roles.FirstAsync(r => r.Type == RoleType.Analyst);
            var newRole = new Role { Type = role.Type, Name = $"Matrix-{suffix}", IsActive = true };
            db.Roles.Add(newRole);
            await db.SaveChangesAsync();
            db.Users.AddRange(Enumerable.Range(0, 201).Select(i => new User
            {
                FullName = $"Matrix {i}", Username = $"mx_{suffix}_{i}", PasswordHash = "x", RoleId = newRole.Id, IsActive = true
            }));
            await db.SaveChangesAsync();
            roleId = newRole.Id;
        }

        await using (var db = Db())
        {
            var matrix = await new TrainingMatrixService(db, NullLogger<TrainingMatrixService>.Instance, new FixedTimeProvider(Now))
                .GetTrainingMatrixGridAsync(new TrainingMatrixFilterDto(RoleId: roleId));
            Assert.Equal(200, matrix.TotalUsers);
            Assert.Equal(201, matrix.TotalMatchingUsers);

            // Leave the shared database as it was for the other classes.
            await db.Users.Where(u => u.RoleId == roleId).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
        }
    }
}
