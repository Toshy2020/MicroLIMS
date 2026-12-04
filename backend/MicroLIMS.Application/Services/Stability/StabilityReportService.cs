using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;

namespace MicroLIMS.Application.Services.Stability;

public sealed record SignStabilityConclusionRequest(string Conclusion, string Password);

public sealed record StabilityReportResponse(int? Id, uint? Version, string? Conclusion, DateTime? IssuedAtUtc,
    StabilityReportSnapshot Snapshot, IReadOnlyList<StabilitySignature> Signatures)
{
    public int? ConclusionByUserId { get; init; }
}

public sealed record StabilityReportSnapshot(StabilityProtocolDetail Protocol, IReadOnlyList<StabilityResultGrid> Results,
    IReadOnlyList<StabilityInventory> Inventory, IReadOnlyList<StabilityDeviationReference> Deviations,
    IReadOnlyList<StabilityOosReference> Investigations, IReadOnlyList<StabilityAttachmentResponse> Attachments)
{
    public IReadOnlyDictionary<string, StabilityTrend> Trends
    {
        get
        {
            var sets = Protocol.LimitSets.ToDictionary(s => s.Id);
            var limits = Protocol.Limits.ToLookup(l => l.Specification.TestCode);
            return StabilityResultsService.TrendPoints(Results).GroupBy(p => p.TestCode)
                .ToDictionary(group => group.Key, group => new StabilityTrend(group.Select(p => p.Point).ToList(),
                    limits[group.Key].Select(l =>
                    {
                        var spec = l.Specification;
                        var (lower, upper) = StabilityResultsService.TrendBounds(spec.LimitType, spec.SpecLimit,
                            spec.LowerLimit, spec.UpperLimit, spec.Target, spec.Tolerance, spec.ToleranceMode);
                        return new StabilityTrendLimit(l.LimitSetId, sets[l.LimitSetId].Sequence, spec.ParameterName,
                            spec.Unit, spec.SpecLimit, spec.LimitType, lower, upper);
                    }).ToList()));
        }
    }
}

public sealed record StabilityDeviationReference(int Id, string Number, string Title);
public sealed record StabilityOosReference(int Id, string Number, OosInvestigationStatus Status, OosConclusion? Conclusion);

