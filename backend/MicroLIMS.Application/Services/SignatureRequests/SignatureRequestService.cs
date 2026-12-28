using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Shared workflow engine for own-screen second-person signature requests.
// Handles submit, sign (via ISignatureRequestHandler), refuse, withdraw, void-triggered outdated transitions,
// and read queries for the queue and record screens.
public sealed class SignatureRequestService
{
    public const string SubmittedActionCode = "SIGNATURE_REQUEST_SUBMITTED";
    public const string SignedActionCode = "SIGNATURE_REQUEST_SIGNED";
    public const string RefusedActionCode = "SIGNATURE_REQUEST_REFUSED";
    public const string WithdrawnActionCode = "SIGNATURE_REQUEST_WITHDRAWN";
    public const string OutdatedActionCode = "SIGNATURE_REQUEST_OUTDATED";
    public const int MaxReasonLength = 1000;

    private readonly IMicroLimsDbContext _db;
    private readonly IElectronicSignatureService _signatures;
    private readonly PermissionService _permissions;
    private readonly IUserSectionScopeService _scope;
    private readonly IAuditEventService _audit;
    private readonly SignatureRequestOutboxHoldService _outboxHolds;
    private readonly TimeProvider _clock;
    private readonly IReadOnlyDictionary<SignatureRequestKind, ISignatureRequestHandler> _handlers;

    public SignatureRequestService(
        IMicroLimsDbContext db,
        IElectronicSignatureService signatures,
        PermissionService permissions,
        IUserSectionScopeService scope,
        IAuditEventService audit,
        SignatureRequestOutboxHoldService outboxHolds,
        IEnumerable<ISignatureRequestHandler>? handlers = null,
        TimeProvider? clock = null)
    {
        _db = db;
        _signatures = signatures;
        _permissions = permissions;
        _scope = scope;
        _audit = audit;
        _outboxHolds = outboxHolds;
        _clock = clock ?? TimeProvider.System;
        _handlers = (handlers ?? []).ToDictionary(h => h.Kind);
    }

