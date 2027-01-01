using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Responses;

// Response types for items, materials and equipment inventory.

public class ItemResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public string Name { get; init; } = null!;
    public string Code { get; init; } = null!;
    public SampleCategory Category { get; init; }
    public string SopNumber { get; init; } = null!;
    public List<SpecificationResponse> Specifications { get; init; } = new();
    public List<SampleTestResponse> AssignedTests { get; init; } = new();
    public decimal? MinSampleQuantity { get; init; }
    public decimal? MinRetestSampleQuantity { get; init; }
    public string? MinSampleQuantityUnit { get; init; }
    public bool IsActive { get; init; }

    public static ItemResponse From(Item e, IEnumerable<Specification>? specifications = null) => new()
    {
        Id = e.Id,
        Version = e.Version,
        Name = e.Name,
        Code = e.Code,
        Category = e.Category,
        SopNumber = e.SopNumber,
        Specifications = (specifications ?? e.Specifications.AsQueryable().Routine()).Select(SpecificationResponse.From).ToList(),
        AssignedTests = e.AssignedTests.Select(SampleTestResponse.From).ToList(),
        MinSampleQuantity = e.MinSampleQuantity,
        MinRetestSampleQuantity = e.MinRetestSampleQuantity,
        MinSampleQuantityUnit = e.MinSampleQuantityUnit,
        IsActive = e.IsActive,
    };
}

public class SampleTestResponse
{
    public int Id { get; init; }
    public int ItemId { get; init; }
    public string TestCode { get; init; } = null!;
    public string DisplayName { get; init; } = null!;

    public static SampleTestResponse From(SampleTest e) => new()
    {
        Id = e.Id,
        ItemId = e.ItemId,
        TestCode = e.TestCode,
        DisplayName = e.DisplayName,
    };
}

// The facts besides the lot itself that decide whether it may be used.
public sealed record MaterialStockFacts(bool CoaRequired, bool HasCurrentCoa, bool QuantityTracked)
{
    public static MaterialStockFacts For(MaterialType type, MaterialCategory? category, bool hasCurrentCoa) =>
        new(MaterialCategoryRules.IsCoaRequired(type, category), hasCurrentCoa, category?.QuantityTracked ?? true);
}

