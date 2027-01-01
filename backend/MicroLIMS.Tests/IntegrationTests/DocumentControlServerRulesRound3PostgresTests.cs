using System.Data.Common;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.DTOs.DocumentControl;
using MicroLIMS.Application.Services.DocumentControl;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Batch 1, round 3: the gaps a second review found.
public partial class DocumentControlServerRulesPostgresTests
{
    private static DocumentEffectiveDateService EffectiveDates(MicroLimsDbContext db) =>
        new(db, Audit(db), NullLogger<DocumentEffectiveDateService>.Instance, Training(db), new FixedTimeProvider(Now));

    private static DocumentEscalationService Escalations(MicroLimsDbContext db) =>
        new(db, Audit(db), NullLogger<DocumentEscalationService>.Instance, new FixedTimeProvider(Now));

    private async Task<Doc> ScheduledAsync()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.FutureEffective);
        await using var db = Db();
        await db.DocumentRevisions.Where(r => r.Id == doc.RevisionId)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.EffectiveDate, NowUtc.AddDays(-1)));
        return doc;
    }

    private async Task AssertNotActivatedAndNoErrorAsync(Doc doc)
    {
        await using var assert = Db();
        Assert.Equal(DocumentRevisionStatus.FutureEffective,
            (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.DocumentMasterId == doc.MasterId && (a.ActionCode == "SystemProcessError" || a.ActionCode == "RevisionAutomaticallyActivated")));
    }

    // ---------------------------------------------------------------- 1. effective-date worker

    [PostgresFact]
    public async Task The_activation_waits_for_a_voiding_and_then_leaves_the_document_alone()
    {
        var doc = await ScheduledAsync();
        EffectiveDateProcessingResultDto? result = null;

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, DocumentRecordStatus.Void)),
            async db => result = await EffectiveDates(db).ProcessMaturedRevisionsAsync(NowUtc));

        Assert.Null(ex);
        Assert.DoesNotContain(result!.Failures, f => f.DocumentMasterId == doc.MasterId);
        Assert.DoesNotContain(result.ActivatedTransitions, a => a.DocumentMasterId == doc.MasterId);
        await AssertNotActivatedAndNoErrorAsync(doc);
    }

    [PostgresFact]
    public async Task A_voided_scheduled_revision_is_not_picked_up_and_raises_no_error_on_any_run()
    {
        var doc = await ScheduledAsync();
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);

        for (var run = 0; run < 2; run++)
        {
            int eligible;
            await using (var db = Db())
                eligible = await db.DocumentRevisions.AsNoTracking().CountAsync(r => r.RevisionStatus == DocumentRevisionStatus.FutureEffective
                    && r.EffectiveDate <= NowUtc && r.DocumentMaster.RecordStatus == DocumentRecordStatus.Active);
            await using (var db = Db())
            {
                var result = await EffectiveDates(db).ProcessMaturedRevisionsAsync(NowUtc);
                Assert.Equal(eligible, result.EligibleRevisionsCount);
                Assert.DoesNotContain(result.Failures, f => f.DocumentMasterId == doc.MasterId);
            }
            await AssertNotActivatedAndNoErrorAsync(doc);
        }
    }

    [PostgresFact]
    public async Task The_activation_reads_the_record_status_again_even_if_the_context_already_held_the_document()
    {
        var doc = await ScheduledAsync();
        await using var act = Db();
        // The context tracks the document while it is still Active, as after an earlier step of the same run.
        Assert.Equal(DocumentRecordStatus.Active, (await act.DocumentMasters.SingleAsync(m => m.Id == doc.MasterId)).RecordStatus);
        EffectiveDateProcessingResultDto? result = null;

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, DocumentRecordStatus.Void)),
            async _ => result = await EffectiveDates(act).ProcessMaturedRevisionsAsync(NowUtc));

        Assert.Null(ex);
        Assert.DoesNotContain(result!.ActivatedTransitions, a => a.DocumentMasterId == doc.MasterId);
        await AssertNotActivatedAndNoErrorAsync(doc);
    }

    // ---------------------------------------------------------------- a finding belongs to its document

    [PostgresFact]
    public async Task A_finding_of_another_document_cannot_become_a_change_item()
    {
        var reviewer = await UserAsync(RoleType.Reviewer, "conv");
        var own = await DocumentAsync(DocumentRevisionStatus.Draft);
        var other = await DocumentAsync(DocumentRevisionStatus.Draft);
        var ownFinding = await FindingAsync(await OpenReviewTaskAsync(own.RevisionId, reviewer), reviewer, ReviewFindingStatus.Open, null);
        var otherFinding = await FindingAsync(await OpenReviewTaskAsync(other.RevisionId, reviewer), reviewer, ReviewFindingStatus.Open, null);
        var request = new ConvertFindingRequest("Procedure", "Taken over from the review.", "Procedural");

        await using (var act = Db())
            await Assert.ThrowsAsync<KeyNotFoundException>(() => Revisions(act).ConvertFindingToChangeItemAsync(own.RevisionId, otherFinding, request, own.AuthorId));
        await using (var act = Db())
            await Revisions(act).ConvertFindingToChangeItemAsync(own.RevisionId, ownFinding, request, own.AuthorId);

        await using var assert = Db();
        var item = Assert.Single(await assert.RevisionChangeItems.AsNoTracking().Where(c => c.DocumentRevisionId == own.RevisionId && c.OriginatingReviewFindingId != null).ToListAsync());
        Assert.Equal(ownFinding, item.OriginatingReviewFindingId);
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.ActionCode == "ReviewFindingConvertedToChangeItem" && a.DocumentMasterId == own.MasterId && a.UserId == own.AuthorId));
    }

    // ---------------------------------------------------------------- 2. the master lock

    [PostgresFact]
    public async Task Cancelling_a_draft_waits_for_a_voiding_and_is_then_refused()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);

        var ex = await RunBehindAsync(doc.MasterId,
            db => db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, DocumentRecordStatus.Void)),
            db => Masters(db).CancelDraftRevisionAsync(doc.RevisionId, new CancelDraftRevisionRequest("Not needed any more."), _fixture.SeededControllerUserId));

        Assert.Equal(MessageCodes.DocumentVoidedNoWorkflow, Assert.IsType<BusinessRuleException>(ex).Code);
        await using var assert = Db();
        Assert.Equal(DocumentRevisionStatus.Draft,
            (await assert.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);
    }

    [PostgresFact]
    public async Task Adding_and_acting_on_a_finding_wait_for_a_voiding_of_the_document()
    {
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var actions = new (string Name, ReviewFindingStatus Status, Func<MicroLimsDbContext, int, int, int, Task> Act)[]
        {
            ("add", ReviewFindingStatus.Open, (db, task, finding, author) =>
                Reviews(db).AddReviewFindingAsync(task, new AddReviewFindingRequest { CommentText = "Another point." }, reviewer)),
            ("respond", ReviewFindingStatus.Open, (db, task, finding, author) => Reviews(db).RespondToFindingAsync(finding, Answer, author)),
            ("verify", ReviewFindingStatus.AuthorResponded, (db, task, finding, author) => Reviews(db).VerifyFindingAsync(finding, Verification, reviewer)),
            ("reopen", ReviewFindingStatus.AuthorResponded, (db, task, finding, author) => Reviews(db).ReopenFindingAsync(finding, Reopening, reviewer)),
            ("resolve", ReviewFindingStatus.ReviewerVerified, (db, task, finding, author) => Reviews(db).ResolveFindingAsync(finding, reviewer))
        };

        foreach (var (name, status, act) in actions)
        {
            var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
            var taskId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
            var findingId = await FindingAsync(taskId, reviewer, status, status == ReviewFindingStatus.Open ? null : doc.AuthorId);

            var ex = await RunBehindAsync(doc.MasterId,
                db => db.DocumentMasters.Where(m => m.Id == doc.MasterId).ExecuteUpdateAsync(s => s.SetProperty(m => m.RecordStatus, DocumentRecordStatus.Void)),
                db => act(db, taskId, findingId, doc.AuthorId));

            Assert.True(ex is BusinessRuleException { Code: MessageCodes.DocumentVoidedNoWorkflow }, $"{name}: {ex?.GetType().Name} {ex?.Message}");
            await using var assert = Db();
            Assert.Equal(1, await assert.DocumentReviewFindings.AsNoTracking().CountAsync(f => f.DocumentReviewTaskId == taskId));
            Assert.Equal(status, await FindingStatusAsync(findingId));
        }
    }

    // ---------------------------------------------------------------- 3. a voided document is read only

    // Everything the module holds about one document, to show that nothing moved.
    private async Task<string> FingerprintAsync(int masterId)
    {
        await using var db = Db();
        return JsonSerializer.Serialize(new object[]
        {
            await db.DocumentMasters.AsNoTracking().Where(m => m.Id == masterId)
                .Select(m => new { m.Title, m.RecordStatus, m.CompanyDocumentCode, m.DocumentOwnerUserId, m.ModifiedAt }).ToListAsync(),
            await db.DocumentRevisions.AsNoTracking().Where(r => r.DocumentMasterId == masterId).OrderBy(r => r.Id)
                .Select(r => new { r.Id, r.RevisionStatus }).ToListAsync(),
            await db.RevisionFiles.AsNoTracking().Where(f => f.DocumentRevision.DocumentMasterId == masterId).OrderBy(f => f.Id)
                .Select(f => new { f.Id, f.IsActive }).ToListAsync(),
            await db.RevisionChangeItems.AsNoTracking().Where(c => c.DocumentRevision.DocumentMasterId == masterId).OrderBy(c => c.Id)
                .Select(c => new { c.Id, c.IsActive, c.SectionTitle, c.Status }).ToListAsync(),
            await db.RevisionImpactAssessments.AsNoTracking().Where(a => a.DocumentRevision.DocumentMasterId == masterId)
                .Select(a => a.Id).ToListAsync(),
            await db.DocumentMasterAssignments.AsNoTracking().Where(a => a.DocumentMasterId == masterId).OrderBy(a => a.Id)
                .Select(a => new { a.Id, a.UserId, a.IsActive }).ToListAsync(),
            await db.DocumentReviewTasks.AsNoTracking().Where(t => t.DocumentRevision.DocumentMasterId == masterId).OrderBy(t => t.Id)
                .Select(t => new { t.Id, t.Status, t.AssignedReviewerUserId }).ToListAsync(),
            await db.DocumentReviewFindings.AsNoTracking().Where(f => f.DocumentReviewTask.DocumentRevision.DocumentMasterId == masterId)
                .OrderBy(f => f.Id).Select(f => new { f.Id, f.Status, f.AuthorResponse }).ToListAsync(),
            await db.DocumentApprovalTasks.AsNoTracking().Where(t => t.DocumentRevision.DocumentMasterId == masterId).OrderBy(t => t.Id)
                .Select(t => new { t.Id, t.Status, t.AssignedApproverUserId }).ToListAsync(),
            await db.PeriodicReviewTasks.AsNoTracking().Where(t => t.DocumentMasterId == masterId).OrderBy(t => t.Id)
                .Select(t => new { t.Id, t.Status, t.AssignedReviewerUserId }).ToListAsync(),
            await db.PeriodicReviewFindings.AsNoTracking().Where(f => f.PeriodicReviewTask.DocumentMasterId == masterId).OrderBy(f => f.Id)
                .Select(f => new { f.Id, f.Status }).ToListAsync(),
            await db.DocumentTrainingAssignments.AsNoTracking().Where(a => a.DocumentMasterId == masterId).OrderBy(a => a.Id)
                .Select(a => new { a.Id, a.Status, a.OpenedAtUtc }).ToListAsync(),
            await db.DocumentEscalationRecords.AsNoTracking().Where(e => e.DocumentMasterId == masterId)
                .Select(e => new { e.Id, e.Status }).ToListAsync()
        });
    }

    [PostgresFact]
    public async Task Every_writing_method_of_the_module_refuses_a_voided_document()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var controller = _fixture.SeededControllerUserId;
        var head = await DepartmentHeadAsync();
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var holder = await UserAsync(RoleType.Reviewer, "holder");
        var approver = await UserAsync(RoleType.SectionHead, "approver");
        var periodicHolder = await UserAsync(RoleType.Reviewer, "periodic_holder");
        var assignee = await UserAsync(RoleType.Reviewer, "assignee");
        var reader = await UserAsync(RoleType.Analyst, "reader");
        var replacement = await UserAsync(RoleType.SectionHead, "replacement");
        await MemberAsync(replacement);

        var reviewId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        var openFinding = await FindingAsync(reviewId, reviewer);
        var answered = await FindingAsync(reviewId, reviewer, ReviewFindingStatus.AuthorResponded, doc.AuthorId);
        var verified = await FindingAsync(reviewId, reviewer, ReviewFindingStatus.ReviewerVerified, doc.AuthorId);
        var heldReviewId = await OpenReviewTaskAsync(doc.RevisionId, holder, cycle: 3);
        var approvalId = await ApprovalTaskAsync(doc, approver);
        var periodicId = await PeriodicTaskAsync(doc, periodicHolder);
        var trainingId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);
        int changeItemId, noteId, assignmentId, escalationId;
        await using (var db = Db())
        {
            var item = new RevisionChangeItem
            {
                DocumentRevisionId = doc.RevisionId, SectionNumber = "4", SectionTitle = "Incubation", DescriptionOfChange = "Temperature.",
                ChangeRationale = "Audit.", ChangeCategory = "Modification", CreatedByUserId = doc.AuthorId, CreatedAt = NowUtc.AddDays(-1)
            };
            var note = new PeriodicReviewFinding
            {
                PeriodicReviewTaskId = periodicId, NoteText = "Check the form number.", CreatedByUserId = periodicHolder,
                Status = PeriodicReviewFindingStatus.Open
            };
            var assignment = new DocumentMasterAssignment
            {
                DocumentMasterId = doc.MasterId, UserId = assignee, AssignmentRole = AssignmentRole.TechnicalReviewer,
                IsActive = true, AssignedByUserId = controller, AssignedAt = NowUtc.AddDays(-1)
            };
            var escalation = new DocumentEscalationRecord
            {
                DocumentTrainingAssignmentId = trainingId, DocumentMasterId = doc.MasterId, DocumentRevisionId = doc.RevisionId,
                AssignedUserId = reader, DueDateUtc = NowUtc.AddDays(-5), EscalationLevel = DocumentEscalationLevel.Overdue,
                ScheduledTriggerUtc = NowUtc.AddDays(-4), ExecutedAtUtc = NowUtc.AddDays(-4), CreatedAtUtc = NowUtc.AddDays(-4),
                EscalationReason = "Overdue."
            };
            db.AddRange(item, note, assignment, escalation);
            await db.SaveChangesAsync();
            (changeItemId, noteId, assignmentId, escalationId) = (item.Id, note.Id, assignment.Id, escalation.Id);
        }
        await DeactivateAsync(holder);
        await DeactivateAsync(periodicHolder);
        await DeactivateAsync(assignee);
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);
        var before = await FingerprintAsync(doc.MasterId);

        const string general = MessageCodes.DocumentVoidedNoWorkflow;
        var metadata = new UpdateDocumentMasterDraftRequest(doc.Code, "Another title", _fixture.SeededDocTypeId, _fixture.SeededDepartmentId,
            _fixture.SeededSectionId, controller, DocumentConfidentiality.Internal);
        var impact = new SaveImpactAssessmentRequest(false, null, false, null, false, null, false, null, false, null, false, null,
            false, null, false, null, false, null);
        var actions = new (string Name, string Code, Func<MicroLimsDbContext, Task> Act)[]
        {
            ("metadata", MessageCodes.DocumentVoidedCannotEdit, db => Masters(db).UpdateDraftMetadataAsync(doc.MasterId, metadata, controller)),
            ("void again", MessageCodes.DocumentMasterAlreadyVoided, db => Masters(db).VoidMasterAsync(doc.MasterId, new VoidDocumentMasterRequest("Registered by mistake."), controller)),
            ("cancel draft", general, db => Masters(db).CancelDraftRevisionAsync(doc.RevisionId, new CancelDraftRevisionRequest("Not needed any more."), controller)),
            ("add assignment", MessageCodes.DocumentVoidedCannotAddAssignments, db => Masters(db).AddOrUpdateAssignmentAsync(doc.MasterId, new CreateAssignmentRequest(reviewer, AssignmentRole.TechnicalReviewer), controller)),
            ("remove assignment", general, db => Masters(db).RemoveAssignmentAsync(doc.MasterId, assignmentId, controller)),
            ("new revision", MessageCodes.DocumentVoidedCannotCreateRevision, db => Revisions(db).CreateRevisionFromEffectiveAsync(doc.MasterId, new CreateRevisionRequest(RevisionType.Major, "Update after the audit."), controller)),
            ("add change item", general, db => Revisions(db).AddChangeItemAsync(doc.RevisionId, new AddChangeItemRequest("5", "Media", "Change.", "Audit.", "Modification"), controller)),
            ("update change item", general, db => Revisions(db).UpdateChangeItemAsync(changeItemId, new UpdateChangeItemRequest("4", "Other", "Change.", "Audit.", "Modification", RevisionChangeItemStatus.Addressed), controller)),
            ("remove change item", general, db => Revisions(db).DeactivateChangeItemAsync(changeItemId, controller)),
            ("convert finding", general, db => Revisions(db).ConvertFindingToChangeItemAsync(doc.RevisionId, openFinding, new ConvertFindingRequest("Incubation", "Audit.", "Modification"), controller)),
            ("impact assessment", general, db => Revisions(db).SaveImpactAssessmentAsync(doc.RevisionId, impact, controller)),
            ("upload file", general, db => FileService(db, new InMemoryFileStorageService()).UploadRevisionFileAsync(doc.RevisionId, FileRole.ControlledPdf, "new.pdf", "application/pdf", PdfBytes, controller)),
            ("submit", general, db => Reviews(db).SubmitForReviewAsync(doc.RevisionId, new SubmitForReviewRequest { ReviewerUserId = reviewer }, head)),
            ("add finding", general, db => Reviews(db).AddReviewFindingAsync(reviewId, new AddReviewFindingRequest { CommentText = "Another point." }, reviewer)),
            ("respond", general, db => Reviews(db).RespondToFindingAsync(openFinding, Answer, doc.AuthorId)),
            ("verify", general, db => Reviews(db).VerifyFindingAsync(answered, Verification, reviewer)),
            ("reopen", general, db => Reviews(db).ReopenFindingAsync(answered, Reopening, reviewer)),
            ("resolve", general, db => Reviews(db).ResolveFindingAsync(verified, reviewer)),
            ("review decision", general, db => Reviews(db).DecideReviewAsync(reviewId, new ReviewDecisionRequest { Decision = ReviewDecision.ReturnForCorrection, ReviewNotes = "Please correct." }, reviewer)),
            ("create approval task", general, db => Approvals(db).CreateApprovalTaskAsync(doc.RevisionId, new CreateApprovalTaskRequest(approver), controller)),
            ("approval decision", general, db => Approvals(db).ExecuteApprovalDecisionAsync(approvalId, Decide(DocumentApprovalDecision.Decline, "Not acceptable as written."), approver)),
            ("periodic add finding", general, db => Periodic(db).AddFindingAsync(periodicId, new CreatePeriodicReviewFindingRequest(1, "4", "Another note."), periodicHolder)),
            ("periodic resolve finding", general, db => Periodic(db).ResolveFindingAsync(periodicId, noteId, controller)),
            ("periodic assign reviewer", general, db => Periodic(db).AssignReviewerAsync(periodicId, new AssignPeriodicReviewerRequest(replacement), head)),
            ("periodic complete", general, db => Periodic(db).CompleteReviewAsync(periodicId, new CompletePeriodicReviewRequest(PeriodicReviewOutcome.RemainsValid, "Reviewed, no change."), controller)),
            ("reassign assignment", general, db => Reassignments(db).ReassignAsync(new ReassignRequest("Assignment", assignmentId, replacement, Reason), head)),
            ("reassign review task", general, db => Reassignments(db).ReassignAsync(new ReassignRequest("ReviewTask", heldReviewId, replacement, Reason), head)),
            ("reassign approval task", general, async db =>
            {
                await DeactivateAsync(approver);
                await Reassignments(db).ReassignAsync(new ReassignRequest("ApprovalTask", approvalId, replacement, Reason), head);
            }),
            ("reassign periodic review", general, db => Reassignments(db).ReassignAsync(new ReassignRequest("PeriodicReview", periodicId, replacement, Reason), head)),
            ("assign reading", general, db => Training(db).AssignToUsersAsync(new ManualTrainingAssignmentRequest(doc.RevisionId, new List<int> { replacement }), controller)),
            ("assign reading to a group", general, db => Training(db).AssignToGroupAsync(new BulkGroupAssignmentRequest(doc.RevisionId, DepartmentId: _fixture.SeededDepartmentId), controller)),
            ("acknowledge", MessageCodes.DocumentAcknowledgeMasterNotActive, db => Acknowledgements(db).AcknowledgeAssignmentAsync(new AcknowledgementSubmissionRequest(trainingId, doc.RevisionId, true), reader)),
            ("reading progress", general, db => Acknowledgements(db).RecordReadingProgressAsync(new ReadingProgressUpdateRequest(trainingId, doc.RevisionId, 50), reader)),
            ("resolve escalation", general, db => Escalations(db).ResolveEscalationAsync(new ResolveEscalationRequest(escalationId, "Handled with the reader."), controller))
        };

        var wrong = new List<string>();
        foreach (var (name, code, act) in actions)
        {
            await using var db = Db();
            var ex = await Record.ExceptionAsync(() => act(db));
            if (ex is not BusinessRuleException refused || refused.Code != code)
                wrong.Add($"{name}: {ex?.GetType().Name ?? "accepted"} {(ex as BusinessRuleException)?.Code} {ex?.Message}");
        }
        Assert.True(wrong.Count == 0, string.Join(Environment.NewLine, wrong));

        // System runs do not refuse, they leave the document alone.
        await using (var db = Db())
            Assert.Empty((await Training(db).ProcessEffectiveRevisionCascadeAsync(doc.RevisionId)).CreatedAssignmentIds);

        Assert.Equal(before, await FingerprintAsync(doc.MasterId));
    }

    [PostgresFact]
    public async Task A_voided_scheduled_or_effective_revision_gets_no_reading_task_and_no_first_opening()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        // A reader who may still view a voided document (Section Head): the view must not record an opening.
        var reader = await UserAsync(RoleType.SectionHead, "reader");
        var other = await UserAsync(RoleType.Analyst, "other");
        await using (var db = Db())
        {
            db.DocumentMasterAssignments.Add(new DocumentMasterAssignment
            {
                DocumentMasterId = doc.MasterId, UserId = other, AssignmentRole = AssignmentRole.Owner,
                IsActive = true, AssignedByUserId = _fixture.SeededControllerUserId, AssignedAt = NowUtc.AddDays(-1)
            });
            await db.SaveChangesAsync();
        }
        var assignmentId = await AssignmentAsync(doc, reader, TrainingAssignmentStatus.Assigned);
        var storage = new InMemoryFileStorageService();
        int fileId;
        await using (var db = Db())
        {
            var file = await db.RevisionFiles.SingleAsync(f => f.DocumentRevisionId == doc.RevisionId && f.FileRole == FileRole.ControlledPdf);
            file.StorageKey = await storage.SaveAsync(file.StorageKey, PdfBytes);
            file.ContentSha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(PdfBytes));
            fileId = file.Id;
            await db.SaveChangesAsync();
        }
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);

        await using (var db = Db())
            Assert.Empty((await Training(db).ProcessEffectiveRevisionCascadeAsync(doc.RevisionId)).CreatedAssignmentIds);
        await using (var db = Db())
            await FileService(db, storage).GetFileContentAsync(fileId, reader, false);

        await using var assert = Db();
        var assignment = await assert.DocumentTrainingAssignments.AsNoTracking().SingleAsync(a => a.DocumentMasterId == doc.MasterId);
        Assert.Equal(assignmentId, assignment.Id);
        Assert.Null(assignment.OpenedAtUtc);
    }

    [PostgresFact]
    public async Task The_source_file_of_a_voided_document_follows_the_void_rule()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        int fileId;
        await using (var db = Db())
        {
            var file = new RevisionFile
            {
                DocumentRevisionId = doc.RevisionId, FileRole = FileRole.SourceFile, FileName = "source.docx",
                ContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", SizeBytes = 4,
                ContentSha256 = new string('A', 64), StorageKey = "source", IsActive = true, FileVersion = 1,
                UploadedAt = NowUtc.AddDays(-1), UploadedByUserId = doc.AuthorId
            };
            db.RevisionFiles.Add(file);
            await db.SaveChangesAsync();
            fileId = file.Id;
        }
        await using (var db = Db())
            Assert.True(await new DocumentAuthorizationService(db).CanAccessSourceFileAsync(fileId, doc.AuthorId));
        await SetRecordStatusAsync(doc.MasterId, DocumentRecordStatus.Void);

        await using var check = Db();
        var auth = new DocumentAuthorizationService(check);
        Assert.False(await auth.CanAccessSourceFileAsync(fileId, doc.AuthorId));
        Assert.True(await auth.CanAccessSourceFileAsync(fileId, _fixture.SeededControllerUserId));
    }

    // ---------------------------------------------------------------- 4. the answerer is not the next reviewer

    [PostgresFact]
    public async Task Whoever_answered_an_unresolved_finding_cannot_be_the_next_reviewer()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var head = await DepartmentHeadAsync();
        var answerer = await UserAsync(RoleType.Reviewer, "answerer");
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, doc.TechnicalReviewerId);
        var findingId = await FindingAsync(taskId, doc.TechnicalReviewerId, ReviewFindingStatus.AuthorResponded, answerer);
        await using (var db = Db())
            await db.DocumentReviewTasks.Where(t => t.Id == taskId)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.Status, ReviewTaskStatus.ReturnedForCorrection));
        var request = new SubmitForReviewRequest { ReviewerUserId = answerer };

        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Reviews(db).SubmitForReviewAsync(doc.RevisionId, request, head));
            Assert.Equal(MessageCodes.DocumentReviewerAnsweredFinding, ex.Code);
        }
        await using (var db = Db())
            Assert.Equal(DocumentRevisionStatus.Draft, (await db.DocumentRevisions.AsNoTracking().SingleAsync(r => r.Id == doc.RevisionId)).RevisionStatus);

        // Once the finding is resolved, the same person may review.
        await using (var db = Db())
            await db.DocumentReviewFindings.Where(f => f.Id == findingId)
                .ExecuteUpdateAsync(s => s.SetProperty(f => f.Status, ReviewFindingStatus.Resolved));
        await using (var db = Db())
            await Reviews(db).SubmitForReviewAsync(doc.RevisionId, request, head);
        await using (var db = Db())
            Assert.True(await db.DocumentReviewTasks.AsNoTracking().AnyAsync(t => t.DocumentRevisionId == doc.RevisionId
                && t.AssignedReviewerUserId == answerer && t.Status == ReviewTaskStatus.Pending));
    }

    [PostgresFact]
    public async Task Reassigning_a_review_does_not_go_to_whoever_answered_an_unresolved_finding()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.InReview);
        var head = await DepartmentHeadAsync();
        var holder = await UserAsync(RoleType.Reviewer, "holder");
        var answerer = await UserAsync(RoleType.Reviewer, "answerer");
        var free = await UserAsync(RoleType.Reviewer, "free");
        await MemberAsync(answerer, free);
        var taskId = await OpenReviewTaskAsync(doc.RevisionId, holder);
        await FindingAsync(taskId, holder, ReviewFindingStatus.AuthorResponded, answerer);
        await DeactivateAsync(holder);

        await using (var db = Db())
        {
            var candidates = await Reassignments(db).GetCandidatesAsync("ReviewTask", taskId, head);
            Assert.DoesNotContain(candidates, c => c.UserId == answerer);
            Assert.Contains(candidates, c => c.UserId == free);
        }
        await using (var db = Db())
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Reassignments(db).ReassignAsync(new ReassignRequest("ReviewTask", taskId, answerer, Reason), head));
            Assert.Equal(MessageCodes.DocumentReviewerAnsweredFinding, ex.Code);
        }
        await using (var db = Db())
            Assert.Equal(holder, (await db.DocumentReviewTasks.AsNoTracking().SingleAsync(t => t.Id == taskId)).AssignedReviewerUserId);
    }

    // ---------------------------------------------------------------- 5. one meaning of "effective"

    [PostgresFact]
    public async Task No_next_revision_is_proposed_from_a_pointer_to_a_revision_that_is_not_in_force()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Obsolete);
        await using (var db = Db())
            await db.DocumentMasters.Where(m => m.Id == doc.MasterId)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.CurrentEffectiveRevisionId, doc.RevisionId));

        await using var act = Db();
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            Revisions(act).ProposeNextRevisionAsync(doc.MasterId, RevisionType.Major, _fixture.SeededControllerUserId));

        Assert.Equal(MessageCodes.DocumentNoEffectiveRevisionCannotPropose, ex.Code);
    }

    [PostgresFact]
    public async Task The_approval_dossier_restricts_unreadable_revisions_and_says_obsolete()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.AwaitingApproval);
        var approver = await UserAsync(RoleType.Analyst, "plain_approver");
        int sibling;
        await using (var db = Db())
        {
            sibling = await AddRevisionAsync(db, doc.MasterId, 0, DocumentRevisionStatus.Cancelled, doc.AuthorId);
            await db.DocumentRevisions.Where(r => r.Id == sibling)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.ReasonForRevision, "Internal reason."));
        }
        var taskId = await ApprovalTaskAsync(doc, approver);

        await using (var db = Db())
        {
            var dossier = await Approvals(db).GetApprovalDossierAsync(taskId, approver);
            var other = dossier.Master.Revisions.Single(r => r.Id == sibling);
            Assert.True(other.Restricted);
            Assert.Null(other.ReasonForRevision);
            Assert.False(dossier.Master.Revisions.Single(r => r.Id == doc.RevisionId).Restricted);
            Assert.Null(dossier.Master.DerivedStatus);
        }

        await using (var db = Db())
            await db.DocumentRevisions.Where(r => r.Id == doc.RevisionId)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.RevisionStatus, DocumentRevisionStatus.Obsolete));
        await using (var db = Db())
            Assert.Equal("Obsolete", (await Approvals(db).GetApprovalDossierAsync(taskId, approver)).Master.DerivedStatus);
    }

    // ---------------------------------------------------------------- 6. department curricula in the matrix

    [PostgresFact]
    public async Task A_department_curriculum_is_required_only_of_that_departments_role_members()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Effective);
        int roleId, member, outsider;
        await using (var db = Db())
        {
            var role = await AddRoleAsync(db, RoleType.Analyst);
            roleId = role.Id;
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var users = new[] { "member", "outsider" }.Select(n => new User
            {
                FullName = $"Matrix {n}", Username = $"{n}_{suffix}", PasswordHash = "x", RoleId = roleId, IsActive = true
            }).ToArray();
            db.Users.AddRange(users);
            var curriculum = new DocumentRoleCurriculum
            {
                Name = $"Department reading {suffix}", RoleId = roleId, DepartmentId = _fixture.SeededDepartmentId, IsActive = true,
                CreatedByUserId = _fixture.SeededControllerUserId
            };
            curriculum.Items.Add(new DocumentRoleCurriculumItem { DocumentMasterId = doc.MasterId });
            db.DocumentRoleCurricula.Add(curriculum);
            await db.SaveChangesAsync();
            (member, outsider) = (users[0].Id, users[1].Id);
        }
        await MemberAsync(member);

        await using (var db = Db())
        {
            var matrix = await Matrix(db).GetTrainingMatrixGridAsync(new TrainingMatrixFilterDto(RoleId: roleId, DocumentMasterId: doc.MasterId));
            Assert.True(matrix.Cells.Single(c => c.UserId == member).IsRequiredByCurriculum);
            Assert.False(matrix.Cells.Single(c => c.UserId == outsider).IsRequiredByCurriculum);
            Assert.Equal(1, matrix.TotalPendingCells);
        }

        // Leave the shared database as it was for the other classes.
        await using var tidy = Db();
        await tidy.Users.Where(u => u.RoleId == roleId).ExecuteUpdateAsync(s => s.SetProperty(u => u.IsActive, false));
    }

    // ---------------------------------------------------------------- 7. cancellation inside the transaction

    // Cancels the request once the command has written its first row.
    private sealed class CancelAfterFirstWrite(CancellationTokenSource source) : SaveChangesInterceptor
    {
        public override ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result, CancellationToken cancellationToken = default)
        {
            source.Cancel();
            return ValueTask.FromResult(result);
        }
    }

    [PostgresFact]
    public async Task A_request_cancelled_after_its_first_write_leaves_nothing_behind()
    {
        var doc = await DocumentAsync(DocumentRevisionStatus.Draft);
        var reviewer = await UserAsync(RoleType.Reviewer, "open");
        var reviewId = await OpenReviewTaskAsync(doc.RevisionId, reviewer);
        var before = await FingerprintAsync(doc.MasterId);
        using var source = new CancellationTokenSource();

        await using (var db = _fixture.CreateDbContext(new CancelAfterFirstWrite(source)))
        {
            var ex = await Record.ExceptionAsync(() => Masters(db).VoidMasterAsync(doc.MasterId,
                new VoidDocumentMasterRequest("Registered by mistake."), _fixture.SeededControllerUserId, source.Token));
            Assert.True(source.IsCancellationRequested);
            Assert.True(ex is OperationCanceledException, $"{ex?.GetType().Name} {ex?.Message}");
        }

        Assert.Equal(before, await FingerprintAsync(doc.MasterId));
        await using var assert = Db();
        Assert.Equal(ReviewTaskStatus.InProgress, (await assert.DocumentReviewTasks.AsNoTracking().SingleAsync(t => t.Id == reviewId)).Status);
        Assert.False(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.DocumentMasterId == doc.MasterId));
    }
}
