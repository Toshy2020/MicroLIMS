using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.DocumentControl;

internal static class DocumentGuards
{
    // Voiding, approving (a revision or an obsolescence) and creating a revision exclude each other per document:
    // each takes this row lock and reads the document's state only after it. Held until the transaction ends.
    public static async Task LockMasterAsync(IMicroLimsDbContext db, int? documentMasterId, CancellationToken cancellationToken)
    {
        if (documentMasterId is not int id || !db.Database.IsRelational()) return;
        await db.Database.ExecuteSqlInterpolatedAsync($"""SELECT 1 FROM "DocumentMasters" WHERE "Id" = {id} FOR UPDATE""", cancellationToken);
    }

    public static Task LockMasterOfRevisionAsync(IMicroLimsDbContext db, int revisionId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentRevisions.Where(r => r.Id == revisionId).Select(r => (int?)r.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfApprovalTaskAsync(IMicroLimsDbContext db, int taskId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentApprovalTasks.Where(t => t.Id == taskId).Select(t => (int?)t.DocumentRevision.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfReviewTaskAsync(IMicroLimsDbContext db, int taskId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentReviewTasks.Where(t => t.Id == taskId).Select(t => (int?)t.DocumentRevision.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfChangeItemAsync(IMicroLimsDbContext db, int changeItemId, CancellationToken cancellationToken) =>
        LockAsync(db, db.RevisionChangeItems.Where(c => c.Id == changeItemId).Select(c => (int?)c.DocumentRevision.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfFindingAsync(IMicroLimsDbContext db, int findingId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentReviewFindings.Where(f => f.Id == findingId).Select(f => (int?)f.DocumentReviewTask.DocumentRevision.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfAssignmentAsync(IMicroLimsDbContext db, int assignmentId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentTrainingAssignments.Where(a => a.Id == assignmentId).Select(a => (int?)a.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfEscalationAsync(IMicroLimsDbContext db, int recordId, CancellationToken cancellationToken) =>
        LockAsync(db, db.DocumentEscalationRecords.Where(e => e.Id == recordId).Select(e => (int?)e.DocumentMasterId), cancellationToken);

    public static Task LockMasterOfPeriodicTaskAsync(IMicroLimsDbContext db, int taskId, CancellationToken cancellationToken) =>
        LockAsync(db, db.PeriodicReviewTasks.Where(t => t.Id == taskId).Select(t => (int?)t.DocumentMasterId), cancellationToken);

    private static async Task LockAsync(IMicroLimsDbContext db, IQueryable<int?> documentMasterId, CancellationToken cancellationToken) =>
        await LockMasterAsync(db, await documentMasterId.FirstOrDefaultAsync(cancellationToken), cancellationToken);

    public const string VoidedMessage = "A voided document is read only.";

    // The one void rule of the module: every writing method goes through it, after the master's row lock.
    // A caller with an older, more specific refusal passes its own code and text.
    public static void EnsureNotVoid(DocumentRecordStatus status,
        string code = MessageCodes.DocumentVoidedNoWorkflow, string message = VoidedMessage)
    {
        if (status == DocumentRecordStatus.Void)
            throw new BusinessRuleException(code, message);
    }

    // FS-1b-068: the author answers while the revision is Draft or in review; the reviewer verifies, reopens or
    // resolves only in a review round (InReview).
    public static void EnsureFindingState(DocumentRevisionStatus status, bool answering)
    {
        if (status == DocumentRevisionStatus.InReview || (answering && status == DocumentRevisionStatus.Draft)) return;
        throw new BusinessRuleException(
            MessageCodes.DocumentReviewFindingRevisionState,
            string.Format(CultureInfo.InvariantCulture, "This finding cannot be changed while the revision is {0}.", status),
            new Dictionary<string, string> { ["status"] = status.ToString() });
    }
}
