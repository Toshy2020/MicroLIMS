using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// Materials Stock register under Inventory - one row per received batch/lot
// of a lab material (dehydrated media, lyophilized microorganisms, discs,
// kits, reagents, chemicals, indicators, reference buffers, disposable
// tools). Mirrors the existing paper/Excel "List of materials in
// Microbiology Lab".
//
// QuantityReceived is set once at receiving and never changes -
// QuantityRemaining is the live, decrementable balance. Consumption
// happens through MaterialService.ConsumeAsync (called from
// MediaPreparationService.PrepareAsync for DehydratedMedia and
// CryovialService.PrepareCryovialsAsync for LyophilizedMicroorganism),
// never by editing QuantityRemaining directly from the list screen.
//
// Every insert/update is captured automatically by
// MicroLimsDbContext.SaveChanges into AuditLog (Frozen Principle #5).
public class Material : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    public MaterialType MaterialType { get; set; }

    // Lab-defined type name, only with MaterialType.Other - lets a lab
    // stock things the built-in list doesn't cover (see MaterialTypeRules).
    public string? CustomType { get; set; }
    public string MaterialName { get; set; } = string.Empty;
    public string ManufacturerName { get; set; } = string.Empty;

    // Named BatchNumber (not BatchLotNumber) on purpose: MicroLimsDbContext's
    // audit capture reads this exact property name into AuditLog.BatchNumber,
    // so every material's batch/lot becomes searchable from Audit Search
    // for free (Frozen Principle #5).
    public string BatchNumber { get; set; } = string.Empty;

    public DateTime ReceivingDate { get; set; }
    public DateTime? ExpiryDate { get; set; } // nullable - a few rows in the source list have no expiry (e.g. NaCl)
    public string? Code { get; set; }
    // System-generated lot ID the label carries, STK-{lab-local year of receipt}-{running number, one
    // sequence for the whole app} (StockIdGenerator). Set once at receipt and never edited. Null only on
    // lots received before stock IDs existed that were expired or depleted when they were introduced.
    public string? StockId { get; set; }
    public string Location { get; set; } = string.Empty;

    // Only for MaterialType.DehydratedMedia; MaterialName and Code are
    // snapshots copied from the product when the batch is received.
    public int? MediaProductId { get; set; }
    public MediaProduct? MediaProduct { get; set; }

    // Only meaningful for LyophilizedMicroorganism rows. AtccNumber is
    // kept as a transitional snapshot (pre-Organism-master data) - the
    // canonical source going forward is OrganismId; CryovialService
    // requires OrganismId to be set before it will prepare cryovials from
    // a material.
    public string? AtccNumber { get; set; }
    public int? OrganismId { get; set; }
    public Organism? Organism { get; set; }
    // The reference strain a new lyophilized lot is received against; OrganismId
    // and AtccNumber (ATCC strains) are derived from it at receipt. Null on lots
    // received before strains existed and on lots the backfill could not link.
    public int? ReferenceOrganismId { get; set; }
    public ReferenceOrganism? ReferenceOrganism { get; set; }

    public decimal QuantityReceived { get; set; }
    public decimal QuantityRemaining { get; set; }
    public MaterialUnit Unit { get; set; }
    public decimal? MinimumStockLevel { get; set; } // optional low-stock threshold, not a hard gate

    // Finished Product / HPLC: Purity percentage (0 < p <= 100) with precision 6,3.
    // Required when MaterialType = ReferenceStandard, must be null otherwise (REQ-FP-012).
    public decimal? Purity { get; set; }

    // Chemical, Indicator and ReferenceStandard lots reference their master entry (HPLC chain S1).
    public int? MaterialMasterEntryId { get; set; }
    public MaterialMasterEntry? MaterialMasterEntry { get; set; }
    // Reference standards only: moisture content % (0 <= x < 100), used with Purity in assay calculations.
    public decimal? MoisturePercent { get; set; }

    // Where the lot is kept (e.g. "2-8 C"); defaulted from the category at receipt.
    public string? StorageCondition { get; set; }

    // Release gate, set at receipt only when the lot's category requires approval
    // before use; null = no gate. PendingReview and Rejected lots are unusable.
    public ApprovalGateStatus? ApprovalStatus { get; set; }
    public int? ApprovedByUserId { get; set; }
    public DateTime? ApprovedAt { get; set; }

    public int CreatedByUserId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public int LastModifiedByUserId { get; set; }
    public DateTime LastModifiedAt { get; set; } = DateTime.UtcNow;

    public const int ExpiringSoonDays = 30;

    // Not mapped - computed from live data so it can never drift from
    // the truth. The print view (MaterialService.GetForPrintAsync)
    // excludes Expired and Depleted.
    // Takes the current time from the caller's injected clock (CLAUDE.md Rule 5.6).
    public StockStatus StatusAt(DateTime nowUtc) =>
        ExpiryDate.HasValue && ExpiryDate.Value.Date < nowUtc.Date ? StockStatus.Expired :
        QuantityRemaining <= 0 ? StockStatus.Depleted :
        StockStatus.InStock;

    public bool IsExpiredAt(DateTime nowUtc) =>
        ExpiryDate.HasValue && ExpiryDate.Value.Date < nowUtc.Date;

    // Whole calendar days to expiry on the same date basis as StatusAt: 0 on the expiry date,
    // negative once expired, null when the lot has no expiry date.
    public int? DaysToExpiryAt(DateTime nowUtc) =>
        ExpiryDate.HasValue ? (ExpiryDate.Value.Date - nowUtc.Date).Days : null;

    // Same calendar-date basis as StatusAt; expired lots are never "soon".
    public bool IsExpiresSoonAt(DateTime nowUtc, int days = ExpiringSoonDays) =>
        ExpiryDate.HasValue
        && !IsExpiredAt(nowUtc)
        && ExpiryDate.Value.Date <= nowUtc.Date.AddDays(days);

    // One status rule, first match wins:
    // Rejected > Expired > UsedUp (only when quantityTracked) > WaitingForRelease >
    // CertificateMissing > Low (only when quantityTracked and minimum > 0) > ReadyToUse.
    public MaterialUseStatus UseStatusAt(
        DateTime nowUtc,
        bool coaRequired,
        bool hasCurrentCoa,
        bool quantityTracked = true)
    {
        if (IsRejected) return MaterialUseStatus.Rejected;
        if (IsExpiredAt(nowUtc)) return MaterialUseStatus.Expired;
        if (quantityTracked && QuantityRemaining <= 0) return MaterialUseStatus.UsedUp;
        if (IsAwaitingRelease) return MaterialUseStatus.WaitingForRelease;
        if (coaRequired && !hasCurrentCoa) return MaterialUseStatus.CertificateMissing;
        if (quantityTracked && MinimumStockLevel is > 0 && QuantityRemaining <= MinimumStockLevel.Value)
            return MaterialUseStatus.Low;
        return MaterialUseStatus.ReadyToUse;
    }

    // Used by MediaPreparationService's consumption guard before any
    // mutation - same shape as EquipmentGuard-style checks elsewhere.
    public bool IsUsableAt(DateTime nowUtc) => StatusAt(nowUtc) == StockStatus.InStock && !IsAwaitingRelease && !IsRejected;

    public bool IsAwaitingRelease => ApprovalStatus == ApprovalGateStatus.PendingReview;
    public bool IsRejected => ApprovalStatus == ApprovalGateStatus.Rejected;

    // How a lot is named on screens: a working standard by its WS-nn/MM/yyyy
    // code (its BatchNumber is the source raw-material batch), any other lot
    // by its batch number.
    public string LotLabel =>
        MaterialType == MaterialType.WorkingStandard && !string.IsNullOrWhiteSpace(Code) ? Code : BatchNumber;
}