public sealed class StabilityReportService(IMicroLimsDbContext db, StabilityAccess access, StabilityProtocolService protocols,
    StabilityPlacementService placements, StabilityResultsService results, IElectronicSignatureService signatures,
    ILabClock clock, IPdfGenerator pdf)
{
    public Task<StabilityReportResponse> GetAsync(int protocolId, int actor, CancellationToken ct = default) =>
        access.ReadAsync(actor, async () =>
        {
            await access.ProtocolAsync(protocolId, actor, SectionAccess.Read, ct);
            var report = await db.StabilityReports.AsNoTracking().SingleOrDefaultAsync(r => r.ProtocolId == protocolId, ct);
            return await ResponseAsync(protocolId, report, actor, ct);
        }, ct);

    public Task<StabilityReportResponse> CreateDraftAsync(int protocolId, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Write, ct);
            access.RequireVersion(protocol);
            RequireState(CanIssue(protocol.Status));
            RequireState(!await db.StabilityReports.AnyAsync(r => r.ProtocolId == protocolId, ct));
            var report = new StabilityReport { ProtocolId = protocolId };
            db.StabilityReports.Add(report);
            await db.SaveChangesAsync(ct);
            return await ResponseAsync(protocolId, report, actor, ct);
        }, ct);

    public Task<StabilityReportResponse> SignConclusionAsync(int protocolId, SignStabilityConclusionRequest request, int actor,
        CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Write, ct);
            RequireState(CanIssue(protocol.Status));
            var report = await LoadForEditAsync(db, access, protocolId, ct);
            RequireState(report.ConclusionSignatureId is null && report.IssuedAtUtc is null);
            var conclusion = RequiredText(request.Conclusion, 4000, "report conclusion");
            report.ConclusionSignatureId = await SignAsync(db, signatures, actor, request.Password,
                SignatureMeaning.StabilityConclusionSigned, nameof(StabilityReport), report.Id, report.Version,
                $"Conclusion SHA-256 {Digest(conclusion)}", ipAddress, ct);
            report.Conclusion = conclusion;
            report.ConclusionByUserId = actor;
            db.SetNextAuditReason(report, conclusion);
            await db.SaveChangesAsync(ct);
            return await ResponseAsync(protocolId, report, actor, ct);
        }, ct);

    public Task<StabilityReportResponse> ApproveAsync(int protocolId, string password, int actor,
        CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Write, ct);
            RequireState(CanIssue(protocol.Status));
            var report = await LoadForEditAsync(db, access, protocolId, ct);
            RequireState(report.ConclusionSignatureId is not null && report.ConclusionByUserId is not null && report.IssuedAtUtc is null);
            StabilityProtocolService.RequireIndependentApproval(report.ConclusionByUserId, actor);

            await EnsurePulledSamplesDecidedAsync(protocolId, ct);
            var snapshot = await CaptureAsync(protocolId, report.Id, actor, ct);
            if (protocol.Status == StabilityProtocolStatus.Approved)
                snapshot = snapshot with { Protocol = snapshot.Protocol with
                    { Protocol = snapshot.Protocol.Protocol with { Status = StabilityProtocolStatus.Completed } } };
            var snapshotJson = JsonSerializer.Serialize(snapshot);
            report.ApprovalSignatureId = await SignAsync(db, signatures, actor, password,
                SignatureMeaning.StabilityReportApproved, nameof(StabilityReport), report.Id, report.Version,
                $"Report snapshot SHA-256 {Digest(snapshotJson)}", ipAddress, ct);
            report.ApprovedByUserId = actor;
            report.IssuedAtUtc = clock.UtcNow.UtcDateTime;
            report.SnapshotJson = snapshotJson;
            if (protocol.Status == StabilityProtocolStatus.Approved)
                protocol.Status = StabilityProtocolStatus.Completed;
            await db.SaveChangesAsync(ct);
            return await ResponseAsync(protocolId, report, actor, ct);
        }, ct);

    public async Task<byte[]> GetPdfAsync(int protocolId, int actor, CancellationToken ct = default)
    {
        var report = await GetAsync(protocolId, actor, ct);
        ct.ThrowIfCancellationRequested();
        return await pdf.GenerateReportAsync(StabilityReportDocument.Build(report));
    }

    internal static async Task<StabilityReport> LoadForEditAsync(IMicroLimsDbContext db, StabilityAccess access,
        int protocolId, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlAsync(
                $"""SELECT 1 FROM "StabilityReports" WHERE "ProtocolId" = {protocolId} FOR UPDATE""", ct);
        var report = await db.StabilityReports.AsTracking().SingleOrDefaultAsync(r => r.ProtocolId == protocolId, ct)
            ?? throw Missing("report");
        access.RequireVersion(report);
        return report;
    }

    private static bool CanIssue(StabilityProtocolStatus status) =>
        status is StabilityProtocolStatus.Approved or StabilityProtocolStatus.Discontinued;

    private async Task EnsurePulledSamplesDecidedAsync(int protocolId, CancellationToken ct)
    {
        var batches = await db.StabilityBatches.AsNoTracking().Where(b => b.ProtocolId == protocolId)
            .OrderBy(b => b.Id).Select(b => new { b.Id, b.BatchNumber }).ToListAsync(ct);
        var conditions = await (from c in db.StabilityStudyConditions.AsNoTracking()
                                join sc in db.StorageConditions.AsNoTracking() on c.StorageConditionId equals sc.Id
                                where c.ProtocolId == protocolId
                                    && db.StabilityTimePoints.Any(p => p.StudyConditionId == c.Id && !p.IsRemoved)
                                orderby c.Id
                                select new { c.Id, sc.Code }).ToListAsync(ct);
        var stops = await db.StabilityDiscontinuations.AsNoTracking().Where(s => s.ProtocolId == protocolId)
            .Select(s => new { s.BatchId, s.StudyConditionId }).ToListAsync(ct);
        var placed = (await db.StabilityPlacements.AsNoTracking().Where(p => p.ProtocolId == protocolId)
            .Select(p => new { p.BatchId, p.StudyConditionId }).ToListAsync(ct))
            .Select(p => (p.BatchId, p.StudyConditionId)).ToHashSet();

        var unplaced = (from batch in batches
                        from condition in conditions
                        where !stops.Any(s => (s.BatchId == null || s.BatchId == batch.Id)
                            && (s.StudyConditionId == null || s.StudyConditionId == condition.Id))
                            && !placed.Contains((batch.Id, condition.Id))
                        select FormattableString.Invariant($"{batch.BatchNumber} / {condition.Code} (unplaced)")).ToList();

        var pulls = from p in db.StabilityPulls.AsNoTracking()
                    join placement in db.StabilityPlacements.AsNoTracking() on p.PlacementId equals placement.Id
                    where placement.ProtocolId == protocolId
                    select p;
        var sampleIds = await pulls.Where(p => p.Status == StabilityPullStatus.Pulled && p.SampleId.HasValue)
            .Select(p => p.SampleId.GetValueOrDefault()).Distinct().OrderBy(id => id).ToListAsync(ct);
        foreach (var id in sampleIds)
            await OosGate.LockSampleDecisionAsync(db, id, ct);

        var open = await (from pull in pulls
                          join placement in db.StabilityPlacements.AsNoTracking() on pull.PlacementId equals placement.Id
                          join batch in db.StabilityBatches.AsNoTracking() on placement.BatchId equals batch.Id
                          join point in db.StabilityTimePoints.AsNoTracking() on pull.TimePointId equals point.Id
                          where pull.Status == StabilityPullStatus.Scheduled
                              || (pull.Status == StabilityPullStatus.Missed && pull.DeviationRecordId == null)
                              || (pull.Status == StabilityPullStatus.Pulled && !db.Samples.Any(s => s.Id == pull.SampleId
                                  && (s.Status == SampleStatus.Approved || s.Status == SampleStatus.Rejected)))
                              || (pull.Status == StabilityPullStatus.LinkedTimeZero && pull.SampleId == null)
                          orderby batch.BatchNumber, point.Months, pull.Id
                          select new { pull.Id, batch.BatchNumber, point.Months, pull.Status }).ToListAsync(ct);
        if (unplaced.Count == 0 && open.Count == 0) return;
        var openItems = open.Select(p => FormattableString.Invariant($"{p.BatchNumber} {p.Months} M (pull {p.Id}, {p.Status})"));
        var list = string.Join(", ", unplaced.Concat(openItems));
        throw new BusinessRuleException(MessageCodes.StabilityReportOpenPulls,
            $"Resolve these pulls before approving the stability report: {list}.",
            new Dictionary<string, string> { ["pulls"] = list });
    }

    private async Task<StabilityReportResponse> ResponseAsync(int protocolId, StabilityReport? report, int actor, CancellationToken ct)
    {
        var snapshot = report?.SnapshotJson is { } stored
            ? JsonSerializer.Deserialize<StabilityReportSnapshot>(stored) ?? throw Missing("report snapshot")
            : await CaptureAsync(protocolId, report?.Id, actor, ct);
        var reportId = report?.Id;
        var conclusionSignatureId = report?.ConclusionSignatureId;
        var approvalSignatureId = report?.ApprovalSignatureId;
        var signed = reportId is null ? [] : await db.ElectronicSignatures.AsNoTracking()
            .Where(s => s.EntityType == nameof(StabilityReport) && s.EntityId == reportId
                && (s.Id == conclusionSignatureId || s.Id == approvalSignatureId))
            .OrderBy(s => s.SignedAt).ThenBy(s => s.Id)
            .Select(s => new StabilitySignature(s.Id, s.EntityType, s.EntityId, s.UserFullNameSnapshot, s.SignedAt,
                s.MeaningOfSignature, s.Comment)).ToListAsync(ct);
        return new(reportId, report?.Version, report?.Conclusion, report?.IssuedAtUtc, snapshot, signed)
        {
            ConclusionByUserId = report?.ConclusionByUserId
        };
    }

    private async Task<StabilityReportSnapshot> CaptureAsync(int protocolId, int? reportId, int actor, CancellationToken ct)
    {
        var protocol = await protocols.ReadDetailAsync(protocolId, actor, ct);
        var inventory = await placements.ReadInventoryAsync(protocolId, actor, ct);
        var grids = await results.ReadGridAsync(protocolId, ct);
        var pullIds = inventory.SelectMany(p => p.Pulls).Select(p => p.Id).ToArray();
        var linkedSamples = inventory.SelectMany(p => p.Pulls).Select(p => p.SampleId).OfType<int>().ToArray();
        var deviations = await db.QualityRecords.AsNoTracking()
            .Where(r => r.Type == QualityRecordType.Deviation && r.Links.Any(l =>
                l.TargetType == QualityLinkTargetType.StabilityProtocol && l.TargetId == protocolId))
            .OrderBy(r => r.Id).Select(r => new StabilityDeviationReference(r.Id, r.Number, r.Title)).ToListAsync(ct);
        var investigations = await db.OosInvestigations.AsNoTracking().Where(i => i.Kind == OosInvestigationKind.Oos
            && (linkedSamples.Contains(i.SampleId) || db.Samples.Any(s => s.Id == i.SampleId && s.StabilityPullId.HasValue
                && pullIds.Contains(s.StabilityPullId.Value)))).OrderBy(i => i.Id)
            .Select(i => new StabilityOosReference(i.Id, i.Number, i.Status, i.Conclusion)).ToListAsync(ct);
        var attachments = reportId is null ? [] : await db.StabilityReportAttachments.AsNoTracking().Where(a => a.ReportId == reportId)
            .OrderBy(a => a.Id).Select(a => new StabilityAttachmentResponse(a.Id, a.OriginalFileName, a.ContentType,
                a.FileSizeBytes, a.ContentSha256, a.UploadedAtUtc)).ToListAsync(ct);
        return new(protocol, grids, inventory, deviations, investigations, attachments);
    }

    private static string Digest(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
}
