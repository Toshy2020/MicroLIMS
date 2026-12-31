using MicroLIMS.Shared.Constants;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Validators;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.Application.Services;

/// <summary>
/// Receives a batch of 1–100 samples of a single category all-or-nothing,
/// validating all rows up front and reusing the existing single-row services
/// inside one outer transaction.
/// </summary>
public class SampleBatchReceiveService
{
    public const int MaxBatchRows = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly IReceivingService _receivingService;
    private readonly ReceiveSampleValidator _itemValidator;
    private readonly ReceiptLabService _receiptLabs;
    private readonly WaterService _waterService;
    private readonly EMService _emService;
    private readonly AfterCleaningService _afterCleaningService;
    private readonly IUserSectionScopeService _scope;

    public SampleBatchReceiveService(
        IMicroLimsDbContext db,
        IReceivingService receivingService,
        ReceiveSampleValidator itemValidator,
        ReceiptLabService receiptLabs,
        WaterService waterService,
        EMService emService,
        AfterCleaningService afterCleaningService,
        IUserSectionScopeService scope)
    {
        _db = db;
        _receivingService = receivingService;
        _itemValidator = itemValidator;
        _receiptLabs = receiptLabs;
        _waterService = waterService;
        _emService = emService;
        _afterCleaningService = afterCleaningService;
        _scope = scope;
    }

    public Task<BatchReceiveResult> ReceiveAsync(BatchReceiveRequest request, int userId, CancellationToken ct = default) =>
        ReceiveAsync(request, userId, canReceiveForAnyLab: false, ct);