    // A request is visible to its requester, to a person who may sign it (permission and independence, the same
    // rules as at signing), and on the record's own screen to whoever may read that record.
    public async Task<PagedResult<SignatureRequestDto>> ListAsync(
        int userId,
        SignatureRequestStatus? status = null,
        int page = 1,
        int pageSize = 25,
        CancellationToken ct = default,
        string? search = null)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize, 25);

        var query = await VisibleInListsAsync(userId, ct);
        if (status.HasValue)
            query = query.Where(r => r.Status == status.Value);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            query = query.Where(r => r.SubjectSummary.ToLower().Contains(term));
        }

        var total = await query.CountAsync(ct);
        var rows = await query
            .OrderByDescending(r => r.RequestedAtUtc)
            .ThenByDescending(r => r.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        return new PagedResult<SignatureRequestDto>
        {
            Items = await ToDtosAsync(rows, userId, ct),
            Page = page,
            PageSize = pageSize,
            TotalCount = total
        };
    }

    public async Task<IReadOnlyList<SignatureRequestDto>> ForRecordAsync(
        string entityType, int entityId, int userId, CancellationToken ct = default)
    {
        var visible = await VisibleInListsAsync(userId, ct);
        var readsRecord = entityType == ReviewEntityTypes.Sample && await CanReadSampleAsync(userId, entityId, ct);
        var query = readsRecord
            ? _db.SignatureRequests.AsNoTracking()
                .Where(r => r.Kind != SignatureRequestKind.IdentificationReplacement || visible.Any(v => v.Id == r.Id))
            : visible;
        // A request covering several records (a deviation closure) belongs to each of them.
        var rows = await query
            .Where(r => (r.EntityType == entityType && r.EntityId == entityId)
                || r.Targets.Any(t => t.EntityType == entityType && t.EntityId == entityId))
            .OrderByDescending(r => r.RequestedAtUtc)
            .ThenByDescending(r => r.Id)
            .Take(100)
            .ToListAsync(ct);

        return await ToDtosAsync(rows, userId, ct);
    }

    public async Task<SignatureRequestDto> GetByIdAsync(int requestId, int userId, CancellationToken ct = default)
    {
        var request = await _db.SignatureRequests.AsNoTracking()
            .SingleOrDefaultAsync(r => r.Id == requestId, ct)
            ?? throw new NotFoundException(
                MessageCodes.SignatureRequestNotFound,
                $"Signature request {requestId} was not found.",
                new Dictionary<string, string> { ["requestId"] = requestId.ToString(CultureInfo.InvariantCulture) });

        var visible = await (await VisibleInListsAsync(userId, ct))
            .AnyAsync(r => r.Id == requestId, ct)
            || (request.Kind != SignatureRequestKind.IdentificationReplacement
                && request.SampleId is int sampleId
                && await CanReadSampleAsync(userId, sampleId, ct));
        if (!visible)
            throw new CodedAccessDeniedException(
                MessageCodes.SignatureRequestUnauthorized,
                "You are not authorized to view this signature request.");

        return await ToDtoAsync(request, userId, ct);
    }

    // Empty for an inactive user or role, who then sees only the reads their own requests give.
    private Task<string[]> PermissionsOfAsync(int userId, CancellationToken ct) =>
        _db.Users.AsNoTracking()
            .Where(u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive)
            .SelectMany(u => _db.RolePermissions
                .Where(rp => rp.RoleId == u.RoleId && rp.Permission != null)
                .Select(rp => rp.Permission!.Code))
            .ToArrayAsync(ct);

    // The signature trail of a record as this user may see it. A request's own trail and an identification
    // attempt's are refused to a user who may not read them; on a sample or monitoring record, the signatures of
    // requests the user may not see are left out.
    public async Task<List<SignatureDto>> GetRecordTrailAsync(
        string entityType, int entityId, int userId, CancellationToken ct = default)
    {
        if (entityType == nameof(SignatureRequest))
            await GetByIdAsync(entityId, userId, ct);
        else if (entityType == nameof(MicroLIMS.Domain.Entities.Identification.IdentificationAttempt))
            await EnsureCanReadAttemptTrailAsync(entityId, userId, ct);
        return await ElectronicSignatureService.ReadTrailAsync(
            _db, entityType, entityId, await VisibleInListsAsync(userId, ct), ct);
    }

    // Guards the signature trail of an IdentificationAttempt so a reader from another laboratory cannot see
    // replacement signatures belonging to an isolate outside their readable section.
    public async Task EnsureCanReadAttemptTrailAsync(int attemptId, int userId, CancellationToken ct = default)
    {
        var sectionId = await _db.Set<MicroLIMS.Domain.Entities.Identification.IdentificationAttempt>().AsNoTracking()
            .Where(a => a.Id == attemptId)
            .Join(_db.Set<MicroLIMS.Domain.Entities.Identification.Isolate>().AsNoTracking(), a => a.IsolateId, i => i.Id, (_, i) => i.TestOrderId)
            .Join(_db.TestOrders.AsNoTracking(), oid => oid, o => o.Id, (_, o) => (int?)o.SectionId)
            .SingleOrDefaultAsync(ct);
        if (sectionId is not int targetSectionId)
            return;

        var active = await _db.Users.AsNoTracking()
            .AnyAsync(u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive, ct);
        if (active)
        {
            var readable = await _scope.GetReadableSectionIdsAsync(userId, ct);
            if (readable is null || readable.Contains(targetSectionId))
                return;
        }

        var permissions = await PermissionsOfAsync(userId, ct);
        var signable = SignableBy(_db, userId, permissions).Select(r => r.Id);
        var allowedViaRequest = await _db.SignatureRequests.AsNoTracking()
            .AnyAsync(r => r.Kind == SignatureRequestKind.IdentificationReplacement
                && r.EntityType == nameof(MicroLIMS.Domain.Entities.Identification.IdentificationAttempt)
                && r.EntityId == attemptId
                && (r.RequestedByUserId == userId || signable.Contains(r.Id)), ct);
        if (!allowedViaRequest)
            throw new CodedAccessDeniedException(
                MessageCodes.SignatureRequestUnauthorized,
                "You are not authorized to view this signature trail.");
    }

    // The requester, an eligible signer, for a monitoring change whoever may read that monitoring record
    // (the plan's view permission; water occurrences also follow the reader's sections), and for an identification
    // replacement whoever may read that isolate's own test order section.
    private async Task<IQueryable<SignatureRequest>> VisibleInListsAsync(int userId, CancellationToken ct)
    {
        var active = await _db.Users.AsNoTracking()
            .AnyAsync(u => u.Id == userId && u.IsActive && u.Role != null && u.Role.IsActive, ct);
        var permissions = await PermissionsOfAsync(userId, ct);
        var signable = SignableBy(_db, userId, permissions).Select(r => r.Id);
        var readsMonitoring = active && permissions.Contains(PermissionConstants.MonitoringPlanView);
        var sections = active ? await _scope.GetReadableSectionIdsAsync(userId, ct) : [];
        var allSections = active && sections is null;
        var sectionIds = sections?.ToArray() ?? [];
        return _db.SignatureRequests.AsNoTracking()
            .Where(r => r.RequestedByUserId == userId
                || signable.Contains(r.Id)
                || (r.Kind == SignatureRequestKind.IdentificationReplacement
                    && r.SectionId != null
                    && (allSections || sectionIds.Contains(r.SectionId.Value)))
                || (readsMonitoring && r.Kind == SignatureRequestKind.MonitoringDeviationClose)
                || (readsMonitoring && r.Kind == SignatureRequestKind.MonitoringWindowChange
                    && _db.MonitoringOccurrences.Any(o => o.Id == r.EntityId
                        && (o.Category != MonitoringCategory.Water || allSections
                            || (o.LabSectionId != null && sectionIds.Contains(o.LabSectionId.Value))))));
    }

    // The requests a user with these permissions may sign or refuse, as a query: the rules of SignerBlocksAsync.
    internal static IQueryable<SignatureRequest> SignableBy(IMicroLimsDbContext db, int userId, string[] permissions)
    {
        var approved = PostDecisionCorrectionGate.SamplesOriginallyApprovedBy(db, userId);
        return db.SignatureRequests.AsNoTracking()
            .Where(r => r.RequestedByUserId != userId
                && permissions.Contains(r.RequiredPermission)
                && (r.SampleId == null || !approved.Contains(r.SampleId.Value)));
    }

    public const string QaSigner = "Qa";
    public const string MonitoringApproverSigner = "MonitoringApprover";

    internal static string RequiredSignerOf(string permission) => permission switch
    {
        PermissionConstants.ErpApproveCorrection => QaSigner,
        PermissionConstants.MonitoringPlanApprove => MonitoringApproverSigner,
        _ => permission
    };

    private enum SignerBlock { Self, Unauthorized, OriginalApprover }

    // Who may decide a request: the one rule behind Sign, Refuse and the CanSign/CanRefuse flags.
    private async Task<Dictionary<int, (SignerBlock Block, string Message)>> SignerBlocksAsync(
        IReadOnlyCollection<SignatureRequest> requests, int userId, CancellationToken ct)
    {
        var blocks = new Dictionary<int, (SignerBlock, string)>();
        var permissions = await PermissionsOfAsync(userId, ct);
        var rest = new List<SignatureRequest>();
        foreach (var request in requests)
        {
            if (request.RequestedByUserId == userId)
                blocks[request.Id] = (SignerBlock.Self, "Segregation of duties: the requester cannot decide their own signature request.");
            else if (!permissions.Contains(request.RequiredPermission))
                blocks[request.Id] = (SignerBlock.Unauthorized, "You are not authorized to perform this action on the signature request.");
            else
                rest.Add(request);
        }
        foreach (var group in rest.GroupBy(r => r.Kind))
        {
            if (!_handlers.TryGetValue(group.Key, out var handler))
                continue;
            foreach (var (id, message) in await handler.SignerRefusalsAsync(group.ToList(), userId, ct))
                blocks[id] = (SignerBlock.OriginalApprover, message);
        }
        return blocks;
    }

    private async Task<SignatureRequestDto> ToDtoAsync(SignatureRequest request, int userId, CancellationToken ct) =>
        (await ToDtosAsync([request], userId, ct))[0];

    // A fixed number of queries however many requests there are.
    private async Task<List<SignatureRequestDto>> ToDtosAsync(
        IReadOnlyList<SignatureRequest> requests, int userId, CancellationToken ct)
    {
        if (requests.Count == 0)
            return [];
        var userIds = requests.Select(r => r.RequestedByUserId)
            .Concat(requests.Select(r => r.DecidedByUserId).OfType<int>()).Distinct().ToArray();
        var names = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.FullName, ct);
        var signatureIds = requests.Select(r => r.FirstSignatureId)
            .Concat(requests.Select(r => r.SecondSignatureId)).OfType<int>().ToArray();
        var signatures = await _db.ElectronicSignatures.AsNoTracking().Where(s => signatureIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, ct);
        var sectionIds = requests.Where(r => r.Kind == SignatureRequestKind.IdentificationReplacement)
            .Select(r => r.SectionId).OfType<int>().Distinct().ToArray();
        var sections = sectionIds.Length == 0
            ? []
            : await _db.DocumentSections.AsNoTracking().Where(s => sectionIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var blocks = await SignerBlocksAsync(
            requests.Where(r => r.Status == SignatureRequestStatus.Waiting).ToList(), userId, ct);

        SignatureRequestSignature? Shown(int? id)
        {
            if (id is null || !signatures.TryGetValue(id.Value, out var s))
                return null;
            var meaning = s.MeaningOfSignature.ToString();
            return new(s.UserFullNameSnapshot, s.RoleNameSnapshot ?? s.RoleSnapshot, s.SignedAt, meaning,
                ReportVocabulary.RecordedSignatureMeaning(meaning, s.Comment, s.EntityType), s.Comment);
        }

        return requests.Select(r =>
        {
            var waiting = r.Status == SignatureRequestStatus.Waiting;
            var hasHandler = _handlers.TryGetValue(r.Kind, out var handler);
            var decides = waiting && !blocks.ContainsKey(r.Id);
            var second = hasHandler ? handler!.SecondSignatureMeaning.ToString() : null;
            return new SignatureRequestDto(
                r.Id, r.Version, r.Kind, r.Status, r.EntityType, r.EntityId, r.SampleId, r.SectionId,
                r.ExpectedVersion, r.SubjectSummary, r.Reason, r.RequiredPermission, RequiredSignerOf(r.RequiredPermission),
                r.RequestedByUserId, names.GetValueOrDefault(r.RequestedByUserId), r.RequestedAtUtc, r.FirstSignatureId,
                r.DecidedByUserId, r.DecidedByUserId is int by ? names.GetValueOrDefault(by) : null, r.DecidedAtUtc,
                r.DecisionReason, r.SecondSignatureId, r.DeliveryWarning,
                second, second is null ? null : ReportVocabulary.SignatureMeaning(second),
                Shown(r.FirstSignatureId), Shown(r.SecondSignatureId),
                decides && hasHandler, decides, waiting && r.RequestedByUserId == userId,
                SignatureRequestChanges.For(r, r.SectionId is int section ? sections.GetValueOrDefault(section) : null));
        }).ToList();
    }

    public Task<PostDecisionCorrectionGate.SampleChangeApprovalPreview> GetSampleChangeApprovalPreviewAsync(
        int sampleId, PostDecisionChangeKind kind, CancellationToken ct = default) =>
        PostDecisionCorrectionGate.GetChangeApprovalPreviewAsync(_db, sampleId, kind, ct);

    private async Task<bool> CanReadSampleAsync(int userId, int sampleId, CancellationToken ct)
    {
        try
        {
            await _scope.EnsureSampleAccessAsync(userId, sampleId, ct, SectionAccess.Read);
            return true;
        }
        catch (UnauthorizedAccessException)
        {
            return false;
        }
    }

    public Task<SignatureRequestDto> SubmitAsync(SubmitSignatureRequestCommand cmd, CancellationToken ct = default)
    {
        var trimmedReason = RequireReason(cmd.Reason);
        if (cmd.RequesterUserId <= 0)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestActingUserRequired,
                "An authenticated user is required.");
        if (cmd.FirstSignatureMeaning.HasValue && string.IsNullOrWhiteSpace(cmd.RequesterPassword))
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestPasswordRequired,
                "Your password is required to sign.");

        return UnitOfWork.RunAsync(_db, async () =>
        {
            var previousUser = _db.CurrentUserId;
            _db.CurrentUserId = cmd.RequesterUserId;
            try
            {
                var requesterActive = await _db.Users.AsNoTracking()
                    .AnyAsync(u => u.Id == cmd.RequesterUserId && u.IsActive && u.Role != null && u.Role.IsActive, ct);
                if (!requesterActive)
                    throw new CodedAccessDeniedException(
                        MessageCodes.SignatureRequestUnauthorized,
                        "An active user is required to submit a signature request.");

                IReadOnlyList<IntegrationOutboxMessage> lockedCandidates = [];
                string? deliveryWarning = null;
                if (cmd.ApplyErpHold && cmd.SampleId is int holdSampleId)
                {
                    await OosGate.LockSampleDecisionAsync(_db, holdSampleId, ct);
                    await _outboxHolds.AcquireSampleOutboxLockAsync(holdSampleId, ct);
                    (lockedCandidates, deliveryWarning) =
                        await _outboxHolds.LockCandidatesAndBuildWarningAsync(holdSampleId, cmd.TakeOverConfigurationHolds, ct);
                }

                var now = _clock.GetUtcNow().UtcDateTime;
                var request = new SignatureRequest
                {
                    Kind = cmd.Kind,
                    Status = SignatureRequestStatus.Waiting,
                    EntityType = cmd.EntityType,
                    EntityId = cmd.EntityId,
                    SampleId = cmd.SampleId,
                    SectionId = cmd.SectionId,
                    ExpectedVersion = cmd.ExpectedVersion,
                    ProposedPayloadJson = cmd.ProposedPayloadJson,
                    SubjectSummary = cmd.SubjectSummary,
                    Reason = trimmedReason,
                    RequiredPermission = cmd.RequiredPermission,
                    RequestedByUserId = cmd.RequesterUserId,
                    RequestedAtUtc = now,
                    DeliveryWarning = deliveryWarning
                };

                foreach (var target in cmd.Targets)
                {
                    request.Targets.Add(new SignatureRequestTarget
                    {
                        EntityType = target.EntityType,
                        EntityId = target.EntityId,
                        ExpectedVersion = target.ExpectedVersion,
                        IsWaiting = true
                    });
                }

                _db.SignatureRequests.Add(request);
                var saved = await _db.TrySaveChangesAsync(
                    ct,
                    UniqueIndexNames.SignatureRequestWaitingTargetKind,
                    UniqueIndexNames.SignatureRequestTargetWaiting);
                if (!saved)
                    throw new BusinessRuleException(
                        MessageCodes.SignatureRequestAlreadyWaiting,
                        "A signature request is already waiting for this record.");

                if (cmd.FirstSignatureMeaning is SignatureMeaning firstMeaning)
                {
                    var comment = cmd.FirstSignatureComment
                        ?? $"[{cmd.Kind}] (v{cmd.ExpectedVersion.ToString(CultureInfo.InvariantCulture)}) {trimmedReason}";
                    // Verified against the record itself: a refused attempt must name it, because the request
                    // is rolled back with the attempt. The signature is then bound to the request, before it is saved.
                    var firstSig = await _signatures.SignAsync(
                        cmd.RequesterUserId,
                        cmd.RequesterPassword!,
                        firstMeaning,
                        cmd.EntityType,
                        cmd.EntityId,
                        comment,
                        cmd.IpAddress,
                        ct);
                    firstSig.EntityType = nameof(SignatureRequest);
                    firstSig.EntityId = request.Id;
                    await _db.SaveChangesAsync(ct);

                    // Decision D: allowed exactly once NULL -> value while Waiting by PostgreSQL trigger.
                    request.FirstSignatureId = firstSig.Id;
                    await _db.SaveChangesAsync(ct);
                }

                if (lockedCandidates.Count > 0)
                    await _outboxHolds.HoldLockedAsync(request, cmd.RequesterUserId, lockedCandidates, ct);

                await _audit.RecordUserEventAsync(
                    SubmittedActionCode,
                    AuditActionCategory.Other,
                    nameof(SignatureRequest),
                    reason: trimmedReason,
                    entityId: request.Id.ToString(CultureInfo.InvariantCulture),
                    sampleId: request.SampleId,
                    changes:
                    [
                        new AuditFieldChange("Kind", null, request.Kind.ToString()),
                        new AuditFieldChange("Status", null, SignatureRequestStatus.Waiting.ToString()),
                        new AuditFieldChange("EntityType", null, request.EntityType),
                        new AuditFieldChange("EntityId", null, request.EntityId.ToString(CultureInfo.InvariantCulture)),
                        new AuditFieldChange("HeldMessageCount", null, lockedCandidates.Count.ToString(CultureInfo.InvariantCulture)),
                        new AuditFieldChange("DeliveryWarning", null, deliveryWarning)
                    ],
                    cancellationToken: ct);

                return await ToDtoAsync(request, cmd.RequesterUserId, ct);
            }
            finally
            {
                _db.CurrentUserId = previousUser;
            }
        }, ct);
    }

    public async Task<SignatureRequestDto> SignAsync(SignRequestCommand cmd, CancellationToken ct = default)
    {
        var trimmedReason = RequireReason(cmd.Reason);
        RequireExpectedVersionValue(cmd.ExpectedRequestVersion);
        if (string.IsNullOrWhiteSpace(cmd.Password))
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestPasswordRequired,
                "Your password is required to sign.");

        var meta = await _db.SignatureRequests.AsNoTracking()
            .Where(r => r.Id == cmd.RequestId)
            .Select(r => new { r.Id, r.Kind, r.SampleId })
            .SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.SignatureRequestNotFound,
                $"Signature request {cmd.RequestId} was not found.",
                new Dictionary<string, string> { ["requestId"] = cmd.RequestId.ToString(CultureInfo.InvariantCulture) });

        var handler = RequireHandler(meta.Kind);

        var outcome = await UnitOfWork.RunAsync(_db, async () =>
        {
            var previousUser = _db.CurrentUserId;
            var previousExpectedVersion = _db.ExpectedVersion;
            _db.CurrentUserId = cmd.SignerUserId;
            // The caller's If-Match is the version of the request, checked from the command. It must never be
            // applied to the records the change touches: their versions are the handler's to check.
            _db.ExpectedVersion = null;
            try
            {
                // Lock order: target record locks first (per existing workflow order), then SignatureRequest.
                var snapshot = await _db.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == cmd.RequestId, ct);
                await handler.LockTargetsAsync(snapshot, ct);
                var request = await LockRequestAsync(cmd.RequestId, ct);

                EnsureExpectedVersion(request, cmd.ExpectedRequestVersion);
                EnsureWaiting(request);

                await EnsureSignerEligibleAsync(request, cmd.SignerUserId, ct);
                await EnsureRequesterStillEligibleAsync(request, handler, ct);

                var now = _clock.GetUtcNow().UtcDateTime;

                // Decision C: if outdated, commit Outdated + restored holds FIRST, then throw after UnitOfWork returns.
                var outdatedReason = await handler.CheckCurrentAsync(request, ct);
                if (outdatedReason is not null)
                {
                    // A wrong password changes nothing, so it is checked before the request is closed.
                    await _signatures.VerifyPasswordAsync(cmd.SignerUserId, cmd.Password, handler.SecondSignatureMeaning,
                        nameof(SignatureRequest), request.Id, ct);
                    await TransitionToOutdatedAsync(request, cmd.SignerUserId, outdatedReason, now, ct);
                    return (Dto: (SignatureRequestDto?)null, OutdatedReason: (string?)outdatedReason);
                }

                var isErpApproval = request.SampleId.HasValue
                    && request.RequiredPermission == PermissionConstants.ErpApproveCorrection;
                var boundVersion = isErpApproval
                    ? await handler.GetSampleVersionForSecondSignatureAsync(request, ct)
                    : request.ExpectedVersion;
                var sigComment = isErpApproval
                    ? $"[{MapPostDecisionKind(request.Kind)}] (req #{request.Id}, v{(boundVersion ?? request.ExpectedVersion).ToString(CultureInfo.InvariantCulture)}) {trimmedReason}"
                    : $"[{request.Kind}] (req #{request.Id}) {trimmedReason}";

                var secondSig = await _signatures.SignAsync(
                    cmd.SignerUserId,
                    cmd.Password,
                    handler.SecondSignatureMeaning,
                    nameof(SignatureRequest),
                    request.Id,
                    sigComment,
                    cmd.IpAddress,
                    ct);
                await _db.SaveChangesAsync(ct);

                // F2: for a void, mark sibling waiting requests Outdated and restore their holds BEFORE the void
                // takes over outbox messages and before the sample holds Voided in the DB.
                if (request.Kind == SignatureRequestKind.SampleVoid && request.SampleId is int voidSampleId)
                {
                    await MarkSiblingRequestsOutdatedForVoidAsync(
                        voidSampleId, cmd.SignerUserId, "Sample was voided.", exceptRequestId: request.Id, ct);
                }

                // F2: transfer/take over holds and open ErpManualCorrectionTask BEFORE ApplyAsync so
                // VoidedSampleBackstop never rejects a NEW task on a voided sample.
                if (isErpApproval && request.SampleId is int erpSampleId)
                {
                    var (heldIds, combinedWarning, lotNumber) = await _outboxHolds.TransferHoldsToSignedAsync(
                        request,
                        cmd.SignerUserId,
                        trimmedReason,
                        takeOverConfigurationHolds: request.Kind == SignatureRequestKind.SampleVoid,
                        now,
                        ct);

                    // F5: preserve ERP_POST_DECISION_CORRECTION_APPROVED audit event attributed to QA signer.
                    await _audit.RecordUserEventAsync(
                        PostDecisionCorrectionGate.ApprovedActionCode,
                        AuditActionCategory.Other,
                        ReviewEntityTypes.Sample,
                        reason: trimmedReason,
                        entityId: erpSampleId.ToString(CultureInfo.InvariantCulture),
                        sampleId: erpSampleId,
                        changes:
                        [
                            new AuditFieldChange("ChangeKind", null, MapPostDecisionKind(request.Kind).ToString()),
                            new AuditFieldChange("ActingUserId", null, request.RequestedByUserId.ToString(CultureInfo.InvariantCulture)),
                            new AuditFieldChange("SampleVersion", null, (boundVersion ?? request.ExpectedVersion).ToString(CultureInfo.InvariantCulture)),
                            new AuditFieldChange("InspectionLotNumber", null, lotNumber),
                            new AuditFieldChange("HeldMessageIds", null, heldIds.Count == 0 ? "none" : string.Join(",", heldIds)),
                            new AuditFieldChange("PossibleDelivery", null, combinedWarning),
                            new AuditFieldChange("SignatureRequestId", null, request.Id.ToString(CultureInfo.InvariantCulture))
                        ],
                        cancellationToken: ct);
                }

                // Apply the business change attributed to the requester, then restore QA actor for finalization.
                _db.CurrentUserId = request.RequestedByUserId;
                try
                {
                    await handler.ApplyAsync(request, cmd.SignerUserId, secondSig, trimmedReason, cmd.IpAddress, ct);
                }
                finally
                {
                    _db.CurrentUserId = cmd.SignerUserId;
                }

                // What this change made impossible for other waiting requests ends with it.
                foreach (var ended in await handler.EndedByApplyingAsync(request, ct))
                    await MarkOutdatedForTargetsAsync(ended.EntityType, ended.EntityIds, cmd.SignerUserId, ended.Reason,
                        exceptRequestId: request.Id, ct: ct);

                request.Status = SignatureRequestStatus.Signed;
                request.DecidedByUserId = cmd.SignerUserId;
                request.DecidedAtUtc = now;
                request.DecisionReason = trimmedReason;
                request.SecondSignatureId = secondSig.Id;
                await FlipTargetsNotWaitingAsync(request.Id, ct);
                await _db.SaveChangesAsync(ct);

                await _audit.RecordUserEventAsync(
                    SignedActionCode,
                    AuditActionCategory.Other,
                    nameof(SignatureRequest),
                    reason: trimmedReason,
                    entityId: request.Id.ToString(CultureInfo.InvariantCulture),
                    sampleId: request.SampleId,
                    changes:
                    [
                        new AuditFieldChange("Status", SignatureRequestStatus.Waiting.ToString(), SignatureRequestStatus.Signed.ToString()),
                        new AuditFieldChange("SecondSignatureId", null, secondSig.Id.ToString(CultureInfo.InvariantCulture)),
                        new AuditFieldChange("RequestedByUserId", null, request.RequestedByUserId.ToString(CultureInfo.InvariantCulture))
                    ],
                    cancellationToken: ct);

                return (Dto: (SignatureRequestDto?)await ToDtoAsync(request, cmd.SignerUserId, ct), OutdatedReason: (string?)null);
            }
            finally
            {
                _db.CurrentUserId = previousUser;
                _db.ExpectedVersion = previousExpectedVersion;
            }
        }, ct);

        if (outcome.OutdatedReason is not null)
            throw new DbUpdateConcurrencyException(outcome.OutdatedReason);

        return outcome.Dto!;
    }

    public async Task<SignatureRequestDto> RefuseAsync(RefuseOrWithdrawCommand cmd, CancellationToken ct = default)
    {
        var trimmedReason = RequireReason(cmd.Reason);
        RequireExpectedVersionValue(cmd.ExpectedRequestVersion);

        var meta = await _db.SignatureRequests.AsNoTracking()
            .Where(r => r.Id == cmd.RequestId)
            .Select(r => new { r.Id, r.Kind, r.SampleId })
            .SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(
                MessageCodes.SignatureRequestNotFound,
                $"Signature request {cmd.RequestId} was not found.",
                new Dictionary<string, string> { ["requestId"] = cmd.RequestId.ToString(CultureInfo.InvariantCulture) });

        _handlers.TryGetValue(meta.Kind, out var handler);

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            var previousUser = _db.CurrentUserId;
            _db.CurrentUserId = cmd.ActorUserId;
            try
            {
                var snapshot = await _db.SignatureRequests.AsNoTracking().SingleAsync(r => r.Id == cmd.RequestId, ct);
                if (handler is not null)
                    await handler.LockTargetsAsync(snapshot, ct);
                else if (snapshot.SampleId is int sampleId)
                    await OosGate.LockSampleDecisionAsync(_db, sampleId, ct);

                var request = await LockRequestAsync(cmd.RequestId, ct);
                EnsureExpectedVersion(request, cmd.ExpectedRequestVersion);
                EnsureWaiting(request);

                await EnsureSignerEligibleAsync(request, cmd.ActorUserId, ct);

                var now = _clock.GetUtcNow().UtcDateTime;
                request.Status = SignatureRequestStatus.Refused;
                request.DecidedByUserId = cmd.ActorUserId;
                request.DecidedAtUtc = now;
                request.DecisionReason = trimmedReason;
                await FlipTargetsNotWaitingAsync(request.Id, ct);
                await _db.SaveChangesAsync(ct);

                var (restored, keptHeld) = await _outboxHolds.ReleaseForEndedRequestAsync(request, "was refused", now, ct);

                await _audit.RecordUserEventAsync(
                    RefusedActionCode,
                    AuditActionCategory.Other,
                    nameof(SignatureRequest),
                    reason: trimmedReason,
                    entityId: request.Id.ToString(CultureInfo.InvariantCulture),
                    sampleId: request.SampleId,
                    changes:
                    [
                        new AuditFieldChange("Status", SignatureRequestStatus.Waiting.ToString(), SignatureRequestStatus.Refused.ToString()),
                        new AuditFieldChange("RestoredOutboxCount", null, restored.ToString(CultureInfo.InvariantCulture)),
                        new AuditFieldChange("KeptSendingHeldCount", null, keptHeld.ToString(CultureInfo.InvariantCulture))
                    ],
                    cancellationToken: ct);

                return await ToDtoAsync(request, cmd.ActorUserId, ct);
            }
            finally
            {
                _db.CurrentUserId = previousUser;
            }
        }, ct);
    }

    public Task<SignatureRequestDto> WithdrawAsync(RefuseOrWithdrawCommand cmd, CancellationToken ct = default)
    {
        var trimmedReason = RequireReason(cmd.Reason);
        RequireExpectedVersionValue(cmd.ExpectedRequestVersion);

        return UnitOfWork.RunAsync(_db, async () =>
        {
            var previousUser = _db.CurrentUserId;
            _db.CurrentUserId = cmd.ActorUserId;
            try
            {
                var snapshot = await _db.SignatureRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == cmd.RequestId, ct)
                    ?? throw new NotFoundException(
                        MessageCodes.SignatureRequestNotFound,
                        $"Signature request {cmd.RequestId} was not found.",
                        new Dictionary<string, string> { ["requestId"] = cmd.RequestId.ToString(CultureInfo.InvariantCulture) });

                if (snapshot.SampleId is int sampleId)
                    await OosGate.LockSampleDecisionAsync(_db, sampleId, ct);

                var request = await LockRequestAsync(cmd.RequestId, ct);
                EnsureExpectedVersion(request, cmd.ExpectedRequestVersion);
                EnsureWaiting(request);

                if (request.RequestedByUserId != cmd.ActorUserId)
                    throw new CodedAccessDeniedException(
                        MessageCodes.SignatureRequestWithdrawRequesterOnly,
                        "Only the requester may withdraw a waiting signature request.");

                var now = _clock.GetUtcNow().UtcDateTime;
                request.Status = SignatureRequestStatus.Withdrawn;
                request.DecidedByUserId = cmd.ActorUserId;
                request.DecidedAtUtc = now;
                request.DecisionReason = trimmedReason;
                await FlipTargetsNotWaitingAsync(request.Id, ct);
                await _db.SaveChangesAsync(ct);

                var (restored, keptHeld) = await _outboxHolds.ReleaseForEndedRequestAsync(request, "was withdrawn", now, ct);

                await _audit.RecordUserEventAsync(
                    WithdrawnActionCode,
                    AuditActionCategory.Other,
                    nameof(SignatureRequest),
                    reason: trimmedReason,
                    entityId: request.Id.ToString(CultureInfo.InvariantCulture),
                    sampleId: request.SampleId,
                    changes:
                    [
                        new AuditFieldChange("Status", SignatureRequestStatus.Waiting.ToString(), SignatureRequestStatus.Withdrawn.ToString()),
                        new AuditFieldChange("RestoredOutboxCount", null, restored.ToString(CultureInfo.InvariantCulture)),
                        new AuditFieldChange("KeptSendingHeldCount", null, keptHeld.ToString(CultureInfo.InvariantCulture))
                    ],
                    cancellationToken: ct);

                return await ToDtoAsync(request, cmd.ActorUserId, ct);
            }
            finally
            {
                _db.CurrentUserId = previousUser;
            }
        }, ct);
    }

    // Called inside the void transaction (which already holds LockSampleForVoidAsync -> LockSampleDecisionAsync -> TestOrderLocks).
    public async Task<int> MarkSiblingRequestsOutdatedForVoidAsync(
        int sampleId,
        int voidActorUserId,
        string reason,
        int? exceptRequestId = null,
        CancellationToken ct = default)
    {
        var siblings = _db.Database.IsRelational()
            ? await _db.SignatureRequests.FromSqlInterpolated($"""
                SELECT *, xmin FROM "SignatureRequests"
                WHERE "SampleId" = {sampleId} AND "Status" = {(int)SignatureRequestStatus.Waiting}
                  AND ({exceptRequestId}::int IS NULL OR "Id" <> {exceptRequestId})
                ORDER BY "Id" FOR UPDATE
                """).ToListAsync(ct)
            : await _db.SignatureRequests
                .Where(r => r.SampleId == sampleId && r.Status == SignatureRequestStatus.Waiting
                    && (exceptRequestId == null || r.Id != exceptRequestId))
                .OrderBy(r => r.Id)
                .ToListAsync(ct);

        await OutdateAsync(siblings, voidActorUserId, reason, ct);
        return siblings.Count;
    }

    // For an action that makes a waiting request impossible for good (a voided isolate, a skipped or retired
    // occurrence): every waiting request on one of these targets becomes Outdated and releases what it held.
    // Call it inside the action's own transaction, after the action's locks. `only` narrows to the requests
    // the action really ends.
    public async Task<int> MarkOutdatedForTargetsAsync(
        string entityType,
        IReadOnlyCollection<int> entityIds,
        int actorUserId,
        string reason,
        int? exceptRequestId = null,
        Func<SignatureRequest, bool>? only = null,
        CancellationToken ct = default)
    {
        if (entityIds.Count == 0)
            return 0;
        var ids = entityIds.Distinct().ToArray();
        var requestIds = await _db.SignatureRequestTargets.AsNoTracking()
            .Where(t => t.IsWaiting && t.EntityType == entityType && ids.Contains(t.EntityId)
                && (exceptRequestId == null || t.SignatureRequestId != exceptRequestId))
            .Select(t => t.SignatureRequestId).Distinct().ToArrayAsync(ct);
        if (requestIds.Length == 0)
            return 0;

        var requests = _db.Database.IsRelational()
            ? await _db.SignatureRequests.FromSqlInterpolated($"""
                SELECT *, xmin FROM "SignatureRequests"
                WHERE "Id" = ANY({requestIds}) AND "Status" = {(int)SignatureRequestStatus.Waiting}
                ORDER BY "Id" FOR UPDATE
                """).ToListAsync(ct)
            : await _db.SignatureRequests
                .Where(r => requestIds.Contains(r.Id) && r.Status == SignatureRequestStatus.Waiting)
                .OrderBy(r => r.Id)
                .ToListAsync(ct);
        var ended = only is null ? requests : requests.Where(only).ToList();
        await OutdateAsync(ended, actorUserId, reason, ct);
        return ended.Count;
    }

    private async Task OutdateAsync(IReadOnlyList<SignatureRequest> requests, int actorUserId, string reason, CancellationToken ct)
    {
        if (requests.Count == 0)
            return;
        var now = _clock.GetUtcNow().UtcDateTime;
        var previousUser = _db.CurrentUserId;
        _db.CurrentUserId = actorUserId;
        try
        {
            foreach (var request in requests)
                await TransitionToOutdatedAsync(request, actorUserId, reason, now, ct);
        }
        finally
        {
            _db.CurrentUserId = previousUser;
        }
    }

    private async Task TransitionToOutdatedAsync(
        SignatureRequest request, int actorUserId, string outdatedReason, DateTime nowUtc, CancellationToken ct)
    {
        var reason = outdatedReason.Length <= MaxReasonLength ? outdatedReason : outdatedReason[..MaxReasonLength];
        request.Status = SignatureRequestStatus.Outdated;
        request.DecidedByUserId = actorUserId;
        request.DecidedAtUtc = nowUtc;
        request.DecisionReason = reason;
        await FlipTargetsNotWaitingAsync(request.Id, ct);
        await _db.SaveChangesAsync(ct);

        var (restored, keptHeld) = await _outboxHolds.ReleaseForEndedRequestAsync(request, "became outdated", nowUtc, ct);

        await _audit.RecordUserEventAsync(
            OutdatedActionCode,
            AuditActionCategory.Other,
            nameof(SignatureRequest),
            reason: reason,
            entityId: request.Id.ToString(CultureInfo.InvariantCulture),
            sampleId: request.SampleId,
            changes:
            [
                new AuditFieldChange("Status", SignatureRequestStatus.Waiting.ToString(), SignatureRequestStatus.Outdated.ToString()),
                new AuditFieldChange("RestoredOutboxCount", null, restored.ToString(CultureInfo.InvariantCulture)),
                new AuditFieldChange("KeptSendingHeldCount", null, keptHeld.ToString(CultureInfo.InvariantCulture))
            ],
            cancellationToken: ct);
    }

    private async Task FlipTargetsNotWaitingAsync(int requestId, CancellationToken ct)
    {
        var targets = await _db.SignatureRequestTargets
            .Where(t => t.SignatureRequestId == requestId && t.IsWaiting)
            .ToListAsync(ct);
        foreach (var target in targets)
            target.IsWaiting = false;
    }

    private async Task<SignatureRequest> LockRequestAsync(int requestId, CancellationToken ct)
    {
        var request = _db.Database.IsRelational()
            ? await _db.SignatureRequests.FromSqlInterpolated($"""
                SELECT *, xmin FROM "SignatureRequests"
                WHERE "Id" = {requestId} FOR UPDATE
                """).SingleOrDefaultAsync(ct)
            : await _db.SignatureRequests.SingleOrDefaultAsync(r => r.Id == requestId, ct);

        return request ?? throw new NotFoundException(
            MessageCodes.SignatureRequestNotFound,
            $"Signature request {requestId} was not found.",
            new Dictionary<string, string> { ["requestId"] = requestId.ToString(CultureInfo.InvariantCulture) });
    }

    private async Task EnsureSignerEligibleAsync(SignatureRequest request, int signerUserId, CancellationToken ct)
    {
        if (!(await SignerBlocksAsync([request], signerUserId, ct)).TryGetValue(request.Id, out var blocked))
            return;
        throw new CodedAccessDeniedException(blocked.Block switch
        {
            SignerBlock.Self => MessageCodes.SignatureRequestSelfDecisionRefused,
            SignerBlock.Unauthorized => MessageCodes.SignatureRequestUnauthorized,
            _ => MessageCodes.SignatureRequestOriginalApproverRefused
        }, blocked.Message);
    }

    private async Task EnsureRequesterStillEligibleAsync(
        SignatureRequest request, ISignatureRequestHandler handler, CancellationToken ct)
    {
        var requesterActive = await _db.Users.AsNoTracking()
            .AnyAsync(u => u.Id == request.RequestedByUserId && u.IsActive && u.Role != null && u.Role.IsActive, ct);
        if (!requesterActive)
            throw new CodedAccessDeniedException(
                MessageCodes.SignatureRequestRequesterIneligible,
                "The requester is no longer eligible to make this change; submit a new request.");

        var refusal = await handler.CheckRequesterStillEligibleAsync(request, ct);
        if (refusal is not null)
            throw new CodedAccessDeniedException(MessageCodes.SignatureRequestRequesterIneligible, refusal);
    }

    private ISignatureRequestHandler RequireHandler(SignatureRequestKind kind) =>
        _handlers.TryGetValue(kind, out var handler)
            ? handler
            : throw new BusinessRuleException(
                MessageCodes.SignatureRequestHandlerMissing,
                "This signature request type cannot be processed right now.");

    private static void EnsureWaiting(SignatureRequest request)
    {
        if (request.Status != SignatureRequestStatus.Waiting)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestNotWaiting,
                "This signature request is no longer waiting for a decision.");
    }

    private static void RequireExpectedVersionValue(uint expectedVersion)
    {
        if (expectedVersion == 0)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestVersionRequired,
                "Reload the signature request before submitting again.");
    }

    private static void EnsureExpectedVersion(SignatureRequest request, uint expectedVersion)
    {
        if (expectedVersion != request.Version)
            throw new DbUpdateConcurrencyException(
                $"SignatureRequest changed after it was loaded (version {expectedVersion}, now {request.Version}).");
    }

    private static string RequireReason(string? reason)
    {
        var trimmed = reason?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestReasonRequired,
                "A reason is required.");
        if (trimmed.Length > MaxReasonLength)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestReasonTooLong,
                $"The reason cannot exceed {MaxReasonLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxReasonLength.ToString(CultureInfo.InvariantCulture) });
        return trimmed;
    }

    internal static PostDecisionChangeKind MapPostDecisionKind(SignatureRequestKind kind) => kind switch
    {
        SignatureRequestKind.IdentificationReplacement => PostDecisionChangeKind.IdentificationChange,
        SignatureRequestKind.SampleVoid => PostDecisionChangeKind.Void,
        SignatureRequestKind.SampleCustomerChange => PostDecisionChangeKind.CustomerChange,
        SignatureRequestKind.SampleAddLaboratory => PostDecisionChangeKind.Reopen,
        _ => PostDecisionChangeKind.ResultCorrection
    };
}
