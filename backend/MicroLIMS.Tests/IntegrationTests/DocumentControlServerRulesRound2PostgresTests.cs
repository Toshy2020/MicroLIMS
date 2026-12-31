using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Services.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Batch 1, round 2: corrections after review, and the user's decisions on reading tasks and periodic reviewers.
public partial class DocumentControlServerRulesPostgresTests
{
    private static TrainingMatrixService Matrix(MicroLimsDbContext db) =>
        new(db, NullLogger<TrainingMatrixService>.Instance, new FixedTimeProvider(Now));

    private static DocumentFileService FileService(MicroLimsDbContext db, InMemoryFileStorageService storage) =>
        new(db, storage, Audit(db), new DocumentAuthorizationService(db), new FixedTimeProvider(Now));

    private async Task SetRecordStatusAsync(int masterId, DocumentRecordStatus status)
    {
        await using var db = Db();
        await db.DocumentMasters.Where(m => m.Id == masterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, status));
    }

    private async Task<int> OpenReviewTaskAsync(int revisionId, int reviewerId, int cycle = 2)
    {
        await using var db = Db();
        var task = new DocumentReviewTask
        {
            DocumentRevisionId = revisionId, AssignedReviewerUserId = reviewerId, AssignedByUserId = _fixture.SeededControllerUserId,
            AssignedAt = NowUtc.AddDays(-1), Status = ReviewTaskStatus.InProgress, ReviewCycleNumber = cycle
        };
        db.DocumentReviewTasks.Add(task);
        await db.SaveChangesAsync();
        return task.Id;
    }

    private async Task<int> FindingAsync(int reviewTaskId, int raisedBy, ReviewFindingStatus status = ReviewFindingStatus.Open, int? answeredBy = null)
    {
        await using var db = Db();
        var finding = new DocumentReviewFinding
        {
            DocumentReviewTaskId = reviewTaskId, CreatedByUserId = raisedBy, CreatedAt = NowUtc.AddHours(-3),
            CommentText = "Clarify the incubation temperature.", IsMandatory = true, Status = status,
            AuthorResponseByUserId = answeredBy, AuthorResponse = answeredBy is null ? null : "Corrected in section 4."
        };
        db.DocumentReviewFindings.Add(finding);
        await db.SaveChangesAsync();
        return finding.Id;
    }

    private async Task<ReviewFindingStatus> FindingStatusAsync(int id)
    {
        await using var db = Db();
        return (await db.DocumentReviewFindings.AsNoTracking().SingleAsync(f => f.Id == id)).Status;
    }

    private static RespondToFindingRequest Answer => new() { Response = "Corrected in section 4." };
    private static VerifyFindingRequest Verification => new() { VerificationNotes = "Checked." };
    private static ReopenFindingRequest Reopening => new() { Note = "The temperature is still missing." };

    // ---------------------------------------------------------------- 1. void documents

    [PostgresFact]
    public async Task Void_cancels_the_open_tasks_and_their_notifications()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var reviewId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        var approvalId = await ApprovalTaskAsync(doc, approver);
        var keys = new[] { $"DocumentTask:review:{reviewId}", $"DocumentTask:approval:{approvalId}" };
        await using (var db = Db())
        {
            db.NotificationLogs.AddRange(keys.Select(k => new NotificationLog
            {
                UserId = approver, Type = "DocumentTask", Message = "Task", DedupeKey = k, CreatedAt = NowUtc.AddDays(-1)
            }));
            await db.SaveChangesAsync();
        }

        await using (var db = Db())
            await Masters(db).VoidMasterAsync(doc.MasterId, new VoidDocumentMasterRequest("Registered by mistake."), _fixture.SeededControllerUserId);

        await using var assert = Db();
        Assert.Equal(ReviewTaskStatus.Cancelled, (await assert.DocumentReviewTasks.AsNoTracking().SingleAsync(t => t.Id == reviewId)).Status);
        Assert.Equal(DocumentApprovalTaskStatus.Cancelled, (await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == approvalId)).Status);
        Assert.Equal(DocumentRevisionStatus.AwaitingApproval,
            (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        var notifications = await assert.NotificationLogs.AsNoTracking().Where(n => keys.Contains(n.DedupeKey)).ToListAsync();
        Assert.Equal(2, notifications.Count);
        Assert.All(notifications, n => Assert.NotNull(n.ResolvedAt));
        foreach (var code in new[] { "ReviewTaskCancelledByVoid", "ApprovalTaskCancelledByVoid" })
        {
            var audit = await assert.AuditLogs.AsNoTracking().Include(a => a.Changes)
                .SingleAsync(a => a.ActionCode == code && a.DocumentMasterId == doc.MasterId);
            Assert.Equal(_fixture.SeededControllerUserId, audit.UserId);
            Assert.Contains(audit.Changes, c => c.FieldName == "Status" && c.NewValue == "Cancelled");
        }
    }

    [PostgresFact]
    public async Task A_void_document_refuses_every_review_approval_submit_and_finding_action()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var head = await DepartmentHeadAsync();
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var reviewId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        var openFinding = await FindingAsync(reviewId, reviewer);
        var answered = await FindingAsync(reviewId, reviewer, ReviewFindingStatus.AuthorResponded, doc.AuthorId);
        var verified = await FindingAsync(reviewId, reviewer, ReviewFindingStatus.ReviewerVerified, doc.AuthorId);
        var approvalId = await ApprovalTaskAsync(doc, approver);
        var periodicId = await PeriodicTaskAsync(doc, reviewer);
        int periodicFindingId;
        await using (var db = Db())
        {
            var note = new PeriodicReviewFinding
            {
                PeriodicReviewTaskId = periodicId, NoteText = "Check the form number.", CreatedByUserId = reviewer,
                Status = PeriodicReviewFindingStatus.Open
            };
            db.PeriodicReviewFindings.Add(note);
            await db.SaveChangesAsync();
            periodicFindingId = note.Id;
        }
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);

        var actions = new (string Name, Func<MicroLimsDbContext, Task> Act)[]
        {
            ("submit", db => Reviews(db).SubmitForReviewAsync(doc.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, head)),
            ("add finding", db => Reviews(db).AddReviewFindingAsync(reviewId, new AddReviewFindingRequest { CommentText = "Another point." }, reviewer)),
            ("answer", db => Reviews(db).RespondToFindingAsync(openFinding, Answer, head)),
            ("verify", db => Reviews(db).VerifyFindingAsync(answered, Verification, reviewer)),
            ("reopen", db => Reviews(db).ReopenFindingAsync(answered, Reopening, reviewer)),
            ("resolve", db => Reviews(db).ResolveFindingAsync(verified, reviewer)),
            ("review decision", db => Reviews(db).DecideReviewAsync(reviewId, new ReviewDecisionRequest { Decision = ReviewDecision.ReturnForCorrection, ReviewNotes = "Please correct." }, reviewer)),
            ("approval task", db => Approvals(db).CreateApprovalTaskAsync(doc.RevisionId, new CreateApprovalTaskRequest(approver), head)),
            ("approval decision", db => Approvals(db).ExecuteApprovalDecisionAsync(approvalId, Decide(DocumentApprovalDecision.Decline, "Not acceptable as written."), approver)),
            ("periodic assign", db => Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(reviewer), head)),
            ("periodic complete", db => Periodic(db).CompleteReviewAsync(periodicId, new CompletePeriodicReviewRequest(PeriodicReviewOutcome.RemainsValid, "Still valid as written.", null), reviewer)),
            ("periodic note", db => Periodic(db).AddFindingAsync(periodicId, new CreatePeriodicReviewFindingRequest(1, null, "Another note."), reviewer)),
            ("periodic note resolve", db => Periodic(db).ResolveFindingAsync(periodicId, periodicFindingId, reviewer))
        };
        foreach (var (name, act) in actions)
        {
            await using var db = Db();
            var ex = await Record.ExceptionAsync(() => act(db));
            Assert.True(ex is BusinessRuleException { Code: MessageCodes.DocumentVoidedNoWorkflow }, $"{name}: {ex?.GetType().Name} {ex?.Message}");
        }

        await using var check = Db();
        var decision = await Approvals(check).CheckApproveAsync(approvalId, approver);
        Assert.Equal(MessageCodes.DocumentVoidedNoWorkflow, decision.Code);
        Assert.Equal(ReviewFindingStatus.Open, await FindingStatusAsync(openFinding));
        Assert.Equal(ReviewFindingStatus.ReviewerVerified, await FindingStatusAsync(verified));
    }

    [PostgresFact]
    public async Task The_controlled_pdf_of_a_void_document_is_not_readable_as_effective()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var analyst = await UserAsync(RoleType.Analyst, "reader");
        int fileId;
        await using (var db = Db())
            fileId = (await db.RevisionFiles.AsNoTracking().SingleAsync(f => f.DocumentRevisionId == doc.RevisionId)).Id;
        await using (var db = Db())
            Assert.True(await new DocumentAuthorizationService(db).CanAccessControlledPdfAsync(fileId, analyst));

        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);

        await using var after = Db();
        Assert.False(await new DocumentAuthorizationService(after).CanAccessControlledPdfAsync(fileId, analyst));
        Assert.True(await new DocumentAuthorizationService(after).CanAccessControlledPdfAsync(fileId, _fixture.SeededControllerUserId));
    }

    // ---------------------------------------------------------------- 2. two people at once

    // The first transaction holds the document and changes it; the second action has to wait, and then works on
    // what the first one committed.
    private async Task<Exception?> RunBehindAsync(int masterId, Func<MicroLimsDbContext, Task> first, Func<MicroLimsDbContext, Task> second)
    {
        await using var holder = Db();
        await using var transaction = await holder.Database.BeginTransactionAsync();
        await holder.Database.ExecuteSqlInterpolatedAsync($"""SELECT 1 FROM "DocumentMasters" WHERE "Id" = {masterId} FOR UPDATE""");
        await first(holder);

        await using var actor = Db();
        var running = Task.Run(() => second(actor));
        Assert.NotSame(running, await Task.WhenAny(running, Task.Delay(2000)));
        await transaction.CommitAsync();
        return await Record.ExceptionAsync(() => running);
    }

    [PostgresFact]
    public async Task Approving_a_revision_waits_for_a_voiding_of_the_document()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var taskId = await ApprovalTaskAsync(doc, approver);

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, DocumentRecordStatus.Void)),
            db => Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approver));

        Assert.Equal(MessageCodes.DocumentVoidedNoWorkflow, Assert.IsType<BusinessRuleException>(ex).Code);
        await using var assert = Db();
        Assert.False(await assert.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.EntityType == "DocumentRevision" && s.EntityId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task Approving_an_obsolescence_waits_for_a_new_revision()
    {
        var (doc, taskId, approver, _) = await ObsolescenceAsync();

        var ex = await RunBehindAsync(doc.MasterId,
            db => AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.Draft, doc.AuthorId),
            db => Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approver));

        Assert.Equal(MessageCodes.DocumentObsolescenceRevisionInWork, Assert.IsType<BusinessRuleException>(ex).Code);
        await AssertStillInForceAsync(doc, taskId);
    }

    [PostgresFact]
    public async Task A_new_revision_waits_for_an_obsolescence()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentRevisions.Where(r => r.Id == doc.RevisionId)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, DocumentRevisionStatus.Obsolete)),
            db => Revisions(db).CreateRevisionFromEffectiveAsync(doc.MasterId,
                new CreateRevisionRequest(RevisionType.Major, "Update the method after the audit."), _fixture.SeededControllerUserId));

        Assert.Equal(MessageCodes.DocumentNoEffectiveRevisionCannotCreate, Assert.IsType<BusinessRuleException>(ex).Code);
        await using var assert = Db();
        Assert.Equal(1, await assert.DocumentRevisions.AsNoTracking().CountAsync(r => r.DocumentMasterId == doc.MasterId));
    }

    [PostgresFact]
    public async Task Voiding_waits_for_an_approval()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentRevisions.Where(r => r.Id == doc.RevisionId)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, DocumentRevisionStatus.Effective)),
            db => Masters(db).VoidMasterAsync(doc.MasterId, new VoidDocumentMasterRequest("Registered by mistake."), _fixture.SeededControllerUserId));

        Assert.Equal(MessageCodes.DocumentMasterEffectiveCannotVoid, Assert.IsType<BusinessRuleException>(ex).Code);
        await using var assert = Db();
        Assert.Equal(DocumentRecordStatus.Active, (await assert.DocumentMasters.AsNoTracking().SingleAsync(m => m.Id == doc.MasterId)).RecordStatus);
    }

    // ---------------------------------------------------------------- 3. the QA approver rule

    private async Task RequireQaApproverAsync(int masterId)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        await using var db = Db();
        var type = new DocumentType { Code = $"QA{suffix}", Name = $"QA approved {suffix}", DefaultReviewCycleMonths = 24, RequiresQaApprover = true };
        db.DocumentTypes.Add(type);
        await db.SaveChangesAsync();
        await db.DocumentMasters.Where(m => m.Id == masterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.DocumentTypeId, type.Id));
    }

    [PostgresFact]
    public async Task Keep_in_use_needs_the_QA_approver_the_document_type_asks_for()
    {
        var (doc, taskId, approver, _) = await ObsolescenceAsync();
        await RequireQaApproverAsync(doc.MasterId);

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.KeepInUse, Reason), approver));
            Assert.Equal(DocumentApprovalService.QaApproverRequiredMessage, ex.Message);
        }
        await AssertStillInForceAsync(doc, taskId);

        var qa = await UserAsync(RoleType.Qa, "qa");
        await using (var db = Db())
            await db.DocumentApprovalTasks.Where(t => t.Id == taskId).ExecuteUpdateAsync(s => s.SetProperty(t => t.AssignedApproverUserId, qa));
        await using (var db = Db())
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.KeepInUse, Reason), qa);
        await using var assert = Db();
        Assert.Equal(DocumentApprovalTaskStatus.KeptInUse, (await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).Status);
    }

    private async Task MemberAsync(params int[] userIds)
    {
        _members.AddRange(userIds);
        await using var db = Db();
        db.UserOrgMemberships.AddRange(userIds.Select(id => new UserOrgMembership { UserId = id, DepartmentId = _fixture.SeededDepartmentId }));
        await db.SaveChangesAsync();
    }

    private async Task DeactivateAsync(int userId)
    {
        await using var db = Db();
        await db.Users.Where(u => u.Id == userId).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
    }

    [PostgresFact]
    public async Task An_approval_task_is_reassigned_only_to_someone_who_may_decide_it()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var gone = await UserAsync(RoleType.Qa, "gone");
        var taskId = await ApprovalTaskAsync(doc, gone);
        await RequireQaApproverAsync(doc.MasterId);
        await DeactivateAsync(gone);
        var actor = await DepartmentHeadAsync();
        var qa = await UserAsync(RoleType.Qa, "qa_member");
        var head = await UserAsync(RoleType.SectionHead, "head_member");
        await MemberAsync(qa, head);

        await using (var db = Db())
        {
            var candidates = await Reassignments(db).GetCandidatesAsync(ReassignmentItemTypes.ApprovalTask, taskId, actor);
            Assert.Contains(candidates, c => c.UserId == qa);
            Assert.DoesNotContain(candidates, c => c.UserId == head);
        }
        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Reassignments(db).ReassignAsync(
                new ReassignRequest(ReassignmentItemTypes.ApprovalTask, taskId, head, "The approver left the company."), actor));
            Assert.Equal(DocumentApprovalService.QaApproverRequiredMessage, ex.Message);
        }
        await using (var db = Db())
            await Reassignments(db).ReassignAsync(new ReassignRequest(ReassignmentItemTypes.ApprovalTask, taskId, qa, "The approver left the company."), actor);
        await using var assert = Db();
        Assert.Equal(qa, (await assert.DocumentApprovalTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).AssignedApproverUserId);
    }

    // ---------------------------------------------------------------- 4. findings: independence

    [PostgresFact]
    public async Task Whoever_answered_a_finding_cannot_verify_reopen_or_resolve_it()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var owner = await UserAsync(RoleType.SectionHead, "owner");
        var secondAuthor = await UserAsync(RoleType.Reviewer, "second_author");
        var head = await UserAsync(RoleType.SectionHead, "head");
        await using (var db = Db())
        {
            await db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.DocumentOwnerUserId, owner));
            db.DocumentMasterAssignments.Add(new DocumentMasterAssignment
            {
                DocumentMasterId = doc.MasterId, UserId = secondAuthor, AssignmentRole = AssignmentRole.Author,
                AssignedByUserId = owner, AssignedAt = NowUtc.AddDays(-3)
            });
            await db.SaveChangesAsync();
        }
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);

        foreach (var answerer in new[] { owner, secondAuthor, head })
        {
            var toVerify = await FindingAsync(taskId, reviewer);
            var toResolve = await FindingAsync(taskId, reviewer);
            foreach (var id in new[] { toVerify, toResolve })
                await using (var db = Db())
                    await Reviews(db).RespondToFindingAsync(id, Answer, answerer);
            await using (var db = Db())
                await Reviews(db).VerifyFindingAsync(toResolve, Verification, reviewer);

            // Even as the reviewer of the open round they cannot judge their own answer.
            await using (var db = Db())
                await db.DocumentReviewTasks.Where(t => t.Id == taskId).ExecuteUpdateAsync(s => s.SetProperty(t => t.AssignedReviewerUserId, answerer));
            foreach (var act in new Func<MicroLimsDbContext, Task>[]
                     {
                         db => Reviews(db).VerifyFindingAsync(toVerify, Verification, answerer),
                         db => Reviews(db).ReopenFindingAsync(toVerify, Reopening, answerer),
                         db => Reviews(db).ResolveFindingAsync(toResolve, answerer)
                     })
            {
                await using var db = Db();
                var ex = await Assert.ThrowsAsync<UnauthorizedAccessException>(() => act(db));
                Assert.Contains("Whoever answered", ex.Message);
            }
            Assert.Equal(ReviewFindingStatus.AuthorResponded, await FindingStatusAsync(toVerify));
            Assert.Equal(ReviewFindingStatus.ReviewerVerified, await FindingStatusAsync(toResolve));
            await using (var db = Db())
                await db.DocumentReviewTasks.Where(t => t.Id == taskId).ExecuteUpdateAsync(s => s.SetProperty(t => t.AssignedReviewerUserId, reviewer));
        }
    }

    [PostgresFact]
    public async Task The_raiser_and_the_reviewer_of_the_open_round_cannot_answer_a_finding()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewingHead = await UserAsync(RoleType.SectionHead, "reviewing_head");
        var raisingHead = await UserAsync(RoleType.SectionHead, "raising_head");
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, reviewingHead);
        var findingId = await FindingAsync(taskId, raisingHead);

        foreach (var user in new[] { reviewingHead, raisingHead })
        {
            await using var db = Db();
            var ex = await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Reviews(db).RespondToFindingAsync(findingId, Answer, user));
            Assert.Contains("cannot answer it", ex.Message);
        }
        Assert.Equal(ReviewFindingStatus.Open, await FindingStatusAsync(findingId));
    }

    // ---------------------------------------------------------------- 5. findings: state and the open round

    [PostgresFact]
    public async Task Findings_change_only_in_the_revision_states_that_allow_it()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        var open = await FindingAsync(taskId, reviewer);
        var answered = await FindingAsync(taskId, reviewer, ReviewFindingStatus.AuthorResponded, doc.AuthorId);
        var verified = await FindingAsync(taskId, reviewer, ReviewFindingStatus.ReviewerVerified, doc.AuthorId);

        async Task SetStatus(DocumentRevisionStatus status)
        {
            await using var db = Db();
            await db.DocumentRevisions.Where(r => r.Id == doc.RevisionId).ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, status));
        }
        async Task Refused(string name, Func<MicroLimsDbContext, Task> act)
        {
            await using var db = Db();
            var ex = await Record.ExceptionAsync(() => act(db));
            Assert.True(ex is BusinessRuleException { Code: MessageCodes.DocumentReviewFindingRevisionState }, $"{name}: {ex?.Message}");
        }
        var assessments = new (string, Func<MicroLimsDbContext, Task>)[]
        {
            ("verify", db => Reviews(db).VerifyFindingAsync(answered, Verification, reviewer)),
            ("reopen", db => Reviews(db).ReopenFindingAsync(answered, Reopening, reviewer)),
            ("resolve", db => Reviews(db).ResolveFindingAsync(verified, reviewer))
        };

        foreach (var status in new[]
                 {
                     DocumentRevisionStatus.AwaitingApproval, DocumentRevisionStatus.FutureEffective, DocumentRevisionStatus.Effective,
                     DocumentRevisionStatus.Superseded, DocumentRevisionStatus.Obsolete, DocumentRevisionStatus.Cancelled
                 })
        {
            await SetStatus(status);
            await Refused($"answer {status}", db => Reviews(db).RespondToFindingAsync(open, Answer, doc.AuthorId));
            foreach (var (name, act) in assessments)
                await Refused($"{name} {status}", act);
        }

        await SetStatus(DocumentRevisionStatus.Draft);
        foreach (var (name, act) in assessments)
            await Refused($"{name} Draft", act);
        await using (var db = Db())
            await Reviews(db).RespondToFindingAsync(open, Answer, doc.AuthorId);
        Assert.Equal(ReviewFindingStatus.AuthorResponded, await FindingStatusAsync(open));
    }

    [PostgresFact]
    public async Task A_replaced_reviewer_no_longer_acts_on_findings()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var first = await UserAsync(RoleType.Reviewer, "first");
        var next = await UserAsync(RoleType.Reviewer, "next");
        var oldTask = await OpenReviewTaskAsync(doc.RevisionId, first);
        var answered = await FindingAsync(oldTask, first, ReviewFindingStatus.AuthorResponded, doc.AuthorId);
        await using (var db = Db())
            await db.DocumentReviewTasks.Where(t => t.Id == oldTask)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.Status, ReviewTaskStatus.ReturnedForCorrection));
        await OpenReviewTaskAsync(doc.RevisionId, next, cycle: 3);

        await using (var db = Db())
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Reviews(db).VerifyFindingAsync(answered, Verification, first));
        await using (var db = Db())
            await Reviews(db).VerifyFindingAsync(answered, Verification, next);
        Assert.Equal(ReviewFindingStatus.ReviewerVerified, await FindingStatusAsync(answered));
    }

    // ---------------------------------------------------------------- 6. replaced reading assignments

    [PostgresFact]
    public async Task The_replaced_revision_s_open_reading_is_closed_even_when_no_reading_is_required()
    {
        var (doc, rev2, _, _, _, open) = await SecondRevisionAwaitingAsync();
        await using (var db = Db())
        {
            db.DocumentTrainingConfigurations.Add(new DocumentTrainingConfiguration
            {
                DocumentMasterId = doc.MasterId, RequiresReading = false, ModifiedByUserId = _fixture.SeededControllerUserId
            });
            await db.DocumentRevisions.Where(r => r.Id == doc.RevisionId).ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, DocumentRevisionStatus.Superseded));
            await db.DocumentRevisions.Where(r => r.Id == rev2).ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, DocumentRevisionStatus.Effective));
            await db.SaveChangesAsync();
        }

        await using (var db = Db())
        {
            var result = await Training(db).ProcessEffectiveRevisionCascadeAsync(rev2, doc.RevisionId);
            Assert.Equal(0, result.NewAssignmentsCreated);
            Assert.Equal(1, result.SupersededAssignmentsClosed);
        }
        await using var assert = Db();
        Assert.Equal(TrainingAssignmentStatus.SupersededIncomplete,
            (await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == open)).Status);
    }

    // ---------------------------------------------------------------- 7. who gets a reading task

    private async Task<(Doc Doc, int RoleId, int Member, int Other)> DepartmentReadingAsync(int? curriculumDepartment)
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        int roleId, member, other;
        await using (var db = Db())
        {
            var role = new Role { Type = RoleType.Analyst, Name = $"Readers-{suffix}", IsActive = true };
            db.Roles.Add(role);
            await db.SaveChangesAsync();
            roleId = role.Id;
            User NewUser(string name) => new() { FullName = $"{name} {suffix}", Username = $"{name}_{suffix}", PasswordHash = "x", RoleId = role.Id, IsActive = true };
            var a = NewUser("member");
            var b = NewUser("outsider");
            db.Users.AddRange(a, b);
            await db.SaveChangesAsync();
            (member, other) = (a.Id, b.Id);
            var curriculum = new DocumentRoleCurriculum
            {
                RoleId = role.Id, DepartmentId = curriculumDepartment, Name = $"Curriculum {suffix}", CreatedByUserId = _fixture.SeededControllerUserId
            };
            curriculum.Items.Add(new DocumentRoleCurriculumItem { DocumentMasterId = doc.MasterId });
            db.DocumentRoleCurricula.Add(curriculum);
            await db.SaveChangesAsync();
        }
        return (doc, roleId, member, other);
    }

    private async Task<List<int>> AssignedAsync(Doc doc)
    {
        await using var db = Db();
        return await db.DocumentTrainingAssignments.AsNoTracking()
            .Where(a => a.DocumentRevisionId == doc.RevisionId).Select(a => a.AssignedUserId).OrderBy(x => x).ToListAsync();
    }

    [PostgresFact]
    public async Task A_department_curriculum_reaches_only_members_of_that_department()
    {
        var (doc, _, member, _) = await DepartmentReadingAsync(_fixture.SeededDepartmentId);
        await MemberAsync(member);

        await using (var db = Db())
            await Training(db).ProcessEffectiveRevisionCascadeAsync(doc.RevisionId);

        Assert.Equal(new[] { member }, await AssignedAsync(doc));
    }

    [PostgresFact]
    public async Task A_curriculum_without_a_department_reaches_everyone_with_the_role()
    {
        var (doc, _, member, other) = await DepartmentReadingAsync(null);
        await MemberAsync(member);

        await using (var db = Db())
            await Training(db).ProcessEffectiveRevisionCascadeAsync(doc.RevisionId);

        Assert.Equal(new[] { member, other }.OrderBy(x => x), await AssignedAsync(doc));
    }

    [PostgresFact]
    public async Task An_empty_department_hands_the_reading_to_nobody_else()
    {
        // The document has an assigned author: the fallback for documents without any curriculum would give it to them.
        var (doc, _, _, _) = await DepartmentReadingAsync(_fixture.SeededDepartmentId);

        await using (var db = Db())
            Assert.Equal(0, (await Training(db).ProcessEffectiveRevisionCascadeAsync(doc.RevisionId)).NewAssignmentsCreated);

        Assert.Empty(await AssignedAsync(doc));
    }

    [PostgresFact]
    public async Task A_group_assignment_that_names_a_department_reaches_only_its_members()
    {
        var (doc, roleId, member, _) = await DepartmentReadingAsync(null);
        await MemberAsync(member);

        await using (var db = Db())
        {
            var result = await Training(db).AssignToGroupAsync(
                new BulkGroupAssignmentRequest(doc.RevisionId, RoleId: roleId, DepartmentId: _fixture.SeededDepartmentId),
                _fixture.SeededControllerUserId);
            Assert.Equal(1, result.NewAssignmentsCreated);
        }
        Assert.Equal(new[] { member }, await AssignedAsync(doc));
    }

    // ---------------------------------------------------------------- 8, 9. what a person may see

    [PostgresFact]
    public async Task A_document_shows_only_number_status_and_date_of_revisions_the_person_may_not_read()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var analyst = await UserAsync(RoleType.Analyst, "reader");
        int rev2;
        await using (var db = Db())
        {
            rev2 = await AddRevisionAsync(db, doc.MasterId, 2, DocumentRevisionStatus.Draft, doc.AuthorId);
            await db.DocumentRevisions.Where(r => r.Id == rev2).ExecuteUpdateAsync(s => s.SetProperty(r => r.ChangeReference, "CC-2026-77"));
        }

        await using var act = Db();
        var seen = await Masters(act).GetByIdAsync(doc.MasterId, analyst);
        var draft = seen.Revisions.Single(r => r.Id == rev2);
        Assert.True(draft.Restricted);
        Assert.Equal(("02", DocumentRevisionStatus.Draft), (draft.RevisionNumber, draft.RevisionStatus));
        Assert.Equal(NowUtc.AddDays(-25), draft.CreatedAt);
        Assert.Null(draft.ChangeReference);
        Assert.Null(draft.ReasonForRevision);
        Assert.Equal("", draft.CreatedByName);
        Assert.Empty(draft.Files);
        var effective = seen.Revisions.Single(r => r.Id == doc.RevisionId);
        Assert.False(effective.Restricted);
        Assert.Single(effective.Files);

        var full = (await Masters(act).GetByIdAsync(doc.MasterId, doc.AuthorId)).Revisions.Single(r => r.Id == rev2);
        Assert.False(full.Restricted);
        Assert.Equal("CC-2026-77", full.ChangeReference);
    }

    [PostgresFact]
    public async Task Void_documents_are_seen_by_the_same_people_in_the_list_the_counts_and_the_single_read()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        int reviewer;
        await using (var db = Db())
        {
            // A reviewer role without Audit.View.
            var role = new Role { Type = RoleType.Reviewer, Name = $"No audit-{suffix}", IsActive = true };
            db.Roles.Add(role);
            await db.SaveChangesAsync();
            var user = new User { FullName = $"Plain {suffix}", Username = $"plain_{suffix}", PasswordHash = "x", RoleId = role.Id, IsActive = true };
            db.Users.Add(user);
            await db.SaveChangesAsync();
            reviewer = user.Id;
        }

        await using var act = Db();
        var list = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, IncludeCancelledAndVoided: true), reviewer);
        Assert.Empty(list.Items);
        Assert.Equal(0, list.Counts.Void);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Masters(act).GetByIdAsync(doc.MasterId, reviewer));

        var mine = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, View: DocumentLibraryView.Void), _fixture.SeededControllerUserId);
        Assert.Single(mine.Items);
        Assert.Equal(1, mine.Counts.Void);
    }

    // ---------------------------------------------------------------- 14, 15. first opening

    private async Task<(Doc Doc, int Reader, int AssignmentId, int FileId, InMemoryFileStorageService Storage)> ReadingAsync()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var reader = await UserAsync(RoleType.Analyst, "reader");
        var assignmentId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);
        var storage = new InMemoryFileStorageService();
        await using var db = Db();
        var file = await db.RevisionFiles.SingleAsync(f => f.DocumentRevisionId == doc.RevisionId);
        file.StorageKey = await storage.SaveAsync($"rules/{Guid.NewGuid():N}.pdf", PdfBytes);
        await db.SaveChangesAsync();
        return (doc, reader, assignmentId, file.Id, storage);
    }

    [PostgresFact]
    public async Task An_opening_that_lost_the_race_changes_and_records_nothing()
    {
        var (doc, reader, assignmentId, fileId, storage) = await ReadingAsync();
        var earlier = NowUtc.AddMinutes(-1);

        await using (var holder = Db())
        {
            // Another opening has set the time and not committed yet.
            await using var transaction = await holder.Database.BeginTransactionAsync();
            await holder.DocumentTrainingAssignments.Where(a => a.Id == assignmentId)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.OpenedAtUtc, earlier));
            await using var actor = Db();
            var running = Task.Run(() => FileService(actor, storage).GetFileContentAsync(fileId, reader));
            Assert.NotSame(running, await Task.WhenAny(running, Task.Delay(2000)));
            await transaction.CommitAsync();
            await running;
        }

        await using var assert = Db();
        Assert.Equal(earlier, (await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.Id == assignmentId)).OpenedAtUtc);
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == "ReadingDocumentOpened" && a.DocumentRevisionId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task Two_openings_at_once_record_one_event()
    {
        var (doc, reader, _, fileId, storage) = await ReadingAsync();

        await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            await using var db = Db();
            await FileService(db, storage).GetFileContentAsync(fileId, reader);
        })));

        await using var assert = Db();
        Assert.Equal(1, await assert.AuditLogs.AsNoTracking().CountAsync(a => a.ActionCode == "ReadingDocumentOpened" && a.DocumentRevisionId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task The_acknowledgement_context_asks_for_the_opening_first()
    {
        var (_, reader, assignmentId, fileId, storage) = await ReadingAsync();

        await using (var db = Db())
        {
            var before = await Acknowledgements(db).PresentAcknowledgementContextAsync(assignmentId, reader);
            Assert.False(before.CanAcknowledge);
            Assert.Equal("Open the document PDF before you acknowledge it.", before.ValidationMessage);
        }
        await using (var db = Db())
            await FileService(db, storage).GetFileContentAsync(fileId, reader);
        await using var after = Db();
        Assert.True((await Acknowledgements(after).PresentAcknowledgementContextAsync(assignmentId, reader)).CanAcknowledge);
    }

    // ---------------------------------------------------------------- 16, 17, 21. library and review queries

    private sealed class SqlLog : DbCommandInterceptor
    {
        public List<string> Commands { get; } = new();

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Commands.Add(command.CommandText);
            return ValueTask.FromResult(result);
        }
    }

    [PostgresFact]
    public async Task The_library_counts_in_one_query_and_reads_only_the_shown_columns()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var log = new SqlLog();
        await using var db = _fixture.CreateDbContext(log);

        await Masters(db).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code), _fixture.SeededControllerUserId);

        // One total for the page, one grouped query for all the views.
        Assert.Equal(2, log.Commands.Count(c => c.Contains("count(", StringComparison.OrdinalIgnoreCase)));
        Assert.DoesNotContain(log.Commands, c => c.Contains("\"VoidReason\""));
    }

    [PostgresFact]
    public async Task A_review_task_reads_its_findings_once()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        await FindingAsync(taskId, reviewer);
        var log = new SqlLog();
        await using var db = _fixture.CreateDbContext(log);

        var task = await Reviews(db).GetReviewTaskByIdAsync(taskId, reviewer);

        Assert.Single(task.Findings);
        Assert.Single(log.Commands, c => c.Contains("DocumentReviewFindings"));
    }

    [PostgresFact]
    public async Task An_obsolete_document_says_so_has_its_own_view_and_is_not_in_No_PDF()
    {
        var (doc, taskId, approver, _) = await ObsolescenceAsync();
        await using (var db = Db())
            await db.RevisionFiles.Where(f => f.DocumentRevisionId == doc.RevisionId).ExecuteUpdateAsync(s => s.SetProperty(f => f.IsActive, false));
        await using (var db = Db())
            await Approvals(db).ExecuteApprovalDecisionAsync(taskId, Decide(DocumentApprovalDecision.Approve), approver);

        await using var act = Db();
        var user = _fixture.SeededControllerUserId;
        async Task<DocumentLibraryResponse> List(DocumentLibraryView view) =>
            await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, View: view), user);

        var all = await List(DocumentLibraryView.All);
        Assert.Equal("Obsolete", Assert.Single(all.Items).DerivedStatus);
        Assert.Equal(all.TotalCount, all.Counts.All);
        Assert.Equal(1, all.Counts.Obsolete);
        Assert.Equal(0, all.Counts.NoPdf);
        Assert.Single((await List(DocumentLibraryView.Obsolete)).Items);
        Assert.Empty((await List(DocumentLibraryView.NoPdf)).Items);
        Assert.Equal("Obsolete", (await Masters(act).GetByIdAsync(doc.MasterId, user)).DerivedStatus);
        await Assert.ThrowsAsync<BusinessRuleException>(() => Revisions(act).CreateRevisionFromEffectiveAsync(doc.MasterId,
            new CreateRevisionRequest(RevisionType.Major, "Bring the document back into use."), user));
    }

    [PostgresFact]
    public async Task The_review_overdue_filter_and_view_use_the_same_effective_revision()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        await using (var db = Db())
        {
            await db.DocumentRevisions.Where(r => r.Id == doc.RevisionId).ExecuteUpdateAsync(s => s.SetProperty(r => r.NextReviewDate, NowUtc.AddDays(-1)));
            await db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.CurrentEffectiveRevisionId, (int?)null));
        }

        await using var act = Db();
        var user = _fixture.SeededControllerUserId;
        var view = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, View: DocumentLibraryView.ReviewOverdue), user);
        var filter = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, IsOverdue: true), user);
        var not = await Masters(act).GetLibraryAsync(new DocumentLibraryFilterRequest(SearchTerm: doc.Code, IsOverdue: false), user);
        Assert.Single(view.Items);
        Assert.Single(filter.Items);
        Assert.Empty(not.Items);
        Assert.Equal("01", view.Items[0].CurrentEffectiveRevisionNumber);
    }

    // ---------------------------------------------------------------- 18. audit "to"

    [PostgresFact]
    public async Task A_to_instant_with_a_time_zone_stays_that_instant()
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
        async Task<int> Count(DateTime to) => (await AuditTrail(act).SearchAuditLogsAsync(
            new DocumentAuditFilterRequest(DateTo: to, DocumentMasterId: doc.MasterId, ActionCode: "Probe"), _fixture.SeededControllerUserId)).TotalCount;

        Assert.Equal(0, await Count(DateTime.SpecifyKind(NowUtc.Date, DateTimeKind.Utc)));
        Assert.Equal(1, await Count(DateTime.SpecifyKind(NowUtc.Date, DateTimeKind.Unspecified)));
        Assert.Equal(1, await Count(NowUtc));
    }

    // ---------------------------------------------------------------- 19. matrix totals

    [PostgresFact]
    public async Task Training_matrix_totals_count_the_people_and_documents_outside_the_grid()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var suffix = Guid.NewGuid().ToString("N")[..6];
        int roleId;
        List<int> users;
        await using (var db = Db())
        {
            var role = new Role { Type = RoleType.Analyst, Name = $"Totals-{suffix}", IsActive = true };
            db.Roles.Add(role);
            await db.SaveChangesAsync();
            roleId = role.Id;
            var added = Enumerable.Range(0, 205).Select(i => new User
            {
                FullName = $"Totals {i:000}", Username = $"tt_{suffix}_{i}", PasswordHash = "x", RoleId = role.Id, IsActive = true
            }).ToList();
            db.Users.AddRange(added);
            await db.SaveChangesAsync();
            users = added.Select(u => u.Id).ToList();
            var curriculum = new DocumentRoleCurriculum { RoleId = role.Id, Name = $"Totals {suffix}", CreatedByUserId = _fixture.SeededControllerUserId };
            curriculum.Items.Add(new DocumentRoleCurriculumItem { DocumentMasterId = doc.MasterId });
            db.DocumentRoleCurricula.Add(curriculum);
            await db.SaveChangesAsync();
        }
        // The last five by name are outside the 200 the grid holds.
        await AssignmentAsync(doc, users[200], TrainingAssignmentStatus.Acknowledged, NowUtc.AddDays(-1));
        var late = await AssignmentAsync(doc, users[201], TrainingAssignmentStatus.Assigned);
        await AssignmentAsync(doc, users[202], TrainingAssignmentStatus.Assigned);
        int oldRevision;
        await using (var db = Db())
        {
            await db.DocumentTrainingAssignments.Where(a => a.Id == late).ExecuteUpdateAsync(s => s.SetProperty(a => a.DueDateUtc, NowUtc.AddDays(-1)));
            oldRevision = await AddRevisionAsync(db, doc.MasterId, 0, DocumentRevisionStatus.Superseded, doc.AuthorId, withPdf: false);
        }
        await AssignmentAsync(doc, users[203], TrainingAssignmentStatus.Acknowledged, NowUtc.AddDays(-20), oldRevision);

        await using (var db = Db())
        {
            var matrix = await Matrix(db).GetTrainingMatrixGridAsync(new TrainingMatrixFilterDto(RoleId: roleId, DocumentMasterId: doc.MasterId));
            Assert.Equal(200, matrix.TotalUsers);
            Assert.Equal(205, matrix.TotalMatchingUsers);
            Assert.Equal(1, matrix.TotalCompliantCells);
            Assert.Equal(1, matrix.TotalOverdueCells);
            Assert.Equal(1, matrix.TotalSupersededGapCells);
            // One open assignment and 201 people the curriculum requires who have none yet.
            Assert.Equal(202, matrix.TotalPendingCells);
        }

        await using var cleanup = Db();
        await cleanup.Users.Where(u => u.RoleId == roleId).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
    }

    // ---------------------------------------------------------------- 20. cancellation

    // ---------------------------------------------------------------- 13. the new periodic reviewer

    [PostgresFact]
    public async Task A_periodic_review_goes_to_the_department_or_to_QA()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var holder = await UserAsync(RoleType.Reviewer, "holder");
        var taskId = await PeriodicTaskAsync(doc, holder);
        var actor = await DepartmentHeadAsync();
        var qa = await UserAsync(RoleType.Qa, "qa_outside");
        var outsider = await UserAsync(RoleType.Reviewer, "outsider");

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Periodic(db).AssignReviewerAsync(taskId, new AssignPeriodicReviewerRequest(outsider), actor));
            Assert.Equal(MessageCodes.DocumentReassignmentUserNotInDepartment, ex.Code);
        }
        await using (var db = Db())
            await Periodic(db).AssignReviewerAsync(taskId, new AssignPeriodicReviewerRequest(qa), actor);
        await using (var db = Db())
            Assert.Equal(qa, (await db.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).AssignedReviewerUserId);

        // The same rule in the reassignment queue, once the holder is deactivated.
        await DeactivateAsync(qa);
        var otherQa = await UserAsync(RoleType.Qa, "qa_queue");
        await using (var db = Db())
        {
            var candidates = await Reassignments(db).GetCandidatesAsync(ReassignmentItemTypes.PeriodicReview, taskId, actor);
            Assert.Contains(candidates, c => c.UserId == otherQa);
            Assert.DoesNotContain(candidates, c => c.UserId == outsider);
        }
        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Reassignments(db).ReassignAsync(
                new ReassignRequest(ReassignmentItemTypes.PeriodicReview, taskId, outsider, "The reviewer left the company."), actor));
            Assert.Equal(MessageCodes.DocumentReassignmentUserNotInDepartment, ex.Code);
        }
        await using (var db = Db())
            await Reassignments(db).ReassignAsync(new ReassignRequest(ReassignmentItemTypes.PeriodicReview, taskId, otherQa, "The reviewer left the company."), actor);
        await using var assert = Db();
        Assert.Equal(otherQa, (await assert.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).AssignedReviewerUserId);
    }
}
