using System.Globalization;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;
using static MicroLIMS.Application.Services.Stability.StabilityAccess;
using static MicroLIMS.Application.Services.Stability.StabilityProtocolService;

namespace MicroLIMS.Application.Services.Stability;

public sealed record CreateAmendmentRequest(string Reason);
public sealed record AddStabilityTimePoint(int StudyConditionId, StabilityTimePointDraft Point);
public sealed record AddStabilityTests(int TimePointId, IReadOnlyList<string> TestCodes);
public sealed record ChangeStabilityLimit(int? ReplacesSpecificationId, UpdateSpecificationRequest Row);
public sealed record AmendmentChange(
    IReadOnlyList<AddStabilityTimePoint>? AddTimePoints = null,
    IReadOnlyList<AddStabilityTests>? AddTests = null,
    IReadOnlyList<int>? RemoveFutureTimePoints = null,
    IReadOnlyList<int>? DiscontinueConditions = null,
    IReadOnlyList<ChangeStabilityLimit>? Limits = null);

public sealed class StabilityAmendmentService(IMicroLimsDbContext db, StabilityAccess access, StabilityProtocolService protocols,
    SpecificationService specifications, IElectronicSignatureService signatures, ILabClock clock)
{
    public Task<StabilityAmendmentResponse> CreateAmendmentAsync(int protocolId, CreateAmendmentRequest request, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var protocol = await access.ProtocolAsync(protocolId, actor, SectionAccess.Configure, ct);
            RequireState(protocol.Status == StabilityProtocolStatus.Approved);
            var previous = await db.StabilityAmendments.Where(a => a.ProtocolId == protocolId).MaxAsync(a => (int?)a.Number, ct) ?? 0;
            var amendment = new StabilityAmendment
            {
                ProtocolId = protocolId, Number = previous + 1, Reason = RequiredText(request.Reason, 4000, "amendment reason")
            };
            db.StabilityAmendments.Add(amendment);
            await db.SaveChangesAsync(ct);
            return ToResponse(amendment);
        }, ct);

    public Task<StabilityAmendmentResponse> SaveAmendmentAsync(int id, AmendmentChange change, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (amendment, protocol) = await LoadAsync(id, actor, SectionAccess.Configure, ct);
            RequireState(amendment.Status == StabilityAmendmentStatus.Draft);
            await ValidateChangeAsync(protocol, change, ct);
            await PrepareLimitsAsync(protocol, change, ct);
            amendment.ChangeJson = JsonSerializer.Serialize(change);
            db.SetNextAuditReason(amendment, amendment.Reason);
            await db.SaveChangesAsync(ct);
            return ToResponse(amendment);
        }, ct);

    public Task<StabilityAmendmentResponse> AuthorAmendmentAsync(int id, string password, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityManage, async () =>
        {
            var (amendment, protocol) = await LoadAsync(id, actor, SectionAccess.Write, ct);
            RequireState(amendment.Status == StabilityAmendmentStatus.Draft);
            var change = ReadChange(amendment);
            await ValidateChangeAsync(protocol, change, ct);
            await PrepareLimitsAsync(protocol, change, ct);
            amendment.AuthorSignatureId = await SignAmendmentAsync(amendment, actor, password, SignatureMeaning.StabilityAmendmentAuthored, ipAddress, ct);
            amendment.AuthoredByUserId = actor;
            amendment.AuthoredAtUtc = clock.UtcNow.UtcDateTime;
            amendment.Status = StabilityAmendmentStatus.Authored;
            db.SetNextAuditReason(amendment, amendment.Reason);
            await db.SaveChangesAsync(ct);
            return ToResponse(amendment);
        }, ct);

    public Task<StabilityAmendmentResponse> ApproveAmendmentAsync(int id, string password, int actor, CancellationToken ct = default, string? ipAddress = null) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var (amendment, protocol) = await LoadAsync(id, actor, SectionAccess.Write, ct);
            RequireState(amendment.Status == StabilityAmendmentStatus.Authored);
            RequireIndependentApproval(amendment.AuthoredByUserId, actor);
            var change = ReadChange(amendment);
            await ValidateChangeAsync(protocol, change, ct);
            var limits = await PrepareLimitsAsync(protocol, change, ct);
            amendment.ApprovalSignatureId = await SignAmendmentAsync(amendment, actor, password, SignatureMeaning.StabilityAmendmentApproved, ipAddress, ct);
            amendment.ApprovedByUserId = actor;
            amendment.ApprovedAtUtc = clock.UtcNow.UtcDateTime;
            amendment.Status = StabilityAmendmentStatus.Approved;
            db.SetNextAuditReason(amendment, amendment.Reason);
            await db.SaveChangesAsync(ct);

            // set_config with is_local=true is PostgreSQL's parameterized SET LOCAL.
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlAsync(
                    $"SELECT set_config('app.stability_amendment', {id.ToString(CultureInfo.InvariantCulture)}, true)", ct);
            await ApplyAsync(amendment, protocol, change, ct);
            if (limits is { } next)
                await protocols.AddLimitSetAsync(protocol.Id, next.Sequence, id, next.Rows, ct);

            db.Entry(protocol).Property(p => p.Title).IsModified = true;
            db.SetNextAuditReason(protocol, amendment.Reason);
            await db.SaveChangesAsync(ct);
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlRawAsync("SET LOCAL app.stability_amendment TO DEFAULT", ct);
            return ToResponse(amendment);
        }, ct);

    public Task<StabilityAmendmentResponse> ReturnAmendmentAsync(int id, string comment, int actor, CancellationToken ct = default) =>
        access.WriteAsync(actor, PermissionConstants.StabilityApprove, async () =>
        {
            var (amendment, _) = await LoadAsync(id, actor, SectionAccess.Write, ct);
            RequireState(amendment.Status == StabilityAmendmentStatus.Authored);
            RequireIndependentApproval(amendment.AuthoredByUserId, actor);
            db.SetNextAuditReason(amendment, RequiredText(comment, 4000, "return comment"));
            amendment.Status = StabilityAmendmentStatus.Draft;
            amendment.AuthorSignatureId = null;
            amendment.AuthoredByUserId = null;
            amendment.AuthoredAtUtc = null;
            await db.SaveChangesAsync(ct);
            return ToResponse(amendment);
        }, ct);

    private async Task<(StabilityAmendment Amendment, StabilityProtocol Protocol)> LoadAsync(int id, int actor, SectionAccess scope, CancellationToken ct)
    {
        var amendment = await db.StabilityAmendments.AsTracking().SingleOrDefaultAsync(a => a.Id == id, ct) ?? throw Missing("amendment");
        var protocol = await access.ProtocolAsync(amendment.ProtocolId, actor, scope, ct);
        access.RequireVersion(amendment);
        RequireState(protocol.Status == StabilityProtocolStatus.Approved);
        return (amendment, protocol);
    }

    private async Task ValidateChangeAsync(StabilityProtocol protocol, AmendmentChange change, CancellationToken ct)
    {
        if (change.AddTimePoints?.Any(a => a is null || a.Point is null) == true
            || change.AddTests?.Any(t => t is null || t.TestCodes is null) == true
            || change.Limits?.Any(l => l is null || l.Row is null || l.Row.Stages?.Any(s => s is null) == true) == true)
            throw Invalid("Complete each amendment change before saving.");

        if (change is { AddTimePoints.Count: > 0 } or { AddTests.Count: > 0 } or { RemoveFutureTimePoints.Count: > 0 }
            or { DiscontinueConditions.Count: > 0 } or { Limits.Count: > 0 })
        {
            var conditionIds = await db.StabilityStudyConditions.AsNoTracking().Where(c => c.ProtocolId == protocol.Id)
                .Select(c => c.Id).ToListAsync(ct);
            var discontinued = await db.StabilityDiscontinuations.AsNoTracking().Where(s => s.ProtocolId == protocol.Id && s.StudyConditionId != null)
                .Select(s => s.StudyConditionId.GetValueOrDefault()).ToListAsync(ct);
            var stops = change.DiscontinueConditions ?? [];
            var active = conditionIds.Except(discontinued).ToHashSet();
            var points = await protocols.Points(protocol.Id).AsNoTracking().ToListAsync(ct);
            var live = points.Where(p => !p.IsRemoved && active.Contains(p.StudyConditionId) && !stops.Contains(p.StudyConditionId))
                .ToDictionary(p => p.Id);
            var removed = change.RemoveFutureTimePoints ?? [];
            if (stops.Distinct().Count() != stops.Count || stops.Any(id => !active.Contains(id))
                || removed.Distinct().Count() != removed.Count || removed.Any(id => !live.ContainsKey(id)))
                throw Invalid("Choose distinct, active conditions and time points of this protocol.");

            if (removed.Count > 0 && await db.StabilityPulls.AnyAsync(p => removed.Contains(p.TimePointId)
                && (p.Status == StabilityPullStatus.Pulled || p.Status == StabilityPullStatus.LinkedTimeZero), ct))
                throw new BusinessRuleException(MessageCodes.StabilityTransitionRefused, "A time point with an executed pull cannot be removed.");

            var assigned = await protocols.AssignedTestsAsync(protocol.ItemId, ct);
            foreach (var group in (change.AddTimePoints ?? []).GroupBy(a => a.StudyConditionId))
            {
                var drafts = group.Select(a => a.Point).ToList();
                if (!active.Contains(group.Key) || stops.Contains(group.Key) ||
                    drafts.Any(d => points.Any(p => p.StudyConditionId == group.Key && p.Months == d.Months)))
                    throw Invalid("Add new months to active conditions of this protocol.");
                ValidatePoints(drafts, assigned, complete: true);
            }

            foreach (var group in (change.AddTests ?? []).GroupBy(t => t.TimePointId))
            {
                if (!live.ContainsKey(group.Key) || removed.Contains(group.Key))
                    throw Invalid("Add tests to active time points of this protocol.");
                var added = group.SelectMany(t => t.TestCodes).ToList();
                if (added.Count == 0 || added.Distinct(StringComparer.Ordinal).Count() != added.Count || added.Any(t => !assigned.Contains(t))
                    || await db.StabilityTimePointTests.AnyAsync(t => t.TimePointId == group.Key && added.Contains(t.TestCode), ct))
                    throw Invalid("Add distinct, newly selected tests assigned to the product.");
            }
            return;
        }

        throw Invalid("Provide at least one amendment change before signing.");
    }

    private async Task ApplyAsync(StabilityAmendment amendment, StabilityProtocol protocol, AmendmentChange change, CancellationToken ct)
    {
        foreach (var group in (change.AddTimePoints ?? []).GroupBy(a => a.StudyConditionId))
        {
            var points = await protocols.AddPointsAsync(group.Key, group.Select(a => a.Point).ToList(), ct);
            var matches = await db.StabilityPlacements.AsNoTracking()
                .Where(p => p.ProtocolId == protocol.Id && p.StudyConditionId == group.Key).ToListAsync(ct);
            foreach (var placement in matches)
            {
                if (!await protocols.IsDiscontinuedAsync(protocol.Id, placement.BatchId, placement.StudyConditionId, ct))
                    await StabilitySchedule.AddPullsAsync(db, placement, points, ct);
            }
        }

        foreach (var tests in change.AddTests ?? [])
            db.StabilityTimePointTests.AddRange(tests.TestCodes.Select(code => new StabilityTimePointTest
                { TimePointId = tests.TimePointId, TestCode = code }));

        var removed = change.RemoveFutureTimePoints ?? [];
        if (removed.Count != 0)
        {
            var points = await protocols.Points(protocol.Id).AsTracking().Where(p => removed.Contains(p.Id)).ToListAsync(ct);
            foreach (var point in points)
            {
                point.IsRemoved = true;
                db.SetNextAuditReason(point, amendment.Reason);
            }

            var pending = await db.StabilityPulls.AsTracking()
                .Where(p => removed.Contains(p.TimePointId) && p.Status == StabilityPullStatus.Scheduled).ToListAsync(ct);
            foreach (var pull in pending)
            {
                pull.Status = StabilityPullStatus.Cancelled;
                db.SetNextAuditReason(pull, amendment.Reason);
            }
        }

        foreach (var conditionId in change.DiscontinueConditions ?? [])
        {
            db.StabilityDiscontinuations.Add(new StabilityDiscontinuation
            {
                ProtocolId = protocol.Id, StudyConditionId = conditionId, Reason = amendment.Reason,
                SignatureId = amendment.ApprovalSignatureId.GetValueOrDefault(), StoppedAtUtc = clock.UtcNow.UtcDateTime
            });
            await protocols.CancelPullsAsync(protocol.Id, null, conditionId, amendment.Reason, ct);
        }

        await db.SaveChangesAsync(ct);
    }

    private async Task<(int Sequence, List<Specification> Rows)?> PrepareLimitsAsync(
        StabilityProtocol protocol, AmendmentChange change, CancellationToken ct)
    {
        if (change.Limits is not { Count: > 0 } edits)
            return null;
        var current = await db.StabilityLimitSets.AsNoTracking().Where(s => s.ProtocolId == protocol.Id)
            .OrderByDescending(s => s.Sequence).FirstAsync(ct);
        var original = await db.Specifications.AllScopes().AsNoTracking().Include(s => s.Stages)
            .Where(s => s.StabilityLimitSetId == current.Id).OrderBy(s => s.DisplayOrder).ThenBy(s => s.Id).ToListAsync(ct);
        var rows = original.ToList();
        var replacements = new List<Specification>(edits.Count);

        foreach (var edit in edits)
        {
            var previous = edit.ReplacesSpecificationId is int id ? rows.SingleOrDefault(s => s.Id == id) : null;
            if (edit.ReplacesSpecificationId.HasValue && (previous is null || previous.TestCode != edit.Row.TestCode))
                throw Invalid("Choose a limit row from the current set for the same test.");
            var replacement = ToSpecification(protocol.ItemId, edit.Row, previous);
            replacements.Add(replacement);
            if (previous is null)
                rows.Add(replacement);
            else
                rows[rows.IndexOf(previous)] = replacement;
        }

        RequireUniformLimitStages(rows);
        foreach (var replacement in replacements)
            await specifications.ValidateStabilityAsync(replacement, rows, ct);

        if (rows.GroupBy(s => new
            {
                s.TestCode, s.ParameterName, s.ProductionStageRole, s.RelatedSubstanceRow, s.HplcMethodImpurityId
            }).Any(group => group.Count() > 1))
            throw Invalid("Each amended limit row must be unique for its test and parameter.");
        return (current.Sequence + 1, rows);
    }

    private static Specification ToSpecification(int itemId, UpdateSpecificationRequest request, Specification? previous)
    {
        if (request.Grade is not null || request.ProductionStageRole is not (null or ProductionStageRole.Stability))
            throw Invalid("Protocol limits use the stability stage or a general row, with no grade.");
        var spec = new Specification
        {
            ItemId = itemId,
            TestCode = request.TestCode,
            ParameterName = RequiredText(request.ParameterName, 200, "parameter name"),
            DisplayOrder = request.DisplayOrder ?? previous?.DisplayOrder ?? 0,
            LimitType = request.LimitType ?? throw Invalid("Choose a limit type."),
            ReferenceStandard = request.ReferenceStandard,
            LowerLimit = request.LowerLimit,
            UpperLimit = request.UpperLimit,
            LowerInclusive = request.LowerInclusive ?? true,
            UpperInclusive = request.UpperInclusive ?? true,
            Target = request.Target,
            Tolerance = request.Tolerance,
            ToleranceMode = request.ToleranceMode,
            ExpectedResultText = request.ExpectedResultText,
            ExpectedState = request.ExpectedState,
            SampleQuantity = request.SampleQuantity,
            SampleQuantityUnit = request.SampleQuantityUnit,
            AlertLimit = request.AlertLimit ?? string.Empty,
            ActionLimit = request.ActionLimit ?? string.Empty,
            SpecLimit = request.SpecLimit ?? string.Empty,
            Unit = request.Unit ?? string.Empty,
            DilutionFactor = request.DilutionFactor,
            ResultBasis = request.ResultBasis,
            LabelClaim = request.LabelClaim,
            LabelClaimUnit = request.LabelClaimUnit,
            DosageForm = request.DosageForm,
            HplcMethodAnalyteId = request.HplcMethodAnalyteId,
            RelatedSubstanceRow = request.RelatedSubstanceRow,
            HplcMethodImpurityId = request.HplcMethodImpurityId,
            IcpTestElementId = request.IcpTestElementId,
            ProductionStageRole = request.ProductionStageRole ?? previous?.ProductionStageRole,
            Stages = request.Stages?.Select(s => new SpecificationStage
            {
                StageNumber = s.StageNumber, StageLabel = s.StageLabel, AcceptanceCriteriaText = s.AcceptanceCriteriaText
            }).ToList() ?? previous?.Stages ?? []
        };
        SpecificationService.ApplyCanonicalSpecLimit(spec);
        return spec;
    }

    internal static StabilityAmendmentResponse ToResponse(StabilityAmendment amendment) =>
        StabilityAmendmentResponse.From(amendment, ReadChange(amendment));

    private static AmendmentChange ReadChange(StabilityAmendment amendment) =>
        JsonSerializer.Deserialize<AmendmentChange>(amendment.ChangeJson) ?? throw Invalid("Provide an amendment change.");

    private Task<int> SignAmendmentAsync(StabilityAmendment amendment, int actor, string password, SignatureMeaning meaning, string? ipAddress, CancellationToken ct) =>
        SignAsync(db, signatures, actor, password, meaning, nameof(StabilityAmendment), amendment.Id, amendment.Version, amendment.Reason, ipAddress, ct);
}
