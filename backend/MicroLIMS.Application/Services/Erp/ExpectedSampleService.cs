using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services.Erp;

public sealed record ReceiveFromExpectedRequest(
    string SampleQuantity, string SampledBy, int CauseOfTestingId, IReadOnlyCollection<int>? TargetSectionIds = null,
    string? ProductionStage = null, string? Grade = null, string? ControlNumber = null, int? CustomerId = null,
    // Corrections of the dates SAP sent; a date that differs needs the reason.
    DateTime? MfgDate = null, DateTime? ExpDate = null, string? DateCorrectionReason = null);

public sealed record ExpectedSampleDto(
    int Id, string InspectionLotNumber, int ItemId, string ItemCode, string ItemName, string BatchNumber,
    string? ControlNumber, DateTime? MfgDate, DateTime? ExpDate, decimal? Quantity, string? Unit,
    string? Supplier, string? SupplierBatch, IReadOnlyList<int> SectionIds, int? CustomerId = null);

public sealed class ExpectedSampleService(
    IMicroLimsDbContext db, IReceivingService receiving, IUserSectionScopeService scope, TimeProvider clock,
    IAuditEventService audit)
{
    public const string DatesCorrectedActionCode = "SampleDatesCorrectedAtReceipt";

    public async Task<PagedResult<ExpectedSampleDto>> ListAsync(
        int userId, int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        var sections = await scope.GetReadableSectionIdsAsync(userId, ct);
        (page, pageSize) = Paging.Normalize(page, pageSize, defaultPageSize: 1);
        IQueryable<ExpectedSample> query = db.ExpectedSamples;
        if (sections != null)
        {
            if (sections.Count == 0)
                return new PagedResult<ExpectedSampleDto> { Page = page, PageSize = pageSize };

            // The existing jsonb column contains numeric section IDs. Filter before paging.
            var sectionJson = JsonSerializer.Serialize(sections);
            query = db.ExpectedSamples.FromSqlInterpolated($"""
                SELECT e.* FROM "ExpectedSamples" AS e
                WHERE EXISTS (
                    SELECT 1 FROM jsonb_array_elements(CAST({sectionJson} AS jsonb)) AS section(value)
                    WHERE e."SectionIdsJson" @> jsonb_build_array(section.value)
                )
                """);
        }

        var waiting = query.AsNoTracking().Where(e => e.Status == ExpectedSampleStatus.Expected);
        var total = await waiting.CountAsync(ct);
        var pageOffset = ((long)page - 1) * pageSize;
        var offset = (int)Math.Min(pageOffset, int.MaxValue);
        var rows = await waiting.OrderBy(e => e.Id).Skip(offset).Take(pageSize)
            .Select(e => new
            {
                e.Id, e.InspectionLotNumber, e.ItemId,
                ItemCode = e.Item != null ? e.Item.Code : "",
                ItemName = e.Item != null ? e.Item.Name : "",
                e.BatchNumber, e.ControlNumber, e.MfgDate, e.ExpDate, e.Quantity, e.Unit,
                e.Supplier, e.SupplierBatch, e.SectionIdsJson, e.CustomerId
            }).ToListAsync(ct);
        return new PagedResult<ExpectedSampleDto>
        {
            Page = page, PageSize = pageSize, TotalCount = total,
            Items = rows.Select(e => new ExpectedSampleDto(e.Id, e.InspectionLotNumber, e.ItemId,
                e.ItemCode, e.ItemName, e.BatchNumber, e.ControlNumber, e.MfgDate, e.ExpDate, e.Quantity,
                e.Unit, e.Supplier, e.SupplierBatch, ErpInboundPayloadHelper.ParseSectionIds(e.SectionIdsJson), e.CustomerId)).ToList()
        };
    }

    public Task<SampleDto> ReceiveAsync(
        int expectedSampleId, ReceiveFromExpectedRequest request, int userId, CancellationToken ct = default) =>
        UnitOfWork.RunAsync(db, () => ReceiveCoreAsync(expectedSampleId, request, userId, ct), ct);

    private async Task<SampleDto> ReceiveCoreAsync(
        int expectedSampleId, ReceiveFromExpectedRequest request, int userId, CancellationToken ct)
    {
        var expected = await db.ExpectedSamples.SingleOrDefaultAsync(e => e.Id == expectedSampleId, ct)
            ?? throw new BusinessRuleException(MessageCodes.ErpExpectedSampleNotFound, "The expected sample could not be found.");
        var membership = await scope.GetMemberSectionIdsAsync(userId, ct);
        var permitted = ErpInboundPayloadHelper.ParseSectionIds(expected.SectionIdsJson).Intersect(membership).ToArray();
        var targets = request.TargetSectionIds ?? permitted;
        if (permitted.Length == 0 || targets.Any(id => !permitted.Contains(id)))
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleOutsideScope, "The expected sample or a target laboratory is outside your assigned sections.");

        EnsureExpected(expected.Status);
        if (string.IsNullOrWhiteSpace(request.SampleQuantity))
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleQuantityRequired, "Quantity is required.");
        var controlNumber = ResolveControlNumber(expected.ControlNumber, request.ControlNumber);
        // The expected sample keeps what SAP sent; the sample gets what the receiver states, with the reason.
        var mfgDate = Corrected(expected.MfgDate, request.MfgDate);
        var expDate = Corrected(expected.ExpDate, request.ExpDate);
        var corrections = new List<AuditFieldChange>();
        if (mfgDate.Changed)
            corrections.Add(new AuditFieldChange("Mfg Date", Day(expected.MfgDate), Day(mfgDate.Value)));
        if (expDate.Changed)
            corrections.Add(new AuditFieldChange("Exp Date", Day(expected.ExpDate), Day(expDate.Value)));
        var reason = request.DateCorrectionReason?.Trim();
        if (corrections.Count > 0 && string.IsNullOrEmpty(reason))
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleDateReasonRequired,
                "A reason is required when a date differs from the one SAP sent.");
        var resolvedTargets = await ReceiptLabGuard.ResolveTargetsAsync(db, scope, userId, false, targets, ct);
        var customerId = request.CustomerId ?? expected.CustomerId;
        await CustomerService.EnsureActiveAsync(db, customerId, ct);

        db.CurrentUserId = userId;
        expected.CustomerId = customerId;
        expected.Status = ExpectedSampleStatus.Received;
        expected.ReceivedAtUtc = clock.GetUtcNow().UtcDateTime;
        try
        {
            // Claim the lot using its existing row version before taking any receiving locks.
            // The transaction rolls back this change if receipt or linking fails.
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException ex) when (ex.Entries.Any(e => e.Entity == expected))
        {
            var current = await db.ExpectedSamples.AsNoTracking().Where(e => e.Id == expectedSampleId)
                .Select(e => (ExpectedSampleStatus?)e.Status).SingleOrDefaultAsync(ct);
            EnsureExpected(current);
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleChanged, "The expected sample changed. Refresh and try again.");
        }

        var sampleDto = await receiving.ReceiveSampleAsync(new ItemBasedReceiveRequest(
            expected.ItemId, request.CauseOfTestingId, request.SampleQuantity, request.SampledBy,
            expected.BatchNumber, controlNumber, mfgDate.Value, expDate.Value,
            request.ProductionStage, userId, resolvedTargets, request.Grade, expected.CustomerId), ct);
        var sample = await db.Samples.SingleAsync(s => s.Id == sampleDto.Id, ct);
        sample.ExpectedSampleId = expected.Id;
        sample.InspectionLotNumber = expected.InspectionLotNumber;
        expected.SampleId = sample.Id;
        await db.SaveChangesAsync(ct);
        if (corrections.Count > 0)
            await audit.RecordUserEventAsync(DatesCorrectedActionCode, AuditActionCategory.Other, ReviewEntityTypes.Sample,
                reason: reason, changes: corrections, entityId: sample.Id.ToString(CultureInfo.InvariantCulture),
                cancellationToken: ct, sampleId: sample.Id);
        return sampleDto;
    }

    private static (DateTime? Value, bool Changed) Corrected(DateTime? sent, DateTime? stated) =>
        stated is { } day && day.Date != sent?.Date
            ? (DateTime.SpecifyKind(day.Date, DateTimeKind.Utc), true)
            : (sent, false);

    private static string? Day(DateTime? date) => date?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string ResolveControlNumber(string? expectedControlNumber, string? suppliedControlNumber)
    {
        if (!string.IsNullOrWhiteSpace(expectedControlNumber))
        {
            if (!string.IsNullOrWhiteSpace(suppliedControlNumber)
                && !string.Equals(expectedControlNumber.Trim(), suppliedControlNumber.Trim(), StringComparison.Ordinal))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpExpectedSampleControlNumberConflict,
                    "The supplied control number does not match the expected sample's control number.");
            }

            return expectedControlNumber;
        }

        return suppliedControlNumber?.Trim() ?? string.Empty;
    }

    private static void EnsureExpected(ExpectedSampleStatus? status)
    {
        if (status == ExpectedSampleStatus.Cancelled)
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleCancelled, "The expected sample was cancelled.");
        if (status == ExpectedSampleStatus.Received)
            throw new BusinessRuleException(MessageCodes.ErpExpectedSampleAlreadyReceived, "The expected sample has already been received.");
    }
}
