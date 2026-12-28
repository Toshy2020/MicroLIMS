using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record CreateProtocolRequest(string Title, int ItemId, int SectionId, StabilityStudyType StudyType, string Reason);
public sealed record ProtocolDraft(IReadOnlyList<StabilityBatchDraft> Batches, IReadOnlyList<StabilityConditionDraft> Conditions);
public sealed record StabilityBatchDraft(string BatchNumber, DateOnly? MfgDate, DateOnly? ExpDate, string? BatchSize, string? PackagingDescription);
public sealed record StabilityConditionDraft(int StorageConditionId, string Pack, string? Orientation, int UnitsPerPullSpare,
    IReadOnlyList<StabilityTimePointDraft> TimePoints);
public sealed record StabilityTimePointDraft(int Months, int WindowDaysBefore, int WindowDaysAfter, int UnitsRequired, IReadOnlyList<string> TestCodes);
public sealed record StabilityProtocolDetail(StabilityProtocolResponse Protocol, IReadOnlyList<StabilityBatchResponse> Batches,
    IReadOnlyList<StabilityConditionResponse> Conditions, IReadOnlyList<StabilityTimePointResponse> TimePoints, IReadOnlyList<StabilityTimePointTestResponse> Tests,
    IReadOnlyList<StabilityAmendmentResponse> Amendments, IReadOnlyList<StabilityDiscontinuationResponse> Discontinuations,
    IReadOnlyList<StabilityLimitSetResponse> LimitSets, IReadOnlyList<StabilityLimitResponse> Limits, IReadOnlyList<StabilitySignature> Signatures)
{
    public IReadOnlyDictionary<string, string> SignatureMeanings => StabilitySignature.Meanings;
    public IReadOnlyList<StabilityChamberOption> Chambers { get; init; } = [];
    public IReadOnlyList<string> TestCodes { get; init; } = [];
}
public sealed record StabilityChamberOption(int Id, string Code, string Name, uint Version, bool CalibrationCurrent, int? StorageConditionId);
public sealed record StabilitySignature(int Id, string EntityType, int EntityId, string Signer, DateTime SignedAtUtc, SignatureMeaning Meaning, string? Comment)
{
    public string MeaningText => ReportVocabulary.SignatureMeaning(Meaning.ToString(), EntityType);

    internal static IReadOnlyDictionary<string, string> Meanings { get; } = new[]
    {
        SignatureMeaning.StabilityProtocolAuthored, SignatureMeaning.StabilityProtocolApproved,
        SignatureMeaning.StabilityAmendmentAuthored, SignatureMeaning.StabilityAmendmentApproved,
        SignatureMeaning.StabilityDiscontinued, SignatureMeaning.StabilityTimeZeroLinked,
        SignatureMeaning.StabilityPullJustified, SignatureMeaning.StabilityPullReplacedLate, SignatureMeaning.StabilityPullClosedMissed,
        SignatureMeaning.StabilityConclusionSigned, SignatureMeaning.StabilityReportApproved
    }.ToDictionary(meaning => meaning.ToString(), meaning => ReportVocabulary.SignatureMeaning(meaning.ToString()));
}
public sealed record StabilityStudyRow(int Id, string Number, string Title, int ItemId, string ItemName,
    int SectionId, string SectionName, StabilityProtocolStatus Status, int BatchesCount, IReadOnlyList<string> Conditions,
    DateOnly? NextDuePullDate, int OpenPulls, int MissedPulls);
public sealed record DiscontinueStabilityRequest(int? BatchId, int? StudyConditionId, string Reason, string Password);

