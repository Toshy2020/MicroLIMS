using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed class IdentificationQueries(IMicroLimsDbContext db, IUserSectionScopeService scope)
{
    public async Task<IReadOnlyList<IdentificationQueueItem>> ListQueueAsync(int userId, int page, int pageSize,
        CancellationToken ct = default)
    {
        var (sections, configure, confirm) = await QueueScopeAsync(userId, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return await QueueRows(sections, configure, confirm, userId, normalizedPage, size, ct);
    }

    private Task<List<IdentificationQueueItem>> QueueRows(int[] sections, bool configure, bool confirm, int userId,
        int page, int size, CancellationToken ct) =>
        Queue(db, sections, configure, confirm, userId)
            .OrderBy(row => row.AttemptId).Skip(Offset(page, size)).Take(size).ToListAsync(ct);

    // The queue page with the number of all rows waiting for this user, counted by the same query.
    public async Task<PagedResult<IdentificationQueueItem>> QueuePageAsync(int userId, int page, int pageSize,
        CancellationToken ct = default)
    {
        var (sections, configure, confirm) = await QueueScopeAsync(userId, ct);
        var (normalizedPage, size) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        return new()
        {
            Items = await QueueRows(sections, configure, confirm, userId, normalizedPage, size, ct),
            Page = normalizedPage, PageSize = size,
            TotalCount = await Queue(db, sections, configure, confirm, userId).CountAsync(ct)
        };
    }

    private async Task<(int[] Sections, bool Configure, bool Confirm)> QueueScopeAsync(int userId, CancellationToken ct)
    {
        var permissions = new PermissionService(db);
        var configure = await permissions.UserHasPermissionAsync(userId, PermissionConstants.IdentificationConfigure, ct);
        var confirm = await permissions.UserHasPermissionAsync(userId, PermissionConstants.IdentificationConfirm, ct);
        if (!configure && !confirm)
            throw new CodedAccessDeniedException(MessageCodes.IdentificationQueueDenied,
                "You do not have permission to view identification queues.");

        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        var members = await scope.GetMemberSectionIdsAsync(userId, ct);
        return (members.Where(id => readable == null || readable.Contains(id)).ToArray(), configure, confirm);
    }

    internal static IQueryable<IdentificationQueueItem> Queue(IMicroLimsDbContext db, int[] sections,
        bool configure, bool confirm, int userId) =>
        from attempt in db.Set<IdentificationAttempt>().AsNoTracking()
        join isolate in db.Set<Isolate>().AsNoTracking() on attempt.IsolateId equals isolate.Id
        join order in db.TestOrders.AsNoTracking() on isolate.TestOrderId equals order.Id
        join sample in db.Samples.AsNoTracking() on order.SampleId equals sample.Id
        where sections.Contains(order.SectionId) && isolate.VoidedAtUtc == null && sample.Status != SampleStatus.Voided
            && ((configure && attempt.Status == IdentificationStatus.HeldUnmapped)
                || (confirm && attempt.Status == IdentificationStatus.AwaitingConfirmation
                    && attempt.AnalystChoice != null && attempt.RecordedByUserId != userId && attempt.ChosenByUserId != userId
                    // Its replacement is with QA: nothing left for a Section Head until QA refuses or it is withdrawn.
                    && !db.SignatureRequests.Any(r => r.Kind == SignatureRequestKind.IdentificationReplacement
                        && r.Status == SignatureRequestStatus.Waiting && r.EntityId == attempt.Id)))
        select new IdentificationQueueItem
        {
            SampleId = order.SampleId, SampleVersion = sample.Version, TestOrderId = order.Id, SectionId = order.SectionId,
            IsolateId = isolate.Id, IsolateNumber = isolate.Number, AttemptId = attempt.Id,
            Method = attempt.Method, Status = attempt.Status, ReportedName = attempt.ReportedName,
            ReplacesFinalIdentity = isolate.FinalAttemptId != null && attempt.Status == IdentificationStatus.AwaitingConfirmation
                && IdentificationAcceptance.AcceptingChoices.Contains(attempt.AnalystChoice)
        };

    public async Task<IReadOnlyList<IsolateDto>> ListForOrderAsync(int orderId, int userId, int page,
        int pageSize, CancellationToken ct = default, int? workflowStepResultId = null)
    {
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        return await ListAsync(i => i.TestOrderId == orderId
            && (workflowStepResultId == null || i.WorkflowStepResultId == workflowStepResultId), page, pageSize, ct);
    }

    public async Task<IReadOnlyList<IsolateDto>> ListForLocationAsync(int locationId, int userId, int page,
        int pageSize, CancellationToken ct = default)
    {
        var orderId = await db.SampleLocations.AsNoTracking().Where(l => l.Id == locationId)
            .Select(l => (int?)l.TestOrderId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationSourceNotFound, "The isolate source was not found.");
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        return await ListAsync(i => i.TestOrderId == orderId && i.SampleLocationId == locationId, page, pageSize, ct);
    }

    public async Task<IsolateDetails> GetAsync(int id, int userId, int attemptPage,
        int attemptPageSize, CancellationToken ct = default)
    {
        var query = db.Set<Isolate>().AsNoTracking().Where(i => i.Id == id);
        var orderId = await query.Select(i => (int?)i.TestOrderId).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.IdentificationIsolateNotFound, "The isolate was not found.");
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, orderId, SectionAccess.Read, ct);
        var isolate = await query.Select(IsolateDto.Projection).SingleAsync(ct);
        var (page, size) = Paging.Normalize(attemptPage, attemptPageSize, defaultPageSize: 1);
        var attempts = await db.Set<IdentificationAttempt>().AsNoTracking().Where(a => a.IsolateId == id)
            .OrderBy(a => a.Id).Skip(Offset(page, size)).Take(size)
            .Select(AttemptDto.Projection)
            .ToListAsync(ct);
        var signatureIds = attempts.Select(a => a.Id).ToList();
        if (isolate.FinalAttemptId is int finalId)
            signatureIds.Add(finalId);
        var signatures = await ReadSignaturesAsync(signatureIds, ct);

        var replacement = new IdentityReplacementContext(false, false, null);
        IReadOnlyList<QaApprovalManifestation> qaApprovals = [];
        if (isolate.FinalAttemptId != null)
        {
            var order = await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId)
                .Select(o => new { o.SampleId, o.SectionId }).SingleAsync(ct);
            replacement = await IdentificationAcceptance.ReadReplacementContextAsync(db, order.SampleId, order.SectionId, ct);
            qaApprovals = await ReadQaApprovalsAsync(order.SampleId, ct);
        }

        var identities = await ReadFinalIdentitiesAsync(isolate.FinalAttemptId is int idOfFinal ? [idOfFinal] : [], ct);
        var names = await ReadUserNamesAsync(
            [isolate.PickedByUserId, .. attempts.Select(a => a.RecordedByUserId), .. attempts.Select(a => a.ChosenByUserId).OfType<int>()], ct);
        var organismIds = attempts.Select(a => a.OrganismId).OfType<int>().Distinct().ToList();
        var organisms = organismIds.Count == 0 ? [] : await db.Organisms.AsNoTracking().Where(o => organismIds.Contains(o.Id))
            .ToDictionaryAsync(o => o.Id, o => o.ScientificName, ct);
        var waiting = await SignatureRequests.SignatureRequestNotices.ByTargetAsync(db, nameof(Isolate), [id], ct);
        return new IsolateDetails(WithFinalIdentity(isolate, identities, signatures) with { PickedByName = names.GetValueOrDefault(isolate.PickedByUserId) },
            attempts.Select(a => a with
            {
                Signatures = signatures.GetValueOrDefault(a.Id),
                RecordedByName = names.GetValueOrDefault(a.RecordedByUserId),
                ChosenByName = a.ChosenByUserId is int chooser ? names.GetValueOrDefault(chooser) : null,
                OrganismName = a.OrganismId is int organism ? organisms.GetValueOrDefault(organism) : null,
                IdentityText = FinalIdentityText.Display(a.AnalystChoice, FinalIdentityText.OrganismOrGenus(a.AnalystChoice,
                    a.ChosenGenus, a.GenusOnly, a.OrganismId is int mapped ? organisms.GetValueOrDefault(mapped) : null))
            }).ToList(), replacement)
        {
            SampleQaApprovals = qaApprovals, WaitingRequests = waiting.Values.ToList()
        };
    }

    private async Task<IReadOnlyList<IsolateDto>> ListAsync(Expression<Func<Isolate, bool>> filter,
        int page, int pageSize, CancellationToken ct)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        var isolates = await db.Set<Isolate>().AsNoTracking().Where(filter).OrderBy(i => i.Id)
            .Skip(Offset(page, pageSize)).Take(pageSize).Select(IsolateDto.Projection).ToListAsync(ct);
        var finalIds = isolates.Select(i => i.FinalAttemptId).OfType<int>().ToList();
        var signatures = await ReadSignaturesAsync(finalIds, ct);
        var identities = await ReadFinalIdentitiesAsync(finalIds, ct);
        var names = await ReadUserNamesAsync(isolates.Select(i => i.PickedByUserId).ToList(), ct);
        return isolates.Select(i => WithFinalIdentity(i, identities, signatures) with
        {
            PickedByName = names.GetValueOrDefault(i.PickedByUserId)
        }).ToList();
    }

    private static IsolateDto WithFinalIdentity(IsolateDto isolate, Dictionary<int, FinalIdentityDto> identities,
        Dictionary<int, IReadOnlyList<IdentificationManifestation>> signatures) =>
        isolate.FinalAttemptId is int id ? isolate with
        {
            FinalIdentity = identities.GetValueOrDefault(id),
            FinalIdentitySignatures = signatures.GetValueOrDefault(id)
        } : isolate;

    private async Task<Dictionary<int, FinalIdentityDto>> ReadFinalIdentitiesAsync(
        IReadOnlyList<int> attemptIds, CancellationToken ct)
    {
        if (attemptIds.Count == 0)
            return [];
        var rows = await (from attempt in db.Set<IdentificationAttempt>().AsNoTracking()
                          where attemptIds.Contains(attempt.Id)
                          select new
                          {
                              attempt.Id, attempt.AnalystChoice, attempt.ChosenGenus, attempt.GenusOnly,
                              MappedName = db.Organisms.AsNoTracking().Where(o => o.Id == attempt.OrganismId)
                                  .Select(o => o.ScientificName).FirstOrDefault()
                          }).ToListAsync(ct);
        return rows.ToDictionary(row => row.Id, row => new FinalIdentityDto(row.AnalystChoice,
            FinalIdentityText.OrganismOrGenus(row.AnalystChoice, row.ChosenGenus, row.GenusOnly, row.MappedName)));
    }

    private async Task<Dictionary<int, string>> ReadUserNamesAsync(IReadOnlyList<int> userIds, CancellationToken ct)
    {
        var ids = userIds.Distinct().ToList();
        return ids.Count == 0 ? [] : await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id))
            .Select(u => new { u.Id, u.FullName }).ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
    }

    // QA approvals of identification changes are listed for the sample with their printed name, UTC time and meaning:
    // the second signature of a signed request, and the earlier ones signed against the sample itself.
    private async Task<IReadOnlyList<QaApprovalManifestation>> ReadQaApprovalsAsync(int sampleId, CancellationToken ct)
    {
        var prefix = $"[{PostDecisionChangeKind.IdentificationChange}] (v";
        var rows = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => (s.EntityType == ReviewEntityTypes.Sample && s.EntityId == sampleId
                    && s.MeaningOfSignature == SignatureMeaning.ErpCorrectionApproved
                    && s.Comment != null && s.Comment.StartsWith(prefix))
                || db.SignatureRequests.Any(r => r.SampleId == sampleId && r.Kind == SignatureRequestKind.IdentificationReplacement
                    && r.Status == SignatureRequestStatus.Signed && r.SecondSignatureId == s.Id))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new { s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature, s.Comment })
            .ToListAsync(ct);
        return rows.Select(s => new QaApprovalManifestation(s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature,
            ReasonOf(s.Comment))).ToList();
    }

    private async Task<Dictionary<int, IReadOnlyList<IdentificationManifestation>>> ReadSignaturesAsync(
        IReadOnlyList<int> attemptIds, CancellationToken ct)
    {
        if (attemptIds.Count == 0)
            return [];

        // Confirmation and replacement sign only on the terminal transition. Its signed
        // pre-transition version is recorded in Comment, while xmin advances on save.
        var prefixes = IdentificationSignatureComment.Prefixes;
        var (confirm, reject, replace) = (prefixes[0], prefixes[1], prefixes[2]);
        var signatures = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == nameof(IdentificationAttempt) && attemptIds.Contains(s.EntityId)
                && s.MeaningOfSignature == SignatureMeaning.IdentificationConfirmed && s.Comment != null
                && (s.Comment.StartsWith(confirm) || s.Comment.StartsWith(reject) || s.Comment.StartsWith(replace)))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new
            {
                s.EntityId,
                s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature, s.Comment
            }).ToListAsync(ct);
        var bound = from signature in signatures
                    let signed = IdentificationSignatureComment.Parse(signature.Comment)
                    where signed.HasValue
                    select new
                    {
                        signature.EntityId,
                        Manifestation = new IdentificationManifestation(signature.UserFullNameSnapshot, signature.SignedAt,
                            signature.MeaningOfSignature, signed.Value.Version, signed.Value.Decision)
                    };
        // The Section Head's signature of a replacement QA signed too sits on the request.
        var requested = await (
            from request in db.SignatureRequests.AsNoTracking()
            join signature in db.ElectronicSignatures.AsNoTracking() on request.FirstSignatureId equals (int?)signature.Id
            where request.Kind == SignatureRequestKind.IdentificationReplacement
                && request.Status == SignatureRequestStatus.Signed && attemptIds.Contains(request.EntityId)
            select new
            {
                request.EntityId, request.ExpectedVersion,
                signature.UserFullNameSnapshot, signature.SignedAt, signature.MeaningOfSignature
            }).ToListAsync(ct);
        return bound
            .Concat(requested.Select(r => new
            {
                r.EntityId,
                Manifestation = new IdentificationManifestation(r.UserFullNameSnapshot, r.SignedAt, r.MeaningOfSignature,
                    (uint)r.ExpectedVersion, IdentificationDecision.ReplaceFinalIdentity)
            }))
            .OrderBy(s => s.Manifestation.SignedAtUtc)
            .GroupBy(s => s.EntityId)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<IdentificationManifestation>)g.Select(s => s.Manifestation).ToList());
    }

    private static string? ReasonOf(string? comment)
    {
        var end = comment?.IndexOf(") ", StringComparison.Ordinal) ?? -1;
        return comment is null || end < 0 ? null : comment[(end + 2)..];
    }

    private static int Offset(int page, int size) => (int)Math.Min(int.MaxValue, Math.Max(0L, (long)page - 1) * size);
}
