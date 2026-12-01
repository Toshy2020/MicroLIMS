using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Erp;

public sealed class InspectionLotHandler
{
    public const int MaxLotNumberLength = 100;
    public const int MaxOriginLength = 50;
    public const int MaxMaterialNumberLength = 100;
    public const int MaxBatchNumberLength = 100;
    public const int MaxControlNumberLength = 100;
    public const int MaxPlantLength = 50;
    public const int MaxUnitLength = 30;
    public const int MaxSupplierLength = 200;
    public const int MaxSupplierBatchLength = 100;

    private readonly IMicroLimsDbContext _db;
    private readonly ILabClock _clock;
    private readonly IErpInboundRaceHook? _raceHook;

    internal InspectionLotHandler(IMicroLimsDbContext db, ILabClock clock, IErpInboundRaceHook? raceHook = null)
    {
        _db = db;
        _clock = clock;
        _raceHook = raceHook;
    }

    public async Task<ErpInboundOutcome> HandleAsync(JsonElement payloadElement, CancellationToken ct)
    {
        if (!ErpInboundPayloadHelper.TryDeserialize<InspectionLotPayload>(payloadElement, out var payload, out var parseError) || payload is null)
            return ErpInboundPayloadHelper.Refused(parseError!);

        var errors = new List<string>();
        var lotNumber = ErpInboundPayloadHelper.ValidateRequiredText(payload.InspectionLotNumber, MaxLotNumberLength, "InspectionLotNumber", errors);
        var origin = ErpInboundPayloadHelper.ValidateRequiredText(payload.Origin, MaxOriginLength, "Origin", errors);
        var materialNumber = ErpInboundPayloadHelper.ValidateRequiredText(payload.MaterialNumber, MaxMaterialNumberLength, "MaterialNumber", errors);
        var batchNumber = ErpInboundPayloadHelper.ValidateRequiredText(payload.BatchNumber, MaxBatchNumberLength, "BatchNumber", errors);
        var plant = ErpInboundPayloadHelper.ValidateRequiredText(payload.Plant, MaxPlantLength, "Plant", errors);
        var controlNumber = ErpInboundPayloadHelper.ValidateOptionalText(payload.ControlNumber, MaxControlNumberLength, "ControlNumber", errors);
        var unit = ErpInboundPayloadHelper.ValidateOptionalText(payload.Unit, MaxUnitLength, "Unit", errors);
        var supplier = ErpInboundPayloadHelper.ValidateOptionalText(payload.Supplier, MaxSupplierLength, "Supplier", errors);
        var supplierBatch = ErpInboundPayloadHelper.ValidateOptionalText(payload.SupplierBatch, MaxSupplierBatchLength, "SupplierBatch", errors);

        if (errors.Count > 0)
            return ErpInboundPayloadHelper.RefusedList(errors);

        // Idempotent by InspectionLotNumber even if SAP retries with a new ExternalMessageId.
        var existingLot = await _db.ExpectedSamples.AsNoTracking()
            .Where(e => e.InspectionLotNumber == lotNumber)
            .Select(e => new { e.Id })
            .FirstOrDefaultAsync(ct);
        if (existingLot is not null)
        {
            return new ErpInboundOutcome(
                true,
                new[] { $"Inspection lot '{lotNumber}' already exists; kept existing expected sample." },
                nameof(ExpectedSample),
                existingLot.Id,
                Array.Empty<PostCommitErpNotification>());
        }

        var item = await _db.Items.AsNoTracking()
            .Where(i => i.ExternalCode == materialNumber)
            .Select(i => new { i.Id, i.Code, i.Name, i.IsActive })
            .FirstOrDefaultAsync(ct);

        if (item is null)
            errors.Add($"Material '{materialNumber}' is unknown in MicroLIMS.");
        else if (!item.IsActive)
            errors.Add($"Item '{item.Code}' ({item.Name}) is inactive and must be configured and activated before inspection lots are accepted.");

        var sectionIds = await ErpInboundPayloadHelper.ResolveMappedSectionIdsAsync(_db, plant!, ct);
        if (sectionIds.Count == 0)
            errors.Add($"Plant '{plant}' has no active laboratory section mapping.");

        if (errors.Count > 0)
            return ErpInboundPayloadHelper.RefusedList(errors);

        if (_raceHook is not null)
            await _raceHook.AfterExistenceCheckBeforeInsertAsync(ErpInboxService.TypeInspectionLot, lotNumber!, ct);

        var expected = new ExpectedSample
        {
            InspectionLotNumber = lotNumber!,
            Origin = origin!,
            ItemId = item!.Id,
            BatchNumber = batchNumber!,
            ControlNumber = controlNumber,
            Plant = plant!,
            Quantity = payload.Quantity,
            Unit = unit,
            Supplier = supplier,
            SupplierBatch = supplierBatch,
            MfgDate = ErpInboundPayloadHelper.NormalizeOptionalUtc(payload.MfgDate),
            ExpDate = ErpInboundPayloadHelper.NormalizeOptionalUtc(payload.ExpDate),
            SectionIdsJson = JsonSerializer.Serialize(sectionIds),
            Status = ExpectedSampleStatus.Expected,
            CreatedAtUtc = _clock.UtcNow.UtcDateTime
        };

        _db.ExpectedSamples.Add(expected);
        await _db.SaveChangesAsync(ct);

        return new ErpInboundOutcome(
            true,
            Array.Empty<string>(),
            nameof(ExpectedSample),
            expected.Id,
            Array.Empty<PostCommitErpNotification>());
    }
}
