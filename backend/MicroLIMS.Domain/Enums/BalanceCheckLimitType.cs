namespace MicroLIMS.Domain.Enums;

/// <summary>
/// Acceptance limit mode for a daily balance check weight. Persisted as integers; names and numbers are frozen.
/// </summary>
public enum BalanceCheckLimitType
{
    Absolute = 1,
    Percent = 2
}
