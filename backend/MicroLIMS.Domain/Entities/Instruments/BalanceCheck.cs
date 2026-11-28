using MicroLIMS.Domain.Enums;
using MicroLIMS.Domain.ValueObjects;

namespace MicroLIMS.Domain.Entities.Instruments;

/// <summary>
/// Section Head configuration for a balance's daily verification check weights and limits.
/// </summary>
public class BalanceCheckConfig : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int EquipmentId { get; set; }
    public Equipment? Equipment { get; set; }
    public bool DailyCheckEnabled { get; set; }
    public int UpdatedByUserId { get; set; }
    public DateTime UpdatedAtUtc { get; set; }

    public List<BalanceCheckWeight> Weights { get; set; } = new();
}

/// <summary>
/// Reference check weight and acceptance tolerance configured for a balance.
/// </summary>
public class BalanceCheckWeight
{
    public int Id { get; set; }
    public int ConfigId { get; set; }
    public BalanceCheckConfig? Config { get; set; }
    public decimal Nominal { get; set; }
    public string Unit { get; set; } = string.Empty;
    public BalanceCheckLimitType LimitType { get; set; }
    public decimal Limit { get; set; }
    public int DisplayOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

/// <summary>
/// Append-only, electronically signed execution record of a daily balance check.
/// Protected at the PostgreSQL trigger level against UPDATE, DELETE, and TRUNCATE.
/// </summary>
public class BalanceCheckRecord
{
    public int Id { get; set; }
    public int EquipmentId { get; set; }
    public Equipment? Equipment { get; set; }
    public DateOnly LabDate { get; set; }
    public int PerformedByUserId { get; set; }
    public int SignatureId { get; set; }
    public ElectronicSignature? Signature { get; set; }
    public bool Passed { get; set; }
    public DateTime RecordedAtUtc { get; set; }

    public List<BalanceCheckResult> Results { get; set; } = new();
}

/// <summary>
/// Append-only per-weight measurement and pass/fail evaluation within a <see cref="BalanceCheckRecord"/>.
/// Protected at the PostgreSQL trigger level against UPDATE, DELETE, and TRUNCATE.
/// </summary>
public class BalanceCheckResult
{
    public int Id { get; set; }
    public int RecordId { get; set; }
    public BalanceCheckRecord? Record { get; set; }
    public int WeightId { get; set; }
    public BalanceCheckWeight? Weight { get; set; }
    public decimal Value { get; set; }
    public string Unit { get; set; } = string.Empty;
    public ValueProvenance Provenance { get; set; } = new();
    public bool Passed { get; set; }
}