    public async Task<BatchReceiveResult> ReceiveAsync(
        BatchReceiveRequest request,
        int userId,
        bool canReceiveForAnyLab,
        CancellationToken ct = default)
    {
        var (category, rowCount, listField) = ValidateRequestShape(request);
        var errors = new List<FieldError>();
        // The coded form of the refusals in errors, so the interface can show them in the user's language.
        var coded = new List<ApiError>();
        IReadOnlyCollection<int>?[]? resolvedItemTargets = null;

        switch (category)
        {
            case "Product":
            {
                var rows = request.Items!;
                resolvedItemTargets = new IReadOnlyCollection<int>?[rows.Count];
                for (var i = 0; i < rows.Count; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    var row = rows[i];
                    var rowErrors = _itemValidator.ValidateFields(ToItemBasedRequest(row, userId, null), i);
                    errors.AddRange(rowErrors);
                    if (rowErrors.Any(e => e.Message == ReceiveSampleValidator.ExpiryNotAfterManufacturing.Message))
                        coded.Add(ReceiveSampleValidator.ExpiryNotAfterManufacturing);
                    // A missing cause is already reported by the field rules above.
                    if (row.CauseOfTestingId > 0
                        && await MonitoringReceiptRules.CheckCauseAsync(_db, row.CauseOfTestingId, ct) is { } cause)
                    {
                        errors.Add(new FieldError(cause.Field, cause.Error.Message, i));
                        coded.Add(cause.Error);
                    }
                    resolvedItemTargets[i] = await TryResolveItemTargetsAsync(userId, canReceiveForAnyLab, row.TargetSectionIds, i, errors, coded, ct);
                }
                AddDuplicateBatchAndControlErrors(rows, errors);
                break;
            }
            case "Water":
            {
                var rows = request.Water!;
                for (var i = 0; i < rows.Count; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    var row = rows[i];
                    errors.AddRange(_waterService.Validate(ToWaterRequest(row, userId), i));
                    await AddMonitoringErrorsAsync(row.CauseOfTestingId, row.SampledBy, i, errors, coded, ct);
                    var (inScope, labId) = await TryValidateSectionScopeAsync(userId, row.LabSectionId, i, errors, coded, ct);
                    if (inScope && row.Preparation is { } preparation && row.WaterDepartmentId > 0)
                    {
                        var draft = new Sample { Category = SampleCategory.Water, WaterDepartmentId = row.WaterDepartmentId, LabSectionId = labId };
                        await CheckPreparationAsync(() => _waterService.CheckPreparationAsync(draft, preparation, userId, ct), i, errors, coded);
                    }
                }
                AddOccurrencesTickedTwice(rows.Select(r => r.Preparation?.MonitoringOccurrenceIds).ToList(), errors, coded);
                break;
            }
            case "EM":
            {
                var rows = request.Em!;
                var microId = await _db.DocumentSections
                    .Where(s => s.Code == LaboratoryCodes.Microbiology)
                    .Select(s => s.Id)
                    .FirstOrDefaultAsync(ct);
                for (var i = 0; i < rows.Count; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    errors.AddRange(_emService.Validate(ToEMRequest(rows[i], userId), i));
                    await AddMonitoringErrorsAsync(rows[i].CauseOfTestingId, rows[i].SampledBy, i, errors, coded, ct);
                    var (inScope, _) = await TryValidateSectionScopeAsync(userId, microId, i, errors, coded, ct);
                    if (inScope && rows[i].Preparation is { } preparation && rows[i].DepartmentId > 0)
                    {
                        var draft = new Sample { Category = SampleCategory.EnvironmentalMonitoring, DepartmentId = rows[i].DepartmentId, LabSectionId = microId };
                        await CheckPreparationAsync(() => _emService.CheckPreparationAsync(draft, preparation, userId, ct), i, errors, coded);
                    }
                }
                AddOccurrencesTickedTwice(rows.Select(r => r.Preparation?.MonitoringOccurrenceIds).ToList(), errors, coded);
                break;
            }
            case "AfterCleaning":
            {
                var rows = request.AfterCleaning!;
                for (var i = 0; i < rows.Count; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    var row = rows[i];
                    errors.AddRange(_afterCleaningService.Validate(ToAfterCleaningRequest(row, userId), i));
                    await AddMonitoringErrorsAsync(row.CauseOfTestingId, row.SampledBy, i, errors, coded, ct);
                    var (inScope, labId) = await TryValidateSectionScopeAsync(userId, row.LabSectionId, i, errors, coded, ct);
                    if (inScope && row.Preparation is { } preparation && row.MachineId > 0)
                        await CheckPreparationAsync(async () =>
                        {
                            var draft = new Sample
                            {
                                Category = SampleCategory.AfterCleaning,
                                MachineId = row.MachineId,
                                LabSectionId = labId,
                                PreviousProductItemId = row.PreviousProductItemId,
                                CleaningTechniques = row.Techniques is { Count: > 0 } ? CleaningTechniques.Normalize(row.Techniques) : null
                            };
                            await _afterCleaningService.CheckPreparationAsync(draft, preparation, userId, ct);
                        }, i, errors, coded);
                }
                AddOccurrencesTickedTwice(rows.Select(r => r.Preparation?.MonitoringOccurrenceIds).ToList(), errors, coded);
                break;
            }
        }

        if (errors.Count > 0)
            throw new FieldValidationException("Some rows need correction.", errors)
            {
                ErrorDetails = coded.Count > 0 ? coded.DistinctBy(d => d.Message).ToList() : null
            };

        // Nothing is pending: the checks above only read. They are forgotten so the transaction reads each point,
        // room and part again and refuses one switched off in between.
        _db.ChangeTracker.Clear();

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            var samples = new List<BatchReceivedSample>(rowCount);
            for (var i = 0; i < rowCount; i++)
            {
                ct.ThrowIfCancellationRequested();
                var preparing = false;
                try
                {
                    var dto = category switch
                    {
                        "Product" => await _receivingService.ReceiveSampleAsync(
                            ToItemBasedRequest(request.Items![i], userId, resolvedItemTargets![i]), ct),
                        "Water" => await _waterService.ReceiveAsync(ToWaterRequest(request.Water![i], userId)),
                        "EM" => await _emService.ReceiveAsync(ToEMRequest(request.Em![i], userId)),
                        "AfterCleaning" => await _afterCleaningService.ReceiveAsync(
                            ToAfterCleaningRequest(request.AfterCleaning![i], userId)),
                        _ => throw new BusinessRuleException(
                            MessageCodes.ReceivingUnsupportedCategory,
                            $"Unsupported category '{category}'.",
                            new Dictionary<string, string> { ["category"] = category })
                    };
                    preparing = true;
                    var prepared = await PrepareRowAsync(request, category, i, dto.Id, userId, ct);
                    samples.Add(new BatchReceivedSample(i, dto.Id, dto.ReferenceNumber, dto.Warnings,
                        prepared?.PreparationStatus.ToString() ?? dto.PreparationStatus));
                }
                catch (FieldValidationException ex)
                {
                    // Keep the field the single-sample path named and add the row it came from.
                    throw new FieldValidationException(
                        ex.Message,
                        ex.FieldErrors.Select(e => e with { Row = i }).ToList())
                    { ErrorDetails = CodedDetailsOf(ex) };
                }
                catch (BusinessRuleException ex)
                {
                    throw new FieldValidationException(ex.Message, new[] { new FieldError(preparing ? PreparationFieldOf(ex.Code) : string.Empty, ex.Message, i) })
                    { ErrorDetails = CodedDetailsOf(ex) };
                }
            }

            return new BatchReceiveResult(samples);
        }, ct);
    }

    // The row's chosen locations, if any, prepared inside the batch's transaction.
    private async Task<Sample?> PrepareRowAsync(BatchReceiveRequest request, string category, int row, int sampleId, int userId, CancellationToken ct) =>
        category switch
        {
            "Water" when request.Water![row].Preparation is { } water =>
                await _waterService.PrepareAtReceiptAsync(sampleId, water, userId, ct),
            "EM" when request.Em![row].Preparation is { } em =>
                await _emService.PrepareAtReceiptAsync(sampleId, em, userId, ct),
            "AfterCleaning" when request.AfterCleaning![row].Preparation is { } cleaning =>
                await _afterCleaningService.PrepareAtReceiptAsync(sampleId, cleaning, userId, ct),
            _ => null
        };

    // Runs the preparation check of one row and reports its refusal against that row.
    private static async Task CheckPreparationAsync(Func<Task> check, int row, List<FieldError> errors, List<ApiError> coded)
    {
        try
        {
            await check();
        }
        catch (BusinessRuleException ex)
        {
            errors.Add(new FieldError(PreparationFieldOf(ex.Code), ex.Message, row));
            coded.AddRange(CodedDetailsOf(ex) ?? new List<ApiError>());
        }
        catch (NotFoundException ex)
        {
            errors.Add(new FieldError("monitoringOccurrenceIds", ex.Message, row));
            if (ex.Code is not null) coded.Add(new ApiError(ex.Code, ex.Parameters, ex.Message));
        }
        catch (UnauthorizedAccessException ex)
        {
            errors.Add(new FieldError("preparation", ex.Message, row));
        }
    }

    // Which part of the row a refusal of its preparation is about.
    private static string PreparationFieldOf(string? code) => code switch
    {
        MessageCodes.MonitoringWaterStorageConditionRequired => "storageCondition",
        MessageCodes.SampleStorageTimeRequired or MessageCodes.SampleStorageTimeNegative => "storageTimeHours",
        MessageCodes.MonitoringOccurrenceWrongDepartment or MessageCodes.MonitoringOccurrenceWrongWaterDepartment
            or MessageCodes.MonitoringOccurrenceWrongMachine or MessageCodes.MonitoringOccurrenceSkippedCannotFulfil
            or MessageCodes.MonitoringOccurrenceRetiredCannotFulfil or MessageCodes.MonitoringOccurrenceInDraftRevision
            or MessageCodes.MonitoringOccurrenceTestAlreadyFulfilled or MessageCodes.MonitoringNoLocationsFulfilOccurrence
            or MessageCodes.MonitoringPlanLinkingNotAvailable => "monitoringOccurrenceIds",
        _ => "preparation"
    };

    // One plan occurrence is ticked for one sample of a batch only.
    private static void AddOccurrencesTickedTwice(
        IReadOnlyList<List<int>?> ticks, List<FieldError> errors, List<ApiError> coded)
    {
        var first = new Dictionary<int, int>();
        for (var row = 0; row < ticks.Count; row++)
        {
            foreach (var id in (ticks[row] ?? []).Distinct())
            {
                if (first.TryAdd(id, row)) continue;
                var number = (first[id] + 1).ToString(CultureInfo.InvariantCulture);
                var message = $"A monitoring plan entry is already ticked for sample {number}.";
                errors.Add(new FieldError("monitoringOccurrenceIds", message, row));
                coded.Add(new ApiError(MessageCodes.MonitoringOccurrenceTickedTwiceInBatch,
                    new Dictionary<string, string> { ["row"] = number }, message));
                break;
            }
        }
    }

    // The message codes of a refusal, kept when it is re-reported against its row.
    private static List<ApiError>? CodedDetailsOf(BusinessRuleException ex) =>
        ex.ErrorDetails
        ?? ex.Details?.ToList()
        ?? (ex.Code is null ? null : new List<ApiError> { new(ex.Code, ex.Parameters, ex.Message) });

    private static (string Category, int RowCount, string ListField) ValidateRequestShape(BatchReceiveRequest request)
    {
        if (request is null)
            throw new FieldValidationException("Request is required.", new[] { new FieldError("category", "Request is required.") });

        var provided = new List<(string Category, string Field, int Count)>(4);
        if (request.Items is not null) provided.Add(("Product", "items", request.Items.Count));
        if (request.Water is not null) provided.Add(("Water", "water", request.Water.Count));
        if (request.Em is not null) provided.Add(("EM", "em", request.Em.Count));
        if (request.AfterCleaning is not null) provided.Add(("AfterCleaning", "afterCleaning", request.AfterCleaning.Count));

        if (provided.Count != 1)
            throw new FieldValidationException(
                "Exactly one sample list must be provided.",
                new[] { new FieldError("category", "Exactly one sample list must be provided.") });

        var (expectedCategory, listField, count) = provided[0];
        if (!string.Equals(request.Category, expectedCategory, StringComparison.Ordinal))
            throw new FieldValidationException(
                "Category does not match the provided sample list.",
                new[] { new FieldError("category", "Category does not match the provided sample list.") });

        if (count == 0)
            throw new FieldValidationException(
                "At least one sample row is required.",
                new[] { new FieldError(listField, "At least one sample row is required.") });

        if (count > MaxBatchRows)
            throw new FieldValidationException(
                $"A batch may contain at most {MaxBatchRows} rows.",
                new[] { new FieldError(listField, $"A batch may contain at most {MaxBatchRows} rows.") });

        return (expectedCategory, count, listField);
    }

    private async Task AddMonitoringErrorsAsync(
        int causeOfTestingId,
        string? sampledBy,
        int row,
        List<FieldError> errors,
        List<ApiError> coded,
        CancellationToken ct)
    {
        foreach (var refusal in await MonitoringReceiptRules.CheckAsync(_db, causeOfTestingId, sampledBy, ct))
        {
            errors.Add(new FieldError(refusal.Field, refusal.Error.Message, row));
            coded.Add(refusal.Error);
        }
    }

    private async Task<IReadOnlyCollection<int>?> TryResolveItemTargetsAsync(
        int userId,
        bool canReceiveForAnyLab,
        IReadOnlyCollection<int>? requested,
        int row,
        List<FieldError> errors,
        List<ApiError> coded,
        CancellationToken ct)
    {
        try
        {
            return await _receiptLabs.ResolveTargetsAsync(userId, canReceiveForAnyLab, requested, ct);
        }
        catch (BusinessRuleException ex)
        {
            errors.Add(new FieldError("targetSectionIds", ex.Message, row));
            coded.AddRange(CodedDetailsOf(ex) ?? new List<ApiError>());
            return null;
        }
        catch (UnauthorizedAccessException ex)
        {
            errors.Add(new FieldError("targetSectionIds", ex.Message, row));
            coded.Add(new ApiError(MessageCodes.ReceivingOwnLabOnly, null, ex.Message));
            return null;
        }
    }

    private async Task<(bool InScope, int? LabId)> TryValidateSectionScopeAsync(
        int userId,
        int? labSectionId,
        int row,
        List<FieldError> errors,
        List<ApiError> coded,
        CancellationToken ct)
    {
        // The service's own ReceiveAsync checks scope again inside the transaction; this reports it per row up front.
        try
        {
            return (true, await _scope.ResolveSectionForCreateAsync(userId, labSectionId, ct));
        }
        catch (BusinessRuleException ex)
        {
            errors.Add(new FieldError("labSectionId", ex.Message, row));
            coded.AddRange(CodedDetailsOf(ex) ?? new List<ApiError>());
            return (false, null);
        }
    }

    private static ItemBasedReceiveRequest ToItemBasedRequest(
        ReceiveItemBasedSampleRequest r, int userId, IReadOnlyCollection<int>? targets) =>
        new(r.ItemId, r.CauseOfTestingId, r.SampleQuantity, r.SampledBy,
            r.BatchNumber, r.ControlNumber, r.MfgDate, r.ExpDate,
            r.ProductionStage, userId, targets, r.Grade, r.CustomerId,
            r.RetentionQuantity, r.RetentionQuantityUnit, r.RetentionSectionId);

    private static WaterReceiveRequest ToWaterRequest(ReceiveWaterRequest r, int userId) =>
        new(r.WaterDepartmentId, r.CauseOfTestingId, r.SampleQuantity, r.SampledBy,
            r.ControlNumber, userId, r.SampledAt, r.LabSectionId);

    private static EMReceiveRequest ToEMRequest(ReceiveEMRequest r, int userId) =>
        new(r.DepartmentId, r.CauseOfTestingId, r.SampledBy, r.ControlNumber, userId, r.SampledAt);

    private static AfterCleaningReceiveRequest ToAfterCleaningRequest(ReceiveAfterCleaningRequest r, int userId) =>
        new(r.MachineId, r.CauseOfTestingId, r.SampledBy, r.ControlNumber,
            userId, r.PreviousProductName, r.PreviousProductBatchNumber,
            r.SampledAt, r.LabSectionId, r.PreviousProductItemId, r.Techniques);

    // User decision (2026-11-14, batch receive only): refuse Product rows in the same batch
    // that share both BatchNumber and ControlNumber (trimmed, case-insensitive).
    // Rows that duplicate an already registered sample are refused by the single receive path
    // (decided 2026-11-16), which the batch calls per row.
    private static void AddDuplicateBatchAndControlErrors(
        IReadOnlyList<ReceiveItemBasedSampleRequest> rows,
        List<FieldError> errors)
    {
        var groups = new Dictionary<(string Batch, string Control), List<int>>(
            TupleOrdinalIgnoreCaseComparer.Instance);

        for (var i = 0; i < rows.Count; i++)
        {
            var batch = rows[i].BatchNumber;
            var control = rows[i].ControlNumber;
            if (string.IsNullOrWhiteSpace(batch) || string.IsNullOrWhiteSpace(control))
                continue;

            var key = (batch.Trim(), control.Trim());
            if (!groups.TryGetValue(key, out var indices))
            {
                indices = new List<int>();
                groups[key] = indices;
            }
            indices.Add(i);
        }

        foreach (var indices in groups.Values)
        {
            if (indices.Count < 2)
                continue;

            foreach (var rowIndex in indices)
            {
                var firstOther = indices[0] == rowIndex ? indices[1] : indices[0];
                errors.Add(new FieldError(
                    "controlNumber",
                    $"Same batch and control number as row {firstOther + 1}.",
                    rowIndex));
            }
        }
    }

    private sealed class TupleOrdinalIgnoreCaseComparer : IEqualityComparer<(string Batch, string Control)>
    {
        public static readonly TupleOrdinalIgnoreCaseComparer Instance = new();

        public bool Equals((string Batch, string Control) x, (string Batch, string Control) y) =>
            StringComparer.OrdinalIgnoreCase.Equals(x.Batch, y.Batch) &&
            StringComparer.OrdinalIgnoreCase.Equals(x.Control, y.Control);

        public int GetHashCode((string Batch, string Control) obj) =>
            HashCode.Combine(
                StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Batch),
                StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Control));
    }
}