public sealed class StabilityProtocolService(IMicroLimsDbContext db, StabilityAccess access, ILabClock clock,
    IElectronicSignatureService signatures, StabilityProtocolNumbering numbering)
{
    public Task<PagedResult<StabilityStudyRow>> ListAsync(StabilityProtocolStatus? status, string? search,
        int page, int pageSize, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            var scope = await access.ReadableSectionsAsync(actor, ct);
            var protocols = db.StabilityProtocols.AsNoTracking();
            if (scope is not null)
                protocols = protocols.Where(p => scope.Contains(p.SectionId));
            if (status.HasValue)
                protocols = protocols.Where(p => p.Status == status.Value);

            var query = from protocol in protocols
                        join item in db.Items.AsNoTracking() on protocol.ItemId equals item.Id
                        join section in db.DocumentSections.AsNoTracking() on protocol.SectionId equals section.Id
                        select new { Protocol = protocol, ItemName = item.Name, ItemCode = item.Code, SectionName = section.Name };
            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim().ToLowerInvariant();
                query = query.Where(r => r.Protocol.Number.ToLower().Contains(term)
                    || r.Protocol.Title.ToLower().Contains(term) || r.ItemName.ToLower().Contains(term)
                    || r.ItemCode.ToLower().Contains(term));
            }

            // The controller supplies 25 when omitted. A supplied non-positive size clamps to 1.
            (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
            var total = await query.CountAsync(ct);
            var totalPages = (int)Math.Ceiling((double)total / pageSize);
            page = totalPages == 0 ? 1 : Math.Min(page, totalPages);
            var pulls = from pull in db.StabilityPulls.AsNoTracking()
                        join placement in db.StabilityPlacements.AsNoTracking() on pull.PlacementId equals placement.Id
                        select new { placement.ProtocolId, pull.Status, pull.TargetDate };
            var items = await query.OrderByDescending(r => r.Protocol.Id).Skip((page - 1) * pageSize).Take(pageSize)
                .Select(r => new StabilityStudyRow(r.Protocol.Id, r.Protocol.Number, r.Protocol.Title, r.Protocol.ItemId,
                    r.ItemName, r.Protocol.SectionId, r.SectionName, r.Protocol.Status,
                    db.StabilityBatches.AsNoTracking().Count(b => b.ProtocolId == r.Protocol.Id),
                    (from study in db.StabilityStudyConditions.AsNoTracking()
                     join condition in db.StorageConditions.AsNoTracking() on study.StorageConditionId equals condition.Id
                     where study.ProtocolId == r.Protocol.Id
                     orderby study.Id
                     select condition.Code).ToList(),
                    pulls.Where(p => p.ProtocolId == r.Protocol.Id && p.Status == StabilityPullStatus.Scheduled)
                        .Min(p => (DateOnly?)p.TargetDate),
                    pulls.Count(p => p.ProtocolId == r.Protocol.Id && p.Status == StabilityPullStatus.Scheduled),
                    pulls.Count(p => p.ProtocolId == r.Protocol.Id && p.Status == StabilityPullStatus.Missed)))
                .ToListAsync(ct);
            return new PagedResult<StabilityStudyRow> { Items = items, TotalCount = total, Page = page, PageSize = pageSize };
        }, ct);

    public Task<StabilityProtocolDetail> GetAsync(int id, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, () => ReadDetailAsync(id, actor, ct), ct);

    internal async Task<StabilityProtocolDetail> ReadDetailAsync(int id, int actor, CancellationToken ct)
    {
        var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Read, ct);
        var batches = await db.StabilityBatches.AsNoTracking().Where(b => b.ProtocolId == id).OrderBy(b => b.Id)
            .Select(b => new StabilityBatchResponse(b.Id, b.BatchNumber, b.MfgDate, b.ExpDate, b.BatchSize, b.PackagingDescription)).ToListAsync(ct);
        var conditions = await (from c in db.StabilityStudyConditions.AsNoTracking()
                                join storage in db.StorageConditions.AsNoTracking() on c.StorageConditionId equals storage.Id
                                where c.ProtocolId == id
                                orderby c.Id
                                select new StabilityConditionResponse(c.Id, c.StorageConditionId, c.Pack, c.Orientation, c.UnitsPerPullSpare)
                                { ConditionLabel = storage.Name }).ToListAsync(ct);
        var protocolPoints = Points(id).AsNoTracking();
        var points = await protocolPoints.OrderBy(p => p.Months)
            .Select(p => new StabilityTimePointResponse(p.Id, p.StudyConditionId, p.Months, p.WindowDaysBefore,
                p.WindowDaysAfter, p.UnitsRequired, p.IsRemoved)).ToListAsync(ct);
        var tests = await db.StabilityTimePointTests.AsNoTracking()
            .Where(t => protocolPoints.Any(p => p.Id == t.TimePointId)).OrderBy(t => t.TestCode)
            .Select(t => new StabilityTimePointTestResponse(t.TimePointId, t.TestCode)).ToListAsync(ct);
        var amendments = await db.StabilityAmendments.AsNoTracking().Where(a => a.ProtocolId == id)
            .OrderBy(a => a.Number).ToListAsync(ct);
        var stops = await db.StabilityDiscontinuations.AsNoTracking().Where(s => s.ProtocolId == id).OrderBy(s => s.Id)
            .Select(s => new StabilityDiscontinuationResponse(s.Id, s.ProtocolId, s.BatchId, s.StudyConditionId,
                s.Reason, s.SignatureId, s.StoppedAtUtc)).ToListAsync(ct);
        var sets = await db.StabilityLimitSets.AsNoTracking().Where(s => s.ProtocolId == id).OrderBy(s => s.Sequence)
            .Select(s => new StabilityLimitSetResponse(s.Id, s.Sequence, s.CreatedByAmendmentId, s.EffectiveFromUtc)).ToListAsync(ct);
        var setIds = sets.Select(s => (int?)s.Id).ToList();
        var limits = await db.Specifications.AllScopes().AsNoTracking().Include(s => s.Stages)
            .Where(s => setIds.Contains(s.StabilityLimitSetId)).OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id).ToListAsync(ct);
        var amendmentIds = amendments.Select(a => a.Id).ToList();
        var signed = await db.ElectronicSignatures.AsNoTracking()
            .Where(s => (s.EntityType == nameof(StabilityProtocol) && s.EntityId == id)
                || (s.EntityType == nameof(StabilityAmendment) && amendmentIds.Contains(s.EntityId)))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new StabilitySignature(s.Id, s.EntityType, s.EntityId, s.UserFullNameSnapshot, s.SignedAt, s.MeaningOfSignature, s.Comment))
            .ToListAsync(ct);
        var equipment = await db.Equipment.AsNoTracking()
            .Where(e => e.SectionId == protocol.SectionId && e.Type == EquipmentType.StabilityChamber)
            .OrderBy(e => e.Code).Select(e => new
            {
                e.Id, e.Code, e.Name, e.Version, e.CalibrationDueDate,
                ConditionId = db.ChamberConditionAssignments.AsNoTracking()
                    .Where(a => a.EquipmentId == e.Id && a.ToUtc == null)
                    .Select(a => (int?)a.StorageConditionId).FirstOrDefault()
            }).ToListAsync(ct);
        var now = clock.UtcNow.UtcDateTime;
        var testCodes = await db.Items.AsNoTracking().Where(i => i.Id == protocol.ItemId)
            .SelectMany(i => i.AssignedTests.Select(t => t.TestCode)).Distinct().OrderBy(code => code).ToListAsync(ct);
        return new(StabilityProtocolResponse.From(protocol), batches, conditions, points, tests,
            amendments.Select(StabilityAmendmentService.ToResponse).ToList(), stops, sets,
            limits.Select(s => new StabilityLimitResponse(s.StabilityLimitSetId.GetValueOrDefault(), SpecificationResponse.From(s))).ToList(), signed)
        {
            Chambers = equipment.Select(e => new StabilityChamberOption(e.Id, e.Code, e.Name, e.Version,
                EquipmentCalibration.IsCurrent(e.CalibrationDueDate, now), e.ConditionId)).ToList(),
            TestCodes = testCodes
        };
    }

    public Task<StabilityProtocolResponse> CreateAsync(CreateProtocolRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            await access.RequireSectionAsync(actor, request.SectionId, SectionAccess.Configure, ct);
            if (!Enum.IsDefined(request.StudyType)
                || !await db.DocumentSections.AnyAsync(s => s.Id == request.SectionId && s.IsActive, ct)
                || !await db.Items.AnyAsync(i => i.Id == request.ItemId && i.IsActive && i.Category == SampleCategory.FinishedProduct, ct))
                throw Invalid("Choose an active laboratory, a finished product and a study type.");

            var protocol = await numbering.InsertAsync(new StabilityProtocol
            {
                Title = RequiredText(request.Title, 200, "title"),
                Reason = RequiredText(request.Reason, 4000, "reason"),
                SectionId = request.SectionId, ItemId = request.ItemId, StudyType = request.StudyType
            }, ct);
            return StabilityProtocolResponse.From(protocol);
        }, ct);

    public Task<StabilityProtocolResponse> SaveDraftAsync(int id, ProtocolDraft draft, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Configure, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Draft);
            await ValidateDraftAsync(protocol.ItemId, draft, complete: false, ct);

            var points = Points(id);
            db.StabilityTimePointTests.RemoveRange(await db.StabilityTimePointTests.AsTracking()
                .Where(t => points.Any(p => p.Id == t.TimePointId)).ToListAsync(ct));
            await db.SaveChangesAsync(ct);
            db.StabilityTimePoints.RemoveRange(await points.AsTracking().ToListAsync(ct));
            await db.SaveChangesAsync(ct);
            db.StabilityStudyConditions.RemoveRange(await db.StabilityStudyConditions.AsTracking().Where(c => c.ProtocolId == id).ToListAsync(ct));
            db.StabilityBatches.RemoveRange(await db.StabilityBatches.AsTracking().Where(b => b.ProtocolId == id).ToListAsync(ct));
            await db.SaveChangesAsync(ct);

            db.StabilityBatches.AddRange(draft.Batches.Select(b => new StabilityBatch
            {
                ProtocolId = id, BatchNumber = b.BatchNumber.Trim(), MfgDate = b.MfgDate, ExpDate = b.ExpDate,
                BatchSize = b.BatchSize?.Trim(), PackagingDescription = b.PackagingDescription?.Trim()
            }));
            foreach (var draftCondition in draft.Conditions)
            {
                var condition = new StabilityStudyCondition
                {
                    ProtocolId = id, StorageConditionId = draftCondition.StorageConditionId,
                    Pack = draftCondition.Pack.Trim(), Orientation = draftCondition.Orientation?.Trim(),
                    UnitsPerPullSpare = draftCondition.UnitsPerPullSpare
                };
                db.StabilityStudyConditions.Add(condition);
                await db.SaveChangesAsync(ct);
                await AddPointsAsync(condition.Id, draftCondition.TimePoints, ct);
            }
            db.Entry(protocol).Property(p => p.Title).IsModified = true;
            await db.SaveChangesAsync(ct);
            return StabilityProtocolResponse.From(protocol);
        }, ct);

    public Task<StabilityProtocolResponse> AuthorAsync(int id, string password, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Draft);
            await ValidateSavedDraftAsync(protocol, ct);
            protocol.AuthorSignatureId = await SignProtocolAsync(protocol, actor, password, SignatureMeaning.StabilityProtocolAuthored, protocol.Reason, ipAddress, ct);
            protocol.AuthoredByUserId = actor;
            protocol.AuthoredAtUtc = clock.UtcNow.UtcDateTime;
            protocol.Status = StabilityProtocolStatus.Authored;
            await db.SaveChangesAsync(ct);
            return StabilityProtocolResponse.From(protocol);
        }, ct);

    public Task<StabilityProtocolResponse> ApproveAsync(int id, string password, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Authored);
            RequireIndependentApproval(protocol.AuthoredByUserId, actor);
            await ValidateSavedDraftAsync(protocol, ct);
            var rows = await LimitRowsAsync(protocol, ct);
            protocol.ApprovalSignatureId = await SignProtocolAsync(protocol, actor, password, SignatureMeaning.StabilityProtocolApproved, protocol.Reason, ipAddress, ct);
            protocol.ApprovedByUserId = actor;
            protocol.ApprovedAtUtc = clock.UtcNow.UtcDateTime;
            protocol.Status = StabilityProtocolStatus.Approved;
            await AddLimitSetAsync(protocol.Id, 1, null, rows, ct);
            await db.SaveChangesAsync(ct);
            return StabilityProtocolResponse.From(protocol);
        }, ct);

    public Task<StabilityProtocolResponse> ReturnAsync(int id, string comment, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Authored);
            RequireIndependentApproval(protocol.AuthoredByUserId, actor);
            db.SetNextAuditReason(protocol, RequiredText(comment, 4000, "return comment"));
            protocol.Status = StabilityProtocolStatus.Draft;
            protocol.AuthorSignatureId = null;
            protocol.AuthoredByUserId = null;
            protocol.AuthoredAtUtc = null;
            await db.SaveChangesAsync(ct);
            return StabilityProtocolResponse.From(protocol);
        }, ct);

    public Task<StabilityDiscontinuationResponse> DiscontinueAsync(int id, DiscontinueStabilityRequest request, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var protocol = await access.ProtocolAsync(id, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved);
            RequireIndependentApproval(protocol.AuthoredByUserId, actor);
            var reason = RequiredText(request.Reason, 4000, "discontinuation reason");
            if ((request.BatchId.HasValue && request.StudyConditionId.HasValue)
                || (request.BatchId is int batch && !await db.StabilityBatches.AnyAsync(b => b.Id == batch && b.ProtocolId == id, ct))
                || (request.StudyConditionId is int condition && !await db.StabilityStudyConditions.AnyAsync(c => c.Id == condition && c.ProtocolId == id, ct)))
                throw Invalid("Choose a batch or condition of the protocol, or discontinue the whole protocol.");

            RequireState(!await db.StabilityDiscontinuations.AnyAsync(s => s.ProtocolId == id
                && s.BatchId == request.BatchId && s.StudyConditionId == request.StudyConditionId, ct));
            var scope = request.BatchId is int batchId ? $"Batch {batchId}" :
                request.StudyConditionId is int conditionId ? $"Condition {conditionId}" : "Whole protocol";
            var signatureId = await SignProtocolAsync(protocol, actor, request.Password, SignatureMeaning.StabilityDiscontinued,
                $"{scope}: {reason}", ipAddress, ct);
            if (request.BatchId is null && request.StudyConditionId is null)
            {
                protocol.Status = StabilityProtocolStatus.Discontinued;
                protocol.DiscontinuedReason = reason;
            }
            else
                db.Entry(protocol).Property(p => p.Title).IsModified = true;

            var stop = new StabilityDiscontinuation
            {
                ProtocolId = id, BatchId = request.BatchId, StudyConditionId = request.StudyConditionId, Reason = reason,
                SignatureId = signatureId, StoppedAtUtc = clock.UtcNow.UtcDateTime
            };
            db.StabilityDiscontinuations.Add(stop);
            db.SetNextAuditReason(protocol, reason);
            await CancelPullsAsync(id, request.BatchId, request.StudyConditionId, reason, ct);
            await db.SaveChangesAsync(ct);
            return StabilityDiscontinuationResponse.From(stop);
        }, ct);

    internal Task<bool> IsDiscontinuedAsync(int protocolId, int batchId, int conditionId, CancellationToken ct) =>
        db.StabilityDiscontinuations.AnyAsync(s => s.ProtocolId == protocolId
            && (s.BatchId == null || s.BatchId == batchId)
            && (s.StudyConditionId == null || s.StudyConditionId == conditionId), ct);

    internal async Task CancelPullsAsync(int protocolId, int? batchId, int? conditionId, string reason, CancellationToken ct)
    {
        var placements = db.StabilityPlacements.Where(p => p.ProtocolId == protocolId &&
            (batchId == null || p.BatchId == batchId) && (conditionId == null || p.StudyConditionId == conditionId));
        var pulls = await db.StabilityPulls.AsTracking().Where(p => p.Status == StabilityPullStatus.Scheduled
            && placements.Any(placement => placement.Id == p.PlacementId)).ToListAsync(ct);
        foreach (var pull in pulls)
        {
            pull.Status = StabilityPullStatus.Cancelled;
            db.SetNextAuditReason(pull, reason);
        }
    }

    internal IQueryable<StabilityTimePoint> Points(int protocolId) =>
        db.StabilityTimePoints.Where(p => db.StabilityStudyConditions.Any(c => c.Id == p.StudyConditionId && c.ProtocolId == protocolId));

    internal async Task<List<StabilityTimePoint>> AddPointsAsync(int conditionId, IReadOnlyList<StabilityTimePointDraft> drafts, CancellationToken ct)
    {
        var points = drafts.Select(d => new StabilityTimePoint
        {
            StudyConditionId = conditionId, Months = d.Months, WindowDaysBefore = d.WindowDaysBefore,
            WindowDaysAfter = d.WindowDaysAfter, UnitsRequired = d.UnitsRequired
        }).ToList();
        db.StabilityTimePoints.AddRange(points);
        await db.SaveChangesAsync(ct);
        for (var i = 0; i < points.Count; i++)
        {
            var pointId = points[i].Id;
            db.StabilityTimePointTests.AddRange(drafts[i].TestCodes.Select(code => new StabilityTimePointTest
                { TimePointId = pointId, TestCode = code }));
        }
        return points;
    }

    private async Task ValidateSavedDraftAsync(StabilityProtocol protocol, CancellationToken ct)
    {
        var data = await db.StabilityStudyConditions.AsNoTracking().Where(c => c.ProtocolId == protocol.Id).ToListAsync(ct);
        var protocolPoints = Points(protocol.Id).AsNoTracking();
        var points = await protocolPoints.ToListAsync(ct);
        var tests = await db.StabilityTimePointTests.AsNoTracking()
            .Where(t => protocolPoints.Any(p => p.Id == t.TimePointId)).ToListAsync(ct);
        var batches = await db.StabilityBatches.AsNoTracking().Where(b => b.ProtocolId == protocol.Id)
            .Select(b => new StabilityBatchDraft(b.BatchNumber, b.MfgDate, b.ExpDate, b.BatchSize, b.PackagingDescription)).ToListAsync(ct);
        var conditions = data.Select(c => new StabilityConditionDraft(c.StorageConditionId, c.Pack, c.Orientation, c.UnitsPerPullSpare,
            points.Where(p => p.StudyConditionId == c.Id).Select(p => new StabilityTimePointDraft(p.Months, p.WindowDaysBefore,
                p.WindowDaysAfter, p.UnitsRequired, tests.Where(t => t.TimePointId == p.Id).Select(t => t.TestCode).ToList()))
                .ToList())).ToList();
        await ValidateDraftAsync(protocol.ItemId, new(batches, conditions), complete: true, ct);
    }

    private async Task ValidateDraftAsync(int itemId, ProtocolDraft draft, bool complete, CancellationToken ct)
    {
        if (draft.Batches is null || draft.Conditions is null || draft.Batches.Any(b => b is null) || draft.Conditions.Any(c => c is null) ||
            (complete && (draft.Batches.Count == 0 || draft.Conditions.Count == 0)))
            throw Invalid("Provide at least one batch and condition before signing.");

        var batchNumbers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var batch in draft.Batches)
        {
            if (!batchNumbers.Add(RequiredText(batch.BatchNumber, 200, "batch number"))
                || (batch.MfgDate > batch.ExpDate) || batch.PackagingDescription?.Length > 4000)
                throw Invalid("Batch numbers must be distinct and batch details valid.");
        }

        var conditionIds = draft.Conditions.Select(c => c.StorageConditionId).Distinct().ToList();
        if (await db.StorageConditions.CountAsync(c => c.IsActive && conditionIds.Contains(c.Id), ct) != conditionIds.Count)
            throw Invalid("Choose active storage conditions.");

        var assigned = await AssignedTestsAsync(itemId, ct);
        foreach (var condition in draft.Conditions)
        {
            RequiredText(condition.Pack, 200, "pack");
            if (condition.UnitsPerPullSpare < 0 || condition.TimePoints is null || (complete && condition.TimePoints.Count == 0))
                throw Invalid("Each condition needs valid spares and at least one time point before signing.");
            ValidatePoints(condition.TimePoints, assigned, complete);
        }
    }

    internal async Task<HashSet<string>> AssignedTestsAsync(int itemId, CancellationToken ct)
    {
        var item = await db.Items.AsNoTracking().Where(i => i.Id == itemId && i.IsActive && i.Category == SampleCategory.FinishedProduct)
            .Select(i => i.AssignedTests.Select(t => t.TestCode).ToList()).SingleOrDefaultAsync(ct)
            ?? throw Invalid("Choose an active finished product.");
        return item.ToHashSet(StringComparer.Ordinal);
    }

    internal static void ValidatePoints(IReadOnlyList<StabilityTimePointDraft> points, HashSet<string> assigned, bool complete)
    {
        if (points.Any(p => p is null) || points.Select(p => p.Months).Distinct().Count() != points.Count)
            throw Invalid("A condition can have only one time point per month.");
        foreach (var point in points)
        {
            if (point.Months is < 0 or > 120 || point.WindowDaysBefore is < 0 or > 60 || point.WindowDaysAfter is < 0 or > 60
                || point.UnitsRequired <= 0 || point.TestCodes is null || (complete && point.TestCodes.Count == 0)
                || point.TestCodes.Distinct(StringComparer.Ordinal).Count() != point.TestCodes.Count
                || point.TestCodes.Any(code => !assigned.Contains(code)))
                throw Invalid("Provide valid time points, windows, unit counts and distinct tests assigned to the product.");
        }
    }

    internal async Task<List<Specification>> LimitRowsAsync(StabilityProtocol protocol, CancellationToken ct)
    {
        var protocolPoints = Points(protocol.Id).AsNoTracking();
        var codes = db.StabilityTimePointTests.Where(t => protocolPoints.Any(p => p.Id == t.TimePointId)).Select(t => t.TestCode);
        var rows = await db.Specifications.Routine().AsNoTracking().Include(s => s.Stages)
            .Where(s => s.ItemId == protocol.ItemId && !s.IsRetired && codes.Contains(s.TestCode))
            .OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id).ToListAsync(ct);
        var selected = rows.GroupBy(s => s.TestCode)
            .SelectMany(rowsForTest => SpecificationLookup.SelectForStage(rowsForTest, ProductionStageRole.Stability, sampleGrade: null)).ToList();
        RequireUniformLimitStages(selected);
        return selected;
    }

    internal static void RequireUniformLimitStages(IEnumerable<Specification> rows)
    {
        if (rows.GroupBy(s => s.TestCode).Any(group =>
            group.Any(s => s.ProductionStageRole is null) && group.Any(s => s.ProductionStageRole == ProductionStageRole.Stability)))
            throw new BusinessRuleException(MessageCodes.StabilityMixedLimitStages,
                "Use either general limits or stability-stage limits for each protocol test.");
    }

    internal async Task AddLimitSetAsync(int protocolId, int sequence, int? amendmentId, IReadOnlyList<Specification> rows, CancellationToken ct)
    {
        var set = new StabilityLimitSet
        {
            ProtocolId = protocolId, Sequence = sequence, CreatedByAmendmentId = amendmentId, EffectiveFromUtc = clock.UtcNow.UtcDateTime
        };
        db.StabilityLimitSets.Add(set);
        await db.SaveChangesAsync(ct);
        foreach (var row in rows)
        {
            var copy = (Specification)db.Entry(row).CurrentValues.ToObject();
            copy.Id = 0;
            copy.Version = 0;
            copy.StabilityLimitSetId = set.Id;
            copy.Stages = row.Stages.Select(s => new SpecificationStage
            {
                StageNumber = s.StageNumber, StageLabel = s.StageLabel, AcceptanceCriteriaText = s.AcceptanceCriteriaText
            }).ToList();
            db.Specifications.Add(copy);
        }
    }

    private Task<int> SignProtocolAsync(StabilityProtocol protocol, int actor, string password, SignatureMeaning meaning, string reason, string? ipAddress, CancellationToken ct) =>
        SignAsync(db, signatures, actor, password, meaning, nameof(StabilityProtocol), protocol.Id, protocol.Version, reason, ipAddress, ct);

    internal static void RequireIndependentApproval(int? author, int actor)
    {
        if (author == actor || author is null)
            throw new CodedAccessDeniedException(MessageCodes.StabilityIndependentApprovalRequired,
                "A stability record requires approval by a different signer from its author.");
    }

    internal static BusinessRuleException Invalid(string message) => new(MessageCodes.StabilityInvalid, message);
}
