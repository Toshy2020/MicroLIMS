using System.Globalization;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Retention;
using MicroLIMS.Application.Services.SignatureRequests;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Identification;

public sealed class IsolateService(IMicroLimsDbContext db, ILabClock clock,
    IUserSectionScopeService scope, IdentificationRecording recording,
    ICompetencyGuard _competency, ISopRevisionCapture _sopCapture, SignatureRequestService signatureRequests)
{
    public async Task<IsolateDto> CreateAsync(CreateIsolateRequest request, int userId, CancellationToken ct = default)
    {
        await recording.RequirePermissionAsync(userId, ct);
        if (request.WorkflowStepResultId.HasValue == request.SampleLocationId.HasValue)
            throw new BusinessRuleException(MessageCodes.IdentificationSourceRequired, "Select exactly one isolate source.");

        var source = request.WorkflowStepResultId is int step
            ? await db.WorkflowStepResults.AsNoTracking().Where(s => s.Id == step)
                .Select(s => new { s.TestOrderId, Eligible = true }).SingleOrDefaultAsync(ct)
            : await db.SampleLocations.AsNoTracking().Where(s => s.Id == request.SampleLocationId)
                .Select(s => new { s.TestOrderId, Eligible = s.EnteredAt != null }).SingleOrDefaultAsync(ct);
        if (source is null)
            throw new NotFoundException(MessageCodes.IdentificationSourceNotFound, "The isolate source was not found.");
        await IdentificationRecording.EnsureOrderAccessAsync(scope, userId, source.TestOrderId, SectionAccess.Write, ct);
        if (!source.Eligible || (request.WorkflowStepResultId is int platingId
            && (await IdentificationRecording.LoadBiochemicalStepsAsync(db, platingId, ct)).Count == 0))
            throw new BusinessRuleException(MessageCodes.IdentificationIneligibleSource,
                "Select a plating result linked to a later biochemical step, or a location with an entered result.");

        return await UnitOfWork.RunAsync(db, async () =>
        {
            // The order first, then the plate: biochemical entry and session reset take them in this order.
            await TestOrderLocks.LockOrdersAsync(db, [source.TestOrderId], ct);
            if (request.WorkflowStepResultId is int plateId)
                await IdentificationRecording.LockSourcePlateAsync(db, plateId, ct);
            return await InsertAsync(source.TestOrderId, request.WorkflowStepResultId, request.SampleLocationId, null,
                new SubCultureRequest(request.Medium, request.PlateRef, request.ColonyDescription), userId, ct);
        }, ct);
    }

    public Task<IsolateDto> SubCultureAsync(int parentId, SubCultureRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var parent = await recording.LoadForWriteAsync(parentId, userId, tracked: false, ct);
            IdentificationRecording.EnsureOpen(parent);
            return await InsertAsync(parent.TestOrderId, parent.WorkflowStepResultId, parent.SampleLocationId,
                parent.Id, request, userId, ct);
        }, ct);

    public Task<IsolateDto> VoidAsync(int id, string reason, uint version, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, async () =>
        {
            var isolate = await recording.LoadForWriteAsync(id, userId, tracked: true, ct);
            if (isolate.Version != version)
                throw new IsolateConcurrencyException();
            IdentificationRecording.EnsureOpen(isolate);
            if (string.IsNullOrWhiteSpace(reason))
                throw new BusinessRuleException(MessageCodes.IdentificationVoidReasonRequired, "Enter a reason for voiding the isolate.");
            using var audit = AuditReasonScope.Append(db, reason.Trim());
            var order = await db.TestOrders.SingleAsync(o => o.Id == isolate.TestOrderId, ct);
            await _sopCapture.CaptureIfNeededAsync(order, ct);
            isolate.VoidedAtUtc = clock.UtcNow.UtcDateTime;
            isolate.VoidedByUserId = userId;
            isolate.VoidReason = reason.Trim();
            await db.SaveChangesAsync(ct);
            // A replacement of this isolate's identity can never be signed now.
            await signatureRequests.MarkOutdatedForTargetsAsync(nameof(Isolate), [isolate.Id], userId,
                "The isolate was voided.", ct: ct);
            return IsolateDto.From(isolate);
        }, ct);

    private async Task<IsolateDto> InsertAsync(int orderId, int? stepId, int? locationId, int? parentId,
        SubCultureRequest request, int userId, CancellationToken ct)
    {
        IdentificationRecording.RequireDetails(!string.IsNullOrWhiteSpace(request.ColonyDescription));
        var number = await GenerateNumberAsync(ct);
        var competency = await _competency.EnsureAllowedAsync(userId, orderId, ct);
        using var audit = AuditReasonScope.Append(db, competency.RecordingAuditReason);
        var order = await db.TestOrders.SingleAsync(o => o.Id == orderId, ct);
        await _sopCapture.CaptureIfNeededAsync(order, ct);
        var isolate = new Isolate
        {
            Number = number,
            TestOrderId = orderId,
            WorkflowStepResultId = stepId,
            SampleLocationId = locationId,
            ParentIsolateId = parentId,
            Medium = request.Medium,
            PlateRef = request.PlateRef,
            ColonyDescription = request.ColonyDescription,
            PickedByUserId = userId,
            PickedAtUtc = clock.UtcNow.UtcDateTime
        };
        db.Set<Isolate>().Add(isolate);
        await db.SaveChangesAsync(ct);
        return IsolateDto.From(isolate);
    }

    private async Task<string> GenerateNumberAsync(CancellationToken ct)
    {
        await RetentionHelpers.AcquireNumberLockAsync(db, AdvisoryLockKeys.Isolate, ct);
        var prefix = string.Create(CultureInfo.InvariantCulture, $"ISO-{clock.LabToday.Year:D4}-");
        var isolates = db.Set<Isolate>();
        var existing = await isolates.AsNoTracking().Where(i => i.Number.StartsWith(prefix))
            .Select(i => i.Number).ToListAsync(ct);
        existing.AddRange(isolates.Local.Where(i => i.Number.StartsWith(prefix, StringComparison.Ordinal)).Select(i => i.Number));
        return RetentionHelpers.NextNumber(prefix, existing, "D5");
    }
}

internal sealed class IsolateConcurrencyException()
    : DbUpdateConcurrencyException("The isolate changed. Reload it before submitting again."), ICodedMessage
{
    public string Code => MessageCodes.IdentificationVersionConflict;
    public IReadOnlyDictionary<string, string>? Parameters => null;
}