public class MaterialResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public int SectionId { get; init; }
    public DocumentSectionResponse? Section { get; init; }
    public MaterialType MaterialType { get; init; }
    public string? CustomType { get; init; }
    public string MaterialName { get; init; } = null!;
    public string ManufacturerName { get; init; } = null!;
    public string BatchNumber { get; init; } = null!;
    public DateTime ReceivingDate { get; init; }
    public DateTime? ExpiryDate { get; init; }
    public string? Code { get; init; }
    // Immutable system-generated lot ID (STK-yyyy-nnnnn); null on old expired/depleted lots.
    public string? StockId { get; init; }
    public string Location { get; init; } = null!;
    public int? MediaProductId { get; init; }
    public MediaProductResponse? MediaProduct { get; init; }
    public string? AtccNumber { get; init; }
    public int? OrganismId { get; init; }
    public OrganismResponse? Organism { get; init; }
    // Lyophilized lots: the reference strain (null on older lots).
    public int? ReferenceOrganismId { get; init; }
    public string? ReferenceOrganismCode { get; init; }
    public CultureCollection? CultureCollection { get; init; }
    public string? StrainNumber { get; init; }
    public decimal QuantityReceived { get; init; }
    public decimal QuantityRemaining { get; init; }
    public MaterialUnit Unit { get; init; }
    public decimal? MinimumStockLevel { get; init; }
    public decimal? Purity { get; init; }
    public int? MaterialMasterEntryId { get; init; }
    public string? MaterialMasterEntryCode { get; init; }
    public decimal? MoisturePercent { get; init; }
    public string? StorageCondition { get; init; }
    // Release gate (categories with approval before use): null = no gate.
    public ApprovalGateStatus? ApprovalStatus { get; init; }
    public int? ApprovedByUserId { get; init; }
    public DateTime? ApprovedAt { get; init; }
    // From the lot's master entry category (Other materials); null otherwise.
    public int? MaterialCategoryId { get; init; }
    public string? CategoryName { get; init; }
    public bool LabelRequired { get; init; }
    public int CreatedByUserId { get; init; }
    public DateTime CreatedAt { get; init; }
    public int LastModifiedByUserId { get; init; }
    public DateTime LastModifiedAt { get; init; }
    public StockStatus Status { get; init; }
    public bool IsUsable { get; init; }
    // Null where the lot is only nested in another record (media lot, cryovial batch):
    // its category and certificate are not loaded there, so nothing is claimed.
    public MaterialUseStatus? UseStatus { get; init; }
    public bool ExpiresSoon { get; init; }
    public int? DaysToExpiry { get; init; }
    public bool? IsLowStock { get; init; }
    public bool? CoaRequired { get; init; }
    public bool? HasCurrentCoa { get; init; }
    public string? ApprovedByName { get; init; }
    public string? CreatedByName { get; init; }
    // The comment signed with the release or rejection; null while undecided or where not loaded.
    public string? DecisionComment { get; init; }
    // The current Certificate of Analysis on the lot, for a direct link to it.
    public int? CurrentCoaDocumentId { get; init; }

    // nowUtc: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static MaterialResponse From(
        Material e,
        DateTime nowUtc,
        MaterialStockFacts? facts = null,
        string? approvedByName = null,
        string? createdByName = null,
        string? decisionComment = null,
        int? currentCoaDocumentId = null)
    {
        MaterialUseStatus? useStatus = facts is null
            ? null
            : e.UseStatusAt(nowUtc, facts.CoaRequired, facts.HasCurrentCoa, facts.QuantityTracked);

        return new()
        {
            Id = e.Id,
            Version = e.Version,
            SectionId = e.SectionId,
            Section = e.Section is null ? null : DocumentSectionResponse.From(e.Section),
            MaterialType = e.MaterialType,
            CustomType = e.CustomType,
            MaterialName = e.MaterialName,
            ManufacturerName = e.ManufacturerName,
            BatchNumber = e.BatchNumber,
            ReceivingDate = e.ReceivingDate,
            ExpiryDate = e.ExpiryDate,
            Code = e.Code,
            StockId = e.StockId,
            Location = e.Location,
            MediaProductId = e.MediaProductId,
            MediaProduct = e.MediaProduct is null ? null : MediaProductResponse.From(e.MediaProduct),
            AtccNumber = e.AtccNumber,
            OrganismId = e.OrganismId,
            Organism = e.Organism is null ? null : OrganismResponse.From(e.Organism),
            ReferenceOrganismId = e.ReferenceOrganismId,
            ReferenceOrganismCode = e.ReferenceOrganism?.Code,
            CultureCollection = e.ReferenceOrganism?.CultureCollection,
            StrainNumber = e.ReferenceOrganism?.StrainNumber,
            QuantityReceived = e.QuantityReceived,
            QuantityRemaining = e.QuantityRemaining,
            Unit = e.Unit,
            MinimumStockLevel = e.MinimumStockLevel,
            Purity = e.Purity,
            MaterialMasterEntryId = e.MaterialMasterEntryId,
            MaterialMasterEntryCode = e.MaterialMasterEntry?.Code,
            MoisturePercent = e.MoisturePercent,
            StorageCondition = e.StorageCondition,
            ApprovalStatus = e.ApprovalStatus,
            ApprovedByUserId = e.ApprovedByUserId,
            ApprovedAt = e.ApprovedAt,
            MaterialCategoryId = e.MaterialMasterEntry?.MaterialCategoryId,
            CategoryName = e.MaterialMasterEntry?.MaterialCategory?.Name,
            LabelRequired = e.MaterialMasterEntry?.MaterialCategory?.LabelRequired ?? false,
            CreatedByUserId = e.CreatedByUserId,
            CreatedAt = e.CreatedAt,
            LastModifiedByUserId = e.LastModifiedByUserId,
            LastModifiedAt = e.LastModifiedAt,
            Status = e.StatusAt(nowUtc),
            IsUsable = e.IsUsableAt(nowUtc),
            UseStatus = useStatus,
            ExpiresSoon = e.IsExpiresSoonAt(nowUtc),
            DaysToExpiry = e.DaysToExpiryAt(nowUtc),
            IsLowStock = useStatus is null ? null : useStatus == MaterialUseStatus.Low,
            CoaRequired = facts?.CoaRequired,
            HasCurrentCoa = facts?.HasCurrentCoa,
            ApprovedByName = approvedByName,
            CreatedByName = createdByName,
            DecisionComment = decisionComment,
            CurrentCoaDocumentId = currentCoaDocumentId,
        };
    }
}

