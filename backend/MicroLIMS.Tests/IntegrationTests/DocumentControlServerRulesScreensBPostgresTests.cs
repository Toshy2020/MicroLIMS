using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The two rules decided on 2026-12-30 with the review and approval screens: an impact assessment is answered
// question by question, and a revision goes to technical review only with its controlled PDF.
public partial class DocumentControlServerRulesPostgresTests
{
    private static SaveImpactAssessmentRequest Answers(bool? training = false, bool? equipment = false) =>
        new(false, null, training, null, false, null, false, null, equipment, null, false, null, false, null, false, null, false, null);

    [Fact]
    public void A_question_left_out_of_the_request_is_read_as_unanswered_not_as_no_impact()
    {
        var request = JsonSerializer.Deserialize<SaveImpactAssessmentRequest>(
            "{\"procedureOrMethodImpact\":false}", new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

        Assert.False(request.ProcedureOrMethodImpact);
        Assert.Null(request.TrainingImpact);
        Assert.Null(request.RelatedDocumentsImpact);
    }

    [PostgresFact]
    public async Task An_impact_assessment_with_an_unanswered_question_is_refused_and_nothing_is_saved()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Revisions(db)
                .SaveImpactAssessmentAsync(doc.RevisionId, Answers(training: null, equipment: null), doc.AuthorId));
            Assert.Equal(MessageCodes.DocumentImpactAssessmentUnanswered, ex.Code);
            Assert.Equal("Training, Equipment", ex.Parameters!["questions"]);
        }

        await using var assert = Db();
        Assert.False(await assert.RevisionImpactAssessments.AsNoTracking().AnyAsync(a => a.DocumentRevisionId == doc.RevisionId));
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == "RevisionImpactAssessmentSaved" && a.DocumentRevisionId == doc.RevisionId));
    }

    [PostgresFact]
    public async Task An_impact_assessment_with_every_question_answered_is_saved_and_audited()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);

        await using (var db = Db())
            await Revisions(db).SaveImpactAssessmentAsync(doc.RevisionId, Answers(), doc.AuthorId);

        await using var assert = Db();
        var saved = await assert.RevisionImpactAssessments.AsNoTracking().SingleAsync(a => a.DocumentRevisionId == doc.RevisionId);
        Assert.True(saved.IsComplete);
        Assert.False(saved.TrainingImpact);
        Assert.Equal(doc.AuthorId, saved.CompletedByUserId);
        var audit = await assert.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.ActionCode == "RevisionImpactAssessmentSaved" && a.DocumentRevisionId == doc.RevisionId);
        Assert.Equal(doc.AuthorId, audit.UserId);
    }

    [PostgresFact]
    public async Task Submitting_for_review_needs_the_controlled_pdf_and_a_word_source_alone_is_not_enough()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var reviewer = await UserAsync(RoleType.Reviewer, "pdf_reviewer");
        var request = new SubmitForReviewRequest { ReviewerUserId = reviewer };

        // The only file left is a Word source.
        await using (var db = Db())
        {
            var file = await db.RevisionFiles.SingleAsync(f => f.DocumentRevisionId == doc.RevisionId);
            file.FileRole = FileRole.SourceFile;
            await db.SaveChangesAsync();
        }

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Reviews(db).SubmitForReviewAsync(doc.RevisionId, request, doc.AuthorId));
            Assert.Equal(MessageCodes.DocumentReviewSubmitRequiresControlledPdf, ex.Code);
        }

        await using (var assert = Db())
        {
            Assert.Equal(DocumentRevisionStatus.Draft,
                (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
            // Only the earlier, completed round of the seed.
            Assert.Equal(1, await assert.DocumentReviewTasks.AsNoTracking().CountAsync(t => t.DocumentRevisionId == doc.RevisionId));
            Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.DocumentRevisionId == doc.RevisionId));
        }

        await using (var db = Db())
        {
            var file = await db.RevisionFiles.SingleAsync(f => f.DocumentRevisionId == doc.RevisionId);
            file.FileRole = FileRole.ControlledPdf;
            await db.SaveChangesAsync();
        }

        await using (var db = Db())
            await Reviews(db).SubmitForReviewAsync(doc.RevisionId, request, doc.AuthorId);

        await using var after = Db();
        Assert.Equal(DocumentRevisionStatus.InReview,
            (await after.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.True(await after.AuditLogs.AsNoTracking().AnyAsync(a => a.DocumentRevisionId == doc.RevisionId && a.UserId == doc.AuthorId));
    }

    // What a window loaded earlier may no longer write.
    private async Task<uint> RevisionVersionAsync(int revisionId)
    {
        await using var db = Db();
        return (await db.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == revisionId)).Version;
    }

    private async Task<uint> PeriodicVersionAsync(int taskId)
    {
        await using var db = Db();
        return (await db.PeriodicReviewTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).Version;
    }

    [PostgresFact]
    public async Task An_impact_assessment_sent_from_a_stale_revision_is_refused_and_the_saved_answers_stay()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var loaded = await RevisionVersionAsync(doc.RevisionId);

        await using (var db = Db())
        {
            db.ExpectedVersion = loaded;
            await Revisions(db).SaveImpactAssessmentAsync(doc.RevisionId, Answers(), doc.AuthorId);
        }

        await using (var db = Db())
        {
            db.ExpectedVersion = loaded;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => Revisions(db)
                .SaveImpactAssessmentAsync(doc.RevisionId, Answers(training: true) with { TrainingDetails = "Retrain all." }, doc.AuthorId));
        }

        await using var assert = Db();
        Assert.False((await assert.RevisionImpactAssessments.AsNoTracking().SingleAsync(a => a.DocumentRevisionId == doc.RevisionId)).TrainingImpact);
        Assert.Equal(1, await assert.AuditLogs.AsNoTracking()
            .CountAsync(a => a.ActionCode == "RevisionImpactAssessmentSaved" && a.DocumentRevisionId == doc.RevisionId));
        Assert.NotEqual(loaded, await RevisionVersionAsync(doc.RevisionId));
    }

    [PostgresFact]
    public async Task A_periodic_review_note_is_not_added_or_resolved_from_a_stale_task()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var reviewer = await UserAsync(RoleType.SectionHead, "note_reviewer");
        var taskId = await PeriodicTaskAsync(doc, reviewer);
        var loaded = await PeriodicVersionAsync(taskId);
        var note = new CreatePeriodicReviewFindingRequest(1, null, "Contact time is out of date.");

        int findingId;
        await using (var db = Db())
        {
            db.ExpectedVersion = loaded;
            findingId = (await Periodic(db).AddFindingAsync(taskId, note, reviewer)).Id;
        }
        await using (var db = Db())
        {
            db.ExpectedVersion = loaded;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => Periodic(db).AddFindingAsync(taskId, note, reviewer));
        }
        await using (var db = Db())
        {
            db.ExpectedVersion = loaded;
            await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => Periodic(db).ResolveFindingAsync(taskId, findingId, reviewer));
        }

        await using (var assert = Db())
        {
            var saved = await assert.PeriodicReviewFindings.AsNoTracking().SingleAsync(f => f.PeriodicReviewTaskId == taskId);
            Assert.Equal(PeriodicReviewFindingStatus.Open, saved.Status);
        }

        var current = await PeriodicVersionAsync(taskId);
        await using (var db = Db())
        {
            db.ExpectedVersion = current;
            await Periodic(db).ResolveFindingAsync(taskId, findingId, reviewer);
        }

        await using var after = Db();
        Assert.Equal(PeriodicReviewFindingStatus.Resolved,
            (await after.PeriodicReviewFindings.AsNoTracking().SingleAsync(f => f.Id == findingId)).Status);
        Assert.NotEqual(current, await PeriodicVersionAsync(taskId));
    }

    [PostgresFact]
    public async Task The_periodic_review_answers_who_may_record_notes_and_who_may_complete_it()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        var assigned = await UserAsync(RoleType.SectionHead, "assigned");
        var sectionHead = await UserAsync(RoleType.SectionHead, "other_head");
        var other = await UserAsync(RoleType.Reviewer, "other_reviewer");
        var taskId = await PeriodicTaskAsync(doc, assigned);

        async Task<PeriodicReviewActionsDto> ActionsFor(int userId)
        {
            await using var db = Db();
            return (await Periodic(db).GetReviewWorkspaceAsync(taskId, userId)).Actions!;
        }

        Assert.Equal(new PeriodicReviewActionsDto(true, true, null), await ActionsFor(assigned));
        Assert.Equal(new PeriodicReviewActionsDto(true, true, null), await ActionsFor(sectionHead));
        Assert.Equal(new PeriodicReviewActionsDto(false, false, "Author"), await ActionsFor(doc.AuthorId));
        var reviewer = await ActionsFor(other);
        Assert.False(reviewer.CanComplete);
        Assert.Contains(reviewer.Reason, new[] { "NotAssigned", "Permission" });

        // The write agrees with the answer.
        await using (var db = Db())
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Periodic(db).CompleteReviewAsync(taskId,
                new CompletePeriodicReviewRequest(PeriodicReviewOutcome.RemainsValid, "Still correct and complete.", null), other));
    }

    [PostgresFact]
    public async Task A_review_task_answers_who_may_decide_and_who_may_answer_each_finding()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var reviewer = await UserAsync(RoleType.Reviewer, "open_reviewer");
        var head = await UserAsync(RoleType.SectionHead, "review_head");
        int taskId;
        await using (var db = Db())
        {
            var task = new DocumentReviewTask
            {
                DocumentRevisionId = doc.RevisionId, AssignedReviewerUserId = reviewer, AssignedByUserId = doc.AuthorId,
                AssignedAt = NowUtc.AddDays(-2), Status = ReviewTaskStatus.Pending, ReviewCycleNumber = 2
            };
            db.DocumentReviewTasks.Add(task);
            await db.SaveChangesAsync();
            taskId = task.Id;
        }
        await using (var db = Db())
            await Reviews(db).AddReviewFindingAsync(taskId, new AddReviewFindingRequest { CommentText = "Contact time missing." }, head);

        async Task<DocumentReviewTaskDto> TaskFor(int userId)
        {
            await using var db = Db();
            return await Reviews(db).GetReviewTaskByIdAsync(taskId, userId);
        }

        var forHead = await TaskFor(head);
        Assert.True(forHead.CanDecide);
        Assert.False(Assert.Single(forHead.Findings).CanRespond);

        var forAuthor = await TaskFor(doc.AuthorId);
        Assert.False(forAuthor.CanDecide);
        Assert.True(forAuthor.CanAnswer);
        Assert.True(Assert.Single(forAuthor.Findings).CanRespond);
        Assert.False(forAuthor.Findings[0].CanVerify);

        // Without an assignment the author of the revision can no longer answer.
        await using (var db = Db())
            await db.DocumentMasterAssignments.Where(a => a.DocumentMasterId == doc.MasterId && a.UserId == doc.AuthorId)
                .ExecuteDeleteAsync();
        var former = await TaskFor(doc.AuthorId);
        Assert.False(former.CanAnswer);
        Assert.False(Assert.Single(former.Findings).CanRespond);
    }

    [PostgresFact]
    public async Task The_obsolescence_dossier_answers_each_segregation_rule_for_its_reader()
    {
        var (doc, taskId, approver, recommender) = await ObsolescenceAsync();

        async Task<ApprovalReadinessDto> ReadinessFor(int userId)
        {
            await using var db = Db();
            return (await Approvals(db).GetApprovalDossierAsync(taskId, userId)).Readiness;
        }

        var forApprover = await ReadinessFor(approver);
        Assert.True(forApprover.IsNotAuthor && forApprover.IsNotTechnicalReviewer && forApprover.IsNotRecommender);
        Assert.False((await ReadinessFor(recommender)).IsNotRecommender);
        Assert.False((await ReadinessFor(doc.TechnicalReviewerId)).IsNotTechnicalReviewer);
    }

    [PostgresFact]
    public async Task A_revision_whose_only_controlled_pdf_is_inactive_cannot_be_submitted()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var reviewer = await UserAsync(RoleType.Reviewer, "inactive_reviewer");
        await using (var db = Db())
            await db.RevisionFiles.Where(f => f.DocumentRevisionId == doc.RevisionId)
                .ExecuteUpdateAsync(s => s.SetProperty(f => f.IsActive, false));

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Reviews(db)
                .SubmitForReviewAsync(doc.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, doc.AuthorId));
            Assert.Equal(MessageCodes.DocumentReviewSubmitRequiresControlledPdf, ex.Code);
        }

        await using var assert = Db();
        Assert.Equal(DocumentRevisionStatus.Draft,
            (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.DocumentRevisionId == doc.RevisionId));
    }
}
