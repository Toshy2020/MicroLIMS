using System.Text.Json;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Erp;

public record ErpInboundEnvelope(
    string ExternalMessageId,
    string Type,
    JsonElement Payload,
    DateTime? TimestampUtc = null,
    string? Version = null);

public record ErpReceipt(
    bool Accepted,
    IntegrationInboxStatus Status,
    IReadOnlyList<string> Reasons,
    long InboxMessageId,
    string? ResultEntity,
    int? ResultId);

public record MaterialMasterPayload(
    string MaterialNumber,
    string Name,
    string? SapCategory = null,
    string? Plant = null);

public record InspectionLotPayload(
    string InspectionLotNumber,
    string Origin,
    string MaterialNumber,
    string BatchNumber,
    string? ControlNumber,
    string Plant,
    decimal? Quantity = null,
    string? Unit = null,
    string? Supplier = null,
    string? SupplierBatch = null,
    DateTime? MfgDate = null,
    DateTime? ExpDate = null);

public record InspectionLotCancelledPayload(
    string InspectionLotNumber,
    string? Reason = null);