public class EquipmentInventoryResponse
{
    public int Id { get; init; }
    public uint Version { get; init; }
    public string InstrumentType { get; init; } = null!;
    public string ManufacturerName { get; init; } = null!;
    public string? SerialNumber { get; init; }
    public string? FirmwareVersion { get; init; }
    public string Code { get; init; } = null!;
    public string Location { get; init; } = null!;
    public DateTime? CalibrationDueDate { get; init; }
    public EquipmentOperationalStatus Status { get; init; }
    public int? SectionId { get; init; }
    public DocumentSectionResponse? Section { get; init; }
    public int CreatedByUserId { get; init; }
    public DateTime CreatedAt { get; init; }
    // Null = last changed automatically by the system.
    public int? LastModifiedByUserId { get; init; }
    public DateTime LastModifiedAt { get; init; }
    public bool IsCalibrationOverdue { get; init; }
    public int? CalibrationIntervalValue { get; init; }
    public IntervalUnit? CalibrationIntervalUnit { get; init; }
    public DateOnly? LastCalibratedOn { get; init; }
    public int? PmIntervalValue { get; init; }
    public IntervalUnit? PmIntervalUnit { get; init; }
    public DateOnly? LastPmOn { get; init; }
    // The two dates above are what the plan starts from. These are the real last ones: the later of the plan's date
    // and the last one recorded.
    public DateOnly? LastCalibrationDate { get; init; }
    public DateOnly? LastMaintenanceDate { get; init; }
    public bool CodeLocked { get; init; }
    public EquipmentUseStatus UseStatus { get; init; }
    // Negative = overdue. Counted by the laboratory's date.
    public int? DaysToCalibrationDue { get; init; }
    public bool CalibrationDueSoon { get; init; }
    public decimal? SetPointTemperature { get; init; }

    private const int DueSoonDays = 30;

    // labToday: from the caller's injected clock, for the time-dependent fields (CLAUDE.md Rule 5.6).
    public static EquipmentInventoryResponse From(EquipmentInventory e, DateOnly labToday, bool codeLocked = false, decimal? setPointTemperature = null,
        DateOnly? lastRecordedCalibration = null, DateOnly? lastRecordedMaintenance = null)
    {
        int? days = e.CalibrationDueDate is { } due ? DateOnly.FromDateTime(due).DayNumber - labToday.DayNumber : null;
        return new()
    {
        Id = e.Id,
        Version = e.Version,
        InstrumentType = e.InstrumentType,
        ManufacturerName = e.ManufacturerName,
        SerialNumber = e.SerialNumber,
        FirmwareVersion = e.FirmwareVersion,
        Code = e.Code,
        Location = e.Location,
        CalibrationDueDate = e.CalibrationDueDate,
        Status = e.Status,
        SectionId = e.SectionId,
        Section = e.Section is null ? null : DocumentSectionResponse.From(e.Section),
        CreatedByUserId = e.CreatedByUserId,
        CreatedAt = e.CreatedAt,
        LastModifiedByUserId = e.LastModifiedByUserId,
        LastModifiedAt = e.LastModifiedAt,
        IsCalibrationOverdue = e.IsCalibrationOverdueOn(labToday),
        CalibrationIntervalValue = e.CalibrationIntervalValue,
        CalibrationIntervalUnit = e.CalibrationIntervalUnit,
        LastCalibratedOn = e.LastCalibratedOn,
        PmIntervalValue = e.PmIntervalValue,
        PmIntervalUnit = e.PmIntervalUnit,
        LastPmOn = e.LastPmOn,
        LastCalibrationDate = Later(e.LastCalibratedOn, lastRecordedCalibration),
        LastMaintenanceDate = Later(e.LastPmOn, lastRecordedMaintenance),
        CodeLocked = codeLocked,
        UseStatus = e.UseStatusOn(labToday),
        DaysToCalibrationDue = days,
        CalibrationDueSoon = e.Status != EquipmentOperationalStatus.Retired && days is >= 0 and <= DueSoonDays,
        SetPointTemperature = setPointTemperature,
        };
    }

    private static DateOnly? Later(DateOnly? a, DateOnly? b) => a is null || b > a ? b : a;
}
